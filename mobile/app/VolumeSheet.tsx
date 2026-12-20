// The volume tool sheet (screen 4). It covers the timeline zone, so the preview
// above keeps playing the draft live. Header: Reset (the clip back to 0 dB, no
// fades) · the clip's name · ✓ (save). The grabber closes it without saving.
// The clip's level in dB and its fades, then its lane's mute and auto-ducking
// (the lane's role: the voice, or music that ducks under it, and by how much).
// Controlled: the screen holds the draft (volume.ts) and saves it through useEdit.
import type { TimelineItem } from '../../src/editor/types.ts';
import { CheckIcon } from './icons.tsx';
import type { Lane } from './timeline.ts';
import {
  dbToGain, duckRange, fadeMax, formatDb, formatFade, formatGain, gainToDb, hasCurve, MAX_DB, MIN_DB, resetClip,
  type Ducking, type VolumeSettings,
} from './volume.ts';

export interface VolumeSheetProps {
  item: TimelineItem;
  lane: Lane;
  fps: number;
  /** What's saved now, and the draft the sheet edits. */
  saved: VolumeSettings;
  draft: VolumeSettings;
  /** Another lane is set as the voice, so ducking under it does something. */
  voiceLane: boolean;
  /** An edit is in flight. */
  busy: boolean;
  onChange: (draft: VolumeSettings) => void;
  onApply: () => void;
  onClose: () => void;
}

const DUCKING: Array<{ value: Ducking; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'voice', label: 'Voice' },
  { value: 'under', label: 'Under voice' },
];

export function VolumeSheet({ item, lane, fps, saved, draft, voiceLane, busy, onChange, onApply, onClose }: VolumeSheetProps) {
  const set = (patch: Partial<VolumeSettings>) => onChange({ ...draft, ...patch });
  const [duckMin, duckMax] = duckRange(saved.duckDb);
  const fadeInMax = fadeMax(item, fps, saved.fadeInFrames, draft.fadeOutFrames);
  const fadeOutMax = fadeMax(item, fps, saved.fadeOutFrames, draft.fadeInFrames);
  const laneName = lane.name && lane.name !== lane.alias ? `${lane.alias} · ${lane.name}` : lane.alias;
  return (
    <section className="vol" aria-label={`Volume of ${item.name}`} aria-busy={busy}>
      <button type="button" className="vol-grab" aria-label="Close without saving" onClick={onClose}><i /></button>
      <header className="vol-head">
        <button type="button" className="vol-reset" disabled={busy} onClick={() => onChange(resetClip(draft))}>Reset</button>
        <b className="vol-title">Volume · {item.name}</b>
        <button type="button" className="vol-ok" aria-label="Save" disabled={busy} onClick={onApply}><CheckIcon /></button>
      </header>
      <div className="vol-body">
        <Slider label="Level" text={formatGain(draft.gain)} min={MIN_DB} max={MAX_DB} step={0.5} value={gainToDb(draft.gain)}
          ends={['Off', `+${Math.round(MAX_DB)}`]} tick={0} busy={busy} onChange={(db) => set({ gain: dbToGain(db) })} />
        {hasCurve(item) && <p className="vol-note">This clip has a volume curve: the level scales it, and you hear it once saved.</p>}
        <div className="vol-two">
          <Slider label="Fade in" text={formatFade(draft.fadeInFrames, fps)} min={0} max={fadeInMax} step={1}
            value={draft.fadeInFrames} ends={['0', formatFade(fadeInMax, fps)]} busy={busy}
            onChange={(frames) => set({ fadeInFrames: Math.min(frames, fadeInMax) })} />
          <Slider label="Fade out" text={formatFade(draft.fadeOutFrames, fps)} min={0} max={fadeOutMax} step={1}
            value={draft.fadeOutFrames} ends={['0', formatFade(fadeOutMax, fps)]} busy={busy}
            onChange={(frames) => set({ fadeOutFrames: Math.min(frames, fadeOutMax) })} />
        </div>
        {item.kind === 'video' && <p className="vol-note">Fades on a video clip fade the picture too.</p>}

        <h3 className="vol-lane">Lane {laneName} <span>· every clip on it</span></h3>
        <div className="vol-row">
          <span>Mute lane</span>
          <button type="button" role="switch" aria-checked={draft.muted} aria-label="Mute lane" className="vol-switch" disabled={busy}
            onClick={() => set({ muted: !draft.muted })}><i /></button>
        </div>
        <div className="vol-row">
          <span>Ducking</span>
          <span className="vol-seg" role="group" aria-label="Ducking">
            {DUCKING.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={draft.ducking === value} disabled={busy}
                onClick={() => set({ ducking: value })}>{label}</button>
            ))}
          </span>
        </div>
        {draft.ducking === 'voice' && <p className="vol-note">Lanes set to Under voice drop while this lane plays.</p>}
        {draft.ducking === 'under' && (
          <>
            <Slider label="Amount" text={formatDb(draft.duckDb)} min={duckMin} max={duckMax} step={1} value={draft.duckDb}
              ends={[formatDb(duckMin), formatDb(duckMax)]} busy={busy} onChange={(db) => set({ duckDb: db })} />
            {!voiceLane && <p className="vol-note">No lane is set to Voice yet, so nothing ducks this lane. Set the voice lane to Voice.</p>}
          </>
        )}
      </div>
    </section>
  );
}

/** A labelled slider that shows its value (the transition sheet uses it too). */
export function Slider({ label, text, min, max, step, value, ends, tick, busy, onChange }: {
  label: string;
  /** The value as shown. */
  text: string;
  min: number;
  max: number;
  step: number;
  value: number;
  ends: [string, string];
  /** A mark on the track at this value (0 dB). */
  tick?: number;
  busy: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="vol-slider">
      <span className="vol-slider-head"><span>{label}</span><b>{text}</b></span>
      <span className="vol-track">
        {tick !== undefined && <i className="vol-tick" style={{ left: `${((tick - min) / (max - min)) * 100}%` }} />}
        <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={text} disabled={busy}
          onChange={(event) => onChange(Number(event.currentTarget.value))} />
      </span>
      <span className="vol-slider-ends"><span>{ends[0]}</span><span>{ends[1]}</span></span>
    </label>
  );
}
