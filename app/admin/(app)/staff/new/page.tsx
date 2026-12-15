import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getAdminSession } from '../../../../../lib/admin/session';
import Topbar from '../../topbar';
import { saveStaff } from '../actions';
import StaffForm from '../staff-form';

export const metadata: Metadata = { title: 'Agregar persona' };

export default async function NewStaffPage() {
  const session = await getAdminSession();
  if (session.status !== 'active' || session.profile.role !== 'admin') notFound();

  return (
    <>
      <Topbar crumbs={[{ label: 'Personal', href: '/admin/staff' }, { label: 'Agregar persona' }]} />
      <main className="page page--narrow">
        <header className="page-head">
          <p className="micro-label">Personal</p>
          <h1>Agregar persona</h1>
          <p>Registra a alguien del equipo aunque todavía no tenga acceso al panel.</p>
        </header>
        <StaffForm action={saveStaff} />
      </main>
    </>
  );
}
