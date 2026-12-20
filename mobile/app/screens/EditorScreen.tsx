// Screen 2, the main editor: top bar, the preview (the export's own frames),
// the transport, and the timeline under a fixed centre playhead. Scrolling the
// timeline scrubs; tapping a clip selects it and the clip bar says what is
// selected. The edit tools for a selection (trim, volume…) are the next
// screens', and edit through the agents' MCP tools.
import type { PlayerRef } from '@remotion/player';
import { useMemo, useState, type ReactNode } from 'react';
import { BackIcon, CloseIcon, PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon } from '../icons.tsx';
import { Preview } from '../Preview.tsx';
import { Timeline } from '../Timeline.tsx';
import { findClip, formatSeconds, formatTimecode, lanesOf, sequenceOf, type Lane, type Sequence } from '../timeline.ts';
import { usePlayback, type Playback } from '../usePlayback.ts';
import { useProject, type ProjectState } from '../useProjects.ts';

export function EditorScreen({ id }: { id: string }) {
  const { state } = useProject(id);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detail = state.status === 'ready' ? state.data : null;
  const sequence = useMemo(() => (detail ? sequenceOf(detail) : null), [detail]);
  const lanes = useMemo(() => (sequence ? lanesOf(sequence) : []), [sequence]);
  const playback = usePlayback(player, sequence?.durationInFrames ?? 1);
  return (
    <EditorView state={state} sequence={sequence} lanes={lanes} playback={playback}
      selectedId={selectedId} onSelect={setSelectedId}
      preview={detail && sequence && <Preview doc={detail.doc} sequence={sequence} ref={setPlayer} />} />
  );
}

export interface EditorViewProps {
  state: ProjectState;
  sequence: Sequence | null;
  lanes: Lane[];
  playback: Pick<Playback, 'frame' | 'playing' | 'seek' | 'step' | 'toggle'>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** The player; a slot so the tests can render the view without one. */
  preview: ReactNode;
}

export function EditorView({ state, sequence, lanes, playback, selectedId, onSelect, preview }: EditorViewProps) {
  const project = state.status === 'ready' ? state.data.project : undefined;
  return (
    <div className="editor">
      <header className="editor-top">
        <a className="editor-back" href="#/" aria-label="Back to projects"><BackIcon /></a>
        <span className="editor-name">{project?.name ?? ''}</span>
      </header>
      {state.status === 'loading' && <p className="editor-note">Loading…</p>}
      {state.status === 'error' && <p className="editor-note">Couldn't open this project: {state.message}</p>}
      {state.status === 'ready' && !sequence && <p className="editor-note">This project has no sequence to play.</p>}
      {state.status === 'ready' && sequence && (
        <>
          <div className="editor-preview">{preview}</div>
          <Transport sequence={sequence} playback={playback} />
          <Timeline lanes={lanes} fps={sequence.timeline.fps} durationInFrames={sequence.durationInFrames}
            filmstrips={state.data.filmstrips} frame={playback.frame} selectedId={selectedId}
            onSeek={playback.seek} onSelect={onSelect} />
          <ClipBar lanes={lanes} fps={sequence.timeline.fps} selectedId={selectedId} onClose={() => onSelect(null)} />
        </>
      )}
    </div>
  );
}

function Transport({ sequence, playback }: { sequence: Sequence; playback: EditorViewProps['playback'] }) {
  const { fps } = sequence.timeline;
  return (
    <div className="editor-transport">
      <span className="editor-timecode">
        <b>{formatTimecode(playback.frame, fps)}</b> / {formatTimecode(sequence.durationInFrames, fps)}
      </span>
      <span className="editor-controls">
        <button type="button" className="editor-button" aria-label="Back one frame" onClick={() => playback.step(-1)}><StepBackIcon /></button>
        <button type="button" className="editor-button editor-play" aria-label={playback.playing ? 'Pause' : 'Play'}
          onClick={(event) => playback.toggle(event)}>
          {playback.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" className="editor-button" aria-label="Forward one frame" onClick={() => playback.step(1)}><StepForwardIcon /></button>
      </span>
      <span className="editor-transport-end" />
    </div>
  );
}

/** What is selected: the slot the clip toolbar (screen 3) will fill. */
function ClipBar({ lanes, fps, selectedId, onClose }: { lanes: Lane[]; fps: number; selectedId: string | null; onClose: () => void }) {
  const found = findClip(lanes, selectedId);
  if (!found) return null;
  const { item } = found.clip;
  return (
    <div className="editor-clipbar">
      <span className="editor-clip-info">
        <b className="editor-clip-name">{item.name}</b>
        <span className="editor-clip-meta">
          {found.lane.alias} · {formatTimecode(item.startFrame, fps)}–{formatTimecode(item.startFrame + item.durationInFrames, fps)} · {formatSeconds(item.durationInFrames / fps)}
        </span>
      </span>
      <button type="button" className="editor-button" aria-label="Clear selection" onClick={onClose}><CloseIcon /></button>
    </div>
  );
}
