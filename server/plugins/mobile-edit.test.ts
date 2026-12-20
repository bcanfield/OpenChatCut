// The phone's write path end to end: runMobileEdit against the real MCP server
// (handleMcpRequest behind the same bearer check the plugin uses) and a
// throwaway project store. Covers the trims, split and delete screen 3 sends,
// sync-lock followers, refusals, screen 4's volume, fades, lane mute and
// ducking, and that agents (occ_sync.py) see phone edits and are never
// overwritten by one.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { isolateVerifyHome } from '../../shared/verify-home.ts';
import { CURRENT_PROJECT_VERSION } from '../../shared/project-version.ts';
import type { MobileToolCall } from '../../shared/mobile-api.ts';
import { mcpUrlFor, MobileEditError, parseEditRequest, runMobileEdit, type McpEndpoint } from './mobile-edit.ts';

// Request parsing: only the listed tools, and never the session ids.
assert.throws(() => parseEditRequest({ calls: [] }), MobileEditError);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'delete_project', args: {} }] }), /not open to the phone/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'toString', args: {} }] }), /not open to the phone/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'split_item' }] }), /args object/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'split_item', args: { editorProjectId: 'x' } }] }), /edit session/);
assert.throws(() => parseEditRequest({ calls: Array(21).fill({ tool: 'split_item', args: {} }) }), MobileEditError);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'remove_item', args: { itemId: 'a' } }] }), /updatedAt/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'edit_track', args: { action: 'delete', trackId: 'A1' } }], updatedAt: 3 }), /update only/);
assert.equal(parseEditRequest({ calls: [{ tool: 'edit_track', args: { action: 'update', trackId: 'A1', json: '{}' } }], updatedAt: 3 }).calls.length, 1);
const volumeEdit = (args: object) => parseEditRequest({ calls: [{ tool: 'edit_item', args }], updatedAt: 3 });
assert.equal(volumeEdit({ updates: [{ type: 'audio', itemId: 'a', volume: 0.5 }] }).calls.length, 1);
for (const args of [
  { updates: [{ type: 'audio', itemId: 'a', volume: 0.5, assetId: 'x' }] },
  { updates: [{ type: 'audio', itemId: 'a', volume: 0.5 }], deletes: [{ type: 'audio', itemId: 'a' }] },
  { updates: [] },
  { adds: [{ type: 'text', text: 'x' }] },
]) assert.throws(() => volumeEdit(args), /clip volume only/);
assert.deepEqual(parseEditRequest({ calls: [{ tool: 'remove_item', args: { itemId: 'a' } }], updatedAt: 3, label: 7 }),
  { calls: [{ tool: 'remove_item', args: { itemId: 'a' } }], updatedAt: 3 });

assert.equal(mcpUrlFor({ address: '127.0.0.1', family: 'IPv4', port: 5199 })?.href, 'http://127.0.0.1:5199/api/external-mcp/mcp');
assert.equal(mcpUrlFor({ address: '::', family: 'IPv6', port: 5199 })?.host, '127.0.0.1:5199');
assert.equal(mcpUrlFor({ address: '::1', family: 'IPv6', port: 1 })?.host, '[::1]:1');
assert.equal(mcpUrlFor(null), null);

const root = await mkdtemp(join(tmpdir(), 'occ-mobile-edit-'));
const restoreHome = isolateVerifyHome(root);
process.env.OPENCHATCUT_MCP_TOKEN = 'test-token-for-mobile-edit';
// The store and the MCP server read the profile home when they load.
const { getStoredEntry, setStoredEntry } = await import('./project-store.ts');
const { resetSqliteStoreForTests } = await import('../storage/sqlite-store.ts');
const { resetSearchForTests } = await import('../storage/fulltext-search.ts');
const { externalMcpAuthorized } = await import('../editor-auth.ts');
const { handleMcpRequest, resetMcpSessionsForTest } = await import('../external-agent/mcp.ts');

