import assert from 'node:assert/strict';
import type { ProjectDoc, Timeline, TimelineItem, TransitionItem } from '../../src/editor/types.ts';
import { lanesOf, sequenceOf, type Lane } from './timeline.ts';
import {
  cutsOf, cutWindow, draftOf, durationStops, formatDuration, hasDirection, laneCutsOf, maxFrames, mediaFrames, openCut, openedCut, transitionApply,
  transitionName, transitionPreview, transitionSave, transitionSaveAll, typesFor, type Cut,
} from './transitions.ts';

const item = (id: string, track: string, startFrame: number, durationInFrames: number, kind: TimelineItem['kind'] = 'video'): TimelineItem =>
  ({ id, track, startFrame, durationInFrames, name: id, kind, src: `/media/uploads/${id}` });
const whip: TransitionItem = { id: 'tw', type: 'whip-pan', durationInFrames: 12, outgoingItemId: 'a', incomingItemId: 'b', trackId: 'v1', direction: 'up' };
const timeline: Timeline = {
  id: 'tl', name: 'Reel', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['v1', 'a1'],
  tracks: { v1: { kind: 'video' }, a1: { kind: 'audio' } },
  items: [
    // a meets b; b and c are 2 frames apart (still a cut); d starts 3 frames after c (no cut); e is short.
    item('a', 'v1', 0, 48), item('b', 'v1', 48, 72), item('c', 'v1', 122, 40), item('d', 'v1', 165, 30), item('e', 'v1', 195, 10),
    item('s1', 'a1', 0, 60, 'audio'), item('s2', 'a1', 60, 60, 'audio'),
  ],
  transitions: [whip],
};
const doc = { version: 1, assets: [], mediaFolders: [], timelines: [timeline], activeTimelineId: 'tl' } as unknown as ProjectDoc;
const sequence = sequenceOf({ doc, timelineId: 'tl' })!;
const [v1, a1] = lanesOf(sequence) as [Lane, Lane];
const cuts = cutsOf(v1, timeline.transitions);
const at = (id: string) => cuts.find((cut) => cut.id === id)!;

// Cuts: where clips meet, within the engine's 2 frames; each with the transition into its incoming clip.
assert.deepEqual(cuts.map((cut) => [cut.number, cut.outgoing.id, cut.incoming.id, cut.transition?.id ?? null]),
  [[1, 'a', 'b', 'tw'], [2, 'b', 'c', null], [3, 'd', 'e', null]]);
assert.equal(at('b').audio, false);
const [sound] = cutsOf(a1, undefined) as [Cut];
assert.deepEqual([sound.outgoing.id, sound.incoming.id, sound.audio], ['s1', 's2', true]);
assert.deepEqual(typesFor(sound), ['audio-cross-fade'], 'a cut between sounds takes the cross-fade only');
assert.equal(typesFor(at('b')).length, 16);
assert.ok(!typesFor(at('b')).includes('audio-cross-fade'));
// A picture and a sound on one lane don't make a cut.
const laneOf = (...items: TimelineItem[]): Lane => ({ ...v1, clips: items.map((entry) => ({ item: entry, tone: 'video' as const })) });
const pairs = (lane: Lane) => cutsOf(lane, undefined).map((cut) => `${cut.outgoing.id}>${cut.incoming.id}`);
assert.deepEqual(pairs(laneOf(item('p', 'v1', 0, 24), item('q', 'v1', 24, 24, 'audio'))), []);
// As the engine's reconcile has it: no cut where a third clip spans the seam, and of two clips
// that end together the later-starting one is the outgoing clip, whatever the lane's order.
assert.deepEqual(pairs(laneOf(item('p', 'v1', 0, 24), item('over', 'v1', 10, 30), item('q', 'v1', 24, 24))), []);
assert.deepEqual(pairs(laneOf(item('p', 'v1', 0, 24), item('r', 'v1', 12, 12), item('q', 'v1', 24, 24))), ['r>q']);
assert.deepEqual(pairs(laneOf(item('r', 'v1', 12, 12), item('p', 'v1', 0, 24), item('q', 'v1', 24, 24))), ['r>q']);
// A clip that starts with the incoming one is no outgoing clip.
assert.deepEqual(pairs(laneOf(item('z', 'v1', 24, 0), item('q', 'v1', 24, 24))), []);

// Names (the desktop's English), direction only where the export's shader reads it.
assert.equal(transitionName('cross-dissolve'), 'Cross Dissolve');
assert.equal(transitionName('custom-shader', { ...whip, type: 'custom-shader', customLabel: 'Ink bleed' }), 'Ink bleed');
assert.equal(transitionName('custom-shader'), 'Custom Shader');
assert.equal(transitionName('audio-cross-fade'), 'Audio Cross-Fade');
assert.deepEqual([hasDirection('whip-pan'), hasDirection('soft-wipe'), hasDirection('flash'), hasDirection(null)], [true, true, false, false]);

