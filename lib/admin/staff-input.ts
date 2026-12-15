import { isUuid } from './task-input';

export const EMPLOYMENT_TYPES = { employee: 'Empleado', contractor: 'Contratista', freelance: 'Freelance', intern: 'Practicante' } as const;
export type EmploymentType = keyof typeof EMPLOYMENT_TYPES;

export const TIME_OFF_KINDS = { vacation: 'Vacaciones', leave: 'Permiso', other: 'Otro' } as const;
export type TimeOffKind = keyof typeof TIME_OFF_KINDS;

export const TIME_OFF_STATUSES = { pending: 'Pendiente', approved: 'Aprobada', rejected: 'Rechazada', cancelled: 'Cancelada' } as const;
export type TimeOffStatus = keyof typeof TIME_OFF_STATUSES;

export type StaffFields = {
  name: string; email: string; job_title: string; area: string; employment_type: EmploymentType;
  start_date: string | null; end_date: string | null; active: boolean;
};
export type StaffPrivateFields = { phone: string; emergency_contact: string; notes: string };
export type StaffErrors = Partial<Record<keyof StaffFields | keyof StaffPrivateFields, string>>;

export type TimeOffFields = { staffId: string; kind: TimeOffKind; start_date: string; end_date: string; note: string };
export type TimeOffErrors = Partial<Record<keyof TimeOffFields, string>>;

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** True for a real calendar day written as YYYY-MM-DD (rejects 2027-02-30). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function parseStaffInput(raw: unknown):
  | { ok: true; value: StaffFields; privateValue: StaffPrivateFields }
  | { ok: false; errors: StaffErrors } {
  const source = object(raw);
  const value: StaffFields = {
    name: text(source.name),
    email: text(source.email).toLowerCase(),
    job_title: text(source.job_title),
    area: text(source.area),
    employment_type: text(source.employment_type) as EmploymentType,
    start_date: text(source.start_date) || null,
    end_date: text(source.end_date) || null,
    // Checkbox semantics: present means active. Booleans are accepted for programmatic callers.
    active: source.active === true || source.active === 'on' || source.active === 'true',
  };
  const privateValue: StaffPrivateFields = {
    phone: text(source.phone),
    emergency_contact: text(source.emergency_contact),
    notes: text(source.notes),
  };
  const errors: StaffErrors = {};
  if (!value.name || value.name.length > 120) errors.name = 'Escribe el nombre, de máximo 120 caracteres.';
  if (value.email && (value.email.length > 254 || !EMAIL.test(value.email))) errors.email = 'Escribe un correo válido o deja el campo vacío.';
  if (value.job_title.length > 120) errors.job_title = 'Usa un cargo de máximo 120 caracteres.';
  if (value.area.length > 80) errors.area = 'Usa un área de máximo 80 caracteres.';
  if (!Object.hasOwn(EMPLOYMENT_TYPES, value.employment_type)) errors.employment_type = 'Elige un tipo de vinculación.';
  if (value.start_date && !isIsoDate(value.start_date)) errors.start_date = 'Elige una fecha válida.';
  if (value.end_date && !isIsoDate(value.end_date)) errors.end_date = 'Elige una fecha válida.';
  if (!errors.start_date && !errors.end_date && value.start_date && value.end_date && value.end_date < value.start_date) {
    errors.end_date = 'La fecha de retiro no puede ser anterior al ingreso.';
  }
  if (privateValue.phone.length > 40) errors.phone = 'Usa un teléfono de máximo 40 caracteres.';
  if (privateValue.emergency_contact.length > 200) errors.emergency_contact = 'Usa máximo 200 caracteres.';
  if (privateValue.notes.length > 4000) errors.notes = 'Las notas admiten hasta 4000 caracteres.';
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value, privateValue };
}

const DAY = 86_400_000;
/** Calendar days covered by a range, counting both ends. */
export function daysInclusive(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) + 1;
}

export function parseTimeOffInput(raw: unknown): { ok: true; value: TimeOffFields } | { ok: false; errors: TimeOffErrors } {
  const source = object(raw);
  const value: TimeOffFields = {
    staffId: text(source.staffId),
    kind: text(source.kind) as TimeOffKind,
    start_date: text(source.start_date),
    end_date: text(source.end_date),
    note: text(source.note),
  };
  const errors: TimeOffErrors = {};
  if (!isUuid(value.staffId)) errors.staffId = 'Elige a la persona.';
  if (!Object.hasOwn(TIME_OFF_KINDS, value.kind)) errors.kind = 'Elige el tipo de ausencia.';
  if (!isIsoDate(value.start_date)) errors.start_date = 'Elige la fecha de inicio.';
  if (!isIsoDate(value.end_date)) errors.end_date = 'Elige la fecha de regreso.';
  if (!errors.start_date && !errors.end_date) {
    if (value.end_date < value.start_date) errors.end_date = 'La fecha final no puede ser anterior al inicio.';
    else if (daysInclusive(value.start_date, value.end_date) > 366) errors.end_date = 'Una ausencia cubre máximo un año.';
  }
  if (value.note.length > 500) errors.note = 'La nota admite hasta 500 caracteres.';
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

/** Maps the SQL error codes raised by the time off functions to copy the person can act on. */
export function timeOffErrorMessage(code?: string): string {
  if (code === '23P01') return 'Esta persona ya tiene una ausencia pendiente o aprobada en esas fechas.';
  if (code === '42501') return 'No tienes permiso para esta acción.';
  if (code === 'P0002') return 'La solicitud ya no está disponible. Actualiza la página.';
  if (code === '22023' || code === '23514') return 'Revisa el tipo y las fechas de la ausencia.';
  return 'No pudimos guardar la ausencia. Intenta de nuevo.';
}
