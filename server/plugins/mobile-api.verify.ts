import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CURRENT_PROJECT_VERSION } from '../../shared/project-version.ts';
import { decodeThumb, getMobileProject, handleMobileApi, listMobileProjects, sequenceSummary, type ReadEntry, type SummaryCache } from './mobile-api.ts';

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
assert.equal(await getMobileProject(readEntry, 'gone'), null, 'deleted projects are not served');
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

// The HTTP handler, with a minimal response double.
async function request(method: string, url: string) {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    headersSent: false,
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
    end(chunk?: unknown) { this.body = chunk; this.headersSent = true; },
  };
  await handleMobileApi({ method, url } as IncomingMessage, res as unknown as ServerResponse, readEntry);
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

console.log('mobile-api.verify: project list, detail, sequence summary and thumbnails passed');
