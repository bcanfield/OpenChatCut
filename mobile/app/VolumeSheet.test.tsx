import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TimelineItem } from '../../src/editor/types.ts';
import type { Lane } from './timeline.ts';
import { volumeOf, type VolumeSettings } from './volume.ts';
import { VolumeSheet, type VolumeSheetProps } from './VolumeSheet.tsx';

const bed: TimelineItem = { id: 'bed', track: 'track_bed', kind: 'audio', name: 'Noon bed', src: '/media/uploads/bed.mp3', startFrame: 0, durationInFrames: 240 };
const lane: Lane = { id: 'track_bed', alias: 'A2', name: 'BED', strip: false, off: false, clips: [{ item: bed, tone: 'bed' }] };
const saved = volumeOf(bed, undefined);
const noop = () => {};
const render = (props: Partial<VolumeSheetProps> & { draft?: VolumeSettings }) => renderToStaticMarkup(
  <VolumeSheet item={bed} lane={lane} fps={24} saved={saved} draft={saved} voiceLane={false} busy={false}
    onChange={noop} onApply={noop} onClose={noop} {...props} />,
);

// The header: Reset · title · ✓, and a grabber that closes without saving.
const html = render({});
assert.match(html, /<section class="sheet" aria-label="Volume of Noon bed" aria-busy="false">/);
assert.match(html, /aria-label="Close without saving"/);
assert.match(html, /<button type="button" class="sheet-reset">Reset<\/button><b class="sheet-title">Volume · Noon bed<\/b>/);
assert.match(html, /class="sheet-ok" aria-label="Save"/);

// Level in dB from Off to +6, with the 0 dB mark; fades in seconds up to 2 s.
assert.match(html, /<span>Level<\/span><b>0 dB<\/b>/);
assert.match(html, /min="-60" max="6\.0\d*" step="0\.5" aria-valuetext="0 dB" value="0"/);
assert.match(html, /class="sheet-tick" style="left:90\.\d+%"/);
assert.match(html, /<span>Off<\/span><span>\+6<\/span>/);
assert.match(html, /<span>Fade in<\/span><b>0\.00 s<\/b>/);
assert.match(html, /min="0" max="48" step="1" aria-valuetext="0\.00 s" value="0"/);
assert.match(html, /<span>0<\/span><span>2\.00 s<\/span>/);
assert.doesNotMatch(html, /sheet-note/, 'an audio clip with no curve needs no notes');

// The lane: named, mute switch, ducking off with no amount.
assert.match(html, /<h3 class="vol-lane">Lane A2 · BED <span>· every clip on it<\/span><\/h3>/);
assert.match(html, /role="switch" aria-checked="false" aria-label="Mute lane"/);
assert.match(html, /<button type="button" aria-pressed="true">Off<\/button><button type="button" aria-pressed="false">Voice<\/button>/);
assert.doesNotMatch(html, /Amount/);

// A draft: −6 dB, a fade, muted, ducking under a voice that isn't set yet.
const draft: VolumeSettings = { gain: 0.5, fadeInFrames: 12, fadeOutFrames: 0, muted: true, ducking: 'under', duckDb: -18 };
const edited = render({ draft });
assert.match(edited, /<b>−6\.0 dB<\/b>/);
assert.match(edited, /<span>Fade in<\/span><b>0\.50 s<\/b>/);
assert.match(edited, /aria-checked="true" aria-label="Mute lane"/);
assert.match(edited, /aria-pressed="true">Under voice</);
assert.match(edited, /<span>Amount<\/span><b>−18 dB<\/b>/);
assert.match(edited, /min="-24" max="-6" step="1" aria-valuetext="−18 dB" value="-18"/);
assert.match(edited, /No lane is set to Voice yet/);
assert.doesNotMatch(render({ draft, voiceLane: true }), /No lane is set to Voice yet/);
assert.match(render({ draft: { ...draft, ducking: 'voice' } }), /Lanes set to Under voice drop while this lane plays/);

// A video clip's fades fade the picture; a curve says the level scales it; a lane named as its alias isn't named twice.
const shot: TimelineItem = { ...bed, kind: 'video', durationInFrames: 30, keyframes: { volume: [{ frame: 0, value: 0.5 }] } };
const video = render({ item: shot, lane: { ...lane, alias: 'V1', name: 'V1' } });
assert.match(video, /fade the picture too/);
assert.match(video, /volume curve: the level scales it/);
assert.match(video, /max="30" step="1"/, 'fades reach no further than the clip is long');
const shared = render({ item: shot, draft: { ...saved, fadeInFrames: 10, fadeOutFrames: 12 } });
assert.match(shared, /<span>Fade in<\/span>.*max="18" step="1"/, 'each fade stops where the other begins');
assert.match(shared, /<span>Fade out<\/span>.*max="20" step="1"/);
assert.match(video, /Lane V1 <span>/);

// While an edit is in flight the controls wait.
const busy = render({ busy: true });
assert.match(busy, /aria-busy="true"/);
assert.equal((busy.match(/disabled=""/g) ?? []).length, 9, 'Reset, ✓, three sliders, the switch and three ducking choices');

console.log('VolumeSheet.test: header, level, fades, lane mute and ducking, notes and busy passed');