// Drafts: what's saved, or None with the reducer's default length, capped by the shorter clip.
assert.deepEqual(draftOf(at('b')), { type: 'whip-pan', durationInFrames: 12, direction: 'up', enabled: true });
assert.deepEqual(draftOf(at('c')), { type: null, durationInFrames: 30, direction: 'left', enabled: true });
assert.deepEqual(draftOf(at('e')).durationInFrames, 10, 'capped by the 10-frame clip');
assert.equal(draftOf(sound).durationInFrames, 15, 'sounds default to 15 frames');
assert.equal(maxFrames(at('b')), 48);
assert.equal(maxFrames({ ...at('e'), incoming: item('e', 'v1', 195, 1) }), 2, 'never under the engine\'s 2 frames');

// The duration slider: quarter seconds, the cap, and what's saved.
assert.deepEqual(durationStops(24, 48, 12), [6, 12, 18, 24, 30, 36, 42, 48]);
assert.deepEqual(durationStops(30, 20, 7), [7, 8, 15, 20], '30 fps rounds the quarters; an off-step saved length stays reachable');
assert.deepEqual(durationStops(24, 4, 4), [4]);
assert.equal(formatDuration(12, 24), '0.50 s');

// Saving: only what changed, as one edit_item call.
assert.equal(transitionSave(at('b'), draftOf(at('b'))), null, 'nothing changed: the sheet just closes');
assert.equal(transitionSave(at('c'), draftOf(at('c'))), null, 'None at a cut with none');
assert.deepEqual(transitionSave(at('c'), { type: 'cross-dissolve', durationInFrames: 18, direction: 'left', enabled: true }), {
  calls: [{ tool: 'edit_item', args: { adds: [{ type: 'transition', assetId: 'builtin:tr-cross-dissolve', incomingItemId: 'c', durationInFrames: 18 }] } }],
  label: 'Transition · V1 cut 2',
});
assert.deepEqual(transitionSave(at('c'), { type: 'whip-pan', durationInFrames: 99, direction: 'down', enabled: false })!.calls[0]!.args,
  { adds: [{ type: 'transition', assetId: 'builtin:tr-whip-pan', incomingItemId: 'c', durationInFrames: 40, direction: 'down', enabled: false }] },
  'a direction for a whip pan; a length capped at the shorter clip; off');
assert.deepEqual(transitionSave(at('b'), { type: 'flash', durationInFrames: 12, direction: 'down', enabled: false })!.calls[0]!.args,
  { updates: [{ type: 'transition', id: 'tw', assetId: 'builtin:tr-flash', enabled: false }] }, 'a flash has no direction to send');
assert.deepEqual(transitionSave(at('b'), { type: 'whip-pan', durationInFrames: 24, direction: 'right', enabled: true })!.calls[0]!.args,
  { updates: [{ type: 'transition', id: 'tw', durationInFrames: 24, direction: 'right' }] });
assert.deepEqual(transitionSave(at('b'), { type: null, durationInFrames: 12, direction: 'up', enabled: true })!.calls[0]!.args,
  { deletes: [{ type: 'transition', id: 'tw' }] }, 'None removes it');
// A custom shader keeps its GLSL: its length and on/off change, it is never sent as a type.
const custom: Cut = { ...at('b'), transition: { ...whip, type: 'custom-shader', customFrag: 'x', direction: undefined } };
assert.deepEqual(transitionSave(custom, { ...draftOf(custom), durationInFrames: 6 })!.calls[0]!.args,
  { updates: [{ type: 'transition', id: 'tw', durationInFrames: 6 }] });
assert.equal(transitionSave(at('c'), { ...draftOf(at('c')), type: 'custom-shader' }), null, 'the phone never adds one');

// Apply to all: every cut of the lane in one call, each capped by its own clips; nothing for a custom shader.
const flash = { type: 'flash' as const, durationInFrames: 24, direction: 'left' as const, enabled: true };
assert.deepEqual(transitionSaveAll([...cuts, sound], at('c'), flash), {
  calls: [{ tool: 'edit_item', args: {
    adds: [
      { type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: 'c', durationInFrames: 24 },
      { type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: 'e', durationInFrames: 10 },
    ],
    updates: [{ type: 'transition', id: 'tw', assetId: 'builtin:tr-flash', durationInFrames: 24 }],
  } }],
  label: 'Transitions · every V1 cut',
});
assert.deepEqual(transitionSaveAll(cuts, at('c'), { ...flash, type: null })!.calls[0]!.args, { deletes: [{ type: 'transition', id: 'tw' }] });
assert.equal(transitionSaveAll(cuts, at('c'), { ...flash, type: 'custom-shader' }), null);
assert.equal(transitionSaveAll([at('c')], at('c'), draftOf(at('c'))), null);
// Another cut's custom shader is left alone (the phone couldn't put it back); the open cut's own is replaced.
const withShader = cuts.map((cut) => cut.id === 'b' ? custom : cut);
assert.deepEqual(transitionSaveAll(withShader, at('c'), flash)!.calls[0]!.args,
  { adds: [{ type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: 'c', durationInFrames: 24 }, { type: 'transition', assetId: 'builtin:tr-flash', incomingItemId: 'e', durationInFrames: 10 }] });
