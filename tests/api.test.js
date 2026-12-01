// End-to-end test of the money, stock and audit rules against a real database.
// Run on a FRESH dev database only:  npm run db:setup -- --reset  then  npm run test:e2e
// Uses the SEED_*_PIN values from .env and a server running on PORT.
import 'dotenv/config';
import assert from 'node:assert/strict';
import pg from 'pg';

const BASE = `http://localhost:${process.env.PORT || 3000}/api`;
let passed = 0;

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name, '\n    ', e.message); process.exitCode = 1; }
}
const login = async (code, pin, till) => (await call('POST', '/auth/login', { employee_code: code, pin, till_id: till })).body;

const info = (await call('GET', '/public/info')).body;
const [till1, till2] = info.tills.map((t) => t.till_id);
const P = { owner: process.env.SEED_OWNER_PIN, mgr: process.env.SEED_MANAGER_PIN, c1: process.env.SEED_CASHIER_PIN, c2: process.env.SEED_CASHIER2_PIN };

console.log('Roles and sign-in');
let cashier, manager, owner, mgrTill;
await test('Cashier cannot sign in to the back office', async () => {
  const r = await call('POST', '/auth/login', { employee_code: '3001', pin: P.c1 });
  assert.equal(r.status, 403);
});
await test('Cashier, Manager and Owner sign in', async () => {
  cashier = (await login('3001', P.c1, till1)).token;
  manager = (await login('2001', P.mgr)).token;
  owner = (await login('1001', P.owner)).token;
  mgrTill = (await login('2001', P.mgr, till1)).token;
  assert.ok(cashier && manager && owner && mgrTill);
});

const products = (await call('GET', '/products', null, owner)).body;
const rump = products.find((p) => p.name === 'Rump Steak');
const biltong = products.find((p) => p.name === 'Biltong 250g');

console.log('Tills and sales');
await test('Cannot sell on a closed till', async () => {
  const r = await call('POST', '/sales', { items: [{ product_id: rump.product_id, quantity: 1 }], payment_method: 'card' }, cashier);
  assert.equal(r.status, 409);
});
await test('Cashier cannot open a till; Manager can', async () => {
  assert.equal((await call('POST', `/tills/${till1}/open`, { opening_float: 500 }, cashier)).status, 403);
  assert.equal((await call('POST', `/tills/${till1}/open`, { opening_float: 500 }, manager)).status, 201);
  assert.equal((await call('POST', `/tills/${till1}/open`, { opening_float: 500 }, manager)).status, 409);
  assert.equal((await call('POST', `/tills/${till2}/open`, { opening_float: 300 }, manager)).status, 201);
});

let sale1;
await test('Weighed + unit sale: totals, VAT and change are exact', async () => {
  const r = await call('POST', '/sales', {
    items: [{ product_id: rump.product_id, quantity: 1.234, weighed_by_scale: true }, { product_id: biltong.product_id, quantity: 2 }],
    payment_method: 'cash', cash_tendered: 600,
  }, cashier);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  sale1 = r.body;
  // 1.234 kg × R189.90 = R234.34 ; 2 × R89.90 = R179.80 ; total R414.14
  assert.equal(sale1.grand_total, 414.14);
  // VAT inside: R30.57 + R23.45 = R54.02
  assert.equal(sale1.vat_total, 54.02);
  assert.equal(sale1.subtotal, 360.12);
  assert.equal(sale1.change_given, 185.86);
  assert.equal(sale1.invoice_number, 1);
});
await test('Prices sent from the screen are ignored (server prices only)', async () => {
  const r = await call('POST', '/sales', {
    items: [{ product_id: biltong.product_id, quantity: 1, unit_price: 0.01, current_price: 0.01 }], payment_method: 'card',
  }, cashier);
  assert.equal(r.status, 201);
  assert.equal(r.body.grand_total, 89.9);
  assert.equal(r.body.invoice_number, 2);
});
await test('Short cash and empty / fractional unit sales are rejected', async () => {
  assert.equal((await call('POST', '/sales', { items: [{ product_id: biltong.product_id, quantity: 1 }], payment_method: 'cash', cash_tendered: 50 }, cashier)).status, 400);
  assert.equal((await call('POST', '/sales', { items: [], payment_method: 'card' }, cashier)).status, 400);
  assert.equal((await call('POST', '/sales', { items: [{ product_id: biltong.product_id, quantity: 1.5 }], payment_method: 'card' }, cashier)).status, 400);
});
await test('Failed sales do not use up invoice numbers', async () => {
  const r = await call('POST', '/sales', { items: [{ product_id: rump.product_id, quantity: 0.5 }], payment_method: 'eft' }, cashier);
  assert.equal(r.body.invoice_number, 3);
});

