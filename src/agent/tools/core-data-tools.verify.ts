import assert from 'node:assert/strict';
import { makeDraft } from '../../editor/store';
import { docFromTimeline } from '../../persist/projectStore';
import type { AgentContext } from '../context';
import { execCoreDataTool } from './core-data-tools';

const doc = docFromTimeline({
  fps: 30, width: 1920, height: 1080, selectedId: null,
  trackOrder: ['A1'], tracks: { A1: { kind: 'audio' } },
  items: [{ id: 'audio', track: 'A1', startFrame: 0, durationInFrames: 60, srcInFrame: 7, playbackRate: 2, name: 'audio', kind: 'audio', src: '/media/a.mp3', sourceAssetId: 'asset-a', volume: 0.7, fadeInFrames: 2, fadeOutFrames: 5, keyframes: { volume: [{ frame: 0, value: 1, easing: 'easeOut' }] } }],
});
doc.assets.push({ id: 'asset-a', name: 'audio', kind: 'audio', src: '/media/a.mp3', durationInFrames: 200 });
const draft = makeDraft(doc);
const ctx = { commands: draft.commands, getState: draft.getState, getDoc: draft.getDoc, getCreativeMode: () => null, templates: [], audio: [] } as AgentContext;
const result = execCoreDataTool('read_timeline', {}, ctx) as { items: Array<Record<string, unknown>> };
assert.deepEqual(
  {
    src: result.items[0]?.src,
    sourceAssetId: result.items[0]?.sourceAssetId,
    resolvedSourceAssetId: result.items[0]?.resolvedSourceAssetId,
    linkStatus: result.items[0]?.linkStatus,
    keyframes: result.items[0]?.keyframes,
    transform: result.items[0]?.transform,
    filters: result.items[0]?.filters,
    volume: result.items[0]?.volume,
    fadeInFrames: result.items[0]?.fadeInFrames,
    fadeOutFrames: result.items[0]?.fadeOutFrames,
    sourceStartFrame: result.items[0]?.sourceStartFrame,
    sourceDurationInFrames: result.items[0]?.sourceDurationInFrames,
    sourceEndFrameExclusive: result.items[0]?.sourceEndFrameExclusive,
  },
  {
    src: '/media/a.mp3', sourceAssetId: 'asset-a', resolvedSourceAssetId: 'asset-a', linkStatus: 'linked',
    keyframes: { volume: [{ frame: 0, value: 1, easing: 'easeOut' }] }, transform: null, filters: null, volume: 0.7, fadeInFrames: 2, fadeOutFrames: 5,
    sourceStartFrame: 7, sourceDurationInFrames: 120, sourceEndFrameExclusive: 127,
  },
  'read_timeline shares the full media/state projection',
);
assert.equal(result.items[0]?.playbackRate, 2, 'read_timeline reports clip speed directly');

{
  const roundTripDoc = docFromTimeline({
    fps: 30, width: 1080, height: 1920, selectedId: null,
    trackOrder: ['V2', 'V1', 'A1'],
    tracks: { V2: { kind: 'video', name: 'Text', collapsed: true }, V1: { kind: 'video', locked: true }, A1: { kind: 'audio', muted: true } },
    items: [
      { id: 'shot1', track: 'V1', startFrame: 0, durationInFrames: 30, name: 'Shot 1', kind: 'solid' },
      { id: 'shot2', track: 'V1', startFrame: 30, durationInFrames: 30, name: 'Shot 2', kind: 'solid' },
      { id: 'cue', track: 'A1', startFrame: 0, durationInFrames: 30, name: 'Cue', kind: 'audio', src: '/media/c.wav' },
    ],
    transitions: [{
      id: 'tr', type: 'soft-wipe', durationInFrames: 10, outgoingItemId: 'shot1', incomingItemId: 'shot2', trackId: 'V1',
      enabled: false, direction: 'up',
    }],
    linkGroups: [{ id: 'lock', mode: 'sync-lock', anchorItemId: 'shot1', itemIds: ['shot1', 'cue'] }],
    watermark: { enabled: true, text: 'clonk', position: 'tl', opacity: 0.4 },
  });
  const roundTripDraft = makeDraft(roundTripDoc);
  const read = execCoreDataTool('read_timeline', {}, { ...ctx, getState: roundTripDraft.getState, getDoc: roundTripDraft.getDoc }) as {
    items: Array<{ id: string; playbackRate: number; linkGroups: unknown[] }>;
    tracks: Array<Record<string, unknown>>;
    transitions: Array<Record<string, unknown>>;
    linkGroups: unknown[];
    watermark: unknown;
  };
  assert.deepEqual(read.tracks.map((track) => [track.alias, track.order, track.locked, track.muted, track.collapsed, track.name ?? null]), [
    ['V2', 1, false, false, true, 'Text'],
    ['V1', 0, true, false, false, null],
    ['A1', 0, false, true, false, null],
  ], 'tracks carry visual order, edit_track order and every flag');
  assert.deepEqual(read.items.map((item) => [item.id, item.playbackRate]), [['shot1', 1], ['shot2', 1], ['cue', 1]], 'unset speed reads as 1');
  assert.deepEqual(read.items.find((item) => item.id === 'cue')?.linkGroups, [{ id: 'lock', mode: 'sync-lock', anchorItemId: 'shot1' }], 'per-item link membership');
  assert.deepEqual(read.items.find((item) => item.id === 'shot2')?.linkGroups, [], 'unlinked items list no groups');
  assert.deepEqual(read.linkGroups, [{ id: 'lock', mode: 'sync-lock', anchorItemId: 'shot1', itemIds: ['shot1', 'cue'] }]);
  assert.deepEqual(
    { enabled: read.transitions[0]?.enabled, direction: read.transitions[0]?.direction, customFrag: read.transitions[0]?.customFrag },
    { enabled: false, direction: 'up', customFrag: null },
    'transition direction and on/off are readable',
  );
  assert.deepEqual(read.watermark, { enabled: true, text: 'clonk', position: 'tl', opacity: 0.4 }, 'watermark is readable');
}
console.log('core-data-tools.verify: shared timeline projection passed');
