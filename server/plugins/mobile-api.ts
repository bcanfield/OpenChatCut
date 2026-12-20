// HTTP facade for the phone UI (mobile/). Reads turn the project store's raw
// entries into the small shapes in shared/mobile-api.ts, so the phone app never
// depends on the ProjectDoc schema or the store's key layout. The edit route
// hands agent MCP tool calls to mobile-edit.ts, which runs them through the MCP
// server like any agent: nothing here writes the store. The export route starts
// the desktop's server render of the saved project (mobile-export.ts).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type {
  MobileAgentPending, MobileAgentRun, MobileAgentStatus, MobileEditRequest, MobileEditResult, MobileFilmstrip, MobileProject, MobileProjectDetail,
  MobileProjectList,
} from '../../shared/mobile-api.ts';
import {
  agentSessionGenerationKey, agentSessionRuntimeKey, LEGACY_AGENT_SESSION_GENERATION, parseAgentSessionGenerationRecord,
} from '../../shared/agent-session-generation.ts';
import type { ProjectDoc } from '../../src/editor/types.ts';
import { normalizeAgentRuntimeSidecar } from '../../src/persist/agentRuntimeCodec.ts';
import { isActiveAgentRun } from '../../src/persist/agentRuntimeRetention.ts';
import { runProjectMigrations } from '../../src/persist/migrations/index.ts';
import { normalizeReviewComments } from '../../src/review/reviewModel.ts';
import { normalizeReviewStatus, reviewStatusKey } from '../../shared/review-status.ts';
import { externalMcpToken } from '../editor-auth.ts';
import { projectStoreHttpAuthorized, projectStoreReadAuthorized } from '../project-store-http-auth.ts';
import { mcpUrlFor, MobileEditError, parseEditRequest, runMobileEdit } from './mobile-edit.ts';
import { streamExportFile } from './export-http.ts';
import { createMobileExports, MobileExportError, serverExportJobs, type MobileExports } from './mobile-export.ts';
import { getStoredEntry } from './project-store.ts';

export const MOBILE_API_PREFIX = '/api/mobile/v1';
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,160}$/;

/** The one store read this module needs; injectable for the verify. */
export type ReadEntry = (key: string) => Promise<{ found: boolean; value?: unknown }>;
/** Runs a phone edit on a project (mobile-edit.ts runMobileEdit); injectable for the verify. */
export type RunEdit = (projectId: string, request: MobileEditRequest) => Promise<void>;
const EDIT_BODY_LIMIT_BYTES = 64 * 1024;

interface IndexMeta {
  id: string;
  name: string;
  updatedAt: number;
  deletedAt?: number;
  description?: string;
}

interface Thumb {
  key: number;
  dataUrl: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function indexMetas(value: unknown): IndexMeta[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is IndexMeta => isRecord(entry)
    && typeof entry.id === 'string' && PROJECT_ID.test(entry.id)
    && typeof entry.name === 'string'
    && typeof entry.updatedAt === 'number');
}

function asThumb(value: unknown): Thumb | null {
  return isRecord(value) && typeof value.key === 'number'
    && typeof value.dataUrl === 'string' && value.dataUrl.startsWith('data:image/')
    ? { key: value.key, dataUrl: value.dataUrl }
    : null;
}

/** Length, fps and size of the document's active sequence; nulls when the shape is unknown. */
export function sequenceSummary(doc: unknown): Pick<MobileProject, 'durationSec' | 'fps' | 'width' | 'height'> {
  const none = { durationSec: null, fps: null, width: null, height: null };
  if (!isRecord(doc) || !Array.isArray(doc.timelines)) return none;
  const timelines = doc.timelines.filter(isRecord);
  const active = timelines.find((timeline) => timeline.id === doc.activeTimelineId) ?? timelines[0];
  if (!active) return none;
  const fps = finite(active.fps);
  const items = Array.isArray(active.items) ? active.items.filter(isRecord) : [];
  const endFrame = items.reduce((end, item) => {
    const start = finite(item.startFrame);
    const length = finite(item.durationInFrames);
    return start === null || length === null ? end : Math.max(end, start + length);
  }, 0);
  return {
    durationSec: fps && fps > 0 ? endFrame / fps : null,
    fps,
    width: finite(active.width),
    height: finite(active.height),
  };
}

