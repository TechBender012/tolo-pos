import { useState } from 'react';
import { api, R, kg, dateTime } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction, Empty } from '../ui.jsx';

const LABEL = {
  receipt: 'Delivery', sale: 'Sale', void_return: 'Void (returned)', adjust_add: 'Added', adjust_deduct: 'Deducted',
  missing: 'Missing', wastage: 'Wastage', spoilage: 'Spoilage', count_correction: 'Count correction', staff_meal: 'Staff meal',
  returned_by_customer: 'Returned by customer', found: 'Found', void: 'Void',
};

export default function StockPage({ user }) {
  const { data: products, reload } = useApi('/products');
  const { data: reasons } = useApi('/stock/reasons');
  const moves = useApi('/stock/movements');
  const [adjust, setAdjust] = useState(null);
  const [receiving, setReceiving] = useState(false);
  const canReceive = user.permissions.includes('receive_stock');
  const refresh = () => { reload(); moves.reload(); };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Stock</h1>
        {canReceive && <button className="btn btn-primary" onClick={() => setReceiving(true)}>Receive delivery</button>}
      </div>
      <p className="muted">Stock is never typed over. Deliveries, sales and adjustments each add a line, and the total on hand is worked out from those lines.</p>
      <div className="grid-2">
        <section className="card">
          <h2>On hand</h2>
          <table className="table compact">
            <thead><tr><th>Product</th><th className="num">On hand</th><th /></tr></thead>
            <tbody>
              {(products || []).map((p) => (
                <tr key={p.product_id}>
                  <td>{p.name}</td>
                  <td className={`num ${Number(p.on_hand) <= Number(p.low_stock_level) ? 'warn-text' : ''}`}>{p.pricing_type === 'weight' ? kg(p.on_hand) : Number(p.on_hand)}</td>
                  <td className="actions">
                    <button className="btn btn-small" onClick={() => setAdjust({ p, direction: 'add' })}>Add</button>
                    <button className="btn btn-small" onClick={() => setAdjust({ p, direction: 'deduct' })}>Deduct</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Recent deliveries and adjustments</h2>
          {moves.data?.length ? (
            <table className="table compact">
              <tbody>
                {moves.data.map((m) => (
                  <tr key={m.movement_id}>
                    <td>{dateTime(m.created_at)}</td>
                    <td>{LABEL[m.movement_type]}{m.reason && m.reason !== 'void' ? ` · ${LABEL[m.reason] || m.reason}` : ''}</td>
                    <td>{m.product_name}</td>
                    <td className="num">{m.pricing_type === 'weight' ? kg(m.quantity) : Number(m.quantity)}</td>
                    <td className="muted">{m.supplier_name || m.performed_by_name}{m.note ? ` · ${m.note}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>Nothing yet.</Empty>}
        </section>
      </div>
      {adjust && reasons && <AdjustDialog {...adjust} reasons={reasons[adjust.direction]} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); refresh(); }} />}
      {receiving && <ReceiveDialog products={products || []} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); refresh(); }} />}
    </div>
  );
}

function AdjustDialog({ p, direction, reasons, onClose, onDone }) {
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState(reasons[0]);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const value = Number(quantity || 0) * Number(p.current_price);
  return (
    <Modal title={`${direction === 'add' ? 'Add' : 'Deduct'} stock: ${p.name}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/stock/adjust', { method: 'POST', body: { product_id: p.product_id, direction, quantity, reason, note } }); onDone(); }); }}>
        <Field label={`Quantity (${p.pricing_type === 'weight' ? 'kg' : 'units'})`}><input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></Field>
        <Field label="Reason">
          <select value={reason} onChange={(e) => setReason(e.target.value)}>{reasons.map((r) => <option key={r} value={r}>{LABEL[r] || r}</option>)}</select>
        </Field>
        <Field label="Note" hint={reason === 'missing' || reason === 'count_correction' ? 'Required: what happened?' : 'Optional'}>
          <input value={note} onChange={(e) => setNote(e.target.value)} required={reason === 'missing' || reason === 'count_correction'} />
        </Field>
        {quantity > 0 && <p className="muted">Worth about {R(value)} at the selling price. The Owner is notified.</p>}
        <ErrorNote error={error} />
        <button className={`btn ${direction === 'add' ? 'btn-primary' : 'btn-danger'}`} disabled={busy}>{direction === 'add' ? 'Add stock' : 'Deduct stock'}</button>
      </form>
    </Modal>
  );
}

function ReceiveDialog({ products, onClose, onDone }) {
  const { data: suppliers } = useApi('/suppliers');
  const active = (suppliers || []).filter((s) => s.status === 'active');
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState([{ product_id: '', quantity: '', unit_cost: '' }]);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <Modal title="Receive delivery" onClose={onClose} wide>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api('/stock/receive', { method: 'POST', body: { supplier_id: supplier, items: lines.filter((l) => l.product_id), note } }); onDone(); }); }}>
        <Field label="Supplier">
          <select value={supplier} onChange={(e) => setSupplier(e.target.value)} required>
            <option value="">Choose…</option>
            {active.map((s) => <option key={s.supplier_id} value={s.supplier_id}>{s.name}</option>)}
          </select>
        </Field>
        {!active.length && <p className="muted">Add the supplier under Suppliers & partners first.</p>}
        {lines.map((l, i) => {
          const p = products.find((x) => x.product_id === l.product_id);
          return (
            <div className="line-row" key={i}>
              <select value={l.product_id} onChange={(e) => setLine(i, 'product_id', e.target.value)} aria-label="Product">
                <option value="">Product…</option>
                {products.map((x) => <option key={x.product_id} value={x.product_id}>{x.name}</option>)}
              </select>
              <input inputMode="decimal" placeholder={p?.pricing_type === 'unit' ? 'Units' : 'kg'} value={l.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} aria-label="Quantity" />
              <input inputMode="decimal" placeholder={`Cost R${p?.pricing_type === 'unit' ? ' each' : '/kg'}`} value={l.unit_cost} onChange={(e) => setLine(i, 'unit_cost', e.target.value)} aria-label="Cost price" />
            </div>
          );
        })}
        <button type="button" className="btn btn-small" onClick={() => setLines([...lines, { product_id: '', quantity: '', unit_cost: '' }])}>+ Another product</button>
        <Field label="Invoice / delivery note number"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Save delivery</button>
      </form>
    </Modal>
  );
}
