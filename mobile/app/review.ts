// Screen 7's review as data: the comments on the played sequence in time
// order, their counts, and the manage_review_comments call each action sends
// (add at the playhead, reply, resolve or reopen, the verdict). The comments
// are the desktop Comments panel's own (MobileProjectDetail.comments), and a
// new one gets the anchor that panel gives a comment made with no clip
// selected, so `occ_sync.py pull` reads both alike.
import type { MobileToolCall, ReviewComment, ReviewStatus } from './api.ts';

export interface ReviewSend {
  call: MobileToolCall;
  /** useEdit's label; unused by the server here, since review writes aren't history steps. */
  label: string;
}

/** The longest comment or reply the desktop's model keeps (src/review/reviewModel.ts MAX_TEXT_LENGTH). */
export const MAX_COMMENT = 4000;

/** The comments on this sequence, by frame, then oldest first. Another sequence's
 *  aren't listed (the agent's pull skips them too); there's no way to play them here. */
export function reviewRows(comments: readonly ReviewComment[], timelineId: string): ReviewComment[] {
  return comments
    .filter((comment) => comment.anchor.timelineId === timelineId)
    .sort((a, b) => a.anchor.frame - b.anchor.frame || a.createdAt - b.createdAt);
}

export function reviewCounts(rows: readonly ReviewComment[]): { total: number; open: number } {
  return { total: rows.length, open: rows.filter((comment) => !comment.resolved).length };
}

/** "3 comments · 2 open", "1 comment", "No comments yet". */
export function countLabel(rows: readonly ReviewComment[]): string {
  const { total, open } = reviewCounts(rows);
  if (total === 0) return 'No comments yet';
  return `${total} comment${total === 1 ? '' : 's'}${open < total ? ` · ${open} open` : ''}`;
}

const clean = (text: string): string | null => {
  const trimmed = text.trim();
  return trimmed ? trimmed.slice(0, MAX_COMMENT) : null;
};

/** What the composer sends: a reply to `replyTo`, else a new comment at `frame`; null when there are no words. */
export function composerSend(replyTo: ReviewComment | null, timelineId: string, frame: number, text: string): ReviewSend | null {
  const words = clean(text);
  if (!words) return null;
  return replyTo
    ? { call: { tool: 'manage_review_comments', args: { action: 'reply', commentId: replyTo.id, text: words } }, label: 'Reply' }
    : {
      call: { tool: 'manage_review_comments', args: { action: 'add', timelineId, frame: Math.max(0, Math.round(frame)), text: words } },
      label: 'Comment',
    };
}

/** The comment the composer replies to: the picked one, or none once it's gone (an agent's edit removed it). */
export function replyTarget(rows: readonly ReviewComment[], replyId: string | null): ReviewComment | null {
  return rows.find((comment) => comment.id === replyId) ?? null;
}

/** Resolves an open comment, or reopens a resolved one. */
export function resolveSend(comment: ReviewComment): ReviewSend {
  return {
    call: { tool: 'manage_review_comments', args: { action: 'resolve', commentId: comment.id, resolved: !comment.resolved } },
    label: comment.resolved ? 'Reopen' : 'Resolve',
  };
}

/** Sets the verdict; tapping the one already set clears it (back to a draft, as Home shows it). */
export function verdictSend(current: ReviewStatus | null, next: ReviewStatus): ReviewSend {
  const status = current === next ? 'none' : next;
  return {
    call: { tool: 'manage_review_comments', args: { action: 'set_status', status } },
    label: status === 'none' ? 'Clear verdict' : status === 'approved' ? 'Approve' : 'Needs changes',
  };
}
