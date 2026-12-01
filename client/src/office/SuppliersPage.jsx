import { useState } from 'react';
import { api, dateTime } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction, Empty } from '../ui.jsx';

const TYPES = { supplier: 'Supplier', potential_partner: 'Potential partner', long_term_partner: 'Long-term partner' };

export default function SuppliersPage() {
  const { data, reload } = useApi('/suppliers');
  const [editing, setEditing] = useState(null);
  const [filter, setFilter] = useState('all');
  const shown = (data || []).filter((s) => filter === 'all' || s.relationship_type === filter);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Suppliers & partners</h1>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
          <option value="all">All</option>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}s</option>)}
        </select>
        <button className="btn btn-primary" onClick={() => setEditing({})}>Add</button>
      </div>
      <section className="card">
        {shown.length ? (
          <table className="table">
            <thead><tr><th>Name</th><th>Type</th><th>Contact</th><th>Supplies</th><th>Terms</th><th>Last delivery</th><th /></tr></thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.supplier_id} className={s.status === 'inactive' ? 'voided' : ''}>
                  <td><strong>{s.name}</strong>{s.status === 'inactive' && ' (inactive)'}</td>
                  <td><span className={`pill ${s.relationship_type === 'long_term_partner' ? 'pill-ok' : ''}`}>{TYPES[s.relationship_type]}</span></td>
                  <td>{s.contact_person}{s.phone && <div className="muted">{s.phone}</div>}</td>
                  <td>{s.products_supplied}</td>
                  <td>{s.payment_terms}</td>
                  <td>{s.last_delivery ? dateTime(s.last_delivery) : '—'}</td>
                  <td><button className="btn btn-small" onClick={() => setEditing(s)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>No suppliers or partners yet. Add the abattoirs, farmers and spice suppliers Tolo works with or is talking to.</Empty>}
      </section>
      {editing && <SupplierForm supplier={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function SupplierForm({ supplier, onClose, onSaved }) {
  const isNew = !supplier.supplier_id;
  const [f, setF] = useState({ relationship_type: 'supplier', status: 'active', ...supplier });
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const input = (k, label, props = {}) => <Field label={label}><input value={f[k] || ''} onChange={set(k)} {...props} /></Field>;
  return (
    <Modal title={isNew ? 'Add supplier or partner' : `Edit ${supplier.name}`} onClose={onClose} wide>
      <form className="form form-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(isNew ? '/suppliers' : `/suppliers/${supplier.supplier_id}`, { method: isNew ? 'POST' : 'PUT', body: f }); onSaved(); }); }}>
        {input('name', 'Business name', { required: true })}
        <Field label="Relationship">
          <select value={f.relationship_type} onChange={set('relationship_type')}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        {input('contact_person', 'Contact person')}
        {input('phone', 'Phone', { inputMode: 'tel' })}
        {input('email', 'Email', { type: 'email' })}
        {input('vat_number', 'VAT number')}
        {input('payment_terms', 'Payment terms', { placeholder: 'e.g. COD, 30 days' })}
        {input('products_supplied', 'What they supply', { placeholder: 'e.g. beef carcasses, lamb' })}
        <Field label="Address"><textarea value={f.address || ''} onChange={set('address')} rows={2} /></Field>
        <Field label="Notes"><textarea value={f.notes || ''} onChange={set('notes')} rows={2} placeholder="Quality, prices discussed, next steps" /></Field>
        {!isNew && (
          <Field label="Status">
            <select value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive (kept for history)</option></select>
          </Field>
        )}
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}
