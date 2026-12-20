// manage_review_comments reads, adds, replies to and resolves the editor's review comments
// (kv `review:<projectId>`) without an edit session. Runs against an in-memory locked store.
//   npx tsx server/external-agent/review-comments.verify.ts
import assert from 'node:assert/strict';
import type { LockedProjectStore } from '../plugins/project-store.ts';
import { createReviewComment, type ReviewComment } from '../../src/review/reviewModel.ts';
import { ExternalEditorCallError } from './broker.ts';
import { MCP_CONTROL_TOOLS } from './mcp-controls.ts';
import { manageReviewComments } from './review-comments.ts';

const entries = new Map<string, unknown>();
let writes = 0;
const store = {
  readEntry: async (key: string) => entries.has(key) ? { found: true, value: entries.get(key) } : { found: false },
  writeEntry: async (key: string, value: unknown) => { writes += 1; entries.set(key, structuredClone(value)); },
  removeEntry: async (key: string) => { writes += 1; entries.delete(key); },
} as unknown as LockedProjectStore;
const runLocked = <T>(work: (locked: LockedProjectStore) => Promise<T>) => work(store);
const call = (args: Record<string, unknown>) => manageReviewComments('proj', args, runLocked) as Promise<{
  ok: boolean; openCount: number; comments: ReviewComment[]; comment?: ReviewComment;
  reviewStatus: { status: string; updatedAt: number } | null;
}>;

assert.ok(MCP_CONTROL_TOOLS.some((tool) => tool.name === 'manage_review_comments'), 'exposed as a control tool');

// An empty project lists nothing and writes nothing.
assert.deepEqual(await call({}), { ok: true, projectId: 'proj', reviewStatus: null, openCount: 0, comments: [] });
assert.equal(writes, 0);

const first = createReviewComment({ timelineId: 'tl', frame: 48, itemId: 'shot3', sourceFrame: 60 }, 'Hold this a beat longer', 1, 'comment-one');
const second = createReviewComment({ timelineId: 'tl', frame: 90 }, 'Music too loud here', 2, 'comment-two');
entries.set('review:proj', [first, second, { id: 'junk' }]);

const listed = await call({ action: 'list' });
assert.equal(listed.comments.length, 2, 'malformed stored entries are dropped');
assert.equal(listed.openCount, 2);
assert.deepEqual(listed.comments[0]?.anchor, { timelineId: 'tl', frame: 48, itemId: 'shot3', sourceFrame: 60 }, 'anchors are returned as stored');

const replied = await call({ action: 'reply', commentId: 'comment-o', text: '  Held 12 more frames.  ' });
assert.deepEqual(replied.comment?.replies.map((reply) => reply.text), ['Held 12 more frames.'], 'reply by unique prefix, trimmed');
assert.equal((entries.get('review:proj') as ReviewComment[])[0]?.replies.length, 1, 'reply is persisted');

const resolved = await call({ action: 'resolve', commentId: 'comment-one' });
assert.equal(resolved.comment?.resolved, true);
assert.equal(resolved.openCount, 1);
const reopened = await call({ action: 'resolve', commentId: 'comment-one', resolved: false });
assert.equal(reopened.comment?.resolved, false, 'resolved:false reopens');

const rejected = async (args: Record<string, unknown>, pattern: RegExp) => {
  await assert.rejects(() => call(args), (error) => error instanceof ExternalEditorCallError
    && error.outcome === 'rejected' && pattern.test(error.message));
};
await rejected({ action: 'reply', commentId: 'comment-', text: 'x' }, /ambiguous/);
await rejected({ action: 'reply', commentId: 'nope', text: 'x' }, /not found/);
await rejected({ action: 'reply', commentId: 'comment-two', text: '   ' }, /reply text/);
await rejected({ action: 'resolve' }, /commentId is required/);
await rejected({ action: 'delete', commentId: 'comment-two' }, /action must be/);
await rejected({ action: 'set_status', status: 'lgtm' }, /status must be/);
await rejected({ action: 'set_status' }, /status must be/);
assert.equal((entries.get('review:proj') as ReviewComment[]).length, 2, 'failed calls change nothing');

// add: a comment at a frame of a sequence, shaped as the desktop panel makes one with no clip selected.
const before = (entries.get('review:proj') as ReviewComment[]).length;
const added = await call({ action: 'add', timelineId: 'tl', frame: 72, text: '  Cut the second beat.  ' });
const desktop = createReviewComment({ timelineId: 'tl', frame: 72 }, 'Cut the second beat.', added.comment!.createdAt, added.comment!.id);
assert.deepEqual(added.comment, desktop, 'same shape as a desktop comment');
assert.deepEqual((entries.get('review:proj') as ReviewComment[]).at(-1), desktop, 'appended and persisted');
assert.equal(added.openCount, 3, 'counted as open');
await rejected({ action: 'add', frame: 1, text: 'x' }, /timelineId is required/);
await rejected({ action: 'add', timelineId: 'tl', frame: -1, text: 'x' }, /frame must be/);
await rejected({ action: 'add', timelineId: 'tl', frame: 1.5, text: 'x' }, /frame must be/);
await rejected({ action: 'add', timelineId: 'tl', frame: 1, text: '  ' }, /comment text/);
assert.equal((entries.get('review:proj') as ReviewComment[]).length, before + 1, 'refused adds change nothing');

// The verdict: set, carried on every result (the pull's list included), cleared.
const approved = await call({ action: 'set_status', status: 'approved' });
assert.equal(approved.reviewStatus?.status, 'approved');
assert.deepEqual(entries.get('review-status:proj'), approved.reviewStatus, 'stored beside the comments');
assert.equal((await call({ action: 'list' })).reviewStatus?.status, 'approved');
assert.equal((await call({ action: 'resolve', commentId: 'comment-two' })).reviewStatus?.status, 'approved');
assert.equal((await call({ action: 'set_status', status: 'needs-changes' })).reviewStatus?.status, 'needs-changes');
assert.equal((await call({ action: 'set_status', status: 'none' })).reviewStatus, null);
assert.equal(entries.has('review-status:proj'), false, 'none clears the entry');

console.log('review-comments.verify: list, add, reply, resolve and review status over MCP ok');
