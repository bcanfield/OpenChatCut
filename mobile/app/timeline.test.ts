import assert from 'node:assert/strict';
import type { ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import {
  clampFrame, SCRUB_SETTLE_MS, ScrubSync, filmstripStyle, findClip, formatSeconds, formatTimecode, laneCollapsed, lanesOf, pixelsPerSecond, rulerMarks, sequenceOf,
  waveformPath,
} from './timeline.ts';

const item = (id: string, track: string, startFrame: number, durationInFrames: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, track, startFrame, durationInFrames, name: id, kind: 'video', ...extra });

const fixtureTimeline: Timeline = {
  id: 'tl', name: 'Sequence', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['track_text', 'track_v1', 'track_vo', 'track_bed', 'track_fx'],
  tracks: {
    track_text: { kind: 'video', name: 'text' },
    track_v1: { kind: 'video', name: 'V1' },
    track_vo: { kind: 'audio', name: 'voice', role: 'anchor' },
    track_bed: { kind: 'audio', name: 'bed', role: 'follower', muted: true },
    track_fx: { kind: 'audio', name: 'fx' },
  },
  items: [
    item('shot2', 'track_v1', 36, 66, { src: '/media/uploads/b.mp4', srcInFrame: 12 }),
    item('shot1', 'track_v1', 0, 36, { src: '/media/uploads/a.mp4' }),
    item('title', 'track_text', 0, 29, { kind: 'text' }),
    item('line', 'track_vo', 189, 57, { kind: 'audio' }),
    item('music', 'track_bed', 0, 420, { kind: 'audio' }),
  ],
};
const doc = { version: 1, assets: [], mediaFolders: [], timelines: [fixtureTimeline], activeTimelineId: 'tl' } as unknown as ProjectDoc;

// The sequence: the detail route's timeline, with the render plan's length (the last clip's end here).
const sequence = sequenceOf({ doc, timelineId: 'tl' });
assert.equal(sequence?.timeline.id, 'tl');
assert.equal(sequence?.durationInFrames, 420);
assert.equal(sequenceOf({ doc, timelineId: 'nope' }), null, 'a missing sequence is null, not a crash');

// Lanes: the desktop's track order and aliases, clips sorted, coloured by type and role.
const lanes = lanesOf(sequence!);
assert.deepEqual(lanes.map((lane) => lane.alias), ['V2', 'V1', 'A1', 'A2', 'A3']);
assert.deepEqual(lanes.map((lane) => lane.name), ['text', 'V1', 'voice', 'bed', 'fx']);
assert.deepEqual(lanes[1].clips.map((clip) => clip.item.id), ['shot1', 'shot2']);
assert.deepEqual(lanes.map((lane) => lane.strip), [false, true, false, false, false], 'only video lanes get a filmstrip');
assert.deepEqual(lanes.map((lane) => lane.clips[0]?.tone), ['text', 'video', 'voice', 'bed', undefined]);
assert.deepEqual(lanes.map((lane) => lane.off), [false, false, false, true, false], 'muted or hidden lanes are dimmed');

// More than four lanes: the ones without video collapse, except the one holding the selection.
assert.deepEqual(lanes.map((lane) => laneCollapsed(lane, lanes.length, null)), [true, false, true, true, true]);
assert.deepEqual(lanes.map((lane) => laneCollapsed(lane, lanes.length, 'line')), [true, false, false, true, true]);
assert.ok(lanes.every((lane) => !laneCollapsed(lane, 4, null)), 'four lanes or fewer all stay open');

assert.equal(findClip(lanes, 'line')?.lane.alias, 'A1');
assert.equal(findClip(lanes, 'line')?.clip.item.startFrame, 189);
assert.equal(findClip(lanes, 'deleted'), null);
assert.equal(findClip(lanes, null), null);

// Scale: about one viewport for the whole cut, clamped.
assert.equal(pixelsPerSecond(390, 420, 24), 390 / 17.5);
assert.equal(pixelsPerSecond(390, 24 * 2, 24), 96);
assert.equal(pixelsPerSecond(390, 24 * 120, 24), 16);

// Ruler: labels at least 44 px apart, three dots between.
const ruler = rulerMarks(420, 24, 390 / 17.5);
assert.deepEqual(ruler.labels.map((label) => label.text), ['0s', '2s', '4s', '6s', '8s', '10s', '12s', '14s', '16s']);
assert.deepEqual(ruler.labels.slice(0, 2).map((label) => label.frame), [0, 48]);
assert.deepEqual(ruler.dots.slice(0, 3), [12, 24, 36]);
assert.ok(ruler.dots.every((frame) => frame <= 420));
assert.deepEqual(rulerMarks(24 * 150, 24, 16).labels.slice(0, 3).map((label) => label.text), ['0s', '5s', '10s']);

