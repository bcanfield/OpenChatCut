// The phone's write path end to end: runMobileEdit against the real MCP server
// (handleMcpRequest behind the same bearer check the plugin uses) and a
// throwaway project store. Covers the trims, split and delete screen 3 sends,
// sync-lock followers, refusals, screen 4's volume, fades, lane mute and
// ducking, screen 5's text and caption edits, screen 6's transitions, screen 7's review
// comments and verdict, and that agents (occ_sync.py)
// see phone edits and are never overwritten by one.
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
import { createReviewComment, type ReviewComment } from '../../src/review/reviewModel.ts';
import { mcpUrlFor, MobileEditError, parseEditRequest, runMobileEdit, type McpEndpoint } from './mobile-edit.ts';

// Request parsing: only the listed tools, and never the session ids.
assert.throws(() => parseEditRequest({ calls: [] }), MobileEditError);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'delete_project', args: {} }] }), /not open to the phone/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'toString', args: {} }] }), /not open to the phone/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'split_item' }] }), /args object/);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'split_item', args: { editorProjectId: 'x' } }] }), /edit session/);
assert.throws(() => parseEditRequest({ calls: Array(21).fill({ tool: 'split_item', args: {} }) }), MobileEditError);
assert.throws(() => parseEditRequest({ calls: [{ tool: 'remove_item', args: { itemId: 'a' } }] }), /updatedAt/);
const oneCall = (tool: string, args: object) => parseEditRequest({ calls: [{ tool, args }], updatedAt: 3 });
// Tracks: mute and ducking, or a new video track; nothing else.
assert.equal(oneCall('edit_track', { action: 'update', trackId: 'A1', json: '{"muted":true,"role":null}' }).calls.length, 1);
assert.equal(oneCall('edit_track', { action: 'create', json: '{"trackType":"video","name":"Text"}' }).calls.length, 1);
for (const args of [
  { action: 'delete', trackId: 'A1' },
  { action: 'update', trackId: 'A1', json: '{}' },
  { action: 'update', trackId: 'A1', json: '{"locked":true}' },
  { action: 'update', trackId: '', json: '{"muted":true}' },
  { action: 'create', json: '{"trackType":"audio"}' },
  { action: 'create', json: '{"trackType":"video","count":5}' },
  { action: 'create', json: 'not json' },
]) assert.throws(() => oneCall('edit_track', args), /mute and ducking, or to add a video track/);
// Clips: a volume, a text height, or a new text clip.
const volumeEdit = (args: object) => oneCall('edit_item', args);
assert.equal(volumeEdit({ updates: [{ type: 'audio', itemId: 'a', volume: 0.5 }] }).calls.length, 1);
assert.equal(volumeEdit({ updates: [{ type: 'text', itemId: 'a', transform: { y: -30 } }] }).calls.length, 1);
assert.equal(volumeEdit({ adds: [{ type: 'text', text: 'x', name: 'x', track: 'V2', fromFrame: 0, durationInFrames: 48 }] }).calls.length, 1);
for (const args of [
  { updates: [{ type: 'audio', itemId: 'a', volume: 0.5, assetId: 'x' }] },
  { updates: [{ type: 'audio', itemId: 'a', volume: 0.5 }], deletes: [{ type: 'audio', itemId: 'a' }] },
  { updates: [] },
  { updates: [{ type: 'image', itemId: 'a', volume: 0.5 }] },
  { updates: [{ type: 'audio', itemId: '', volume: 0.5 }] },
  { updates: [{ type: 'video', itemId: 'a', transform: { y: 5 } }] },
  { updates: [{ type: 'text', itemId: 'a', transform: { x: 5 } }] },
  { adds: [{ type: 'text', text: 'x' }] },
  { adds: [{ type: 'text', text: ' ', track: 'V2', fromFrame: 0, durationInFrames: 1 }] },
  { adds: [{ type: 'video', text: 'x', track: 'V2', fromFrame: 0, durationInFrames: 1 }] },
  { updates: [{ type: 'text', itemId: 'a', transform: { y: 5 } }], adds: [{ type: 'text', text: 'x', track: 'V2', fromFrame: 0, durationInFrames: 1 }] },
]) assert.throws(() => volumeEdit(args), /clip volume, text height, new text and transitions only/);
// Transitions: built-in types added at a clip, their fields changed, or removed; never a custom shader's GLSL.
const fade = { type: 'transition', assetId: 'builtin:tr-whip-pan', incomingItemId: 'b', durationInFrames: 12, direction: 'up', enabled: false };
assert.equal(volumeEdit({ adds: [fade], updates: [{ type: 'transition', id: 't', enabled: true }], deletes: [{ type: 'transition', id: 'u' }] }).calls.length, 1);
// An audio cut's transition is the built-in cross-fade.
assert.equal(volumeEdit({ updates: [{ type: 'transition', id: 't', assetId: 'builtin:tr-audio-cross-fade', durationInFrames: 2 }] }).calls.length, 1);
for (const args of [
  { adds: [{ ...fade, assetId: 'builtin:tr-custom-shader' }] },
  { adds: [{ ...fade, customFrag: 'void main(){}' }] },
  { adds: [{ ...fade, assetId: 'custom:tr-1' }] },
  { adds: [{ ...fade, assetId: 'builtin:tr-made-up' }] },
  { adds: [{ ...fade, durationInFrames: undefined }] },
  { adds: [{ ...fade, durationInFrames: 1 }] },
  { adds: [{ ...fade, direction: 'sideways' }] },
  { adds: [{ ...fade, incomingItemId: '' }] },
  { updates: [{ type: 'transition', id: 't' }] },
  { updates: [{ type: 'transition', id: 't', transitionType: 'flash' }] },
  { updates: [{ type: 'transition', id: 't', enabled: 'yes' }] },
  { deletes: [{ type: 'video', itemId: 'a' }] },
  { deletes: [{ type: 'transition', id: 't', extra: 1 }] },
  { adds: [fade], updates: [{ type: 'audio', itemId: 'a', volume: 0.5 }] },
  { adds: [fade, { type: 'text', text: 'x', name: 'x', track: 'V2', fromFrame: 0, durationInFrames: 48 }] },
  { adds: [fade], validateOnly: true },
  { deletes: [] },
]) assert.throws(() => volumeEdit(args), /clip volume, text height, new text and transitions only/);
// Props: a clip's words (a string in a words key) and its preset's style fields.
assert.equal(oneCall('update_item_props', { itemId: 'a', props: { text: 'Hi', fontSize: 64, fontWeight: 700, bgEnabled: true } }).calls.length, 1);
assert.equal(oneCall('update_item_props', { itemId: 'a', props: { title: 'Hi' } }).calls.length, 1);
for (const args of [
  { itemId: 'a', props: { text: { nested: 1 } } },
  { itemId: 'a', props: {} },
  { itemId: 'a', props: { text: 'x' }, extra: 1 },
  { itemId: 'a', props: { code: 'evil()' } },
  { itemId: 'a', props: { fontSize: '64' } },
  { itemId: '', props: { text: 'x' } },
]) assert.throws(() => oneCall('update_item_props', args), /words and text style only/);
// Captions: word overrides only, each naming its word.
const words = (overrides: unknown) => ({ action: 'display_text', captionTrackId: 'C1', json: JSON.stringify({ overrides }) });
assert.equal(oneCall('edit_captions', words([{ wordRef: 'r', text: 'x', hidden: false, forcePageBreak: true }, { wordIndex: 2, hidden: true }])).calls.length, 1);
for (const args of [
  { action: 'style', json: '{}' },
  { action: 'display_text', captionTrackId: 'C1', json: '{"clearOverrides":true}' },
  words([]),
  words([{ text: 'x' }]),
  words([{ wordRef: 'r', clear: true }]),
  words([{ wordIndex: -1, text: 'x' }]),
  { ...words([{ wordRef: 'r', text: 'x' }]), trackId: 'A1' },
]) assert.throws(() => oneCall('edit_captions', args), /display_text word overrides only/);
// Review (screen 7): add at a frame, reply, resolve or reopen, the verdict; alone in its request.
for (const args of [
  { action: 'add', timelineId: 'tl', frame: 0, text: 'x' },
  { action: 'reply', commentId: 'c', text: 'x' },
  { action: 'resolve', commentId: 'c', resolved: false },
  { action: 'set_status', status: 'approved' },
  { action: 'set_status', status: 'none' },
]) assert.equal(oneCall('manage_review_comments', args).calls.length, 1);
for (const args of [
  { action: 'list' },
  { action: 'add', timelineId: 'tl', frame: 1.5, text: 'x' },
  { action: 'add', timelineId: 'tl', frame: -1, text: 'x' },
  { action: 'add', timelineId: '', frame: 0, text: 'x' },
  { action: 'add', timelineId: 'tl', frame: 0, text: ' ' },
  { action: 'add', timelineId: 'tl', frame: 0, text: 'x', projectId: 'other' },
  { action: 'add', timelineId: 'tl', frame: 0, text: 'x'.repeat(4001) },
  { action: 'reply', commentId: 'c', text: 'x'.repeat(4001) },
  { action: 'reply', commentId: '', text: 'x' },
  { action: 'resolve', commentId: 'c' },
  { action: 'set_status', status: 'lgtm' },
]) assert.throws(() => oneCall('manage_review_comments', args), /add, reply to and resolve comments and set the verdict only/);
assert.throws(() => parseEditRequest({ calls: [
  { tool: 'manage_review_comments', args: { action: 'set_status', status: 'approved' } }, { tool: 'remove_item', args: { itemId: 'a' } },
], updatedAt: 3 }), /goes alone/);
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
const { buildCaptionPages } = await import('../../src/captions/captionPages.ts');
const { resolveCaptionWordRefs } = await import('../../src/captions/resolve.ts');

