import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MobileAgentRun, MobileAgentStatus } from './api.ts';
import { pendingLine } from './agent.ts';
import { AgentSheet, type AgentSheetProps } from './AgentSheet.tsx';

const now = Date.UTC(2026, 11, 20, 12, 0);
const run = (runId: string, status: MobileAgentRun['status'], minutesAgo: number, summary: string | null = null): MobileAgentRun =>
  ({ runId, status, prompt: `Prompt ${runId}`, summary, updatedAt: now - minutesAgo * 60_000, active: status === 'running' });
const ready = (data: MobileAgentStatus): AgentSheetProps['state'] => ({ status: 'ready', data, loadedAt: now });
const render = (state: AgentSheetProps['state']) => renderToStaticMarkup(<AgentSheet state={state} onClose={() => {}} />);

// Runs newest first, with their state, age (as of the load), prompt and closing message; the note says where prompts and proposals go.
const html = render(ready({
  runs: [run('live', 'running', 0), run('done', 'completed', 12, 'Trimmed the cup shot by 0.5 s.'), run('bad', 'failed', 90)],
  pending: null,
}));
assert.match(html, /<section class="sheet" aria-label="Agent">/);
assert.match(html, /apply or reject what it proposes, in the desktop editor/);
assert.match(html, /<em class="agent-status agent-running">Running<\/em><span>just now<\/span><\/span><span class="agent-prompt">Prompt live<\/span><\/li>/);
assert.match(html, /<em class="agent-status agent-completed">Done<\/em><span>12 min ago<\/span>.*<span class="agent-summary">Trimmed the cup shot by 0.5 s.<\/span>/);
assert.match(html, /agent-failed">Failed<\/em><span>1 h ago<\/span>/);
assert.doesNotMatch(html, /agent-pending/);
assert.doesNotMatch(html, /<input|<textarea|<form/, 'read-only: no composer');

// A proposal waiting on the desktop.
const pending = { client: 'claude-code-builtin', title: 'Tighten the cup shot', changes: 3, createdAt: now };
assert.match(render(ready({ runs: [], pending })),
  /<div class="agent-pending" role="status"><b>Waiting on the desktop<\/b><span>claude-code-builtin proposes 3 changes: Tighten the cup shot<\/span><\/div><p class="agent-empty">No agent runs on this project yet.<\/p>/);
assert.equal(pendingLine({ ...pending, title: null, changes: 1 }), 'claude-code-builtin proposes 1 change');

// Loading and a failed load.
assert.match(render({ status: 'loading' }), /<p class="agent-empty">Loading…<\/p>/);
assert.match(render({ status: 'error', message: 'HTTP 500' }), /Couldn&#x27;t load the agent: HTTP 500/);

console.log('AgentSheet.test: runs, pending proposal, empty, loading and error passed');
