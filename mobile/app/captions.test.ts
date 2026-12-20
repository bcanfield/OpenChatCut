import assert from 'node:assert/strict';
import type { ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import {
  addText, cueEdit, edgeToFrame, hasWords, openCaptions, placementOf, seekInto, retime, rowAt, tapRow, textDraftOf, textPreview, textRows, textSave,
  type CueRow, type TextRow,
} from './captions.ts';
import { lanesOf, sequenceOf, type Sequence } from './timeline.ts';

// A reel at 24 fps: a title and a motion graphic with words over two shots, and a caption track with two cues (a pause between them).
const words = ['Stone', 'dust', 'could', 'kill', 'a', 'cutter.', 'He', 'knew', 'it.'].map((text, i) => {
  const at = 1000 + i * 300 + (i >= 6 ? 1500 : 0);
  return { id: `w${i}`, text, start: at, end: at + 250 };
});
const item = (id: string, track: string, kind: TimelineItem['kind'], startFrame: number, durationInFrames: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, track, kind, name: id, startFrame, durationInFrames, ...extra });
const timeline = {
  id: 'tl', name: 'Reel', order: 0, fps: 24, width: 1080, height: 1920, selectedId: null,
  trackOrder: ['C1', 'T', 'V1', 'A1'],
  tracks: {
    C1: { kind: 'caption', captions: { enabled: true, template: 'plain', pacing: 'phrase', words, offsetFrames: 0 } },
    T: { kind: 'video', name: 'text' }, V1: { kind: 'video' }, A1: { kind: 'audio' },
  },
  items: [
    item('shot1', 'V1', 'video', 0, 96, { src: '/media/uploads/a.mp4' }),
    item('shot2', 'V1', 'video', 96, 96, { src: '/media/uploads/b.mp4' }),
    item('title', 'T', 'text', 0, 29, { name: 'Title', props: { text: 'Stone cutter in Ohio · 1890', fontSize: 64, fontWeight: 700, bgEnabled: true } }),
    item('lower', 'T', 'motion-graphic', 46, 49, { name: 'Lower third', props: { title: 'Stone dust could kill a cutter', color: '#ffffff' }, transform: { y: 22 } }),
    item('vo', 'A1', 'audio', 0, 120, { src: '/media/uploads/vo.wav' }),
  ],
} as unknown as Timeline;
const doc = { version: 1, assets: [], mediaFolders: [], timelines: [timeline], activeTimelineId: 'tl' } as unknown as ProjectDoc;
const sequence = sequenceOf({ doc, timelineId: 'tl' }) as Sequence;
const lanes = lanesOf(sequence);
const textLane = lanes.find((lane) => lane.id === 'T')!;

// The list: text clips and cues in time order, each with its span in frames and what and where it is.
const rows = textRows(timeline);
assert.deepEqual(rows.map((row) => [row.kind, row.text, row.start, row.end, row.where]), [
  ['text', 'Stone cutter in Ohio · 1890', 0, 29, 'Text · V2'],
  ['cue', 'Stone dust could kill a cutter.', 24, 66, 'Caption · C1'],
  ['text', 'Stone dust could kill a cutter', 46, 95, 'Motion graphic · V2'],
  ['cue', 'He knew it.', 104, 124, 'Caption · C1'],
]);
// 'He' starts at 4300 ms, frame 103.2: it first shows on frame 104, where a tap seeks.
const [title, cue1, lower, cue2] = rows as [TextRow, CueRow, TextRow, CueRow];
assert.equal(lower.textKey, 'title', "a motion graphic's words are in its template's own field");
assert.ok(hasWords(lower.item) && !hasWords(timeline.items[0]!), 'shots have no words');
assert.equal(cue1.words.length, 6);
assert.ok(cue1.words.every((word) => 'wordRef' in word));
assert.deepEqual(cue1.next, cue2.words[0], "a cue knows the next cue's first word");
assert.equal(cue2.next, null);
assert.deepEqual(textRows({ ...timeline, tracks: { ...timeline.tracks, C1: { kind: 'caption', captions: { ...timeline.tracks!.C1!.captions!, enabled: false } } } })
  .map((row) => row.kind), ['text', 'text'], 'captions turned off show no cues');

