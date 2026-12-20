// manage_review_comments: the editor's review comments (kv `review:<projectId>`, the
// Comments panel in src/review/) and the project's approved / needs-changes verdict
// (kv `review-status:<projectId>`, shared/review-status.ts) over MCP. Comments live outside the project document,
// so this is a control tool: it needs a bound project but no edit session, and it works
// whether or not an editor tab has the project open.
import { withSerializedProjectStore, type LockedProjectStore } from '../plugins/project-store.ts';
import {
  appendReviewReply,
  createReviewComment,
  normalizeReviewComments,
  setReviewResolved,
  type ReviewComment,
} from '../../src/review/reviewModel.ts';
import { isReviewStatus, normalizeReviewStatus, reviewStatusKey, type ReviewStatusRecord } from '../../shared/review-status.ts';
import { ExternalEditorCallError } from './broker.ts';

type RunLocked = <T>(work: (store: LockedProjectStore) => Promise<T>) => Promise<T>;

const reviewKey = (projectId: string): string => `review:${projectId}`;
const ACTIONS = ['list', 'add', 'reply', 'resolve', 'set_status'] as const;
type Action = (typeof ACTIONS)[number];
const isAction = (value: unknown): value is Action => ACTIONS.includes(value as Action);

function findComment(comments: readonly ReviewComment[], ref: unknown): ReviewComment {
  const id = typeof ref === 'string' ? ref.trim() : '';
  if (!id) throw new ExternalEditorCallError('rejected', 'commentId is required');
  const hits = comments.filter((comment) => comment.id === id || comment.id.startsWith(id));
  const exact = hits.find((comment) => comment.id === id);
  if (exact || hits.length === 1) return exact ?? hits[0]!;
  throw new ExternalEditorCallError('rejected', hits.length ? `ambiguous commentId ${id}` : `comment not found: ${id}`);
}

function listing(projectId: string, comments: readonly ReviewComment[], reviewStatus: ReviewStatusRecord | null) {
  return {
    ok: true,
    projectId,
    reviewStatus,
    openCount: comments.filter((comment) => !comment.resolved).length,
    comments,
  };
}

export async function manageReviewComments(
  projectId: string,
  args: Record<string, unknown>,
  runLocked: RunLocked = withSerializedProjectStore,
): Promise<unknown> {
  const action = typeof args.action === 'string' && args.action ? args.action : 'list';
  if (!isAction(action)) {
    throw new ExternalEditorCallError('rejected', `action must be ${ACTIONS.slice(0, -1).join(', ')} or ${ACTIONS.at(-1)}`);
  }
  return runLocked(async (store) => {
    const key = reviewKey(projectId);
    const stored = await store.readEntry(key);
    const comments = normalizeReviewComments(stored.found ? stored.value : []);
    const statusEntry = await store.readEntry(reviewStatusKey(projectId));
    const reviewStatus = normalizeReviewStatus(statusEntry.found ? statusEntry.value : null);
    if (action === 'list') return listing(projectId, comments, reviewStatus);
    if (action === 'set_status') {
      if (args.status === 'none') {
        if (statusEntry.found) await store.removeEntry(reviewStatusKey(projectId));
        return listing(projectId, comments, null);
      }
      if (!isReviewStatus(args.status)) {
        throw new ExternalEditorCallError('rejected', 'status must be approved, needs-changes or none');
      }
      const next: ReviewStatusRecord = { status: args.status, updatedAt: Date.now() };
      await store.writeEntry(reviewStatusKey(projectId), next);
      return listing(projectId, comments, next);
    }
    if (action === 'add') {
      // A new comment at a frame of a sequence: the anchor the desktop's Comments panel gives one made with no clip selected.
      const timelineId = typeof args.timelineId === 'string' ? args.timelineId.trim() : '';
      if (!timelineId) throw new ExternalEditorCallError('rejected', 'timelineId is required');
      if (!Number.isInteger(args.frame) || (args.frame as number) < 0) {
        throw new ExternalEditorCallError('rejected', 'frame must be a whole number of frames, 0 or more');
      }
      let added: ReviewComment;
      try {
        added = createReviewComment({ timelineId, frame: args.frame as number }, typeof args.text === 'string' ? args.text : '');
      } catch (error) {
        throw new ExternalEditorCallError('rejected', `comment text: ${error instanceof Error ? error.message : String(error)}`);
      }
      const next = [...comments, added];
      await store.writeEntry(key, next);
      return { ...listing(projectId, next, reviewStatus), comment: added };
    }
    const target = findComment(comments, args.commentId);
    let next: ReviewComment[];
    if (action === 'reply') {
      try {
        next = appendReviewReply(comments, target.id, typeof args.text === 'string' ? args.text : '');
      } catch (error) {
        throw new ExternalEditorCallError('rejected', `reply text: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      next = setReviewResolved(comments, target.id, args.resolved !== false);
    }
    await store.writeEntry(key, next);
    return { ...listing(projectId, next, reviewStatus), comment: next.find((comment) => comment.id === target.id) };
  });
}
