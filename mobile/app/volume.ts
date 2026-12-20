// Screen 4's edits as data: a clip's level and fades and its lane's mute and
// ducking, read from the document, shown in dB and seconds, previewed in the
// player before they're saved, and turned into the agent MCP tool calls that
// save them (edit_item volume, set_item_timing fades, edit_track update). Pure,
// so the tests cover it; VolumeSheet draws it and EditorScreen wires it up.
import { clipPeakVolume } from '../../src/editor/keyframes.ts';
import type { ProjectDoc, Timeline, TimelineItem, TrackFlags, TrackRole } from '../../src/editor/types.ts';
import type { MobileToolCall } from './api.ts';
import type { Sequence } from './timeline.ts';

/** How a lane takes part in auto-ducking (the track's role): off; `voice`
 *  (anchor), whose sound ducks the others; or `under` (follower), music that
 *  drops under the voice by `duckDb`. */
export type Ducking = 'off' | 'voice' | 'under';

export interface VolumeSettings {
  /** The clip's gain, 0..2 linear (1 is 0 dB). With a volume curve, its loudest point. */
  gain: number;
  fadeInFrames: number;
  fadeOutFrames: number;
  /** The lane's, so every clip on it shares them. */
  muted: boolean;
  ducking: Ducking;
  duckDb: number;
}

/** The engine's limits: clip gain 0..2, +6 dB (the reducer's setVolume clamp, src/editor/reducerClipActions.ts);
 *  the duck depth when none is set (TimelineComposition's duckGain). */
export const MAX_GAIN = 2;
export const DEFAULT_DUCK_DB = -12;
/** The level slider's floor; there it reads "Off" and means silence. */
export const MIN_DB = -60;
export const MAX_DB = 20 * Math.log10(MAX_GAIN);
/** The level slider clicks to 0 dB this close to it. */
const SNAP_DB = 1;
/** The duck amount slider, as the design has it (the engine takes 0 to −60). */
export const DUCK_RANGE_DB: [min: number, max: number] = [-24, -6];
/** Fade sliders reach 2 s, or the clip's length if shorter. */
const MAX_FADE_SECONDS = 2;

/** Each ducking choice as the track role edit_track stores (null clears it). */
const ROLE_OF: Record<Ducking, TrackRole | null> = { off: null, voice: 'anchor', under: 'follower' };
const duckingOf = (role: TrackRole | undefined): Ducking =>
  (Object.keys(ROLE_OF) as Ducking[]).find((choice) => ROLE_OF[choice] === role) ?? 'off';

/** Clips with sound: the ones the Volume tool opens on. */
export function hasSound(item: TimelineItem): item is TimelineItem & { kind: 'audio' | 'video' } {
  return (item.kind === 'audio' || item.kind === 'video') && !!item.src;
}

/** A volume curve overrides the clip's volume; saving a level scales the curve. */
export const hasCurve = (item: TimelineItem): boolean => !!item.keyframes?.volume?.length;

/** What the clip and its lane are set to now. */
export function volumeOf(item: TimelineItem, flags: TrackFlags | undefined): VolumeSettings {
  return {
    gain: clipPeakVolume(item),
    fadeInFrames: item.fadeInFrames ?? 0,
    fadeOutFrames: item.fadeOutFrames ?? 0,
    muted: !!flags?.muted,
    ducking: duckingOf(flags?.role),
    duckDb: flags?.audioRouting?.duckDepthDb ?? DEFAULT_DUCK_DB,
  };
}

/** Reset: the clip at 0 dB with no fades. The lane's settings are left as they are. */
export function resetClip(settings: VolumeSettings): VolumeSettings {
  return { ...settings, gain: 1, fadeInFrames: 0, fadeOutFrames: 0 };
}

export function gainToDb(gain: number): number {
  return gain > 0 ? Math.max(MIN_DB, 20 * Math.log10(gain)) : MIN_DB;
}

/** The level slider's dB as a gain: silence at the floor, 0 dB near 0. */
export function dbToGain(db: number): number {
  if (db <= MIN_DB) return 0;
  if (Math.abs(db) < SNAP_DB) return 1;
  return Math.min(MAX_GAIN, 10 ** (db / 20));
}

/** "Off", "0 dB", "−6.0 dB", "+3.5 dB", with a real minus. */
export function formatGain(gain: number): string {
  if (gain <= 0) return 'Off';
  const db = gainToDb(gain);
  if (Math.abs(db) < 0.05) return '0 dB';
  return `${db < 0 ? '−' : '+'}${Math.abs(db).toFixed(1)} dB`;
}

export function formatDb(db: number): string {
  return `${db < 0 ? '−' : db > 0 ? '+' : ''}${Math.abs(db)} dB`;
}

/** "0.50 s". */
export function formatFade(frames: number, fps: number): string {
  return `${(frames / fps).toFixed(2)} s`;
}

