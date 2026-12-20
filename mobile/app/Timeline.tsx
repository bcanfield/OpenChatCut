// The editor's timeline: a ruler and the lanes under a fixed centre playhead.
// It scrolls natively; scrolling it scrubs, and playback scrolls it. Tapping a
// clip selects it, tapping elsewhere clears the selection. Edits (trim, move)
// are later screens' and go through MCP, not through this component.
import { useEffect, useRef, useState } from 'react';
import type { MobileFilmstrip } from './api.ts';
import {
  filmstripStyle, formatSeconds, laneCollapsed, pixelsPerSecond, rulerMarks, type Lane, type LaneClip,
} from './timeline.ts';

export interface TimelineProps {
  lanes: Lane[];
  fps: number;
  durationInFrames: number;
  filmstrips: Record<string, MobileFilmstrip>;
  /** The playhead, from the player. */
  frame: number;
  selectedId: string | null;
  /** The user scrubbed to this frame. */
  onSeek: (frame: number) => void;
  onSelect: (id: string | null) => void;
}

/** Until this long after the user last scrolled, playhead updates don't move the
 *  timeline, so the player catching up with a scrub can't fight the finger. */
const SCRUB_SETTLE_MS = 250;
/** Phone width, until the first measurement (and in the tests). */
const DEFAULT_WIDTH = 390;

export function Timeline({ lanes, fps, durationInFrames, filmstrips, frame, selectedId, onSeek, onSelect }: TimelineProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  // left: the scrollLeft we last set or saw; userAt: when the user last scrolled; sent: the last frame we seeked to.
  const sync = useRef({ left: 0, userAt: -Infinity, sent: -1 });

  const pxPerSecond = pixelsPerSecond(width, durationInFrames, fps);
  const pxPerFrame = pxPerSecond / fps;
  const pad = width / 2;
  const { labels, dots } = rulerMarks(durationInFrames, fps, pxPerSecond);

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
    if (!scroller || performance.now() - sync.current.userAt < SCRUB_SETTLE_MS) return;
    scroller.scrollLeft = frame * pxPerFrame;
    sync.current.left = scroller.scrollLeft;
    sync.current.sent = -1;
  }, [frame, pxPerFrame]);

  const onScroll = () => {
    const scroller = scrollRef.current;
    if (!scroller || Math.abs(scroller.scrollLeft - sync.current.left) < 0.5) return; // ours, or vertical
    sync.current.left = scroller.scrollLeft;
    sync.current.userAt = performance.now();
    const at = Math.min(durationInFrames - 1, Math.max(0, Math.round(scroller.scrollLeft / pxPerFrame)));
    if (at === sync.current.sent) return;
    sync.current.sent = at;
    onSeek(at);
  };

  return (
    <div className="tl" ref={rootRef}>
      <div className="tl-scroll" ref={scrollRef} onScroll={onScroll} onClick={() => onSelect(null)}>
        <div className="tl-content" style={{ width: width + durationInFrames * pxPerFrame }}>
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
      </div>
      <i className="tl-playhead" aria-hidden="true" />
    </div>
  );
}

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
