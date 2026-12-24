import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getLead } from '../../../../../lib/admin/leads';
import { getAdminSession } from '../../../../../lib/admin/session';
import { isUuid } from '../../../../../lib/admin/task-input';
import Topbar from '../../topbar';
import { deleteLead, updateLead } from '../actions';
import LeadDelete from '../lead-delete';
import { LeadMessage, LeadOrigin } from '../lead-detail';
import LeadForm from '../lead-form';
import { LeadStatusBadge } from '../lead-list';

type Params = Promise<{ id: string }>;

export const metadata: Metadata = { title: 'Contacto' };

export default async function LeadPage({ params }: { params: Params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const lead = await getLead(id);
  if (!lead) notFound();

  return (
    <>
      <Topbar crumbs={[{ label: 'Contactos', href: '/admin/leads' }, { label: lead.name }]} />
      <main className="page staff-page leads-page">
        <header className="page-head">
          <p className="micro-label">{lead.company || 'Contacto'}</p>
          <h1>{lead.name}</h1>
          <p className="staff-head-status"><LeadStatusBadge status={lead.status} /></p>
        </header>
        <div className="users-layout">
          <div className="staff-column">
            <LeadForm action={updateLead} lead={lead} />
            <LeadOrigin lead={lead} />
          </div>
          <div className="staff-column">
            <LeadMessage lead={lead} />
            <LeadDelete action={deleteLead} leadId={lead.id} canDelete={session.profile.role === 'admin'} />
          </div>
        </div>
      </main>
    </>
  );
}