/** A fade slider's top, in frames: 2 s (or what's saved, if longer), and never
 *  past what the other fade leaves of the clip. The editor caps the two fades
 *  together at the clip's length, so a longer pair would save shorter than it plays. */
export function fadeMax(item: TimelineItem, fps: number, saved: number, other: number): number {
  return Math.max(0, Math.min(Math.max(saved, Math.round(MAX_FADE_SECONDS * fps)), item.durationInFrames - other));
}

/** The duck amount slider's range, widened to hold what's saved. */
export function duckRange(saved: number): [min: number, max: number] {
  return [Math.min(DUCK_RANGE_DB[0], saved), Math.max(DUCK_RANGE_DB[1], saved)];
}

const sameGain = (a: number, b: number) => Math.abs(a - b) < 0.0005;

/** The calls that save `draft` over `saved`, only for what changed, in one edit:
 *  the clip's level (edit_item), its fades (set_item_timing, in seconds), then
 *  its lane's mute and ducking (edit_track). Empty when nothing changed. */
export function volumeCalls(item: TimelineItem, fps: number, saved: VolumeSettings, draft: VolumeSettings): MobileToolCall[] {
  const calls: MobileToolCall[] = [];
  if (!sameGain(draft.gain, saved.gain) && hasSound(item)) {
    calls.push({ tool: 'edit_item', args: { updates: [{ type: item.kind, itemId: item.id, volume: Math.round(draft.gain * 1000) / 1000 }] } });
  }
  const fadeIn = draft.fadeInFrames !== saved.fadeInFrames;
  const fadeOut = draft.fadeOutFrames !== saved.fadeOutFrames;
  if (fadeIn || fadeOut) {
    calls.push({ tool: 'set_item_timing', args: {
      itemId: item.id,
      ...(fadeIn ? { fadeInSeconds: draft.fadeInFrames / fps } : {}),
      ...(fadeOut ? { fadeOutSeconds: draft.fadeOutFrames / fps } : {}),
    } });
  }
  const lane: { muted?: boolean; role?: TrackRole | null; audioRouting?: { duckDepthDb: number } } = {};
  if (draft.muted !== saved.muted) lane.muted = draft.muted;
  if (draft.ducking !== saved.ducking) lane.role = ROLE_OF[draft.ducking];
  if (draft.ducking === 'under' && draft.duckDb !== saved.duckDb) lane.audioRouting = { duckDepthDb: draft.duckDb };
  if (Object.keys(lane).length) calls.push({ tool: 'edit_track', args: { action: 'update', trackId: item.track, json: JSON.stringify(lane) } });
  return calls;
}

/** What ✓ does: the edit that saves the draft, named for the editor's history,
 *  or null when nothing changed (the sheet just closes). */
export function volumeSave(item: TimelineItem, fps: number, saved: VolumeSettings, draft: VolumeSettings): {
  calls: MobileToolCall[];
  label: string;
} | null {
  const calls = volumeCalls(item, fps, saved, draft);
  return calls.length ? { calls, label: `Volume · ${item.name}` } : null;
}

/** The sequence with `draft` applied to the clip and its lane, for the player to
 *  play before it's saved. A clip with a volume curve keeps its saved level here
 *  (saving scales the curve, which the server does). */
export function volumePreview(doc: ProjectDoc, sequence: Sequence, item: TimelineItem, draft: VolumeSettings): {
  doc: ProjectDoc;
  sequence: Sequence;
} {
  const { timeline } = sequence;
  const flags = timeline.tracks?.[item.track];
  const lane: TrackFlags = {
    ...flags,
    muted: draft.muted,
    role: ROLE_OF[draft.ducking] ?? undefined,
    ...(draft.ducking === 'under' ? { audioRouting: { ...flags?.audioRouting, duckDepthDb: draft.duckDb } } : {}),
  };
  const shown: Timeline = {
    ...timeline,
    items: timeline.items.map((candidate) => candidate.id !== item.id ? candidate : {
      ...candidate,
      ...(hasCurve(candidate) ? {} : { volume: draft.gain }),
      fadeInFrames: draft.fadeInFrames,
      fadeOutFrames: draft.fadeOutFrames,
    }),
    tracks: { ...timeline.tracks, [item.track]: lane },
  };
  return {
    doc: { ...doc, timelines: doc.timelines.map((candidate) => candidate.id === shown.id ? shown : candidate) },
    sequence: { ...sequence, timeline: shown },
  };
}

/** Whether a lane other than `track` is set as the voice, so a lane under it has something to duck under. */
export function hasVoiceLane(timeline: Pick<Timeline, 'tracks'>, track: string): boolean {
  return Object.entries(timeline.tracks ?? {}).some(([id, flags]) => id !== track && flags?.role === 'anchor');
}
