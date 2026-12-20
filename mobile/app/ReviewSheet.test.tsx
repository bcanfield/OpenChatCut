import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReviewComment } from './api.ts';
import { ReviewSheet, type ReviewSheetProps } from './ReviewSheet.tsx';

const noop = () => {};
const at = (id: string, frame: number, text: string): ReviewComment =>
  ({ id, text, createdAt: 1, resolved: false, anchor: { timelineId: 'tl', frame }, replies: [] });
const open: ReviewComment = {
  ...at('c1', 48, 'Hand-off lands late'),
  replies: [{ id: 'r1', text: 'Moved it 4 frames earlier', createdAt: 2 }],
};
const done: ReviewComment = { ...at('c2', 312, 'Whistle up 2 dB'), resolved: true };
const render = (props: Partial<ReviewSheetProps>) => renderToStaticMarkup(
  <ReviewSheet rows={[open, done]} fps={24} frame={192} status={null} busy={false}
    onSeek={noop} onSend={noop} onResolve={noop} onVerdict={noop} onCompose={noop} {...props} />,
);

// No verdict yet: neither pressed; the count; each comment with its timecode, replies, Reply and Resolve (Reopen once resolved).
const html = render({});
assert.match(html, /<section class="sheet" aria-label="Review" aria-busy="false">/);
assert.match(html, /class="rev-changes" aria-pressed="false">Needs changes<\/button><button type="button" class="rev-approve" aria-pressed="false">Approve<\/button>/);
assert.match(html, /<p class="rev-count">2 comments · 1 open<\/p>/);
assert.match(html, /aria-label="Go to 0:02.00: Hand-off lands late"><span class="rev-time">0:02.00<\/span><span class="rev-text">Hand-off lands late<\/span>/);
assert.match(html, /<ul class="rev-replies"><li>Moved it 4 frames earlier<\/li><\/ul>/);
assert.match(html, /<li class="rev-item rev-done">.*<span class="rev-time">0:13.00<\/span><em class="rev-state">Resolved<\/em>.*>Reopen<\/button>/);
assert.equal([...html.matchAll(/>Resolve<\/button>/g)].length, 1);
// The composer comments at the playhead.
assert.match(html, /<span class="rev-chip">0:08.00<\/span><input aria-label="Comment at 0:08.00" placeholder="Add a comment…" maxLength="4000"/);

// A verdict is pressed; Approve reads Approved once set.
assert.match(render({ status: 'approved' }), /class="rev-approve" aria-pressed="true">Approved</);
assert.match(render({ status: 'needs-changes' }), /class="rev-changes" aria-pressed="true">Needs changes</);

// While an edit is in flight the controls are disabled.
const busy = render({ busy: true });
assert.match(busy, /aria-busy="true"/);
assert.match(busy, /class="rev-approve" aria-pressed="false" disabled="">/);
assert.match(busy, /<input [^>]*disabled=""/);
assert.match(busy, /class="rev-send" aria-label="Send" disabled=""/);

// No comments yet.
assert.match(render({ rows: [] }), /<p class="rev-count">No comments yet<\/p><ol class="rev-list"><\/ol>/);

console.log('ReviewSheet.test: verdict, count, comments, replies, resolved state and composer passed');
