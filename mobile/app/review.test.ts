import assert from 'node:assert/strict';
import type { ReviewComment } from './api.ts';
import { composerSend, countLabel, MAX_COMMENT, replyTarget, resolveSend, reviewCounts, reviewRows, verdictSend } from './review.ts';

// Comments as the desktop panel stores them (src/review/reviewModel.ts createReviewComment).
const at = (id: string, frame: number, createdAt: number, timelineId = 'tl'): ReviewComment =>
  ({ id, text: `note ${id}`, createdAt, resolved: false, anchor: { timelineId, frame }, replies: [] });
const late = at('late', 90, 1);
const early = at('early', 12, 5);
const sameFrameOlder = at('older', 90, 0);
const elsewhere = at('other', 3, 2, 'tl_other');
const done = { ...at('done', 40, 3), resolved: true };

// The list: this sequence's comments only, by frame, then oldest first.
const rows = reviewRows([late, elsewhere, early, done, sameFrameOlder], 'tl');
assert.deepEqual(rows.map((comment) => comment.id), ['early', 'done', 'older', 'late']);
assert.deepEqual(reviewCounts(rows), { total: 4, open: 3 });
assert.equal(countLabel(rows), '4 comments · 3 open');
assert.equal(countLabel([early]), '1 comment');
assert.equal(countLabel([done]), '1 comment · 0 open');
assert.equal(countLabel([]), 'No comments yet');

// The composer: a comment at the playhead (a whole frame, never negative), or a reply; trimmed; nothing when blank.
assert.deepEqual(composerSend(null, 'tl', 47.6, '  Hold this longer  '), {
  call: { tool: 'manage_review_comments', args: { action: 'add', timelineId: 'tl', frame: 48, text: 'Hold this longer' } },
  label: 'Comment',
});
assert.equal((composerSend(null, 'tl', -3, 'x')!.call.args as { frame: number }).frame, 0);
assert.deepEqual(composerSend(early, 'tl', 300, 'Done: 4 frames earlier'), {
  call: { tool: 'manage_review_comments', args: { action: 'reply', commentId: 'early', text: 'Done: 4 frames earlier' } },
  label: 'Reply',
});
assert.equal(composerSend(null, 'tl', 0, '   '), null);
assert.equal(composerSend(early, 'tl', 0, ''), null);
assert.equal((composerSend(null, 'tl', 0, 'x'.repeat(MAX_COMMENT + 9))!.call.args as { text: string }).text.length, MAX_COMMENT);

// The reply target: the picked comment while it's there; a new comment once it's gone or none is picked.
assert.equal(replyTarget(rows, 'late'), late);
assert.equal(replyTarget(rows, 'deleted-meanwhile'), null);
assert.equal(replyTarget(rows, null), null);

// Resolve toggles.
assert.deepEqual(resolveSend(early).call.args, { action: 'resolve', commentId: 'early', resolved: true });
assert.deepEqual(resolveSend(done).call.args, { action: 'resolve', commentId: 'done', resolved: false });
assert.equal(resolveSend(done).label, 'Reopen');

// The verdict: set either; tapping the one already set clears it back to a draft.
assert.deepEqual(verdictSend(null, 'approved').call.args, { action: 'set_status', status: 'approved' });
assert.deepEqual(verdictSend('approved', 'needs-changes').call.args, { action: 'set_status', status: 'needs-changes' });
assert.deepEqual(verdictSend('approved', 'approved').call.args, { action: 'set_status', status: 'none' });
assert.equal(verdictSend('needs-changes', 'needs-changes').label, 'Clear verdict');

console.log('review.test: rows, counts, composer, resolve and verdict calls passed');
