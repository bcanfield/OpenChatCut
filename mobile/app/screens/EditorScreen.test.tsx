import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectDoc, Timeline, TimelineItem, TrackFlags } from '../../../src/editor/types.ts';
import type { MobileProjectDetail } from '../api.ts';
import { ClipToolbar } from '../ClipToolbar.tsx';
import { lanesOf, sequenceOf } from '../timeline.ts';
import { cutsOf } from '../transitions.ts';
import { clipActions } from '../trim.ts';
import { keyboardViewport } from '../useKeyboard.ts';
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
    item('line', 'track_voice', 189, 57, { name: 'voice.wav', kind: 'audio', src: '/media/uploads/voice.wav', fadeOutFrames: 12 }),
    item('title', 'track_far', 0, 24, { name: 'Title', kind: 'text' }),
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
  waveforms: {},
  comments: [],
};
const sequence = sequenceOf(detail)!;
const lanes = lanesOf(sequence);
const noop = () => {};
const idle = { busy: false, error: null, dismiss: noop };
const render = (props: Partial<EditorViewProps>) => renderToStaticMarkup(
  <EditorView state={{ status: 'ready', data: detail, loadedAt: 0 }} sequence={sequence} lanes={lanes}
    playback={{ frame: 75, playing: false, seek: noop, step: noop, toggle: noop }} frame={75}
    selectedId={null} onSelect={noop} edge="end" drag={null} edit={idle} onTrim={noop} onAction={noop} onVolume={noop}
    preview={<div className="fake-player" />} {...props} />,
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
assert.doesNotMatch(html, /class="clipbar"/);
assert.doesNotMatch(html, /tl-handle/, 'no handles without a selection');

// The timeline: ruler, a fixed playhead, a filmstrip lane, collapsed bars past four lanes.
assert.match(html, /class="tl-tick"[^>]*>0s</);
assert.match(html, /class="tl-playhead"/);
assert.equal((html.match(/class="tl-lane[ "]/g) ?? []).length, 5);
assert.match(render({ selectedId: 'line' }), /<i class="tl-fade tl-fade-out" style="width:\d+(\.\d+)?px"><\/i>/, 'a clip with a fade draws its ramp');
assert.doesNotMatch(html, /tl-fade-in/);
assert.equal((html.match(/tl-lane-strip/g) ?? []).length, 1);
assert.equal((html.match(/tl-lane-bar/g) ?? []).length, 4);
assert.match(html, /background-image:url\(&quot;\/api\/filmstrip\?src=a&quot;\)/, 'a clip with a strip draws it');
assert.equal((html.match(/background-image/g) ?? []).length, 1, 'a clip without one is plain');
assert.match(html, /aria-label="s1_t3\.mp4, 1\.5s"/);
assert.match(html, /<span class="tl-clip-label">1\.5s<\/span>/, 'video clips are labelled with their length');
assert.match(html, /aria-pressed="false"/);

