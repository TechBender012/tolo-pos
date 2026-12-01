// Nightly backup: npm run backup
// Writes a compressed copy of the whole database to ./backups and keeps 30 days.
// Copy the backups folder somewhere OFF this PC (cloud drive, USB) — a backup on
// the same PC is lost if the PC is stolen or the disk dies.
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.env.BACKUP_DIR || 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const file = path.join(dir, `tolo-pos-${stamp}.dump`);

execFileSync(process.env.PG_DUMP || 'pg_dump', ['--format=custom', `--file=${file}`, process.env.DATABASE_ADMIN_URL], { stdio: 'inherit' });
const size = fs.statSync(file).size;
if (size < 1000) throw new Error(`Backup looks empty (${size} bytes): ${file}`);
console.log(`Backup written: ${file} (${Math.round(size / 1024)} KB)`);

const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
for (const f of fs.readdirSync(dir)) {
  const p = path.join(dir, f);
  if (f.startsWith('tolo-pos-') && fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
}