const clip = (id: string, track: string, startFrame: number, durationInFrames: number, kind: 'video' | 'audio' | 'text') => ({
  id, track, startFrame, durationInFrames, kind, name: id,
  ...(kind === 'text' ? {} : { src: `/media/uploads/${id}.mp4`, srcInFrame: 0 }),
});
// Three V1 shots; B and C each sync-locked with a text and a sound on other tracks; u is free.
const fixture = () => ({
  version: CURRENT_PROJECT_VERSION, assets: [], mediaFolders: [], activeTimelineId: 'tl',
  timelines: [{
    id: 'tl', name: 'Reel', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
    trackOrder: ['V1', 'V2', 'A1', 'A2'],
    tracks: { V1: { kind: 'video' }, V2: { kind: 'video' }, A1: { kind: 'audio' }, A2: { kind: 'audio' } },
    items: [
      clip('A', 'V1', 0, 96, 'video'), clip('B', 'V1', 96, 96, 'video'), clip('C', 'V1', 192, 96, 'video'),
      clip('tB', 'V2', 100, 60, 'text'), clip('sB', 'A1', 96, 60, 'audio'), clip('sC', 'A1', 192, 96, 'audio'),
      clip('u', 'A2', 250, 10, 'audio'),
    ],
    linkGroups: [
      { id: 'gB', mode: 'sync-lock', anchorItemId: 'B', itemIds: ['B', 'tB', 'sB'] },
      { id: 'gC', mode: 'sync-lock', anchorItemId: 'C', itemIds: ['C', 'sC'] },
    ],
  }],
});
const projectId = 'reel';
await setStoredEntry(`project:${projectId}`, fixture());
await setStoredEntry('projects', [{ id: projectId, name: 'Reel', updatedAt: 1 }]);

const server = createServer((req, res) => {
  if (!externalMcpAuthorized(req)) {
    res.writeHead(401).end();
    return;
  }
  void handleMcpRequest(req, res, 'http://127.0.0.1');
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = mcpUrlFor(server.address())!;
const endpoint: McpEndpoint = { url, token: 'test-token-for-mobile-edit' };

type Span = [start: number, duration: number, srcIn: number | null];
async function spans(): Promise<Record<string, Span>> {
  const doc = (await getStoredEntry(`project:${projectId}`)).value as ReturnType<typeof fixture>;
  return Object.fromEntries(doc.timelines[0].items.map((item) =>
    [item.id, [item.startFrame, item.durationInFrames, 'srcInFrame' in item ? item.srcInFrame : null]]));
}
// The revision check is the route's (mobile-api.test.ts); here updatedAt is not read.
const edit = (...calls: MobileToolCall[]) => runMobileEdit(endpoint, projectId, { calls, updatedAt: 0, label: 'Phone edit' });

/** An agent's MCP connection, as occ_sync.py makes one. */
async function agent() {
  const client = new Client({ name: 'occ_sync', version: '1' });
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })).structuredContent as Record<string, unknown>;
  await call('target_project', { projectId });
  return { call, close: async () => { await transport.terminateSession(); await client.close(); } };
}

