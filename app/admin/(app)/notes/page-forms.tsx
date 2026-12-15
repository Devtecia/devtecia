'use client';

import { useActionState } from 'react';
import { MAX_TITLE, PAGE_SCOPES, type PageScope } from '../../../../lib/admin/pages-input';
import type { NewPageState, PageActionState } from './actions';

type NewPageProps = {
  action: (state: NewPageState, formData: FormData) => Promise<NewPageState>;
  /** Set when creating a subpage: the scope is inherited and cannot be changed. */
  parent?: { id: string; title: string; scope: PageScope };
  defaultScope?: PageScope;
};

export function NewPageForm({ action, parent, defaultScope = 'shared' }: NewPageProps) {
  const [state, formAction, pending] = useActionState(action, {});
  const scope = state.values?.scope || parent?.scope || defaultScope;
  return (
    <form className="panel form-grid" action={formAction} noValidate>
      {parent ? <input type="hidden" name="parentId" value={parent.id} /> : null}
      <div className="field">
        <label htmlFor="page-title">Título</label>
        <input id="page-title" name="title" required maxLength={MAX_TITLE} defaultValue={state.values?.title} autoComplete="off" autoFocus />
      </div>
      {parent ? (
        <>
          <input type="hidden" name="scope" value={parent.scope} />
          <p className="field-hint">Queda dentro de “{parent.title}” y es {PAGE_SCOPES[parent.scope].toLocaleLowerCase('es')} como ella.</p>
        </>
      ) : (
        <fieldset className="page-scope">
          <legend>Quién la ve</legend>
          <label><input type="radio" name="scope" value="shared" defaultChecked={scope === 'shared'} /><span><strong>Compartida</strong> Todo el equipo la ve y la edita.</span></label>
          <label><input type="radio" name="scope" value="personal" defaultChecked={scope === 'personal'} /><span><strong>Personal</strong> Solo tú la ves.</span></label>
        </fieldset>
      )}
      {state.message ? <p role="alert" className="form-message form-message--error">{state.message}</p> : null}
      <div className="form-actions">
        <a className="button" href={parent ? `/admin/notes/${parent.id}` : '/admin/notes'}>Cancelar</a>
        <button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>{pending ? 'Creando…' : 'Crear nota'}</button>
      </div>
    </form>
  );
}

type ArchiveProps = {
  action: (state: PageActionState, formData: FormData) => Promise<PageActionState>;
  id: string;
  version: number;
  kind: 'archive' | 'restore';
  title: string;
};

export function PageArchiveButton({ action, id, version, kind, title }: ArchiveProps) {
  const [state, formAction, pending] = useActionState(action, {});
  const label = kind === 'archive' ? 'Archivar' : 'Restaurar';
  return (
    <form className="page-archive" action={formAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="kind" value={kind} />
      <button className={`button button--small${kind === 'archive' ? ' button--danger' : ''}`} type="submit" disabled={pending} aria-label={`${label} ${title}`}>
        {pending ? `${label.slice(0, -1)}ndo…` : label}
      </button>
      {state.message ? <p role="alert" className="field-error">{state.message}</p> : null}
    </form>
  );
}

export function PageDuplicateButton({ action, id, title }: { action: ArchiveProps['action']; id: string; title: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form className="page-archive" action={formAction}>
      <input type="hidden" name="id" value={id} />
      <button className="button button--small" type="submit" disabled={pending} aria-label={`Duplicar ${title}`}>{pending ? 'Duplicando…' : 'Duplicar'}</button>
      {state.message ? <p role="alert" className="field-error">{state.message}</p> : null}
    </form>
  );
}
