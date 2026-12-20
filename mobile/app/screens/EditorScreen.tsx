// Screens 2 to 4, the main editor: top bar, the preview (the export's own
// frames), the transport, and the timeline under a fixed centre playhead.
// Scrolling the timeline scrubs; tapping a clip selects it. A selected clip
// (screen 3) gets trim handles on the timeline and the clip toolbar: nudge or
// trim its active edge, split it at the playhead, delete it, or open the
// volume sheet (screen 4) over the timeline. Every edit is an agent MCP tool
// call, sent through useEdit. While a handle is dragged the preview shows the
// clip's edge frame (trim.ts edgePreview); while the volume sheet is open it
// plays the sheet's draft (volume.ts volumePreview).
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
import { hasSound, hasVoiceLane, volumeCalls, volumeOf, volumePreview, type VolumeSettings } from '../volume.ts';
import { VolumeSheet } from '../VolumeSheet.tsx';

export function EditorScreen({ id }: { id: string }) {
  const { state, replace } = useProject(id);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edge, setEdge] = useState<Edge>('end');
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The volume sheet's draft, while it is open. */
  const [volume, setVolume] = useState<VolumeSettings | null>(null);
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
    setVolume(null);
  }, []);

  // The volume sheet: what's saved is read from the project as it is now, so after a refused edit the draft is compared with the fresh one.
  const item = found?.clip.item;
  const saved = useMemo(() => item && sequence ? volumeOf(item, sequence.timeline.tracks?.[item.track]) : null, [item, sequence]);
  const draft = item && saved ? volume : null;
  const heard = useMemo(() => detail && sequence && item && draft ? volumePreview(detail.doc, sequence, item, draft) : null,
    [detail, sequence, item, draft]);
  const onApply = useCallback(() => {
    if (!item || !saved || !draft || !sequence) return;
    const calls = volumeCalls(item, sequence.timeline.fps, saved, draft);
    if (!calls.length) setVolume(null);
    else run(calls, `Volume · ${item.name}`, (applied) => { if (applied) setVolume(null); });
  }, [item, saved, draft, sequence, run]);
  const shown = edgeView ?? heard;

  return (
    <EditorView state={state} sequence={sequence} lanes={lanes} playback={playback}
      frame={drag ? drag.held : playback.frame}
      selectedId={selectedId} onSelect={onSelect}
      edge={edge} drag={drag} edit={edit} onTrim={onTrim} onAction={onAction}
      onVolume={saved ? () => setVolume(saved) : undefined}
      sheet={found && sequence && saved && draft && (
        <VolumeSheet item={found.clip.item} lane={found.lane} fps={sequence.timeline.fps} saved={saved} draft={draft}
          voiceLane={hasVoiceLane(sequence.timeline, found.clip.item.track)} busy={busy}
          onChange={setVolume} onApply={onApply} onClose={() => setVolume(null)} />
      )}
      preview={detail && sequence && (
        <Preview doc={shown?.doc ?? detail.doc} sequence={shown?.sequence ?? sequence} ref={setPlayer} />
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
  /** Opens the volume sheet on the selected clip. */
  onVolume?: () => void;
  /** An open tool sheet (VolumeSheet): it takes the timeline's and the clip toolbar's place. */
  sheet?: ReactNode;
  /** The player; a slot so the tests can render the view without one. */
  preview: ReactNode;
}

export function EditorView({
  state, sequence, lanes, playback, frame, selectedId, onSelect, edge, drag, edit, onTrim, onAction, onVolume, sheet, preview,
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
          {!sheet && (
            <Timeline sequence={sequence} lanes={lanes} filmstrips={state.data.filmstrips} waveforms={state.data.waveforms} frame={frame}
              selectedId={selectedId} onSeek={playback.seek} onSelect={onSelect}
              edge={edge} draft={drag?.timing ?? null} onTrim={edit.busy ? undefined : onTrim} />
          )}
          {edit.error && (
            <p className="editor-toast" role="alert">
              <span>{edit.error}</span>
              <button type="button" onClick={edit.dismiss}>OK</button>
            </p>
          )}
          {sheet}
          {found && !sheet && (
            <ClipToolbar key={found.clip.item.id} name={found.clip.item.name} edge={edge} busy={edit.busy}
              actions={clipActions(found.clip.item, found.lane, edge, frame, state.data.doc.assets)}
              onAction={onAction} onVolume={hasSound(found.clip.item) ? onVolume : undefined} onClose={() => onSelect(null)} />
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
