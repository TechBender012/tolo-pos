import { useState } from 'react';
import { api, dateTime } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction } from '../ui.jsx';

const ROLES = { 1: 'Owner', 2: 'Manager', 3: 'Cashier' };

export default function StaffPage({ user }) {
  const { data, reload } = useApi('/staff');
  const [adding, setAdding] = useState(false);
  const [pinFor, setPinFor] = useState(null);
  const { error, run } = useAction();
  const patch = (s, body) => run(async () => { await api(`/staff/${s.staff_id}`, { method: 'PATCH', body }); reload(); });

  return (
    <div className="page">
      <div className="page-head"><h1>Staff</h1><button className="btn btn-primary" onClick={() => setAdding(true)}>Add staff member</button></div>
      <ErrorNote error={error} />
      <section className="card">
        <table className="table">
          <thead><tr><th>Name</th><th>Code</th><th>Role</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(data || []).map((s) => {
              const locked = s.locked_until && new Date(s.locked_until) > new Date();
              return (
                <tr key={s.staff_id} className={s.is_active ? '' : 'voided'}>
                  <td>{s.full_name}</td><td>{s.employee_code}</td><td>{s.role_name}</td>
                  <td>{s.last_login ? dateTime(s.last_login) : '—'}</td>
                  <td>{!s.is_active ? 'Deactivated' : locked ? <span className="pill pill-bad">Locked</span> : 'Active'}</td>
                  <td className="actions">
                    {locked && <button className="btn btn-small" onClick={() => patch(s, { unlock: true })}>Unlock</button>}
                    <button className="btn btn-small" onClick={() => setPinFor(s)}>Reset PIN</button>
                    {s.staff_id !== user.id && (
                      <button className="btn btn-small" onClick={() => patch(s, { is_active: !s.is_active })}>{s.is_active ? 'Deactivate' : 'Reactivate'}</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted">People are deactivated, never deleted, so their past sales stay linked to them.</p>
      </section>
      {adding && <AddStaff onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {pinFor && <PinDialog staff={pinFor} onClose={() => setPinFor(null)} onSaved={() => { setPinFor(null); reload(); }} />}
    </div>
  );
}

function AddStaff({ onClose, onSaved }) {
  const [f, setF] = useState({ role_id: 3 });
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Add staff member" onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/staff', { method: 'POST', body: { ...f, role_id: Number(f.role_id) } }); onSaved(); }); }}>
        <Field label="Full name"><input value={f.full_name || ''} onChange={set('full_name')} required /></Field>
        <Field label="Role">
          <select value={f.role_id} onChange={set('role_id')}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="Employee code" hint="3 to 8 digits, unique"><input inputMode="numeric" value={f.employee_code || ''} onChange={set('employee_code')} required /></Field>
        <Field label="PIN" hint={Number(f.role_id) === 3 ? '4 to 8 digits' : '6 to 8 digits (can sign in remotely)'}>
          <input type="password" inputMode="numeric" value={f.pin || ''} onChange={set('pin')} required />
        </Field>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Add</button>
      </form>
    </Modal>
  );
}

function PinDialog({ staff, onClose, onSaved }) {
  const [pin, setPin] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal title={`New PIN for ${staff.full_name}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/staff/${staff.staff_id}`, { method: 'PATCH', body: { pin } }); onSaved(); }); }}>
        <Field label="New PIN" hint={staff.role_id === 3 ? '4 to 8 digits' : '6 to 8 digits'}><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} required /></Field>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Set PIN</button>
      </form>
    </Modal>
  );
}
