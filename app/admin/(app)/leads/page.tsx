import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LEADS_LIMIT, listLeads } from '../../../../lib/admin/leads';
import { parseLeadFilter } from '../../../../lib/admin/leads-input';
import { getAdminSession } from '../../../../lib/admin/session';
import Topbar from '../topbar';
import LeadList from './lead-list';

export const metadata: Metadata = { title: 'Contactos' };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const filter = parseLeadFilter(query);
  const deleted = query.aviso === 'eliminado';
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  let leads;
  try {
    leads = await listLeads(filter);
  } catch { /* Show an actionable error below without breaking navigation. */ }

  return (
    <>
      <Topbar crumbs={[{ label: 'Contactos' }]} />
      <main className="page staff-page leads-page">
        <header className="directory-head">
          <div>
            <p className="micro-label">Sitio web</p>
            <h1>Contactos</h1>
            <p>Las consultas que llegan por el formulario del sitio, con su origen y su seguimiento.</p>
          </div>
        </header>
        {deleted ? <p role="status" className="form-message lead-deleted">Contacto eliminado de forma definitiva.</p> : null}
        {leads
          ? <LeadList leads={leads} filter={filter} limit={LEADS_LIMIT} />
          : <div className="form-message form-message--error" role="alert">No pudimos cargar los contactos. Los que ya llegaron siguen guardados. <a href="/admin/leads">Volver a intentar</a></div>}
      </main>
    </>
  );
}
