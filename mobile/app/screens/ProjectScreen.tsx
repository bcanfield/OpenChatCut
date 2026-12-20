// Placeholder for screen 2 (main editor). It only shows what the list knows
// and links to the desktop editor; the screen-2 PR replaces this file.
import { desktopEditorUrl } from '../api.ts';
import { formatDuration } from '../format.ts';
import { BackIcon } from '../icons.tsx';
import { useProjects } from '../useProjects.ts';

export function ProjectScreen({ id }: { id: string }) {
  const { state } = useProjects();
  const project = state.status === 'ready' ? state.projects.find((p) => p.id === id) : undefined;
  const missing = state.status === 'ready' && !project;
  return (
    <div className="project">
      <header className="project-top">
        <a className="project-back" href="#/" aria-label="Back to projects"><BackIcon /></a>
        <span className="project-name">{project?.name ?? (missing ? 'Not found' : '')}</span>
      </header>
      {project && (
        <div className="project-body">
          <div className="project-poster">{project.thumbUrl && <img src={project.thumbUrl} alt="" />}</div>
          <p className="project-meta">
            {[formatDuration(project.durationSec), project.width && `${project.width}×${project.height}`, project.fps && `${project.fps} fps`]
              .filter(Boolean).join(' · ')}
          </p>
          <p className="project-note">The phone editor is not built yet.</p>
          <a className="project-open" href={desktopEditorUrl(project.id)}>Open in the desktop editor</a>
        </div>
      )}
      {missing && <p className="project-note">This project was deleted or never existed.</p>}
    </div>
  );
}
