import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api.ts';

export type FetchState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T; loadedAt: number };

/**
 * Loads with `load` whenever `key` changes, aborting the previous load. Pass
 * a `load` that only reads `key` and module values: it isn't a dependency.
 * A reload keeps showing the last data until the new data arrives, and keeps
 * it if the reload fails (a blip, the server restarting): see stateAfterError.
 * `replace` shows data the caller already has (an edit's response).
 */
export function useFetch<T>(load: (signal: AbortSignal) => Promise<T>, key: unknown): [FetchState<T>, (data: T) => void] {
  const [state, setState] = useState<FetchState<T>>({ status: 'loading' });
  const replace = useCallback((data: T) => setState({ status: 'ready', data, loadedAt: Date.now() }), []);
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal)
      .then((data) => setState({ status: 'ready', data, loadedAt: Date.now() }))
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        setState((last) => stateAfterError(last, error));
      });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the dependency; see the doc comment.
  }, [key]);
  return [state, replace];
}

/** What a failed load leaves on screen: the last data, unless there was none
 *  or the server says the thing is gone (404). */
export function stateAfterError<T>(last: FetchState<T>, error: unknown): FetchState<T> {
  const gone = error instanceof ApiError && error.status === 404;
  if (last.status === 'ready' && !gone) return last;
  return { status: 'error', message: error instanceof Error ? error.message : String(error) };
}

/** `useFetch` plus `reload`, which also runs whenever the tab comes back into
 *  view, so an edit made elsewhere (the desktop, an agent) shows up, and `replace`. */
export function useReloadingFetch<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string,
): { state: FetchState<T>; reload: () => void; replace: (data: T) => void } {
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  const [state, replace] = useFetch(load, `${generation}\u0000${key}`);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  return { state, reload, replace };
}
