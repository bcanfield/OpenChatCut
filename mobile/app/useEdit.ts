// Runs the phone's edits, one at a time: api.ts editProject (agent MCP tools,
// run by the server), then shows the project the response carries, so the
// screen never draws a stale timeline after an edit. Every editing screen uses this.
import { useCallback, useRef, useState } from 'react';
import { editProject, type MobileProjectDetail, type MobileToolCall } from './api.ts';

export interface Edit {
  /** An edit is in flight; the edit controls are disabled. */
  busy: boolean;
  /** Why the last edit failed, for the owner; null after a success or `dismiss`. */
  error: string | null;
  /** Sends the calls as one edit; `after` runs once it lands or fails, with whether it applied. */
  run: (calls: MobileToolCall[], label: string, after?: (applied: boolean) => void) => void;
  dismiss: () => void;
}

export function useEdit(projectId: string, show: (detail: MobileProjectDetail) => void): Edit {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const run = useCallback((calls: MobileToolCall[], label: string, after?: (applied: boolean) => void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    editProject(projectId, { calls, label }).then(
      (detail) => {
        show(detail);
        after?.(true);
      },
      (failure: unknown) => {
        setError(failure instanceof Error ? failure.message : String(failure));
        after?.(false);
      },
    ).finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
  }, [projectId, show]);

  const dismiss = useCallback(() => setError(null), []);
  return { busy, error, run, dismiss };
}
