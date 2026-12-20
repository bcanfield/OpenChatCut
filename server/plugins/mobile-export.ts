// The phone's export (screen 9): a preview render of the saved project through
// the desktop's own server render. It builds the request the desktop's export
// dialog sends to POST /export/job (the project, its active sequence, codec and
// resolution) and hands it to the same enqueue step, `startExportJob`, so the
// render, its one-at-a-time permit, progress, file and clean-up are the
// desktop's. The phone keeps no state of its own beyond which job is a
// project's latest, in memory: a server restart forgets it, as it ends the render.
// Not the reel's master: clonkwork's `occ_sync.py render` adds a loudness and
// colour pass on top of this render.
import type {
  MobileExportJob, MobileExportPreset, MobileExportPresetId, MobileExportState, MobileProjectDetail,
} from '../../shared/mobile-api.ts';
import { exportFailureFrom, type ExportFailure } from '../../src/export/exportFailure.ts';
import { serverScaledExportDimensions, type ExportResolution } from '../../src/export/mediaSettings.ts';
import type { ExportRequest } from './export-plan.ts';
import { resolveUploadFile, uploadNameOfSource } from '../media-dir.ts';
import { cancelActiveExportJob } from './export-runtime.ts';
import { deleteGenerationJob, getGenerationJobSnapshot, type GenerationJobSnapshot } from './generation-jobs.ts';

/** Each preset's resolution, as the desktop's dialog names it (the shorter side). */
export const EXPORT_PRESETS: Record<MobileExportPresetId, ExportResolution> = { reel: '1080p', draft: '720p' };

/** The desktop's export job runtime, injectable for the test. */
export interface ExportJobs {
  /** export-job-submission.ts startExportJob: enqueue a render, return its id. */
  start: (body: ExportRequest) => Promise<string>;
  /** generation-jobs.ts getGenerationJobSnapshot. */
  snapshot: (renderId: string) => GenerationJobSnapshot | undefined;
  /** What DELETE /export/job/:id does: cancel a render that's going, or drop a finished one and its file. */
  remove: (renderId: string) => Promise<void>;
  /** The path on disk of a finished file's `/media/uploads/...` URL (media-dir.ts), or null. */
  resolveFile: (url: string) => string | null;
}

/** The export route refuses the request; `status` is the HTTP status. */
export class MobileExportError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Latest {
  renderId: string;
  preset: MobileExportPresetId;
  startedAt: number;
  projectUpdatedAt: number;
}

const isPreset = (value: unknown): value is MobileExportPresetId =>
  typeof value === 'string' && Object.hasOwn(EXPORT_PRESETS, value);

/** The failures worth saying in plain English; the rest keep the renderer's message. */
function failureText(failure: ExportFailure | null, fallback: string): string {
  if (failure?.code === 'export_cancelled') return 'Stopped.';
  if (failure?.code === 'insufficient_disk_space') return 'Not enough free disk space on the Mac for this export.';
  if (failure?.code === 'export_resolution_unsupported') return 'The renderer can\'t make this size from this canvas. Try the other preset.';
  return failure?.message ?? fallback;
}

function presetsFor(detail: MobileProjectDetail): MobileExportPreset[] {
  const timeline = detail.doc.timelines.find((each) => each.id === detail.timelineId);
  return (Object.keys(EXPORT_PRESETS) as MobileExportPresetId[]).map((id) => {
    const size = serverScaledExportDimensions(timeline ?? {}, EXPORT_PRESETS[id]);
    return { id, width: size.width, height: size.height, available: size.representable };
  });
}

function jobOf(projectId: string, latest: Latest, snapshot: GenerationJobSnapshot): MobileExportJob {
  const result = snapshot.status === 'succeeded' ? snapshot.result : undefined;
  return {
    preset: latest.preset,
    status: snapshot.status === 'queued' || snapshot.status === 'running' || snapshot.status === 'succeeded' ? snapshot.status : 'failed',
    progress: Math.max(0, Math.min(100, Math.round(snapshot.progress))),
    phase: snapshot.phase ?? null,
    startedAt: latest.startedAt,
    projectUpdatedAt: latest.projectUpdatedAt,
    file: result
      ? { url: result.path, downloadUrl: `/api/mobile/v1/projects/${projectId}/export/file`, name: result.name, width: result.width ?? null, height: result.height ?? null, sizeBytes: result.sizeBytes ?? null }
      : null,
    error: snapshot.status === 'failed'
      ? failureText(exportFailureFrom(snapshot.params.exportFailure), snapshot.error ?? 'The export failed.')
      : null,
  };
}

