// The export screen's data (screen 9): the presets and the project's latest
// export (api.ts fetchExport), refetched when the tab comes back into view and
// every 1.5 s while the export runs, so the sheet and the top bar's Export
// button follow it whether the sheet is open or not. `start` and `stop` show
// the response at once. A start refused because the project changed since the
// screen loaded it shows the fresh project (as useEdit does).
import { useCallback, useEffect, useState } from 'react';
import { ApiError, fetchExport, startExport, stopExport, type MobileExportPresetId, type MobileExportState, type MobileProjectDetail } from './api.ts';
import { isRunning } from './export.ts';
import { useReloadingFetch, type FetchState } from './useFetch.ts';

const EXPORT_POLL_MS = 1500;

export interface ExportControl {
  state: FetchState<MobileExportState>;
  /** A start or stop is in flight. */
  busy: boolean;
  /** Why the last start or stop failed, until the next one. */
  error: string | null;
  start: (preset: MobileExportPresetId) => void;
  stop: () => void;
}

/** `updatedAt` is the shown project's: the server exports it only if it's still the saved one. */
export function useExport(id: string, updatedAt: number | null, show: (detail: MobileProjectDetail) => void): ExportControl {
  const { state, reload, replace } = useReloadingFetch((signal) => fetchExport(id, signal), `export\u0000${id}`);
  const running = state.status === 'ready' && isRunning(state.data.job);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, EXPORT_POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = useCallback((call: () => Promise<MobileExportState>) => {
    setBusy(true);
    setError(null);
    call().then((data) => {
      replace(data);
      reload(); // aborts a poll sent before this answer, which would otherwise land after it and show the old state
    }, (failure: unknown) => {
      if (failure instanceof ApiError && failure.detail) show(failure.detail);
      setError(failure instanceof Error ? failure.message : String(failure));
      reload();
    }).finally(() => setBusy(false));
  }, [replace, show, reload]);

  const start = useCallback((preset: MobileExportPresetId) => {
    if (updatedAt !== null) act(() => startExport(id, { preset, updatedAt }));
  }, [act, id, updatedAt]);
  const stop = useCallback(() => act(() => stopExport(id)), [act, id]);
  return { state, busy, error, start, stop };
}