try {
  // Trim the out edge of A by 12 on the magnetic main track: everything after
  // it closes up, and B's and C's sync-locked text and sound come along; u stays.
  let before = await spans();
  await edit({ tool: 'set_item_timing', args: { itemId: 'A', durationInFrames: 84, ripple: true } });
  let after = await spans();
  assert.deepEqual(after.A, [0, 84, 0]);
  for (const id of ['B', 'C', 'tB', 'sB', 'sC']) assert.equal(after[id]![0], before[id]![0] - 12, `${id} follows the ripple`);
  assert.deepEqual(after.u, before.u, 'a clip in no sync-lock group stays put');

  // Trim the in edge of B by 6, rippling: B keeps its start and in-point moves on,
  // C's group closes up, B's own group stays.
  before = after;
  await edit({ tool: 'set_item_timing', args: { itemId: 'B', trimStartFrames: 6, ripple: true } });
  after = await spans();
  assert.deepEqual(after.B, [84, 90, 6]);
  assert.equal(after.C![0], before.C![0] - 6);
  assert.equal(after.sC![0], before.sC![0] - 6);
  assert.deepEqual([after.tB, after.sB], [before.tB, before.sB]);

  // Split C at a frame inside it.
  before = after;
  const [cStart, cDur] = after.C!;
  await edit({ tool: 'split_item', args: { itemId: 'C', atFrame: cStart + 24 } });
  after = await spans();
  assert.deepEqual(after.C, [cStart, 24, 0]);
  const halves = Object.entries(after).filter(([id]) => !(id in before));
  assert.deepEqual(halves.map(([, span]) => span), [[cStart + 24, cDur - 24, 24]], 'one new clip: C\'s right half');
  assert.deepEqual(after.sC, before.sC, 'split cuts only the selected clip');

  // A refused edit stages nothing (here C's locked sound would overlap B's on A1,
  // which the editor refuses, as the desktop Trim tool does): the phone hears so, and nothing is left behind
  // (the next edit is not stuck behind a half-open draft).
  before = after;
  await assert.rejects(edit({ tool: 'split_item', args: { itemId: 'A', atFrame: 500 } }), /Nothing changed/);
  await assert.rejects(edit({ tool: 'set_item_timing', args: { itemId: 'B', durationInFrames: 40, ripple: true } }), /Nothing changed/);
  await assert.rejects(edit({ tool: 'remove_item', args: { itemId: 'missing' } }), /no item missing/);
  assert.deepEqual(await spans(), before);

  // Ripple delete of A: the rest closes up by A's length, locked groups included.
  await edit({ tool: 'remove_item', args: { itemId: 'A', ripple: true } });
  after = await spans();
  assert.equal(after.A, undefined);
  assert.equal(after.B![0], before.B![0] - 84);
  assert.equal(after.tB![0], before.tB![0] - 84);

  // The calls of one request apply together or not at all, also when one of them quietly changes nothing.
  before = after;
  await assert.rejects(edit(
    { tool: 'set_item_timing', args: { itemId: 'B', durationInFrames: 50, ripple: true } },
    { tool: 'remove_item', args: { itemId: 'missing' } },
  ));
  await assert.rejects(edit(
    { tool: 'set_item_timing', args: { itemId: 'u', durationInFrames: 8 } },
    { tool: 'split_item', args: { itemId: 'u', atFrame: 1000 } },
  ), /refused split_item/);
  assert.deepEqual(await spans(), before);
  // The index's updatedAt (what the route checks) moves with every phone edit.
  const savedAt = async () => ((await getStoredEntry('projects')).value as Array<{ updatedAt: number }>)[0]!.updatedAt;
  const firstSave = await savedAt();

  // A wrong token is refused before anything runs.
  await assert.rejects(runMobileEdit({ url, token: 'wrong' }, projectId, { calls: [{ tool: 'remove_item', args: { itemId: 'B' } }], updatedAt: 0 }));
  assert.deepEqual(await spans(), before);

  // occ_sync.py's no-overwrite guarantee. While an agent has a draft open, a phone
  // edit is refused rather than racing it; the agent's draft then applies intact.
  const sync = await agent();
  const draft = await sync.call('begin_edit_session', { approvalMode: 'auto', clientName: 'occ_sync' });
  await sync.call('set_item_timing', { editSessionId: draft.editSessionId, itemId: 'u', durationInFrames: 20 });
  await assert.rejects(edit({ tool: 'remove_item', args: { itemId: 'B', ripple: true } }), /active browser or offline editor/);
  assert.equal((await sync.call('review_edit_session', { editSessionId: draft.editSessionId })).status, 'applied');
  await sync.close();
  after = await spans();
  assert.deepEqual(after.u, [before.u![0], 20, 0]);
  assert.deepEqual(after.B, before.B, 'the refused phone edit changed nothing');

  // Screen 4, the volume sheet's save: a clip's level and fades and its lane's
  // mute and ducking, as one edit (volume.ts volumeCalls builds these).
  type Doc = ReturnType<typeof fixture> & { timelines: Array<{ tracks: Record<string, Record<string, unknown>> }> };
  const audioOf = async () => {
    const timeline = ((await getStoredEntry(`project:${projectId}`)).value as Doc).timelines[0]!;
    const sound = timeline.items.find((item) => item.id === 'sB') as Record<string, unknown>;
    const lane = timeline.tracks[String(sound.track)]!;
    return { volume: sound.volume, fadeIn: sound.fadeInFrames, fadeOut: sound.fadeOutFrames, muted: lane.muted, role: lane.role, routing: lane.audioRouting, lane: String(sound.track) };
  };
  const quiet = await audioOf();
  await edit(
    { tool: 'edit_item', args: { updates: [{ type: 'audio', itemId: 'sB', volume: 0.5 }] } },
    { tool: 'set_item_timing', args: { itemId: 'sB', fadeInSeconds: 0.5, fadeOutSeconds: 1 } },
    { tool: 'edit_track', args: { action: 'update', trackId: quiet.lane, json: JSON.stringify({ muted: true, role: 'follower', audioRouting: { duckDepthDb: -18 } }) } },
  );
  assert.deepEqual(await audioOf(), { ...quiet, volume: 0.5, fadeIn: 12, fadeOut: 24, muted: true, role: 'follower', routing: { duckDepthDb: -18 } });
  // Ducking off clears the role; a video clip's level is set the same way.
  await edit({ tool: 'edit_track', args: { action: 'update', trackId: quiet.lane, json: JSON.stringify({ role: null }) } });
  assert.equal((await audioOf()).role, undefined);
  await edit({ tool: 'edit_item', args: { updates: [{ type: 'video', itemId: 'B', volume: 1.5 }] } });
  const shotB = ((await getStoredEntry(`project:${projectId}`)).value as Doc).timelines[0]!.items.find((item) => item.id === 'B') as Record<string, unknown>;
  assert.equal(shotB.volume, 1.5);
  // All or none here too: a refused call leaves the level and the lane as they were.
  const set = await audioOf();
  await assert.rejects(edit(
    { tool: 'edit_item', args: { updates: [{ type: 'audio', itemId: 'sB', volume: 1 }] } },
    { tool: 'edit_track', args: { action: 'update', trackId: 'no-such-lane', json: JSON.stringify({ muted: false }) } },
  ), /no track/);
  assert.deepEqual(await audioOf(), set);

  // And what the agent's pull reads (read_project, in a session it then discards) is the owner's phone edit.
  await edit({ tool: 'set_item_timing', args: { itemId: 'u', durationInFrames: 12 } });
  assert.ok(await savedAt() > firstSave, 'a phone edit is a save: updatedAt moves');
  const pull = await agent();
  const { editSessionId } = await pull.call('begin_edit_session', { approvalMode: 'auto', clientName: 'occ_sync' });
  const read = await pull.call('read_project', { view: 'timeline', editSessionId });
  await pull.call('discard_edit_session', { editSessionId });
  await pull.close();
  const items = (read.timeline as { items: Array<{ id: string; durationInFrames: number }> }).items;
  assert.equal(items.find((item) => item.id === 'u')?.durationInFrames, 12);
} finally {
  await resetMcpSessionsForTest();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  resetSqliteStoreForTests();
  resetSearchForTests();
  restoreHome();
  delete process.env.OPENCHATCUT_MCP_TOKEN;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 10 });
}

console.log('mobile-edit.test: trims, split and delete through MCP, sync-lock followers, refusals, volume, fades, mute and ducking, and agent safety passed');
