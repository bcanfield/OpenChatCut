// Round trip for owner-editable state the external agent reads and writes back:
// transition direction/on-off/custom shader/audio cross-fade, zoom ease frames,
// reframe curve and label, clip names, voice isolation and link groups. Everything
// read_timeline / read_project reports here must be writable through edit_item or
// manage_link_group so a rebuild reproduces it.
//   node scripts/run-check.mjs src/agent/tools/edit-item-roundtrip.verify.ts
import assert from 'node:assert/strict';
import { makeDraft } from '../../editor/store';
import type { MediaAsset, ProjectDoc, Timeline, TimelineItem, TransitionItem, ZoomEffect } from '../../../composition/editor/types';
import { CURRENT_PROJECT_VERSION } from '../../../shared/project-version';
import type { AgentContext } from '../context';
import { execCoreDataTool } from './core-data-tools';
import { execEditItemTool } from './edit-item-tools';
import { execManageLinkGroup } from './link-group-tools';
import { execReadProjectTool } from './read-project-tools';

const FRAG = [
  '#version 300 es',
  'precision highp float;',
  'uniform sampler2D u_outgoing;',
  'uniform sampler2D u_incoming;',
  'uniform float u_progress;',
  'uniform float u_amount;',
  'in vec2 v_texCoord;',
  'out vec4 fragColor;',
  'void main() {',
  '  fragColor = mix(texture(u_outgoing, v_texCoord), texture(u_incoming, v_texCoord), u_progress * u_amount);',
  '}',
].join('\n');

const clip = (id: string, track: string, start: number, kind: TimelineItem['kind'], src: string): TimelineItem => ({
  id, track, startFrame: start, durationInFrames: 60, name: id, kind, src,
});
const assets: MediaAsset[] = [
  { id: 'iso', name: 'iso.wav', kind: 'audio', src: '/media/iso.wav', durationInFrames: 120 },
];

function project(): ProjectDoc {
  const timeline: Timeline = {
    id: 'tl', name: 'tl', order: 0, fps: 30, width: 1080, height: 1920, selectedId: null,
    trackOrder: ['V1', 'A1'],
    tracks: { V1: { kind: 'video' }, A1: { kind: 'audio' } },
    items: [
      clip('a', 'V1', 0, 'video', '/media/a.mp4'),
      clip('b', 'V1', 60, 'video', '/media/b.mp4'),
      clip('c', 'A1', 0, 'audio', '/media/c.wav'),
      clip('d', 'A1', 60, 'audio', '/media/d.wav'),
    ],
  };
  return { version: CURRENT_PROJECT_VERSION, assets: [...assets], mediaFolders: [], timelines: [timeline], activeTimelineId: 'tl' };
}

function contextOf(draft: ReturnType<typeof makeDraft>): AgentContext {
  return {
    commands: draft.commands,
    getState: draft.getState,
    getDoc: draft.getDoc,
    getCreativeMode: () => null,
    templates: [],
    audio: [],
  };
}

async function edit(ctx: AgentContext, args: Record<string, unknown>) {
  return await execEditItemTool('edit_item', args, ctx) as { ok?: boolean; error?: string; results?: Array<Record<string, unknown>> };
}

const transitionOf = (ctx: AgentContext, incoming: string): TransitionItem | undefined =>
  ctx.getState().transitions?.find((transition) => transition.incomingItemId === incoming);
const itemOf = (ctx: AgentContext, id: string): TimelineItem => ctx.getState().items.find((item) => item.id === id)!;

const source = contextOf(makeDraft(project()));

