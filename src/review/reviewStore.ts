import { kvGet, kvGetFresh, kvSet } from '../persist/sharedKv';
import { normalizeReviewComments, type ReviewComment } from './reviewModel';

const reviewKey = (projectId: string): string => `review:${projectId}`;

export async function loadReviewComments(projectId: string): Promise<ReviewComment[]> {
  return normalizeReviewComments(await kvGet<unknown>(reviewKey(projectId)));
}

export async function saveReviewComments(projectId: string, comments: ReviewComment[]): Promise<void> {
  await kvSet(reviewKey(projectId), normalizeReviewComments(comments));
}

/** Read-modify-write against the stored list, not the panel's copy, so a reply or
 * resolve made meanwhile over MCP (manage_review_comments) is not overwritten. */
export async function updateReviewComments(
  projectId: string,
  update: (current: ReviewComment[]) => ReviewComment[],
): Promise<ReviewComment[]> {
  const next = normalizeReviewComments(update(normalizeReviewComments(await kvGetFresh<unknown>(reviewKey(projectId)))));
  await kvSet(reviewKey(projectId), next);
  return next;
}
