// Back-office routes: suppliers, staff, reports, audit log, notifications, settings.
import express from 'express';
import bcrypt from 'bcryptjs';
import { q, tx, getSettings } from '../db.js';
import { requirePerm, can } from '../auth.js';
import { HttpError, wrap, num, text } from '../http.js';
import { addStream } from '../notify.js';

export const router = express.Router();
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });

// ================= Suppliers & partners =================
function readSupplier(b) {
  const type = ['supplier', 'potential_partner', 'long_term_partner'].includes(b.relationship_type) ? b.relationship_type : 'supplier';
  const opt = (v, n, max = 150) => text(v, n, { required: false, max });
  return {
    name: text(b.name, 'Name', { max: 150 }), relationship_type: type,
    contact_person: opt(b.contact_person, 'Contact person'), phone: opt(b.phone, 'Phone', 30),
    email: opt(b.email, 'Email', 120), address: opt(b.address, 'Address', 300),
    vat_number: opt(b.vat_number, 'VAT number', 30), payment_terms: opt(b.payment_terms, 'Payment terms', 60),
    products_supplied: opt(b.products_supplied, 'Products supplied', 500), notes: opt(b.notes, 'Notes', 1000),
    status: b.status === 'inactive' ? 'inactive' : 'active',
  };
}

router.get('/suppliers', requirePerm('manage_suppliers'), wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT s.*, (SELECT MAX(created_at) FROM stock_movements m WHERE m.supplier_id = s.supplier_id) AS last_delivery
     FROM suppliers s ORDER BY s.status, s.name`);
  res.json(rows);
}));

router.post('/suppliers', requirePerm('manage_suppliers'), wrap(async (req, res) => {
  const s = readSupplier(req.body);
  const cols = Object.keys(s);
  const row = await tx(req.user.id, async (db) => (await db.query(
    `INSERT INTO suppliers (${cols.join(', ')}, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING *`,
    [...cols.map((c) => s[c]), req.user.id])).rows[0]);
  res.status(201).json(row);
}));

router.put('/suppliers/:id', requirePerm('manage_suppliers'), wrap(async (req, res) => {
  const s = readSupplier(req.body);
  const cols = Object.keys(s);
  const row = await tx(req.user.id, async (db) => (await db.query(
    `UPDATE suppliers SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE supplier_id = $1 RETURNING *`,
    [req.params.id, ...cols.map((c) => s[c])])).rows[0]);
  if (!row) throw new HttpError(404, 'Supplier not found');
  res.json(row);
}));

// ================= Staff (Owner only) =================
function checkPinRule(rawPin, role) {
  const pin = String(rawPin ?? '');
  const min = role === 3 ? 4 : 6; // Owner and Manager can sign in remotely, so longer PINs
  if (!new RegExp(`^\\d{${min},8}$`).test(pin)) {
    throw new HttpError(400, `PIN must be ${min} to 8 digits for this role`);
  }
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    throw new HttpError(400, 'That PIN is too easy to guess');
  }
}

router.get('/staff', requirePerm('manage_staff'), wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT s.staff_id, s.full_name, s.employee_code, s.role_id, r.role_name, s.is_active, s.locked_until, s.created_at,
       (SELECT MAX(created_at) FROM audit_log a WHERE a.staff_id = s.staff_id AND a.action = 'login') AS last_login
     FROM staff s JOIN roles r USING (role_id) ORDER BY s.is_active DESC, s.role_id, s.full_name`);
  res.json(rows);
}));

router.post('/staff', requirePerm('manage_staff'), wrap(async (req, res) => {
  const role = num(req.body.role_id, 'Role', { min: 1, max: 3, integer: true });
  const name = text(req.body.full_name, 'Name', { max: 120 });
  const code = text(req.body.employee_code, 'Employee code', { max: 20 });
  if (!/^\d{3,8}$/.test(code)) throw new HttpError(400, 'Employee code must be 3 to 8 digits');
  checkPinRule(req.body.pin, role);
  const hash = await bcrypt.hash(String(req.body.pin), 10);
  const row = await tx(req.user.id, async (db) => (await db.query(
    `INSERT INTO staff (role_id, store_id, full_name, employee_code, pin_hash)
     VALUES ($1, $2, $3, $4, $5) RETURNING staff_id, full_name, employee_code, role_id`,
    [role, role === 1 ? null : req.user.storeId, name, code, hash])).rows[0]);
  res.status(201).json(row);
}));

