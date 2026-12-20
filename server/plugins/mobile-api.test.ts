import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { CURRENT_PROJECT_VERSION } from '../../shared/project-version.ts';
import type { MobileEditRequest } from '../../shared/mobile-api.ts';
import { decodeThumb, filmstripsFor, getMobileAgent, getMobileProject, waveformsFor, handleMobileApi, listMobileProjects, sequenceSummary, type ReadEntry, type RunEdit, type SummaryCache } from './mobile-api.ts';
import { MobileEditError } from './mobile-edit.ts';
import { createMobileExports, type ExportJobs } from './mobile-export.ts';
import type { ExportRequest } from './export-plan.ts';
import type { GenerationJobSnapshot } from './generation-jobs.ts';
import { createExportFailure } from '../../src/export/exportFailure.ts';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const entries: Record<string, unknown> = {
  projects: [
    { id: 'old', name: 'Old reel', updatedAt: 100 },
    { id: 'gone', name: 'Deleted', updatedAt: 300, deletedAt: 300 },
    { id: 'new', name: 'New reel', updatedAt: 200, description: 'v2' },
    { id: '../bad', name: 'Bad id', updatedAt: 400 },
    { name: 'No id', updatedAt: 500 },
  ],
  'project:new': {
    activeTimelineId: 'b',
    timelines: [
      { id: 'a', fps: 30, width: 1920, height: 1080, items: [{ startFrame: 0, durationInFrames: 900 }] },
      {
        id: 'b', fps: 24, width: 1080, height: 1920,
        items: [{ startFrame: 0, durationInFrames: 48 }, { startFrame: 300, durationInFrames: 120 }, { broken: true }],
      },
    ],
  },
  'project:old': 'not a document',
  'thumb:new': { key: 77, dataUrl: `data:image/png;base64,${PNG_1PX}` },
  'review-status:new': { status: 'approved', updatedAt: 5 },
  'review-status:old': { status: 'lgtm', updatedAt: 5 },
};
const reads: string[] = [];
const readEntry: ReadEntry = async (key) => {
  reads.push(key);
  return key in entries ? { found: true, value: entries[key] } : { found: false };
};

// The list: newest first, deleted and malformed index rows dropped, summary from the ACTIVE sequence.
const { projects } = await listMobileProjects(readEntry);
assert.deepEqual(projects.map((p) => p.id), ['new', 'old']);
assert.deepEqual(projects[0], {
  id: 'new',
  name: 'New reel',
  description: 'v2',
  updatedAt: 200,
  durationSec: 420 / 24,
  fps: 24,
  width: 1080,
  height: 1920,
  thumbUrl: '/api/mobile/v1/projects/new/thumb?v=77',
  reviewStatus: 'approved',
});
assert.deepEqual(projects[1], {
  id: 'old', name: 'Old reel', updatedAt: 100, durationSec: null, fps: null, width: null, height: null, thumbUrl: null,
  reviewStatus: null,
});

assert.deepEqual(sequenceSummary({ timelines: [] }), { durationSec: null, fps: null, width: null, height: null });
assert.equal(sequenceSummary({ timelines: [{ id: 'x', fps: 30, items: [] }] }).durationSec, 0);

// The detail: the migrated document plus the sequence to play.
entries.projects = [...(entries.projects as unknown[]), { id: 'doc', name: 'Current doc', updatedAt: 50 }];
entries['project:doc'] = {
  version: CURRENT_PROJECT_VERSION,
  assets: [],
  mediaFolders: [],
  activeTimelineId: 'tl_b',
  timelines: [
    { id: 'tl_a', name: 'A', order: 0, fps: 30, width: 1920, height: 1080, items: [], selectedId: null, trackOrder: ['track_v1'], tracks: { track_v1: { kind: 'video' } } },
    { id: 'tl_b', name: 'B', order: 1, fps: 24, width: 1080, height: 1920, items: [], selectedId: null, trackOrder: ['track_v1'], tracks: { track_v1: { kind: 'video' } } },
  ],
};
const detail = await getMobileProject(readEntry, 'doc');
assert.equal(detail?.timelineId, 'tl_b');
assert.equal(detail?.project.name, 'Current doc');
assert.equal(detail?.doc.timelines.length, 2);
assert.deepEqual(detail?.filmstrips, {}, 'no video clips, no strips');
assert.deepEqual(detail?.comments, [], 'no review comments yet');
assert.equal(await getMobileProject(readEntry, 'gone'), null, 'deleted projects are not served');
// Review comments: as stored (the desktop panel's kv), malformed ones dropped.
const comment = { id: 'c1', text: 'Hold longer', createdAt: 1, resolved: false, anchor: { timelineId: 'tl_b', frame: 12 }, replies: [] };
entries['review:doc'] = [comment, { id: 'junk' }];
assert.deepEqual((await getMobileProject(readEntry, 'doc'))?.comments, [comment]);
delete entries['review:doc'];

