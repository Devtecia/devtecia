'use client';

import { useActionState } from 'react';
import type { PageActionState } from '../../actions';

type Props = {
  action: (state: PageActionState, formData: FormData) => Promise<PageActionState>;
  pageId: string;
  versionId: string;
  /** The note's current stored version, so a restore cannot overwrite a newer edit unnoticed. */
  version: number;
};

export function RestoreVersionButton({ action, pageId, versionId, version }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form className="page-archive" action={formAction}>
      <input type="hidden" name="pageId" value={pageId} />
      <input type="hidden" name="versionId" value={versionId} />
      <input type="hidden" name="version" value={version} />
      <button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>{pending ? 'Restaurando…' : 'Restaurar esta versión'}</button>
      {state.message ? <p role="alert" className="field-error">{state.message}</p> : null}
    </form>
  );
}
