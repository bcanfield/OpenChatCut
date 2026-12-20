// The review sheet (screen 7). It takes the timeline zone, like the tool
// sheets, so the preview above keeps playing: the verdict (Needs changes ·
// Approve, which Home's chip shows), the sequence's comments in time order
// (a tap seeks to one; Reply and Resolve under each), and the composer at the
// bottom, which comments at the playhead or replies. Focusing it pauses on the
// frame. What each action sends is review.ts's; the screen runs it.
import { useState } from 'react';
import type { ReviewComment, ReviewStatus } from './api.ts';
import { countLabel, MAX_COMMENT } from './review.ts';
import { CloseIcon, SendIcon } from './icons.tsx';
import { formatTimecode } from './timeline.ts';

export interface ReviewSheetProps {
  /** The comments on the played sequence, in time order (review.ts reviewRows). */
  rows: ReviewComment[];
  fps: number;
  /** The playhead, where a new comment goes. */
  frame: number;
  status: ReviewStatus | null;
  busy: boolean;
  onSeek: (frame: number) => void;
  /** Sends the composer's words as a reply to `replyTo`, or a new comment; `done` clears it once saved. */
  onSend: (replyTo: ReviewComment | null, text: string, done: () => void) => void;
  onResolve: (comment: ReviewComment) => void;
  onVerdict: (status: ReviewStatus) => void;
  /** The composer took focus: pause on the frame. */
  onCompose: () => void;
}

export function ReviewSheet({ rows, fps, frame, status, busy, onSeek, onSend, onResolve, onVerdict, onCompose }: ReviewSheetProps) {
  const [replyId, setReplyId] = useState<string | null>(null);
  // A reply target that's gone (an agent's edit removed it) falls back to a new comment.
  const replyTo = rows.find((comment) => comment.id === replyId) ?? null;
  return (
    <section className="rev" aria-label="Review" aria-busy={busy}>
      <div className="rev-verdict" role="group" aria-label="Verdict">
        <button type="button" className="rev-changes" aria-pressed={status === 'needs-changes'} disabled={busy}
          onClick={() => onVerdict('needs-changes')}>Needs changes</button>
        <button type="button" className="rev-approve" aria-pressed={status === 'approved'} disabled={busy}
          onClick={() => onVerdict('approved')}>{status === 'approved' ? 'Approved' : 'Approve'}</button>
      </div>
      <p className="rev-count">{countLabel(rows)}</p>
      <ol className="rev-list">
        {rows.map((comment) => (
          <li key={comment.id} className={`rev-item${comment.resolved ? ' rev-done' : ''}${comment.id === replyTo?.id ? ' rev-replying' : ''}`}>
            <button type="button" className="rev-seek" onClick={() => onSeek(comment.anchor.frame)}
              aria-label={`Go to ${formatTimecode(comment.anchor.frame, fps)}: ${comment.text}`}>
              <span className="rev-time">{formatTimecode(comment.anchor.frame, fps)}</span>
              {comment.resolved && <em className="rev-state">Resolved</em>}
              <span className="rev-text">{comment.text}</span>
            </button>
            {comment.replies.length > 0 && (
              <ul className="rev-replies">
                {comment.replies.map((reply) => <li key={reply.id}>{reply.text}</li>)}
              </ul>
            )}
            <span className="rev-actions">
              <button type="button" disabled={busy} aria-pressed={comment.id === replyTo?.id}
                onClick={() => setReplyId(comment.id === replyTo?.id ? null : comment.id)}>Reply</button>
              <button type="button" disabled={busy} onClick={() => onResolve(comment)}>{comment.resolved ? 'Reopen' : 'Resolve'}</button>
            </span>
          </li>
        ))}
      </ol>
      <form className="rev-comp" onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        onSend(replyTo, String(new FormData(form).get('text') ?? ''), () => {
          form.reset();
          setReplyId(null);
        });
      }}>
        {replyTo ? (
          <button type="button" className="rev-chip" aria-label="Cancel reply" onClick={() => setReplyId(null)}>
            Reply {formatTimecode(replyTo.anchor.frame, fps)} <CloseIcon />
          </button>
        ) : (
          <span className="rev-chip">{formatTimecode(frame, fps)}</span>
        )}
        <input name="text" aria-label={replyTo ? 'Reply' : `Comment at ${formatTimecode(frame, fps)}`}
          placeholder={replyTo ? 'Reply…' : 'Add a comment…'} maxLength={MAX_COMMENT} enterKeyHint="send" autoComplete="off"
          disabled={busy} onFocus={onCompose} />
        <button type="submit" className="rev-send" aria-label="Send" disabled={busy}><SendIcon /></button>
      </form>
    </section>
  );
}
