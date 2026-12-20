// Screen 3's edits as data: an edge trim clamped the way the editor clamps it,
// the edge frame the player shows while one is dragged, and the agent MCP tool
// call each clip action sends (server/plugins/mobile-edit.ts runs it). Pure, so
// the tests cover it; EditorScreen and Timeline wire it up.
import { remainingSourceFrames, trimStartTiming } from '../../src/editor/sourceLimit.ts';
import type { MediaAsset, ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import type { MobileToolCall } from './api.ts';
import type { Lane, Sequence } from './timeline.ts';

/** A clip's in edge (start) or out edge (end). */
export type Edge = 'start' | 'end';

/** "in" or "out", as labels say it. */
export const edgeName = (edge: Edge): string => (edge === 'start' ? 'in' : 'out');

/** Where an edge sits on the timeline, in frames. */
export const edgeAt = (timing: Pick<Timing, 'startFrame' | 'durationInFrames'>, edge: Edge): number =>
  edge === 'start' ? timing.startFrame : timing.startFrame + timing.durationInFrames;

export interface Timing {
  startFrame: number;
  durationInFrames: number;
  srcInFrame?: number;
}

/** V1, the reel's shot track, is magnetic: its trims and deletes ripple, so the
 *  clips after it close up and their sync-locked text and sound follow (the
 *  desktop Trim tool, fork PR #1). Other lanes edit in place, between their neighbours. */
export function ripples(lane: Pick<Lane, 'alias'>): boolean {
  return lane.alias === 'V1';
}

/** The clip's timing with `edge` moved `delta` frames (+ is later), clamped as
 *  the editor clamps it: at least a frame long, within the source media, and
 *  off its neighbours unless it ripples. Null when nothing would change. */
export function trimTiming(item: TimelineItem, edge: Edge, delta: number, lane: Lane, assets: readonly MediaAsset[]): Timing | null {
  const ripple = ripples(lane);
  const others = lane.clips.map((clip) => clip.item).filter((other) => other.id !== item.id);
  const end = item.startFrame + item.durationInFrames;
  if (edge === 'start') {
    const before = others.filter((other) => other.startFrame < item.startFrame).map((other) => other.startFrame + other.durationInFrames);
    const minDelta = ripple || !before.length ? -Infinity : Math.min(0, Math.max(...before) - item.startFrame);
    return trimStartTiming(item, item, Math.round(delta), minDelta);
  }
  const after = ripple ? [] : others.filter((other) => other.startFrame >= end).map((other) => other.startFrame);
  const room = Math.max(item.durationInFrames, Math.min(Infinity, ...after) - item.startFrame);
  // A clip already past its media's end may keep its length, but not grow.
  const media = Math.max(item.durationInFrames, remainingSourceFrames(item, item.srcInFrame ?? 0, assets) ?? Infinity);
  const durationInFrames = Math.max(1, Math.min(room, media, item.durationInFrames + Math.round(delta)));
  return durationInFrames === item.durationInFrames ? null : { startFrame: item.startFrame, durationInFrames };
}

/** How far the edge moved, in frames. */
export function edgeDelta(item: TimelineItem, edge: Edge, timing: Timing): number {
  return edgeAt(timing, edge) - edgeAt(item, edge);
}

/** The set_item_timing call for a trim: trimStartFrames for the in edge (the tool
 *  moves the in-point, and with ripple keeps the start), the duration for the out edge. */
export function trimCall(item: TimelineItem, edge: Edge, timing: Timing, lane: Lane): MobileToolCall {
  const ripple = ripples(lane);
  return edge === 'start'
    ? { tool: 'set_item_timing', args: { itemId: item.id, trimStartFrames: edgeDelta(item, edge, timing), ripple } }
    : { tool: 'set_item_timing', args: { itemId: item.id, durationInFrames: timing.durationInFrames, ripple } };
}

/** One clip-toolbar action: the call it sends and the step's name in the editor's history. */
export interface ClipAction {
  call: MobileToolCall;
  label: string;
}

/** A trim as an action, named by its edge and how far it moved. */
function trimAction(item: TimelineItem, edge: Edge, timing: Timing, lane: Lane, verb: string): ClipAction {
  return { call: trimCall(item, edge, timing, lane), label: `${verb} ${edgeName(edge)} edge (${formatFrames(edgeDelta(item, edge, timing))})` };
}

export type ClipActionName = 'nudgeBack' | 'nudgeForward' | 'toPlayhead' | 'split' | 'remove';

/** Signed frames, with a real minus: "−1f", "+12f". */
export function formatFrames(frames: number): string {
  return `${frames < 0 ? '−' : '+'}${Math.abs(frames)}f`;
}

/** The selected clip's toolbar actions at playhead `frame`; null where one would
 *  change nothing (its button is then disabled). Nudges and Trim to playhead
 *  move the active edge; Trim to playhead only when the edge can reach it. Split cuts at the playhead, which must be inside the clip. */
export function clipActions(
  item: TimelineItem,
  lane: Lane,
  edge: Edge,
  frame: number,
  assets: readonly MediaAsset[],
): Record<ClipActionName, ClipAction | null> {
  const trim = (delta: number, verb: string): ClipAction | null => {
    const timing = trimTiming(item, edge, delta, lane, assets);
    return timing && trimAction(item, edge, timing, lane, verb);
  };
  const end = edgeAt(item, 'end');
  const toPlayhead = frame - edgeAt(item, edge);
  const reaches = trimTiming(item, edge, toPlayhead, lane, assets);
  return {
    nudgeBack: trim(-1, 'Nudge'),
    nudgeForward: trim(1, 'Nudge'),
    // Only when the edge can land on the playhead, not merely move towards it.
    toPlayhead: reaches && edgeDelta(item, edge, reaches) === toPlayhead ? trimAction(item, edge, reaches, lane, 'Trim to playhead:') : null,
    split: frame > item.startFrame && frame < end
      ? { call: { tool: 'split_item', args: { itemId: item.id, atFrame: frame } }, label: `Split ${item.name}` }
      : null,
    remove: { call: { tool: 'remove_item', args: { itemId: item.id, ripple: ripples(lane) } }, label: `Delete ${item.name}` },
  };
}

/** What the player shows while an edge is dragged: the clip alone, trimmed, at
 *  that edge (its first frame or its last), whatever the playhead is on. The
 *  same composition, given a sequence holding only this clip on its own track. */
export function edgePreview(doc: ProjectDoc, sequence: Sequence, item: TimelineItem, timing: Timing, edge: Edge): {
  doc: ProjectDoc;
  sequence: Sequence;
  frame: number;
} {
  const { timeline } = sequence;
  const flags = timeline.tracks?.[item.track];
  const solo: Timeline = {
    ...timeline,
    items: [{ ...item, ...timing, startFrame: 0 }],
    trackOrder: [item.track],
    tracks: flags ? { [item.track]: { ...flags, hidden: false } } : {},
    transitions: [],
    linkGroups: undefined,
  };
  return {
    doc: { ...doc, timelines: doc.timelines.map((candidate) => candidate.id === solo.id ? solo : candidate) },
    sequence: { timeline: solo, durationInFrames: timing.durationInFrames },
    frame: edge === 'start' ? 0 : timing.durationInFrames - 1,
  };
}

/** A trim handle being dragged, or let go and saving. */
export interface Drag {
  edge: Edge;
  /** The clip as drawn: the trim so far. */
  timing: Timing;
  /** The playhead when the drag began; the timeline holds it, and the player returns to it. */
  held: number;
  saving: boolean;
}

/** One handle event (Timeline's TrimEvent) applied to the drag: the next drag
 *  state, and the trim to send when a drag is let go somewhere new. A tap, a
 *  lost drag or a drag let go where it began sends nothing. In a rippling
 *  in-edge trim the drawn start moves with the finger, but the editor keeps
 *  the start and closes up the clips after it, so the clip settles there on
 *  release (as the desktop Trim tool does). */
export function dragStep(
  drag: Drag | null,
  event: { edge: Edge; delta: number; phase: 'move' | 'end' | 'cancel' },
  item: TimelineItem,
  lane: Lane,
  assets: readonly MediaAsset[],
  playhead: number,
): { drag: Drag | null; send: ClipAction | null } {
  const timing = trimTiming(item, event.edge, event.delta, lane, assets);
  if (event.phase === 'move') {
    if (!timing && !drag) return { drag: null, send: null };
    const own = { startFrame: item.startFrame, durationInFrames: item.durationInFrames, srcInFrame: item.srcInFrame };
    return { drag: { edge: event.edge, timing: timing ?? own, held: drag?.held ?? playhead, saving: false }, send: null };
  }
  if (!drag || event.phase === 'cancel' || !timing) return { drag: null, send: null };
  return { drag: { ...drag, timing, saving: true }, send: trimAction(item, event.edge, timing, lane, 'Trim') };
}
