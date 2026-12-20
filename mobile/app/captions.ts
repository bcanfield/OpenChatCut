// Screen 5's edits as data: the reel's on-screen words as one list (text and
// motion-graphic clips with a text field, and the cues of every caption
// track), the current row under the playhead, and the agent MCP tool calls
// that change them: a cue's words (edit_captions display_text), a text clip's
// words, timing, height and style preset (update_item_props, set_item_timing,
// edit_item), and a new text clip (edit_item adds). Pure, so the tests cover
// it; CaptionsSheet draws it and EditorScreen wires it up.
import { buildCaptionPages } from '../../src/captions/captionPages.ts';
import { joinCaptionWords } from '../../src/captions/types.ts';
import { previewTextEditFields } from '../../src/components/preview/previewTextEdit.ts';
import { captionTrackEntries, trackAlias } from '../../src/editor/timelineTypes.ts';
import type { MediaAsset, ProjectDoc, Timeline, TimelineItem } from '../../src/editor/types.ts';
import type { MobileToolCall } from './api.ts';
import type { Lane, Sequence } from './timeline.ts';
import { edgeAt, ripples, trimTiming, type Edge, type Timing } from './trim.ts';

/** A caption word as edit_captions display_text names it: its stable ref, or its index on legacy transcripts. */
export type WordTarget = { wordRef: string } | { wordIndex: number };

interface RowBase {
  id: string;
  /** Timeline frames: where it shows, and until. */
  start: number;
  end: number;
  /** The words as they show now. */
  text: string;
  /** What and where: "Text · V3", "Caption · C1". */
  where: string;
}
export interface TextRow extends RowBase {
  kind: 'text';
  item: TimelineItem;
  /** The prop holding its words (`text` on a text clip; a template's own key on a motion graphic). */
  textKey: string;
}
export interface CueRow extends RowBase {
  kind: 'cue';
  captionTrackId: string;
  /** Its words, in order; empty when they can't be named (the cue can't be edited). */
  words: WordTarget[];
  /** The next cue's first word on the same lane, which an edit pins as a page start. */
  next: WordTarget | null;
}
export type Row = TextRow | CueRow;

/** A clip with words to edit: a text clip, or a motion graphic with a text field (as the desktop's on-canvas editor finds them). */
export const hasWords = (item: TimelineItem): boolean => !!previewTextEditFields(item)?.textKey;

/** A page's word as display_text names it: by its stable ref, else (single-stream
 *  pages, which carry each word's source index beside its ref) by index; null when neither. */
function targetAt(page: { wordRefs: string[]; srcIdxs: number[] }, position: number): WordTarget | null {
  const ref = page.wordRefs[position];
  if (ref) return { wordRef: ref };
  return page.srcIdxs.length === page.wordRefs.length && position < page.srcIdxs.length ? { wordIndex: page.srcIdxs[position]! } : null;
}

/** A history step's name: what changed, and the words, kept short. */
const label = (what: string, words: string): string => `${what} · ${words}`.slice(0, 80);

