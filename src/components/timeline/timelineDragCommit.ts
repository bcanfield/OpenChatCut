import { trackKind, type TimelineState, type TrackId } from '../../../composition/editor/types';
import { groupMoveIds, moveItemsByDelta } from '../../editor/multiSelect';
import { rateStretchItem } from '../../editor/rateStretch';
import { trimStartTiming } from '../../../composition/editor/sourceLimit';
import { reduce } from '../../editor/reduce';
import type { EditorCommands } from '../../editor/store';
import { showAppToast } from '../../ui/appToast';
import { t } from '../../i18n/locale';
import type { Drag, EditMode } from './timelineUtil';

/**
 * The right edge of the nearest same-track clip that ends at or before `baseStart`.
 * Used to clamp a left-extend trim so the dragged edge never overlaps its predecessor
 * (which would be rolled back by the overlap guard and "bounce" on release).
 */
export function predecessorRightEdge(state: TimelineState, id: string, track: TrackId | undefined, baseStart: number): number {
  let rightEdge = -Infinity;
  for (const item of state.items) {
    if (item.id === id || item.track !== track) continue;
    const end = item.startFrame + item.durationInFrames;
    if (end > baseStart) continue;
    if (end > rightEdge) rightEdge = end;
  }
  return rightEdge;
}

function commitMoveGesture(state: TimelineState, commands: EditorCommands, drag: Drag) {
  const { id, baseStart, deltaF, targetTrack, baseTrack } = drag;
  const validTrack = !!targetTrack
    && trackKind(state, targetTrack) === trackKind(state, baseTrack)
    && !state.tracks?.[targetTrack]?.locked;
  const track = validTrack ? targetTrack : baseTrack;
  if (deltaF === 0 && track === baseTrack) return;
  const ids = groupMoveIds(state, id);
  if (ids.length === 1) {
    commands.moveItem(id, { startFrame: Math.max(0, baseStart + deltaF), track });
    return;
  }
  const next = moveItemsByDelta(
    state,
    ids,
    deltaF,
    track !== baseTrack ? { from: baseTrack, to: track } : null,
  );
  if (next !== state) commands.applyState(next);
}

function commitTrimGesture(
  state: TimelineState,
  commands: EditorCommands,
  drag: Drag,
  editMode: EditMode,
) {
  const { id, mode, baseStart, baseDur, baseSrcIn, deltaF, baseTrack } = drag;
  if (editMode === 'rate-stretch') {
    const next = rateStretchItem(state, id, mode === 'trim-left' ? 'left' : 'right', deltaF);
    if (next !== state) commands.applyState(next);
    return;
  }
  if (mode === 'trim-left') {
    const target = state.items.find((item) => item.id === id);
    if (!target) return;
    // Left-extend must stop at the nearest preceding same-track clip's right edge.
    // Without this clamp the retime would overlap the predecessor and the reducer's
    // overlap guard would roll the whole gesture back — dragging past it would show
    // a preview extension but "bounce" on release.
    const timing = trimStartTiming(
      target,
      { startFrame: baseStart, durationInFrames: baseDur, srcInFrame: baseSrcIn },
      deltaF,
      predecessorRightEdge(state, id, baseTrack, baseStart) - baseStart,
    );
    if (!timing) return;
    // Trim tool: the start stays put and everything after the clip closes up (or is
    // pushed), sync-locked groups included, like a right-edge trim.
    if (editMode !== 'trim') commands.setItemTiming(id, timing);
    else commitRippleRetime(state, commands, id, { ...timing, ripple: true, rippleEdge: 'start' });
    return;
  }
  const durationInFrames = Math.max(1, baseDur + deltaF);
  const actual = durationInFrames - baseDur;
  if (actual === 0) return;
  if (editMode !== 'trim') {
    commands.setItemTiming(id, { durationInFrames });
    return;
  }
  commitRippleRetime(state, commands, id, { durationInFrames, ripple: true });
}

/**
 * Trim-tool commits ripple through the reducer's retime, so sync-locked groups on other
 * tracks follow. A retime the reducer refuses (conflicting sync-lock deltas, a follower on
 * a locked track) is reported instead of falling back to a same-track-only ripple.
 */
function commitRippleRetime(
  state: TimelineState,
  commands: EditorCommands,
  id: string,
  timing: Parameters<EditorCommands['setItemTiming']>[1],
) {
  if (reduce(state, { type: 'retime', id, ...timing }) === state) {
    showAppToast(t('无法波纹裁剪：后面的片段在锁定轨道上，或同步锁定的位移冲突'), { error: true });
    return;
  }
  commands.setItemTiming(id, timing);
}

export function commitTimelineDragGesture(
  state: TimelineState,
  commands: EditorCommands,
  drag: Drag,
  editMode: EditMode,
) {
  if (drag.mode === 'slip') {
    if (Math.abs(drag.deltaF) >= 1e-6) commands.slipItem(drag.id, drag.deltaF);
  } else if (drag.mode === 'move') commitMoveGesture(state, commands, drag);
  else commitTrimGesture(state, commands, drag, editMode);
}