// ── transitions: direction, on/off, inline custom shader, audio cross-fade ──
{
  const added = await edit(source, {
    adds: [
      { type: 'transition', assetId: 'builtin:tr-soft-wipe', incomingItemId: 'b', durationInFrames: 12, direction: 'up', enabled: false },
      { type: 'transition', assetId: 'builtin:tr-audio-cross-fade', incomingItemId: 'd', durationInFrames: 10 },
    ],
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  assert.deepEqual(
    [transitionOf(source, 'b')?.type, transitionOf(source, 'b')?.direction, transitionOf(source, 'b')?.enabled],
    ['soft-wipe', 'up', false],
    'a transition add sets direction and on/off',
  );
  assert.equal(transitionOf(source, 'd')?.type, 'audio-cross-fade', 'audio cross-fades can be added on audio cuts');

  const toggled = await edit(source, {
    updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, enabled: true, direction: 'right' }],
  });
  assert.equal(toggled.ok, true, JSON.stringify(toggled));
  assert.deepEqual([transitionOf(source, 'b')?.enabled, transitionOf(source, 'b')?.direction], [true, 'right']);

  const custom = await edit(source, {
    updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, customFrag: FRAG, customUniforms: { u_amount: 0.8 }, customLabel: 'Seam' }],
  });
  assert.equal(custom.ok, true, JSON.stringify(custom));
  assert.deepEqual(
    [transitionOf(source, 'b')?.type, transitionOf(source, 'b')?.customLabel, transitionOf(source, 'b')?.customUniforms],
    ['custom-shader', 'Seam', { u_amount: 0.8 }],
    'an update can install a custom shader',
  );
  const uniformsOnly = await edit(source, {
    updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, customUniforms: { u_amount: 0.25 } }],
  });
  assert.equal(uniformsOnly.ok, true, JSON.stringify(uniformsOnly));
  assert.equal(transitionOf(source, 'b')?.customFrag, FRAG, 'uniform-only updates keep the shader');
  assert.deepEqual(transitionOf(source, 'b')?.customUniforms, { u_amount: 0.25 });

  const rejected = [
    { updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, direction: 'diagonal' }] },
    { updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, enabled: 'yes' }] },
    { updates: [{ type: 'transition', id: transitionOf(source, 'b')!.id, customFrag: 'void main() {}' }] },
    { updates: [{ type: 'transition', id: transitionOf(source, 'd')!.id, customUniforms: { u_amount: 1 } }] },
    { updates: [{ type: 'transition', id: transitionOf(source, 'd')!.id, assetId: 'builtin:tr-cross-dissolve' }] },
    { adds: [{ type: 'transition', assetId: 'builtin:tr-custom-shader', incomingItemId: 'b' }] },
    { adds: [{ type: 'transition', assetId: 'builtin:tr-audio-cross-fade', incomingItemId: 'b' }] },
  ];
  for (const args of rejected) {
    const result = await edit(source, args);
    assert.notEqual(result.ok, true, `rejected: ${JSON.stringify(args)}`);
  }
  assert.equal(transitionOf(source, 'b')?.type, 'custom-shader', 'rejected batches publish nothing');
}

