import { useState } from 'react';
import { api, R, time, todayISO } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction, Empty } from '../ui.jsx';

export default function TillsPage() {
  const { data: tills, reload } = useApi('/tills');
  const [date, setDate] = useState(todayISO());
  const history = useApi(`/tills/sessions?date=${date}`);
  const [opening, setOpening] = useState(null);
  const [closing, setClosing] = useState(null);
  const refresh = () => { reload(); history.reload(); };

  return (
    <div className="page">
      <div className="page-head"><h1>Tills & cash-up</h1><button className="btn btn-small" onClick={refresh}>Refresh</button></div>
      <div className="grid-2">
        {(tills || []).map((t) => (
          <section className="card" key={t.till_id}>
            <div className="row"><h2>{t.name}</h2>{t.session ? <span className="pill pill-ok">Open</span> : <span className="pill">Closed</span>}</div>
            {t.session ? (
              <>
                <div className="row"><span className="muted">Opened</span><span>{time(t.session.opened_at)} by {t.session.opened_by_name}</span></div>
                <div className="row"><span className="muted">Float</span><span>{R(t.session.opening_float)}</span></div>
                <div className="row"><span className="muted">Sales</span><span>{t.session.sales_count} · {R(t.session.total)}</span></div>
                {t.session.expected_cash != null && <div className="row"><span className="muted">Cash in drawer should be</span><strong>{R(t.session.expected_cash)}</strong></div>}
                <button className="btn btn-primary" onClick={() => setClosing(t.session)}>Cash up and close</button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => setOpening(t)}>Open till</button>
            )}
          </section>
        ))}
      </div>

      <section className="card">
        <div className="row"><h2>Cash-ups</h2><input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></div>
        {history.data?.length ? (
          <table className="table">
            <thead><tr><th>Till</th><th>Opened</th><th>Closed</th><th className="num">Takings</th><th className="num">Expected cash</th><th className="num">Counted</th><th className="num">Variance</th><th>Note</th></tr></thead>
            <tbody>
              {history.data.map((s) => (
                <tr key={s.till_session_id}>
                  <td>{s.till_name}</td>
                  <td>{time(s.opened_at)} {s.opened_by_name}</td>
                  <td>{s.closed_at ? `${time(s.closed_at)} ${s.closed_by_name}` : <span className="pill pill-ok">Open</span>}</td>
                  <td className="num">{R(s.total)}</td>
                  <td className="num">{s.closing_system != null ? R(s.closing_system) : s.expected_cash != null ? R(s.expected_cash) : '—'}</td>
                  <td className="num">{s.closing_declared != null ? R(s.closing_declared) : '—'}</td>
                  <td className={`num ${Number(s.variance) < 0 ? 'warn-text' : ''}`}>{s.variance != null ? R(s.variance) : '—'}</td>
                  <td>{s.close_note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No till sessions on this day.</Empty>}
      </section>

      {opening && <OpenDialog till={opening} onClose={() => setOpening(null)} onDone={() => { setOpening(null); refresh(); }} />}
      {closing && <CloseDialog session={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); refresh(); }} />}
    </div>
  );
}

function OpenDialog({ till, onClose, onDone }) {
  const [float, setFloat] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal title={`Open ${till.name}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/tills/${till.till_id}/open`, { method: 'POST', body: { opening_float: float } }); onDone(); }); }}>
        <Field label="Opening float (R)" hint="Count the cash in the drawer before trading."><input inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} required /></Field>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Open till</button>
      </form>
    </Modal>
  );
}

const DENOMS = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];

function CloseDialog({ session, onClose, onDone }) {
  const [counts, setCounts] = useState({});
  const [note, setNote] = useState('');
  const [result, setResult] = useState(null);
  const { busy, error, run } = useAction();
  const counted = DENOMS.reduce((s, d) => s + Math.round(d * 100) * (Number(counts[d]) || 0), 0) / 100;

  if (result) {
    const v = Number(result.variance);
    return (
      <Modal title={`${result.till_name} closed`} onClose={onDone}>
        <div className="cashup-summary">
          <div className="row"><span>Counted</span><strong>{R(result.closing_declared)}</strong></div>
          <div className="row"><span>Expected (float + cash sales)</span><span>{R(result.closing_system)}</span></div>
          <div className={`row ${v < 0 ? 'warn-text' : ''}`}><span>Difference</span><strong>{v === 0 ? 'Exact' : `${v < 0 ? 'Short' : 'Over'} ${R(Math.abs(v))}`}</strong></div>
          <div className="row muted"><span>Takings {R(result.total)} · Card {R(result.card)} · EFT {R(result.eft)} · Voids {result.void_count}</span></div>
        </div>
        <p className="muted">The Owner has been sent this result.</p>
        <button className="btn btn-primary" onClick={onDone}>Done</button>
      </Modal>
    );
  }

  return (
    <Modal title={`Cash up ${session.till_name}`} onClose={onClose} wide>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { setResult(await api(`/tills/sessions/${session.till_session_id}/close`, { method: 'POST', body: { closing_declared: counted, note } })); }); }}>
        <p className="muted">Count the drawer note by note, including the float. The expected amount is shown only after closing, so the count stays honest.</p>
        <div className="denoms">
          {DENOMS.map((d) => (
            <label key={d} className="denom">
              <span>{d >= 1 ? `R${d}` : `${Math.round(d * 100)}c`}</span>
              <input inputMode="numeric" value={counts[d] || ''} onChange={(e) => setCounts({ ...counts, [d]: e.target.value.replace(/\D/g, '') })} placeholder="0" aria-label={`Number of ${d >= 1 ? `R${d}` : `${Math.round(d * 100)}c`}`} />
            </label>
          ))}
        </div>
        <div className="cashup-summary"><div className="row"><span>Total counted</span><strong>{R(counted)}</strong></div></div>
        <Field label="Anything to report? (optional)"><textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} /></Field>
        <p className="muted">Closing cannot be undone.</p>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Close till with {R(counted)}</button>
      </form>
    </Modal>
  );
}