const active = (job: MobileExportJob | null) => job?.status === 'queued' || job?.status === 'running';

/** The phone's exports: each project's latest one, kept by job id. */
export function createMobileExports(jobs: ExportJobs, now: () => number = Date.now) {
  const latest = new Map<string, Latest>();
  /** Projects whose start is between its check and its job: a second start waits its turn (409). */
  const starting = new Set<string>();

  /** The project's latest export, or null once the server has let it go (it keeps a job about an hour). */
  function jobFor(projectId: string): MobileExportJob | null {
    const entry = latest.get(projectId);
    const snapshot = entry && jobs.snapshot(entry.renderId);
    if (!entry || !snapshot) {
      latest.delete(projectId);
      return null;
    }
    return jobOf(projectId, entry, snapshot);
  }

  const state = (detail: MobileProjectDetail): MobileExportState => ({ presets: presetsFor(detail), job: jobFor(detail.project.id) });

  return {
    state,

    /** Export the saved project the phone loaded (the caller has checked `updatedAt`). Replaces its last export. */
    async start(detail: MobileProjectDetail, preset: unknown): Promise<MobileExportState> {
      if (!isPreset(preset)) throw new MobileExportError(400, 'preset must be reel or draft');
      const id = detail.project.id;
      if (starting.has(id) || active(jobFor(id))) throw new MobileExportError(409, 'An export of this project is still going. Stop it first.');
      const timeline = detail.doc.timelines.find((each) => each.id === detail.timelineId);
      if (!timeline) throw new MobileExportError(404, 'This project has no sequence to export.');
      const body: ExportRequest = {
        state: timeline, project: detail.doc, timelineId: detail.timelineId,
        format: 'video', codec: 'h264', name: `${detail.project.name} preview`, resolution: EXPORT_PRESETS[preset],
      };
      let renderId: string;
      starting.add(id);
      try {
        renderId = await jobs.start(body);
      } catch (error) {
        const failure = exportFailureFrom(error);
        throw new MobileExportError(422, failureText(failure, error instanceof Error ? error.message : String(error)));
      } finally {
        starting.delete(id);
      }
      const previous = latest.get(id);
      latest.set(id, { renderId, preset, startedAt: now(), projectUpdatedAt: detail.project.updatedAt });
      // The last export's file goes now rather than in an hour: the sheet only ever offers the latest.
      if (previous) await jobs.remove(previous.renderId).catch(() => undefined);
      return state(detail);
    },

    /** The project's finished file on disk, to send as a download, or null. */
    file(detail: MobileProjectDetail): { path: string; name: string } | null {
      const file = jobFor(detail.project.id)?.file;
      const path = file ? jobs.resolveFile(file.url) : null;
      return file && path ? { path, name: file.name } : null;
    },

    /** Stop the project's export if it's going, and forget it either way. */
    async stop(detail: MobileProjectDetail): Promise<MobileExportState> {
      const entry = latest.get(detail.project.id);
      if (entry) {
        try {
          await jobs.remove(entry.renderId);
        } catch (error) {
          throw new MobileExportError(500, error instanceof Error ? error.message : String(error));
        }
      }
      latest.delete(detail.project.id);
      return state(detail);
    },
  };
}

export type MobileExports = ReturnType<typeof createMobileExports>;

/** The real runtime. `startExportJob` loads on first use: the render pipeline
 *  pulls Remotion's renderer, which the phone's reads don't need (offline-export.ts does the same). */
export function serverExportJobs(log: (message: string) => void): ExportJobs {
  return {
    start: async (body) => (await import('./export-job-submission.ts')).startExportJob(body, {
      controller: new AbortController(),
      onRenderFailure: (failure) => log(`[mobile-export] render failed (${failure.stage}/${failure.code}): ${failure.message}`),
      onMediaCleanupError: (error) => log(`[mobile-export] media clean-up failed: ${error instanceof Error ? error.message : String(error)}`),
    }),
    snapshot: getGenerationJobSnapshot,
    // As export-job-routes.ts's DELETE /export/job/:id.
    remove: async (renderId) => {
      const snapshot = getGenerationJobSnapshot(renderId);
      if (!snapshot) return;
      if (snapshot.status === 'queued' || snapshot.status === 'running') {
        if (!await cancelActiveExportJob(renderId)) throw new Error('Stopping the export timed out.');
      } else {
        await deleteGenerationJob(renderId);
      }
    },
    resolveFile: (url) => {
      const name = uploadNameOfSource(url);
      return name ? resolveUploadFile(name) : null;
    },
  };
}
