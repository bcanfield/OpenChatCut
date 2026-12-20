// The editor's timeline at phone width, as data: the sequence to play, its
// lanes and clips, the scale, the ruler and the display formats. Pure, so the
// tests cover it; Timeline.tsx draws it.
import { resolveTimelineRenderPlan } from '../../src/editor/sequenceGraph.ts';
import { sourceFramesToTimelineFrames, timelineFramesToSourceFrames } from '../../src/editor/sourceLimit.ts';
import { timelineTrackIds, trackAlias } from '../../src/editor/timelineTypes.ts';
import type { Timeline, TimelineItem, TrackId } from '../../src/editor/types.ts';
import type { MobileFilmstrip, MobilePeaks, MobileProjectDetail } from './api.ts';

export interface Sequence {
  timeline: Timeline;
  /** The player's length, from the same render plan the export uses. */
  durationInFrames: number;
}

/** The sequence the detail route says to play, or null when the document lacks it. */
export function sequenceOf({ doc, timelineId }: Pick<MobileProjectDetail, 'doc' | 'timelineId'>): Sequence | null {
  const timeline = doc.timelines.find((candidate) => candidate.id === timelineId);
  if (!timeline) return null;
  return { timeline, durationInFrames: Math.max(1, resolveTimelineRenderPlan(doc, timelineId).durationInFrames) };
}

/** Clip colours by type, as on the design page; selection is the accent, never a tone. */
export type ClipTone = 'video' | 'text' | 'voice' | 'bed';

export interface LaneClip {
  item: TimelineItem;
  tone: ClipTone;
}

export interface Lane {
  id: TrackId;
  /** V1, A2, C1: what the desktop and the MCP tools call the track. */
  alias: string;
  name?: string;
  /** Holds video, so it is drawn tall with a filmstrip. */
  strip: boolean;
  /** Hidden or muted on the desktop. */
  off: boolean;
  clips: LaneClip[];
}

function toneOf(item: TimelineItem, follower: boolean): ClipTone {
  if (item.kind === 'audio') return follower ? 'bed' : 'voice';
  if (item.kind === 'text' || item.kind === 'motion-graphic') return 'text';
  return 'video';
}

/** One lane per track, top to bottom as the desktop orders them. Caption
 *  tracks show empty: their cues are the captions screen's (screen 5). */
export function lanesOf({ timeline }: Pick<Sequence, 'timeline'>): Lane[] {
  return timelineTrackIds(timeline).map((id) => {
    const flags = timeline.tracks?.[id];
    const follower = flags?.role === 'follower';
    const clips: LaneClip[] = timeline.items
      .filter((item) => item.track === id)
      .sort((a, b) => a.startFrame - b.startFrame)
      .map((item) => ({ item, tone: toneOf(item, follower) }));
    return {
      id,
      alias: trackAlias(timeline, id),
      ...(flags?.name ? { name: flags.name } : {}),
      strip: clips.some((clip) => clip.item.kind === 'video'),
      off: !!flags?.hidden || !!flags?.muted,
      clips,
    };
  });
}

/** Past this many lanes, lanes without video collapse to thin bars unless they
 *  hold the selected clip (the design's "collapse what isn't selected"). */
export const MAX_OPEN_LANES = 4;

export function laneCollapsed(lane: Lane, laneCount: number, selectedId: string | null): boolean {
  return laneCount > MAX_OPEN_LANES && !lane.strip && !lane.clips.some((clip) => clip.item.id === selectedId);
}

/** The lane and clip a selection points at, or null when the clip is gone (an edit removed it). */
export function findClip(lanes: Lane[], id: string | null): { lane: Lane; clip: LaneClip } | null {
  if (!id) return null;
  for (const lane of lanes) {
    const clip = lane.clips.find((candidate) => candidate.item.id === id);
    if (clip) return { lane, clip };
  }
  return null;
}

/** Pixels per second: the whole sequence spans about one viewport, kept
 *  between 16 (a long cut stays scrollable) and 96 (a short one stays legible). */
export function pixelsPerSecond(viewportWidth: number, durationInFrames: number, fps: number): number {
  const seconds = Math.max(durationInFrames / fps, 0.1);
  return Math.min(96, Math.max(16, viewportWidth / seconds));
}

/** A frame the sequence has: whole, within [0, length - 1]. */
export function clampFrame(frame: number, durationInFrames: number): number {
  return Math.min(durationInFrames - 1, Math.max(0, Math.round(frame)));
}

/** Until this long after the user last scrolled, playhead updates don't move the
 *  timeline, so the player catching up with a scrub can't fight the finger. */
export const SCRUB_SETTLE_MS = 250;

/** Keeps the timeline's scroll position and the playhead in step. The timeline
 *  reports what happened; this says where to scroll, or which frame to seek. */
export class ScrubSync {
  /** The scrollLeft last set or seen. */
  private left = 0;
  /** When the user last scrolled. */
  private userAt = -Infinity;
  /** The frame last seeked to, so one frame isn't seeked twice. */
  private sent = -1;

