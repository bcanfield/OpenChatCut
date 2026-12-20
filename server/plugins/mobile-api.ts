// Read-only HTTP facade for the phone UI (mobile/). It turns the project
// store's raw entries into the small shapes in shared/mobile-api.ts, so the
// phone app never depends on the ProjectDoc schema or the store's key layout.
// Edits are not served here: they go through the same tools agents use.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { MobileFilmstrip, MobileProject, MobileProjectDetail, MobileProjectList } from '../../shared/mobile-api.ts';
import type { ProjectDoc } from '../../src/editor/types.ts';
import { runProjectMigrations } from '../../src/persist/migrations/index.ts';
import { normalizeReviewStatus, reviewStatusKey } from '../../shared/review-status.ts';
import { projectStoreReadAuthorized } from '../project-store-http-auth.ts';
import { getStoredEntry } from './project-store.ts';

export const MOBILE_API_PREFIX = '/api/mobile/v1';
const PROJECT_ID = /^[a-zA-Z0-9_-]{1,160}$/;

/** The one store read this module needs; injectable for the verify. */
export type ReadEntry = (key: string) => Promise<{ found: boolean; value?: unknown }>;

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
  const project = await toMobileProject(readEntry, meta, async () => sequenceSummary(raw));
  const doc = migrated.doc;
  const timelineId = doc.timelines.some((timeline) => timeline.id === doc.activeTimelineId)
    ? doc.activeTimelineId
    : doc.timelines[0]?.id;
  return timelineId ? { project, doc, timelineId, filmstrips: filmstripsFor(doc, timelineId) } : null;
}

/** A strip per video source the sequence plays, from the desktop timeline's
 *  /api/filmstrip (same URL, so the same cached image). Only local uploads
 *  whose pool asset gives the source length; other clips draw without one.
 *  Approximate by design, since the strip is a visual cue: the length is the
 *  pool's frame count (counted at the project rate when the file was imported),
 *  and clips sharing a src share the first one's strip. */
export function filmstripsFor(doc: ProjectDoc, timelineId: string): Record<string, MobileFilmstrip> {
  const strips: Record<string, MobileFilmstrip> = {};
  const items = doc.timelines.find((timeline) => timeline.id === timelineId)?.items ?? [];
  for (const item of items) {
    const src = item.src;
    if (item.kind !== 'video' || !src?.startsWith('/media/uploads/') || strips[src]) continue;
    const asset = doc.assets.find((candidate) => candidate.id === item.sourceAssetId)
      ?? doc.assets.find((candidate) => candidate.src === src);
    if (!asset || !(asset.durationInFrames > 0)) continue;
    const query = new URLSearchParams({ src, ...(item.sourceRevision ? { sourceRevision: item.sourceRevision } : {}) });
    strips[src] = { url: `/api/filmstrip?${query}`, sourceFrames: asset.durationInFrames };
  }
  return strips;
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

/** Handles a request under MOBILE_API_PREFIX (req.url already has the prefix stripped). */
export async function handleMobileApi(
  req: IncomingMessage,
  res: ServerResponse,
  readEntry: ReadEntry,
): Promise<void> {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method not allowed' });
    return;
  }
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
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
      server.middlewares.use(MOBILE_API_PREFIX, (req, res) => {
        if (!projectStoreReadAuthorized(req)) {
          sendJson(res, 403, { error: 'untrusted request' });
          return;
        }
        handleMobileApi(req, res, readEntry).catch((error: unknown) => {
          server.config.logger.error(`[mobile-api] ${error instanceof Error ? error.message : String(error)}`);
          if (!res.headersSent) sendJson(res, 500, { error: 'mobile api failed' });
        });
      });
    },
  };
}