// Filmstrips: one per local video source in the played sequence, sized by its pool asset.
const video = (id: string, src: string, extra: object = {}) => ({
  id, track: 'track_v1', kind: 'video', name: id, startFrame: 0, durationInFrames: 24, src, ...extra,
});
const stripDoc = {
  ...(entries['project:doc'] as object),
  assets: [
    { id: 'as_a', name: 'a', kind: 'video', src: '/media/uploads/a.mp4', durationInFrames: 240 },
    { id: 'as_b', name: 'b', kind: 'video', src: '/media/uploads/b.mp4', durationInFrames: 96 },
  ],
  timelines: [{
    id: 'tl_b', name: 'B', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null, trackOrder: ['track_v1'], tracks: { track_v1: { kind: 'video' } },
    items: [
      video('c1', '/media/uploads/a.mp4', { sourceAssetId: 'as_a', sourceRevision: 'rev 1' }),
      video('c2', '/media/uploads/a.mp4', { sourceAssetId: 'as_a', sourceRevision: 'rev 1', startFrame: 24 }),
      video('c3', '/media/uploads/b.mp4', { startFrame: 48 }),
      video('c4', 'https://example.com/remote.mp4'),
      video('c5', '/media/uploads/unknown.mp4'),
      { ...video('c6', '/media/uploads/a.png'), kind: 'image' },
    ],
  }],
} as unknown as Parameters<typeof filmstripsFor>[0];
assert.deepEqual(filmstripsFor(stripDoc, 'tl_b'), {
  '/media/uploads/a.mp4': { url: '/api/filmstrip?src=%2Fmedia%2Fuploads%2Fa.mp4&sourceRevision=rev+1', sourceFrames: 240 },
  '/media/uploads/b.mp4': { url: '/api/filmstrip?src=%2Fmedia%2Fuploads%2Fb.mp4', sourceFrames: 96 },
}, 'asset by id, else by src; remote, unknown and non-video sources get none');
assert.deepEqual(filmstripsFor(stripDoc, 'tl_missing'), {});

// Waveforms: a peaks URL per local audio source in the played sequence.
const sound = (id: string, src: string, extra: object = {}) => ({ ...video(id, src, extra), track: 'track_a1', kind: 'audio' });
const waveDoc = {
  ...stripDoc,
  timelines: [{
    ...stripDoc.timelines[0]!,
    items: [
      ...stripDoc.timelines[0]!.items,
      sound('a1', '/media/uploads/bed.mp3', { sourceRevision: 'r2' }),
      sound('a2', '/media/uploads/bed.mp3', { startFrame: 24 }),
      sound('a3', '/media/uploads/vo.wav'),
      sound('a4', 'https://example.com/remote.mp3'),
    ],
  }],
} as typeof stripDoc;
assert.deepEqual(waveformsFor(waveDoc, 'tl_b'), {
  '/media/uploads/bed.mp3': '/api/waveform?src=%2Fmedia%2Fuploads%2Fbed.mp3&sourceRevision=r2',
  '/media/uploads/vo.wav': '/api/waveform?src=%2Fmedia%2Fuploads%2Fvo.wav',
}, 'audio clips only; the first clip of a src wins; remote sources get none');
assert.deepEqual(detail?.waveforms, {}, 'no audio clips, no waveforms');

assert.equal(await getMobileProject(readEntry, 'old'), null, 'an unreadable document is not served');

const decoded = decodeThumb(entries['thumb:new']);
assert.equal(decoded?.type, 'image/png');
assert.equal(decoded?.bytes.subarray(1, 4).toString('latin1'), 'PNG');
assert.equal(decodeThumb({ key: 1, dataUrl: 'data:text/html;base64,PGI+' }), null);
assert.equal(decodeThumb({ key: 1, dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }), null, 'no SVG posters');

