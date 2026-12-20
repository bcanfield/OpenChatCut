// The editor's timeline: a ruler and the lanes under a fixed centre playhead.
// It scrolls natively; scrolling it scrubs, and playback scrolls it (ScrubSync
// in timeline.ts decides which). Tapping a clip selects it, tapping elsewhere
// clears the selection. The selected clip has a trim handle outside each edge;
// dragging one reports frames moved (onTrim) and the screen draws the result
// back as `draft`. The edit itself is the screen's (useEdit), not this component's.
// Audio clips draw their waveform, and clips with fades draw the ramps.
// Given `cuts` and `onCut`, each cut (two clips that meet) has a button that
// opens the transition sheet (screen 6), drawn filled when it has a transition.
import { memo, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { TimelineItem } from '../../src/editor/types.ts';
import type { MobileFilmstrip } from './api.ts';
import {
  filmstripStyle, formatSeconds, laneCollapsed, pixelsPerSecond, rulerMarks, ScrubSync, waveformPath, type Lane, type LaneClip, type Sequence,
} from './timeline.ts';
import { cutName, transitionName, type Cut } from './transitions.ts';
import { edgeAt, type Edge, type Timing } from './trim.ts';
import { usePeaks } from './usePeaks.ts';

/** A trim handle moved `delta` whole frames from where the drag began ('move'),
 *  or was let go ('end'; a tap ends with delta 0), or the drag was lost ('cancel'). */
export interface TrimEvent {
  edge: Edge;
  delta: number;
  phase: 'move' | 'end' | 'cancel';
}

export interface TimelineProps {
  sequence: Sequence;
  lanes: Lane[];
  filmstrips: Record<string, MobileFilmstrip>;
  /** Peaks URLs for audio clips, by src (MobileProjectDetail.waveforms). */
  waveforms: Record<string, string>;
  /** The playhead, from the player. */
  frame: number;
  selectedId: string | null;
  /** The user scrubbed to this frame. */
  onSeek: (frame: number) => void;
  onSelect: (id: string | null) => void;
  /** The selected clip's active edge, whose handle is lit. */
  edge?: Edge;
  /** Draw the selected clip with this timing (a trim being dragged or saved). */
  draft?: Timing | null;
  /** Trim handle drags; without it the selected clip has no handles. */
  onTrim?: (event: TrimEvent) => void;
  /** The cuts (transitions.ts cutsOf) and what tapping one does; without both, cuts have no buttons. */
  cuts?: Cut[];
  onCut?: (cut: Cut) => void;
}

/** Phone width, until the first measurement (and in the tests). */
const DEFAULT_WIDTH = 390;

export function Timeline({ sequence, lanes, filmstrips, waveforms, frame, selectedId, onSeek, onSelect, edge = 'end', draft = null, onTrim, cuts, onCut }: TimelineProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [sync] = useState(() => new ScrubSync());
  const { fps } = sequence.timeline;
  const pxPerFrame = pixelsPerSecond(width, sequence.durationInFrames, fps) / fps;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || DEFAULT_WIDTH));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  // Playback, the step buttons and a resize move the timeline under the playhead.
  useEffect(() => {
    const scroller = scrollRef.current;
    const left = sync.follow(frame, pxPerFrame, performance.now());
    if (!scroller || left === null) return;
    scroller.scrollLeft = left;
    sync.placed(scroller.scrollLeft);
  }, [sync, frame, pxPerFrame]);

  const onScroll = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const at = sync.scrolled(scroller.scrollLeft, pxPerFrame, sequence.durationInFrames, performance.now());
    if (at !== null) onSeek(at);
  };

  return (
    <div className="tl" ref={rootRef}>
      <div className="tl-scroll" ref={scrollRef} onScroll={onScroll} onClick={() => onSelect(null)}>
        <TimelineContent sequence={sequence} lanes={lanes} filmstrips={filmstrips} waveforms={waveforms} width={width} pxPerFrame={pxPerFrame}
          selectedId={selectedId} onSelect={onSelect} edge={edge} draft={draft} onTrim={onTrim} cuts={onCut ? cuts : undefined} onCut={onCut} />
      </div>
      <i className="tl-playhead" aria-hidden="true" />
    </div>
  );
}

