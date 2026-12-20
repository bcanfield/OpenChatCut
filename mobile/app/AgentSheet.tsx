// The agent sheet (screen 8), read-only. It takes the timeline zone like the
// other sheets, so the preview stays above it. The editor's built-in agent
// takes its prompts in the desktop editor and builds and applies its proposals
// in the open desktop tab (mobile/CLAUDE.md, Agent), so here the owner sees
// what waits there for apply or reject, and the project's latest runs.
import { pendingLine, RUN_STATUS } from './agent.ts';
import { formatEdited } from './format.ts';
import { CloseIcon } from './icons.tsx';
import type { AgentState } from './useProjects.ts';

export interface AgentSheetProps {
  /** Ages ("12 min ago") are from when it loaded. */
  state: AgentState;
  onClose: () => void;
}

export function AgentSheet({ state, onClose }: AgentSheetProps) {
  const data = state.status === 'ready' ? state.data : null;
  const loadedAt = state.status === 'ready' ? state.loadedAt : 0;
  return (
    <section className="sheet" aria-label="Agent">
      <button type="button" className="sheet-grab" aria-label="Close" onClick={onClose}><i /></button>
      <header className="agent-head">
        <b className="agent-title">Agent</b>
        <button type="button" className="agent-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
      </header>
      <div className="agent-body">
        <p className="agent-note">Prompt the agent, and apply or reject what it proposes, in the desktop editor: its edits are built in the open desktop tab. Here you can follow it.</p>
        {state.status === 'loading' && <p className="agent-empty">Loading…</p>}
        {state.status === 'error' && <p className="agent-empty">Couldn't load the agent: {state.message}</p>}
        {data?.pending && (
          <div className="agent-pending" role="status">
            <b>Waiting on the desktop</b>
            <span>{pendingLine(data.pending)}</span>
          </div>
        )}
        {data && data.runs.length === 0 && <p className="agent-empty">No agent runs on this project yet.</p>}
        {data && data.runs.length > 0 && (
          <ol className="agent-runs">
            {data.runs.map((run) => (
              <li key={run.runId} className="agent-run">
                <span className="agent-meta">
                  <em className={`agent-status agent-${run.status}`}>{RUN_STATUS[run.status]}</em>
                  <span>{formatEdited(run.updatedAt, loadedAt)}</span>
                </span>
                <span className="agent-prompt">{run.prompt}</span>
                {run.summary && <span className="agent-summary">{run.summary}</span>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