// Listing reads a document only when its project changed since the last list.
const cache: SummaryCache = new Map();
await listMobileProjects(readEntry, cache);
reads.length = 0;
await listMobileProjects(readEntry, cache);
assert.ok(!reads.some((key) => key.startsWith('project:')), 'unchanged projects are not re-read');
(entries.projects as Array<{ id: string; updatedAt: number }>).find((p) => p.id === 'new')!.updatedAt = 201;
reads.length = 0;
assert.equal((await listMobileProjects(readEntry, cache)).projects[0]?.updatedAt, 201);
assert.deepEqual(reads.filter((key) => key.startsWith('project:')), ['project:new'], 'a changed project is re-read');

// Opening one project reads that project, not every project.
reads.length = 0;
await getMobileProject(readEntry, 'doc');
assert.deepEqual(reads.filter((key) => key.startsWith('project:')), ['project:doc']);

type Exports = ReturnType<typeof createMobileExports>;

// The HTTP handler, with a minimal response double.
async function request(method: string, url: string, body?: string, runEdit?: RunEdit, exports?: Exports) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), { method, url });
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    headersSent: false,
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
    end(chunk?: unknown) { this.body = chunk; this.headersSent = true; },
  };
  await handleMobileApi(req as unknown as IncomingMessage, res as unknown as ServerResponse, readEntry, runEdit, exports);
  return res;
}

const list = await request('GET', '/projects');
assert.equal(list.statusCode, 200);
assert.equal(JSON.parse(String(list.body)).projects.length, 3);
assert.equal((await request('GET', '/projects/doc')).statusCode, 200);
assert.equal((await request('GET', '/projects/nope')).statusCode, 404);

const thumb = await request('GET', '/projects/new/thumb?v=77');
assert.equal(thumb.statusCode, 200);
assert.equal(thumb.headers['content-type'], 'image/png');
assert.equal(thumb.headers['x-content-type-options'], 'nosniff');
assert.ok(Buffer.isBuffer(thumb.body));

assert.equal((await request('GET', '/projects/old/thumb')).statusCode, 404);
assert.equal((await request('GET', '/projects/..%2Fx/thumb')).statusCode, 404);
assert.equal((await request('POST', '/projects')).statusCode, 405);
assert.equal((await request('GET', '/nope')).statusCode, 404);

// The agent status (screen 8, read-only): the built-in agent's runs in the project's
// current agent session, newest first, MCP clients' sessions left out, and a proposal
// waiting for review in the desktop editor.
assert.deepEqual(await getMobileAgent(readEntry, 'doc'), { runs: [], pending: null }, 'no agent runs yet');
assert.equal(await getMobileAgent(readEntry, 'nope'), null);
assert.equal(await getMobileAgent(readEntry, 'gone'), null, 'a deleted project has no agent');
const agentRun = (runId: string, status: string, updatedAt: number, extra: Record<string, unknown> = {}) => ({
  version: 1, runId, projectId: 'doc', status, askOnly: false, userInputPreview: `Prompt ${runId}`, userInputDigest: 'a'.repeat(64),
  createdAt: updatedAt - 1, updatedAt, artifactIds: [], checkpointIds: [], proposalIds: [], events: [], ...extra,
});
const sidecar = (generation: string | undefined, runs: unknown[]) => ({
  version: 1, revision: 1, projectId: 'doc', durability: 'local-sidecar', updatedAt: 1,
  ...(generation ? { sessionGeneration: generation } : {}), runs, approvals: [], checkpoints: [], artifacts: [],
});
entries['agent-runtime:doc'] = sidecar(undefined, [agentRun('legacy', 'completed', 5)]);
assert.deepEqual((await getMobileAgent(readEntry, 'doc'))?.runs.map((run) => run.runId), ['legacy'], 'a project that never cleared its chat');
entries['agent-session-generation:doc'] = { version: 1, generation: 'g2', clearedAt: 6 };
entries['agent-session-runtime:doc:g2'] = sidecar('g2', [
  agentRun('done', 'completed', 10, { backend: 'claude-code', finalSummary: 'Trimmed the cup shot by 0.5 s.' }),
  agentRun('sync', 'completed', 30, { backend: 'external-offline' }),
  agentRun('live', 'running', 20, { backend: 'api' }),
  ...[1, 2, 3, 4].map((n) => agentRun(`old${n}`, 'failed', n)),
]);
entries['external-proposal:doc'] = {
  sessionId: 's1', clientName: 'claude-code-builtin', approvalMode: 'manual', status: 'awaiting_review', baseRevision: 'v3-x',
  createdAt: 25, operationCount: 3, proposal: { title: 'Tighten the cup shot' },
};
const agent = await getMobileAgent(readEntry, 'doc');
assert.deepEqual(agent?.runs.map((run) => run.runId), ['live', 'done', 'old4', 'old3', 'old2'], 'the cleared session\'s runs are gone; 5 at most');
assert.deepEqual(agent?.runs[1], { runId: 'done', status: 'completed', prompt: 'Prompt done', summary: 'Trimmed the cup shot by 0.5 s.', updatedAt: 10, active: false });
assert.equal(agent?.runs[0].active, true, 'a running run keeps the sheet refreshing');
assert.equal(agent?.runs[0].summary, null);
assert.deepEqual(agent?.pending, { client: 'claude-code-builtin', title: 'Tighten the cup shot', changes: 3, createdAt: 25 });
// A run still waiting for approval is active; one whose owner's lease lapsed (its tab closed mid-run) isn't.
entries['agent-session-runtime:doc:g2'] = sidecar('g2', [
  agentRun('waits', 'waiting_approval', 40),
  agentRun('orphan', 'running', 41, { ownerInstanceId: 'tab-1', leaseExpiresAt: 1_000 }),
  agentRun('leased', 'running', 42, { ownerInstanceId: 'tab-2', leaseExpiresAt: 3_000 }),
]);
assert.deepEqual((await getMobileAgent(readEntry, 'doc', 2_000))?.runs.map((run) => [run.runId, run.active]),
  [['leased', true], ['orphan', false], ['waits', true]]);
