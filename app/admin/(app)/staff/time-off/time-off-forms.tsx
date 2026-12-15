'use client';

import { useActionState } from 'react';
import { TIME_OFF_KINDS, type TimeOffErrors } from '../../../../../lib/admin/staff-input';
import type { TimeOffActionState, TimeOffFormState } from '../actions';

type RequestProps = {
  action: (state: TimeOffFormState, formData: FormData) => Promise<TimeOffFormState>;
  /** One entry renders a fixed person; several render a selector (admins). */
  people: { id: string; name: string }[];
  submitLabel?: string;
};

export function TimeOffRequestForm({ action, people, submitLabel = 'Solicitar ausencia' }: RequestProps) {
  const [state, formAction, pending] = useActionState(action, {});
  const errors: TimeOffErrors = state.errors ?? {};
  const values = state.values ?? {};
  const invalid = (field: keyof TimeOffErrors) => ({
    'aria-invalid': errors[field] ? true as const : undefined,
    'aria-describedby': errors[field] ? `time-off-${field}-error` : undefined,
  });
  const hint = (field: keyof TimeOffErrors) => errors[field] ? <p className="field-error" id={`time-off-${field}-error`}>{errors[field]}</p> : null;

  if (people.length === 0) {
    return <p className="users-empty">Tu acceso todavía no está enlazado a una ficha de personal. Pídele a un administrador que la cree.</p>;
  }

  return (
    <form className="form-grid" action={formAction} noValidate>
      {people.length === 1 ? (
        <input type="hidden" name="staffId" value={people[0].id} />
      ) : (
        <div className="field">
          <label htmlFor="time-off-staffId">Persona</label>
          <select id="time-off-staffId" name="staffId" defaultValue={values.staffId ?? ''} required {...invalid('staffId')}>
            <option value="" disabled>Elige a la persona</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
          {hint('staffId')}
        </div>
      )}
      <div className="field">
        <label htmlFor="time-off-kind">Tipo</label>
        <select id="time-off-kind" name="kind" defaultValue={values.kind || 'vacation'} {...invalid('kind')}>
          {Object.entries(TIME_OFF_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        {hint('kind')}
      </div>
      <div className="task-field-pair">
        <div className="field">
          <label htmlFor="time-off-start_date">Desde</label>
          <input id="time-off-start_date" name="start_date" type="date" required defaultValue={values.start_date} {...invalid('start_date')} />
          {hint('start_date')}
        </div>
        <div className="field">
          <label htmlFor="time-off-end_date">Hasta</label>
          <input id="time-off-end_date" name="end_date" type="date" required defaultValue={values.end_date} {...invalid('end_date')} />
          {hint('end_date')}
        </div>
      </div>
      <div className="field">
        <label htmlFor="time-off-note">Nota</label>
        <input id="time-off-note" name="note" maxLength={500} defaultValue={values.note} autoComplete="off"
          aria-invalid={errors.note ? true : undefined} aria-describedby={errors.note ? 'time-off-note-error' : 'time-off-note-hint'} />
        {errors.note ? hint('note') : <p className="field-hint" id="time-off-note-hint">Opcional. Solo la ven los administradores y la persona.</p>}
      </div>
      {state.message ? <p role="alert" className="form-message form-message--error">{state.message}</p> : null}
      {state.success ? <p role="status" className="form-message">{state.success}</p> : null}
      <div className="form-actions">
        <button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

export type TimeOffDecision = 'approved' | 'rejected' | 'cancelled';
const DECISION_LABELS: Record<TimeOffDecision, string> = { approved: 'Aprobar', rejected: 'Rechazar', cancelled: 'Cancelar' };

type RowProps = {
  action: (state: TimeOffActionState, formData: FormData) => Promise<TimeOffActionState>;
  id: string;
  decisions: TimeOffDecision[];
  /** Names the request for screen readers, e.g. "vacaciones de Ana Ruiz". */
  subject: string;
};

export function TimeOffRowActions({ action, id, decisions, subject }: RowProps) {
  const [state, formAction, pending] = useActionState(action, {});
  if (decisions.length === 0) return null;
  return (
    <form className="time-off-actions" action={formAction}>
      <input type="hidden" name="id" value={id} />
      {decisions.map(decision => (
        <button key={decision} className={`button button--small${decision === 'approved' ? '' : ' button--danger'}`} type="submit"
          name="decision" value={decision} disabled={pending} aria-label={`${DECISION_LABELS[decision]} ${subject}`}>
          {DECISION_LABELS[decision]}
        </button>
      ))}
      {state.message ? <p role="alert" className="field-error">{state.message}</p> : null}
    </form>
  );
}
