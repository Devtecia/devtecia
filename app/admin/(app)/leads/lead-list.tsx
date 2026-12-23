import {
  formatLeadDate, LEAD_EMAIL_STATUSES, LEAD_INTERESTS, LEAD_STATUSES, leadSource, needsAttention,
  type LeadEmailStatus, type LeadFilter, type LeadStatus, type LeadSummary,
} from '../../../../lib/admin/leads-input';

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <span className={`member-status lead-status--${status}`}>{LEAD_STATUSES[status] ?? status}</span>;
}

export function LeadEmailBadge({ status }: { status: LeadEmailStatus }) {
  return <span className={`member-status lead-email--${status}`}>{LEAD_EMAIL_STATUSES[status] ?? status}</span>;
}

type Props = { leads: LeadSummary[]; filter: LeadFilter; limit: number };

export default function LeadList({ leads, filter, limit }: Props) {
  const filtered = filter.status !== 'todos';
  const unsent = leads.filter(needsAttention).length;
  return (
    <>
      <form className="directory-filters lead-filters" action="/admin/leads" method="get">
        <div className="field">
          <label htmlFor="lead-status-filter">Estado</label>
          <select id="lead-status-filter" name="estado" defaultValue={filter.status}>
            <option value="todos">Todos</option>
            {Object.entries(LEAD_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <button className="button" type="submit">Filtrar</button>
        {filtered ? <a className="button" href="/admin/leads">Limpiar</a> : null}
      </form>

      {unsent ? (
        <p role="status" className="form-message form-message--error">
          {unsent === 1 ? '1 contacto no llegó por correo.' : `${unsent} contactos no llegaron por correo.`} Solo están aquí: revísalos y respóndeles directamente.
        </p>
      ) : null}

      <p className="project-meta">
        {leads.length === 1 ? '1 contacto' : `${leads.length} contactos`}
        {leads.length >= limit ? `. Se muestran los ${limit} más recientes; usa el filtro para ver los demás.` : ''}
      </p>

      {leads.length === 0 ? (
        <div className="board-start">
          <h2>{filtered ? `No hay contactos en estado “${LEAD_STATUSES[filter.status as LeadStatus]}”` : 'Todavía no hay contactos'}</h2>
          <p>{filtered ? 'Prueba con otro estado o quita el filtro.' : 'Cada consulta que llegue por el formulario del sitio aparecerá aquí, aunque falle el correo.'}</p>
        </div>
      ) : (
        <section className="panel staff-table-panel" aria-label="Contactos">
          <div className="users-table-wrap">
            <table className="users-table staff-table lead-table">
              <thead>
                <tr>
                  <th scope="col">Contacto</th>
                  <th scope="col">Empresa</th>
                  <th scope="col">Interés</th>
                  <th scope="col">Origen</th>
                  <th scope="col">Recibido</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Correo</th>
                </tr>
              </thead>
              <tbody>
                {leads.map(lead => (
                  <tr key={lead.id}>
                    <td>
                      <strong><a href={`/admin/leads/${lead.id}`}>{lead.name}</a></strong>
                      <span>{lead.email}</span>
                    </td>
                    <td>{lead.company || <span className="staff-muted">Sin empresa</span>}</td>
                    <td>{lead.interest ? LEAD_INTERESTS[lead.interest] ?? lead.interest : <span className="staff-muted">No indicado</span>}</td>
                    <td className="lead-source">{leadSource(lead)}</td>
                    <td className="lead-date">{formatLeadDate(lead.created_at)}</td>
                    <td><LeadStatusBadge status={lead.status} /></td>
                    <td><LeadEmailBadge status={lead.email_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
