// Screens 2 to 7, the main editor: top bar, the preview (the export's own
// frames), the transport, and the timeline under a fixed centre playhead.
// Scrolling the timeline scrubs; tapping a clip selects it. A selected clip
// (screen 3) gets trim handles on the timeline and the clip toolbar: nudge or
// trim its active edge, split it at the playhead, delete it, or open the
// volume sheet (screen 4) over the timeline. With nothing selected, the root
// toolbar opens the captions sheet (screen 5); a text clip's toolbar opens it
// on that clip. A cut's button opens the transition sheet (screen 6), and the
// preview loops that cut. Review|Edit in the top bar switches to review mode
// (screen 7): the review sheet takes the timeline's place, with the verdict and
// the comments, and comments at the playhead. The root toolbar's Agent opens
// the agent sheet (screen 8, read-only: the built-in agent's runs and a
// proposal waiting in the desktop editor). Export in the top bar opens the
// export sheet (screen 9): a preview export of the saved project, rendered on
// the Mac, whose progress the button shows. Every edit is an agent MCP tool
// call, sent through useEdit.
// While a handle is dragged the preview shows the clip's edge frame (trim.ts
// edgePreview); while a sheet holds a draft it plays it (volume.ts
// volumePreview, captions.ts textPreview, transitions.ts transitionPreview).
import type { PlayerRef } from '@remotion/player';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  addText, cueEdit, hasWords, openCaptions, seekInto, tapRow, textDraftOf, textPreview, textRows, textSave, type CaptionsUi, type CueRow, type Row,
  type TextDraft, type TextRow,
} from '../captions.ts';
import { CaptionsSheet, TextEditor } from '../CaptionsSheet.tsx';
import { AgentSheet } from '../AgentSheet.tsx';
import { ClipToolbar } from '../ClipToolbar.tsx';
import { exportButtonLabel } from '../export.ts';
import { ExportSheet } from '../ExportSheet.tsx';
import { AgentIcon, CaptionsIcon, PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon, BackIcon } from '../icons.tsx';
import { Preview } from '../Preview.tsx';
import { composerSend, resolveSend, reviewRows, verdictSend } from '../review.ts';
import { ReviewSheet } from '../ReviewSheet.tsx';
import { Timeline, type TrimEvent } from '../Timeline.tsx';
import {
  cutsOf, cutWindow, draftOf, laneCutsOf, openCut, openedCut, transitionApply, transitionPreview, type Cut, type TransitionUi,
} from '../transitions.ts';
import { TransitionSheet } from '../TransitionSheet.tsx';
import { findClip, formatTimecode, lanesOf, sequenceOf, type Lane, type Sequence } from '../timeline.ts';
import { clipActions, dragStep, edgeAt, edgeDelta, edgePreview, formatFrames, type ClipAction, type Drag, type Edge } from '../trim.ts';
import { useEdit, type Edit } from '../useEdit.ts';
import { useExport } from '../useExport.ts';
import { usePlayback, type Playback } from '../usePlayback.ts';
import { useKeyboardViewport, type KeyboardViewport } from '../useKeyboard.ts';
import { useAgent, useProject, type ProjectState } from '../useProjects.ts';
import { hasSound, hasVoiceLane, volumeOf, volumePreview, volumeSave, type VolumeSettings } from '../volume.ts';
import { VolumeSheet } from '../VolumeSheet.tsx';

