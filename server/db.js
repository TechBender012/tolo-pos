import pg from 'pg';

// NUMERIC comes back as a string by default; turn it into a number for the UI.
// Money maths is still done in whole cents in money.js, never on these floats.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
// BIGINT (invoice numbers, counts) — safe as a JS number at a butcher's volumes.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

export const q = (text, params) => pool.query(text, params);

/**
 * Run fn inside a database transaction, telling the triggers who is acting.
 * Everything in fn commits together or not at all.
 */
export async function tx(staffId, fn, { reason } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.staff_id', $1, true), set_config('app.reason', $2, true)",
      [staffId || '', reason || '']
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getSettings() {
  const { rows } = await q('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function audit(client, { staffId, action, table, recordId, oldValue, newValue, reason, ip }) {
  await (client || pool).query(
    `INSERT INTO audit_log (staff_id, action, table_name, record_id, old_value, new_value, reason, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [staffId || null, action, table || null, recordId || null,
     oldValue ? JSON.stringify(oldValue) : null, newValue ? JSON.stringify(newValue) : null,
     reason || null, ip || null]
  );
}
