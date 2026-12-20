// Screen 6's edits as data: the cuts a lane has (two clips that meet), the
// transition on each, the sheet's draft (type, duration, direction, on/off),
// the sequence the player previews it in, and the edit_item transition call
// that saves it. Pure, so the tests cover it; TransitionSheet draws it and
// EditorScreen wires it up.
import { remainingSourceFrames, sourceFramesToTimelineFrames } from '../../src/editor/sourceLimit.ts';
import {
  AUDIO_TRANSITION_ORDER, TRANSITION_ORDER, type MediaAsset, type ProjectDoc, type Timeline, type TimelineItem, type TransitionDirection, type TransitionItem,
  type TransitionType,
} from '../../src/editor/types.ts';
import type { MobileToolCall, MobileTransitionAdd, MobileTransitionUpdate } from './api.ts';
import type { Lane, Sequence } from './timeline.ts';

/** Where two clips of a lane meet, and the transition there, if any. */
export interface Cut {
  /** The incoming clip's id: a clip has at most one transition in (the reducer's addTransition). */
  id: string;
  lane: Lane;
  /** 1-based, along the lane. */
  number: number;
  outgoing: TimelineItem;
  incoming: TimelineItem;
  /** A cut between sounds takes the audio cross-fade only. */
  audio: boolean;
  transition: TransitionItem | null;
}

/** What the sheet edits. `type` null is None: no transition (saving removes one). */
export interface TransitionDraft {
  type: TransitionType | null;
  durationInFrames: number;
  direction: TransitionDirection;
  enabled: boolean;
}

/** Adapted from the engine's cut rule, which is outside the boundary: the transition
 *  reconcile every edit runs (src/editor/transitionReconcile.ts), stricter than the
 *  add-time checks (reducerTrackActions.ts addTransition, edit-item-shared.ts
 *  findAdjacentOutgoing), so a cut offered here is one a transition survives on.
 *  Among clips of the lane of the same kind (sound or picture), the outgoing clip starts
 *  before the incoming one and ends within 2 frames of its start, the latest-ending
 *  (then latest-starting) such clip; and no third clip spans the seam. */
const SEAM_FRAMES = 2;
const isSound = (item: TimelineItem) => item.kind === 'audio';
const endOf = (item: TimelineItem) => item.startFrame + item.durationInFrames;

function outgoingOf(clips: TimelineItem[], incoming: TimelineItem): TimelineItem | null {
  const seam = incoming.startFrame;
  let outgoing: TimelineItem | null = null;
  for (const item of clips) {
    if (item === incoming || isSound(item) !== isSound(incoming) || item.startFrame >= seam || endOf(item) > seam + SEAM_FRAMES) continue;
    if (!outgoing || endOf(item) > endOf(outgoing) || (endOf(item) === endOf(outgoing) && item.startFrame > outgoing.startFrame)) outgoing = item;
  }
  if (!outgoing || Math.abs(seam - endOf(outgoing)) > SEAM_FRAMES) return null;
  const covered = clips.some((item) => item !== incoming && item !== outgoing && isSound(item) === isSound(incoming)
    && item.startFrame < seam && endOf(item) > seam);
  return covered ? null : outgoing;
}

/** A lane's cuts in time order, each with its transition. */
export function cutsOf(lane: Lane, transitions: TransitionItem[] | undefined): Cut[] {
  const clips = lane.clips.map((clip) => clip.item);
  const cuts: Cut[] = [];
  for (const incoming of clips) {
    const outgoing = outgoingOf(clips, incoming);
    if (!outgoing) continue;
    cuts.push({
      id: incoming.id, lane, number: cuts.length + 1, outgoing, incoming, audio: isSound(incoming),
      transition: transitions?.find((transition) => transition.incomingItemId === incoming.id) ?? null,
    });
  }
  return cuts;
}

/** The types a cut can take, in the desktop library's order. */
export function typesFor(cut: Cut): readonly TransitionType[] {
  return cut.audio ? AUDIO_TRANSITION_ORDER : TRANSITION_ORDER;
}

/** The desktop's English names (src/i18n/dict/en/editor.ts and en/components.ts, keyed by
 *  TRANSITION_LABELS; the boundary keeps mobile/ out of src/i18n). */
const NAMES: Record<TransitionType, string> = {
  'anticipation-zoom': 'Anticipation Zoom',
  'clean-line-wipe': 'Clean Line Wipe',
  'cross-dissolve': 'Cross Dissolve',
  'dip-to-black': 'Dip to Black',
  flash: 'Flash',
  'impact-shake': 'Impact Shake',
  'luma-blend': 'Luma Blend',
  'organic-dissolve': 'Organic Dissolve',
  'page-curl': 'Page Curl',
  'rack-focus': 'Rack Focus',
  'soft-wipe': 'Soft Wipe',
  'whip-pan': 'Whip Pan',
  'circle-wipe': 'Circle Wipe',
  'radial-blur': 'Radial Blur',
  'glitch-cut': 'Glitch Cut',
  'dip-to-color': 'Dip to Color',
  'audio-cross-fade': 'Audio Cross-Fade',
  'custom-shader': 'Custom Shader',
};

