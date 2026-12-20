import { useEffect } from 'react';
import { fetchAgent, fetchProject, fetchProjects, type MobileAgentStatus, type MobileProject, type MobileProjectDetail } from './api.ts';
import { useReloadingFetch, type FetchState } from './useFetch.ts';

export type ProjectsState = FetchState<MobileProject[]>;
export type ProjectState = FetchState<MobileProjectDetail>;
export type AgentState = FetchState<MobileAgentStatus>;

/** The project list, refetched whenever the tab comes back into view. */
export function useProjects(): { state: ProjectsState; reload: () => void } {
  return useReloadingFetch(fetchProjects, 'projects');
}

/** One project's detail, refetched the same way. A screen that edits shows the
 *  edit's response with `replace` (see useEdit). */
export function useProject(id: string): { state: ProjectState; reload: () => void; replace: (detail: MobileProjectDetail) => void } {
  return useReloadingFetch((signal) => fetchProject(id, signal), id);
}

const AGENT_POLL_MS = 4000;

/** The project's agent status (screen 8), refetched the same way, and every
 *  few seconds while a run is going (MobileAgentRun.active), so the sheet follows it. */
export function useAgent(id: string): AgentState {
  const { state, reload } = useReloadingFetch((signal) => fetchAgent(id, signal), id);
  const running = state.status === 'ready' && state.data.runs.some((run) => run.active);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, AGENT_POLL_MS);
    return () => clearInterval(timer);
  }, [running, reload]);
  return state;
}