type Summary = ReturnType<typeof sequenceSummary>;
/** Sequence summaries keyed by project id, valid while the index's updatedAt matches,
 *  so listing reads a project's full document only after it changes. */
export type SummaryCache = Map<string, { updatedAt: number; summary: Summary }>;
const summaryCache: SummaryCache = new Map();

async function activeMetas(readEntry: ReadEntry): Promise<IndexMeta[]> {
  return indexMetas((await readEntry('projects')).value)
    .filter((meta) => !meta.deletedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

async function toMobileProject(readEntry: ReadEntry, meta: IndexMeta, summary: () => Promise<Summary>): Promise<MobileProject> {
  const [thumb, review, sequence] = await Promise.all([
    readEntry(`thumb:${meta.id}`).catch(() => ({ found: false })),
    readEntry(reviewStatusKey(meta.id)).catch(() => ({ found: false })),
    summary(),
  ]);
  const poster = 'value' in thumb ? asThumb(thumb.value) : null;
  return {
    id: meta.id,
    name: meta.name,
    ...(meta.description ? { description: meta.description } : {}),
    updatedAt: meta.updatedAt,
    ...sequence,
    thumbUrl: poster ? `${MOBILE_API_PREFIX}/projects/${meta.id}/thumb?v=${poster.key}` : null,
    reviewStatus: normalizeReviewStatus('value' in review ? review.value : null)?.status ?? null,
  };
}

export async function listMobileProjects(readEntry: ReadEntry, cache: SummaryCache = summaryCache): Promise<MobileProjectList> {
  const metas = await activeMetas(readEntry);
  const live = new Set(metas.map((meta) => meta.id));
  for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
  const projects = await Promise.all(metas.map((meta) => toMobileProject(readEntry, meta, async () => {
    const hit = cache.get(meta.id);
    if (hit?.updatedAt === meta.updatedAt) return hit.summary;
    const doc = await readEntry(`project:${meta.id}`).catch(() => ({ found: false }));
    const summary = sequenceSummary('value' in doc ? doc.value : undefined);
    cache.set(meta.id, { updatedAt: meta.updatedAt, summary });
    return summary;
  })));
  return { projects };
}

/** One project with its migrated document, or null when it is missing, deleted or unreadable. */
export async function getMobileProject(readEntry: ReadEntry, id: string): Promise<MobileProjectDetail | null> {
  const meta = (await activeMetas(readEntry)).find((candidate) => candidate.id === id);
  if (!meta) return null;
  const raw = (await readEntry(`project:${id}`)).value;
  const migrated = runProjectMigrations(raw);
  if (!migrated) return null;
  const [project, review] = await Promise.all([
    toMobileProject(readEntry, meta, async () => sequenceSummary(raw)),
    readEntry(`review:${id}`),
  ]);
  const doc = migrated.doc;
  const timelineId = doc.timelines.some((timeline) => timeline.id === doc.activeTimelineId)
    ? doc.activeTimelineId
    : doc.timelines[0]?.id;
  return timelineId
    ? {
      project, doc, timelineId, filmstrips: filmstripsFor(doc, timelineId), waveforms: waveformsFor(doc, timelineId),
      comments: normalizeReviewComments('value' in review ? review.value : []),
    }
    : null;
}

const AGENT_RUNS_SHOWN = 5;

/** The built-in agent on a project, read-only (MobileAgentStatus), or null when
 *  the project is missing or deleted. Its runs are the agent runtime sidecar's,
 *  for the project's current agent session (a cleared chat starts a new one), as
 *  the desktop's chat reads them; MCP clients' edit sessions are runs there too
 *  (backend `external-*`) and are left out. `pending` is the external edit
 *  session waiting for review, which is how a manual-approval proposal from the
 *  built-in agent's Claude Code backend, or any MCP client, waits for the desktop;
 *  the other backends' proposals show as their run's `waiting_approval`. A run
 *  whose owner's lease lapsed (its tab closed mid-run) isn't `active`. */
export async function getMobileAgent(readEntry: ReadEntry, id: string, now = Date.now()): Promise<MobileAgentStatus | null> {
  if (!(await activeMetas(readEntry)).some((meta) => meta.id === id)) return null;
  const stored = (await readEntry(agentSessionGenerationKey(id))).value;
  const generation = stored === undefined
    ? LEGACY_AGENT_SESSION_GENERATION
    : parseAgentSessionGenerationRecord(stored)?.generation;
  if (!generation) throw new Error('stored agent session generation is invalid');
  const [runtime, proposal] = await Promise.all([
    readEntry(agentSessionRuntimeKey(id, generation)),
    // The key src/persist/externalProposalStore.ts keeps private.
    readEntry(`external-proposal:${id}`),
  ]);
  const sidecar = normalizeAgentRuntimeSidecar(id, runtime.value);
  const current = (sidecar.sessionGeneration ?? LEGACY_AGENT_SESSION_GENERATION) === generation;
  const runs: MobileAgentRun[] = (current ? sidecar.runs : [])
    .filter((run) => !run.backend?.startsWith('external-'))
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, AGENT_RUNS_SHOWN)
    .map((run) => ({
      runId: run.runId, status: run.status, prompt: run.userInputPreview, summary: run.finalSummary || null, updatedAt: run.updatedAt,
      active: isActiveAgentRun(run) && !(run.leaseExpiresAt !== undefined && run.leaseExpiresAt < now),
    }));
  return { runs, pending: pendingProposal(proposal.value) };
}

/** A stored external proposal that waits for review in the desktop editor. */
function pendingProposal(value: unknown): MobileAgentPending | null {
  if (!isRecord(value) || value.status !== 'awaiting_review') return null;
  const proposal = isRecord(value.proposal) ? value.proposal : null;
  return {
    client: typeof value.clientName === 'string' ? value.clientName : 'An agent',
    title: typeof proposal?.title === 'string' && proposal.title ? proposal.title : null,
    changes: finite(value.operationCount) ?? 0,
    createdAt: finite(value.createdAt) ?? 0,
  };
}

const itemsOf = (doc: ProjectDoc, timelineId: string) => doc.timelines.find((timeline) => timeline.id === timelineId)?.items ?? [];

/** The query the desktop's media derivatives (/api/filmstrip, /api/waveform) take for a clip's source. */
const derivativeQuery = (src: string, sourceRevision: string | undefined) =>
  new URLSearchParams({ src, ...(sourceRevision ? { sourceRevision } : {}) });

/** A strip per video source the sequence plays, from the desktop timeline's
 *  /api/filmstrip (same URL, so the same cached image). Only local uploads
 *  whose pool asset gives the source length; other clips draw without one.
 *  Approximate by design, since the strip is a visual cue: the length is the
 *  pool's frame count (counted at the project rate when the file was imported),
 *  and clips sharing a src share the first one's strip. */
export function filmstripsFor(doc: ProjectDoc, timelineId: string): Record<string, MobileFilmstrip> {
  const strips: Record<string, MobileFilmstrip> = {};
  for (const item of itemsOf(doc, timelineId)) {
    const src = item.src;
    if (item.kind !== 'video' || !src?.startsWith('/media/uploads/') || strips[src]) continue;
    const asset = doc.assets.find((candidate) => candidate.id === item.sourceAssetId)
      ?? doc.assets.find((candidate) => candidate.src === src);
    if (!asset || !(asset.durationInFrames > 0)) continue;
    strips[src] = { url: `/api/filmstrip?${derivativeQuery(src, item.sourceRevision)}`, sourceFrames: asset.durationInFrames };
  }
  return strips;
}

/** A peaks URL per audio source the sequence plays: the desktop timeline's
 *  /api/waveform, which builds the peaks (ffmpeg) on first request and then
 *  serves them from its cache. Local uploads only; clips sharing a src share
 *  the first one's, as filmstrips do. */
export function waveformsFor(doc: ProjectDoc, timelineId: string): Record<string, string> {
  const waves: Record<string, string> = {};
  for (const item of itemsOf(doc, timelineId)) {
    const src = item.src;
    if (item.kind !== 'audio' || !src?.startsWith('/media/uploads/') || waves[src]) continue;
    waves[src] = `/api/waveform?${derivativeQuery(src, item.sourceRevision)}`;
  }
  return waves;
}

/** Decodes the stored poster frame (a data URL the desktop dashboard saves) to image bytes.
 *  Raster types only: an SVG served same-origin could run script. */
export function decodeThumb(value: unknown): { type: string; bytes: Buffer } | null {
  const thumb = asThumb(value);
  const match = thumb && /^data:(image\/(?:png|jpeg|webp));base64,(.*)$/.exec(thumb.dataUrl);
  return match ? { type: match[1], bytes: Buffer.from(match[2], 'base64') } : null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += (chunk as Buffer).length;
    if (bytes > EDIT_BODY_LIMIT_BYTES) throw new MobileEditError('request body is too large');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new MobileEditError('request body is not JSON');
  }
}

