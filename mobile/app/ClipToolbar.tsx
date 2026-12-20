// The clip toolbar (screen 3): it replaces the root toolbar while a clip is
// selected. ‹ clears the selection; then −1f / +1f nudge the active edge,
// To playhead trims it there, Split cuts at the playhead, Delete removes the
// clip. It scrolls sideways; later screens add their tools (Volume, Speed…) to it.
import type { ReactNode } from 'react';
import { BackIcon, DeleteIcon, SplitIcon, ToPlayheadIcon } from './icons.tsx';
import { edgeName as nameOf, type ClipAction, type ClipActionName, type Edge } from './trim.ts';

export function ClipToolbar({ name, edge, busy, actions, onAction, onClose }: {
  name: string;
  edge: Edge;
  /** An edit is in flight: every tool waits. */
  busy: boolean;
  actions: Record<ClipActionName, ClipAction | null>;
  onAction: (action: ClipAction) => void;
  onClose: () => void;
}) {
  const edgeName = nameOf(edge);
  const tool = (which: ClipActionName, label: ReactNode, aria: string, className = '') => {
    const action = actions[which];
    return (
      <button type="button" className={`clipbar-tool${className}`} aria-label={aria} disabled={busy || !action}
        onClick={() => action && onAction(action)}>
        {label}
      </button>
    );
  };
  return (
    <div className="clipbar" role="toolbar" aria-label={`${name} tools`} aria-busy={busy}>
      <button type="button" className="clipbar-back" aria-label="Done with this clip" onClick={onClose}><BackIcon /></button>
      <div className="clipbar-tools">
        {tool('nudgeBack', <><b>−1f</b><span>{edgeName} edge</span></>, `Nudge the ${edgeName} edge back a frame`, ' clipbar-nudge')}
        {tool('nudgeForward', <><b>+1f</b><span>{edgeName} edge</span></>, `Nudge the ${edgeName} edge on a frame`, ' clipbar-nudge')}
        {tool('toPlayhead', <><ToPlayheadIcon /><span>To playhead</span></>, `Trim the ${edgeName} edge to the playhead`)}
        <i className="clipbar-divider" aria-hidden="true" />
        {tool('split', <><SplitIcon /><span>Split</span></>, 'Split at the playhead')}
        {tool('remove', <><DeleteIcon /><span>Delete</span></>, `Delete ${name}`, ' clipbar-delete')}
      </div>
    </div>
  );
}
