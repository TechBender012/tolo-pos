import { useState } from 'react';
import { api, R, time, todayISO } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction, Empty } from '../ui.jsx';
import { Receipt } from '../Receipt.jsx';

export default function SalesPage() {
  const [date, setDate] = useState(todayISO());
  const { data, reload } = useApi(`/sales?date=${date}`);
  const { data: settings } = useApi('/settings');
  const [sale, setSale] = useState(null);
  const [voiding, setVoiding] = useState(false);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Sales</h1>
        <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
      </div>
      <section className="card">
        {data?.length ? (
          <table className="table">
            <thead><tr><th>Invoice</th><th>Time</th><th>Till</th><th>Served by</th><th>Paid</th><th className="num">VAT</th><th className="num">Total</th><th /></tr></thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.transaction_id} className={s.status === 'voided' ? 'voided' : ''}>
                  <td>#{s.invoice_number}</td><td>{time(s.created_at)}</td><td>{s.till_name}</td><td>{s.served_by_name}</td>
                  <td>{s.payment_method.toUpperCase()}</td><td className="num">{R(s.vat_total)}</td><td className="num">{R(s.grand_total)}</td>
                  <td>{s.status === 'voided' ? <span className="pill pill-bad">Voided</span> : null}
                    <button className="btn btn-small" onClick={async () => setSale(await api(`/sales/${s.transaction_id}`))}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No sales on this day.</Empty>}
      </section>

      {sale && (
        <Modal title={`Invoice #${sale.invoice_number}`} onClose={() => setSale(null)}>
          {sale.status === 'voided' && <div className="error-note">Voided by {sale.voided_by_name}: {sale.void_reason}</div>}
          <Receipt sale={sale} settings={settings} />
          <div className="modal-actions">
            <button className="btn" onClick={() => window.print()}>Print</button>
            {sale.status === 'completed' && sale.session_status === 'open' && <button className="btn btn-danger" onClick={() => setVoiding(true)}>Void</button>}
          </div>
          {sale.status === 'completed' && sale.session_status !== 'open' && <p className="muted">This till is already cashed up, so this sale can no longer be voided.</p>}
          {voiding && <VoidDialog sale={sale} onClose={() => setVoiding(false)} onDone={(s) => { setVoiding(false); setSale(s); reload(); }} />}
        </Modal>
      )}
    </div>
  );
}

function VoidDialog({ sale, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal title={`Void #${sale.invoice_number}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => onDone(await api(`/sales/${sale.transaction_id}/void`, { method: 'POST', body: { reason } }))); }}>
        <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
        <p className="muted">Stock goes back and the Owner is notified.</p>
        <ErrorNote error={error} />
        <button className="btn btn-danger" disabled={busy}>Void sale</button>
      </form>
    </Modal>
  );
}