/** POST /projects/:id/edit: run the calls on the project the phone saw, then
 *  answer with the project as it now is. 400: a malformed request. 404: no such
 *  project. 409: the project changed since the phone loaded it, or the editor
 *  refused the edit; the body carries the fresh detail. */
async function handleEdit(req: IncomingMessage, res: ServerResponse, id: string, readEntry: ReadEntry, runEdit: RunEdit): Promise<void> {
  let request: MobileEditRequest;
  try {
    request = parseEditRequest(await readJson(req));
  } catch (error) {
    if (!(error instanceof MobileEditError)) throw error;
    sendJson(res, 400, { error: error.message });
    return;
  }
  const refuse = async (message: string) => {
    const detail = await getMobileProject(readEntry, id);
    sendJson(res, detail ? 409 : 404, detail ? { error: message, detail } : { error: 'project not found' });
  };
  const meta = (await activeMetas(readEntry)).find((candidate) => candidate.id === id);
  if (!meta) {
    sendJson(res, 404, { error: 'project not found' });
    return;
  }
  if (meta.updatedAt !== request.updatedAt) {
    await refuse('The project changed since this screen loaded it. Here it is now; try again.');
    return;
  }
  try {
    await runEdit(id, request);
  } catch (error) {
    if (!(error instanceof MobileEditError)) throw error;
    await refuse(error.message);
    return;
  }
  const detail = await getMobileProject(readEntry, id);
  if (detail) sendJson(res, 200, { detail } satisfies MobileEditResult);
  else sendJson(res, 404, { error: 'project not found' });
}

