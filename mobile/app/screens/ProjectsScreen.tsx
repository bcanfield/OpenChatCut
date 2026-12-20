// Screen 1, Home: the project list. One column of 96 px cards with a 9:16
// poster, duration, name, last edit and review chip; search in the header;
// tap opens.
import { useState } from 'react';
import type { MobileProject } from '../api.ts';
import { formatDuration, formatEdited, matchesQuery } from '../format.ts';
import { CloseIcon, SearchIcon } from '../icons.tsx';
import { projectHref } from '../route.ts';
import { useProjects, type ProjectsState } from '../useProjects.ts';

export function ProjectsScreen() {
  const { state, reload } = useProjects();
  const [query, setQuery] = useState<string | null>(null);
  return <ProjectsView state={state} query={query} onQuery={setQuery} onRetry={reload} />;
}

export interface ProjectsViewProps {
  state: ProjectsState;
  /** null while the search field is closed. */
  query: string | null;
  onQuery: (query: string | null) => void;
  onRetry: () => void;
}

export function ProjectsView({ state, query, onQuery, onRetry }: ProjectsViewProps) {
  return (
    <div className="projects">
      <header className="projects-header">
        {query === null ? (
          <>
            <h1 className="projects-title">Reels</h1>
            <button className="projects-icon" aria-label="Search projects" onClick={() => onQuery('')}><SearchIcon /></button>
          </>
        ) : (
          <>
            <input className="projects-search" type="search" placeholder="Search" aria-label="Search projects"
              autoFocus value={query} onChange={(event) => onQuery(event.target.value)} />
            <button className="projects-icon" aria-label="Close search" onClick={() => onQuery(null)}><CloseIcon /></button>
          </>
        )}
      </header>
      <ProjectsBody state={state} query={query ?? ''} onRetry={onRetry} />
    </div>
  );
}

function ProjectsBody({ state, query, onRetry }: { state: ProjectsState; query: string; onRetry: () => void }) {
  if (state.status === 'loading') return <p className="projects-note">Loading…</p>;
  if (state.status === 'error') {
    return (
      <div className="projects-note">
        <p>Couldn't load projects: {state.message}</p>
        <button className="projects-retry" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  const shown = state.projects.filter((project) => matchesQuery(project, query));
  if (shown.length === 0) {
    return <p className="projects-note">{state.projects.length === 0 ? 'No projects yet.' : 'No matches.'}</p>;
  }
  return (
    <ul className="projects-list">
      {shown.map((project) => <ProjectCard key={project.id} project={project} now={state.loadedAt} />)}
    </ul>
  );
}

const CHIPS = {
  approved: { label: 'Approved', className: 'approved' },
  'needs-changes': { label: 'Needs changes', className: 'changes' },
  draft: { label: 'Draft', className: 'draft' },
} as const;

function ProjectCard({ project, now }: { project: MobileProject; now: number }) {
  const chip = CHIPS[project.reviewStatus ?? 'draft'];
  const duration = formatDuration(project.durationSec);
  return (
    <li>
      <a className="projects-card" href={projectHref(project.id)}>
        <span className="projects-thumb">
          {project.thumbUrl && <img src={project.thumbUrl} alt="" loading="lazy" />}
          {duration && <span className="projects-duration">{duration}</span>}
        </span>
        <span className="projects-info">
          <b className="projects-name">{project.name}</b>
          <span className="projects-meta">Edited {formatEdited(project.updatedAt, now)}</span>
          {project.description && <span className="projects-desc">{project.description}</span>}
          <em className={`projects-chip projects-chip-${chip.className}`}>{chip.label}</em>
        </span>
      </a>
    </li>
  );
}