entries['external-proposal:doc'] = { ...(entries['external-proposal:doc'] as object), status: 'applied' };
assert.equal((await getMobileAgent(readEntry, 'doc'))?.pending, null, 'only a proposal waiting for review is pending');
const agentHttp = await request('GET', '/projects/doc/agent');
assert.equal(agentHttp.statusCode, 200);
assert.equal(JSON.parse(String(agentHttp.body)).runs.length, 3);
assert.equal((await request('GET', '/projects/nope/agent')).statusCode, 404);
assert.equal((await request('POST', '/projects/doc/agent', '{}', async () => {})).statusCode, 405, 'the agent route is read-only');

// The edit route: parses the calls, runs them (mobile-edit.test.ts runs the real MCP path),
// then answers with the project as it now is.
const ran: Array<[string, MobileEditRequest]> = [];
const runEdit: RunEdit = async (id, edit) => {
  ran.push([id, edit]);
  if (edit.calls[0]?.tool === 'split_item') throw new MobileEditError('Nothing changed: the editor refused the edit.');
};
const trimBody = JSON.stringify({ calls: [{ tool: 'set_item_timing', args: { itemId: 'c1', durationInFrames: 20, ripple: true } }], updatedAt: 50, label: 'Trim' });
const edited = await request('POST', '/projects/doc/edit', trimBody, runEdit);
assert.equal(edited.statusCode, 200);
assert.equal(JSON.parse(String(edited.body)).detail.timelineId, 'tl_b', 'the response carries the fresh detail');
assert.deepEqual(ran, [['doc', JSON.parse(trimBody)]]);
const refused = await request('POST', '/projects/doc/edit', JSON.stringify({ calls: [{ tool: 'split_item', args: { itemId: 'c1', atFrame: 0 } }], updatedAt: 50 }), runEdit);
assert.equal(refused.statusCode, 409);
assert.match(JSON.parse(String(refused.body)).error, /Nothing changed/);
assert.equal(JSON.parse(String(refused.body)).detail.project.id, 'doc', 'a refusal carries the fresh project');
// Saved since the phone loaded it: refused before anything runs, with the fresh project.
const stale = await request('POST', '/projects/doc/edit', trimBody.replace('"updatedAt":50', '"updatedAt":49'), runEdit);
assert.equal(stale.statusCode, 409);
assert.match(JSON.parse(String(stale.body)).error, /changed since/);
assert.equal(JSON.parse(String(stale.body)).detail.project.updatedAt, 50);
// A review write (screen 7) is guarded the same way: no comment on a cut the owner never saw.
const addComment = { calls: [{ tool: 'manage_review_comments', args: { action: 'add', timelineId: 'tl_b', frame: 3, text: 'Hold' } }] };
const staleComment = await request('POST', '/projects/doc/edit', JSON.stringify({ ...addComment, updatedAt: 49 }), runEdit);
assert.equal(staleComment.statusCode, 409);
assert.match(JSON.parse(String(staleComment.body)).error, /changed since/);
assert.equal((await request('POST', '/projects/doc/edit', JSON.stringify({ ...addComment, updatedAt: 50 }), runEdit)).statusCode, 200);
assert.equal((await request('POST', '/projects/nope/edit', trimBody, runEdit)).statusCode, 404);
const notOpen = await request('POST', '/projects/doc/edit', JSON.stringify({ calls: [{ tool: 'clear_timeline', args: {} }] }), runEdit);
assert.equal(notOpen.statusCode, 400, 'only the listed MCP tools are open to the phone');
assert.equal((await request('POST', '/projects/doc/edit', 'not json', runEdit)).statusCode, 400);
assert.equal((await request('POST', '/projects/doc/edit', JSON.stringify({ calls: [{ tool: 'remove_item', args: { itemId: 'c1', editSessionId: 'x' } }], updatedAt: 50 }), runEdit)).statusCode, 400,
  'the server owns the edit session');