/** /projects/:id/export (screen 9; mobile-export.ts). GET: the presets and the
 *  project's latest export (its finished file is GET /projects/:id/export/file). POST { preset, updatedAt }: export the saved
 *  project, refused (409, with the fresh detail) when it was saved since the
 *  phone loaded it, so the file is the cut the owner saw. DELETE: stop it. */
async function handleExport(req: IncomingMessage, res: ServerResponse, id: string, readEntry: ReadEntry, exports: MobileExports): Promise<void> {
  const detail = await getMobileProject(readEntry, id);
  if (!detail) {
    sendJson(res, 404, { error: 'project not found' });
    return;
  }
  try {
    if (req.method === 'GET') sendJson(res, 200, exports.state(detail));
    else if (req.method === 'DELETE') sendJson(res, 200, await exports.stop(detail));
    else {
      const body = await readJson(req);
      const updatedAt = isRecord(body) ? body.updatedAt : undefined;
      if (typeof updatedAt !== 'number') sendJson(res, 400, { error: 'updatedAt is required' });
      else if (updatedAt !== detail.project.updatedAt) {
        sendJson(res, 409, { error: 'The project changed since this screen loaded it. Here it is now; export again.', detail });
      } else sendJson(res, 200, await exports.start(detail, isRecord(body) ? body.preset : undefined));
    }
  } catch (error) {
    if (error instanceof MobileExportError) sendJson(res, error.status, { error: error.message });
    else if (error instanceof MobileEditError) sendJson(res, 400, { error: error.message });
    else throw error;
  }
}

