import assert from 'node:assert/strict';
import type { MediaAsset, ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import { lanesOf, type Sequence } from './timeline.ts';
import { clipActions, dragStep, edgeDelta, edgePreview, formatFrames, ripples, trimCall, trimTiming, type Drag } from './trim.ts';

const item = (id: string, track: string, startFrame: number, durationInFrames: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, track, startFrame, durationInFrames, name: id, kind: 'video', ...extra });
const timeline: Timeline = {
  id: 'tl', name: 'Sequence', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['track_t', 'track_v1'],
  tracks: { track_v1: { kind: 'video' }, track_t: { kind: 'video', name: 'text' } },
  items: [
    item('a', 'track_v1', 0, 48, { src: '/media/uploads/a.mp4', srcInFrame: 10, sourceAssetId: 'as_a' }),
    item('b', 'track_v1', 48, 48, { src: '/media/uploads/b.mp4', srcInFrame: 0 }),
    item('t1', 'track_t', 10, 20, { kind: 'text' }),
    item('t2', 'track_t', 40, 20, { kind: 'text' }),
  ],
  transitions: [{ id: 'x', type: 'fade', incomingItemId: 'b', outgoingItemId: 'a', durationInFrames: 6 }] as unknown as Timeline['transitions'],
};
const assets = [{ id: 'as_a', src: '/media/uploads/a.mp4', durationInFrames: 70 }] as MediaAsset[];
const lanes = lanesOf({ timeline });
const v1 = lanes.find((lane) => lane.id === 'track_v1');
const text = lanes.find((lane) => lane.id === 'track_t');
const [a, b] = v1!.clips.map((clip) => clip.item) as [TimelineItem, TimelineItem];
const [t1, t2] = text!.clips.map((clip) => clip.item) as [TimelineItem, TimelineItem];

// V1 ripples; other lanes edit in place.
assert.equal(v1!.alias, 'V1');
assert.equal(ripples(v1!), true);
assert.equal(ripples(text!), false);

// Out edge: shorter, longer up to the media's end (a has 70 - 10 = 60 frames left), never under a frame.
assert.deepEqual(trimTiming(a, 'end', -8, v1!, assets), { startFrame: 0, durationInFrames: 40 });
assert.deepEqual(trimTiming(a, 'end', 100, v1!, assets), { startFrame: 0, durationInFrames: 60 }, 'stops at the media');
assert.deepEqual(trimTiming(a, 'end', -100, v1!, assets), { startFrame: 0, durationInFrames: 1 });
assert.equal(trimTiming(a, 'end', 0, v1!, assets), null);
assert.equal(trimTiming(a, 'end', 0.4, v1!, assets), null, 'whole frames only');
assert.deepEqual(trimTiming(b, 'end', 30, v1!, assets), { startFrame: 48, durationInFrames: 78 }, 'no known media length, no limit');
// A rippling out edge may run over the next clip (the ripple pushes it); an in-place one stops at it.
assert.deepEqual(trimTiming(t1, 'end', 30, text!, assets), { startFrame: 10, durationInFrames: 30 }, 't1 stops at t2');
assert.equal(trimTiming(item('long', 'track_v1', 0, 80, { src: '/media/uploads/a.mp4', srcInFrame: 10, sourceAssetId: 'as_a' }), 'end', 1, v1!, assets), null,
  'a clip already past its media end cannot grow');

// In edge: the in-point moves with it, bounded by the media's start; in place, by the previous clip.
assert.deepEqual(trimTiming(a, 'start', 6, v1!, assets), { startFrame: 6, durationInFrames: 42, srcInFrame: 16 });
assert.deepEqual(trimTiming(b, 'start', -20, v1!, assets), null, 'b has no media before its in-point');
assert.deepEqual(trimTiming(a, 'start', 100, v1!, assets), { startFrame: 47, durationInFrames: 1, srcInFrame: 57 });
assert.deepEqual(trimTiming(t2, 'start', -30, text!, assets), { startFrame: 30, durationInFrames: 30 }, 't2 stops at t1');
assert.deepEqual(trimTiming(t1, 'start', -30, text!, assets), { startFrame: 0, durationInFrames: 30 }, 'and at zero');

// The tool calls: trimStartFrames for the in edge, the duration for the out edge; ripple on V1 only.
const inTrim = trimTiming(a, 'start', 6, v1!, assets)!;
assert.equal(edgeDelta(a, 'start', inTrim), 6);
assert.deepEqual(trimCall(a, 'start', inTrim, v1!), { tool: 'set_item_timing', args: { itemId: 'a', trimStartFrames: 6, ripple: true } });
const outTrim = trimTiming(t1, 'end', -5, text!, assets)!;
assert.equal(edgeDelta(t1, 'end', outTrim), -5);
assert.deepEqual(trimCall(t1, 'end', outTrim, text!), { tool: 'set_item_timing', args: { itemId: 't1', durationInFrames: 15, ripple: false } });

