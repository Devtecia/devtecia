// Who may delete a lead and what each outcome means. Pure: the caller passes the session and the delete itself.
import { isUuid } from './task-input';

type RemovalSession = { status: string; profile?: { role?: string } };
/** What the delete returned: the removed row (or none), or the database error. Never the lead's content. */
export type RemovalResult = { data: { id: string } | null; error: { code?: string } | null };
export type LeadRemoval =
  | { ok: true }
  | { ok: false; reason: 'signed-out' | 'forbidden' | 'invalid' | 'missing' | 'refused' | 'failed'; message: string };

export const LEAD_REMOVAL_MESSAGES = {
  'signed-out': 'Tu sesión terminó. Vuelve a entrar e intenta de nuevo.',
  forbidden: 'Solo un administrador puede eliminar contactos.',
  invalid: 'No pudimos identificar el contacto. Actualiza la página.',
  missing: 'Este contacto ya no existe. Puede que alguien ya lo haya eliminado.',
  refused: 'La base de datos no permitió eliminar el contacto. Sigue guardado: avisa a quien administra el panel.',
  failed: 'No pudimos eliminar el contacto. Sigue guardado: intenta de nuevo.',
} as const;

const refuse = (reason: keyof typeof LEAD_REMOVAL_MESSAGES): LeadRemoval => ({ ok: false, reason, message: LEAD_REMOVAL_MESSAGES[reason] });

/**
 * Deletes one lead for good. Only an active admin gets as far as the database, where the
 * row level security policy of migration 0012 checks the role again.
 */
export async function removeLead(session: RemovalSession, rawId: unknown, deleteRow: (id: string) => PromiseLike<RemovalResult>): Promise<LeadRemoval> {
  if (session.status !== 'active') return refuse('signed-out');
  if (session.profile?.role !== 'admin') return refuse('forbidden');
  if (!isUuid(rawId)) return refuse('invalid');
  try {
    const { data, error } = await deleteRow(rawId);
    // 42501: the database refused although the session says admin (migration 0012 is not applied yet).
    if (error) return refuse(error.code === '42501' ? 'refused' : 'failed');
    // No row came back: it was already gone, or row level security hid it from this user.
    return data ? { ok: true } : refuse('missing');
  } catch {
    return refuse('failed');
  }
}