/** Handles a request under MOBILE_API_PREFIX (req.url already has the prefix stripped). */
export async function handleMobileApi(
  req: IncomingMessage,
  res: ServerResponse,
  readEntry: ReadEntry,
  runEdit?: RunEdit,
  exports?: MobileExports,
): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const editId = /^\/projects\/([^/]+)\/edit$/.exec(path)?.[1];
  if (req.method === 'POST' && editId && PROJECT_ID.test(editId) && runEdit) {
    await handleEdit(req, res, editId, readEntry, runEdit);
    return;
  }
  const fileId = /^\/projects\/([^/]+)\/export\/file$/.exec(path)?.[1];
  if (req.method === 'GET' && fileId && PROJECT_ID.test(fileId) && exports) {
    const detail = await getMobileProject(readEntry, fileId);
    const file = detail && exports.file(detail);
    // The desktop's own download stream: an attachment, so a phone saves it rather than plays it.
    if (file) await streamExportFile(res, file.path, { mime: 'video/mp4', filename: file.name });
    else sendJson(res, 404, { error: 'no finished export' });
    return;
  }
  const exportId = /^\/projects\/([^/]+)\/export$/.exec(path)?.[1];
  if (exportId && PROJECT_ID.test(exportId) && exports && ['GET', 'POST', 'DELETE'].includes(req.method ?? '')) {
    await handleExport(req, res, exportId, readEntry, exports);
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method not allowed' });
    return;
  }
  if (path === '/projects') {
    sendJson(res, 200, await listMobileProjects(readEntry));
    return;
  }
  const detailId = /^\/projects\/([^/]+)$/.exec(path)?.[1];
  if (detailId && PROJECT_ID.test(detailId)) {
    const detail = await getMobileProject(readEntry, detailId);
    if (detail) sendJson(res, 200, detail);
    else sendJson(res, 404, { error: 'project not found' });
    return;
  }
  const agentId = /^\/projects\/([^/]+)\/agent$/.exec(path)?.[1];
  if (agentId && PROJECT_ID.test(agentId)) {
    const agent = await getMobileAgent(readEntry, agentId);
    if (agent) sendJson(res, 200, agent);
    else sendJson(res, 404, { error: 'project not found' });
    return;
  }
  const thumbId = /^\/projects\/([^/]+)\/thumb$/.exec(path)?.[1];
  if (thumbId && PROJECT_ID.test(thumbId)) {
    const image = decodeThumb((await readEntry(`thumb:${thumbId}`)).value);
    if (!image) {
      sendJson(res, 404, { error: 'no thumbnail' });
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', image.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // The URL carries ?v=<thumb key>, so a new poster frame is a new URL.
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.end(image.bytes);
    return;
  }
  sendJson(res, 404, { error: 'not found' });
}

export function mobileApiPlugin(readEntry: ReadEntry = getStoredEntry): Plugin {
  return {
    name: 'openchatcut-mobile-api',
    configureServer(server) {
      // Edits go to this server's own MCP endpoint, over loopback.
      const runEdit: RunEdit = async (projectId, request) => {
        const url = mcpUrlFor(server.httpServer?.address());
        if (!url) throw new Error('the dev server is not listening');
        await runMobileEdit({ url, token: externalMcpToken() }, projectId, request);
      };
      const exports = createMobileExports(serverExportJobs((message) => server.config.logger.error(message)));
      server.middlewares.use(MOBILE_API_PREFIX, (req, res) => {
        // Writes also need a same-origin Origin header, as the project store's do.
        const authorized = req.method === 'GET' ? projectStoreReadAuthorized(req) : projectStoreHttpAuthorized(req);
        if (!authorized) {
          sendJson(res, 403, { error: 'untrusted request' });
          return;
        }
        handleMobileApi(req, res, readEntry, runEdit, exports).catch((error: unknown) => {
          server.config.logger.error(`[mobile-api] ${error instanceof Error ? error.message : String(error)}`);
          if (!res.headersSent) sendJson(res, 500, { error: 'mobile api failed' });
        });
      });
    },
  };
}