  /** The playhead moved (playback, a step, a resize): the scrollLeft to set,
   *  or null while the user is scrubbing. Pass what the browser then set to `placed`. */
  follow(frame: number, pxPerFrame: number, now: number): number | null {
    if (now - this.userAt < SCRUB_SETTLE_MS) return null;
    this.sent = -1;
    return frame * pxPerFrame;
  }

  placed(left: number): void {
    this.left = left;
  }

  /** A scroll event: the frame to seek, or null when the scroll was ours,
   *  vertical, or reached no new frame. */
  scrolled(left: number, pxPerFrame: number, durationInFrames: number, now: number): number | null {
    if (Math.abs(left - this.left) < 0.5) return null;
    this.left = left;
    this.userAt = now;
    const at = clampFrame(left / pxPerFrame, durationInFrames);
    if (at === this.sent) return null;
    this.sent = at;
    return at;
  }
}

const LABEL_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
/** Labels sit at least this far apart. */
const MIN_LABEL_GAP_PX = 44;

/** Ruler marks in frames: a label every step (1 s, 2 s, 5 s…) at least 44 px
 *  apart, and three dots between labels. */
export function rulerMarks(durationInFrames: number, fps: number, pxPerSecond: number): {
  labels: Array<{ frame: number; text: string }>;
  dots: number[];
} {
  const step = LABEL_STEPS.find((seconds) => seconds * pxPerSecond >= MIN_LABEL_GAP_PX) ?? LABEL_STEPS.at(-1)!;
  const seconds = durationInFrames / fps;
  const labels: Array<{ frame: number; text: string }> = [];
  const dots: number[] = [];
  for (let at = 0; at <= seconds; at += step) {
    labels.push({ frame: Math.round(at * fps), text: formatSeconds(at) });
    for (let dot = 1; dot < 4 && at + (dot * step) / 4 <= seconds; dot += 1) dots.push(Math.round((at + (dot * step) / 4) * fps));
  }
  return { labels, dots };
}

/** "0:03.12": minutes, seconds and frames, for the transport. */
export function formatTimecode(frame: number, fps: number): string {
  const whole = Math.max(0, Math.floor(frame));
  const rate = Math.max(1, Math.round(fps));
  const totalSeconds = Math.floor(whole / rate);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}.${String(whole % rate).padStart(2, '0')}`;
}

/** Clip lengths and ruler labels, IMG.LY style: "4.2s" under 10 s, "12s", then "1:05". Rounds down. */
export function formatSeconds(seconds: number): string {
  if (seconds < 10) return `${Math.floor(seconds * 10) / 10}s`;
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The strip as a clip background: the image spans the whole source, shifted
 *  so the clip's in-point sits at its left edge (the desktop's mapping). */
export function filmstripStyle(
  strip: MobileFilmstrip | undefined,
  item: Pick<TimelineItem, 'srcInFrame' | 'playbackRate'>,
  pxPerFrame: number,
): { backgroundImage: string; backgroundSize: string; backgroundPositionX: string } | null {
  if (!strip || !(strip.sourceFrames > 0)) return null;
  const width = sourceFramesToTimelineFrames(item, strip.sourceFrames) * pxPerFrame;
  const offset = sourceFramesToTimelineFrames(item, item.srcInFrame ?? 0) * pxPerFrame;
  return {
    backgroundImage: `url("${strip.url}")`,
    backgroundSize: `${width.toFixed(1)}px 100%`,
    backgroundPositionX: `${(-offset).toFixed(1)}px`,
  };
}

/** A clip's waveform as an SVG path `width` × `height` px: a centred bar every
 *  2 px at the loudest peak under it, from the clip's in-point on (the
 *  desktop's mapping, src/media/clipPreview.ts peaksPath). Empty without peaks. */
export function waveformPath(
  { peaks, peaksPerSecond }: MobilePeaks,
  item: Pick<TimelineItem, 'srcInFrame' | 'playbackRate' | 'durationInFrames'>,
  width: number,
  height: number,
  fps: number,
): string {
  if (!peaks.length || width <= 0) return '';
  const columns = Math.max(1, Math.min(1000, Math.floor(width / 2)));
  const mid = height / 2;
  const perFrame = peaksPerSecond / fps;
  const first = (item.srcInFrame ?? 0) * perFrame;
  const span = timelineFramesToSourceFrames(item, item.durationInFrames) * perFrame;
  const bars: string[] = [];
  for (let column = 0; column < columns; column += 1) {
    const from = Math.max(0, Math.floor(first + (column / columns) * span));
    const to = Math.min(peaks.length - 1, Math.max(from, Math.ceil(first + ((column + 1) / columns) * span) - 1));
    let peak = 0;
    for (let index = from; index <= to; index += 1) peak = Math.max(peak, peaks[index] ?? 0);
    const amplitude = Math.max(0.5, peak * (mid - 0.5));
    bars.push(`M${(((column + 0.5) / columns) * width).toFixed(1)} ${(mid - amplitude).toFixed(1)}V${(mid + amplitude).toFixed(1)}`);
  }
  return bars.join('');
}
