import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApi, Field, ErrorNote, useAction } from '../ui.jsx';

export default function SettingsPage() {
  const { data } = useApi('/settings');
  const [f, setF] = useState(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return null;
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setSaved(false); };
  return (
    <div className="page">
      <div className="page-head"><h1>Settings</h1></div>
      <section className="card narrow">
        <form className="form" onSubmit={(e) => { e.preventDefault(); run(async () => { setF(await api('/settings', { method: 'PUT', body: f })); setSaved(true); }); }}>
          <h2>On receipts</h2>
          <Field label="Business name"><input value={f.store_name} onChange={set('store_name')} required /></Field>
          <Field label="Address"><input value={f.store_address} onChange={set('store_address')} /></Field>
          <Field label="VAT number" hint="Required on a tax invoice if Tolo is VAT registered."><input value={f.vat_number} onChange={set('vat_number')} /></Field>
          <Field label="Receipt footer"><input value={f.receipt_footer} onChange={set('receipt_footer')} /></Field>
          <h2>Owner alerts</h2>
          <Field label="Warn me if a cash-up is out by more than (R)"><input inputMode="decimal" value={f.variance_alert_rands} onChange={set('variance_alert_rands')} /></Field>
          <Field label="Warn me about stock deductions worth more than (R)"><input inputMode="decimal" value={f.large_adjustment_rands} onChange={set('large_adjustment_rands')} /></Field>
          <ErrorNote error={error} />
          <button className="btn btn-primary" disabled={busy}>{saved ? 'Saved' : 'Save settings'}</button>
        </form>
      </section>
    </div>
  );
}
