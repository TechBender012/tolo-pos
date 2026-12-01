import { useEffect, useState } from 'react';
import { R, kg, todayISO } from '../api.js';
import { useApi, Empty } from '../ui.jsx';

export default function Dashboard({ unread }) {
  const [date, setDate] = useState(todayISO());
  const { data: d, error, reload } = useApi(`/reports/day?date=${date}`);
  const { data: tills, reload: reloadTills } = useApi('/tills');
  // Refresh when an alert arrives, and every minute anyway.
  useEffect(() => { reload(); reloadTills(); }, [unread]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => { reload(); reloadTills(); }, 60000);
    return () => clearInterval(t);
  }, [reload, reloadTills]);
  const maxHour = Math.max(1, ...(d?.by_hour || []).map((h) => Number(h.total)));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Takings</h1>
        <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
        <button className="btn btn-small" onClick={() => { reload(); reloadTills(); }}>Refresh</button>
      </div>
      {error && <div className="error-note">{error}</div>}
      {d && (
        <>
          <div className="stats">
            <Stat label="Takings (incl. VAT)" value={R(d.gross)} strong />
            <Stat label="Sales" value={d.sales_count} sub={d.sales_count ? `avg ${R(d.gross / d.sales_count)}` : ''} />
            <Stat label="VAT collected" value={R(d.vat)} />
            <Stat label="Voids" value={d.void_count} sub={d.void_count ? R(d.void_total) : ''} warn={d.void_count > 0} />
          </div>
          <div className="grid-2">
            <section className="card">
              <h2>How customers paid</h2>
              <Bar label="Cash" value={d.cash} total={d.gross} />
              <Bar label="Card" value={d.card} total={d.gross} />
              <Bar label="EFT" value={d.eft} total={d.gross} />
              <h2 className="mt">By till</h2>
              {d.by_till.length ? d.by_till.map((t) => <Bar key={t.name} label={`${t.name} (${t.sales_count})`} value={t.total} total={d.gross} />) : <Empty>No sales.</Empty>}
            </section>
            <section className="card">
              <h2>Best sellers</h2>
              {d.top_products.length ? (
                <table className="table compact">
                  <tbody>
                    {d.top_products.map((p) => (
                      <tr key={p.name}><td>{p.name}</td><td className="num muted">{p.pricing_type === 'weight' ? kg(p.quantity) : `${Number(p.quantity)} units`}</td><td className="num">{R(p.total)}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <Empty>No sales.</Empty>}
            </section>
          </div>
          <div className="grid-2">
            <section className="card">
              <h2>Sales by hour</h2>
              <div className="hours" role="img" aria-label="Sales by hour">
                {d.by_hour.map((h) => (
                  <div key={h.hour} className="hour">
                    <div className="hour-bar" style={{ height: `${(Number(h.total) / maxHour) * 100}%` }} title={R(h.total)} />
                    <span>{String(h.hour).padStart(2, '0')}</span>
                  </div>
                ))}
                {!d.by_hour.length && <Empty>No sales.</Empty>}
              </div>
            </section>
            <section className="card">
              <h2>Tills right now</h2>
              {(tills || []).map((t) => (
                <div className="row" key={t.till_id}>
                  <span>{t.name}</span>
                  {t.session ? <span className="pill pill-ok">Open · {R(t.session.total)}</span> : <span className="pill">Closed</span>}
                </div>
              ))}
              <h2 className="mt">Low stock</h2>
              {d.low_stock.length ? d.low_stock.map((p) => (
                <div className="row" key={p.name}><span>{p.name}</span><span className="warn-text">{p.pricing_type === 'weight' ? kg(p.on_hand) : p.on_hand}</span></div>
              )) : <Empty>Nothing low.</Empty>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub, strong, warn }) {
  return (
    <div className={`stat ${strong ? 'stat-strong' : ''} ${warn ? 'stat-warn' : ''}`}>
      <span>{label}</span><strong>{value}</strong>{sub && <em>{sub}</em>}
    </div>
  );
}

function Bar({ label, value, total }) {
  const pct = total > 0 ? (Number(value) / Number(total)) * 100 : 0;
  return (
    <div className="bar-row">
      <span>{label}</span>
      <div className="bar"><div style={{ width: `${pct}%` }} /></div>
      <strong>{R(value)}</strong>
    </div>
  );
}