// The row under the playhead is the latest to start; none in a gap.
assert.equal(rowAt(rows, 10)?.id, title.id);
assert.equal(rowAt(rows, 50)?.id, lower.id);
assert.equal(rowAt(rows, 100), null);
assert.equal(rowAt(rows, 103), null, 'not before the cue shows');

// A tap picks a row and seeks to it; a second tap edits it (a cue in place, a text clip in the editor).
let ui = openCaptions();
assert.deepEqual(ui, { picked: null, editing: null, text: null });
let tap = tapRow(ui, cue1);
assert.deepEqual(tap, { ui: { picked: cue1.id, editing: null, text: null }, seek: 24 });
tap = tapRow(tap.ui, cue1);
assert.deepEqual(tap, { ui: { picked: cue1.id, editing: cue1.id, text: null }, seek: null });
ui = tapRow(tapRow(tap.ui, title).ui, title).ui;
assert.deepEqual(ui, { picked: title.id, editing: null, text: { id: title.id, draft: null } });
const unnamed: CueRow = { ...cue1, words: [] };
assert.deepEqual(tapRow({ ...ui, picked: unnamed.id }, unnamed).ui.editing, null, "a cue whose words can't be named isn't edited");
assert.deepEqual(openCaptions('title'), { picked: 'title', editing: null, text: { id: 'title', draft: null } }, 'the Text tool opens on its clip');

// A cue's new words, as the desktop's cue editor writes them: the first word holds the line and starts a page,
// the rest hide, and the next cue's first word starts a page so it keeps its words.
const edit = cueEdit(cue1, '  Stone dust killed cutters. ')!;
assert.equal(edit.label, 'Caption · Stone dust killed cutters.');
assert.equal(edit.call.tool, 'edit_captions');
const args = edit.call.args as { action: string; captionTrackId: string; json: string };
assert.equal(args.action, 'display_text');
assert.equal(args.captionTrackId, 'C1');
const { overrides } = JSON.parse(args.json) as { overrides: Array<Record<string, unknown>> };
assert.deepEqual(overrides[0], { ...cue1.words[0], text: 'Stone dust killed cutters.', hidden: false, forcePageBreak: true });
assert.deepEqual(overrides.slice(1, 6), cue1.words.slice(1).map((word) => ({ ...word, hidden: true })));
assert.deepEqual(overrides[6], { ...cue2.words[0], forcePageBreak: true });
assert.equal(overrides.length, 7);
assert.equal(cueEdit(cue1, 'Stone dust could kill a cutter. '), null, 'the same words change nothing');
assert.equal(cueEdit(unnamed, 'x'), null);
const cleared = JSON.parse((cueEdit(cue2, ' ')!.call.args as { json: string }).json) as { overrides: unknown[] };
assert.deepEqual(cleared.overrides, cue2.words.map((word) => ({ ...word, hidden: true })), 'clearing a cue hides its words');
// A transcript with no stable word ids is named by word index.
const legacy = textRows({ ...timeline, tracks: { ...timeline.tracks, C1: { kind: 'caption', captions: {
  ...timeline.tracks!.C1!.captions!, words: words.map(({ id: _id, ...word }) => word),
} } } }).find((row): row is CueRow => row.kind === 'cue')!;
assert.deepEqual(legacy.words.slice(0, 2), [{ wordIndex: 0 }, { wordIndex: 1 }]);
assert.deepEqual(legacy.next, { wordIndex: 6 });

// A text clip's draft: its words, timing, height and preset (Box here; a motion graphic has no preset).
const saved = textDraftOf(title);
assert.deepEqual(saved, { text: 'Stone cutter in Ohio · 1890', timing: { startFrame: 0, durationInFrames: 29 }, y: 0, style: 'box' });
assert.equal(textDraftOf({ ...title, item: { ...title.item, props: { text: 'x' } } }).style, 'title', "the engine's defaults are the Title preset");
assert.equal(textDraftOf({ ...title, item: { ...title.item, props: { text: 'x', fontSize: 50 } } }).style, null, 'styled by hand');
assert.equal(textDraftOf(lower).style, null);
assert.equal(placementOf(textDraftOf(lower).y), 'bottom');
assert.equal(placementOf(7), null);

