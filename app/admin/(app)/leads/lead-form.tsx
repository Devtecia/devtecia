'use client';

import { useActionState } from 'react';
import { LEAD_STATUSES, NOTE_MAX, type Lead } from '../../../../lib/admin/leads-input';
import type { LeadFormState } from './actions';

type Props = {
  action: (state: LeadFormState, formData: FormData) => Promise<LeadFormState>;
  lead: Pick<Lead, 'id' | 'status' | 'note'>;
};

export default function LeadForm({ action, lead }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const errors = state.errors ?? {};
  return (
    <form className="panel form-grid lead-form" action={formAction} noValidate aria-labelledby="lead-follow-title">
      <h2 id="lead-follow-title">Seguimiento</h2>
      <input type="hidden" name="id" value={lead.id} />
      <div className="field">
        <label htmlFor="lead-status">Estado</label>
        <select id="lead-status" name="status" defaultValue={state.values?.status || lead.status}
          aria-invalid={errors.status ? true : undefined} aria-describedby={errors.status ? 'lead-status-error' : undefined}>
          {Object.entries(LEAD_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        {errors.status ? <p className="field-error" id="lead-status-error">{errors.status}</p> : null}
      </div>
      <div className="field">
        <label htmlFor="lead-note">Nota interna</label>
        <textarea id="lead-note" name="note" maxLength={NOTE_MAX} rows={6} defaultValue={state.values?.note ?? lead.note}
          aria-invalid={errors.note ? true : undefined} aria-describedby={errors.note ? 'lead-note-error' : 'lead-note-hint'} />
        {errors.note
          ? <p className="field-error" id="lead-note-error">{errors.note}</p>
          : <p className="field-hint" id="lead-note-hint">Solo la ve el equipo. Por ejemplo: cuándo se le escribió y qué se acordó.</p>}
      </div>
      {state.message ? <p role="alert" className="form-message form-message--error">{state.message}</p> : null}
      {state.saved ? <p role="status" className="form-message">Cambios guardados.</p> : null}
      <div className="form-actions">
        <button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>
          {pending ? 'Guardando…' : 'Guardar seguimiento'}
        </button>
      </div>
    </form>
  );
}
