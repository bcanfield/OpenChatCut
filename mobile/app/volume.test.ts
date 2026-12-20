import assert from 'node:assert/strict';
import type { ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import type { Sequence } from './timeline.ts';
import {
  dbToGain, duckRange, fadeMax, formatDb, formatFade, formatGain, gainToDb, hasSound, hasVoiceLane, MAX_DB, MIN_DB, resetClip,
  volumeCalls, volumeOf, volumePreview, type VolumeSettings,
} from './volume.ts';

const bed: TimelineItem = { id: 'bed', track: 'track_bed', kind: 'audio', name: 'bed.mp3', src: '/media/uploads/bed.mp3', startFrame: 0, durationInFrames: 240 };
const shot: TimelineItem = { id: 'shot', track: 'track_v1', kind: 'video', name: 's1.mp4', src: '/media/uploads/s1.mp4', startFrame: 0, durationInFrames: 30 };

// Reading: defaults, a set clip and lane, and a volume curve's loudest point.
const plain = volumeOf(bed, undefined);
assert.deepEqual(plain, { gain: 1, fadeInFrames: 0, fadeOutFrames: 0, muted: false, ducking: 'off', duckDb: -12 });
assert.deepEqual(
  volumeOf({ ...bed, volume: 0.5, fadeInFrames: 12, fadeOutFrames: 24 }, { kind: 'audio', muted: true, role: 'follower', audioRouting: { duckDepthDb: -18 } }),
  { gain: 0.5, fadeInFrames: 12, fadeOutFrames: 24, muted: true, ducking: 'under', duckDb: -18 },
);
assert.equal(volumeOf(bed, { role: 'anchor' }).ducking, 'voice');
assert.equal(volumeOf({ ...bed, volume: 1, keyframes: { volume: [{ frame: 0, value: 0.2 }, { frame: 9, value: 0.8 }] } }, undefined).gain, 0.8);

assert.equal(hasSound(bed), true);
assert.equal(hasSound(shot), true);
assert.equal(hasSound({ ...shot, kind: 'text', src: undefined }), false);
assert.equal(hasSound({ ...shot, src: undefined }), false, 'a generated clip with no file has no sound');

// dB: the slider's floor is silence, it clicks to 0 dB near 0, and stops at the engine's +6 dB.
assert.equal(gainToDb(1), 0);
assert.equal(gainToDb(0), MIN_DB);
assert.equal(Math.round(gainToDb(0.5) * 10) / 10, -6);
assert.equal(dbToGain(MIN_DB), 0);
assert.equal(dbToGain(0.5), 1);
assert.equal(dbToGain(-0.5), 1);
assert.equal(Math.round(dbToGain(-6) * 1000) / 1000, 0.501);
assert.equal(dbToGain(MAX_DB + 3), 2);
assert.equal(formatGain(0), 'Off');
assert.equal(formatGain(1), '0 dB');
assert.equal(formatGain(0.5), '−6.0 dB');
assert.equal(formatGain(1.5), '+3.5 dB');
assert.equal(formatDb(-12), '−12 dB');
assert.equal(formatFade(12, 24), '0.50 s');

// Slider ranges: fades to 2 s or the clip's length, duck depth −24 to −6, both widened to hold what's saved.
assert.equal(fadeMax(bed, 24, 0), 48);
assert.equal(fadeMax(shot, 24, 0), 30);
assert.equal(fadeMax(shot, 24, 40), 40);
assert.deepEqual(duckRange(-12), [-24, -6]);
assert.deepEqual(duckRange(-40), [-40, -6]);
assert.deepEqual(duckRange(-3), [-24, -3]);

// Reset puts the clip back at 0 dB with no fades, and leaves the lane alone.
const busyLane: VolumeSettings = { gain: 0.3, fadeInFrames: 5, fadeOutFrames: 6, muted: true, ducking: 'under', duckDb: -20 };
assert.deepEqual(resetClip(busyLane), { gain: 1, fadeInFrames: 0, fadeOutFrames: 0, muted: true, ducking: 'under', duckDb: -20 });

// The calls: only what changed, in one edit.
assert.deepEqual(volumeCalls(bed, 24, plain, plain), [], 'nothing changed, nothing to send');
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, gain: dbToGain(-6) }), [
  { tool: 'edit_item', args: { updates: [{ type: 'audio', itemId: 'bed', volume: 0.501 }] } },
]);
assert.deepEqual(volumeCalls(shot, 24, plain, { ...plain, gain: 0 }), [
  { tool: 'edit_item', args: { updates: [{ type: 'video', itemId: 'shot', volume: 0 }] } },
], 'a video clip is updated as one');
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, gain: 1.0002 }), [], 'a level within rounding of the saved one is unchanged');
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, fadeOutFrames: 30 }), [
  { tool: 'set_item_timing', args: { itemId: 'bed', fadeOutSeconds: 1.25 } },
], 'only the fade that moved');
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, muted: true, ducking: 'under', duckDb: -18 }), [
  { tool: 'edit_track', args: { action: 'update', trackId: 'track_bed', json: '{"muted":true,"role":"follower","audioRouting":{"duckDepthDb":-18}}' } },
]);
const under = { ...plain, ducking: 'under' as const };
assert.deepEqual(volumeCalls(bed, 24, under, { ...under, ducking: 'off', duckDb: -20 }), [
  { tool: 'edit_track', args: { action: 'update', trackId: 'track_bed', json: '{"role":null}' } },
], 'ducking off clears the role, and a depth moved meanwhile is not sent');
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, ducking: 'voice' }).map((call) => call.args), [
  { action: 'update', trackId: 'track_bed', json: '{"role":"anchor"}' },
]);
assert.deepEqual(volumeCalls(bed, 24, plain, { ...plain, gain: 0.5, fadeInFrames: 6, muted: true }).map((call) => call.tool),
  ['edit_item', 'set_item_timing', 'edit_track'], 'everything changed: three calls, one edit');

