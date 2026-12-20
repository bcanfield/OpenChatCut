// The captions sheet (screen 5). It covers the timeline zone like the volume
// sheet, so the preview above keeps playing. A transcript list of the reel's
// on-screen words: text clips and caption cues, one row each, in time order,
// the one under the playhead highlighted. A tap picks a row and seeks to it; a
// second tap edits it: a cue in place (its words), a text clip in TextEditor
// (words, in and out, height, style preset), which the preview plays as a
// draft until ✓. A line at the top adds a text clip at the playhead.
// Controlled: the screen holds what's picked and the drafts (captions.ts).
import type { FormEvent } from 'react';
import type { MediaAsset } from '../../src/editor/types.ts';
import {
  canPlace, canRetime, edgeToFrame, PLACEMENTS, placementOf, retime, rowAt, TEXT_STYLES,
  type CueRow, type Placement, type Row, type TextDraft, type TextRow, type TextStyle,
} from './captions.ts';
import { BackIcon, CheckIcon } from './icons.tsx';
import { formatTimecode, type Lane } from './timeline.ts';
import { edgeAt, edgeName, type Edge } from './trim.ts';

export interface CaptionsSheetProps {
  rows: Row[];
  fps: number;
  /** The playhead: the row under it is highlighted, and new text goes there. */
  frame: number;
  /** The row a first tap picked, and the cue open for editing. */
  picked: string | null;
  editing: string | null;
  busy: boolean;
  onTap: (row: Row) => void;
  onSaveCue: (row: CueRow, text: string) => void;
  onCancelCue: () => void;
  /** Adds a text clip; `done` clears the line once it's added. */
  onAdd: (text: string, done: () => void) => void;
  onClose: () => void;
}

/** The text a form's one field holds. */
const fieldOf = (event: FormEvent<HTMLFormElement>): string => {
  event.preventDefault();
  return String(new FormData(event.currentTarget).get('text') ?? '');
};

export function CaptionsSheet({ rows, fps, frame, picked, editing, busy, onTap, onSaveCue, onCancelCue, onAdd, onClose }: CaptionsSheetProps) {
  const now = rowAt(rows, frame)?.id;
  return (
    <section className="sheet" aria-label="Captions" aria-busy={busy}>
      <button type="button" className="sheet-grab" aria-label="Close captions" onClick={onClose}><i /></button>
      <header className="cap-head">
        <span className="cap-side" />
        <b className="sheet-title">Captions</b>
        <button type="button" className="cap-side cap-done" onClick={onClose}>Done</button>
      </header>
      <form className="cap-add" onSubmit={(event) => {
        const form = event.currentTarget;
        onAdd(fieldOf(event), () => form.reset());
      }}>
        <input name="text" aria-label="New text" placeholder={`New text at ${formatTimecode(frame, fps)}`} enterKeyHint="done" autoComplete="off" disabled={busy} />
        <button type="submit" disabled={busy}>Add</button>
      </form>
      <ol className="cap-list">
        {rows.map((row) => row.kind === 'cue' && row.id === editing ? (
          <li key={row.id}>
            <form className="cap-edit" onSubmit={(event) => onSaveCue(row, fieldOf(event))}>
              <span className="cap-time">{span(row, fps)}</span>
              <textarea name="text" aria-label={`Words of the caption at ${formatTimecode(row.start, fps)}`} defaultValue={row.text} rows={2} autoFocus disabled={busy} />
              <span className="cap-edit-actions">
                <button type="button" onClick={onCancelCue}>Cancel</button>
                <button type="submit" className="cap-save" disabled={busy}>Save</button>
              </span>
            </form>
          </li>
        ) : (
          <li key={row.id}>
            <button type="button" className={`cap-row${row.id === now ? ' cap-now' : ''}`} aria-pressed={row.id === picked}
              aria-current={row.id === now ? 'time' : undefined} disabled={busy} onClick={() => onTap(row)}>
              <span className="cap-time">{span(row, fps)}</span>
              <span className="cap-text">{row.text || '(no words)'}</span>
              <span className="cap-where">{row.where}{row.id === picked ? hint(row) : ''}</span>
            </button>
          </li>
        ))}
      </ol>
      {!rows.length && <p className="cap-note">No text or captions in this reel yet. Add a line above.</p>}
    </section>
  );
}

