import { formatLeadDate, LEAD_EMAIL_STATUSES, LEAD_INTERESTS, type Lead } from '../../../../lib/admin/leads-input';

const EMAIL_NOTICES: Partial<Record<Lead['email_status'], string>> = {
  failed: 'El correo de aviso a info@devtecia.com no salió (o no se confirmó a tiempo). Este contacto solo está aquí: respóndele directamente.',
  not_configured: 'El envío de correo no estaba configurado cuando llegó este contacto. Solo está aquí: respóndele directamente.',
  pending: 'No quedó registro de si el correo de aviso salió. Revisa la bandeja de info@devtecia.com o respóndele directamente.',
};

/** What the visitor sent. Read only: it is a record of the submission. */
export function LeadMessage({ lead }: { lead: Lead }) {
  const notice = EMAIL_NOTICES[lead.email_status];
  const rows: [string, React.ReactNode][] = [
    ['Email', <a key="email" href={`mailto:${lead.email}`}>{lead.email}</a>],
    ['WhatsApp o teléfono', lead.phone || 'No indicado'],
    ['Empresa', lead.company || 'No indicada'],
    ['Interés', lead.interest ? LEAD_INTERESTS[lead.interest] ?? lead.interest : 'No indicado'],
    ['Idioma', lead.locale === 'en' ? 'Inglés' : 'Español'],
    ['Recibido', formatLeadDate(lead.created_at)],
    ['Correo de aviso', LEAD_EMAIL_STATUSES[lead.email_status] ?? lead.email_status],
  ];
  return (
    <section className="panel users-team" aria-labelledby="lead-message-title">
      <h2 id="lead-message-title">Consulta</h2>
      {notice ? <p role="status" className="form-message form-message--error">{notice}</p> : null}
      <dl className="staff-facts">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div>
        <h3 className="micro-label">Mensaje</h3>
        {lead.message ? <p className="lead-message">{lead.message}</p> : <p className="users-empty">No escribió un mensaje.</p>}
      </div>
    </section>
  );
}

const SOURCE_ROWS: [keyof Lead, string][] = [
  ['utm_source', 'Fuente (utm_source)'], ['utm_medium', 'Medio (utm_medium)'], ['utm_campaign', 'Campaña (utm_campaign)'],
  ['utm_content', 'Anuncio (utm_content)'], ['utm_term', 'Término (utm_term)'], ['angle', 'Ángulo'],
  ['landing', 'Página de llegada'], ['referrer', 'Sitio de origen'], ['fbclid', 'Clic de Meta (fbclid)'], ['gclid', 'Clic de Google (gclid)'],
];

export function LeadOrigin({ lead }: { lead: Lead }) {
  const rows = SOURCE_ROWS.filter(([key]) => lead[key]);
  return (
    <section className="panel users-team" aria-labelledby="lead-origin-title">
      <h2 id="lead-origin-title">Origen</h2>
      {rows.length === 0 ? <p className="users-empty">Llegó sin datos de campaña (visita directa).</p> : (
        <dl className="staff-facts">
          {rows.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{lead[key]}</dd></div>)}
        </dl>
      )}
    </section>
  );
}