/** The ruler and lanes. Memoized: during playback only the scroll position changes. */
const TimelineContent = memo(function TimelineContent({ sequence, lanes, filmstrips, waveforms, width, pxPerFrame, selectedId, onSelect, edge, draft, onTrim, cuts, onCut }: {
  sequence: Sequence;
  lanes: Lane[];
  filmstrips: Record<string, MobileFilmstrip>;
  waveforms: Record<string, string>;
  width: number;
  pxPerFrame: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  edge: Edge;
  draft: Timing | null;
  onTrim: ((event: TrimEvent) => void) | undefined;
  cuts: Cut[] | undefined;
  onCut: ((cut: Cut) => void) | undefined;
}) {
  const { fps } = sequence.timeline;
  const pad = width / 2;
  const { labels, dots } = rulerMarks(sequence.durationInFrames, fps, pxPerFrame * fps);
  return (
    <div className="tl-content" style={{ width: width + sequence.durationInFrames * pxPerFrame }}>
      <div className="tl-ruler" aria-hidden="true">
        {labels.map(({ frame: at, text }) => <span key={at} className="tl-tick" style={{ left: pad + at * pxPerFrame }}>{text}</span>)}
        {dots.map((at) => <i key={at} className="tl-dot" style={{ left: pad + at * pxPerFrame }} />)}
      </div>
      {lanes.map((lane) => {
        const collapsed = laneCollapsed(lane, lanes.length, selectedId);
        const selected = lane.clips.find((clip) => clip.item.id === selectedId)?.item;
        // The selected clip as drawn: its own timing, or the trim being dragged.
        const shownSelected = selected && draft ? { ...selected, ...draft } : selected;
        return (
          <div key={lane.id} className={`tl-lane${lane.strip ? ' tl-lane-strip' : ''}${collapsed ? ' tl-lane-bar' : ''}${lane.off ? ' tl-lane-off' : ''}`}>
            {!collapsed && <em className="tl-tag" title={lane.name}>{lane.alias}</em>}
            {lane.clips.map((clip) => {
              const shown = clip.item === selected ? shownSelected! : clip.item;
              return (
                <ClipBlock key={clip.item.id} clip={clip} shown={shown} left={pad + shown.startFrame * pxPerFrame} pxPerFrame={pxPerFrame}
                  fps={fps} labelled={!collapsed} selected={clip.item === selected}
                  strip={lane.strip && clip.item.src ? filmstrips[clip.item.src] : undefined}
                  wave={!collapsed && clip.item.kind === 'audio' && clip.item.src ? waveforms[clip.item.src] : undefined} onSelect={onSelect} />
              );
            })}
            {/* The selected clip's lane has its trim handles at those edges instead. */}
            {onCut && !collapsed && !selected && cuts?.filter((cut) => cut.lane.id === lane.id).map((cut) => (
              <CutButton key={cut.id} cut={cut} at={pad + cut.incoming.startFrame * pxPerFrame} onCut={onCut} />
            ))}
            {onTrim && shownSelected && (['start', 'end'] as const).map((side) => (
              <TrimHandle key={side} edge={side} active={side === edge} pxPerFrame={pxPerFrame} onTrim={onTrim}
                at={pad + edgeAt(shownSelected, side) * pxPerFrame} />
            ))}
          </div>
        );
      })}
    </div>
  );
});