console.log('Voids');
await test('Cashier needs a Manager PIN to void', async () => {
  assert.equal((await call('POST', `/sales/${sale1.transaction_id}/void`, { reason: 'Customer changed mind' }, cashier)).status, 403);
  assert.equal((await call('POST', `/sales/${sale1.transaction_id}/void`, { reason: 'x', approver_code: '2001', approver_pin: '000000' }, cashier)).status, 401);
  assert.equal((await call('POST', `/sales/${sale1.transaction_id}/void`, { reason: 'x', approver_code: '3002', approver_pin: P.c2 }, cashier)).status, 403);
});
await test('Manager-approved void returns stock and keeps the record', async () => {
  const before = (await call('GET', '/products', null, owner)).body.find((p) => p.name === 'Rump Steak').on_hand;
  const r = await call('POST', `/sales/${sale1.transaction_id}/void`, { reason: 'Customer changed mind', approver_code: '2001', approver_pin: P.mgr }, cashier);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'voided');
  assert.equal(r.body.grand_total, 414.14);
  const after = (await call('GET', '/products', null, owner)).body.find((p) => p.name === 'Rump Steak').on_hand;
  assert.equal(Math.round((after - before) * 1000), 1234);
  assert.equal((await call('POST', `/sales/${sale1.transaction_id}/void`, { reason: 'again' }, manager)).status, 409);
});

console.log('Database refuses tampering (even with the app\'s own login)');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const tamper = async (sql) => { try { await db.query(sql); return 'allowed'; } catch (e) { return e.message; } };
await test('Cannot change a sale amount', async () => {
  assert.match(await tamper('UPDATE transactions SET grand_total = 1 WHERE invoice_number = 2'), /cannot be edited|only be changed/);
});
await test('Cannot un-void a sale', async () => {
  assert.match(await tamper(`UPDATE transactions SET status = 'completed' WHERE invoice_number = 1`), /only be changed/);
});
await test('Cannot delete a sale, line, stock movement or audit entry', async () => {
  for (const t of ['transactions', 'transaction_line_items', 'stock_movements', 'audit_log']) {
    assert.match(await tamper(`DELETE FROM ${t}`), /permission denied|append-only|not allowed/, t);
  }
});
await test('Cannot edit a stock movement or audit entry', async () => {
  assert.match(await tamper('UPDATE stock_movements SET quantity = 999'), /permission denied|append-only/);
  assert.match(await tamper("UPDATE audit_log SET action = 'x'"), /permission denied|append-only/);
});
await db.end();