// Selecting (screen 3): the clip gets the accent and a handle outside each edge, its
// collapsed lane opens, and the clip toolbar replaces the root toolbar.
const selected = render({ selectedId: 'line' });
assert.match(selected, /tl-clip-voice tl-clip-selected" [^>]*aria-pressed="true"/);
assert.equal((selected.match(/tl-lane-bar/g) ?? []).length, 3);
assert.match(selected, /class="tl-handle tl-handle-start"[^>]*aria-label="Trim the in edge" aria-pressed="false"/);
assert.match(selected, /class="tl-handle tl-handle-end tl-handle-on"[^>]*aria-label="Trim the out edge" aria-pressed="true"/);
assert.match(selected, /role="toolbar" aria-label="voice\.wav tools"/);
assert.match(selected, /aria-label="Done with this clip"/);
// The playhead (75) is before the voice line (189–246): no split, and its out edge can't reach the playhead.
const tools = (markup: string) => Object.fromEntries([...markup.matchAll(/class="clipbar-tool[^"]*" aria-label="([^"]+)"( disabled="")?/g)]
  .map((match) => [match[1], !match[2]]));
assert.deepEqual(tools(selected), {
  'Nudge the out edge back a frame': true,
  'Nudge the out edge on a frame': true,
  'Trim the out edge to the playhead': false,
  'Split at the playhead': false,
  'Volume of voice.wav': true,
  'Delete voice.wav': true,
});
// On a V1 shot with the playhead inside it, Split and To playhead light up; the in edge's names follow the edge.
const shot = render({ selectedId: 'shot2', edge: 'start', frame: 50 });
assert.deepEqual(tools(shot), {
  'Nudge the in edge back a frame': false,
  'Nudge the in edge on a frame': true,
  'Trim the in edge to the playhead': true,
  'Split at the playhead': true,
  'Volume of s4_t1.mp4': true,
  'Delete s4_t1.mp4': true,
});
assert.match(shot, /<b>−1f<\/b><span>in edge<\/span>/);
// Delete takes two taps: the first arms it (the confirm state, rendered here directly).
assert.match(shot, /class="clipbar-tool clipbar-delete" aria-label="Delete s4_t1\.mp4"[^>]*>.*<span>Delete<\/span>/);
const armed = renderToStaticMarkup(<ClipToolbar name="s4_t1.mp4" edge="end" busy={false} armed
  actions={clipActions(lanes[0]!.clips[1]!.item, lanes[0]!, 'end', 50, [])} onAction={noop} onClose={noop} />);
assert.match(armed, /class="clipbar-tool clipbar-delete clipbar-armed" aria-label="Tap again to delete s4_t1\.mp4"[^>]*>.*<span>Confirm<\/span>/);
// While an edit is in flight every tool waits and the handles are gone.
const busy = render({ selectedId: 'shot2', frame: 50, edit: { ...idle, busy: true } });
assert.ok(Object.values(tools(busy)).every((enabled) => !enabled));
assert.doesNotMatch(busy, /tl-handle/);
assert.match(busy, /aria-busy="true"/);
// A failed edit says why.
assert.match(render({ selectedId: 'shot2', edit: { ...idle, error: 'Nothing changed: the editor refused the edit.' } }),
  /<p class="editor-toast" role="alert"><span>Nothing changed: the editor refused the edit\.<\/span><button type="button">OK<\/button><\/p>/);
// Dragging the out edge 6 frames in: the clip is drawn trimmed and the preview says where the edge lands.
const dragging = render({ selectedId: 'shot2', drag: { edge: 'end', timing: { startFrame: 36, durationInFrames: 60 }, held: 75, saving: false } });
assert.match(dragging, /<span class="editor-edge">OUT · 0:04\.00 · −6f<\/span>/);
assert.match(dragging, /aria-label="s4_t1\.mp4, 2\.5s"/, 'drawn at its draft length');
assert.doesNotMatch(render({ selectedId: 'shot2', drag: { edge: 'end', timing: { startFrame: 36, durationInFrames: 60 }, held: 75, saving: true } }),
  /editor-edge/, 'saving: the preview is back on the playhead');
assert.doesNotMatch(render({ selectedId: 'gone' }), /class="clipbar"/, 'a selection an edit removed shows nothing');

// Volume (screen 4): only clips with sound get the tool, and the open sheet takes the timeline's and the toolbar's place.
assert.doesNotMatch(render({ selectedId: 'title' }), /Volume of/, 'a text clip has no Volume tool');
const sheet = render({ selectedId: 'line', sheet: <section className="fake-sheet" /> });
assert.match(sheet, /<div class="editor-transport">.*<\/div><section class="fake-sheet"><\/section><\/div>$/, 'the sheet sits under the transport');
assert.doesNotMatch(sheet, /class="tl"|class="clipbar"/);
assert.match(render({ selectedId: 'line', sheet: <section />, edit: { ...idle, error: 'Nothing changed' } }), /editor-toast/, 'a failed save still says why');

// Captions (screen 5): with nothing selected the root toolbar opens the sheet; a clip with words gets a Text tool.
assert.match(render({ onCaptions: noop }), /<div class="clipbar" role="toolbar" aria-label="Tools">.*<span>Captions<\/span><\/button>/);
assert.match(render({ onCaptions: noop, onAgent: noop }), /<span>Captions<\/span><\/button><button type="button" class="clipbar-tool">.*<span>Agent<\/span><\/button>/,
  'the root toolbar opens the agent sheet (screen 8)');
assert.doesNotMatch(render({}), /aria-label="Tools"/, 'no root toolbar without a handler');
assert.doesNotMatch(render({ onCaptions: noop, selectedId: 'line' }), /aria-label="Tools"/, 'a selection shows the clip toolbar instead');
assert.doesNotMatch(render({ onCaptions: noop, sheet: <section /> }), /aria-label="Tools"/, 'a sheet takes its place');
assert.match(render({ selectedId: 'title', onText: noop }), /aria-label="Words of Title"[^>]*>.*<span>Text<\/span>/);
assert.doesNotMatch(render({ selectedId: 'line', onText: noop }), /Words of/, 'a sound has no words');
// The keyboard: the editor fits the space above it and the preview shrinks (CSS).
assert.match(render({ keyboard: { height: 400, top: 120 } }), /^<div class="editor editor-kb" style="height:400px;transform:translateY\(120px\)">/);
assert.match(html, /^<div class="editor">/);
assert.deepEqual(keyboardViewport(844, { height: 420.4, offsetTop: 300 }), { height: 420, top: 300 });
assert.equal(keyboardViewport(844, { height: 790, offsetTop: 0 }), null, 'a toolbar’s worth of difference is no keyboard');
assert.equal(keyboardViewport(844, null), null);

// Transitions (screen 6): with onCut, each cut gets a button, filled when it has a transition and named for it;
// not on the selected clip's lane (its handles sit there), nor while an edit is in flight.
const cutButtons = (markup: string) => [...markup.matchAll(/<button type="button" class="(tl-cut[^"]*)" style="left:([\d.]+)px" aria-label="([^"]+)"/g)]
  .map((match) => [match[1], Number(match[2]), match[3]]);
const cuts = lanes.flatMap((lane) => cutsOf(lane, timeline.transitions));
const pxPerFrame = 390 / (sequence.durationInFrames / 24) / 24; // the whole reel across the default 390 px
assert.deepEqual(cutButtons(render({ cuts, onCut: noop })), [['tl-cut', 195 + 36 * pxPerFrame, 'V1 cut 1: no transition']]);
assert.deepEqual(cutButtons(render({ cuts })), [], 'no handler, no buttons');
const withTransition = { ...detail, doc: { ...detail.doc, timelines: [{ ...timeline, transitions: [
  { id: 't', type: 'whip-pan' as const, durationInFrames: 12, outgoingItemId: 'shot1', incomingItemId: 'shot2', trackId: 'track_v1', enabled: false },
] }] } as unknown as ProjectDoc };
const transitionSequence = sequenceOf(withTransition)!;
assert.deepEqual(cutButtons(render({ onCut: noop, state: { status: 'ready', data: withTransition, loadedAt: 0 }, sequence: transitionSequence,
  lanes: lanesOf(transitionSequence), cuts: lanesOf(transitionSequence).flatMap((lane) => cutsOf(lane, transitionSequence.timeline.transitions)) }))
  .map(([className, , label]) => [className, label]), [['tl-cut tl-cut-off', 'V1 cut 1: Whip Pan, off']]);
assert.deepEqual(cutButtons(render({ cuts, onCut: noop, selectedId: 'shot2' })), [], 'the selected clip\'s lane shows its handles instead');
assert.equal(cutButtons(render({ cuts, onCut: noop, selectedId: 'line' })).length, 1, 'other lanes keep theirs');
assert.deepEqual(cutButtons(render({ cuts, onCut: noop, edit: { ...idle, busy: true } })), []);

// Review | Edit (screen 7): the switch in the top bar; in review the review sheet takes the timeline's and the toolbars' place.
assert.doesNotMatch(html, /editor-mode/, 'no switch without onMode');
const editing = render({ onMode: noop, onCaptions: noop });
assert.match(editing, /<span class="editor-mode" role="group" aria-label="Mode"><button type="button" aria-pressed="false">Review<\/button><button type="button" aria-pressed="true">Edit<\/button><\/span>/);
const reviewing = render({ onMode: noop, onCaptions: noop, mode: 'review', sheet: <section className="rev" /> });
assert.match(reviewing, /aria-pressed="true">Review</);
assert.match(reviewing, /<section class="rev"><\/section>/);
assert.doesNotMatch(reviewing, /class="tl"|class="clipbar"/, 'no timeline or toolbar under the review sheet');
assert.match(reviewing, /class="editor-transport"/, 'the transport stays');

// Loading, error and no-sequence states.
assert.match(render({ state: { status: 'loading' } }), /Loading…/);
assert.match(render({ state: { status: 'error', message: 'project not found' } }), /Couldn&#x27;t open this project: project not found/);
assert.match(render({ sequence: null, lanes: [] }), /no sequence to play/);

// Export (screen 9): a pill at the right of the top bar, after Review | Edit; it shows a running export's progress.
const withExport = render({ onMode: noop, onExport: noop });
assert.match(withExport, /<\/span><button type="button" class="editor-export">Export<\/button><\/header>/);
assert.match(render({ onExport: noop, exportLabel: '45%' }), /<button type="button" class="editor-export" aria-label="Export, 45%">45%<\/button>/);
assert.doesNotMatch(html, /editor-export/, 'no Export without onExport');
const exportOpen = render({ onExport: noop, onCaptions: noop, sheet: <section className="sheet" aria-label="Export" /> });
assert.doesNotMatch(exportOpen, /class="tl"|class="clipbar"/, 'the export sheet takes the timeline zone');

console.log('EditorScreen.test: layout, transport, timeline lanes, filmstrip, selection, clip toolbar, trim drag, volume tool and sheet, captions and text tools, cut buttons, review mode, the Export button, keyboard, fade ramps and states passed');