export function EditorScreen({ id }: { id: string }) {
  const { state, replace } = useProject(id);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edge, setEdge] = useState<Edge>('end');
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The volume sheet's draft, while it is open. */
  const [volume, setVolume] = useState<VolumeSettings | null>(null);
  /** The captions sheet, while it is open. */
  const [captions, setCaptions] = useState<CaptionsUi | null>(null);
  /** The transition sheet's cut (its incoming clip) and draft, while it is open. */
  const [transition, setTransition] = useState<TransitionUi | null>(null);
  /** Review mode (screen 7): the review sheet in the timeline's place. */
  const [mode, setMode] = useState<Mode>('edit');
  /** The agent sheet (screen 8), while it is open. */
  const [agent, setAgent] = useState(false);
  /** The export sheet (screen 9), while it is open. */
  const [exportOpen, setExportOpen] = useState(false);
  const detail = state.status === 'ready' ? state.data : null;
  const sequence = useMemo(() => (detail ? sequenceOf(detail) : null), [detail]);
  const lanes = useMemo(() => (sequence ? lanesOf(sequence) : []), [sequence]);
  const playback = usePlayback(player, sequence?.durationInFrames ?? 1);
  const edit = useEdit(id, detail?.project.updatedAt ?? null, replace);
  const exporting = useExport(id, detail?.project.updatedAt ?? null, replace);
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
    const save = volumeSave(item, sequence.timeline.fps, saved, draft);
    if (!save) setVolume(null);
    else run(save.calls, save.label, (applied) => { if (applied) setVolume(null); });
  }, [item, saved, draft, sequence, run]);

  // The captions sheet: its rows, and the text clip open in its editor with the draft the player shows.
  const rows = useMemo(() => captions && sequence ? textRows(sequence.timeline) : [], [captions, sequence]);
  const textRow = captions?.text ? rows.find((row): row is TextRow => row.kind === 'text' && row.id === captions.text!.id) ?? null : null;
  const textLane = textRow ? findClip(lanes, textRow.id)?.lane ?? null : null;
  const textSaved = useMemo(() => textRow ? textDraftOf(textRow) : null, [textRow]);
  const textDraft = textSaved ? captions?.text?.draft ?? textSaved : null;
  const textShown = useMemo(() => detail && sequence && textRow && textSaved && textDraft && textDraft !== textSaved
    ? textPreview(detail.doc, sequence, textRow, textSaved, textDraft) : null, [detail, sequence, textRow, textSaved, textDraft]);
  const setText = useCallback((draft: TextDraft | null) =>
    setCaptions((ui) => ui?.text ? { ...ui, text: draft ? { ...ui.text, draft } : null } : ui), []);
  const onTapRow = useCallback((row: Row) => {
    if (!captions) return;
    const next = tapRow(captions, row);
    setCaptions(next.ui);
    if (next.seek !== null) seek(next.seek);
  }, [captions, seek]);
  const onSaveCue = useCallback((row: CueRow, text: string) => {
    const save = cueEdit(row, text);
    const close = () => setCaptions((ui) => ui && { ...ui, editing: null });
    if (!save) close();
    else run([save.call], save.label, (applied) => { if (applied) close(); });
  }, [run]);
  const onAddText = useCallback((text: string, done: () => void) => {
    const add = sequence && addText(sequence.timeline, lanes, frameNow.current, text);
    if (add) run(add.calls, add.label, (applied) => { if (applied) done(); });
  }, [sequence, lanes, run]);
  const onApplyText = useCallback(() => {
    if (!textRow || !textSaved || !textDraft) return;
    const save = textSave(textRow, textSaved, textDraft);
    if (!save) setText(null);
    else run(save.calls, save.label, (applied) => { if (applied) setText(null); });
  }, [textRow, textSaved, textDraft, run, setText]);
  const keyboard = useKeyboardViewport();

  // The transition sheet: its cut as the project has it now (gone after an edit removed it), the draft the player loops.
  const cuts = useMemo(() => sequence ? lanes.flatMap((lane) => cutsOf(lane, sequence.timeline.transitions)) : [], [sequence, lanes]);
  const cut = openedCut(cuts, transition);
  // An edit (an agent's, through a refused phone edit's refresh) removed the cut: drop its draft too
  // (React's adjust-state-while-rendering pattern, so it can't come back if the cut does).
  if (transition && !cut) setTransition(null);
  const cutSaved = useMemo(() => cut ? draftOf(cut) : null, [cut]);
  const cutDraft = cut ? transition!.draft : null;
  const cutShown = useMemo(() => detail && sequence && cut && cutDraft ? transitionPreview(detail.doc, sequence, cut, cutDraft) : null,
    [detail, sequence, cut, cutDraft]);
  const cutLoop = useMemo(() => sequence && cut && cutDraft ? cutWindow(cut, cutDraft, sequence.timeline.fps, sequence.durationInFrames) : null,
    [sequence, cut, cutDraft]);
  const onCut = useCallback((next: Cut) => {
    if (!sequence) return;
    const open = openCut(next, sequence.timeline.fps, sequence.durationInFrames);
    setSelectedId(null);
    setTransition(open.ui);
    seek(open.seek);
  }, [sequence, seek]);
  const onApplyTransition = (all: boolean) => {
    if (!transition) return;
    const save = transitionApply(cuts, transition, all);
    if (!save) setTransition(null);
    else run(save.calls, save.label, (applied) => { if (applied) setTransition(null); });
  };

  // Review mode: the sequence's comments, and what each of the sheet's actions sends.
  const comments = useMemo(() => detail ? reviewRows(detail.comments, detail.timelineId) : [], [detail]);
  const onMode = useCallback((next: Mode) => {
    setMode(next);
    setSelectedId(null);
    setVolume(null);
    setCaptions(null);
    setTransition(null);
    setAgent(false);
    setExportOpen(false);
  }, []);
  // The export renders the saved project, so it closes any draft (and selection) the preview would otherwise play.
  const onExport = useCallback(() => {
    setSelectedId(null);
    setVolume(null);
    setCaptions(null);
    setTransition(null);
    setAgent(false);
    setExportOpen(true);
  }, []);
  const reviewStatus = detail?.project.reviewStatus ?? null;
  const reviewSheet = mode === 'review' && detail && sequence ? (
    <ReviewSheet rows={comments} fps={sequence.timeline.fps} frame={playback.frame} status={reviewStatus} busy={busy}
      onSeek={seek}
      onSend={(replyTo, text, done) => {
        const send = composerSend(replyTo, detail.timelineId, frameNow.current, text);
        if (send) run([send.call], send.label, (applied) => { if (applied) done(); });
      }}
      onResolve={(comment) => { const send = resolveSend(comment); run([send.call], send.label); }}
      onVerdict={(next) => { const send = verdictSend(reviewStatus, next); run([send.call], send.label); }}
      onCompose={() => seek(frameNow.current)} />
  ) : null;

  const shown = edgeView ?? heard ?? textShown ?? cutShown;

  return (
    <EditorView state={state} sequence={sequence} lanes={lanes} playback={playback}
      frame={drag ? drag.held : playback.frame}
      selectedId={selectedId} onSelect={onSelect}
      edge={edge} drag={drag} edit={edit} onTrim={onTrim} onAction={onAction} cuts={cuts} onCut={onCut}
      onVolume={() => setVolume(saved)}
      onCaptions={() => setCaptions(openCaptions())}
      onAgent={() => setAgent(true)}
      onExport={onExport}
      exportLabel={exportButtonLabel(exporting.state.status === 'ready' ? exporting.state.data.job : null)}
      onText={() => {
        if (!item) return;
        setCaptions(openCaptions(item.id));
        const to = seekInto(item, frameNow.current); // so the preview shows the words being edited
        if (to !== null) seek(to);
      }}
      keyboard={keyboard}
      mode={mode} onMode={onMode}
      sheet={exportOpen && detail ? <ExportSheet project={detail.project} control={exporting} onClose={() => setExportOpen(false)} /> : reviewSheet ?? (agent ? <AgentPanel id={id} onClose={() => setAgent(false)} /> : cut && cutSaved && cutDraft && sequence && detail ? (
        <TransitionSheet cut={cut} fps={sequence.timeline.fps} saved={cutSaved} draft={cutDraft} laneCuts={laneCutsOf(cuts, cut)} assets={detail.doc.assets} busy={busy}
          onChange={(next) => setTransition({ cutId: cut.id, draft: next })}
          onApply={() => onApplyTransition(false)} onApplyAll={() => onApplyTransition(true)} onClose={() => setTransition(null)} />
      ) : found && item && sequence && saved && draft ? (
        <VolumeSheet item={item} lane={found.lane} fps={sequence.timeline.fps} saved={saved} draft={draft}
          voiceLane={hasVoiceLane(sequence.timeline, item.track)} busy={busy}
          onChange={setVolume} onApply={onApply} onClose={() => setVolume(null)} />
      ) : captions && sequence && detail && (textRow && textLane && textSaved && textDraft ? (
        <TextEditor row={textRow} lane={textLane} assets={detail.doc.assets} fps={sequence.timeline.fps} frame={playback.frame}
          saved={textSaved} draft={textDraft} busy={busy} onChange={setText} onApply={onApplyText}
          onBack={() => setText(null)} />
      ) : (
        <CaptionsSheet rows={rows} fps={sequence.timeline.fps} frame={playback.frame} picked={captions.picked} editing={captions.editing}
          busy={busy} onTap={onTapRow} onSaveCue={onSaveCue} onCancelCue={() => setCaptions({ ...captions, editing: null })}
          onAdd={onAddText} onClose={() => setCaptions(null)} />
      )))}
      preview={detail && sequence && (
        <Preview doc={shown?.doc ?? detail.doc} sequence={shown?.sequence ?? sequence} ref={setPlayer}
          selectedItemId={cut?.id ?? null} loop={cutLoop} />
      )} />
  );
}

