import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TimelineItem } from '../../src/editor/types.ts';
import type { Lane } from './timeline.ts';
import { draftOf, type Cut, type TransitionDraft } from './transitions.ts';
import { TransitionSheet, type TransitionSheetProps } from './TransitionSheet.tsx';

const shot = (id: string, startFrame: number, durationInFrames: number): TimelineItem =>
  ({ id, track: 'v1', kind: 'video', name: id, src: `/media/uploads/${id}`, startFrame, durationInFrames });
const lane: Lane = { id: 'v1', alias: 'V1', strip: true, off: false, clips: [] };
const bare: Cut = { id: 'b', lane, number: 3, outgoing: shot('a', 0, 48), incoming: shot('b', 48, 36), audio: false, transition: null };
const noop = () => {};
const render = (props: Partial<TransitionSheetProps> & { draft?: TransitionDraft }) => {
  const cut = props.cut ?? bare;
  return renderToStaticMarkup(
    <TransitionSheet cut={cut} fps={24} saved={draftOf(cut)} draft={draftOf(cut)} laneCuts={[cut]} assets={[]} busy={false}
      onChange={noop} onApply={noop} onApplyAll={noop} onClose={noop} {...props} />,
  );
};
/** The lane's cuts: this one and `more` others, without transitions. */
const laneOf = (cut: Cut, more: number): Cut[] => [cut, ...Array.from({ length: more }, (_, i) => ({ ...bare, id: `x${i}`, transition: null }))];
const pressed = (html: string) => [...html.matchAll(/class="trs-type" aria-pressed="true"[^>]*>.*?<span>([^<]+)<\/span>/g)].map((match) => match[1]);

// A cut with none: Reset · the cut · ✓, None picked first, no controls yet.
const html = render({});
assert.match(html, /<section class="sheet" aria-label="Transition at V1 cut 3" aria-busy="false">/);
assert.match(html, /aria-label="Close without saving"/);
assert.match(html, /<button type="button" class="sheet-reset">Reset<\/button><b class="sheet-title">Transition · V1 cut 3<\/b>/);
assert.match(html, /class="sheet-ok" aria-label="Save"/);
assert.match(html, /<div class="trs-types" role="group" aria-label="Type"><button type="button" class="trs-type" aria-pressed="true">/);
assert.deepEqual(pressed(html), ['None']);
assert.equal((html.match(/class="trs-type"/g) ?? []).length, 17, 'None and the 16 picture types');
assert.match(html, /<i class="trs-swatch trs-cross-dissolve" aria-hidden="true"><\/i><span>Cross Dissolve<\/span>/);
assert.doesNotMatch(html, /Duration|Direction|role="switch"|trs-all|sheet-note/);

// A draft whip pan: its duration in quarter seconds up to the shorter clip (36 frames), its direction, on.
const whip = render({ draft: { type: 'whip-pan', durationInFrames: 12, direction: 'up', enabled: true }, laneCuts: laneOf(bare, 3) });
assert.deepEqual(pressed(whip), ['Whip Pan']);
assert.match(whip, /<span>Duration<\/span><b>0\.50 s<\/b>/);
assert.match(whip, /min="0" max="5" step="1" aria-valuetext="0\.50 s" value="1"/, 'stops 6, 12, 18, 24, 30, 36');
assert.match(whip, /<span>0\.25 s<\/span><span>max 1\.50 s<\/span>/);
assert.match(whip, /aria-label="Direction"><button type="button" aria-pressed="false">Left<\/button><button type="button" aria-pressed="false">Right<\/button><button type="button" aria-pressed="true">Up<\/button>/);
assert.match(whip, /role="switch" aria-checked="true" aria-label="Transition on"/);
assert.match(whip, /<button type="button" class="trs-all">Apply to all 4 V1 cuts<\/button>/);
// A soft wipe has a direction too; past the footage either side of the cut, a note says the ends hold still.
const footage = [{ id: 'm', src: '/media/uploads/b', durationInFrames: 200 }] as never;
const wipe = render({ cut: { ...bare, incoming: { ...bare.incoming, srcInFrame: 4 } }, assets: footage,
  draft: { type: 'soft-wipe', durationInFrames: 12, direction: 'left', enabled: true } });
assert.match(wipe, /aria-label="Direction"/);
assert.match(wipe, /The footage runs out past 0\.38 s: longer, the clips hold a still frame at the ends\./, '4 frames before the cut: 9 frames in all');
assert.doesNotMatch(render({ cut: { ...bare, incoming: { ...bare.incoming, srcInFrame: 40 } }, assets: footage,
  draft: { type: 'soft-wipe', durationInFrames: 12, direction: 'left', enabled: true } }), /footage runs out/);
// A flash has no direction; off says what that means.
const off = render({ draft: { type: 'flash', durationInFrames: 12, direction: 'left', enabled: false } });
assert.doesNotMatch(off, /Direction/);
assert.match(off, /aria-checked="false"/);
assert.match(off, /plays as a hard cut/);

// A saved transition picked back to None says saving removes it; Apply to all becomes Remove from all.
const saved: Cut = { ...bare, transition: { id: 't', type: 'flash', durationInFrames: 12, outgoingItemId: 'a', incomingItemId: 'b', trackId: 'v1' } };
const none = render({ cut: saved, draft: { ...draftOf(saved), type: null }, laneCuts: laneOf(saved, 1) });
assert.match(none, /Saving removes this cut&#x27;s transition\./);
assert.match(none, /Remove from every V1 cut/);
assert.doesNotMatch(render({ laneCuts: laneOf(bare, 2) }), /trs-all/, 'None with nothing to remove offers no Remove from every');

// A custom shader is listed (by its label) while the cut has one, and can't be applied to all.
const shader: Cut = { ...saved, transition: { ...saved.transition!, type: 'custom-shader', customFrag: 'x', customLabel: 'Ink bleed' } };
const custom = render({ cut: shader, laneCuts: laneOf(shader, 2) });
assert.deepEqual(pressed(custom), ['Ink bleed']);
assert.match(custom, /trs-swatch trs-custom-shader/);
assert.doesNotMatch(custom, /trs-all/);
assert.doesNotMatch(render({}), /custom-shader/, 'not offered at a cut without one');

// A cut between sounds offers the cross-fade only.
const sounds = render({ cut: { ...bare, audio: true } });
assert.equal((sounds.match(/class="trs-type"/g) ?? []).length, 2);
assert.match(sounds, /<span>Audio Cross-Fade<\/span>/);

// While an edit is in flight every control waits.
const busy = render({ draft: { type: 'whip-pan', durationInFrames: 12, direction: 'up', enabled: true }, laneCuts: laneOf(bare, 1), busy: true });
assert.match(busy, /aria-busy="true"/);
assert.deepEqual((busy.match(/<button[^>]*>/g) ?? []).filter((tag) => !tag.includes('disabled')), ['<button type="button" class="sheet-grab" aria-label="Close without saving">'],
  'every button but the grabber waits');
assert.match(busy, /<input type="range"[^>]*disabled=""/);

console.log('TransitionSheet.test: header, type tiles, duration, direction, on/off, remove, custom shader, sounds, apply to all and busy passed');
