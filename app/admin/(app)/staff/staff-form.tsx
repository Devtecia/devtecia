'use client';

import { useActionState } from 'react';
import { EMPLOYMENT_TYPES, type StaffErrors } from '../../../../lib/admin/staff-input';
import type { StaffMember, StaffPrivate } from '../../../../lib/admin/staff-workload';
import type { StaffFormState } from './actions';

type Props = {
  action: (state: StaffFormState, formData: FormData) => Promise<StaffFormState>;
  staff?: StaffMember;
  privateData?: StaffPrivate | null;
};

export default function StaffForm({ action, staff, privateData }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const errors: StaffErrors = state.errors ?? {};
  const values = state.values;
  const value = (field: keyof StaffErrors, fallback: string | null | undefined) => values?.[field] ?? fallback ?? '';
  const invalid = (field: keyof StaffErrors) => ({
    'aria-invalid': errors[field] ? true as const : undefined,
    'aria-describedby': errors[field] ? `staff-${field}-error` : undefined,
  });
  const hint = (field: keyof StaffErrors) => errors[field] ? <p className="field-error" id={`staff-${field}-error`}>{errors[field]}</p> : null;
  const active = values ? values.active === 'on' : staff?.active ?? true;

  return (
    <form className="panel form-grid staff-form" action={formAction} noValidate>
      {staff ? <input type="hidden" name="id" value={staff.id} /> : null}

      <fieldset className="staff-fieldset">
        <legend>Datos generales</legend>
        <div className="field">
          <label htmlFor="staff-name">Nombre completo</label>
          <input id="staff-name" name="name" required maxLength={120} defaultValue={value('name', staff?.name)} autoComplete="off" {...invalid('name')} />
          {hint('name')}
        </div>
        <div className="field">
          <label htmlFor="staff-email">Correo</label>
          <input id="staff-email" name="email" type="email" inputMode="email" maxLength={254} defaultValue={value('email', staff?.email)} autoComplete="off"
            aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? 'staff-email-error' : 'staff-email-hint'} />
          {errors.email ? hint('email') : <p className="field-hint" id="staff-email-hint">Si después la invitas al panel con este correo, su acceso queda enlazado a esta ficha.</p>}
        </div>
        <div className="task-field-pair">
          <div className="field">
            <label htmlFor="staff-job_title">Cargo</label>
            <input id="staff-job_title" name="job_title" maxLength={120} defaultValue={value('job_title', staff?.job_title)} placeholder="Desarrollador front end" {...invalid('job_title')} />
            {hint('job_title')}
          </div>
          <div className="field">
            <label htmlFor="staff-area">Área</label>
            <input id="staff-area" name="area" maxLength={80} defaultValue={value('area', staff?.area)} placeholder="Desarrollo" {...invalid('area')} />
            {hint('area')}
          </div>
        </div>
        <div className="field">
          <label htmlFor="staff-employment_type">Tipo de vinculación</label>
          <select id="staff-employment_type" name="employment_type" defaultValue={value('employment_type', staff?.employment_type) || 'employee'} {...invalid('employment_type')}>
            {Object.entries(EMPLOYMENT_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {hint('employment_type')}
        </div>
        <div className="task-field-pair">
          <div className="field">
            <label htmlFor="staff-start_date">Fecha de ingreso</label>
            <input id="staff-start_date" name="start_date" type="date" defaultValue={value('start_date', staff?.start_date)} {...invalid('start_date')} />
            {hint('start_date')}
          </div>
          <div className="field">
            <label htmlFor="staff-end_date">Fecha de retiro</label>
            <input id="staff-end_date" name="end_date" type="date" defaultValue={value('end_date', staff?.end_date)} {...invalid('end_date')} />
            {hint('end_date')}
          </div>
        </div>
        <label className="staff-check">
          <input type="checkbox" name="active" defaultChecked={active} />
          <span>Hace parte del equipo actualmente</span>
        </label>
      </fieldset>

      <fieldset className="staff-fieldset">
        <legend>Contacto <small>Solo lo ven los administradores</small></legend>
        <div className="task-field-pair">
          <div className="field">
            <label htmlFor="staff-phone">Teléfono</label>
            <input id="staff-phone" name="phone" type="tel" inputMode="tel" maxLength={40} defaultValue={value('phone', privateData?.phone)} autoComplete="off" {...invalid('phone')} />
            {hint('phone')}
          </div>
          <div className="field">
            <label htmlFor="staff-emergency_contact">Contacto de emergencia</label>
            <input id="staff-emergency_contact" name="emergency_contact" maxLength={200} defaultValue={value('emergency_contact', privateData?.emergency_contact)} placeholder="Nombre y teléfono" autoComplete="off" {...invalid('emergency_contact')} />
            {hint('emergency_contact')}
          </div>
        </div>
        <div className="field">
          <label htmlFor="staff-notes">Notas internas</label>
          <textarea id="staff-notes" name="notes" maxLength={4000} defaultValue={value('notes', privateData?.notes)} {...invalid('notes')} />
          {hint('notes')}
        </div>
      </fieldset>

      {state.message ? <p role="alert" className="form-message form-message--error">{state.message}</p> : null}
      {state.saved ? <p role="status" className="form-message">Cambios guardados.</p> : null}
      <div className="form-actions">
        {staff ? null : <a className="button" href="/admin/staff">Cancelar</a>}
        <button className="button button--primary" type="submit" disabled={pending} aria-busy={pending}>
          {pending ? 'Guardando…' : staff ? 'Guardar cambios' : 'Agregar persona'}
        </button>
      </div>
    </form>
  );
}
