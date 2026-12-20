// Trim-tool commits ripple through the reducer's retime, so sync-locked groups on other
// tracks follow, on both edges; the agent's set_item_timing trimStartFrames shares it.
import assert from 'node:assert/strict';
import { historyReduce } from '../../editor/reduce';
import { buildCommands } from '../../editor/storeCommandBuilder';
import { makeDraft } from '../../editor/store';
import type { ProjectDoc, TimelineItem, TimelineState } from '../../../composition/editor/types';
import { docFromTimeline } from '../../persist/projectStore';
import type { AgentContext } from '../../agent/context';
import { execCoreDataTool } from '../../agent/tools/core-data-tools';
import { commitTimelineDragGesture } from './timelineDragCommit';
import type { Drag } from './timelineUtil';

const clip = (id: string, track: string, startFrame: number, durationInFrames: number, kind: TimelineItem['kind']): TimelineItem => ({
  id, track, startFrame, durationInFrames, kind, name: id,
  ...(kind === 'video' || kind === 'audio' ? { src: `/media/uploads/${id}`, srcInFrame: 0 } : {}),
});

function timeline(lockedTrack?: string): TimelineState {
  const kinds: Record<string, 'video' | 'audio'> = { V1: 'video', V2: 'video', A1: 'audio', A2: 'audio', A3: 'audio', A4: 'audio', A5: 'audio' };
  return {
    fps: 24, width: 1080, height: 1920, selectedId: null,
    trackOrder: Object.keys(kinds),
    tracks: Object.fromEntries(Object.entries(kinds).map(([id, kind]) => [id, { kind, ...(id === lockedTrack ? { locked: true } : {}) }])),
    items: [
      clip('A', 'V1', 0, 96, 'video'),
      clip('B', 'V1', 96, 96, 'video'),
      clip('C', 'V1', 192, 96, 'video'),
      clip('tB', 'V2', 100, 60, 'motion-graphic'),
      clip('sB', 'A2', 120, 10, 'audio'),
      clip('sC', 'A3', 200, 10, 'audio'),
      clip('mB', 'A1', 96, 96, 'audio'),
      clip('mC', 'A4', 192, 96, 'audio'),
      clip('u', 'A5', 250, 10, 'audio'),
    ],
    linkGroups: [
      { id: 'gB', mode: 'sync-lock', anchorItemId: 'B', itemIds: ['B', 'tB', 'sB', 'mB'] },
      { id: 'gC', mode: 'sync-lock', anchorItemId: 'C', itemIds: ['C', 'sC', 'mC'] },
    ],
  };
}

function editor(lockedTrack?: string) {
  let history = { past: [] as ProjectDoc[], present: docFromTimeline(timeline(lockedTrack)), future: [] as ProjectDoc[] };
  const commands = buildCommands((action) => { history = historyReduce(history, action); }, () => history.present);
  const state = () => history.present.timelines[0] as unknown as TimelineState;
  const trim = (id: string, mode: 'trim-left' | 'trim-right', deltaF: number) => {
    const item = state().items.find((candidate) => candidate.id === id)!;
    const drag: Drag = {
      id, mode, baseStart: item.startFrame, baseDur: item.durationInFrames, baseTrack: item.track,
      baseSrcIn: item.srcInFrame ?? 0, startX: 0, deltaF, targetTrack: item.track, snapAt: null,
    };
    commitTimelineDragGesture(state(), commands, drag, 'trim');
  };
  return { state, trim, undo: () => { history = historyReduce(history, { type: 'undo' }); }, steps: () => history.past.length };
}

const spans = (state: TimelineState) => Object.fromEntries(state.items.map((item) =>
  [item.id, [item.startFrame, item.durationInFrames, item.srcInFrame ?? null]]));

// 1. Right edge of A, -12: every later scene and its sync-locked group moves up 12.
const e = editor();
const before = spans(e.state());
e.trim('A', 'trim-right', -12);
const afterRight = spans(e.state());
assert.deepEqual(afterRight.A, [0, 84, 0], 'A becomes [0,84)');
for (const id of ['B', 'C', 'tB', 'sB', 'sC', 'mB', 'mC']) {
  assert.equal(afterRight[id]![0], before[id]![0]! - 12, `${id} starts 12 frames earlier`);
}
assert.deepEqual(afterRight.u, before.u, 'an unlocked cue on another track stays put');
assert.equal(e.steps(), 1, 'the trim is one undo step');
e.undo();
assert.deepEqual(spans(e.state()), before, 'one undo restores everything');

// 2. Left edge of B, +12 (after step 1): B keeps its start, its head is trimmed, and
// C's group closes up; B's own group did not move.
e.trim('A', 'trim-right', -12);
e.trim('B', 'trim-left', 12);
const afterLeft = spans(e.state());
assert.deepEqual(afterLeft.B, [84, 84, 12], 'B stays at 84 with srcInFrame +12 and duration 84');
for (const id of ['C', 'sC', 'mC']) {
  assert.equal(afterLeft[id]![0], afterRight[id]![0]! - 12, `${id} shifts -12`);
}
for (const id of ['tB', 'sB', 'mB', 'u']) {
  assert.equal(afterLeft[id]![0], afterRight[id]![0], `${id} keeps its start`);
}

// 3. A follower on a locked track refuses the trim; nothing changes.
const locked = editor('A2');
const lockedBefore = spans(locked.state());
locked.trim('A', 'trim-right', -12);
assert.deepEqual(spans(locked.state()), lockedBefore, 'a sync-locked follower on a locked track refuses the trim');
assert.equal(locked.steps(), 0, 'a refused trim records no undo step');

// 4. The agent's set_item_timing trimStartFrames with ripple reproduces step 2.
const draft = makeDraft(docFromTimeline(timeline()));
const ctx = { commands: draft.commands, getState: draft.getState, getDoc: draft.getDoc, getCreativeMode: () => null, templates: [], audio: [] } as AgentContext;
execCoreDataTool('set_item_timing', { itemId: 'A', durationInFrames: 84, ripple: true }, ctx);
assert.deepEqual(spans(draft.getState()), afterRight, 'set_item_timing ripple matches the Trim tool right edge');
execCoreDataTool('set_item_timing', { itemId: 'B', trimStartFrames: 12, ripple: true }, ctx);
assert.deepEqual(spans(draft.getState()), afterLeft, 'set_item_timing trimStartFrames + ripple matches the Trim tool left edge');

// Without ripple, trimStartFrames is a plain head trim: the start moves, nothing else does.
const plain = makeDraft(docFromTimeline(timeline()));
const plainCtx = { ...ctx, commands: plain.commands, getState: plain.getState, getDoc: plain.getDoc } as AgentContext;
execCoreDataTool('set_item_timing', { itemId: 'B', trimStartFrames: 12 }, plainCtx);
const plainSpans = spans(plain.getState());
assert.deepEqual(plainSpans.B, [108, 84, 12], 'a plain head trim moves the start and the in-point');
assert.deepEqual(plainSpans.C, before.C, 'a plain head trim ripples nothing');
assert.ok((execCoreDataTool('set_item_timing', { itemId: 'B', trimStartFrames: 4, durationInFrames: 10 }, plainCtx) as { error?: string }).error,
  'trimStartFrames refuses to combine with durationInFrames');

console.log('timelineDragCommit.verify: trim-tool ripple through sync-lock on both edges passed');
