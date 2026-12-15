'use client';

import { useActionState, useEffect, useRef } from 'react';
import { formatMoment, MAX_COMMENT } from '../../../../../lib/admin/pages-input';
import type { CommentState, PageActionState } from '../actions';

export type CommentView = { id: string; author: string; mine: boolean; body: string; resolved: boolean; created_at: string };
type Props = {
  pageId: string;
  comments: CommentView[];
  isAdmin: boolean;
  add: (state: CommentState, formData: FormData) => Promise<CommentState>;
  change: (state: PageActionState, formData: FormData) => Promise<PageActionState>;
};

function CommentActions({ comment, pageId, canDelete, change }: { comment: CommentView; pageId: string; canDelete: boolean; change: Props['change'] }) {
  const [state, formAction, pending] = useActionState(change, {});
  return (
    <form className="comment-actions" action={formAction}>
      <input type="hidden" name="id" value={comment.id} />
      <input type="hidden" name="pageId" value={pageId} />
      <button className="button button--small" type="submit" name="kind" value={comment.resolved ? 'reopen' : 'resolve'} disabled={pending}
        aria-label={`${comment.resolved ? 'Reabrir' : 'Resolver'} el comentario de ${comment.author}`}>{comment.resolved ? 'Reabrir' : 'Resolver'}</button>
      {canDelete ? (
        <button className="button button--small button--danger" type="submit" name="kind" value="delete" disabled={pending} aria-label={`Eliminar el comentario de ${comment.author}`}>Eliminar</button>
      ) : null}
      {state.message ? <p role="alert" className="field-error">{state.message}</p> : null}
    </form>
  );
}

export default function Comments({ pageId, comments, isAdmin, add, change }: Props) {
  const [state, formAction, pending] = useActionState(add, {});
  const form = useRef<HTMLFormElement>(null);
  // Clear the box once a comment is published.
  useEffect(() => { if (state.sent) form.current?.reset(); }, [state.sent]);
  const open = comments.filter(comment => !comment.resolved).length;

  return (
    <section className="panel comments" aria-labelledby="comments-title">
      <div className="page-section-head">
        <h2 id="comments-title">Comentarios</h2>
        {comments.length ? <p className="field-hint">{open === 0 ? 'Todos resueltos' : open === 1 ? '1 abierto' : `${open} abiertos`}</p> : null}
      </div>
      {comments.length === 0 ? <p className="users-empty">Nadie ha comentado esta nota.</p> : (
        <ul className="comment-list">
          {comments.map(comment => (
            <li key={comment.id} data-resolved={comment.resolved || undefined}>
              <p className="comment-meta"><strong>{comment.author}</strong> <span>{formatMoment(comment.created_at)}</span>{comment.resolved ? <span className="member-status">Resuelto</span> : null}</p>
              <p className="comment-body">{comment.body}</p>
              <CommentActions comment={comment} pageId={pageId} canDelete={comment.mine || isAdmin} change={change} />
            </li>
          ))}
        </ul>
      )}
      <form className="comment-form" ref={form} action={formAction}>
        <input type="hidden" name="pageId" value={pageId} />
        <label className="visually-hidden" htmlFor="comment-body">Escribe un comentario</label>
        <textarea id="comment-body" name="body" required maxLength={MAX_COMMENT} rows={2} placeholder="Escribe un comentario" />
        {state.message ? <p role="alert" className="form-message form-message--error">{state.message}</p> : null}
        <div className="form-actions"><button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>{pending ? 'Publicando…' : 'Comentar'}</button></div>
      </form>
    </section>
  );
}
