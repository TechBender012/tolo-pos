import express from 'express';
import { q, tx, audit } from '../db.js';
import { requirePerm, verifyApprover, can } from '../auth.js';
import { HttpError, wrap, num, text } from '../http.js';
import { priceLine, priceSale, toRands, toCents } from '../money.js';
import { notifyOwner } from '../notify.js';

export const router = express.Router();

async function openSessionFor(tillId, client = null) {
  const { rows } = await (client || { query: q }).query(
    `SELECT * FROM till_sessions WHERE till_id = $1 AND status = 'open'`, [tillId]);
  return rows[0] || null;
}

// ---- Ring up a sale ----
router.post('/', requirePerm('make_sale'), wrap(async (req, res) => {
  const { tillId, storeId, id: staffId } = req.user;
  if (!tillId) throw new HttpError(400, 'Sales can only be made from a till.');
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw new HttpError(400, 'The sale is empty.');
  if (items.length > 200) throw new HttpError(400, 'Too many lines in one sale.');
  const method = req.body.payment_method;
  if (!['cash', 'card', 'eft'].includes(method)) throw new HttpError(400, 'Choose cash, card or EFT.');

  const sale = await tx(staffId, async (c) => {
    const session = await openSessionFor(tillId, c);
    if (!session) throw new HttpError(409, 'This till is closed. A Manager must open it before selling.');

    // Prices always come from the database, never from the screen.
    const ids = [...new Set(items.map((i) => i.product_id))];
    const { rows: products } = await c.query(
      'SELECT * FROM products WHERE product_id = ANY($1::uuid[]) AND store_id = $2 AND is_active', [ids, storeId]);
    const byId = new Map(products.map((p) => [p.product_id, p]));

    const lines = items.map((i) => {
      const p = byId.get(i.product_id);
      if (!p) throw new HttpError(400, 'A product in this sale is no longer available. Remove it and try again.');
      const qty = p.pricing_type === 'weight'
        ? num(i.quantity, `${p.name} weight`, { min: 0.001, max: 200 })
        : num(i.quantity, `${p.name} quantity`, { min: 1, max: 999, integer: true });
      return { p, qty, weighed: Boolean(i.weighed_by_scale), ...priceLine(p, qty) };
    });
    const { totalCents, vatCents, subtotalCents } = priceSale(lines);
    if (totalCents <= 0) throw new HttpError(400, 'The sale total must be more than R0.');

    let tendered = null, change = null;
    if (method === 'cash') {
      const tenderedCents = toCents(num(req.body.cash_tendered, 'Cash received', { min: 0, max: 1_000_000 }));
      if (tenderedCents < totalCents) throw new HttpError(400, 'Cash received is less than the total.');
      tendered = toRands(tenderedCents);
      change = toRands(tenderedCents - totalCents);
    }

    // Gap-free invoice number: this row stays locked until the sale commits.
    const inv = (await c.query(
      'UPDATE invoice_counter SET last_number = last_number + 1 WHERE store_id = $1 RETURNING last_number',
      [storeId])).rows[0].last_number;

    const t = (await c.query(
      `INSERT INTO transactions (invoice_number, store_id, till_session_id, served_by,
         subtotal, vat_total, grand_total, payment_method, cash_tendered, change_given)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [inv, storeId, session.till_session_id, staffId, toRands(subtotalCents), toRands(vatCents),
       toRands(totalCents), method, tendered, change])).rows[0];

    for (const l of lines) {
      await c.query(
        `INSERT INTO transaction_line_items (transaction_id, product_id, product_name, quantity,
           unit_price, vat_rate, line_total, vat_amount, weighed_by_scale)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [t.transaction_id, l.p.product_id, l.p.name, l.qty, l.p.current_price, l.p.vat_rate,
         toRands(l.lineCents), toRands(l.vatCents), l.weighed]);
      await c.query(
        `INSERT INTO stock_movements (product_id, store_id, movement_type, quantity, transaction_id, performed_by)
         VALUES ($1,$2,'sale',$3,$4,$5)`,
        [l.p.product_id, storeId, l.qty, t.transaction_id, staffId]);
    }
    await c.query('INSERT INTO payments (transaction_id, method, amount) VALUES ($1,$2,$3)',
      [t.transaction_id, method, toRands(totalCents)]);
    return { t, productIds: ids };
  });

  // After the sale is safely saved: low-stock alerts (at most one unread per product).
  const { rows: low } = await q(
    `SELECT p.product_id, p.name, s.on_hand, p.pricing_type FROM products p JOIN stock_on_hand s USING (product_id)
     WHERE p.product_id = ANY($1::uuid[]) AND s.on_hand <= p.low_stock_level
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.ref_id = p.product_id
                       AND n.type = 'low_stock' AND n.read_at IS NULL)`, [sale.productIds]);
  for (const p of low) {
    await notifyOwner({
      storeId, type: 'low_stock', severity: 'info', refId: p.product_id,
      title: `Low stock: ${p.name}`,
      body: `Only ${p.on_hand} ${p.pricing_type === 'weight' ? 'kg' : 'left'} on hand.`,
    });
  }

  res.status(201).json(await saleDetail(sale.t.transaction_id));
}));

// ---- Removing a line before payment is logged (a classic way to hide theft) ----
router.post('/cart-event', requirePerm('make_sale'), wrap(async (req, res) => {
  const action = req.body.action === 'cart_cleared' ? 'cart_cleared' : 'cart_line_removed';
  await audit(null, {
    staffId: req.user.id, action, table: 'tills', recordId: req.user.tillId,
    oldValue: req.body.detail || null, ip: req.ip,
  });
  res.json({ ok: true });
}));

