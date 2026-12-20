import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TimelineItem } from '../../src/editor/types.ts';
import { textDraftOf, type CueRow, type Row, type TextRow } from './captions.ts';
import { CaptionsSheet, TextEditor, type CaptionsSheetProps, type TextEditorProps } from './CaptionsSheet.tsx';
import type { Lane } from './timeline.ts';

const title: TimelineItem = { id: 'title', track: 'T', kind: 'text', name: 'Title', startFrame: 0, durationInFrames: 29, props: { text: 'Stone cutter in Ohio' } };
const titleRow: TextRow = { kind: 'text', id: 'title', item: title, textKey: 'text', text: 'Stone cutter in Ohio', start: 0, end: 29, where: 'Text · V2' };
const cue: CueRow = {
  kind: 'cue', id: 'C1:p1', captionTrackId: 'C1', text: 'Stone dust could kill a cutter.', start: 24, end: 66, where: 'Caption · C1',
  words: [{ wordRef: 'a' }, { wordRef: 'b' }], next: null,
};
const rows: Row[] = [titleRow, cue];
const noop = () => {};
const sheet = (props: Partial<CaptionsSheetProps>) => renderToStaticMarkup(
  <CaptionsSheet rows={rows} fps={24} frame={30} picked={null} editing={null} busy={false}
    onTap={noop} onSaveCue={noop} onCancelCue={noop} onAdd={noop} onClose={noop} {...props} />,
);

// The header (grabber and Done close it), the line that adds text at the playhead, then one row per cue.
const html = sheet({});
assert.match(html, /<section class="sheet" aria-label="Captions" aria-busy="false">/);
assert.match(html, /aria-label="Close captions"/);
assert.match(html, /<b class="sheet-title">Captions<\/b><button type="button" class="cap-side cap-done">Done<\/button>/);
assert.match(html, /<input aria-label="New text" placeholder="New text at 0:01\.06"[^>]*name="text"\/>/);
assert.match(html, /<button type="submit">Add<\/button>/);
assert.equal((html.match(/class="cap-row/g) ?? []).length, 2);
assert.match(html, /<span class="cap-time">0:00\.00 – 0:01\.05<\/span><span class="cap-text">Stone cutter in Ohio<\/span><span class="cap-where">Text · V2<\/span>/);
// The playhead (30) is in both; the later one to start is current.
assert.match(html, /class="cap-row cap-now" aria-pressed="false" aria-current="time"[^>]*><span class="cap-time">0:01\.00/);
assert.equal((html.match(/cap-now/g) ?? []).length, 1);
assert.doesNotMatch(html, /cap-note/);

// A picked row says a second tap edits it; a cue that can't be named says so.
assert.match(sheet({ picked: 'title' }), /aria-pressed="true"[^>]*>.*Text · V2 · tap again to edit<\/span>/);
assert.match(sheet({ picked: 'C1:p1', rows: [{ ...cue, words: [] }] }), /can’t be edited here/);

// A cue open for editing: its words in a field, Cancel and Save.
const editing = sheet({ editing: 'C1:p1' });
assert.match(editing, /<form class="cap-edit"><span class="cap-time">0:01\.00 – 0:02\.18<\/span><textarea name="text" aria-label="Words of the caption at 0:01\.00" rows="2" autofocus="">Stone dust could kill a cutter\.<\/textarea>/);
assert.match(editing, /<button type="button">Cancel<\/button><button type="submit" class="cap-save">Save<\/button>/);
assert.equal((editing.match(/class="cap-row/g) ?? []).length, 1);

// While an edit is in flight, nothing can be tapped or sent; with no rows, a note.
const busy = sheet({ busy: true });
assert.match(busy, /aria-busy="true"/);
assert.equal((busy.match(/class="cap-row[^"]*"[^>]* disabled=""/g) ?? []).length, 2, 'rows wait');
assert.match(busy, /<button type="submit" disabled="">Add<\/button>/);
assert.match(sheet({ rows: [] }), /<p class="cap-note">No text or captions in this reel yet\. Add a line above\.<\/p>/);

// The text editor: ‹ · what and where · ✓; its words, in and out, position and style.
const lane: Lane = { id: 'T', alias: 'V2', strip: false, off: false, clips: [{ item: title, tone: 'text' }] };
const saved = textDraftOf(titleRow);
const editor = (props: Partial<TextEditorProps>) => renderToStaticMarkup(
  <TextEditor row={titleRow} lane={lane} assets={[]} fps={24} frame={20} saved={saved} draft={saved} busy={false}
    onChange={noop} onApply={noop} onBack={noop} {...props} />,
);
const text = editor({});
assert.match(text, /aria-label="Back to the list without saving"/);
assert.match(text, /<b class="sheet-title">Text · V2<\/b><button type="button" class="cap-side cap-ok" aria-label="Save">/);
assert.match(text, /<textarea class="cap-words" aria-label="Words" rows="2">Stone cutter in Ohio<\/textarea>/);
assert.match(text, /<span class="cap-timing-name">In <b>0:00\.00<\/b><\/span>/);
assert.match(text, /<span class="cap-timing-name">Out <b>0:01\.05<\/b><\/span>/);
const enabled = (markup: string) => Object.fromEntries([...markup.matchAll(/<button type="button" aria-label="(Move the [^"]+)"( disabled="")?/g)]
  .map((match) => [match[1], !match[2]]));
assert.deepEqual(enabled(text), {
  'Move the in point back a frame': false, // already at 0
  'Move the in point on a frame': true,
  'Move the in point to the playhead': true,
  'Move the out point back a frame': true,
  'Move the out point on a frame': true,
  'Move the out point to the playhead': true,
});
assert.match(text, /aria-label="Position"><button type="button" aria-pressed="false">Top<\/button><button type="button" aria-pressed="true">Middle<\/button>/);
assert.match(text, /aria-label="Style"><button type="button" aria-pressed="true">Title<\/button>/);
// On V1 the timing is the timeline's; an animated height can't be placed; a motion graphic has no style presets.
const onV1 = editor({ lane: { ...lane, alias: 'V1' } });
assert.match(onV1, /whose trims ripple the reel: trim it on the timeline/);
assert.doesNotMatch(onV1, /cap-timing"/);
assert.match(editor({ row: { ...titleRow, item: { ...title, keyframes: { y: [{ frame: 0, value: 10 }] } } } }), /Its height is animated/);
const mg = editor({ row: { ...titleRow, item: { ...title, kind: 'motion-graphic' } } });
assert.doesNotMatch(mg, /aria-label="Style"/);
assert.match(editor({ draft: { ...saved, y: 7 } }), /Placed by hand \(7% from the middle\)/);
assert.match(editor({ saved: { ...saved, style: null }, draft: { ...saved, style: null } }), /Styled by hand/);
assert.match(editor({ busy: true }), /aria-label="Save" disabled=""/);

console.log('CaptionsSheet.test: list, current row, picking, cue editing, add line, busy, empty state and the text editor passed');
