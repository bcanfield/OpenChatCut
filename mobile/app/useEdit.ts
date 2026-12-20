// Runs the phone's edits, one at a time: api.ts editProject (agent MCP tools,
// run by the server), then shows the project the response carries, so the
// screen never draws a stale timeline after an edit. A refused edit shows the
// fresh project too (the server sends it), so the next try starts from it.
// Every editing screen uses this.
import { useCallback, useRef, useState } from 'react';
import { ApiError, editProject, type MobileProjectDetail, type MobileToolCall } from './api.ts';

export interface Edit {
  /** An edit is in flight; the edit controls are disabled. */
  busy: boolean;
  /** Why the last edit failed, for the owner; null after a success or `dismiss`. */
  error: string | null;
  /** Sends the calls as one edit; `after` runs once it lands or fails, with whether it applied. */
  run: (calls: MobileToolCall[], label: string, after?: (applied: boolean) => void) => void;
  dismiss: () => void;
}

/** `updatedAt` is the shown project's: edits made against an older one are refused. */
export function useEdit(projectId: string, updatedAt: number | null, show: (detail: MobileProjectDetail) => void): Edit {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const run = useCallback((calls: MobileToolCall[], label: string, after?: (applied: boolean) => void) => {
    if (inFlight.current || updatedAt === null) {
      after?.(false);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError(null);
    editProject(projectId, { calls, label, updatedAt }).then(
      (detail) => {
        show(detail);
        after?.(true);
      },
      (failure: unknown) => {
        if (failure instanceof ApiError && failure.detail) show(failure.detail);
        setError(failure instanceof Error ? failure.message : String(failure));
        after?.(false);
      },
    ).finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
  }, [projectId, updatedAt, show]);

  const dismiss = useCallback(() => setError(null), []);
  return { busy, error, run, dismiss };
}
