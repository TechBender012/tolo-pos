import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { q, audit } from './db.js';
import { notifyOwner } from './notify.js';
import { HttpError, wrap } from './http.js';

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

let permissions = new Map(); // role_id -> Set(permission)
export async function loadPermissions() {
  const { rows } = await q('SELECT role_id, permission FROM role_permissions');
  permissions = new Map();
  for (const r of rows) {
    if (!permissions.has(r.role_id)) permissions.set(r.role_id, new Set());
    permissions.get(r.role_id).add(r.permission);
  }
}
export const can = (roleId, perm) => permissions.get(roleId)?.has(perm) ?? false;
export const permsFor = (roleId) => [...(permissions.get(roleId) || [])];

/** Check an employee code + PIN. Handles lockout. Returns the staff row. */
async function checkPin(code, pin, ip) {
  const { rows } = await q(
    `SELECT s.*, r.role_name FROM staff s JOIN roles r USING (role_id)
     WHERE s.employee_code = $1`, [String(code || '').trim()]);
  const staff = rows[0];
  if (!staff || !staff.is_active) {
    await audit(null, { action: 'login_failed', reason: `Unknown or inactive code ${code}`, ip });
    throw new HttpError(401, 'Wrong employee code or PIN');
  }
  if (staff.locked_until && new Date(staff.locked_until) > new Date()) {
    throw new HttpError(423, 'Too many wrong PINs. This code is locked for a few minutes. Ask the Owner to unlock it.');
  }
  const ok = await bcrypt.compare(String(pin || ''), staff.pin_hash);
  if (!ok) {
    const attempts = staff.failed_attempts + 1;
    const lock = attempts >= MAX_ATTEMPTS;
    await q(`UPDATE staff SET failed_attempts = $2,
             locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) ELSE locked_until END
             WHERE staff_id = $1`, [staff.staff_id, lock ? 0 : attempts, lock, LOCK_MINUTES]);
    await audit(null, { staffId: staff.staff_id, action: 'login_failed', table: 'staff', recordId: staff.staff_id, ip });
    if (lock) {
      await notifyOwner({
        storeId: staff.store_id, type: 'security', severity: 'warning',
        title: `${staff.full_name}'s code was locked`,
        body: `${MAX_ATTEMPTS} wrong PINs in a row for code ${staff.employee_code}. Locked for ${LOCK_MINUTES} minutes.`,
        refId: staff.staff_id,
      });
    }
    throw new HttpError(401, 'Wrong employee code or PIN');
  }
  if (staff.failed_attempts > 0 || staff.locked_until) {
    await q('UPDATE staff SET failed_attempts = 0, locked_until = NULL WHERE staff_id = $1', [staff.staff_id]);
  }
  return staff;
}

/** A Manager or Owner authorising something at the till (e.g. a void). */
export async function verifyApprover(code, pin, perm, ip) {
  const staff = await checkPin(code, pin, ip);
  if (!can(staff.role_id, perm)) throw new HttpError(403, 'That person is not allowed to approve this');
  return staff;
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token; // query only for SSE
  if (!token) return next(new HttpError(401, 'Please sign in'));
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return next(new HttpError(401, 'Your session has expired. Please sign in again.'));
  }
  // Re-check on every request, so a deactivated person is locked out immediately.
  q('SELECT staff_id, role_id, store_id, full_name, is_active FROM staff WHERE staff_id = $1', [claims.sid])
    .then(({ rows }) => {
      const s = rows[0];
      if (!s || !s.is_active) throw new HttpError(401, 'This account is no longer active');
      req.user = {
        id: s.staff_id, role: s.role_id, name: s.full_name,
        storeId: s.store_id || claims.store, tillId: claims.till || null,
      };
      next();
    })
    .catch(next);
}

export const requirePerm = (perm) => (req, res, next) =>
  can(req.user.role, perm) ? next() : next(new HttpError(403, 'You do not have access to this'));

export const router = express.Router();

router.post('/login', wrap(async (req, res) => {
  const { employee_code, pin, till_id } = req.body;
  const staff = await checkPin(employee_code, pin, req.ip);

  let till = null;
  if (till_id) {
    const { rows } = await q('SELECT till_id, name, store_id FROM tills WHERE till_id = $1 AND is_active', [till_id]);
    till = rows[0];
    if (!till) throw new HttpError(400, 'This device is set to a till that no longer exists. Set the device up again.');
  } else if (staff.role_id === 3) {
    throw new HttpError(403, 'Cashiers sign in at a till, not the back office.');
  }

  // The Owner is company-wide; use the till's store, or the first store.
  let storeId = staff.store_id || till?.store_id;
  if (!storeId) storeId = (await q('SELECT store_id FROM stores WHERE is_active ORDER BY created_at LIMIT 1')).rows[0]?.store_id;

  const token = jwt.sign(
    { sid: staff.staff_id, store: storeId, till: till?.till_id || null },
    process.env.JWT_SECRET,
    { expiresIn: till ? '14h' : '8h' }
  );
  await audit(null, {
    staffId: staff.staff_id, action: 'login', table: 'staff', recordId: staff.staff_id,
    newValue: { device: till ? till.name : 'back office' }, ip: req.ip,
  });
  res.json({
    token,
    user: {
      id: staff.staff_id, name: staff.full_name, role: staff.role_id, role_name: staff.role_name,
      permissions: permsFor(staff.role_id), till: till ? { id: till.till_id, name: till.name } : null,
    },
  });
}));