function ClipBlock({ clip, shown, left, pxPerFrame, fps, labelled, selected, strip, wave, onSelect }: {
  clip: LaneClip;
  /** The clip's timing as drawn: its own, or a trim's draft. */
  shown: TimelineItem;
  left: number;
  pxPerFrame: number;
  fps: number;
  labelled: boolean;
  selected: boolean;
  strip: MobileFilmstrip | undefined;
  /** Its peaks URL, for an audio clip in an open lane. */
  wave: string | undefined;
  onSelect: (id: string) => void;
}) {
  const { item, tone } = clip;
  // A 1 px gap each side, so cuts between adjacent clips show.
  const width = Math.max(2, shown.durationInFrames * pxPerFrame - 2);
  const style = {
    left: left + 1,
    width,
    ...(item.kind === 'video' ? filmstripStyle(strip, shown, pxPerFrame) : null),
  };
  const length = formatSeconds(shown.durationInFrames / fps);
  return (
    <button type="button" className={`tl-clip tl-clip-${tone}${selected ? ' tl-clip-selected' : ''}`} style={style}
      aria-label={`${item.name}, ${length}`} aria-pressed={selected}
      onClick={(event) => { event.stopPropagation(); onSelect(item.id); }}>
      {wave && <ClipWave url={wave} item={shown} width={width} fps={fps} />}
      {!!shown.fadeInFrames && <i className="tl-fade tl-fade-in" style={{ width: shown.fadeInFrames * pxPerFrame }} />}
      {!!shown.fadeOutFrames && <i className="tl-fade tl-fade-out" style={{ width: shown.fadeOutFrames * pxPerFrame }} />}
      {labelled && <span className="tl-clip-label">{tone === 'video' ? length : item.name}</span>}
    </button>
  );
}

/** A cut's button (`at`, in content pixels): 20 px drawn, 44 px to touch; filled
 *  when the cut has a transition, dimmed when that transition is off. */
function CutButton({ cut, at, onCut }: { cut: Cut; at: number; onCut: (cut: Cut) => void }) {
  const { transition } = cut;
  const state = !transition ? '' : transition.enabled === false ? ' tl-cut-off' : ' tl-cut-set';
  const what = transition ? `${transitionName(transition.type, transition)}${transition.enabled === false ? ', off' : ''}` : 'no transition';
  return (
    <button type="button" className={`tl-cut${state}`} style={{ left: at }}
      aria-label={`${cutName(cut)}: ${what}`}
      onClick={(event) => { event.stopPropagation(); onCut(cut); }}><i /></button>
  );
}

/** An audio clip's waveform, once its peaks arrive. */
const WAVE_HEIGHT = 26;
function ClipWave({ url, item, width, fps }: { url: string; item: TimelineItem; width: number; fps: number }) {
  const peaks = usePeaks(url);
  const path = peaks ? waveformPath(peaks, item, width, WAVE_HEIGHT, fps) : '';
  return path ? (
    <svg className="tl-wave" width={width} height={WAVE_HEIGHT} viewBox={`0 0 ${width} ${WAVE_HEIGHT}`} aria-hidden="true">
      <path d={path} />
    </svg>
  ) : null;
}

/** A handle just outside a clip edge (`at`, in content pixels): 14 px drawn, 44 px
 *  to touch. It captures the pointer, so a drag trims instead of scrolling. */
function TrimHandle({ edge, at, active, pxPerFrame, onTrim }: {
  edge: Edge;
  at: number;
  active: boolean;
  pxPerFrame: number;
  onTrim: (event: TrimEvent) => void;
}) {
  const startX = useRef<number | null>(null);
  const delta = (event: PointerEvent) => Math.round((event.clientX - startX.current!) / pxPerFrame);
  const finish = (event: PointerEvent, phase: 'end' | 'cancel') => {
    if (startX.current === null) return;
    const moved = phase === 'end' ? delta(event) : 0;
    startX.current = null;
    onTrim({ edge, delta: moved, phase });
  };
  return (
    <button type="button" className={`tl-handle tl-handle-${edge}${active ? ' tl-handle-on' : ''}`} style={{ left: at }}
      aria-label={edge === 'start' ? 'Trim the in edge' : 'Trim the out edge'} aria-pressed={active}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        startX.current = event.clientX;
      }}
      onPointerMove={(event) => { if (startX.current !== null) onTrim({ edge, delta: delta(event), phase: 'move' }); }}
      onPointerUp={(event) => finish(event, 'end')}
      onPointerCancel={(event) => finish(event, 'cancel')}
      // A keyboard press picks the edge; a pointer tap already did, through onPointerUp.
      onClick={(event) => {
        event.stopPropagation();
        if (event.detail === 0) onTrim({ edge, delta: 0, phase: 'end' });
      }} />
  );
}
