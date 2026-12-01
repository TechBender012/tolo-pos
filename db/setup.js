// One-time database setup: schema, locked-down app user, starter data.
//   npm run db:setup            first install
//   npm run db:setup -- --reset DEV ONLY: wipes everything and starts again
import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcryptjs';

const admin = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
const reset = process.argv.includes('--reset');
const dir = new URL('.', import.meta.url);

const randomPin = (len) => Array.from({ length: len }, () => crypto.randomInt(10)).join('');

async function main() {
  if (!process.env.APP_DB_PASSWORD) throw new Error('Set APP_DB_PASSWORD in .env first');
  await admin.connect();

  const { rows } = await admin.query("SELECT to_regclass('public.transactions') AS t");
  if (rows[0].t && !reset) {
    console.log('Database already set up. Nothing changed. (Use --reset only on a dev machine.)');
    return;
  }
  if (reset) {
    if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset in production');
    console.log('Resetting database (dev)...');
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }

  await admin.query(fs.readFileSync(new URL('schema.sql', dir), 'utf8'));
  await admin.query(fs.readFileSync(new URL('app_role.sql', dir), 'utf8'));
  await admin.query(`ALTER ROLE tolo_app PASSWORD ${pg.escapeLiteral(process.env.APP_DB_PASSWORD)}`);
  console.log('Schema, triggers and app user created.');

  await seed();
}

async function seed() {
  const storeName = process.env.STORE_NAME || 'Tolo Butcher';
  await admin.query('BEGIN');
  const store = (await admin.query(
    'INSERT INTO stores (name) VALUES ($1) RETURNING store_id', [storeName])).rows[0].store_id;
  await admin.query('INSERT INTO invoice_counter (store_id) VALUES ($1)', [store]);
  for (const t of ['Till 1', 'Till 2']) {
    await admin.query('INSERT INTO tills (store_id, name) VALUES ($1, $2)', [store, t]);
  }

  const settings = {
    store_name: storeName,
    vat_number: '',
    store_address: '',
    receipt_footer: 'Thank you for supporting local!',
    variance_alert_rands: '20',     // Owner is alerted if cash-up is out by more than this
    large_adjustment_rands: '200',  // stock adjustments above this value are flagged as warnings
  };
  for (const [k, v] of Object.entries(settings)) {
    await admin.query('INSERT INTO settings (key, value) VALUES ($1, $2)', [k, v]);
  }

  // Starter staff. PINs are random and printed ONCE. Change them on first use.
  const people = [
    { role: 1, name: 'Owner',     code: '1001', pin: process.env.SEED_OWNER_PIN   || randomPin(6) },
    { role: 2, name: 'Manager',   code: '2001', pin: process.env.SEED_MANAGER_PIN || randomPin(6) },
    { role: 3, name: 'Cashier 1', code: '3001', pin: process.env.SEED_CASHIER_PIN || randomPin(4) },
    { role: 3, name: 'Cashier 2', code: '3002', pin: process.env.SEED_CASHIER2_PIN || randomPin(4) },
  ];
  let ownerId;
  for (const p of people) {
    const id = (await admin.query(
      `INSERT INTO staff (role_id, store_id, full_name, employee_code, pin_hash)
       VALUES ($1, $2, $3, $4, $5) RETURNING staff_id`,
      [p.role, p.role === 1 ? null : store, p.name, p.code, await bcrypt.hash(p.pin, 10)])).rows[0].staff_id;
    if (p.role === 1) {
      ownerId = id;
      await admin.query("SELECT set_config('app.staff_id', $1, true)", [ownerId]);
    }
  }

  // SAMPLE catalogue — replace names and prices with Tolo's real ones.
  const catalogue = {
    Beef: [['Rump Steak', 189.90], ['T-Bone', 169.90], ['Sirloin', 179.90], ['Beef Mince', 109.90], ['Short Rib', 129.90], ['Brisket', 119.90]],
    Lamb: [['Lamb Chops', 229.90], ['Lamb Neck', 159.90]],
    Pork: [['Pork Chops', 99.90], ['Pork Belly', 119.90], ['Pork Ribs', 109.90]],
    Chicken: [['Whole Chicken', 64.90], ['Chicken Thighs', 74.90], ['Chicken Wings', 79.90]],
    Wors: [['Traditional Boerewors', 119.90], ['Chakalaka Wors', 124.90]],
    'Ready to go': [['Biltong 250g', 89.90, 'unit'], ['Droewors 100g', 49.90, 'unit'], ['Braai Pack', 299.90, 'unit'], ['Marinade 500ml', 39.90, 'unit']],
  };
  let order = 0, skuN = 100;
  for (const [cat, items] of Object.entries(catalogue)) {
    const catId = (await admin.query(
      'INSERT INTO product_categories (name, sort_order) VALUES ($1, $2) RETURNING category_id',
      [cat, order++])).rows[0].category_id;
    for (const [name, price, type = 'weight'] of items) {
      const pid = (await admin.query(
        `INSERT INTO products (store_id, category_id, sku, name, pricing_type, current_price, low_stock_level)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING product_id`,
        [store, catId, `T${skuN++}`, name, type, price, type === 'weight' ? 3 : 5])).rows[0].product_id;
      await admin.query(
        `INSERT INTO stock_movements (product_id, store_id, movement_type, quantity, note, performed_by)
         VALUES ($1, $2, 'receipt', $3, 'Opening stock (sample)', $4)`,
        [pid, store, type === 'weight' ? 20 : 30, ownerId]);
    }
  }
  await admin.query('COMMIT');

  console.log('\nStarter data created for', storeName);
  console.log('Write these down now. They will not be shown again:\n');
  for (const p of people) console.log(`  ${p.name.padEnd(10)} code ${p.code}   PIN ${p.pin}`);
  console.log('\nThe product list and prices are SAMPLES. Replace them before going live.');
}

main()
  .catch(async (e) => { await admin.query('ROLLBACK').catch(() => {}); console.error('Setup failed:', e.message); process.exitCode = 1; })
  .finally(() => admin.end());
