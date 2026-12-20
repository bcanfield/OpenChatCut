// Placeholder for screen 2 (main editor): the real preview. The screen-2 PR
// builds the transport and timeline around it.
import { fetchProject } from '../api.ts';
import { formatDuration } from '../format.ts';
import { BackIcon } from '../icons.tsx';
import { Preview } from '../Preview.tsx';
import { useFetch } from '../useFetch.ts';

export function ProjectScreen({ id }: { id: string }) {
  const state = useFetch((signal) => fetchProject(id, signal), id);
  const project = state.status === 'ready' ? state.data.project : undefined;
  return (
    <div className="project">
      <header className="project-top">
        <a className="project-back" href="#/" aria-label="Back to projects"><BackIcon /></a>
        <span className="project-name">{project?.name ?? ''}</span>
      </header>
      {state.status === 'loading' && <p className="project-note">Loading…</p>}
      {state.status === 'error' && <p className="project-note">Couldn't open this project: {state.message}</p>}
      {state.status === 'ready' && project && (
        <div className="project-body">
          <div className="project-preview"><Preview detail={state.data} /></div>
          <p className="project-meta">
            {[formatDuration(project.durationSec), project.width && `${project.width}×${project.height}`, project.fps && `${project.fps} fps`]
              .filter(Boolean).join(' · ')}
          </p>
        </div>
      )}
    </div>
  );
}
