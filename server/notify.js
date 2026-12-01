// Owner-only notifications: stored in the database, pushed live to any
// open Owner screen (Server-Sent Events), and optionally emailed.
import { q } from './db.js';

const clients = new Set(); // { res, staffId }

export function addStream(res, staffId) {
  const client = { res, staffId };
  clients.add(client);
  res.on('close', () => clients.delete(client));
}

// Keep connections alive through proxies and routers.
setInterval(() => {
  for (const c of clients) c.res.write(': ping\n\n');
}, 25000).unref();

let mailer = null;
async function getMailer() {
  if (!process.env.SMTP_HOST || !process.env.OWNER_EMAIL) return null;
  if (!mailer) {
    const nodemailer = (await import('nodemailer')).default;
    mailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return mailer;
}

/**
 * Create a notification for the Owner. Never throws: a failed alert must
 * not break the sale or cash-up that triggered it.
 */
export async function notifyOwner({ storeId, type, severity = 'info', title, body, refId }) {
  try {
    const { rows } = await q(
      `INSERT INTO notifications (store_id, type, severity, title, body, ref_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [storeId || null, type, severity, title, body || null, refId || null]
    );
    const n = rows[0];
    const payload = `event: notification\ndata: ${JSON.stringify(n)}\n\n`;
    for (const c of clients) c.res.write(payload);

    if (severity !== 'info') {
      const m = await getMailer();
      if (m) {
        await m.sendMail({
          from: process.env.SMTP_USER || 'pos@localhost',
          to: process.env.OWNER_EMAIL,
          subject: `[Tolo POS] ${title}`,
          text: `${title}\n\n${body || ''}\n\n${new Date(n.created_at).toLocaleString('en-ZA')}`,
        });
      }
    }
    return n;
  } catch (err) {
    console.error('Notification failed:', err.message);
    return null;
  }
}
