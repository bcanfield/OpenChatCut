// Runnable check: `npx tsx src/agent/tools/read-project-tools.verify.ts`.
import assert from 'node:assert/strict';
import { activeEditorState } from '../../../composition/editor/types';
import { CURRENT_PROJECT_VERSION } from '../../../shared/project-version.js';
import type { ProjectDoc, Timeline } from '../../../composition/editor/types';
import type { AgentContext } from '../context';
import { execReadProjectTool } from './read-project-tools';
import { READ_PROJECT_TOOL_SCHEMAS } from './schemas/read-project-tools';

const timeline: Timeline = {
  id: 'timeline-active',
  name: 'Active',
  order: 0,
  fps: 30,
  width: 1920,
  height: 1080,
  selectedId: null,
  tracks: { video: { kind: 'video' } },
  trackOrder: ['video'],
  items: [],
};
const doc: ProjectDoc = {
  version: CURRENT_PROJECT_VERSION,
  assets: [],
  mediaFolders: [],
  timelines: [timeline],
  activeTimelineId: timeline.id,
};
const context = {
  commands: {},
  getState: () => activeEditorState(doc),
  getDoc: () => doc,
  getCreativeMode: () => null,
  templates: [],
  audio: [],
  getProjectId: () => 'session-project',
} as unknown as AgentContext;

const filtered = await execReadProjectTool(
  'read_project',
  { projectId: 'ignored-other-project', itemId: 'missing', assetId: 'missing' },
  context,
);
if (!filtered || typeof filtered !== 'object'
  || !('projectId' in filtered) || !('timeline' in filtered) || !('mediaPool' in filtered)) {
  assert.fail('read_project should return the documented overview object');
}
assert.equal(filtered.projectId, 'session-project', 'projectId input cannot retarget the current session');
const timelineResult = filtered.timeline;
const mediaPoolResult = filtered.mediaPool;
if (!timelineResult || typeof timelineResult !== 'object' || !('items' in timelineResult)) {
  assert.fail('timeline overview should contain items');
}
if (!mediaPoolResult || typeof mediaPoolResult !== 'object' || !('assets' in mediaPoolResult)) {
  assert.fail('media-pool overview should contain assets');
}
assert.deepEqual(timelineResult.items, [], 'unmatched item filters return an empty array');
assert.deepEqual(mediaPoolResult.assets, [], 'unmatched asset filters return an empty array');

const missingTimeline = await execReadProjectTool(
  'read_project',
  { timelineId: 'missing' },
  context,
);
if (!missingTimeline || typeof missingTimeline !== 'object' || !('error' in missingTimeline)) {
  assert.fail('missing timeline should return an error object');
}
assert.match(String(missingTimeline.error ?? ''), /timeline/i, 'unknown timeline references return an error');

{
  // Every owner edit read_project must expose for a round trip.
  const owned: Timeline = {
    ...timeline,
    trackOrder: ['cap', 'video', 'audio'],
    tracks: {
      cap: {
        kind: 'caption',
        captions: {
          enabled: true, template: 'plain', pacing: 'phrase', motionPreset: 'pop',
          styleOverride: { color: '#ffcc00', strokeWidth: 3 }, layout: { anchor: 'top-center', offsetYRatio: 0.1 },
        },
      },
      video: { kind: 'video', collapsed: true },
      audio: { kind: 'audio', muted: true },
    },
    items: [
      { id: 'a', track: 'video', startFrame: 0, durationInFrames: 30, name: 'A', kind: 'video', src: '/a.mp4', playbackRate: 1.5 },
      { id: 'b', track: 'video', startFrame: 30, durationInFrames: 30, name: 'B', kind: 'video', src: '/b.mp4' },
    ],
    transitions: [{
      id: 't', type: 'custom-shader', durationInFrames: 8, outgoingItemId: 'a', incomingItemId: 'b', trackId: 'video',
      customFrag: 'frag', customUniforms: { u_amount: 0.5 }, customLabel: 'Seam',
    }],
    linkGroups: [{ id: 'g', mode: 'linked', anchorItemId: 'a', itemIds: ['a', 'b'] }],
  };
  const ownedDoc: ProjectDoc = { ...doc, timelines: [owned] };
  const result = await execReadProjectTool('read_project', { view: 'timeline' }, {
    ...context,
    getState: () => activeEditorState(ownedDoc),
    getDoc: () => ownedDoc,
  }) as { timeline: Record<string, unknown> & {
    tracks: Array<Record<string, unknown>>;
    items: Array<Record<string, unknown>>;
    transitions: Array<Record<string, unknown>>;
    captionTracks: Array<Record<string, unknown>>;
  } };
  const view = result.timeline;
  assert.deepEqual(view.tracks.map((track) => [track.id, track.order, track.muted, track.collapsed]), [
    ['cap', 0, false, false], ['video', 0, false, true], ['audio', 0, true, false],
  ], 'track order and collapse/mute flags');
  assert.deepEqual(view.items.map((item) => [item.id, item.playbackRate, (item.linkGroups as unknown[]).length]), [['a', 1.5, 1], ['b', 1, 1]]);
  assert.deepEqual(view.linkGroups, [{ id: 'g', mode: 'linked', anchorItemId: 'a', itemIds: ['a', 'b'] }]);
  assert.deepEqual(
    [view.transitions[0]?.enabled, view.transitions[0]?.customFrag, view.transitions[0]?.customUniforms, view.transitions[0]?.customLabel],
    [true, 'frag', { u_amount: 0.5 }, 'Seam'],
    'custom shader transitions are readable',
  );
  assert.deepEqual(view.watermark, { enabled: false, text: '', position: 'br', opacity: 0.7 }, 'default watermark is reported');
  assert.deepEqual(
    [view.captionTracks[0]?.motionPreset, view.captionTracks[0]?.styleOverride, view.captionTracks[0]?.layout],
    ['pop', { color: '#ffcc00', strokeWidth: 3 }, { anchor: 'top-center', offsetYRatio: 0.1 }],
    'caption styling is readable',
  );
}

const schemaDescription = READ_PROJECT_TOOL_SCHEMAS[0]!.description ?? '';
assert.match(schemaDescription, /currently targeted by this agent session/);
assert.match(schemaDescription, /return an error/);
assert.match(schemaDescription, /empty item\/asset arrays/);
assert.match(schemaDescription, /selectedId/);

console.log('read-project-tools.verify: session targeting and documented failure/filter semantics ok');
