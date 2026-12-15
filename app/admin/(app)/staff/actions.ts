'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getAdminSession } from '../../../../lib/admin/session';
import {
  parseStaffInput, parseTimeOffInput, timeOffErrorMessage, type StaffErrors, type TimeOffErrors,
} from '../../../../lib/admin/staff-input';
import { isUuid } from '../../../../lib/admin/task-input';
import { createClient } from '../../../../lib/supabase/server';

export type StaffFormState = { errors?: StaffErrors; message?: string; values?: Record<string, string>; saved?: boolean };
export type TimeOffFormState = { errors?: TimeOffErrors; message?: string; values?: Record<string, string>; success?: string };
export type TimeOffActionState = { message?: string };

const STAFF_FIELDS = ['name', 'email', 'job_title', 'area', 'employment_type', 'start_date', 'end_date', 'active', 'phone', 'emergency_contact', 'notes'] as const;
const TIME_OFF_FIELDS = ['staffId', 'kind', 'start_date', 'end_date', 'note'] as const;
const valuesFrom = (formData: FormData, fields: readonly string[]) => Object.fromEntries(fields.map(field => [field, String(formData.get(field) ?? '')]));

const NOT_ADMIN = 'Solo un administrador puede editar el personal.';

/** Creates or updates a person. Row level security also restricts these writes to admins. */
export async function saveStaff(_previous: StaffFormState, formData: FormData): Promise<StaffFormState> {
  const raw = valuesFrom(formData, STAFF_FIELDS);
  const id = formData.get('id');
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');
  if (session.profile.role !== 'admin') return { message: NOT_ADMIN, values: raw };
  if (id !== null && !isUuid(id)) return { message: 'No encontramos a esta persona.', values: raw };

  const parsed = parseStaffInput(raw);
  if (!parsed.ok) return { errors: parsed.errors, message: 'Revisa los campos indicados.', values: raw };

  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from('staff').update(parsed.value).eq('id', id).select('id').maybeSingle<{ id: string }>()
    : await supabase.from('staff').insert(parsed.value).select('id').single<{ id: string }>();
  if (error || !data) return { message: 'No pudimos guardar los datos. Intenta de nuevo.', values: raw };

  const hasPrivate = Object.values(parsed.privateValue).some(Boolean);
  if (id || hasPrivate) {
    const { error: privateError } = await supabase.from('staff_private')
      .upsert({ staff_id: data.id, ...parsed.privateValue }, { onConflict: 'staff_id' });
    if (privateError) {
      revalidatePath('/admin/staff');
      if (!id) redirect(`/admin/staff/${data.id}?aviso=contacto`);
      return { message: 'Guardamos los datos generales, pero no los de contacto. Intenta de nuevo.', values: raw };
    }
  }

  revalidatePath('/admin/staff');
  if (!id) redirect(`/admin/staff/${data.id}`);
  revalidatePath(`/admin/staff/${data.id}`);
  return { saved: true };
}

export async function requestTimeOff(_previous: TimeOffFormState, formData: FormData): Promise<TimeOffFormState> {
  const raw = valuesFrom(formData, TIME_OFF_FIELDS);
  const parsed = parseTimeOffInput(raw);
  if (!parsed.ok) return { errors: parsed.errors, message: 'Revisa los campos indicados.', values: raw };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('request_time_off', {
    p_staff_id: parsed.value.staffId,
    p_kind: parsed.value.kind,
    p_start_date: parsed.value.start_date,
    p_end_date: parsed.value.end_date,
    p_note: parsed.value.note,
  });
  if (error) return { message: timeOffErrorMessage(error.code), values: raw };

  revalidatePath('/admin/staff', 'layout');
  return { success: 'Solicitud registrada. Queda pendiente de aprobación.' };
}

const DECISIONS = new Set(['approved', 'rejected', 'cancelled']);

/** Approves, rejects or cancels a request. The SQL functions enforce who may do each one. */
export async function resolveTimeOff(_previous: TimeOffActionState, formData: FormData): Promise<TimeOffActionState> {
  const id = formData.get('id');
  const decision = formData.get('decision');
  if (!isUuid(id) || typeof decision !== 'string' || !DECISIONS.has(decision)) return { message: 'No pudimos identificar la solicitud. Actualiza la página.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = decision === 'cancelled'
    ? await supabase.rpc('cancel_time_off', { p_id: id })
    : await supabase.rpc('decide_time_off', { p_id: id, p_status: decision });
  if (error) return { message: timeOffErrorMessage(error.code) };

  revalidatePath('/admin/staff', 'layout');
  return {};
}
