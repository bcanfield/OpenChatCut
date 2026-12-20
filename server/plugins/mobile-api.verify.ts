import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { decodeThumb, handleMobileApi, listMobileProjects, sequenceSummary, type ReadEntry } from './mobile-api.ts';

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
};
const readEntry: ReadEntry = async (key) => (key in entries ? { found: true, value: entries[key] } : { found: false });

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
});
assert.deepEqual(projects[1], {
  id: 'old', name: 'Old reel', updatedAt: 100, durationSec: null, fps: null, width: null, height: null, thumbUrl: null,
});

assert.deepEqual(sequenceSummary({ timelines: [] }), { durationSec: null, fps: null, width: null, height: null });
assert.equal(sequenceSummary({ timelines: [{ id: 'x', fps: 30, items: [] }] }).durationSec, 0);

const decoded = decodeThumb(entries['thumb:new']);
assert.equal(decoded?.type, 'image/png');
assert.equal(decoded?.bytes.subarray(1, 4).toString('latin1'), 'PNG');
assert.equal(decodeThumb({ key: 1, dataUrl: 'data:text/html;base64,PGI+' }), null);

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
assert.equal(JSON.parse(String(list.body)).projects.length, 2);

const thumb = await request('GET', '/projects/new/thumb?v=77');
assert.equal(thumb.statusCode, 200);
assert.equal(thumb.headers['content-type'], 'image/png');
assert.ok(Buffer.isBuffer(thumb.body));

assert.equal((await request('GET', '/projects/old/thumb')).statusCode, 404);
assert.equal((await request('GET', '/projects/..%2Fx/thumb')).statusCode, 404);
assert.equal((await request('POST', '/projects')).statusCode, 405);
assert.equal((await request('GET', '/nope')).statusCode, 404);

console.log('mobile-api.verify: project list, sequence summary and thumbnails passed');
