'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { removeLead } from '../../../../lib/admin/lead-removal';
import { parseLeadUpdate, type LeadErrors } from '../../../../lib/admin/leads-input';
import { getAdminSession } from '../../../../lib/admin/session';
import { createClient } from '../../../../lib/supabase/server';

export type LeadDeleteState = { message?: string; gone?: boolean };
export type LeadFormState = { errors?: LeadErrors; message?: string; values?: { status: string; note: string }; saved?: boolean };

/** Changes the follow up status and the internal note. Row level security and column grants allow nothing else. */
export async function updateLead(_previous: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const raw = { id: formData.get('id'), status: String(formData.get('status') ?? ''), note: String(formData.get('note') ?? '') };
  const values = { status: raw.status, note: raw.note };
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const parsed = parseLeadUpdate(raw);
  if (!parsed.ok) {
    return parsed.missing
      ? { message: 'No pudimos identificar el contacto. Actualiza la página.', values }
      : { errors: parsed.errors, message: 'Revisa los campos indicados.', values };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.from('leads')
    .update({ status: parsed.value.status, note: parsed.value.note })
    .eq('id', parsed.value.id).select('id').maybeSingle<{ id: string }>();
  if (error) return { message: 'No pudimos guardar los cambios. Intenta de nuevo.', values };
  if (!data) return { message: 'Este contacto ya no está disponible. Actualiza la página.', values };

  revalidatePath('/admin/leads');
  revalidatePath(`/admin/leads/${data.id}`);
  return { saved: true };
}

/**
 * Deletes a contact for good (a data erasure request, or a test). Admins only: the role is
 * checked here and again by the delete policy of migration 0012, as the signed in user.
 * Nothing about the contact is logged or copied anywhere.
 */
export async function deleteLead(_previous: LeadDeleteState, formData: FormData): Promise<LeadDeleteState> {
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const result = await removeLead(session, formData.get('id'), async id => {
    const supabase = await createClient();
    return supabase.from('leads').delete().eq('id', id).select('id').maybeSingle<{ id: string }>();
  });
  if (!result.ok) {
    if (result.reason === 'missing') revalidatePath('/admin/leads');
    return { message: result.message, gone: result.reason === 'missing' };
  }

  revalidatePath('/admin/leads');
  redirect('/admin/leads?aviso=eliminado');
}