export function transitionName(type: TransitionType, transition?: TransitionItem | null): string {
  return type === 'custom-shader' && transition?.customLabel ? transition.customLabel : NAMES[type];
}

/** The types with a direction, as the desktop's inspector has them (InspectorMediaControls.tsx
 *  needsDir): the whip pan's shader reads it (src/gl/transitions.ts u_dir), and the soft wipe's
 *  CSS entrance (src/editor/transitionPreview.tsx), which clips the GL path can't texture export with. */
export const hasDirection = (type: TransitionType | null): boolean => type === 'whip-pan' || type === 'soft-wipe';
/** The engine's default when none is set (TimelineComposition, `t.direction ?? 'left'`). */
const DEFAULT_DIRECTION: TransitionDirection = 'left';

/** The longest a cut's transition can be: the shorter clip's length (the reducer's
 *  setTransition and addTransition clamp, which keeps it off freeze frames). */
export function maxFrames(cut: Cut): number {
  return Math.max(2, Math.min(cut.outgoing.durationInFrames, cut.incoming.durationInFrames));
}

/** The longest transition the footage covers: the composition plays floor(L/2) frames of
 *  the incoming clip from before its in-point and the rest of the outgoing clip from past
 *  its out-point, and holds a frame where the source runs out (sourceLimit.ts sourceFrameAt).
 *  Null when neither side's source length is known (pictures, text, unindexed media). */
export function mediaFrames(cut: Cut, assets: readonly MediaAsset[]): number | null {
  const { outgoing, incoming } = cut;
  const tail = remainingSourceFrames(outgoing, outgoing.srcInFrame ?? 0, assets);
  const outRoom = tail === null ? Infinity : Math.max(0, tail - outgoing.durationInFrames);
  const inRoom = remainingSourceFrames(incoming, incoming.srcInFrame ?? 0, assets) === null
    ? Infinity : Math.floor(sourceFramesToTimelineFrames(incoming, incoming.srcInFrame ?? 0));
  const frames = Math.min(2 * inRoom + 1, 2 * outRoom);
  return Number.isFinite(frames) ? frames : null;
}

/** A new transition's length: the reducer's addTransition default (30 frames, 15 for sound), capped. */
function defaultFrames(cut: Cut): number {
  return Math.min(cut.audio ? 15 : 30, maxFrames(cut));
}

/** What the cut has now, as the sheet shows it. */
export function draftOf(cut: Cut): TransitionDraft {
  const saved = cut.transition;
  return saved
    ? { type: saved.type, durationInFrames: saved.durationInFrames, direction: saved.direction ?? DEFAULT_DIRECTION, enabled: saved.enabled !== false }
    : { type: null, durationInFrames: defaultFrames(cut), direction: DEFAULT_DIRECTION, enabled: true };
}

/** The duration slider's stops, in frames: every quarter second up to the cut's
 *  maximum (as the design has it), the maximum itself, and what's saved. */
export function durationStops(fps: number, max: number, saved: number): number[] {
  const stops = new Set([max, Math.min(saved, max)]);
  for (let quarter = 1; Math.round((quarter * fps) / 4) < max; quarter += 1) stops.add(Math.max(2, Math.round((quarter * fps) / 4)));
  return [...stops].sort((a, b) => a - b);
}

/** "0.50 s". */
export function formatDuration(frames: number, fps: number): string {
  return `${(frames / fps).toFixed(2)} s`;
}

/** The library id edit_item takes for a built-in type (library-catalog.ts transitionAssetId). */
const assetIdOf = (type: TransitionType) => `builtin:tr-${type}`;

type Entries = { adds: MobileTransitionAdd[]; updates: MobileTransitionUpdate[]; deletes: Array<{ type: 'transition'; id: string }> };

/** Adds what `draft` changes at `cut` to `entries`; nothing when it changes nothing. */
function addEntries(entries: Entries, cut: Cut, draft: TransitionDraft): void {
  const saved = cut.transition;
  const durationInFrames = Math.min(draft.durationInFrames, maxFrames(cut));
  if (!draft.type) {
    if (saved) entries.deletes.push({ type: 'transition', id: saved.id });
    return;
  }
  const directed = hasDirection(draft.type);
  if (!saved) {
    if (draft.type === 'custom-shader') return; // a shader needs its GLSL, which the phone doesn't write
    entries.adds.push({
      type: 'transition', assetId: assetIdOf(draft.type), incomingItemId: cut.incoming.id, durationInFrames,
      ...(directed ? { direction: draft.direction } : {}),
      ...(draft.enabled ? {} : { enabled: false }),
    });
    return;
  }
  const was = draftOf(cut);
  const update: MobileTransitionUpdate = { type: 'transition', id: saved.id };
  if (draft.type !== was.type && draft.type !== 'custom-shader') update.assetId = assetIdOf(draft.type);
  if (durationInFrames !== was.durationInFrames) update.durationInFrames = durationInFrames;
  if (directed && draft.direction !== was.direction) update.direction = draft.direction;
  if (draft.enabled !== was.enabled) update.enabled = draft.enabled;
  const changed = Object.keys(update).length > 2; // more than type and id
  if (changed) entries.updates.push(update);
}

