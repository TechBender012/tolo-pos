import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, R, kg, time } from './api.js';
import { Modal, Field, ErrorNote, Keypad, applyKey, useAction, useApi, Empty } from './ui.jsx';
import { Scale, scaleSupported } from './scale.js';
import { Receipt } from './Receipt.jsx';

const IDLE_MINUTES = 15;
// crypto.randomUUID only works on https/localhost, and tills may use a plain LAN address.
let keySeq = 0;
const newKey = () => `line-${Date.now()}-${++keySeq}`;

const VOID_REASONS = ['Customer changed mind', 'Wrong item rung up', 'Wrong weight', 'Card payment failed', 'Other'];

// Display-only estimate; the server recalculates every sale.
function lineCents(p, qty) {
  const price = Math.round(Number(p.current_price) * 100);
  return p.pricing_type === 'weight' ? Math.round((Math.round(qty * 1000) * price) / 1000) : Math.round(qty) * price;
}

export default function Till({ user, onLogout, onOpenOffice }) {
  const can = (p) => user.permissions.includes(p);
  const { data: products, reload: reloadProducts } = useApi('/products');
  const { data: settings } = useApi('/settings');
  const current = useApi('/tills/current');
  const session = current.data?.session;

  const [cat, setCat] = useState(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [weighing, setWeighing] = useState(null);
  const [paying, setPaying] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [showRecent, setShowRecent] = useState(false);

  // ---- Scale ----
  const [reading, setReading] = useState(null);
  const [scaleStatus, setScaleStatus] = useState(scaleSupported() ? 'disconnected' : 'unsupported');
  const scaleRef = useRef(null);
  useEffect(() => {
    if (!scaleSupported()) return undefined;
    const s = new Scale(setReading, (st) => setScaleStatus(st));
    scaleRef.current = s;
    s.connect({ ask: false }); // reconnect silently if this PC was paired before
    return () => { s.disconnect(); };
  }, []);

  // ---- Sign out after inactivity, so nobody sells under someone else's name ----
  useEffect(() => {
    let timer;
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => onLogout('Signed out after 15 minutes without activity.'), IDLE_MINUTES * 60000); };
    const events = ['pointerdown', 'keydown'];
    events.forEach((e) => window.addEventListener(e, reset));
    reset();
    return () => { clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [onLogout]);

  const categories = useMemo(() => {
    const seen = new Map();
    (products || []).forEach((p) => p.category_name && !seen.has(p.category_name) && seen.set(p.category_name, p.sort_order));
    return [...seen.keys()];
  }, [products]);
  const activeCat = cat || categories[0];
  const shown = (products || []).filter((p) => (search
    ? `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase())
    : p.category_name === activeCat));

  const totalCents = cart.reduce((s, l) => s + lineCents(l.product, l.quantity), 0);
  const vatCents = cart.reduce((s, l) => {
    const c = lineCents(l.product, l.quantity); const r = Number(l.product.vat_rate);
    return s + Math.round((c * r) / (100 + r));
  }, 0);

  const addProduct = (p) => {
    if (!session) return;
    if (p.pricing_type === 'weight') { setWeighing(p); return; }
    setCart((c) => {
      const i = c.findIndex((l) => l.product.product_id === p.product_id);
      if (i >= 0) return c.map((l, j) => (j === i ? { ...l, quantity: l.quantity + 1 } : l));
      return [...c, { key: newKey(), product: p, quantity: 1, weighed: false }];
    });
  };

  const removeLine = (line) => {
    setCart((c) => c.filter((l) => l.key !== line.key));
    api('/sales/cart-event', { method: 'POST', body: { action: 'cart_line_removed', detail: { product: line.product.name, quantity: line.quantity } } }).catch(() => {});
  };
  const clearCart = () => {
    if (!cart.length) return;
    api('/sales/cart-event', { method: 'POST', body: { action: 'cart_cleared', detail: { lines: cart.length, total: totalCents / 100 } } }).catch(() => {});
    setCart([]);
  };

  const finishSale = (sale) => {
    setPaying(null);
    setCart([]);
    setReceipt(sale);
    current.reload();
    reloadProducts();
  };

  return (
    <div className="till">
      <header className="till-head">
        <div className="till-brand">
          <img src="/tolo-logo.jpeg" alt="" />
          <div>
            <strong>{settings?.store_name || 'Tolo Butcher'}</strong>
            <span>{user.till?.name} · {session ? `Open since ${time(session.opened_at)}` : 'Closed'}</span>
          </div>
        </div>
        <div className="till-head-actions">
          <ScaleBadge status={scaleStatus} onConnect={() => scaleRef.current?.connect({ ask: true })} />
          <button className="btn btn-dark" onClick={() => setShowRecent(true)} disabled={!session}>Recent sales</button>
          {(can('view_reports') || can('open_close_till')) && <button className="btn btn-dark" onClick={onOpenOffice}>Back office</button>}
          <span className="till-user">{user.name}</span>
          <button className="btn btn-dark" onClick={() => onLogout()}>Sign out</button>
        </div>
      </header>

      {!session ? (
        <ClosedTill user={user} canOpen={can('open_close_till')} onOpened={current.reload} loading={current.loading} />
      ) : (
        <div className="till-body">
          <section className="till-products">
            <div className="till-filter">
              <div className="cat-tabs" role="tablist">
                {categories.map((c) => (
                  <button key={c} role="tab" aria-selected={!search && c === activeCat}
                    className={`cat-tab ${!search && c === activeCat ? 'on' : ''}`} onClick={() => { setCat(c); setSearch(''); }}>
                    {c}
                  </button>
                ))}
              </div>
              <input className="search" placeholder="Search product or code" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="product-grid">
              {shown.map((p) => (
                <button key={p.product_id} className="product" onClick={() => addProduct(p)}>
                  <strong>{p.name}</strong>
                  <span>{R(p.current_price)}{p.pricing_type === 'weight' ? ' / kg' : ' each'}</span>
                  {Number(p.on_hand) <= Number(p.low_stock_level) && <em className="low">Low stock</em>}
                </button>
              ))}
              {!shown.length && <Empty>No products here.</Empty>}
            </div>
            <div className="scale-strip">
              <span className="muted">Scale</span>
              <strong className="scale-weight">{reading ? kg(reading.weight) : '—'}</strong>
              {reading && <span className={`pill ${reading.stable ? 'pill-ok' : 'pill-wait'}`}>{reading.stable ? 'Stable' : 'Settling…'}</span>}
            </div>
          </section>

          <aside className="cart">
            <div className="cart-head">
              <h2>Current sale</h2>
              {cart.length > 0 && <button className="link" onClick={clearCart}>Clear</button>}
            </div>
            <div className="cart-lines">
              {!cart.length && <Empty>Tap a product to start a sale.</Empty>}
              {cart.map((l) => (
                <div className="cart-line" key={l.key}>
                  <div>
                    <strong>{l.product.name}</strong>
                    <span className="muted">
                      {l.product.pricing_type === 'weight' ? `${kg(l.quantity)} × ${R(l.product.current_price)}` : `${l.quantity} × ${R(l.product.current_price)}`}
                      {l.weighed && ' · scale'}
                    </span>
                  </div>
                  <strong>{R(lineCents(l.product, l.quantity) / 100)}</strong>
                  <button className="btn-icon" onClick={() => removeLine(l)} aria-label={`Remove ${l.product.name}`}>✕</button>
                </div>
              ))}
            </div>
            <div className="cart-foot">
              <div className="row"><span className="muted">Incl. VAT</span><span>{R(vatCents / 100)}</span></div>
              <div className="row total"><span>Total</span><strong>{R(totalCents / 100)}</strong></div>
              <div className="pay-buttons">
                {['cash', 'card', 'eft'].map((m) => (
                  <button key={m} className={`btn btn-big ${m === 'cash' ? 'btn-primary' : 'btn-dark'}`} disabled={!cart.length} onClick={() => setPaying(m)}>
                    {m === 'eft' ? 'EFT' : m[0].toUpperCase() + m.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}

      {weighing && (
        <WeighDialog product={weighing} reading={reading} onClose={() => setWeighing(null)}
          onAdd={(quantity, weighed) => {
            setCart((c) => [...c, { key: newKey(), product: weighing, quantity, weighed }]);
            setWeighing(null);
          }} />
      )}
      {paying && <PayDialog method={paying} cart={cart} totalCents={totalCents} onClose={() => setPaying(null)} onPaid={finishSale} />}
      {receipt && <ReceiptDialog sale={receipt} settings={settings} onClose={() => setReceipt(null)} />}
      {showRecent && <RecentSales user={user} settings={settings} onClose={() => setShowRecent(false)} onChanged={() => { current.reload(); reloadProducts(); }} />}
    </div>
  );
}

function ScaleBadge({ status, onConnect }) {
  if (status === 'connected') return <span className="pill pill-ok">Scale connected</span>;
  if (status === 'unsupported') return <span className="pill pill-wait" title="Open the till in Chrome, on a secure address (see README)">Scale: type weight</span>;
  return <button className="btn btn-dark" onClick={onConnect}>Connect scale</button>;
}

function ClosedTill({ user, canOpen, onOpened, loading }) {
  const [float, setFloat] = useState('');
  const { busy, error, run } = useAction();
  if (loading) return <div className="till-closed"><p>Loading…</p></div>;
  const open = () => run(async () => {
    await api(`/tills/${user.till.id}/open`, { method: 'POST', body: { opening_float: float } });
    onOpened();
  });
  return (
    <div className="till-closed">
      <h1>{user.till?.name} is closed</h1>
      {canOpen ? (
        <div className="open-form">
          <p className="muted">Count the float in the drawer and enter it to open the till.</p>
          <Field label="Opening float (R)">
            <input className="input-big" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} placeholder="0.00" />
          </Field>
          <ErrorNote error={error} />
          <button className="btn btn-primary btn-big" disabled={busy || float === ''} onClick={open}>Open till</button>
        </div>
      ) : (
        <p className="muted">A Manager must open this till before you can sell.</p>
      )}
    </div>
  );
}

function WeighDialog({ product, reading, onClose, onAdd }) {
  const [manual, setManual] = useState('');
  const qty = manual ? Number(manual) : null;
  const price = (w) => R(lineCents(product, w) / 100);
  return (
    <Modal title={`${product.name} · ${R(product.current_price)} / kg`} onClose={onClose}>
      <div className="weigh">
        <div className="weigh-scale">
          <span className="muted">From scale</span>
          <strong className="weigh-value">{reading ? kg(reading.weight) : 'No scale'}</strong>
          {reading && reading.weight > 0 && <span>{price(reading.weight)}</span>}
          <button className="btn btn-primary btn-big" disabled={!reading?.stable || !(reading.weight > 0)}
            onClick={() => onAdd(reading.weight, true)}>
            {reading && !reading.stable ? 'Waiting for stable weight…' : 'Use scale weight'}
          </button>
        </div>
        <div className="weigh-manual">
          <span className="muted">Or type weight (kg)</span>
          <div className="input-big readout">{manual || '0.000'}</div>
          <Keypad decimal onKey={(k) => setManual((v) => applyKey(v, k, { maxLen: 7, decimals: 3 }))} />
          <button className="btn btn-dark btn-big" disabled={!(qty > 0)} onClick={() => onAdd(qty, false)}>
            Add {qty > 0 ? `${kg(qty)} · ${price(qty)}` : ''}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PayDialog({ method, cart, totalCents, onClose, onPaid }) {
  const [tendered, setTendered] = useState('');
  const { busy, error, run } = useAction();
  const total = totalCents / 100;
  const t = Number(tendered || 0);
  const change = t - total;
  const quick = [total, ...[50, 100, 200, 500, 1000].filter((n) => n > total).slice(0, 3)];

  const pay = () => run(async () => {
    const sale = await api('/sales', {
      method: 'POST',
      body: {
        items: cart.map((l) => ({ product_id: l.product.product_id, quantity: l.quantity, weighed_by_scale: l.weighed })),
        payment_method: method,
        cash_tendered: method === 'cash' ? t : undefined,
      },
    });
    onPaid(sale);
  });

  return (
    <Modal title={`${method === 'eft' ? 'EFT' : method[0].toUpperCase() + method.slice(1)} payment`} onClose={busy ? undefined : onClose}>
      <div className="pay">
        <div className="pay-total"><span className="muted">Total</span><strong>{R(total)}</strong></div>
        {method === 'cash' ? (
          <>
            <div className="quick-cash">
              {quick.map((n, i) => (
                <button key={n} className="btn btn-dark" onClick={() => setTendered(String(n.toFixed(2)))}>{i === 0 ? 'Exact' : R(n)}</button>
              ))}
            </div>
            <Field label="Cash received">
              <div className="input-big readout">{tendered ? R(tendered) : 'R0.00'}</div>
            </Field>
            <Keypad decimal onKey={(k) => setTendered((v) => applyKey(v, k, { maxLen: 8, decimals: 2 }))} />
            <div className={`change ${change < 0 ? 'short' : ''}`}>
              {tendered ? (change >= 0 ? <>Change <strong>{R(change)}</strong></> : <>Short by <strong>{R(-change)}</strong></>) : 'Enter the cash received'}
            </div>
          </>
        ) : (
          <p className="pay-note">Take the payment on the {method === 'card' ? 'card machine' : 'banking app'} first. Only confirm once it shows approved.</p>
        )}
        <ErrorNote error={error} />
        <button className="btn btn-primary btn-big" disabled={busy || (method === 'cash' && change < 0) || (method === 'cash' && !tendered)} onClick={pay}>
          {busy ? 'Saving…' : method === 'cash' ? 'Complete sale' : 'Payment approved, complete sale'}
        </button>
      </div>
    </Modal>
  );
}

function ReceiptDialog({ sale, settings, onClose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <Modal title={`Sale #${sale.invoice_number} complete`} onClose={onClose}>
      {sale.payment_method === 'cash' && Number(sale.change_given) > 0 && (
        <div className="change big">Give change <strong>{R(sale.change_given)}</strong></div>
      )}
      <Receipt sale={sale} settings={settings} />
      <div className="modal-actions">
        <button className="btn btn-dark btn-big" onClick={() => window.print()}>Print receipt</button>
        <button ref={ref} className="btn btn-primary btn-big" onClick={onClose}>New sale</button>
      </div>
    </Modal>
  );
}

function RecentSales({ user, settings, onClose, onChanged }) {
  const { data, reload } = useApi('/sales/current-session');
  const [selected, setSelected] = useState(null);
  const [voiding, setVoiding] = useState(false);
  const open = useCallback(async (id) => setSelected(await api(`/sales/${id}`)), []);

  if (selected) {
    return (
      <Modal title={`Sale #${selected.invoice_number}`} onClose={() => setSelected(null)}>
        {selected.status === 'voided' && <div className="error-note">Voided by {selected.voided_by_name}: {selected.void_reason}</div>}
        <Receipt sale={selected} settings={settings} />
        <div className="modal-actions">
          <button className="btn btn-dark btn-big" onClick={() => window.print()}>Reprint</button>
          {selected.status === 'completed' && <button className="btn btn-danger btn-big" onClick={() => setVoiding(true)}>Void sale</button>}
        </div>
        {voiding && (
          <VoidDialog sale={selected} user={user} onClose={() => setVoiding(false)}
            onVoided={(s) => { setVoiding(false); setSelected(s); reload(); onChanged(); }} />
        )}
      </Modal>
    );
  }

  return (
    <Modal title="Sales on this till" onClose={onClose} wide>
      {!data?.length && <Empty>No sales yet on this session.</Empty>}
      <table className="table">
        <thead><tr><th>#</th><th>Time</th><th>By</th><th>Paid</th><th className="num">Total</th><th /></tr></thead>
        <tbody>
          {(data || []).map((s) => (
            <tr key={s.transaction_id} className={s.status === 'voided' ? 'voided' : ''}>
              <td>{s.invoice_number}</td><td>{time(s.created_at)}</td><td>{s.served_by_name}</td>
              <td>{s.payment_method.toUpperCase()}</td><td className="num">{R(s.grand_total)}</td>
              <td><button className="btn btn-small" onClick={() => open(s.transaction_id)}>{s.status === 'voided' ? 'Voided' : 'Open'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

function VoidDialog({ sale, user, onClose, onVoided }) {
  const needsApproval = !user.permissions.includes('void_sale');
  const [reason, setReason] = useState(VOID_REASONS[0]);
  const [other, setOther] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await api(`/sales/${sale.transaction_id}/void`, {
        method: 'POST',
        body: { reason: reason === 'Other' ? other : reason, approver_code: needsApproval ? code : undefined, approver_pin: needsApproval ? pin : undefined },
      });
      onVoided(r);
    });
  };
  return (
    <Modal title={`Void sale #${sale.invoice_number} (${R(sale.grand_total)})`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Reason">
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {VOID_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        {reason === 'Other' && <Field label="Explain"><input value={other} onChange={(e) => setOther(e.target.value)} required /></Field>}
        {needsApproval && (
          <>
            <p className="muted">A Manager or the Owner must approve this.</p>
            <Field label="Manager code"><input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required /></Field>
            <Field label="Manager PIN"><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} required /></Field>
          </>
        )}
        <p className="muted">The sale stays on record as voided, the stock goes back, and the Owner is notified.</p>
        <ErrorNote error={error} />
        <button className="btn btn-danger btn-big" disabled={busy}>{busy ? 'Voiding…' : 'Void sale'}</button>
      </form>
    </Modal>
  );
}