router.patch('/staff/:id', requirePerm('manage_staff'), wrap(async (req, res) => {
  if (req.params.id === req.user.id && req.body.is_active === false) throw new HttpError(400, 'You cannot deactivate yourself');
  const row = await tx(req.user.id, async (db) => {
    const s = (await db.query('SELECT * FROM staff WHERE staff_id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!s) throw new HttpError(404, 'Staff member not found');
    if ('pin' in req.body) {
      checkPinRule(req.body.pin, s.role_id);
      await db.query('UPDATE staff SET pin_hash = $2, failed_attempts = 0, locked_until = NULL WHERE staff_id = $1',
        [s.staff_id, await bcrypt.hash(String(req.body.pin), 10)]);
    }
    if (req.body.unlock) await db.query('UPDATE staff SET failed_attempts = 0, locked_until = NULL WHERE staff_id = $1', [s.staff_id]);
    if ('is_active' in req.body) await db.query('UPDATE staff SET is_active = $2 WHERE staff_id = $1', [s.staff_id, Boolean(req.body.is_active)]);
    if ('full_name' in req.body) await db.query('UPDATE staff SET full_name = $2 WHERE staff_id = $1', [s.staff_id, text(req.body.full_name, 'Name')]);
    return (await db.query('SELECT staff_id, full_name, employee_code, role_id, is_active FROM staff WHERE staff_id = $1', [s.staff_id])).rows[0];
  }, { reason: req.body.pin ? 'PIN reset by Owner' : null });
  res.json(row);
}));

// ================= Reports =================
router.get('/reports/day', requirePerm('view_reports'), wrap(async (req, res) => {
  const date = req.query.date || today();
  const args = [req.user.storeId, date];
  const where = `t.store_id = $1 AND (t.created_at AT TIME ZONE 'Africa/Johannesburg')::date = $2::date`;
  const totals = (await q(
    `SELECT COUNT(*) FILTER (WHERE status = 'completed') AS sales_count,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed'), 0) AS gross,
       COALESCE(SUM(vat_total) FILTER (WHERE status = 'completed'), 0) AS vat,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'cash'), 0) AS cash,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'card'), 0) AS card,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'eft'), 0) AS eft,
       COUNT(*) FILTER (WHERE status = 'voided') AS void_count,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'voided'), 0) AS void_total
     FROM transactions t WHERE ${where}`, args)).rows[0];
  const byTill = (await q(
    `SELECT ti.name, COUNT(*) AS sales_count, COALESCE(SUM(t.grand_total), 0) AS total
     FROM transactions t JOIN till_sessions ts USING (till_session_id) JOIN tills ti ON ti.till_id = ts.till_id
     WHERE ${where} AND t.status = 'completed' GROUP BY ti.name ORDER BY ti.name`, args)).rows;
  const top = (await q(
    `SELECT l.product_name AS name, SUM(l.quantity) AS quantity, SUM(l.line_total) AS total, MIN(p.pricing_type) AS pricing_type
     FROM transactions t JOIN transaction_line_items l USING (transaction_id) JOIN products p USING (product_id)
     WHERE ${where} AND t.status = 'completed' GROUP BY l.product_name ORDER BY total DESC LIMIT 8`, args)).rows;
  const byHour = (await q(
    `SELECT EXTRACT(hour FROM t.created_at AT TIME ZONE 'Africa/Johannesburg')::int AS hour, SUM(t.grand_total) AS total
     FROM transactions t WHERE ${where} AND t.status = 'completed' GROUP BY 1 ORDER BY 1`, args)).rows;
  const low = (await q(
    `SELECT p.name, p.pricing_type, s.on_hand, p.low_stock_level FROM products p JOIN stock_on_hand s USING (product_id)
     WHERE p.store_id = $1 AND p.is_active AND s.on_hand <= p.low_stock_level ORDER BY s.on_hand`, [req.user.storeId])).rows;
  res.json({
    date, ...totals, sales_count: Number(totals.sales_count), void_count: Number(totals.void_count),
    by_till: byTill, top_products: top, by_hour: byHour, low_stock: low,
  });
}));

// ================= Audit log =================
router.get('/audit', requirePerm('view_audit'), wrap(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  const { rows } = await q(
    `SELECT a.*, s.full_name AS staff_name FROM audit_log a LEFT JOIN staff s USING (staff_id)
     WHERE ($1::text IS NULL OR a.action = $1)
       AND ($2::date IS NULL OR (a.created_at AT TIME ZONE 'Africa/Johannesburg')::date = $2::date)
     ORDER BY a.audit_id DESC LIMIT $3`,
    [req.query.action || null, req.query.date || null, limit]);
  res.json(rows);
}));

// ================= Notifications (Owner only) =================
const ownerOnly = requirePerm('receive_notifications');

router.get('/notifications', ownerOnly, wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT * FROM notifications WHERE ($1 = false OR read_at IS NULL) ORDER BY created_at DESC LIMIT 100`,
    [req.query.unread === '1']);
  const unread = (await q('SELECT COUNT(*)::int AS n FROM notifications WHERE read_at IS NULL')).rows[0].n;
  res.json({ items: rows, unread });
}));

router.post('/notifications/read', ownerOnly, wrap(async (req, res) => {
  if (req.body.id) await q('UPDATE notifications SET read_at = now() WHERE notification_id = $1 AND read_at IS NULL', [req.body.id]);
  else await q('UPDATE notifications SET read_at = now() WHERE read_at IS NULL');
  res.json({ ok: true });
}));

router.get('/notifications/stream', ownerOnly, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('event: ready\ndata: {}\n\n');
  addStream(res, req.user.id);
});

// ================= Settings =================
const EDITABLE = ['store_name', 'store_address', 'vat_number', 'receipt_footer', 'variance_alert_rands', 'large_adjustment_rands'];

router.get('/settings', wrap(async (req, res) => res.json(await getSettings())));

router.put('/settings', requirePerm('manage_settings'), wrap(async (req, res) => {
  const changes = Object.entries(req.body).filter(([k]) => EDITABLE.includes(k));
  for (const [k, v] of changes) {
    if (k.endsWith('_rands')) num(v, k.replace(/_/g, ' '), { min: 0, max: 100000 });
    else text(v, k.replace(/_/g, ' '), { required: k === 'store_name', max: 300 });
  }
  await tx(req.user.id, async (db) => {
    for (const [k, v] of changes) {
      await db.query(`INSERT INTO settings (key, value) VALUES ($1, $2)
                      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
                      WHERE settings.value IS DISTINCT FROM EXCLUDED.value`, [k, String(v ?? '')]);
    }
  });
  res.json(await getSettings());
}));

router.get('/me', (req, res) => res.json({ ...req.user, permissions: undefined, can_notify: can(req.user.role, 'receive_notifications') }));