// Timing clamps as a trim does: the out edge stops at the next clip on its lane, the in edge at frame 0.
let draft = retime(title.item, textLane, [], saved, 'end', 40);
assert.deepEqual(draft.timing, { startFrame: 0, durationInFrames: 46 }, 'out edge stops at the motion graphic');
assert.equal(retime(title.item, textLane, [], saved, 'start', -1), saved, 'already at 0: unchanged');
draft = retime(title.item, textLane, [], draft, 'start', 6);
assert.deepEqual(draft.timing, { startFrame: 6, durationInFrames: 40 });
assert.deepEqual(edgeToFrame(title.item, textLane, [], saved, 'end', 20).timing, { startFrame: 0, durationInFrames: 20 });

// ✓ saves only what changed, in one edit: words and preset, height, in edge, then out edge.
draft = { ...draft, text: 'Ohio, 1890', y: -30, style: 'title' };
assert.deepEqual(textSave(title, saved, draft), {
  label: 'Text · Ohio, 1890',
  calls: [
    { tool: 'update_item_props', args: { itemId: 'title', props: { text: 'Ohio, 1890', fontSize: 96, fontWeight: 700, bgEnabled: false } } },
    { tool: 'edit_item', args: { updates: [{ type: 'text', itemId: 'title', transform: { y: -30 } }] } },
    { tool: 'set_item_timing', args: { itemId: 'title', trimStartFrames: 6 } },
    { tool: 'set_item_timing', args: { itemId: 'title', durationInFrames: 40 } },
  ],
});
assert.equal(textSave(title, saved, saved), null, 'nothing changed: nothing to send');
// Only the in edge moved: one trim, whose length follows from it.
assert.deepEqual(textSave(title, saved, retime(title.item, textLane, [], saved, 'start', 5))!.calls,
  [{ tool: 'set_item_timing', args: { itemId: 'title', trimStartFrames: 5 } }]);
// A motion graphic's words go to its own field.
assert.deepEqual(textSave(lower, textDraftOf(lower), { ...textDraftOf(lower), text: 'Dust kills' })!.calls,
  [{ tool: 'update_item_props', args: { itemId: 'lower', props: { title: 'Dust kills' } } }]);

// The preview plays exactly what ✓ would save.
const shown = textPreview(doc, sequence, title, saved, draft).sequence.timeline.items.find((candidate) => candidate.id === 'title')!;
assert.deepEqual([shown.startFrame, shown.durationInFrames, shown.transform?.y, shown.props], [6, 40, -30,
  { text: 'Ohio, 1890', fontSize: 96, fontWeight: 700, bgEnabled: false }]);

// The Text tool seeks into its clip unless the playhead is on it already.
assert.equal(seekInto(title.item, 10), null);
assert.equal(seekInto(lower.item, 10), 46);
assert.equal(seekInto(lower.item, 95), 46, 'its end is past it');

// New text: 2 s at the playhead, on the first text lane with room, else on a new lane on top (the next V alias).
assert.deepEqual(addText(timeline, lanes, 100, ' Later that day '), {
  label: 'Add text · Later that day',
  calls: [{ tool: 'edit_item', args: { adds: [{ type: 'text', text: 'Later that day', name: 'Later that day', track: 'T', fromFrame: 100, durationInFrames: 48 }] } }],
});
const busy = addText(timeline, lanes, 40, 'Overlap')!;
assert.deepEqual(busy.calls, [
  { tool: 'edit_track', args: { action: 'create', json: '{"trackType":"video","name":"Text"}' } },
  { tool: 'edit_item', args: { adds: [{ type: 'text', text: 'Overlap', name: 'Overlap', track: 'V3', fromFrame: 40, durationInFrames: 48 }] } },
], 'the text lane is taken there and V1 is never used');
assert.equal(addText(timeline, lanes, 0, '  '), null);

console.log('captions.test: rows, current row, taps, cue words, text drafts, timing, save, preview and new text passed');
