import express from 'express';
import { q, tx, getSettings } from '../db.js';
import { requirePerm } from '../auth.js';
import { HttpError, wrap, num, text } from '../http.js';
import { notifyOwner } from '../notify.js';

export const router = express.Router();

const ADD_REASONS = ['count_correction', 'returned_by_customer', 'found'];
const DEDUCT_REASONS = ['missing', 'wastage', 'spoilage', 'count_correction', 'staff_meal'];

async function loadProduct(db, id, storeId) {
  const p = (await db.query('SELECT * FROM products WHERE product_id = $1 AND store_id = $2', [id, storeId])).rows[0];
  if (!p) throw new HttpError(404, 'Product not found');
  return p;
}

const qty = (p, v) => (p.pricing_type === 'weight'
  ? num(v, 'Quantity (kg)', { min: 0.001, max: 10000 })
  : num(v, 'Quantity', { min: 1, max: 100000, integer: true }));

// ---- Manager adds or deducts stock (missing, wastage, count corrections) ----
router.post('/adjust', requirePerm('adjust_stock'), wrap(async (req, res) => {
  const direction = req.body.direction;
  if (!['add', 'deduct'].includes(direction)) throw new HttpError(400, 'Choose add or deduct');
  const reason = req.body.reason;
  if (!(direction === 'add' ? ADD_REASONS : DEDUCT_REASONS).includes(reason)) throw new HttpError(400, 'Choose a reason');
  const note = text(req.body.note, 'Note', { required: reason === 'missing' || reason === 'count_correction', max: 300 });

  const { p, quantity } = await tx(req.user.id, async (db) => {
    const p = await loadProduct(db, req.body.product_id, req.user.storeId);
    const quantity = qty(p, req.body.quantity);
    await db.query(
      `INSERT INTO stock_movements (product_id, store_id, movement_type, quantity, reason, note, performed_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [p.product_id, req.user.storeId, direction === 'add' ? 'adjust_add' : 'adjust_deduct', quantity, reason, note, req.user.id]);
    return { p, quantity };
  });

  const value = quantity * Number(p.current_price);
  const big = value >= Number((await getSettings()).large_adjustment_rands || 200);
  const unit = p.pricing_type === 'weight' ? 'kg' : 'units';
  await notifyOwner({
    storeId: req.user.storeId, type: 'stock_adjustment', refId: p.product_id,
    severity: direction === 'deduct' && big ? 'warning' : 'info',
    title: `Stock ${direction === 'add' ? 'added' : 'deducted'}: ${quantity} ${unit} ${p.name} (≈R${value.toFixed(2)})`,
    body: `By ${req.user.name}. Reason: ${reason.replace(/_/g, ' ')}${note ? `. Note: ${note}` : ''}`,
  });
  res.status(201).json({ ok: true });
}));

// ---- Delivery from a supplier ----
router.post('/receive', requirePerm('receive_stock'), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw new HttpError(400, 'Add at least one product to the delivery');
  const note = text(req.body.note, 'Note', { required: false, max: 300 });
  const count = await tx(req.user.id, async (db) => {
    const sup = (await db.query("SELECT * FROM suppliers WHERE supplier_id = $1 AND status = 'active'", [req.body.supplier_id])).rows[0];
    if (!sup) throw new HttpError(400, 'Choose an active supplier');
    for (const i of items) {
      const p = await loadProduct(db, i.product_id, req.user.storeId);
      const cost = i.unit_cost === '' || i.unit_cost == null ? null : num(i.unit_cost, 'Cost price', { min: 0 });
      await db.query(
        `INSERT INTO stock_movements (product_id, store_id, movement_type, quantity, unit_cost, supplier_id, note, performed_by)
         VALUES ($1,$2,'receipt',$3,$4,$5,$6,$7)`,
        [p.product_id, req.user.storeId, qty(p, i.quantity), cost, sup.supplier_id, note, req.user.id]);
    }
    return items.length;
  });
  res.status(201).json({ ok: true, lines: count });
}));

router.get('/movements', requirePerm('view_reports'), wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT m.*, p.name AS product_name, p.pricing_type, s.full_name AS performed_by_name, sup.name AS supplier_name
     FROM stock_movements m JOIN products p USING (product_id)
     JOIN staff s ON s.staff_id = m.performed_by
     LEFT JOIN suppliers sup USING (supplier_id)
     WHERE m.store_id = $1 AND ($2::uuid IS NULL OR m.product_id = $2::uuid)
       -- By default hide individual sale movements so adjustments and deliveries stand out.
       AND ($3 OR m.movement_type <> 'sale')
     ORDER BY m.created_at DESC LIMIT 200`,
    [req.user.storeId, req.query.product_id || null, req.query.include_sales === '1']);
  res.json(rows);
}));

router.get('/reasons', (req, res) => res.json({ add: ADD_REASONS, deduct: DEDUCT_REASONS }));