/** Every text and caption row of the timeline, in time order. */
export function textRows(timeline: Timeline): Row[] {
  const { fps } = timeline;
  const texts: Row[] = timeline.items.flatMap((item): TextRow[] => {
    const fields = previewTextEditFields(item);
    if (!fields?.textKey) return [];
    return [{
      kind: 'text', id: item.id, item, textKey: fields.textKey, text: fields.text,
      start: item.startFrame, end: item.startFrame + item.durationInFrames,
      where: `${item.kind === 'text' ? 'Text' : 'Motion graphic'} · ${trackAlias(timeline, item.track)}`,
    }];
  });
  const cues = captionTrackEntries(timeline).flatMap(({ id: track, captions }): CueRow[] => {
    if (!captions?.enabled) return [];
    const pages = buildCaptionPages(captions, timeline.items, fps);
    const where = `Caption · ${trackAlias(timeline, track)}`;
    return pages.map((page, index) => {
      const targets = page.wordRefs.map((_, position) => targetAt(page, position));
      const next = pages.slice(index + 1).find((later) => later.laneId === page.laneId);
      const nextTarget = next ? targetAt(next, 0) : null;
      return {
        kind: 'cue', id: `${track}:${page.id}`, captionTrackId: track, where,
        text: joinCaptionWords(page.page.words),
        // The first frame whose time reaches the cue's start, and the first past its end (the frames it shows on).
        start: Math.ceil((page.page.start / 1000) * fps), end: Math.ceil((page.page.end / 1000) * fps),
        words: targets.every((target) => target !== null) ? targets as WordTarget[] : [],
        next: nextTarget,
      };
    });
  });
  return [...texts, ...cues].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The row showing at `frame` (the latest to start), or null. */
export function rowAt(rows: readonly Row[], frame: number): Row | null {
  return rows.reduce<Row | null>((found, row) => row.start <= frame && frame < row.end ? row : found, null);
}

/** The open sheet: the row a first tap picked, the cue open for editing, and
 *  the text clip open in the editor with its draft (null until it changes). */
export interface CaptionsUi {
  picked: string | null;
  editing: string | null;
  text: { id: string; draft: TextDraft | null } | null;
}

/** The sheet opened on the list, or (from a text clip's toolbar) on that clip's editor. */
export const openCaptions = (textId: string | null = null): CaptionsUi =>
  ({ picked: textId, editing: null, text: textId ? { id: textId, draft: null } : null });

/** A tap on a row: the first picks it and seeks the player to it; a tap on the
 *  picked row edits it (a cue in place, a text clip in the editor). A cue whose
 *  words can't be named stays picked. */
export function tapRow(ui: CaptionsUi, row: Row): { ui: CaptionsUi; seek: number | null } {
  if (ui.picked !== row.id) return { ui: { ...ui, picked: row.id, editing: null }, seek: row.start };
  if (row.kind === 'text') return { ui: { ...ui, editing: null, text: { id: row.id, draft: null } }, seek: null };
  return { ui: row.words.length ? { ...ui, editing: row.id } : ui, seek: null };
}

/** The edit that gives a cue new words, or null when nothing changes. Adapted
 *  from the desktop's cue editor (src/captions/captionCues.ts cueTextPatch,
 *  outside the engine, so not importable here), sent as display_text overrides:
 *  the first word shows the whole new line and starts a page, the rest are
 *  hidden, and the next cue's first word starts a page too, so the cues around
 *  it keep their words. Unlike the desktop, "next" is the next cue on the same
 *  lane of a multi-lane track. Clearing the line hides every word. */
export function cueEdit(row: CueRow, text: string): { call: MobileToolCall; label: string } | null {
  const line = text.trim();
  if (!row.words.length || line === row.text) return null;
  const [first, ...rest] = row.words;
  const overrides = line
    ? [{ ...first, text: line, hidden: false, forcePageBreak: true }, ...rest.map((word) => ({ ...word, hidden: true })),
      ...(row.next ? [{ ...row.next, forcePageBreak: true }] : [])]
    : row.words.map((word) => ({ ...word, hidden: true }));
  return {
    call: { tool: 'edit_captions', args: { action: 'display_text', captionTrackId: row.captionTrackId, json: JSON.stringify({ overrides }) } },
    label: label('Caption', line || 'cleared'),
  };
}

/** Where a text sits: its centre at these heights, in % of the canvas from the
 *  middle (transform.y). Top and Bottom clear the platforms' buttons and captions on a 9:16 reel. */
export const PLACEMENTS = { top: -30, middle: 0, bottom: 22 } as const;
export type Placement = keyof typeof PLACEMENTS;

/** A text clip's style presets: the fields TextLayer draws (src/editor/TimelineGraphicLayers.tsx).
 *  Title is the engine's default look (96 px, bold, no box). */
export const TEXT_STYLES = {
  title: { fontSize: 96, fontWeight: 700, bgEnabled: false },
  small: { fontSize: 64, fontWeight: 600, bgEnabled: false },
  box: { fontSize: 64, fontWeight: 700, bgEnabled: true },
} as const;
export type TextStyle = keyof typeof TEXT_STYLES;

/** A text clip as the editor in the sheet edits it. */
export interface TextDraft {
  text: string;
  timing: Timing;
  /** transform.y, % of the canvas height. */
  y: number;
  /** Its preset, or null when its fields match none (or it isn't a text clip). */
  style: TextStyle | null;
}

export function textDraftOf(row: TextRow): TextDraft {
  const { item } = row;
  const props = item.props ?? {};
  // TextLayer's defaults for fields never set (src/editor/TimelineGraphicLayers.tsx: fontWeight 700, fontSize 96, no box).
  const look = { fontSize: props.fontSize ?? 96, fontWeight: props.fontWeight ?? 700, bgEnabled: !!props.bgEnabled };
  const style = item.kind !== 'text' ? null : (Object.keys(TEXT_STYLES) as TextStyle[])
    .find((name) => Object.entries(TEXT_STYLES[name]).every(([key, value]) => look[key as keyof typeof look] === value)) ?? null;
  return {
    text: row.text,
    timing: { startFrame: item.startFrame, durationInFrames: item.durationInFrames, ...(item.srcInFrame !== undefined ? { srcInFrame: item.srcInFrame } : {}) },
    y: item.transform?.y ?? 0,
    style,
  };
}

export const placementOf = (y: number): Placement | null =>
  (Object.keys(PLACEMENTS) as Placement[]).find((name) => PLACEMENTS[name] === y) ?? null;

/** A y curve overrides the static height, so a placement would change nothing on screen. */
export const canPlace = (item: TimelineItem): boolean => !item.keyframes?.y?.length;

/** Its timing can be edited here unless its lane is magnetic (V1, whose trims ripple: the timeline does those). */
export const canRetime = (lane: Pick<Lane, 'alias'>): boolean => !ripples(lane);

/** The draft with `edge` moved `delta` frames, clamped as the editor clamps a trim (trim.ts trimTiming). */
export function retime(item: TimelineItem, lane: Lane, assets: readonly MediaAsset[], draft: TextDraft, edge: Edge, delta: number): TextDraft {
  const timing = trimTiming({ ...item, ...draft.timing }, edge, delta, lane, assets);
  return timing ? { ...draft, timing } : draft;
}

/** The draft with `edge` on the playhead, as far as it can go. */
export const edgeToFrame = (item: TimelineItem, lane: Lane, assets: readonly MediaAsset[], draft: TextDraft, edge: Edge, frame: number): TextDraft =>
  retime(item, lane, assets, draft, edge, frame - edgeAt(draft.timing, edge));

/** What differs between the saved clip and the draft, which both the preview and the save apply. */
function changes(row: TextRow, saved: TextDraft, draft: TextDraft) {
  const props: Record<string, string | number | boolean> = {
    ...(draft.text !== saved.text ? { [row.textKey]: draft.text } : {}),
    ...(draft.style && draft.style !== saved.style ? TEXT_STYLES[draft.style] : {}),
  };
  const inDelta = draft.timing.startFrame - saved.timing.startFrame;
  return {
    props: Object.keys(props).length ? props : null,
    y: draft.y !== saved.y ? draft.y : null,
    inDelta,
    // After the in edge moves, the out edge is where it was unless it moved too.
    duration: draft.timing.durationInFrames !== saved.timing.durationInFrames - inDelta ? draft.timing.durationInFrames : null,
  };
}

/** ✓: the edit that saves the draft, or null when nothing changed. Words and
 *  style (update_item_props), height (edit_item transform), then the in edge
 *  (set_item_timing trimStartFrames, as screen 3's trim) and the out edge (its length). */
export function textSave(row: TextRow, saved: TextDraft, draft: TextDraft): { calls: MobileToolCall[]; label: string } | null {
  const { item } = row;
  const change = changes(row, saved, draft);
  const calls: MobileToolCall[] = [];
  if (change.props) calls.push({ tool: 'update_item_props', args: { itemId: item.id, props: change.props } });
  if (change.y !== null && (item.kind === 'text' || item.kind === 'motion-graphic')) {
    calls.push({ tool: 'edit_item', args: { updates: [{ type: item.kind, itemId: item.id, transform: { y: change.y } }] } });
  }
  if (change.inDelta) calls.push({ tool: 'set_item_timing', args: { itemId: item.id, trimStartFrames: change.inDelta } });
  if (change.duration !== null) calls.push({ tool: 'set_item_timing', args: { itemId: item.id, durationInFrames: change.duration } });
  return calls.length ? { calls, label: label('Text', draft.text || item.name) } : null;
}

/** The sequence with the draft applied to the clip, for the player to show before it's saved. */
export function textPreview(doc: ProjectDoc, sequence: Sequence, row: TextRow, saved: TextDraft, draft: TextDraft): {
  doc: ProjectDoc;
  sequence: Sequence;
} {
  const { timeline } = sequence;
  const change = changes(row, saved, draft);
  const shown: Timeline = {
    ...timeline,
    items: timeline.items.map((candidate) => candidate.id !== row.item.id ? candidate : {
      ...candidate,
      ...draft.timing,
      ...(change.props ? { props: { ...candidate.props, ...change.props } } : {}),
      ...(change.y !== null ? { transform: { ...candidate.transform, y: change.y } } : {}),
    }),
  };
  return {
    doc: { ...doc, timelines: doc.timelines.map((candidate) => candidate.id === shown.id ? shown : candidate) },
    sequence: { ...sequence, timeline: shown },
  };
}

/** Where the player goes when a clip's words open from its toolbar: its start, unless the playhead is already on it (null). */
export const seekInto = (item: Pick<TimelineItem, 'startFrame' | 'durationInFrames'>, frame: number): number | null =>
  frame >= item.startFrame && frame < item.startFrame + item.durationInFrames ? null : item.startFrame;

/** A new text clip's length. */
export const NEW_TEXT_SECONDS = 2;

/** The edit that adds `text` at `frame` for 2 s, named by its words: on the topmost text lane (a
 *  video lane other than V1, shown and unlocked) with room there, else on a new
 *  video lane on top, which takes the next V alias. Null with no words. */
export function addText(timeline: Timeline, lanes: readonly Lane[], frame: number, text: string): { calls: MobileToolCall[]; label: string } | null {
  const line = text.trim();
  if (!line) return null;
  const durationInFrames = Math.max(1, Math.round(NEW_TEXT_SECONDS * timeline.fps));
  const end = frame + durationInFrames;
  const video = lanes.filter((lane) => /^V\d+$/.test(lane.alias));
  const free = video.find((lane) => lane.alias !== 'V1' && !lane.off && !timeline.tracks?.[lane.id]?.locked
    && lane.clips.every(({ item }) => item.startFrame >= end || item.startFrame + item.durationInFrames <= frame));
  const add = (track: string): MobileToolCall =>
    ({ tool: 'edit_item', args: { adds: [{ type: 'text', text: line, name: line.slice(0, 40), track, fromFrame: frame, durationInFrames }] } });
    return free
    ? { calls: [add(free.id)], label: label('Add text', line) }
    : { calls: [{ tool: 'edit_track', args: { action: 'create', json: JSON.stringify({ trackType: 'video', name: 'Text' }) } }, add(`V${video.length + 1}`)],
      label: label('Add text', line) };
}