// The preview: the draft on the clip and its lane, everything else as it is.
const timeline: Timeline = {
  id: 'tl', name: 'Reel', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['track_v1', 'track_bed'],
  tracks: { track_v1: { kind: 'video' }, track_bed: { kind: 'audio', name: 'BED', role: 'follower', audioRouting: { duckDepthDb: -12 } } },
  items: [shot, bed],
};
const doc = { version: 1, assets: [], mediaFolders: [], timelines: [timeline], activeTimelineId: 'tl' } as unknown as ProjectDoc;
const sequence: Sequence = { timeline, durationInFrames: 240 };
const draft: VolumeSettings = { gain: 0.5, fadeInFrames: 6, fadeOutFrames: 12, muted: true, ducking: 'under', duckDb: -20 };
const heard = volumePreview(doc, sequence, bed, draft);
const heardBed = heard.sequence.timeline.items.find((item) => item.id === 'bed')!;
assert.deepEqual([heardBed.volume, heardBed.fadeInFrames, heardBed.fadeOutFrames], [0.5, 6, 12]);
assert.deepEqual(heard.sequence.timeline.tracks?.track_bed, { kind: 'audio', name: 'BED', muted: true, role: 'follower', audioRouting: { duckDepthDb: -20 } });
assert.equal(heard.sequence.timeline.items.find((item) => item.id === 'shot'), shot, 'other clips untouched');
assert.equal(heard.doc.timelines[0], heard.sequence.timeline, 'the doc plays the same sequence');
assert.equal(heard.sequence.durationInFrames, 240);
assert.equal(volumePreview(doc, sequence, bed, { ...draft, ducking: 'off' }).sequence.timeline.tracks?.track_bed?.role, undefined);
const curved = { ...bed, keyframes: { volume: [{ frame: 0, value: 0.4 }] } };
const curveDoc = volumePreview(doc, { ...sequence, timeline: { ...timeline, items: [curved] } }, curved, draft);
assert.equal(curveDoc.sequence.timeline.items[0]!.volume, undefined, 'a curve keeps its saved level until it is saved');
assert.equal(timeline.tracks?.track_bed?.muted, undefined, 'the shown document is not changed');

// Ducking under the voice needs another lane set as the voice.
assert.equal(hasVoiceLane(timeline, 'track_bed'), false);
assert.equal(hasVoiceLane({ tracks: { ...timeline.tracks, track_vo: { kind: 'audio', role: 'anchor' } } }, 'track_bed'), true);
assert.equal(hasVoiceLane({ tracks: { track_bed: { role: 'anchor' } } }, 'track_bed'), false, 'not itself');

console.log('volume.test: reading, dB and fade formats, ranges, reset, the calls, the preview and the voice lane passed');