assert.deepEqual(transitionSaveAll(withShader, at('c'), { ...flash, type: null }), null, 'nothing else to remove');
const fromShader = transitionSaveAll(withShader, custom, flash)!.calls[0]!.args as { adds: unknown[]; updates: unknown[] };
assert.deepEqual([fromShader.adds.length, fromShader.updates], [2, [{ type: 'transition', id: 'tw', assetId: 'builtin:tr-flash', durationInFrames: 24 }]]);
// The sheet's ✓ and Apply to all, from what's open.
const ui = { cutId: 'c', draft: flash };
assert.equal(openedCut(cuts, ui), at('c'));
assert.equal(openedCut(cuts, { ...ui, cutId: 'gone' }), null, 'an edit removed the cut');
assert.equal(openedCut(cuts, null), null);
assert.deepEqual(laneCutsOf([...cuts, sound], at('c')), cuts);
assert.deepEqual(transitionApply(cuts, ui, false), transitionSave(at('c'), flash));
assert.deepEqual(transitionApply(cuts, ui, true), transitionSaveAll(cuts, at('c'), flash));
assert.equal(transitionApply(cuts, { ...ui, cutId: 'gone' }, true), null);

// The preview: the draft in place of the cut's transition, the rest untouched.
const shown = transitionPreview(doc, sequence, at('c'), { type: 'soft-wipe', durationInFrames: 99, direction: 'down', enabled: false });
assert.deepEqual(shown.sequence.timeline.transitions, [whip, {
  id: 'draft-c', type: 'soft-wipe', durationInFrames: 40, outgoingItemId: 'b', incomingItemId: 'c', trackId: 'v1', direction: 'down', enabled: false,
}]);
assert.equal(transitionPreview(doc, sequence, at('b'), { ...draftOf(at('b')), type: 'flash', direction: 'left' }).sequence.timeline.transitions![0]!.direction, 'up',
  'a type without a direction previews what saving keeps');
assert.equal(shown.doc.timelines[0], shown.sequence.timeline);
assert.equal(sequence.timeline.transitions!.length, 1, 'the saved sequence is untouched');
const kept = transitionPreview(doc, sequence, custom, { ...draftOf(custom), durationInFrames: 6 }).sequence.timeline.transitions!;
assert.deepEqual([kept[0]!.type, kept[0]!.customFrag, kept[0]!.durationInFrames], ['custom-shader', 'x', 6], 'a custom shader keeps its GLSL');
assert.deepEqual(transitionPreview(doc, sequence, at('b'), { ...draftOf(at('b')), type: null }).sequence.timeline.transitions, []);

// The loop: the transition (half before the cut) and a second each side, inside the sequence.
assert.deepEqual(cutWindow(at('b'), draftOf(at('b')), 24, sequence.durationInFrames), [48 - 6 - 24, 48 + 6 + 24]);
assert.deepEqual(cutWindow(at('c'), draftOf(at('c')), 24, sequence.durationInFrames), [122 - 24, 122 + 24], 'None: the hard cut');
assert.deepEqual(cutWindow(at('e'), { ...draftOf(at('e')), type: 'flash' }, 24, sequence.durationInFrames), [195 - 5 - 24, sequence.durationInFrames - 1]);
// The footage past the cut: the incoming clip starts 10 source frames in (5 frames before the cut at most, so 11),
// the outgoing one has 30 source frames left after its 48 (30 × 2 = 60). Unknown sources (pictures) don't limit it.
const assets = [{ id: 'm1', src: '/media/uploads/a', durationInFrames: 78 }, { id: 'm2', src: '/media/uploads/b', durationInFrames: 200 }] as never;
const footage: Cut = { ...at('b'), outgoing: { ...at('b').outgoing, srcInFrame: 0 }, incoming: { ...at('b').incoming, srcInFrame: 5 } };
assert.equal(mediaFrames(footage, assets), 11);
assert.equal(mediaFrames({ ...footage, incoming: { ...footage.incoming, srcInFrame: 50 } }, assets), 60);
assert.equal(mediaFrames(footage, []), null, 'no source lengths known');
assert.equal(mediaFrames({ ...footage, outgoing: { ...footage.outgoing, kind: 'image' }, incoming: { ...footage.incoming, kind: 'image' } }, assets), null);

// Tapping a cut opens the sheet on what it has, at the start of its loop.
assert.deepEqual(openCut(at('b'), 24, sequence.durationInFrames), { ui: { cutId: 'b', draft: draftOf(at('b')) }, seek: 18 });

console.log('transitions.test: cuts, names, drafts, duration stops, saves, apply to all, preview, loop, footage, opening and the sheet saves passed');