const span = (row: Row, fps: number) => `${formatTimecode(row.start, fps)} – ${formatTimecode(row.end, fps)}`;
const hint = (row: Row) => row.kind === 'cue' && !row.words.length ? ' · its words can’t be named, so it can’t be edited here' : ' · tap again to edit';

export interface TextEditorProps {
  row: TextRow;
  lane: Lane;
  assets: readonly MediaAsset[];
  fps: number;
  /** The playhead, for "to playhead". */
  frame: number;
  saved: TextDraft;
  draft: TextDraft;
  busy: boolean;
  onChange: (draft: TextDraft) => void;
  onApply: () => void;
  /** Back to the list without saving. */
  onBack: () => void;
}

const PLACEMENT_LABELS: Record<Placement, string> = { top: 'Top', middle: 'Middle', bottom: 'Bottom' };
const STYLE_LABELS: Record<TextStyle, string> = { title: 'Title', small: 'Small', box: 'Box' };

/** One text clip's words, in and out, height and style preset. */
export function TextEditor({ row, lane, assets, fps, frame, saved, draft, busy, onChange, onApply, onBack }: TextEditorProps) {
  const { item } = row;
  const placement = placementOf(draft.y);
  const edgeRow = (edge: Edge) => {
    const at = edgeAt(draft.timing, edge);
    const move = (delta: number) => retime(item, lane, assets, draft, edge, delta);
    const to = edgeToFrame(item, lane, assets, draft, edge, frame);
    const name = edgeName(edge);
    return (
      <div className="cap-timing">
        <span className="cap-timing-name">{name === 'in' ? 'In' : 'Out'} <b>{formatTimecode(at, fps)}</b></span>
        <button type="button" aria-label={`Move the ${name} point back a frame`} disabled={busy || move(-1) === draft} onClick={() => onChange(move(-1))}>−1f</button>
        <button type="button" aria-label={`Move the ${name} point on a frame`} disabled={busy || move(1) === draft} onClick={() => onChange(move(1))}>+1f</button>
        <button type="button" aria-label={`Move the ${name} point to the playhead`} disabled={busy || edgeAt(to.timing, edge) !== frame || to === draft}
          onClick={() => onChange(to)}>Playhead</button>
      </div>
    );
  };
  return (
    <section className="sheet" aria-label={`Text ${item.name}`} aria-busy={busy}>
      <header className="cap-head">
        <button type="button" className="cap-side cap-back" aria-label="Back to the list without saving" onClick={onBack}><BackIcon /></button>
        <b className="sheet-title">{row.where}</b>
        <button type="button" className="cap-side cap-ok" aria-label="Save" disabled={busy} onClick={onApply}><CheckIcon /></button>
      </header>
      <div className="cap-body">
        <textarea className="cap-words" aria-label="Words" value={draft.text} rows={2} disabled={busy}
          onChange={(event) => onChange({ ...draft, text: event.currentTarget.value })} />
        <h3 className="cap-h">Timing</h3>
        {canRetime(lane)
          ? <>{edgeRow('start')}{edgeRow('end')}</>
          : <p className="cap-note">This text is on {lane.alias}, whose trims ripple the reel: trim it on the timeline.</p>}
        <h3 className="cap-h">Position</h3>
        {canPlace(item) ? (
          <span className="cap-seg" role="group" aria-label="Position">
            {(Object.keys(PLACEMENTS) as Placement[]).map((name) => (
              <button key={name} type="button" aria-pressed={placement === name} disabled={busy}
                onClick={() => onChange({ ...draft, y: PLACEMENTS[name] })}>{PLACEMENT_LABELS[name]}</button>
            ))}
          </span>
        ) : <p className="cap-note">Its height is animated, so it moves on the desktop only.</p>}
        {placement === null && canPlace(item) && <p className="cap-note">Placed by hand ({Math.round(draft.y)}% from the middle).</p>}
        {item.kind === 'text' && (
          <>
            <h3 className="cap-h">Style</h3>
            <span className="cap-seg" role="group" aria-label="Style">
              {(Object.keys(TEXT_STYLES) as TextStyle[]).map((name) => (
                <button key={name} type="button" aria-pressed={draft.style === name} disabled={busy}
                  onClick={() => onChange({ ...draft, style: name })}>{STYLE_LABELS[name]}</button>
              ))}
            </span>
            {saved.style === null && draft.style === null && <p className="cap-note">Styled by hand; a preset replaces its size, weight and box.</p>}
          </>
        )}
      </div>
    </section>
  );
}
