// The editor's timeline: a ruler and the lanes under a fixed centre playhead.
// It scrolls natively; scrolling it scrubs, and playback scrolls it (ScrubSync
// in timeline.ts decides which). Tapping a clip selects it, tapping elsewhere
// clears the selection. Edits (trim, move) are later screens' and go through
// MCP, not through this component.
import { memo, useEffect, useRef, useState } from 'react';
import type { MobileFilmstrip } from './api.ts';
import {
  filmstripStyle, formatSeconds, laneCollapsed, pixelsPerSecond, rulerMarks, ScrubSync, type Lane, type LaneClip, type Sequence,
} from './timeline.ts';

export interface TimelineProps {
  sequence: Sequence;
  lanes: Lane[];
  filmstrips: Record<string, MobileFilmstrip>;
  /** The playhead, from the player. */
  frame: number;
  selectedId: string | null;
  /** The user scrubbed to this frame. */
  onSeek: (frame: number) => void;
  onSelect: (id: string | null) => void;
}

/** Phone width, until the first measurement (and in the tests). */
const DEFAULT_WIDTH = 390;

export function Timeline({ sequence, lanes, filmstrips, frame, selectedId, onSeek, onSelect }: TimelineProps) {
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
        <TimelineContent sequence={sequence} lanes={lanes} filmstrips={filmstrips} width={width} pxPerFrame={pxPerFrame}
          selectedId={selectedId} onSelect={onSelect} />
      </div>
      <i className="tl-playhead" aria-hidden="true" />
    </div>
  );
}

/** The ruler and lanes. Memoized: during playback only the scroll position changes. */
const TimelineContent = memo(function TimelineContent({ sequence, lanes, filmstrips, width, pxPerFrame, selectedId, onSelect }: {
  sequence: Sequence;
  lanes: Lane[];
  filmstrips: Record<string, MobileFilmstrip>;
  width: number;
  pxPerFrame: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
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
        return (
          <div key={lane.id} className={`tl-lane${lane.strip ? ' tl-lane-strip' : ''}${collapsed ? ' tl-lane-bar' : ''}${lane.off ? ' tl-lane-off' : ''}`}>
            {!collapsed && <em className="tl-tag" title={lane.name}>{lane.alias}</em>}
            {lane.clips.map((clip) => (
              <ClipBlock key={clip.item.id} clip={clip} left={pad + clip.item.startFrame * pxPerFrame} pxPerFrame={pxPerFrame}
                fps={fps} labelled={!collapsed} selected={clip.item.id === selectedId}
                strip={lane.strip && clip.item.src ? filmstrips[clip.item.src] : undefined} onSelect={onSelect} />
            ))}
          </div>
        );
      })}
    </div>
  );
});

function ClipBlock({ clip, left, pxPerFrame, fps, labelled, selected, strip, onSelect }: {
  clip: LaneClip;
  left: number;
  pxPerFrame: number;
  fps: number;
  labelled: boolean;
  selected: boolean;
  strip: MobileFilmstrip | undefined;
  onSelect: (id: string) => void;
}) {
  const { item, tone } = clip;
  // A 1 px gap each side, so cuts between adjacent clips show.
  const style = {
    left: left + 1,
    width: Math.max(2, item.durationInFrames * pxPerFrame - 2),
    ...(item.kind === 'video' ? filmstripStyle(strip, item, pxPerFrame) : null),
  };
  const length = formatSeconds(item.durationInFrames / fps);
  return (
    <button type="button" className={`tl-clip tl-clip-${tone}${selected ? ' tl-clip-selected' : ''}`} style={style}
      aria-label={`${item.name}, ${length}`} aria-pressed={selected}
      onClick={(event) => { event.stopPropagation(); onSelect(item.id); }}>
      {labelled && <span className="tl-clip-label">{tone === 'video' ? length : item.name}</span>}
    </button>
  );
}
