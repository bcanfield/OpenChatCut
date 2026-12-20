import { useCallback, useEffect, useState } from 'react';
import { fetchProjects, type MobileProject } from './api.ts';
import { useFetch, type FetchState } from './useFetch.ts';

export type ProjectsState = FetchState<MobileProject[]>;

/** The project list, refetched whenever the tab comes back into view. */
export function useProjects(): { state: ProjectsState; reload: () => void } {
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  const state = useFetch(fetchProjects, generation);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  return { state, reload };
}