console.log('Stock, prices, suppliers');
await test('Cashier cannot adjust stock; Manager can, with a reason', async () => {
  const body = { product_id: rump.product_id, direction: 'deduct', quantity: 2.5, reason: 'missing', note: 'Not found at morning count' };
  assert.equal((await call('POST', '/stock/adjust', body, cashier)).status, 403);
  assert.equal((await call('POST', '/stock/adjust', { ...body, reason: undefined }, manager)).status, 400);
  assert.equal((await call('POST', '/stock/adjust', body, manager)).status, 201);
});
await test('Price change needs a reason and is recorded in price history', async () => {
  assert.equal((await call('POST', `/products/${rump.product_id}/price`, { new_price: 199.9 }, manager)).status, 400);
  assert.equal((await call('POST', `/products/${rump.product_id}/price`, { new_price: 199.9, reason: 'Supplier increase' }, manager)).status, 200);
  const h = (await call('GET', `/products/${rump.product_id}/price-history`, null, manager)).body;
  assert.equal(h[0].old_price, 189.9);
  assert.equal(h[0].new_price, 199.9);
  assert.equal(h[0].changed_by_name, 'Manager');
});
let supplierId;
await test('Manager adds a potential partner and receives a delivery', async () => {
  const s = await call('POST', '/suppliers', { name: 'Sample Abattoir', relationship_type: 'potential_partner', phone: '012 000 0000' }, manager);
  assert.equal(s.status, 201);
  supplierId = s.body.supplier_id;
  assert.equal((await call('GET', '/suppliers', null, cashier)).status, 403);
  const d = await call('POST', '/stock/receive', { supplier_id: supplierId, items: [{ product_id: rump.product_id, quantity: 15, unit_cost: 120 }] }, manager);
  assert.equal(d.status, 201);
});

console.log('Cash-up');
await test('Blind cash-up: a R50 short count closes and alerts the Owner', async () => {
  const mgrView = (await call('GET', '/tills', null, manager)).body.find((t) => t.till_id === till1).session;
  assert.equal(mgrView.expected_cash, undefined, 'Manager must not see expected cash before counting');
  const s = (await call('GET', '/tills', null, owner)).body.find((t) => t.till_id === till1).session;
  // Float R500 + cash sales (only the voided one was cash) = R500
  assert.equal(s.expected_cash, 500);
  const r = await call('POST', `/tills/sessions/${s.till_session_id}/close`, { closing_declared: 450 }, manager);
  assert.equal(r.status, 200);
  assert.equal(r.body.variance, -50);
  assert.equal((await call('POST', `/tills/sessions/${s.till_session_id}/close`, { closing_declared: 500 }, manager)).status, 409);
});
await test('No selling or voiding on a cashed-up till', async () => {
  assert.equal((await call('POST', '/sales', { items: [{ product_id: biltong.product_id, quantity: 1 }], payment_method: 'card' }, cashier)).status, 409);
});

console.log('Owner notifications');
await test('Only the Owner can read notifications', async () => {
  assert.equal((await call('GET', '/notifications', null, manager)).status, 403);
  const n = (await call('GET', '/notifications', null, owner)).body;
  const types = new Set(n.items.map((i) => i.type));
  for (const t of ['void', 'stock_adjustment', 'price_change', 'cash_up']) assert.ok(types.has(t), `missing ${t}`);
  assert.ok(n.items.some((i) => i.type === 'cash_up' && i.severity === 'warning' && i.title.includes('SHORT')));
});

console.log('Security');
await test('5 wrong PINs lock the code and alert the Owner; Owner can unlock', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/auth/login', { employee_code: '3002', pin: '0000', till_id: till2 });
  assert.equal((await call('POST', '/auth/login', { employee_code: '3002', pin: P.c2, till_id: till2 })).status, 423);
  const staff = (await call('GET', '/staff', null, owner)).body.find((s) => s.employee_code === '3002');
  assert.equal((await call('PATCH', `/staff/${staff.staff_id}`, { unlock: true }, manager)).status, 403);
  assert.equal((await call('PATCH', `/staff/${staff.staff_id}`, { unlock: true }, owner)).status, 200);
  assert.equal((await call('POST', '/auth/login', { employee_code: '3002', pin: P.c2, till_id: till2 })).status, 200);
});
await test('Weak PINs are refused', async () => {
  const r = await call('POST', '/staff', { full_name: 'Test', employee_code: '3999', role_id: 3, pin: '1234' }, owner);
  assert.equal(r.status, 400);
});
await test('Everything above is in the audit log', async () => {
  const a = (await call('GET', '/audit?limit=500', null, owner)).body;
  const actions = new Set(a.map((x) => x.action));
  for (const x of ['login', 'login_failed', 'sale_voided', 'insert', 'update']) assert.ok(actions.has(x), `missing ${x}`);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ', all good'}`);