/** The agent sheet with its data, which loads when it opens. */
function AgentPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const state = useAgent(id);
  return <AgentSheet state={state} onClose={onClose} />;
}

/** Edit (screens 2 to 6) or review (screen 7). */
export type Mode = 'edit' | 'review';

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
  /** Opens the volume sheet on the selected clip; offered only on a clip with sound. */
  onVolume?: () => void;
  /** Opens the captions sheet (the root toolbar's Captions). */
  onCaptions?: () => void;
  /** Opens the agent sheet (the root toolbar's Agent). */
  onAgent?: () => void;
  /** Opens the export sheet (the top bar's Export), whose label shows a running export's progress. */
  onExport?: () => void;
  exportLabel?: string;
  /** Opens the captions sheet on the selected clip's words; offered only on a clip with words. */
  onText?: () => void;
  /** The timeline's cuts, and what tapping one does (open the transition sheet); without onCut they have no buttons. */
  cuts?: Cut[];
  onCut?: (cut: Cut) => void;
  /** The on-screen keyboard, while it is open: the editor fits above it. */
  keyboard?: KeyboardViewport | null;
  /** Review or edit, and the top bar's switch between them; without onMode there's no switch. */
  mode?: Mode;
  onMode?: (mode: Mode) => void;
  /** An open sheet (VolumeSheet, CaptionsSheet, TransitionSheet, AgentSheet, ExportSheet, or ReviewSheet in review mode): it takes the timeline's and the toolbars' place. */
  sheet?: ReactNode;
  /** The player; a slot so the tests can render the view without one. */
  preview: ReactNode;
}

