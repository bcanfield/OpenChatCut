// Screens 2 and 3, the main editor: top bar, the preview (the export's own
// frames), the transport, and the timeline under a fixed centre playhead.
// Scrolling the timeline scrubs; tapping a clip selects it. A selected clip
// (screen 3) gets trim handles on the timeline and the clip toolbar: nudge or
// trim its active edge, split it at the playhead, delete it. Every edit is an
// agent MCP tool call, sent through useEdit; while a handle is dragged the
// preview shows the clip's edge frame (trim.ts edgePreview).
import type { PlayerRef } from '@remotion/player';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ClipToolbar } from '../ClipToolbar.tsx';
import { PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon, BackIcon } from '../icons.tsx';
import { Preview } from '../Preview.tsx';
import { Timeline, type TrimEvent } from '../Timeline.tsx';
import { findClip, formatTimecode, lanesOf, sequenceOf, type Lane, type Sequence } from '../timeline.ts';
import { clipActions, dragStep, edgeAt, edgeDelta, edgePreview, formatFrames, type ClipAction, type Drag, type Edge } from '../trim.ts';
import { useEdit, type Edit } from '../useEdit.ts';
import { usePlayback, type Playback } from '../usePlayback.ts';
import { useProject, type ProjectState } from '../useProjects.ts';

export function EditorScreen({ id }: { id: string }) {
  const { state, replace } = useProject(id);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edge, setEdge] = useState<Edge>('end');
  const [drag, setDrag] = useState<Drag | null>(null);
  const detail = state.status === 'ready' ? state.data : null;
  const sequence = useMemo(() => (detail ? sequenceOf(detail) : null), [detail]);
  const lanes = useMemo(() => (sequence ? lanesOf(sequence) : []), [sequence]);
  const playback = usePlayback(player, sequence?.durationInFrames ?? 1);
  const edit = useEdit(id, detail?.project.updatedAt ?? null, replace);
  const found = useMemo(() => findClip(lanes, selectedId), [lanes, selectedId]);
  // Read by the handlers below, so they stay the same functions while the playhead moves.
  const frameNow = useRef(playback.frame);
  useEffect(() => { frameNow.current = playback.frame; }, [playback.frame]);

  // While dragging, the player shows the clip alone at the dragged edge; after, it goes back to the held playhead.
  const edgeView = useMemo(() => detail && sequence && found && drag && !drag.saving
    ? edgePreview(detail.doc, sequence, found.clip.item, drag.timing, drag.edge)
    : null, [detail, sequence, found, drag]);
  // The playhead to return to once the edge preview ends (the drag's `held`, kept past the drag).
  const restore = useRef<number | null>(null);
  const { seek } = playback;
  useEffect(() => {
    if (!player) return;
    if (edgeView) player.seekTo(edgeView.frame);
    else if (restore.current !== null) {
      seek(restore.current);
      restore.current = null;
    }
  }, [player, edgeView, seek]);

  const { run, busy } = edit;
  const onTrim = useCallback((event: TrimEvent) => {
    if (!found || !detail || busy) return;
    setEdge(event.edge);
    const next = dragStep(drag, event, found.clip.item, found.lane, detail.doc.assets, frameNow.current);
    if (next.drag && !drag) restore.current = next.drag.held;
    setDrag(next.drag);
    if (next.send) run([next.send.call], next.send.label, () => setDrag(null));
  }, [found, detail, busy, drag, run]);

  const onAction = useCallback((action: ClipAction) => {
    run([action.call], action.label, (applied) => {
      if (applied && action.call.tool === 'remove_item') setSelectedId(null);
    });
  }, [run]);

  const onSelect = useCallback((next: string | null) => {
    setSelectedId(next);
    setEdge('end');
  }, []);

  return (
    <EditorView state={state} sequence={sequence} lanes={lanes} playback={playback}
      frame={drag ? drag.held : playback.frame}
      selectedId={selectedId} onSelect={onSelect}
      edge={edge} drag={drag} edit={edit} onTrim={onTrim} onAction={onAction}
      preview={detail && sequence && (
        <Preview doc={edgeView?.doc ?? detail.doc} sequence={edgeView?.sequence ?? sequence} ref={setPlayer} />
      )} />
  );
}

export interface EditorViewProps {
  state: ProjectState;
  sequence: Sequence | null;
  lanes: Lane[];
  playback: Playback;
  /** The playhead the timeline and timecode show: the player's, or the one a trim drag holds. */
  frame: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** The selected clip's active edge. */
  edge: Edge;
  drag: Drag | null;
  edit: Pick<Edit, 'busy' | 'error' | 'dismiss'>;
  onTrim: (event: TrimEvent) => void;
  onAction: (action: ClipAction) => void;
  /** The player; a slot so the tests can render the view without one. */
  preview: ReactNode;
}

export function EditorView({
  state, sequence, lanes, playback, frame, selectedId, onSelect, edge, drag, edit, onTrim, onAction, preview,
}: EditorViewProps) {
  const project = state.status === 'ready' ? state.data.project : undefined;
  const found = findClip(lanes, selectedId);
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
          <div className="editor-preview">
            {preview}
            {drag && found && !drag.saving && (
              <span className="editor-edge">
                {drag.edge === 'start' ? 'IN' : 'OUT'} · {formatTimecode(edgeAt(drag.timing, drag.edge), sequence.timeline.fps)}
                {' · '}{formatFrames(edgeDelta(found.clip.item, drag.edge, drag.timing))}
              </span>
            )}
          </div>
          <Transport sequence={sequence} playback={playback} frame={frame} />
          <Timeline sequence={sequence} lanes={lanes} filmstrips={state.data.filmstrips} frame={frame} selectedId={selectedId}
            onSeek={playback.seek} onSelect={onSelect}
            edge={edge} draft={drag?.timing ?? null} onTrim={edit.busy ? undefined : onTrim} />
          {edit.error && (
            <p className="editor-toast" role="alert">
              <span>{edit.error}</span>
              <button type="button" onClick={edit.dismiss}>OK</button>
            </p>
          )}
          {found && (
            <ClipToolbar key={found.clip.item.id} name={found.clip.item.name} edge={edge} busy={edit.busy}
              actions={clipActions(found.clip.item, found.lane, edge, frame, state.data.doc.assets)}
              onAction={onAction} onClose={() => onSelect(null)} />
          )}
        </>
      )}
    </div>
  );
}

function Transport({ sequence, playback, frame }: { sequence: Sequence; playback: Playback; frame: number }) {
  const { fps } = sequence.timeline;
  return (
    <div className="editor-transport">
      <span className="editor-timecode">
        <b>{formatTimecode(frame, fps)}</b> / {formatTimecode(sequence.durationInFrames, fps)}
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
