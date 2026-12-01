import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pool, q } from './db.js';
import { router as authRouter, requireAuth, loadPermissions } from './auth.js';
import { router as salesRouter } from './routes/sales.js';
import { router as tillsRouter } from './routes/tills.js';
import { router as productsRouter } from './routes/products.js';
import { router as stockRouter } from './routes/stock.js';
import { router as officeRouter } from './routes/office.js';
import { errorHandler, wrap } from './http.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET is missing or too short. Set a long random value in .env');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  next();
});

// Public: what a device needs before anyone signs in.
app.get('/api/public/info', wrap(async (req, res) => {
  const name = (await q("SELECT value FROM settings WHERE key = 'store_name'")).rows[0]?.value || 'Tolo Butcher';
  const tills = (await q('SELECT till_id, name FROM tills WHERE is_active ORDER BY name')).rows;
  res.json({ store_name: name, tills });
}));
app.get('/api/health', wrap(async (req, res) => {
  await q('SELECT 1');
  res.json({ ok: true, time: new Date().toISOString() });
}));

app.use('/api/auth', authRouter);
app.use('/api', requireAuth);
app.use('/api/sales', salesRouter);
app.use('/api/tills', tillsRouter);
app.use('/api/products', productsRouter);
app.use('/api/stock', stockRouter);
app.use('/api', officeRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api', errorHandler);

// The built screens (client/dist). In development, Vite serves them instead.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

await loadPermissions();
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Tolo POS running on http://localhost:${port}`);
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