async function saleDetail(id) {
  const { rows } = await q(
    `SELECT t.*, s.full_name AS served_by_name, v.full_name AS voided_by_name, ti.name AS till_name,
            ts.status AS session_status
     FROM transactions t
     JOIN staff s ON s.staff_id = t.served_by
     LEFT JOIN staff v ON v.staff_id = t.voided_by
     JOIN till_sessions ts USING (till_session_id)
     JOIN tills ti ON ti.till_id = ts.till_id
     WHERE t.transaction_id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Sale not found');
  const lines = (await q(
    `SELECT l.*, p.pricing_type FROM transaction_line_items l JOIN products p USING (product_id)
     WHERE l.transaction_id = $1 ORDER BY l.product_name`, [id])).rows;
  return { ...rows[0], lines };
}

// ---- Sales on this till's open session (for reprint / void at the counter) ----
router.get('/current-session', requirePerm('make_sale'), wrap(async (req, res) => {
  if (!req.user.tillId) return res.json([]);
  const session = await openSessionFor(req.user.tillId);
  if (!session) return res.json([]);
  const { rows } = await q(
    `SELECT t.transaction_id, t.invoice_number, t.grand_total, t.payment_method, t.status, t.created_at,
            s.full_name AS served_by_name
     FROM transactions t JOIN staff s ON s.staff_id = t.served_by
     WHERE t.till_session_id = $1 ORDER BY t.invoice_number DESC LIMIT 50`, [session.till_session_id]);
  res.json(rows);
}));

// ---- Sales list for the back office ----
router.get('/', requirePerm('view_reports'), wrap(async (req, res) => {
  const date = req.query.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
  const { rows } = await q(
    `SELECT t.transaction_id, t.invoice_number, t.grand_total, t.vat_total, t.payment_method, t.status,
            t.created_at, s.full_name AS served_by_name, ti.name AS till_name, ts.status AS session_status
     FROM transactions t
     JOIN staff s ON s.staff_id = t.served_by
     JOIN till_sessions ts USING (till_session_id)
     JOIN tills ti ON ti.till_id = ts.till_id
     WHERE t.store_id = $1 AND (t.created_at AT TIME ZONE 'Africa/Johannesburg')::date = $2::date
     ORDER BY t.invoice_number DESC`, [req.user.storeId, date]);
  res.json(rows);
}));

router.get('/:id', requirePerm('make_sale'), wrap(async (req, res) => {
  const sale = await saleDetail(req.params.id);
  // Cashiers can only see sales from their own till.
  if (!can(req.user.role, 'view_reports')) {
    const session = req.user.tillId && (await openSessionFor(req.user.tillId));
    if (!session || session.till_session_id !== sale.till_session_id) throw new HttpError(403, 'Not your till');
  }
  res.json(sale);
}));

// ---- Void: needs a reason, and a Manager/Owner PIN if a Cashier asks ----
router.post('/:id/void', requirePerm('make_sale'), wrap(async (req, res) => {
  const reason = text(req.body.reason, 'Reason', { max: 300 });
  let approver;
  if (can(req.user.role, 'void_sale') && !req.body.approver_code) {
    approver = { staff_id: req.user.id, full_name: req.user.name };
  } else if (!req.body.approver_code) {
    throw new HttpError(403, 'A Manager or the Owner must approve this void with their code and PIN.');
  } else {
    approver = await verifyApprover(req.body.approver_code, req.body.approver_pin, 'void_sale', req.ip);
  }

  const result = await tx(approver.staff_id, async (c) => {
    const t = (await c.query(
      `SELECT t.*, ts.status AS session_status, s.full_name AS served_by_name
       FROM transactions t JOIN till_sessions ts USING (till_session_id)
       JOIN staff s ON s.staff_id = t.served_by
       WHERE t.transaction_id = $1 AND t.store_id = $2 FOR UPDATE OF t`,
      [req.params.id, req.user.storeId])).rows[0];
    if (!t) throw new HttpError(404, 'Sale not found');
    if (t.status === 'voided') throw new HttpError(409, 'This sale is already voided.');
    if (t.session_status !== 'open') {
      throw new HttpError(409, 'This till has already been cashed up. A sale from a closed session needs a refund, not a void.');
    }
    await c.query(
      `UPDATE transactions SET status = 'voided', void_reason = $2, voided_by = $3, voided_at = now()
       WHERE transaction_id = $1`, [t.transaction_id, reason, approver.staff_id]);
    const { rows: lines } = await c.query('SELECT * FROM transaction_line_items WHERE transaction_id = $1', [t.transaction_id]);
    for (const l of lines) {
      await c.query(
        `INSERT INTO stock_movements (product_id, store_id, movement_type, quantity, transaction_id, reason, performed_by)
         VALUES ($1,$2,'void_return',$3,$4,'void',$5)`,
        [l.product_id, t.store_id, l.quantity, t.transaction_id, approver.staff_id]);
    }
    return t;
  });

  const selfApproved = result.served_by === approver.staff_id;
  await notifyOwner({
    storeId: req.user.storeId, type: 'void', severity: 'warning', refId: result.transaction_id,
    title: `Sale #${result.invoice_number} voided (R${Number(result.grand_total).toFixed(2)})`,
    body: `Rung up by ${result.served_by_name}. Approved by ${approver.full_name}${selfApproved ? ' (approved their own sale)' : ''}. Reason: ${reason}`,
  });
  res.json(await saleDetail(result.transaction_id));
}));
