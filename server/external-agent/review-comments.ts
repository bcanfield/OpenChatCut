// manage_review_comments: the editor's review comments (kv `review:<projectId>`, the
// Comments panel in src/review/) over MCP. Comments live outside the project document,
// so this is a control tool: it needs a bound project but no edit session, and it works
// whether or not an editor tab has the project open.
import { withSerializedProjectStore, type LockedProjectStore } from '../plugins/project-store.ts';
import {
  appendReviewReply,
  normalizeReviewComments,
  setReviewResolved,
  type ReviewComment,
} from '../../src/review/reviewModel.ts';
import { ExternalEditorCallError } from './broker.ts';

type RunLocked = <T>(work: (store: LockedProjectStore) => Promise<T>) => Promise<T>;

const reviewKey = (projectId: string): string => `review:${projectId}`;

function findComment(comments: readonly ReviewComment[], ref: unknown): ReviewComment {
  const id = typeof ref === 'string' ? ref.trim() : '';
  if (!id) throw new ExternalEditorCallError('rejected', 'commentId is required');
  const hits = comments.filter((comment) => comment.id === id || comment.id.startsWith(id));
  const exact = hits.find((comment) => comment.id === id);
  if (exact || hits.length === 1) return exact ?? hits[0]!;
  throw new ExternalEditorCallError('rejected', hits.length ? `ambiguous commentId ${id}` : `comment not found: ${id}`);
}

function listing(projectId: string, comments: readonly ReviewComment[]) {
  return {
    ok: true,
    projectId,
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
  if (action !== 'list' && action !== 'reply' && action !== 'resolve') {
    throw new ExternalEditorCallError('rejected', 'action must be list, reply or resolve');
  }
  return runLocked(async (store) => {
    const key = reviewKey(projectId);
    const stored = await store.readEntry(key);
    const comments = normalizeReviewComments(stored.found ? stored.value : []);
    if (action === 'list') return listing(projectId, comments);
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
    return { ...listing(projectId, next), comment: next.find((comment) => comment.id === target.id) };
  });
}
