import { useState } from 'react';
import { api, R, kg, dateTime } from '../api.js';
import { useApi, Modal, Field, ErrorNote, useAction } from '../ui.jsx';

export default function ProductsPage({ user }) {
  const { data: products, reload } = useApi('/products?all=1');
  const { data: categories, reload: reloadCats } = useApi('/products/categories');
  const [editing, setEditing] = useState(null);
  const [pricing, setPricing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const canPrice = user.permissions.includes('edit_price');
  const shown = (products || []).filter((p) => `${p.name} ${p.sku} ${p.category_name}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Products & prices</h1>
        <input className="search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn btn-primary" onClick={() => setAdding(true)}>Add product</button>
      </div>
      <section className="card">
        <table className="table">
          <thead><tr><th>Code</th><th>Product</th><th>Category</th><th className="num">Price (incl. VAT)</th><th className="num">On hand</th><th className="num">Low at</th><th /></tr></thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.product_id} className={p.is_active ? '' : 'voided'}>
                <td>{p.sku}</td>
                <td>{p.name}{!p.is_active && ' (hidden)'}</td>
                <td>{p.category_name}</td>
                <td className="num">{R(p.current_price)}{p.pricing_type === 'weight' ? '/kg' : ''}</td>
                <td className={`num ${Number(p.on_hand) <= Number(p.low_stock_level) ? 'warn-text' : ''}`}>{p.pricing_type === 'weight' ? kg(p.on_hand) : Number(p.on_hand)}</td>
                <td className="num muted">{Number(p.low_stock_level)}</td>
                <td className="actions">
                  {canPrice && <button className="btn btn-small" onClick={() => setPricing(p)}>Price</button>}
                  <button className="btn btn-small" onClick={() => setEditing(p)}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {adding && <ProductForm categories={categories || []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); reloadCats(); }} />}
      {editing && <ProductForm product={editing} categories={categories || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); reloadCats(); }} />}
      {pricing && <PriceDialog product={pricing} onClose={() => setPricing(null)} onSaved={() => { setPricing(null); reload(); }} />}
    </div>
  );
}

function ProductForm({ product, categories, onClose, onSaved }) {
  const [f, setF] = useState(product ? { ...product } : { pricing_type: 'weight', vat_rate: 15, low_stock_level: 3, category_id: categories[0]?.category_id });
  const [newCat, setNewCat] = useState('');
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      let category_id = f.category_id;
      if (category_id === '__new') category_id = (await api('/products/categories', { method: 'POST', body: { name: newCat } })).category_id;
      if (product) {
        await api(`/products/${product.product_id}`, { method: 'PATCH', body: { name: f.name, category_id, low_stock_level: f.low_stock_level, vat_rate: f.vat_rate, is_active: f.is_active } });
      } else {
        await api('/products', { method: 'POST', body: { ...f, category_id } });
      }
      onSaved();
    });
  };
  return (
    <Modal title={product ? `Edit ${product.name}` : 'Add product'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Name"><input value={f.name || ''} onChange={set('name')} required /></Field>
        {!product && <Field label="Code (SKU)" hint="Short unique code, e.g. B110"><input value={f.sku || ''} onChange={set('sku')} required /></Field>}
        <Field label="Category">
          <select value={f.category_id || ''} onChange={set('category_id')}>
            {categories.map((c) => <option key={c.category_id} value={c.category_id}>{c.name}</option>)}
            <option value="__new">+ New category</option>
          </select>
        </Field>
        {f.category_id === '__new' && <Field label="New category name"><input value={newCat} onChange={(e) => setNewCat(e.target.value)} required /></Field>}
        {!product && (
          <>
            <Field label="Sold by">
              <select value={f.pricing_type} onChange={set('pricing_type')}><option value="weight">Weight (per kg)</option><option value="unit">Unit (each)</option></select>
            </Field>
            <Field label={`Price incl. VAT (R${f.pricing_type === 'weight' ? ' per kg' : ' each'})`}><input inputMode="decimal" value={f.current_price || ''} onChange={set('current_price')} required /></Field>
          </>
        )}
        <Field label="VAT rate %" hint="15% unless your accountant says this item is zero-rated."><input inputMode="decimal" value={f.vat_rate} onChange={set('vat_rate')} /></Field>
        <Field label={`Warn when stock falls to (${f.pricing_type === 'weight' ? 'kg' : 'units'})`}><input inputMode="decimal" value={f.low_stock_level} onChange={set('low_stock_level')} /></Field>
        {product && <label className="check"><input type="checkbox" checked={Boolean(f.is_active)} onChange={set('is_active')} /> Show on the tills</label>}
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}

function PriceDialog({ product, onClose, onSaved }) {
  const [price, setPrice] = useState(String(product.current_price));
  const [reason, setReason] = useState('');
  const { data: history } = useApi(`/products/${product.product_id}/price-history`);
  const { busy, error, run } = useAction();
  return (
    <Modal title={`Change price: ${product.name}`} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/products/${product.product_id}/price`, { method: 'POST', body: { new_price: price, reason } }); onSaved(); }); }}>
        <Field label={`New price incl. VAT (R${product.pricing_type === 'weight' ? ' per kg' : ' each'})`}><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required /></Field>
        <Field label="Reason" hint="e.g. supplier increase, special, end of day markdown"><input value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
        <p className="muted">Takes effect on the tills immediately. Past receipts keep the old price. The Owner is notified.</p>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>Change price</button>
      </form>
      {history?.length > 0 && (
        <>
          <h3>Price history</h3>
          <table className="table compact">
            <tbody>{history.map((h) => <tr key={h.price_history_id}><td>{dateTime(h.changed_at)}</td><td>{R(h.old_price)} → {R(h.new_price)}</td><td>{h.changed_by_name}</td><td className="muted">{h.reason}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </Modal>
  );
}
