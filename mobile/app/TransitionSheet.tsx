// The transition sheet (screen 6), opened from a cut on the timeline. It covers
// the timeline zone, and the preview above loops the cut, playing the draft.
// Header: Reset (back to what's saved) · the cut · ✓ (save). The grabber closes
// it without saving. A row of types, None first (None removes the transition),
// then its duration in quarter seconds up to the shorter clip (with a note past
// the footage either side of the cut), its direction
// where the type has one, on/off, and Apply to all the lane's cuts.
// Controlled: the screen holds the draft (transitions.ts) and saves it through useEdit.
import type { MediaAsset, TransitionType } from '../../src/editor/types.ts';
import { CheckIcon } from './icons.tsx';
import {
  cutName, durationStops, formatDuration, hasDirection, maxFrames, mediaFrames, transitionName, typesFor, type Cut, type TransitionDraft,
} from './transitions.ts';
import { Slider } from './Sheet.tsx';

export interface TransitionSheetProps {
  cut: Cut;
  fps: number;
  /** What's saved now, and the draft the sheet edits. */
  saved: TransitionDraft;
  draft: TransitionDraft;
  /** The lane's cuts, this one included: Apply to all shows when there's more than one. */
  laneCuts: Cut[];
  /** The project's media, for how much footage runs past the cut. */
  assets: readonly MediaAsset[];
  busy: boolean;
  onChange: (draft: TransitionDraft) => void;
  onApply: () => void;
  onApplyAll: () => void;
  onClose: () => void;
}

const DIRECTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'up', label: 'Up' },
  { value: 'down', label: 'Down' },
] as const;

export function TransitionSheet({ cut, fps, saved, draft, laneCuts, assets, busy, onChange, onApply, onApplyAll, onClose }: TransitionSheetProps) {
  const set = (patch: Partial<TransitionDraft>) => onChange({ ...draft, ...patch });
  const max = maxFrames(cut);
  const stops = durationStops(fps, max, saved.durationInFrames);
  const at = stops.findIndex((stop) => stop >= draft.durationInFrames);
  const index = at < 0 ? stops.length - 1 : at;
  // A custom shader is listed while the cut has one: the phone can keep it but not make one.
  const types: readonly TransitionType[] = saved.type === 'custom-shader' ? ['custom-shader', ...typesFor(cut)] : typesFor(cut);
  const title = cutName(cut);
  const media = mediaFrames(cut, assets);
  // Apply to all sets the draft at every cut; with None, it shows only when there is something to remove.
  const all = laneCuts.length > 1 && draft.type !== 'custom-shader' && (draft.type || laneCuts.some((other) => other.transition));
  return (
    <section className="sheet" aria-label={`Transition at ${title}`} aria-busy={busy}>
      <button type="button" className="sheet-grab" aria-label="Close without saving" onClick={onClose}><i /></button>
      <header className="sheet-head">
        <button type="button" className="sheet-reset" disabled={busy} onClick={() => onChange(saved)}>Reset</button>
        <b className="sheet-title">Transition · {title}</b>
        <button type="button" className="sheet-ok" aria-label="Save" disabled={busy} onClick={onApply}><CheckIcon /></button>
      </header>
      <div className="sheet-body">
        <div className="trs-types" role="group" aria-label="Type">
          <Tile type={null} label="None" picked={draft.type === null} busy={busy} onPick={() => set({ type: null })} />
          {types.map((type) => (
            <Tile key={type} type={type} label={transitionName(type, cut.transition)} picked={draft.type === type} busy={busy}
              onPick={() => set({ type })} />
          ))}
        </div>
        {draft.type ? (
          <>
            <Slider label="Duration" text={formatDuration(stops[index]!, fps)} min={0} max={stops.length - 1} step={1} value={index}
              ends={[formatDuration(stops[0]!, fps), `max ${formatDuration(max, fps)}`]} busy={busy}
              onChange={(next) => set({ durationInFrames: stops[next]! })} />
            {media !== null && stops[index]! > media && (
              <p className="sheet-note">The footage runs out past {formatDuration(media, fps)}: longer, the clips hold a still frame at the ends.</p>
            )}
            {hasDirection(draft.type) && (
              <div className="sheet-row">
                <span>Direction</span>
                <span className="sheet-seg" role="group" aria-label="Direction">
                  {DIRECTIONS.map(({ value, label }) => (
                    <button key={value} type="button" aria-pressed={draft.direction === value} disabled={busy}
                      onClick={() => set({ direction: value })}>{label}</button>
                  ))}
                </span>
              </div>
            )}
            <div className="sheet-row">
              <span>On</span>
              <button type="button" role="switch" aria-checked={draft.enabled} aria-label="Transition on" className="sheet-switch" disabled={busy}
                onClick={() => set({ enabled: !draft.enabled })}><i /></button>
            </div>
            {!draft.enabled && <p className="sheet-note">Off: the cut plays as a hard cut, and the transition stays for later.</p>}
          </>
        ) : saved.type && <p className="sheet-note">Saving removes this cut's transition.</p>}
        {all && (
          <button type="button" className="trs-all" disabled={busy} onClick={onApplyAll}>
            {draft.type ? `Apply to all ${laneCuts.length} ${cut.lane.alias} cuts` : `Remove from every ${cut.lane.alias} cut`}
          </button>
        )}
      </div>
    </section>
  );
}

/** A type: its name under a swatch that suggests it, clip A (blue) going to clip B (amber), in TransitionSheet.css. */
function Tile({ type, label, picked, busy, onPick }: {
  type: TransitionType | null;
  label: string;
  picked: boolean;
  busy: boolean;
  onPick: () => void;
}) {
  return (
    <button type="button" className="trs-type" aria-pressed={picked} disabled={busy} onClick={onPick}>
      <i className={`trs-swatch trs-${type ?? 'none'}`} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