function editOf({ adds, updates, deletes }: Entries): MobileToolCall | null {
  if (!adds.length && !updates.length && !deletes.length) return null;
  return { tool: 'edit_item', args: {
    ...(adds.length ? { adds } : {}), ...(updates.length ? { updates } : {}), ...(deletes.length ? { deletes } : {}),
  } };
}

export const cutName = (cut: Cut) => `${cut.lane.alias} cut ${cut.number}`;

/** What ✓ does: the edit that saves the draft at this cut, named for the editor's
 *  history, or null when nothing changed (the sheet just closes). */
export function transitionSave(cut: Cut, draft: TransitionDraft): { calls: MobileToolCall[]; label: string } | null {
  const entries: Entries = { adds: [], updates: [], deletes: [] };
  addEntries(entries, cut, draft);
  const call = editOf(entries);
  return call ? { calls: [call], label: `Transition · ${cutName(cut)}` } : null;
}

/** Apply to all: the draft at `cut` and every other cut of its lane (each capped by its
 *  own clips), as one edit. Other cuts' custom shaders are left alone, since the phone
 *  can't put one back. Null when it changes nothing, or for a custom shader, which only
 *  its own cut has. */
export function transitionSaveAll(cuts: Cut[], cut: Cut, draft: TransitionDraft): { calls: MobileToolCall[]; label: string } | null {
  if (draft.type === 'custom-shader') return null;
  const entries: Entries = { adds: [], updates: [], deletes: [] };
  for (const other of cuts) {
    if (other.lane.id === cut.lane.id && (other.id === cut.id || other.transition?.type !== 'custom-shader')) addEntries(entries, other, draft);
  }
  const call = editOf(entries);
  return call ? { calls: [call], label: `Transitions · every ${cut.lane.alias} cut` } : null;
}

/** The sequence with the draft at this cut, for the player to play before it's saved. */
export function transitionPreview(doc: ProjectDoc, sequence: Sequence, cut: Cut, draft: TransitionDraft): {
  doc: ProjectDoc;
  sequence: Sequence;
} {
  const { timeline } = sequence;
  const others = (timeline.transitions ?? []).filter((transition) => transition.incomingItemId !== cut.incoming.id);
  const shown: Timeline = {
    ...timeline,
    transitions: draft.type ? [...others, {
      ...cut.transition,
      id: cut.transition?.id ?? `draft-${cut.id}`,
      type: draft.type,
      durationInFrames: Math.min(draft.durationInFrames, maxFrames(cut)),
      outgoingItemId: cut.outgoing.id,
      incomingItemId: cut.incoming.id,
      trackId: cut.incoming.track,
      direction: hasDirection(draft.type) ? draft.direction : cut.transition?.direction,
      enabled: draft.enabled,
    }] : others,
  };
  return {
    doc: { ...doc, timelines: doc.timelines.map((candidate) => candidate.id === shown.id ? shown : candidate) },
    sequence: { ...sequence, timeline: shown },
  };
}

/** The frames the player loops while the sheet is open: the transition (half
 *  before the cut, half after, as the composition lays it) with a second each side. */
export function cutWindow(cut: Cut, draft: TransitionDraft, fps: number, durationInFrames: number): [from: number, to: number] {
  const length = draft.type ? Math.min(draft.durationInFrames, maxFrames(cut)) : 0;
  const half = Math.floor(length / 2);
  const pad = Math.round(fps);
  const from = Math.max(0, cut.incoming.startFrame - half - pad);
  const to = Math.min(durationInFrames - 1, cut.incoming.startFrame + (length - half) + pad);
  return [from, Math.max(from + 1, to)];
}

/** The transition sheet while it's open: its cut (by incoming clip) and the draft. */
export interface TransitionUi {
  cutId: string;
  draft: TransitionDraft;
}

/** Tapping a cut: the sheet opens on what it has now, and the playhead goes to where the loop starts. */
export function openCut(cut: Cut, fps: number, durationInFrames: number): { ui: TransitionUi; seek: number } {
  const draft = draftOf(cut);
  return { ui: { cutId: cut.id, draft }, seek: cutWindow(cut, draft, fps, durationInFrames)[0] };
}

/** The lane's cuts, the open one included: what Apply to all covers. */
export function laneCutsOf(cuts: Cut[], cut: Cut): Cut[] {
  return cuts.filter((other) => other.lane.id === cut.lane.id);
}

/** The open cut, as the project has it now; null when an edit has removed it (the sheet closes). */
export function openedCut(cuts: Cut[], ui: TransitionUi | null): Cut | null {
  return ui ? cuts.find((cut) => cut.id === ui.cutId) ?? null : null;
}

/** ✓ (or Apply to all, `all`): the edit that saves the open sheet's draft, or null when it changes nothing. */
export function transitionApply(cuts: Cut[], ui: TransitionUi, all: boolean): { calls: MobileToolCall[]; label: string } | null {
  const cut = openedCut(cuts, ui);
  if (!cut) return null;
  return all ? transitionSaveAll(cuts, cut, ui.draft) : transitionSave(cut, ui.draft);
}
