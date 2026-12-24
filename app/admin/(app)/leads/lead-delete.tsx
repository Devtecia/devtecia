'use client';

import { unstable_rethrow } from 'next/navigation';
import { useActionState, useState } from 'react';
import type { LeadDeleteState } from './actions';

type Props = {
  action: (state: LeadDeleteState, formData: FormData) => Promise<LeadDeleteState>;
  leadId: string;
  /** Only hides the button. The server action and the database check the role again. */
  canDelete: boolean;
};

const NETWORK_ERROR = 'No pudimos eliminar el contacto. Revisa tu conexión e intenta de nuevo.';

/** Final removal of a contact, behind an explicit second step. */
export default function LeadDelete({ action, leadId, canDelete }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(async (previous: LeadDeleteState, formData: FormData): Promise<LeadDeleteState> => {
    try {
      return await action(previous, formData);
    } catch (error) {
      // A successful delete answers with a redirect to the list, which arrives here as an error.
      unstable_rethrow(error);
      return { message: NETWORK_ERROR };
    }
  }, {});

  return (
    <section className="panel lead-delete" aria-labelledby="lead-delete-title">
      <h2 id="lead-delete-title">Eliminar contacto</h2>
      <p>Se borra de forma definitiva. Úsalo cuando la persona pida eliminar sus datos o sea una prueba.</p>
      {state.message ? (
        <p role="alert" className="form-message form-message--error">
          {state.message}{state.gone ? <> <a href="/admin/leads">Volver a Contactos</a></> : null}
        </p>
      ) : null}
      {!canDelete ? <p className="field-hint">Solo un administrador puede eliminar contactos. Si llegó una solicitud de eliminación, avísale a uno.</p> : null}
      {canDelete && !state.gone ? (
        <form action={formAction}>
          <input type="hidden" name="id" value={leadId} />
          {confirming ? (
            <div className="lead-delete-confirm" role="group" aria-labelledby="lead-delete-question">
              <p id="lead-delete-question">¿Eliminar este contacto? No se puede deshacer.</p>
              <button className="button button--danger" type="submit" disabled={pending} aria-busy={pending} autoFocus>{pending ? 'Eliminando…' : 'Sí, eliminar'}</button>
              <button className="button" type="button" disabled={pending} onClick={() => setConfirming(false)}>Cancelar</button>
            </div>
          ) : (
            <button className="button button--danger" type="button" onClick={() => setConfirming(true)}>Eliminar contacto</button>
          )}
        </form>
      ) : null}
    </section>
  );
}