assert.equal((await request('POST', '/projects/doc/edit', '{', undefined)).statusCode, 405, 'no edit runner, no writes');
assert.equal((await request('POST', '/projects/..%2Fx/edit', trimBody, runEdit)).statusCode, 405);
assert.equal(ran.length, 3, 'rejected requests never reach the MCP server');

// The export route (screen 9): the desktop's export job runtime, stubbed (the
// real render is the desktop's own, covered by its verifies).
const started: ExportRequest[] = [];
const removed: string[] = [];
const snapshots = new Map<string, GenerationJobSnapshot>();
const snap = (id: string, extra: Partial<GenerationJobSnapshot>): GenerationJobSnapshot => ({
  id, operationId: id, status: 'running', progress: 0, params: {}, retryClass: 'none', timestamps: {}, createdAt: 1, updatedAt: 1, ...extra,
} as GenerationJobSnapshot);
let refuse: Error | null = null;
const jobs: ExportJobs = {
  start: async (body) => {
    if (refuse) throw refuse;
    started.push(body);
    const id = `r${started.length}`;
    snapshots.set(id, snap(id, { status: 'queued' }));
    return id;
  },
  snapshot: (id) => snapshots.get(id),
  remove: async (id) => { removed.push(id); snapshots.delete(id); },
  resolveFile: (url) => url.startsWith('/media/uploads/') ? `/uploads${url.slice('/media/uploads'.length)}` : null,
};
const exports = createMobileExports(jobs, () => 7);
const exportCall = async (method: string, body?: unknown) => {
  const res = await request(method, '/projects/doc/export', body === undefined ? undefined : JSON.stringify(body), undefined, exports);
  return { status: res.statusCode, body: JSON.parse(String(res.body)) };
};
// Presets come from the desktop's own sizing: a 1080x1920 canvas makes 1080x1920 and 720x1280.
const fresh = await exportCall('GET');
assert.equal(fresh.status, 200);
assert.deepEqual(fresh.body, { presets: [
  { id: 'reel', width: 1080, height: 1920, available: true },
  { id: 'draft', width: 720, height: 1280, available: true },
], job: null });
// A start exports the saved project's active sequence, as the desktop dialog's request does.
const go = await exportCall('POST', { preset: 'draft', updatedAt: 50 });
assert.equal(go.status, 200);
assert.equal(started.length, 1);
assert.deepEqual({ ...started[0], state: undefined, project: undefined }, {
  state: undefined, project: undefined, timelineId: 'tl_b', format: 'video', codec: 'h264', name: 'Current doc preview', resolution: '720p',
});
assert.equal((started[0].state as { id: string }).id, 'tl_b');
assert.equal((started[0].project as { activeTimelineId: string }).activeTimelineId, 'tl_b');
assert.deepEqual(go.body.job, {
  preset: 'draft', status: 'queued', progress: 0, phase: null, startedAt: 7, projectUpdatedAt: 50, file: null, error: null,
});
// One at a time per project, and only on the cut the phone loaded.
assert.equal((await exportCall('POST', { preset: 'reel', updatedAt: 50 })).status, 409, 'an export is still going');
const staleExport = await exportCall('POST', { preset: 'reel', updatedAt: 49 });
assert.equal(staleExport.status, 409);
assert.equal(staleExport.body.detail.project.updatedAt, 50, 'a stale export carries the fresh project');
// Progress, then the finished file.
snapshots.set('r1', snap('r1', { status: 'running', progress: 45.6, phase: 'rendering' }));
assert.deepEqual([(await exportCall('GET')).body.job.progress, (await exportCall('GET')).body.job.phase], [46, 'rendering']);
snapshots.set('r1', snap('r1', {
  status: 'succeeded', progress: 100,
  result: { assetId: 'a', kind: 'video', name: 'Current doc preview.mp4', path: '/media/uploads/openchatcut-export-job-a.mp4', durationSeconds: 2, width: 720, height: 1280, sizeBytes: 900 },
}));
assert.deepEqual((await exportCall('GET')).body.job.file, {
  url: '/media/uploads/openchatcut-export-job-a.mp4', downloadUrl: '/api/mobile/v1/projects/doc/export/file', name: 'Current doc preview.mp4',
  width: 720, height: 1280, sizeBytes: 900,
});
// The download (GET /projects/:id/export/file) streams that file as an attachment (export-http.ts streamExportFile).
const docDetail = (await getMobileProject(readEntry, 'doc'))!;
assert.deepEqual(exports.file(docDetail), { path: '/uploads/openchatcut-export-job-a.mp4', name: 'Current doc preview.mp4' });
assert.equal((await exportCall('POST', { preset: 'master', updatedAt: 50 })).status, 400);
assert.equal((await exportCall('POST', { preset: 'reel' })).status, 400, 'updatedAt is required');
// A new export replaces the last one, whose file goes at once.
assert.equal((await exportCall('POST', { preset: 'reel', updatedAt: 50 })).status, 200);
assert.deepEqual(removed, ['r1']);
assert.equal(started[1].resolution, '1080p');
// Failures say why; a few in plain English rather than the renderer's own words.
snapshots.set('r2', snap('r2', {
  status: 'failed', error: 'raw',
  params: { exportFailure: createExportFailure({ stage: 'preflight', code: 'insufficient_disk_space', retryable: false, message: '磁盘空间不足' }) },
}));
assert.equal((await exportCall('GET')).body.job.error, 'Not enough free disk space on the Mac for this export.');
snapshots.set('r2', snap('r2', { status: 'failed', error: 'ffmpeg exited 1' }));
assert.equal((await exportCall('GET')).body.job.error, 'ffmpeg exited 1');
// The renderer refusing the request up front is a 422 with its reason.
refuse = new Error('timeline tl_b not found in project');
assert.deepEqual(await exportCall('POST', { preset: 'reel', updatedAt: 50 }), { status: 422, body: { error: 'timeline tl_b not found in project' } });
refuse = null;
// Stop: the job is removed (cancelled if it's going) and forgotten.
const stopped = await exportCall('DELETE');
assert.equal(stopped.status, 200);
assert.equal(stopped.body.job, null);
assert.deepEqual(removed, ['r1', 'r2']);
// The server let the job go (after about an hour, or a restart): there's no export.
assert.equal((await exportCall('POST', { preset: 'reel', updatedAt: 50 })).status, 200);
snapshots.clear();
assert.equal((await exportCall('GET')).body.job, null);
assert.equal(exports.file(docDetail), null, 'no finished export, nothing to download');
assert.equal((await request('GET', '/projects/doc/export/file', undefined, undefined, exports)).statusCode, 404);
// Two starts at once: the second is refused while the first is still being queued.
let release: () => void = () => {};
const slow = createMobileExports({ ...jobs, start: () => new Promise((resolve) => { release = () => resolve('slow'); }) });
const first = slow.start(docDetail, 'reel');
await assert.rejects(slow.start(docDetail, 'reel'), /still going/);
release();
await first;
assert.equal((await request('GET', '/projects/nope/export', undefined, undefined, exports)).statusCode, 404);
assert.equal((await request('PUT', '/projects/doc/export', '{}', undefined, exports)).statusCode, 405);
assert.equal((await request('GET', '/projects/doc/export')).statusCode, 404, 'no export runtime, no export route');

console.log('mobile-api.test: project list, detail, review comments, filmstrips, waveforms, sequence summary, thumbnails, the agent status, the edit route and the export route passed');