// The toolbar's actions at a playhead.
const atTwenty = clipActions(a, v1!, 'end', 20, assets);
assert.deepEqual(atTwenty.nudgeBack, { call: { tool: 'set_item_timing', args: { itemId: 'a', durationInFrames: 47, ripple: true } }, label: 'Nudge out edge (−1f)' });
assert.deepEqual(atTwenty.nudgeForward?.call.args, { itemId: 'a', durationInFrames: 49, ripple: true });
assert.deepEqual(atTwenty.toPlayhead, { call: { tool: 'set_item_timing', args: { itemId: 'a', durationInFrames: 20, ripple: true } }, label: 'Trim to playhead: out edge (−28f)' });
assert.deepEqual(atTwenty.split, { call: { tool: 'split_item', args: { itemId: 'a', atFrame: 20 } }, label: 'Split a' });
assert.deepEqual(atTwenty.remove, { call: { tool: 'remove_item', args: { itemId: 'a', ripple: true } }, label: 'Delete a' });
const inEdge = clipActions(a, v1!, 'start', 20, assets);
assert.deepEqual(inEdge.toPlayhead?.call.args, { itemId: 'a', trimStartFrames: 20, ripple: true });
assert.equal(inEdge.nudgeBack, null, 'a starts at 0: nothing before it');
assert.equal(inEdge.nudgeForward?.label, 'Nudge in edge (+1f)');
// Split needs the playhead inside the clip; a trim that changes nothing is disabled.
assert.equal(clipActions(a, v1!, 'end', 0, assets).split, null);
assert.equal(clipActions(a, v1!, 'end', 48, assets).split, null);
assert.equal(clipActions(a, v1!, 'end', 48, assets).toPlayhead, null);
assert.equal(clipActions(a, v1!, 'end', 90, assets).toPlayhead, null, 'past the media end: the edge cannot reach it');
assert.equal(clipActions(b, v1!, 'end', 10, assets).toPlayhead, null, 'before the clip: the out edge cannot reach it');
assert.equal(clipActions(b, v1!, 'start', 60, assets).nudgeBack, null, 'no media before b to extend into');
assert.deepEqual(clipActions(t2, text!, 'start', 45, assets).remove?.call.args, { itemId: 't2', ripple: false });

assert.equal(formatFrames(-2), '−2f');
assert.equal(formatFrames(12), '+12f');

// While dragging, the player gets the clip alone at frame 0, trimmed, and seeks to the edge.
const doc = { version: 1, assets, mediaFolders: [], timelines: [timeline, { ...timeline, id: 'other' }], activeTimelineId: 'tl' } as unknown as ProjectDoc;
const sequence: Sequence = { timeline, durationInFrames: 96 };
const out = edgePreview(doc, sequence, a, { startFrame: 0, durationInFrames: 40 }, 'end');
assert.deepEqual(out.sequence.timeline.items, [{ ...a, startFrame: 0, durationInFrames: 40 }]);
assert.deepEqual(out.sequence.timeline.trackOrder, ['track_v1']);
assert.deepEqual(out.sequence.timeline.transitions, []);
assert.equal(out.sequence.durationInFrames, 40);
assert.equal(out.frame, 39, 'the out edge shows the last frame kept');
assert.equal(out.doc.timelines.find((t) => t.id === 'tl'), out.sequence.timeline, 'the doc carries the solo sequence');
assert.equal(out.doc.timelines.find((t) => t.id === 'other'), doc.timelines[1], 'and leaves the rest');
const inView = edgePreview(doc, sequence, a, inTrim, 'start');
assert.equal(inView.frame, 0, 'the in edge shows the first frame kept');
assert.equal(inView.sequence.timeline.items[0]?.srcInFrame, 16);
assert.equal(doc.timelines[0], timeline, 'the real document is not touched');

// Dragging a handle: moves draw the trim (the playhead held from the first move), letting go sends it.
const move = (delta: number, last: Drag | null, edge: 'start' | 'end' = 'end') => dragStep(last, { edge, delta, phase: 'move' }, a, v1!, assets, 30);
assert.deepEqual(move(0, null), { drag: null, send: null }, 'a press that has not moved draws nothing');
const first = move(-6, null);
assert.deepEqual(first, { drag: { edge: 'end', timing: { startFrame: 0, durationInFrames: 42 }, held: 30, saving: false }, send: null });
const second = dragStep(first.drag, { edge: 'end', delta: -8, phase: 'move' }, a, v1!, assets, 31);
assert.equal(second.drag?.held, 30, 'the playhead stays where the drag began');
// Back to where it began: the clip is drawn as it is, and letting go there sends nothing.
const back = move(0, second.drag);
assert.deepEqual(back.drag?.timing, { startFrame: 0, durationInFrames: 48, srcInFrame: 10 });
assert.deepEqual(dragStep(back.drag, { edge: 'end', delta: 0, phase: 'end' }, a, v1!, assets, 30), { drag: null, send: null });
// Let go after moving: it saves, and sends the trim.
const released = dragStep(second.drag, { edge: 'end', delta: -8, phase: 'end' }, a, v1!, assets, 30);
assert.equal(released.drag?.saving, true);
assert.deepEqual(released.send, { call: { tool: 'set_item_timing', args: { itemId: 'a', durationInFrames: 40, ripple: true } }, label: 'Trim out edge (−8f)' });
// A tap (no drag) and a lost drag send nothing.
assert.deepEqual(dragStep(null, { edge: 'start', delta: 0, phase: 'end' }, a, v1!, assets, 30), { drag: null, send: null });
assert.deepEqual(dragStep(second.drag, { edge: 'end', delta: -8, phase: 'cancel' }, a, v1!, assets, 30), { drag: null, send: null });

console.log('trim.test: edge clamps, tool calls, toolbar actions, the edge preview and dragging passed');
