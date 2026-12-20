// Screen 6's edits as data: the cuts a lane has (two clips that meet), the
// transition on each, the sheet's draft (type, duration, direction, on/off),
// the sequence the player previews it in, and the edit_item transition call
// that saves it. Pure, so the tests cover it; TransitionSheet draws it and
// EditorScreen wires it up.
import {
  AUDIO_TRANSITION_ORDER, TRANSITION_ORDER, type ProjectDoc, type Timeline, type TimelineItem, type TransitionDirection, type TransitionItem,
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

/** The engine's adjacency rule (src/editor/reducerTrackActions.ts addTransition, and
 *  src/agent/tools/edit-item-shared.ts findAdjacentOutgoing, which the MCP tool runs):
 *  the outgoing clip is the latest-ending clip of the same lane and kind (sound or
 *  picture) that ends at most 2 frames after the incoming starts, and starts at most 2 before. */
const ADJACENT_FRAMES = 2;
const isSound = (item: TimelineItem) => item.kind === 'audio';
const endOf = (item: TimelineItem) => item.startFrame + item.durationInFrames;

function outgoingOf(clips: TimelineItem[], incoming: TimelineItem): TimelineItem | null {
  let outgoing: TimelineItem | null = null;
  for (const item of clips) {
    if (item === incoming || isSound(item) !== isSound(incoming) || endOf(item) > incoming.startFrame + ADJACENT_FRAMES) continue;
    if (!outgoing || endOf(item) > endOf(outgoing)) outgoing = item;
  }
  return outgoing && incoming.startFrame - endOf(outgoing) <= ADJACENT_FRAMES ? outgoing : null;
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

/** The desktop's English names (src/i18n/dict/en/editor.ts, keyed by TRANSITION_LABELS;
 *  the boundary keeps mobile/ out of src/i18n). */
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
  'audio-cross-fade': 'Audio Cross-fade',
  'custom-shader': 'Custom shader',
};

export function transitionName(type: TransitionType, transition?: TransitionItem | null): string {
  return type === 'custom-shader' && transition?.customLabel ? transition.customLabel : NAMES[type];
}

/** Only the whip pan reads its direction in the export's shader (src/gl/transitions.ts u_dir).
 *  The desktop also offers it on the soft wipe, where only the preview's CSS stand-in uses it. */
export const hasDirection = (type: TransitionType | null): boolean => type === 'whip-pan';
/** The engine's default when none is set (TimelineComposition, `t.direction ?? 'left'`). */
const DEFAULT_DIRECTION: TransitionDirection = 'left';

/** The longest a cut's transition can be: the shorter clip's length (the reducer's
 *  setTransition and addTransition clamp, which keeps it off freeze frames). */
export function maxFrames(cut: Cut): number {
  return Math.max(2, Math.min(cut.outgoing.durationInFrames, cut.incoming.durationInFrames));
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
  if (Object.keys(update).length > 2) entries.updates.push(update);
}

function editOf({ adds, updates, deletes }: Entries): MobileToolCall | null {
  if (!adds.length && !updates.length && !deletes.length) return null;
  return { tool: 'edit_item', args: {
    ...(adds.length ? { adds } : {}), ...(updates.length ? { updates } : {}), ...(deletes.length ? { deletes } : {}),
  } };
}

const cutName = (cut: Cut) => `${cut.lane.alias} cut ${cut.number}`;

/** What ✓ does: the edit that saves the draft at this cut, named for the editor's
 *  history, or null when nothing changed (the sheet just closes). */
export function transitionSave(cut: Cut, draft: TransitionDraft): { calls: MobileToolCall[]; label: string } | null {
  const entries: Entries = { adds: [], updates: [], deletes: [] };
  addEntries(entries, cut, draft);
  const call = editOf(entries);
  return call ? { calls: [call], label: `Transition · ${cutName(cut)}` } : null;
}

/** Apply to all: the draft at every cut of the lane (each capped by its own clips),
 *  as one edit. Null when it changes nothing, or for a custom shader, which only
 *  its own cut has. */
export function transitionSaveAll(cuts: Cut[], draft: TransitionDraft): { calls: MobileToolCall[]; label: string } | null {
  if (draft.type === 'custom-shader' || !cuts.length) return null;
  const entries: Entries = { adds: [], updates: [], deletes: [] };
  for (const cut of cuts) addEntries(entries, cut, draft);
  const call = editOf(entries);
  return call ? { calls: [call], label: `Transitions · every ${cuts[0]!.lane.alias} cut` } : null;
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
      direction: draft.direction,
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
