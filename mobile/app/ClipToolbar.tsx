// The clip toolbar (screen 3): it replaces the root toolbar while a clip is
// selected. ‹ clears the selection; then −1f / +1f nudge the active edge,
// To playhead trims it there, Split cuts at the playhead, Delete removes the
// clip, on a second tap within 3 s (there is no undo yet, and a stray tap is easy).
// Volume (screen 4) opens the volume sheet on a clip with sound, and Text
// (screen 5) the captions sheet on a clip with words. It scrolls sideways;
// later screens add their tools (Speed, Transform…) to it.
import { useEffect, useState, type ReactNode } from 'react';
import { BackIcon, DeleteIcon, SplitIcon, TextIcon, ToPlayheadIcon, VolumeIcon } from './icons.tsx';
import { edgeName as nameOf, type ClipAction, type ClipActionName, type Edge } from './trim.ts';

/** How long Delete stays armed after its first tap. */
export const DELETE_CONFIRM_MS = 3000;

export function ClipToolbar({ name, edge, busy, actions, onAction, onVolume, onText, onClose, armed: armedAtFirst = false }: {
  name: string;
  edge: Edge;
  /** An edit is in flight: every tool waits. */
  busy: boolean;
  actions: Record<ClipActionName, ClipAction | null>;
  onAction: (action: ClipAction) => void;
  /** Opens the volume sheet; without it (a clip with no sound) there is no Volume tool. */
  onVolume?: () => void;
  /** Opens the captions sheet on its words; without it (a clip with no words) there is no Text tool. */
  onText?: () => void;
  onClose: () => void;
  /** Start with Delete armed (the tests). */
  armed?: boolean;
}) {
  const edgeName = nameOf(edge);
  const [armed, setArmed] = useState(armedAtFirst);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), DELETE_CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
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
        {onText && (
          <button type="button" className="clipbar-tool" aria-label={`Words of ${name}`} disabled={busy} onClick={onText}>
            <TextIcon /><span>Text</span>
          </button>
        )}
        {onVolume && (
          <button type="button" className="clipbar-tool" aria-label={`Volume of ${name}`} disabled={busy} onClick={onVolume}>
            <VolumeIcon /><span>Volume</span>
          </button>
        )}
        <button type="button" className={`clipbar-tool clipbar-delete${armed ? ' clipbar-armed' : ''}`}
          aria-label={armed ? `Tap again to delete ${name}` : `Delete ${name}`} disabled={busy || !actions.remove}
          onClick={() => {
            if (!armed) setArmed(true);
            else if (actions.remove) {
              setArmed(false);
              onAction(actions.remove);
            }
          }}>
          <DeleteIcon /><span>{armed ? 'Confirm' : 'Delete'}</span>
        </button>
      </div>
    </div>
  );
}
