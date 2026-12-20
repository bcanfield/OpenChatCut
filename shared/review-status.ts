// A project's review verdict: the owner's approved / needs-changes flag, kept
// beside its review comments (`review:<projectId>`) under
// `review-status:<projectId>`. Absent means no verdict yet (a draft). Set and
// read over MCP (manage_review_comments); the phone UI reads it too.

export const REVIEW_STATUSES = ['approved', 'needs-changes'] as const;
export type ReviewStatus = typeof REVIEW_STATUSES[number];

export interface ReviewStatusRecord {
  status: ReviewStatus;
  /** Epoch ms of the last change. */
  updatedAt: number;
}

export const reviewStatusKey = (projectId: string): string => `review-status:${projectId}`;

export const isReviewStatus = (value: unknown): value is ReviewStatus =>
  typeof value === 'string' && (REVIEW_STATUSES as readonly string[]).includes(value);

export function normalizeReviewStatus(value: unknown): ReviewStatusRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return isReviewStatus(record.status) && typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
    ? { status: record.status, updatedAt: record.updatedAt }
    : null;
}
