// Screen 9 as data: the export sheet's presets, its summary line, the job's
// progress line, and the top bar's Export button while a job runs. The render
// is the desktop's server render of the saved project (server/plugins/mobile-export.ts);
// it's a preview export, not the reel's master (clonkwork's `occ_sync.py render`
// adds a loudness and colour pass).
import type { MobileExportJob, MobileExportPreset, MobileExportPresetId, MobileProject } from './api.ts';
import { formatDuration } from './format.ts';

export const PRESET_NAMES: Record<MobileExportPresetId, { name: string; note: string }> = {
  reel: { name: 'Reel', note: 'H.264 MP4' },
  draft: { name: 'Draft', note: 'H.264 MP4 · smaller, quicker' },
};

const PHASES: Record<string, string> = { preparing: 'Preparing', rendering: 'Rendering', finalizing: 'Finishing' };

/** Queued or rendering: the sheet follows it, and no second export starts. */
export const isRunning = (job: MobileExportJob | null): boolean => job?.status === 'queued' || job?.status === 'running';

const size = (width: number | null, height: number | null) => width && height ? `${width}×${height}` : null;

/** A preset row's second line: "1080×1920 · H.264 MP4", or why it can't be picked. */
export function presetLine(preset: MobileExportPreset): string {
  return preset.available
    ? `${size(preset.width, preset.height)} · ${PRESET_NAMES[preset.id].note}`
    : `The renderer can't make ${PRESET_NAMES[preset.id].name} from this canvas`;
}

/** The line under the presets: "17.5 s · 1080×1920 · 24 fps". */
export function summaryLine(project: MobileProject, preset: MobileExportPreset | undefined): string {
  return [formatDuration(project.durationSec), preset && size(preset.width, preset.height), project.fps && `${project.fps} fps`]
    .filter(Boolean).join(' · ');
}

/** The preset picked when the sheet opens: the last export's, else the first that can be made. */
export function defaultPreset(presets: MobileExportPreset[], job: MobileExportJob | null): MobileExportPresetId | null {
  const usable = presets.filter((preset) => preset.available);
  return (usable.find((preset) => preset.id === job?.preset) ?? usable[0])?.id ?? null;
}

/** Where the job is: "Waiting for the renderer", "Rendering · 45%", "Ready", or why it failed. */
export function jobLine(job: MobileExportJob): string {
  if (job.status === 'queued') return 'Waiting for the renderer';
  if (job.status === 'running') return `${(job.phase && PHASES[job.phase]) ?? 'Rendering'} · ${job.progress}%`;
  if (job.status === 'succeeded') return 'Ready';
  return job.error ?? 'The export failed.';
}

/** The finished file: "Reel · 1080×1920 · 21.4 MB". */
export function fileLine(job: MobileExportJob): string {
  const file = job.file;
  const mb = file?.sizeBytes ? `${(file.sizeBytes / 1_000_000).toFixed(1)} MB` : null;
  return [PRESET_NAMES[job.preset].name, file && size(file.width, file.height), mb].filter(Boolean).join(' · ');
}

/** The top bar's Export button: its progress while a job runs. */
export function exportButtonLabel(job: MobileExportJob | null): string {
  return job && isRunning(job) ? `${job.progress}%` : 'Export';
}

/** The project was saved after this export started, so the file is an older cut. */
export function isOlderCut(job: MobileExportJob, project: MobileProject): boolean {
  return job.projectUpdatedAt !== project.updatedAt;
}
