// Placeholder for screen 2 (main editor): the real preview, then a link to the
// desktop editor. The screen-2 PR builds the transport and timeline around it.
import { useEffect, useState } from 'react';
import { desktopEditorUrl, fetchProject, type MobileProjectDetail } from '../api.ts';
import { formatDuration } from '../format.ts';
import { BackIcon } from '../icons.tsx';
import { Preview } from '../Preview.tsx';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; detail: MobileProjectDetail };

export function ProjectScreen({ id }: { id: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  useEffect(() => {
    const abort = new AbortController();
    fetchProject(id, abort.signal)
      .then((detail) => setState({ status: 'ready', detail }))
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => abort.abort();
  }, [id]);
  const project = state.status === 'ready' ? state.detail.project : undefined;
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
          <div className="project-preview"><Preview detail={state.detail} /></div>
          <p className="project-meta">
            {[formatDuration(project.durationSec), project.width && `${project.width}×${project.height}`, project.fps && `${project.fps} fps`]
              .filter(Boolean).join(' · ')}
          </p>
          <a className="project-open" href={desktopEditorUrl(project.id)}>Open in the desktop editor</a>
        </div>
      )}
    </div>
  );
}
