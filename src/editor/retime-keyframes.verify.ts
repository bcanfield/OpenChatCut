// A head trim (plain or ripple) keeps keyframes and zoom on their source frames:
// they shift by the trim, and a frame-0 key holds the value sampled at the new head.
import assert from 'node:assert/strict';
import { reduce } from './reduce';
import { sampleKeyframes } from '../../composition/editor/keyframes';
import { zoomAt } from '../../composition/editor/zoom';
import type { ItemKeyframes, TimelineItem, TimelineState, ZoomEffect } from '../../composition/editor/types';

const keyframes: ItemKeyframes = {
  scale: [{ frame: 0, value: 1 }, { frame: 95, value: 1.035 }],
  x: [{ frame: 40, value: 0 }, { frame: 41, value: 2 }, { frame: 44, value: 0 }],
};
const zoom: ZoomEffect = {
  reframeCurve: {
    version: 1, timebase: 'effect-frame', coordinateSpace: 'composition-normalized',
    keyframes: [
      { frame: 0, focalPointX: 0.5, focalPointY: 0.5, magnification: 1 },
      { frame: 95, focalPointX: 0.7, focalPointY: 0.3, magnification: 1.5 },
    ],
  },
};

function state(kind: TimelineItem['kind'], extra: Partial<TimelineItem> = {}): TimelineState {
  return {
    fps: 24, width: 1080, height: 1920, selectedId: null,
    trackOrder: ['V1'], tracks: { V1: { kind: 'video' } },
    items: [
      {
        id: 'shot', track: 'V1', startFrame: 0, durationInFrames: 96, kind, name: 'shot',
        ...(kind === 'video' ? { src: '/media/uploads/shot.mp4', srcInFrame: 0 } : { src: '/media/uploads/shot.png' }),
        keyframes, zoom, ...extra,
      },
      { id: 'next', track: 'V1', startFrame: 96, durationInFrames: 48, kind: 'video', name: 'next', src: '/media/uploads/next.mp4', srcInFrame: 0 },
    ],
  };
}

const plainTrim = (kind: TimelineItem['kind']) => reduce(state(kind), {
  type: 'retime', id: 'shot', startFrame: 12, durationInFrames: 84, ...(kind === 'video' ? { srcInFrame: 12 } : {}),
});
const rippleTrim = (kind: TimelineItem['kind']) => reduce(state(kind), {
  type: 'retime', id: 'shot', startFrame: 12, durationInFrames: 84, ...(kind === 'video' ? { srcInFrame: 12 } : {}),
  ripple: true, rippleEdge: 'start',
});

for (const [label, next] of [
  ['video plain', plainTrim('video')], ['video ripple', rippleTrim('video')],
  ['image plain', plainTrim('image')], ['image ripple', rippleTrim('image')],
] as const) {
  const shot = next.items.find((item) => item.id === 'shot')!;
  assert.equal(shot.durationInFrames, 84, `${label}: head trimmed by 12`);
  const scale = shot.keyframes?.scale ?? [];
  assert.equal(scale.length, 2, `${label}: scale keeps two keys`);
  assert.equal(scale[0]!.frame, 0);
  assert.ok(Math.abs(scale[0]!.value - (1 + 0.035 * 12 / 95)) < 1e-4, `${label}: frame 0 holds the sampled scale`);
  assert.deepEqual(scale[1], { frame: 83, value: 1.035 }, `${label}: the push still ends on its source frame`);
  assert.deepEqual(shot.keyframes?.x, [{ frame: 28, value: 0 }, { frame: 29, value: 2 }, { frame: 32, value: 0 }],
    `${label}: the shake lands 12 item frames earlier, on the same source frame`);
  // Every item frame after the trim samples what the source frame sampled before.
  for (const f of [0, 16, 28, 29, 50, 83]) {
    assert.ok(Math.abs(sampleKeyframes(shot.keyframes!.x!, f) - sampleKeyframes(keyframes.x!, f + 12)) < 1e-9, `${label}: x at ${f}`);
    const was = zoomAt(zoom, f + 12, 96);
    const now = zoomAt(shot.zoom!, f, 84);
    assert.ok(Math.abs(now.magnification - was.magnification) < 1e-9 && Math.abs(now.focalX - was.focalX) < 1e-9,
      `${label}: reframe curve at ${f} stays on its source frame`);
  }
  assert.equal(shot.zoom?.reframeCurve?.keyframes[0]?.frame, 0, `${label}: reframe curve keys the new head`);
}
assert.equal(rippleTrim('video').items.find((item) => item.id === 'shot')!.startFrame, 0, 'the ripple form keeps the start');
assert.equal(rippleTrim('video').items.find((item) => item.id === 'next')!.startFrame, 84, 'the ripple form closes up the follower');

// A plugin envelope is resampled so the zoom at each source frame is unchanged.
{
  const envelope = [0, 0.5, 1, 1, 0.2];
  const next = reduce(state('video', { keyframes: undefined, zoom: { magnification: 2, envelope } }), {
    type: 'retime', id: 'shot', startFrame: 12, durationInFrames: 84, srcInFrame: 12,
  });
  const shot = next.items.find((item) => item.id === 'shot')!;
  for (const f of [0, 41, 83]) {
    const was = zoomAt({ magnification: 2, envelope }, f + 12, 96).magnification;
    assert.ok(Math.abs(zoomAt(shot.zoom!, f, 84).magnification - was) < 1e-9, `envelope at ${f}`);
  }
}

// A head extension moves keyframes later; a right trim, a move, and a parametric shape leave them alone.
{
  const extended = reduce(state('video', { startFrame: 12, srcInFrame: 12 }), {
    type: 'retime', id: 'shot', startFrame: 0, durationInFrames: 108, srcInFrame: 0,
  }).items.find((item) => item.id === 'shot')!;
  assert.deepEqual(extended.keyframes?.x, [{ frame: 52, value: 0 }, { frame: 53, value: 2 }, { frame: 56, value: 0 }]);
  const rightTrim = reduce(state('video'), { type: 'retime', id: 'shot', durationInFrames: 80 })
    .items.find((item) => item.id === 'shot')!;
  assert.deepEqual(rightTrim.keyframes?.x, keyframes.x, 'a right trim does not shift keyframes');
  const moved = reduce(state('image'), { type: 'retime', id: 'shot', startFrame: 4 }).items.find((item) => item.id === 'shot')!;
  assert.deepEqual(moved.keyframes, keyframes, 'a move is not a head trim');
  const shaped = reduce(state('video', { zoom: { shape: 'punch', magnification: 1.4 } }), {
    type: 'retime', id: 'shot', startFrame: 12, durationInFrames: 84, srcInFrame: 12,
  }).items.find((item) => item.id === 'shot')!;
  assert.deepEqual(shaped.zoom, { shape: 'punch', magnification: 1.4 }, 'a parametric zoom shape stays edge-relative');
}

console.log('retime-keyframes.verify: head trims keep keyframes and zoom on their source frames');
