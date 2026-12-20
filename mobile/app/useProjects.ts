import { useCallback, useEffect, useState } from 'react';
import { fetchProjects, type MobileProject } from './api.ts';

export type ProjectsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; projects: MobileProject[]; loadedAt: number };

/** The project list, refetched whenever the tab comes back into view. */
export function useProjects(): { state: ProjectsState; reload: () => void } {
  const [state, setState] = useState<ProjectsState>({ status: 'loading' });
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    const abort = new AbortController();
    fetchProjects(abort.signal)
      .then((projects) => setState({ status: 'ready', projects, loadedAt: Date.now() }))
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => abort.abort();
  }, [generation]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  return { state, reload };
}