// ── zoom: ease frames, reframe curve and label ──
{
  const keyframes = [
    { frame: 20, focalPointX: 0.7, focalPointY: 0.4, magnification: 2 },
    { frame: 0, focalPointX: 0.5, focalPointY: 0.5, magnification: 1.2 },
  ];
  const added = await edit(source, {
    adds: [{
      type: 'effect', targetItemId: 'a', assetId: 'builtin:zoom',
      propertyOverrides: { shape: 'punch', magnification: 1.8, easeInFrames: 4, easeOutFrames: 6, label: 'Hit', reframeCurve: { keyframes } },
    }],
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  const zoom = itemOf(source, 'a').zoom!;
  assert.deepEqual(
    [zoom.shape, zoom.magnification, zoom.easeInFrames, zoom.easeOutFrames, zoom.label, zoom.reframeCurve?.keyframes.map((k) => k.frame)],
    ['punch', 1.8, 4, 6, 'Hit', [0, 20]],
    'zoom add takes ease frames, label and a sorted reframe curve',
  );
  const updated = await edit(source, {
    updates: [{ type: 'effect', targetItemId: 'a', propertyOverrides: { easeInFrames: 2 } }],
  });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  assert.deepEqual([itemOf(source, 'a').zoom?.easeInFrames, itemOf(source, 'a').zoom?.reframeCurve?.keyframes.length], [2, 2], 'ease-only update keeps the curve');
  const badCurve = await edit(source, {
    updates: [{ type: 'effect', targetItemId: 'a', propertyOverrides: { reframeCurve: { keyframes: [{ frame: 0, focalPointX: 2, focalPointY: 0.5, magnification: 1 }] } } }],
  });
  assert.notEqual(badCurve.ok, true, 'out-of-range reframe keyframes are rejected');
}

// ── clip names and voice isolation ──
{
  const renamed = await edit(source, {
    updates: [
      { type: 'video', itemId: 'b', name: 'Shot 2' },
      { type: 'audio', itemId: 'c', voiceIsolation: { denoisedAssetId: 'iso', strength: 60 } },
    ],
  });
  assert.equal(renamed.ok, true, JSON.stringify(renamed));
  assert.equal(itemOf(source, 'b').name, 'Shot 2', 'clip renamed');
  assert.deepEqual([itemOf(source, 'c').denoisedSrc, itemOf(source, 'c').denoiseStrength], ['/media/iso.wav', 60], 'isolation attached');
}

// ── link groups ──
{
  const linked = execManageLinkGroup({ action: 'sync_lock', itemIds: ['a', 'c'], anchorItemId: 'a' }, source) as { ok: boolean; groupId: string };
  assert.equal(linked.ok, true);
  const read = execCoreDataTool('read_timeline', {}, source) as { items: Array<{ id: string; linkGroups: unknown[] }> };
  assert.deepEqual(read.items.find((item) => item.id === 'c')?.linkGroups, [{ id: linked.groupId, mode: 'sync-lock', anchorItemId: 'a' }]);
}

// ── round trip: rebuild a fresh copy from read output alone ──
{
  type ReadItem = { id: string; name: string; zoom: ZoomEffect | null; linkGroups: Array<{ id: string; mode: string }> };
  type ReadTransition = Omit<TransitionItem, 'customFrag' | 'customUniforms' | 'customLabel' | 'direction'> & {
    assetId: string; direction: string | null; customFrag: string | null; customUniforms: Record<string, number> | null; customLabel: string | null;
  };
  const read = execCoreDataTool('read_timeline', {}, source) as {
    items: ReadItem[]; transitions: ReadTransition[]; linkGroups: Array<{ mode: string; anchorItemId: string; itemIds: string[] }>;
  };
  const project_ = await execReadProjectTool('read_project', { view: 'timeline' }, source) as {
    timeline: { items: Array<{ id: string; voiceIsolation: { denoisedAssetId: string; strength: number } | null }> };
  };
  const target = contextOf(makeDraft(project()));
  const transitionAdds = read.transitions.map((transition) => ({
    type: 'transition',
    assetId: transition.assetId,
    incomingItemId: transition.incomingItemId,
    durationInFrames: transition.durationInFrames,
    enabled: transition.enabled,
    ...(transition.direction ? { direction: transition.direction } : {}),
    ...(transition.customFrag
      ? { customFrag: transition.customFrag, customUniforms: transition.customUniforms, customLabel: transition.customLabel }
      : {}),
  }));
  const zoomAdds = read.items.filter((item) => item.zoom).map((item) => ({
    type: 'effect', targetItemId: item.id, assetId: 'builtin:zoom', propertyOverrides: item.zoom,
  }));
  const kinds = new Map(target.getState().items.map((item) => [item.id, item.kind]));
  const updates = [
    ...read.items.map((item) => ({ type: kinds.get(item.id), itemId: item.id, name: item.name })),
    ...project_.timeline.items.filter((item) => item.voiceIsolation).map((item) => ({
      type: kinds.get(item.id), itemId: item.id, voiceIsolation: item.voiceIsolation,
    })),
  ];
  const rebuilt = await edit(target, { adds: [...transitionAdds, ...zoomAdds], updates });
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  for (const group of read.linkGroups) {
    execManageLinkGroup({ action: group.mode === 'sync-lock' ? 'sync_lock' : 'link', itemIds: group.itemIds, anchorItemId: group.anchorItemId }, target);
  }
  const again = execCoreDataTool('read_timeline', {}, target) as typeof read;
  const stripIds = (transitions: ReadTransition[]) => transitions
    .map(({ id: _id, ...rest }) => rest)
    .toSorted((a, b) => a.incomingItemId.localeCompare(b.incomingItemId));
  assert.deepEqual(stripIds(again.transitions), stripIds(read.transitions), 'transitions round-trip');
  assert.deepEqual(
    again.items.map((item) => [item.id, item.name, item.zoom, item.linkGroups.map((group) => group.mode)]),
    read.items.map((item) => [item.id, item.name, item.zoom, item.linkGroups.map((group) => group.mode)]),
    'names, zoom and link membership round-trip',
  );
  assert.deepEqual(
    [itemOf(target, 'c').denoisedSrc, itemOf(target, 'c').denoiseStrength],
    [itemOf(source, 'c').denoisedSrc, itemOf(source, 'c').denoiseStrength],
    'voice isolation round-trips',
  );
}

console.log('edit-item-roundtrip.verify: transitions, zoom, names, isolation and link groups round-trip');
