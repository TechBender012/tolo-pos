import express from 'express';
import { q, tx } from '../db.js';
import { requirePerm } from '../auth.js';
import { HttpError, wrap, num, text } from '../http.js';
import { notifyOwner } from '../notify.js';

export const router = express.Router();

router.get('/categories', wrap(async (req, res) => {
  res.json((await q('SELECT * FROM product_categories ORDER BY sort_order, name')).rows);
}));

router.post('/categories', requirePerm('manage_products'), wrap(async (req, res) => {
  const name = text(req.body.name, 'Category name', { max: 60 });
  const c = await tx(req.user.id, async (db) => (await db.query(
    `INSERT INTO product_categories (name, sort_order)
     VALUES ($1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM product_categories)) RETURNING *`, [name])).rows[0]);
  res.status(201).json(c);
}));

// Products with stock on hand. ?all=1 includes inactive ones (back office).
router.get('/', wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT p.*, c.name AS category_name, c.sort_order, s.on_hand
     FROM products p LEFT JOIN product_categories c USING (category_id)
     JOIN stock_on_hand s USING (product_id)
     WHERE p.store_id = $1 AND ($2 OR p.is_active)
     ORDER BY c.sort_order, p.name`, [req.user.storeId, req.query.all === '1']);
  res.json(rows);
}));

function readProduct(body) {
  return {
    name: text(body.name, 'Name', { max: 120 }),
    sku: text(body.sku, 'Code (SKU)', { max: 30 }),
    category_id: body.category_id || null,
    pricing_type: body.pricing_type === 'unit' ? 'unit' : 'weight',
    current_price: num(body.current_price, 'Price', { min: 0, max: 100000 }),
    vat_rate: num(body.vat_rate ?? 15, 'VAT rate', { min: 0, max: 100 }),
    low_stock_level: num(body.low_stock_level ?? 0, 'Low-stock level', { min: 0, max: 100000 }),
  };
}

router.post('/', requirePerm('manage_products'), wrap(async (req, res) => {
  const p = readProduct(req.body);
  const row = await tx(req.user.id, async (db) => (await db.query(
    `INSERT INTO products (store_id, category_id, sku, name, pricing_type, current_price, vat_rate, low_stock_level)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.storeId, p.category_id, p.sku, p.name, p.pricing_type, p.current_price, p.vat_rate, p.low_stock_level])).rows[0]);
  res.status(201).json(row);
}));

// Edit details. Price has its own endpoint because it needs a reason and alerts the Owner.
router.patch('/:id', requirePerm('manage_products'), wrap(async (req, res) => {
  const fields = {};
  if ('name' in req.body) fields.name = text(req.body.name, 'Name', { max: 120 });
  if ('category_id' in req.body) fields.category_id = req.body.category_id || null;
  if ('low_stock_level' in req.body) fields.low_stock_level = num(req.body.low_stock_level, 'Low-stock level', { min: 0 });
  if ('vat_rate' in req.body) fields.vat_rate = num(req.body.vat_rate, 'VAT rate', { min: 0, max: 100 });
  if ('is_active' in req.body) fields.is_active = Boolean(req.body.is_active);
  const keys = Object.keys(fields);
  if (!keys.length) throw new HttpError(400, 'Nothing to change');
  const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(', ');
  const row = await tx(req.user.id, async (db) => (await db.query(
    `UPDATE products SET ${sets} WHERE product_id = $1 AND store_id = $2 RETURNING *`,
    [req.params.id, req.user.storeId, ...keys.map((k) => fields[k])])).rows[0]);
  if (!row) throw new HttpError(404, 'Product not found');
  res.json(row);
}));

router.post('/:id/price', requirePerm('edit_price'), wrap(async (req, res) => {
  const price = num(req.body.new_price, 'New price', { min: 0, max: 100000 });
  const reason = text(req.body.reason, 'Reason for the price change', { max: 300 });
  const { before, after } = await tx(req.user.id, async (db) => {
    const before = (await db.query('SELECT * FROM products WHERE product_id = $1 AND store_id = $2 FOR UPDATE',
      [req.params.id, req.user.storeId])).rows[0];
    if (!before) throw new HttpError(404, 'Product not found');
    if (Number(before.current_price) === price) throw new HttpError(400, 'That is already the price.');
    const after = (await db.query('UPDATE products SET current_price = $2 WHERE product_id = $1 RETURNING *',
      [req.params.id, price])).rows[0];
    return { before, after };
  }, { reason });
  const unit = after.pricing_type === 'weight' ? '/kg' : ' each';
  const pct = before.current_price > 0 ? ((price - before.current_price) / before.current_price) * 100 : 0;
  await notifyOwner({
    storeId: req.user.storeId, type: 'price_change', severity: pct <= -10 ? 'warning' : 'info', refId: after.product_id,
    title: `Price changed: ${after.name} R${Number(before.current_price).toFixed(2)} → R${price.toFixed(2)}${unit}`,
    body: `By ${req.user.name} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%). Reason: ${reason}`,
  });
  res.json(after);
}));

router.get('/:id/price-history', requirePerm('view_audit'), wrap(async (req, res) => {
  const { rows } = await q(
    `SELECT ph.*, s.full_name AS changed_by_name FROM price_history ph
     LEFT JOIN staff s ON s.staff_id = ph.changed_by WHERE ph.product_id = $1 ORDER BY ph.changed_at DESC`,
    [req.params.id]);
  res.json(rows);
}));
