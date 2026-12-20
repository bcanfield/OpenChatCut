import { useEffect, useState } from 'react';

export type FetchState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T; loadedAt: number };

/**
 * Loads with `load` whenever `key` changes, aborting the previous load. Pass
 * a `load` that only reads `key` and module values: it isn't a dependency.
 */
export function useFetch<T>(load: (signal: AbortSignal) => Promise<T>, key: unknown): FetchState<T> {
  const [state, setState] = useState<FetchState<T>>({ status: 'loading' });
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal)
      .then((data) => setState({ status: 'ready', data, loadedAt: Date.now() }))
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the dependency; see the doc comment.
  }, [key]);
  return state;
}