export function EditorView({
  state, sequence, lanes, playback, frame, selectedId, onSelect, edge, drag, edit, onTrim, onAction, onVolume, onCaptions, onAgent, onExport, exportLabel = 'Export',
  onText, cuts, onCut, keyboard, mode = 'edit', onMode, sheet, preview,
}: EditorViewProps) {
  const project = state.status === 'ready' ? state.data.project : undefined;
  const found = findClip(lanes, selectedId);
  return (
    <div className={`editor${keyboard ? ' editor-kb' : ''}`}
      style={keyboard ? { height: keyboard.height, transform: `translateY(${keyboard.top}px)` } : undefined}>
      <header className="editor-top">
        <a className="editor-back" href="#/" aria-label="Back to projects"><BackIcon /></a>
        <span className="editor-name">{project?.name ?? ''}</span>
        {onMode && (
          <span className="editor-mode" role="group" aria-label="Mode">
            {(['review', 'edit'] as const).map((each) => (
              <button key={each} type="button" aria-pressed={mode === each} onClick={() => onMode(each)}>
                {each === 'review' ? 'Review' : 'Edit'}
              </button>
            ))}
          </span>
        )}
        {onExport && (
          <button type="button" className="editor-export" aria-label={exportLabel === 'Export' ? undefined : `Export, ${exportLabel}`}
            onClick={onExport}>{exportLabel}</button>
        )}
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
              edge={edge} draft={drag?.timing ?? null} onTrim={edit.busy ? undefined : onTrim}
              cuts={cuts} onCut={edit.busy ? undefined : onCut} />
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
              onAction={onAction} onVolume={hasSound(found.clip.item) ? onVolume : undefined}
              onText={hasWords(found.clip.item) ? onText : undefined} onClose={() => onSelect(null)} />
          )}
          {!found && !sheet && (onCaptions || onAgent) && (
            <div className="clipbar" role="toolbar" aria-label="Tools">
              <div className="clipbar-tools">
                {onCaptions && <button type="button" className="clipbar-tool" onClick={onCaptions}><CaptionsIcon /><span>Captions</span></button>}
                {onAgent && <button type="button" className="clipbar-tool" onClick={onAgent}><AgentIcon /><span>Agent</span></button>}
              </div>
            </div>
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
