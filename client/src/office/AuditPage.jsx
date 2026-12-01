import { useState } from 'react';
import { dateTime, todayISO } from '../api.js';
import { useApi, Empty } from '../ui.jsx';

const ACTIONS = ['', 'login', 'login_failed', 'sale_voided', 'cart_line_removed', 'cart_cleared', 'insert', 'update', 'pin_changed'];
const NAMES = {
  login: 'Signed in', login_failed: 'Wrong PIN', sale_voided: 'Sale voided', cart_line_removed: 'Line removed before payment',
  cart_cleared: 'Sale cleared before payment', insert: 'Created', update: 'Changed', pin_changed: 'PIN changed',
};

function describe(a) {
  const n = a.new_value || {};
  const o = a.old_value || {};
  if (a.table_name === 'till_sessions' && a.action === 'insert') return `Till opened with float R${n.opening_float}`;
  if (a.table_name === 'till_sessions' && n.status === 'closed') return `Till closed. Counted R${n.closing_declared}, expected R${n.closing_system}`;
  if (a.table_name === 'products' && o.current_price !== undefined && o.current_price !== n.current_price) return `${n.name}: price R${o.current_price} → R${n.current_price}`;
  if (a.table_name === 'stock_movements') return `${n.movement_type.replace('_', ' ')} ${n.quantity} (${n.reason || n.note || ''})`;
  if (a.action === 'sale_voided') return `Invoice #${o.invoice_number}, R${o.grand_total}`;
  if (a.action.startsWith('cart_')) return o.product ? `${o.product} × ${o.quantity}` : o.lines ? `${o.lines} lines, R${o.total}` : '';
  if (a.action === 'update' && o && n) {
    const changed = Object.keys(n).filter((k) => JSON.stringify(n[k]) !== JSON.stringify(o[k]));
    return `${a.table_name}: ${changed.map((k) => `${k} ${o[k] ?? '—'} → ${n[k] ?? '—'}`).join(', ')}`;
  }
  if (a.action === 'insert') return `${a.table_name}: ${n.name || n.full_name || n.key || ''}`;
  if (a.action === 'login') return n.device || '';
  return '';
}

export default function AuditPage() {
  const [date, setDate] = useState(todayISO());
  const [action, setAction] = useState('');
  const { data } = useApi(`/audit?date=${date}${action ? `&action=${action}` : ''}`);
  return (
    <div className="page">
      <div className="page-head">
        <h1>Audit log</h1>
        <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter by action">
          {ACTIONS.map((a) => <option key={a} value={a}>{a ? NAMES[a] : 'Everything'}</option>)}
        </select>
      </div>
      <p className="muted">Written by the database itself. Entries cannot be edited or deleted, even by the Owner.</p>
      <section className="card">
        {data?.length ? (
          <table className="table compact">
            <thead><tr><th>#</th><th>When</th><th>Who</th><th>What</th><th>Detail</th><th>Reason</th></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.audit_id} className={a.action === 'login_failed' || a.action === 'sale_voided' ? 'flag' : ''}>
                  <td className="muted">{a.audit_id}</td><td>{dateTime(a.created_at)}</td><td>{a.staff_name || '—'}</td>
                  <td>{NAMES[a.action] || a.action}</td><td>{describe(a)}</td><td className="muted">{a.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>Nothing recorded for this day.</Empty>}
      </section>
    </div>
  );
}
