import express from 'express';
import { q, tx, getSettings } from '../db.js';
import { requirePerm, can } from '../auth.js';
import { HttpError, wrap, num, text } from '../http.js';
import { toCents, toRands } from '../money.js';
import { notifyOwner } from '../notify.js';

export const router = express.Router();

export async function sessionSummary(sessionId, client = null) {
  const db = client || { query: q };
  const s = (await db.query(
    `SELECT ts.*, t.name AS till_name, o.full_name AS opened_by_name, c.full_name AS closed_by_name
     FROM till_sessions ts JOIN tills t USING (till_id)
     JOIN staff o ON o.staff_id = ts.opened_by
     LEFT JOIN staff c ON c.staff_id = ts.closed_by
     WHERE ts.till_session_id = $1`, [sessionId])).rows[0];
  if (!s) throw new HttpError(404, 'Till session not found');
  const m = (await db.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'completed')                                    AS sales_count,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed'), 0)               AS total,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'cash'), 0) AS cash,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'card'), 0) AS card,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'eft'), 0)  AS eft,
       COUNT(*) FILTER (WHERE status = 'voided')                                       AS void_count,
       COALESCE(SUM(grand_total) FILTER (WHERE status = 'voided'), 0)                  AS void_total
     FROM transactions WHERE till_session_id = $1`, [sessionId])).rows[0];
  const expectedCash = toRands(toCents(s.opening_float) + toCents(m.cash));
  return { ...s, ...m, sales_count: Number(m.sales_count), void_count: Number(m.void_count), expected_cash: expectedCash };
}

// Blind cash-up: only the Owner sees the expected cash on a till that is still open.
function redact(summary, user) {
  if (!summary || summary.status !== 'open' || can(user.role, 'receive_notifications')) return summary;
  const { expected_cash, cash, ...rest } = summary;
  return rest;
}

// ---- All tills with their current state ----
router.get('/', wrap(async (req, res) => {
  const { rows: tills } = await q(
    `SELECT t.till_id, t.name, ts.till_session_id
     FROM tills t LEFT JOIN till_sessions ts ON ts.till_id = t.till_id AND ts.status = 'open'
     WHERE t.store_id = $1 AND t.is_active ORDER BY t.name`, [req.user.storeId]);
  const out = [];
  for (const t of tills) {
    out.push({ till_id: t.till_id, name: t.name, session: t.till_session_id ? redact(await sessionSummary(t.till_session_id), req.user) : null });
  }
  res.json(out);
}));

// ---- The till this device is signed in to ----
router.get('/current', wrap(async (req, res) => {
  if (!req.user.tillId) return res.json({ session: null });
  const { rows } = await q(
    "SELECT till_session_id FROM till_sessions WHERE till_id = $1 AND status = 'open'", [req.user.tillId]);
  res.json({ session: rows[0] ? redact(await sessionSummary(rows[0].till_session_id), req.user) : null });
}));

router.post('/:tillId/open', requirePerm('open_close_till'), wrap(async (req, res) => {
  const float = num(req.body.opening_float, 'Opening float', { min: 0, max: 100000 });
  const { rows } = await q('SELECT * FROM tills WHERE till_id = $1 AND store_id = $2 AND is_active',
    [req.params.tillId, req.user.storeId]);
  if (!rows[0]) throw new HttpError(404, 'Till not found');
  const session = await tx(req.user.id, async (c) => {
    try {
      return (await c.query(
        `INSERT INTO till_sessions (till_id, store_id, opened_by, opening_float)
         VALUES ($1,$2,$3,$4) RETURNING *`, [req.params.tillId, req.user.storeId, req.user.id, float])).rows[0];
    } catch (e) {
      if (e.code === '23505') throw new HttpError(409, `${rows[0].name} is already open.`);
      throw e;
    }
  });
  res.status(201).json(redact(await sessionSummary(session.till_session_id), req.user));
}));

router.get('/sessions/:id/summary', requirePerm('open_close_till'), wrap(async (req, res) => {
  res.json(redact(await sessionSummary(req.params.id), req.user));
}));

// ---- Cash-up ----
router.post('/sessions/:id/close', requirePerm('open_close_till'), wrap(async (req, res) => {
  const declared = num(req.body.closing_declared, 'Cash counted', { min: 0, max: 10_000_000 });
  const note = text(req.body.note, 'Note', { required: false, max: 500 });
  const settings = await getSettings();
  const alertAt = Number(settings.variance_alert_rands || 20);

  const summary = await tx(req.user.id, async (c) => {
    const s = (await c.query(
      'SELECT * FROM till_sessions WHERE till_session_id = $1 AND store_id = $2 FOR UPDATE',
      [req.params.id, req.user.storeId])).rows[0];
    if (!s) throw new HttpError(404, 'Till session not found');
    if (s.status !== 'open') throw new HttpError(409, 'This till has already been cashed up.');
    // Blind cash-up: the counter never sees the expected figure before closing,
    // so we don't reject a short count (that would reveal the target). The Owner
    // is alerted about any difference above the threshold instead.
    const before = await sessionSummary(s.till_session_id, c);
    await c.query(
      `UPDATE till_sessions SET status = 'closed', closed_by = $2, closed_at = now(),
         closing_declared = $3, closing_system = $4, close_note = $5
       WHERE till_session_id = $1`, [s.till_session_id, req.user.id, declared, before.expected_cash, note]);
    return sessionSummary(s.till_session_id, c);
  });

  const v = Number(summary.variance);
  const out = Math.abs(v) > alertAt;
  await notifyOwner({
    storeId: req.user.storeId, type: 'cash_up', severity: out ? 'warning' : 'info', refId: summary.till_session_id,
    title: out
      ? `${summary.till_name} cash ${v < 0 ? 'SHORT' : 'over'} by R${Math.abs(v).toFixed(2)}`
      : `${summary.till_name} cashed up: R${Number(summary.total).toFixed(2)} takings`,
    body: `Closed by ${req.user.name}. Sales: ${summary.sales_count}, total R${Number(summary.total).toFixed(2)} ` +
      `(cash R${Number(summary.cash).toFixed(2)}, card R${Number(summary.card).toFixed(2)}, EFT R${Number(summary.eft).toFixed(2)}). ` +
      `Voids: ${summary.void_count}. Expected cash R${Number(summary.expected_cash).toFixed(2)}, counted R${declared.toFixed(2)}.` +
      (note ? ` Note: ${note}` : ''),
  });
  res.json(summary);
}));

// ---- Session history ----
router.get('/sessions', requirePerm('view_reports'), wrap(async (req, res) => {
  const date = req.query.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
  const { rows } = await q(
    `SELECT till_session_id FROM till_sessions
     WHERE store_id = $1 AND (opened_at AT TIME ZONE 'Africa/Johannesburg')::date = $2::date
     ORDER BY opened_at DESC`, [req.user.storeId, date]);
  const out = [];
  for (const r of rows) out.push(redact(await sessionSummary(r.till_session_id), req.user));
  res.json(out);
}));
