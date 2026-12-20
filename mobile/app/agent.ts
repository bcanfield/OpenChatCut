// Screen 8's labels: a run's state and the line for a proposal waiting in the desktop editor.
import type { MobileAgentRun, MobileAgentStatus } from './api.ts';

export const RUN_STATUS: Record<MobileAgentRun['status'], string> = {
  running: 'Running',
  waiting_approval: 'Waiting for approval',
  awaiting_user: 'Waiting for an answer',
  completed: 'Done',
  failed: 'Failed',
  aborted: 'Stopped',
  interrupted: 'Interrupted',
};

/** "occ_sync proposes 3 changes: Tighten the cup shot": the name the edit session began with. */
export function pendingLine(pending: NonNullable<MobileAgentStatus['pending']>): string {
  const changes = `${pending.changes} change${pending.changes === 1 ? '' : 's'}`;
  return `${pending.client} proposes ${changes}${pending.title ? `: ${pending.title}` : ''}`;
}
