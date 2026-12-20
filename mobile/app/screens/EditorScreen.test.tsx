import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectDoc, Timeline, TimelineItem, TrackFlags } from '../../../src/editor/types.ts';
import type { MobileProjectDetail } from '../api.ts';
import { lanesOf, sequenceOf } from '../timeline.ts';
import { EditorView, type EditorViewProps } from './EditorScreen.tsx';

const item = (id: string, track: string, startFrame: number, durationInFrames: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, track, startFrame, durationInFrames, name: id, kind: 'video', ...extra });
const audioTracks = ['far', 'mid', 'near', 'voice'];
const timeline: Timeline = {
  id: 'tl', name: 'Sequence', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['track_v1', ...audioTracks.map((name) => `track_${name}`)],
  tracks: {
    track_v1: { kind: 'video', name: 'V1' },
    ...Object.fromEntries(audioTracks.map((name): [string, TrackFlags] => [`track_${name}`, { kind: 'audio', name }])),
  },
  items: [
    item('shot1', 'track_v1', 0, 36, { name: 's1_t3.mp4', src: '/media/uploads/a.mp4', srcInFrame: 81 }),
    item('shot2', 'track_v1', 36, 66, { name: 's4_t1.mp4', src: '/media/uploads/b.mp4' }),
    item('line', 'track_voice', 189, 57, { name: 'voice.wav', kind: 'audio' }),
  ],
};
const detail: MobileProjectDetail = {
  project: {
    id: 'p1', name: 'stonemason-ohio-1890', updatedAt: 0, durationSec: 4.25, fps: 24, width: 1080, height: 1920,
    thumbUrl: null, reviewStatus: null,
  },
  doc: { version: 1, assets: [], mediaFolders: [], timelines: [timeline], activeTimelineId: 'tl' } as unknown as ProjectDoc,
  timelineId: 'tl',
  filmstrips: { '/media/uploads/a.mp4': { url: '/api/filmstrip?src=a', sourceFrames: 240 } },
};
const sequence = sequenceOf(detail)!;
const lanes = lanesOf(sequence);
const noop = () => {};
const render = (props: Partial<EditorViewProps>) => renderToStaticMarkup(
  <EditorView state={{ status: 'ready', data: detail, loadedAt: 0 }} sequence={sequence} lanes={lanes}
    playback={{ frame: 75, playing: false, seek: noop, step: noop, toggle: noop }}
    selectedId={null} onSelect={noop} preview={<div className="fake-player" />} {...props} />,
);

// The stack: top bar, the preview slot, transport, timeline; no clip bar without a selection.
const html = render({});
assert.match(html, /<span class="editor-name">stonemason-ohio-1890<\/span>/);
assert.match(html, /href="#\/"/);
assert.match(html, /<div class="editor-preview"><div class="fake-player"><\/div><\/div>/);
assert.match(html, /<b>0:03\.03<\/b> \/ 0:10\.06/, 'timecode: playhead / sequence length');
assert.match(html, /aria-label="Play"/);
assert.match(render({ playback: { frame: 0, playing: true, seek: noop, step: noop, toggle: noop } }), /aria-label="Pause"/);
assert.match(html, /aria-label="Back one frame"/);
assert.match(html, /aria-label="Forward one frame"/);
assert.doesNotMatch(html, /editor-clipbar/);

// The timeline: ruler, a fixed playhead, a filmstrip lane, collapsed bars past four lanes.
assert.match(html, /class="tl-tick"[^>]*>0s</);
assert.match(html, /class="tl-playhead"/);
assert.equal((html.match(/class="tl-lane[ "]/g) ?? []).length, 5);
assert.equal((html.match(/tl-lane-strip/g) ?? []).length, 1);
assert.equal((html.match(/tl-lane-bar/g) ?? []).length, 4);
assert.match(html, /background-image:url\(&quot;\/api\/filmstrip\?src=a&quot;\)/, 'a clip with a strip draws it');
assert.equal((html.match(/background-image/g) ?? []).length, 1, 'a clip without one is plain');
assert.match(html, /aria-label="s1_t3\.mp4, 1\.5s"/);
assert.match(html, /<span class="tl-clip-label">1\.5s<\/span>/, 'video clips are labelled with their length');
assert.match(html, /aria-pressed="false"/);

// Selecting: the clip gets the accent, its collapsed lane opens, the clip bar names it.
const selected = render({ selectedId: 'line' });
assert.match(selected, /tl-clip-voice tl-clip-selected" [^>]*aria-pressed="true"/);
assert.equal((selected.match(/tl-lane-bar/g) ?? []).length, 3);
assert.match(selected, /<b class="editor-clip-name">voice\.wav<\/b>/);
assert.match(selected, /A4 · 0:07\.21–0:10\.06 · 2\.3s/);
assert.match(selected, /aria-label="Clear selection"/);
assert.doesNotMatch(render({ selectedId: 'gone' }), /editor-clipbar/, 'a selection an edit removed shows nothing');

// Loading, error and no-sequence states.
assert.match(render({ state: { status: 'loading' } }), /Loading…/);
assert.match(render({ state: { status: 'error', message: 'project not found' } }), /Couldn&#x27;t open this project: project not found/);
assert.match(render({ sequence: null, lanes: [] }), /no sequence to play/);

console.log('EditorScreen.test: layout, transport, timeline lanes, filmstrip, selection and states passed');