// Formats.
assert.equal(formatTimecode(0, 24), '0:00.00');
assert.equal(formatTimecode(75, 24), '0:03.03');
assert.equal(formatTimecode(420, 24), '0:17.12');
assert.equal(formatTimecode(24 * 65 + 5, 24), '1:05.05');
assert.equal(formatTimecode(-3, 30), '0:00.00');
assert.equal(formatSeconds(1.5), '1.5s');
assert.equal(formatSeconds(66 / 24), '2.7s', 'rounds down');
assert.equal(formatSeconds(12.9), '12s');
assert.equal(formatSeconds(65), '1:05');

// Filmstrip: spans the whole source, shifted to the clip's in-point, stretched by speed.
const strip = { url: '/api/filmstrip?src=x', sourceFrames: 240 };
assert.deepEqual(filmstripStyle(strip, { srcInFrame: 12 }, 2), {
  backgroundImage: 'url("/api/filmstrip?src=x")', backgroundSize: '480.0px 100%', backgroundPositionX: '-24.0px',
});
assert.equal(filmstripStyle(strip, { srcInFrame: 12, playbackRate: 2 }, 2)?.backgroundSize, '240.0px 100%');
assert.equal(filmstripStyle(strip, { srcInFrame: 12, playbackRate: 2 }, 2)?.backgroundPositionX, '-12.0px');
assert.equal(filmstripStyle(undefined, {}, 2), null);

assert.equal(clampFrame(12.4, 420), 12);
assert.equal(clampFrame(-5, 420), 0);
assert.equal(clampFrame(999, 420), 419);

// Scroll and playhead in step. ppf 2: frame 10 is 20 px.
{
  const sync = new ScrubSync();
  // Playback moves the timeline, and the scroll event that follows is ours: no seek.
  assert.equal(sync.follow(10, 2, 0), 20);
  sync.placed(20);
  assert.equal(sync.scrolled(20, 2, 420, 1), null);
  // The browser may round what we set; reading it back still matches.
  assert.equal(sync.follow(11, 2, 2), 22);
  sync.placed(22.4);
  assert.equal(sync.scrolled(22.4, 2, 420, 3), null);
  // The user scrolls: seek to the frame under the playhead, once per frame, clamped.
  assert.equal(sync.scrolled(60, 2, 420, 100), 30);
  assert.equal(sync.scrolled(60.6, 2, 420, 110), null, 'same frame, no second seek');
  assert.equal(sync.scrolled(5000, 2, 420, 120), 419);
  // While the user scrubs, the player catching up doesn't move the timeline…
  assert.equal(sync.follow(30, 2, 120 + SCRUB_SETTLE_MS - 1), null);
  // …once they stop, it does again, and a later scrub to an earlier frame seeks again.
  assert.equal(sync.follow(30, 2, 120 + SCRUB_SETTLE_MS), 60);
  sync.placed(60);
  assert.equal(sync.scrolled(838, 2, 420, 1000), 419);
}

// Waveforms: a bar every 2 px at the loudest peak under it, from the clip's in-point.
// 10 peaks a second at 10 fps: one peak per source frame.
const peaks = { peaks: [0, 0, 1, 1, 0.5, 0.5, 0, 0, 0, 0], peaksPerSecond: 10 };
assert.equal(waveformPath(peaks, { durationInFrames: 4 }, 8, 10, 10), 'M1.0 4.5V5.5M3.0 4.5V5.5M5.0 0.5V9.5M7.0 0.5V9.5',
  'frames 0–3: silence, then full scale');
assert.equal(waveformPath(peaks, { durationInFrames: 2, srcInFrame: 4 }, 4, 10, 10), 'M1.0 2.8V7.3M3.0 2.8V7.3', 'from the in-point on');
assert.equal(waveformPath(peaks, { durationInFrames: 2, srcInFrame: 2, playbackRate: 2 }, 4, 10, 10), 'M1.0 0.5V9.5M3.0 2.8V7.3',
  'at 2× a clip frame spans two source frames');
assert.equal(waveformPath(peaks, { durationInFrames: 4, srcInFrame: 9 }, 4, 10, 10), 'M1.0 4.5V5.5M3.0 4.5V5.5', 'past the peaks: silence');
assert.equal(waveformPath({ peaks: [], peaksPerSecond: 100 }, { durationInFrames: 4 }, 40, 10, 10), '');

console.log('timeline.test: sequence, lanes, collapse, scale, ruler, formats, filmstrips, waveforms and scrub sync passed');