const clip = (id: string, track: string, startFrame: number, durationInFrames: number, kind: 'video' | 'audio' | 'text') => ({
  id, track, startFrame, durationInFrames, kind, name: id,
  ...(kind === 'text' ? {} : { src: `/media/uploads/${id}.mp4`, srcInFrame: 0 }),
});
// Two caption cues, with a pause between them.
const captionWords = ['Stone', 'dust', 'could', 'kill', 'a', 'cutter.', 'He', 'knew', 'it.'].map((text, i) => {
  const at = 1000 + i * 300 + (i >= 6 ? 1500 : 0);
  return { id: `w${i}`, text, start: at, end: at + 250 };
});
// Three V1 shots; B and C each sync-locked with a text and a sound on other tracks; u is free.
const fixture = () => ({
  version: CURRENT_PROJECT_VERSION, assets: [], mediaFolders: [], activeTimelineId: 'tl',
  timelines: [{
    id: 'tl', name: 'Reel', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
    trackOrder: ['C1', 'V2', 'V1', 'A1', 'A2'],
    tracks: {
      C1: { kind: 'caption', captions: { enabled: true, template: 'plain', pacing: 'phrase', words: captionWords, offsetFrames: 0 } },
      V1: { kind: 'video' }, V2: { kind: 'video' }, A1: { kind: 'audio' }, A2: { kind: 'audio' },
    },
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

  // Screen 5. A new text clip on a free lane, then its words, style, height, in and out in one edit (captions.ts textSave).
  type Item = Record<string, unknown> & { id: string; track: string; kind: string; startFrame: number; durationInFrames: number };
  const timelineNow = async () => ((await getStoredEntry(`project:${projectId}`)).value as Doc).timelines[0]! as unknown as {
    items: Item[]; tracks: Record<string, Record<string, unknown>>; trackOrder: string[];
  };
  const textsBefore = new Set((await timelineNow()).items.map((entry) => entry.id));
  await edit({ tool: 'edit_item', args: { adds: [{ type: 'text', text: 'Ohio, 1890', name: 'Ohio, 1890', track: 'V2', fromFrame: 400, durationInFrames: 48 }] } });
  const added = (await timelineNow()).items.filter((entry) => !textsBefore.has(entry.id));
  assert.equal(added.length, 1);
  const v2 = (await timelineNow()).items.find((entry) => entry.id === 'tB')!.track; // V2, under its stable id
  assert.equal(added[0]!.name, 'Ohio, 1890');
  assert.deepEqual([added[0]!.kind, added[0]!.track, added[0]!.startFrame, added[0]!.durationInFrames, (added[0]!.props as { text: string }).text],
    ['text', v2, 400, 48, 'Ohio, 1890']);
  const textId = added[0]!.id;
  await edit(
    { tool: 'update_item_props', args: { itemId: textId, props: { text: 'Ohio · 1890', fontSize: 64, fontWeight: 700, bgEnabled: true } } },
    { tool: 'edit_item', args: { updates: [{ type: 'text', itemId: textId, transform: { y: -30 } }] } },
    { tool: 'set_item_timing', args: { itemId: textId, trimStartFrames: 6 } },
    { tool: 'set_item_timing', args: { itemId: textId, durationInFrames: 30 } },
  );
  const text = (await timelineNow()).items.find((entry) => entry.id === textId)!;
  assert.deepEqual([text.startFrame, text.durationInFrames, (text.transform as { y: number }).y], [406, 30, -30]);
  assert.deepEqual(text.props, { text: 'Ohio · 1890', fontSize: 64, fontWeight: 700, bgEnabled: true, color: '#ffffff', align: 'center' });
  // With no room on a text lane, a new video lane goes on top and takes the next alias (V3), in the same edit.
  await edit(
    { tool: 'edit_track', args: { action: 'create', json: JSON.stringify({ trackType: 'video', name: 'Text' }) } },
    { tool: 'edit_item', args: { adds: [{ type: 'text', text: 'Later', track: 'V3', fromFrame: 410, durationInFrames: 24 }] } },
  );
  const withLane = await timelineNow();
  const later = withLane.items.find((entry) => (entry.props as { text?: string } | undefined)?.text === 'Later')!;
  assert.ok(later.track !== v2 && later.track !== withLane.items.find((entry) => entry.id === 'B')!.track, 'on the new lane');
  assert.deepEqual([withLane.tracks[later.track]!.kind, withLane.tracks[later.track]!.name], ['video', 'Text']);
  // It is the top video lane, so V3 (the alias captions.ts addText names it by) is this lane.
  const videoLanes = withLane.trackOrder.filter((id) => withLane.tracks[id]!.kind === 'video');
  assert.deepEqual([videoLanes.length, videoLanes[0]], [3, later.track]);

  // A caption cue's words, as captions.ts cueEdit sends them: the first word holds the line, the rest hide,
  // the next cue's first word keeps its page. The transcript (here the track's own words) is left alone.
  type Captions = Parameters<typeof buildCaptionPages>[0];
  const captionsNow = async () => {
    const now = await timelineNow();
    const lane = Object.values(now.tracks).find((track) => track.kind === 'caption')!; // C1, under its stable id
    return { captions: lane.captions as Captions, items: now.items as unknown as Parameters<typeof buildCaptionPages>[1] };
  };
  const { captions, items: captionItems } = await captionsNow();
  const refs = resolveCaptionWordRefs(captions, captionItems, 24);
  const overrides = [{ wordRef: refs[0], text: 'Stone dust killed cutters.', hidden: false, forcePageBreak: true },
    ...refs.slice(1, 6).map((wordRef) => ({ wordRef, hidden: true })), { wordRef: refs[6], forcePageBreak: true }];
  await edit({ tool: 'edit_captions', args: { action: 'display_text', captionTrackId: 'C1', json: JSON.stringify({ overrides }) } });
  const edited = await captionsNow();
  assert.deepEqual(buildCaptionPages(edited.captions, edited.items, 24).map((page) => page.page.words.map((word) => word.text).join(' ')),
    ['Stone dust killed cutters.', 'He knew it.']);
  assert.deepEqual((edited.captions as { words: unknown }).words, captionWords, 'the words under the captions are untouched');
  // A word that isn't there any more (a stale screen) fails the edit, which applies nothing: the tool answers ok: false.
  await assert.rejects(edit({ tool: 'edit_captions', args: { action: 'display_text', captionTrackId: 'C1',
    json: JSON.stringify({ overrides: [{ wordRef: refs[1], text: 'x' }, { wordRef: 'cw2.gone', text: 'y' }] }) } }), /unknown or stale wordRef/);
  assert.deepEqual((await captionsNow()).captions, edited.captions);

  // Screen 6, transitions (transitions.ts transitionSave builds these): one added at a cut of V1
  // with a direction, then its type, length and on/off changed, then removed.
  const shots = (await timelineNow()).items.filter((entry) => entry.track === shotB.track).sort((a, b) => a.startFrame - b.startFrame);
  const [first, second, third] = shots as [Item, Item, Item];
  assert.equal(second.startFrame, first.startFrame + first.durationInFrames, 'V1 starts with two clips that meet');
  const transitionsNow = async () => ((await timelineNow()) as unknown as { transitions?: Array<Record<string, unknown>> }).transitions ?? [];
  await edit({ tool: 'edit_item', args: { adds: [{ type: 'transition', assetId: 'builtin:tr-whip-pan', incomingItemId: second.id, durationInFrames: 12, direction: 'up' }] } });
  const [whip] = await transitionsNow();
  assert.deepEqual([whip!.type, whip!.durationInFrames, whip!.direction, whip!.enabled, whip!.outgoingItemId, whip!.incomingItemId],
    ['whip-pan', 12, 'up', true, first.id, second.id]);
  // Too long a transition is cut to the shorter clip, as the reducer caps it.
  await edit({ tool: 'edit_item', args: { updates: [{ type: 'transition', id: String(whip!.id), assetId: 'builtin:tr-cross-dissolve', durationInFrames: 1000, enabled: false }] } });
  assert.deepEqual((await transitionsNow()).map((t) => [t.id, t.type, t.durationInFrames, t.enabled]),
    [[whip!.id, 'cross-dissolve', Math.min(first.durationInFrames, second.durationInFrames), false]]);
  // Apply to all: every cut of the lane in one edit; the first clip has nothing before it, which fails the whole edit.
  await assert.rejects(edit({ tool: 'edit_item', args: { adds: [
    { type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: third.id, durationInFrames: 6 },
    { type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: first.id, durationInFrames: 6 },
  ] } }), /no adjacent prior clip/);
  assert.equal((await transitionsNow()).length, 1, 'the refused edit added nothing');
  await edit({ tool: 'edit_item', args: {
    adds: [{ type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: third.id, durationInFrames: 6 }],
    updates: [{ type: 'transition', id: String(whip!.id), assetId: 'builtin:tr-flash', durationInFrames: 6, enabled: true }],
  } });
  assert.deepEqual((await transitionsNow()).map((t) => [t.incomingItemId, t.type, t.durationInFrames, t.enabled]),
    [[second.id, 'flash', 6, true], [third.id, 'flash', 6, true]]);
  await edit({ tool: 'edit_item', args: { deletes: (await transitionsNow()).map((t) => ({ type: 'transition' as const, id: String(t.id) })) } });
  assert.deepEqual(await transitionsNow(), []);

  // Screen 7, review: the phone's comment, reply, resolve and verdict are what the agent's pull lists
  // (occ_sync.py: manage_review_comments list), in the desktop panel's shape, and none is a project save.
  const savedBefore = await savedAt();
  const review = (...calls: MobileToolCall[]) => runMobileEdit(endpoint, projectId, { calls, updatedAt: 0 });
  await review({ tool: 'manage_review_comments', args: { action: 'add', timelineId: 'tl', frame: 30, text: 'Hold the cut longer' } });
  await review({ tool: 'manage_review_comments', args: { action: 'add', timelineId: 'tl', frame: 6, text: 'Title too small' } });
  const listed = async () => {
    const reader = await agent();
    const result = await reader.call('manage_review_comments', { action: 'list' });
    await reader.close();
    return result as { comments: ReviewComment[]; openCount: number; reviewStatus: { status: string } | null };
  };
  let comments = (await listed()).comments;
  const [hold, title] = comments as [ReviewComment, ReviewComment];
  assert.deepEqual(hold, createReviewComment({ timelineId: 'tl', frame: 30 }, 'Hold the cut longer', hold.createdAt, hold.id),
    'a phone comment has the desktop panel\'s shape');
  assert.equal(title.anchor.frame, 6);
  await review({ tool: 'manage_review_comments', args: { action: 'reply', commentId: hold.id, text: 'Longer by how much?' } });
  await review({ tool: 'manage_review_comments', args: { action: 'resolve', commentId: title.id, resolved: true } });
  await review({ tool: 'manage_review_comments', args: { action: 'set_status', status: 'needs-changes' } });
  const pulled = await listed();
  assert.deepEqual(pulled.comments.map((c) => [c.text, c.resolved, c.replies.map((r) => r.text)]),
    [['Hold the cut longer', false, ['Longer by how much?']], ['Title too small', true, []]]);
  assert.equal(pulled.openCount, 1);
  assert.equal(pulled.reviewStatus?.status, 'needs-changes');
  await assert.rejects(review({ tool: 'manage_review_comments', args: { action: 'reply', commentId: 'gone', text: 'x' } }), /comment not found/);
  assert.equal(await savedAt(), savedBefore, 'review writes leave the project document alone');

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

console.log('mobile-edit.test: trims, split and delete through MCP, sync-lock followers, refusals, volume, fades, mute and ducking, text and caption edits, transitions, review, and agent safety passed');
