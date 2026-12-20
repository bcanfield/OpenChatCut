import { fetchProject, fetchProjects, type MobileProject, type MobileProjectDetail } from './api.ts';
import { useReloadingFetch, type FetchState } from './useFetch.ts';

export type ProjectsState = FetchState<MobileProject[]>;
export type ProjectState = FetchState<MobileProjectDetail>;

/** The project list, refetched whenever the tab comes back into view. */
export function useProjects(): { state: ProjectsState; reload: () => void } {
  return useReloadingFetch(fetchProjects, 'projects');
}

/** One project's detail, refetched the same way. A screen that edits shows the
 *  edit's response with `replace` (see useEdit). */
export function useProject(id: string): { state: ProjectState; reload: () => void; replace: (detail: MobileProjectDetail) => void } {
  return useReloadingFetch((signal) => fetchProject(id, signal), id);
}
