# Tolo Butcher POS

Point of sale for Tolo Butcher: two tills, a back office for the Manager and Owner, and live alerts that go to the Owner only.

- **Tills:** touch screens for weighed and unit products, cash/card/EFT, change, receipts, voids with a Manager PIN, scale input.
- **Manager:** open and cash up tills (blind count), prices, stock add/deduct, deliveries, suppliers and partners, sales, audit log.
- **Owner:** everything the Manager has, plus staff, settings and **live alerts** (voids, cash short/over, stock write-offs, price changes, low stock, locked accounts). Works on a phone.
- **Audit-friendly by design:** the database itself refuses to edit or delete sales, payments, stock movements or the audit log, even if the app has a bug. Every change to prices, staff, suppliers, settings and tills is logged automatically with who did it.

## How it fits together

```
          Shop network (router + UPS)
 ┌───────────────────────────────────────────────┐
 │  SERVER PC (back office or Till 1)            │
 │   PostgreSQL  +  Node app (port 3000)         │
 │        ▲                ▲                     │
 │  Till 1 (Chrome kiosk)  Till 2 (Chrome kiosk) │
 └───────────────────────────────────────────────┘
                   ▲  Tailscale (private, encrypted)
         Owner's phone / Manager's laptop (web app)
```

One app, one database, in the shop. The tills keep selling when the internet is down because they only need the shop network. The Owner reaches it from anywhere through Tailscale, without opening the shop to the internet.

## 1. Install on the server PC (Windows)

Use a PC that stays on all day. A small dedicated mini PC in the office is best; Till 1 works too, but if it is switched off, Till 2 stops as well. **Put the server PC, router and tills on a UPS** (load-shedding).

1. Install **Node.js 20 LTS or newer** (nodejs.org) and **PostgreSQL 16** (postgresql.org). Remember the `postgres` password you choose.
2. Create the database: open *SQL Shell (psql)* and run `CREATE DATABASE tolo_pos;`
3. Copy this folder to the PC, e.g. `C:\ToloPOS`, then in a terminal there:
   ```
   copy .env.example .env
   ```
   Edit `.env`: the postgres password, a long random `APP_DB_PASSWORD` (same value inside `DATABASE_URL`), and a `JWT_SECRET`:
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
4. Install, build and set up:
   ```
   npm install
   npm run build
   npm run db:setup
   ```
   `db:setup` prints the starter codes and PINs **once**. Write them down, then change the PINs under *Staff*.
5. Start it: `npm start`, then open http://localhost:3000.
6. Keep it running after restarts with pm2:
   ```
   npm install -g pm2 pm2-windows-startup
   pm2 start server/index.js --name tolo-pos
   pm2 save
   pm2-startup install
   ```
7. Give the server PC a **fixed IP** on the router (e.g. 192.168.1.10) so the tills always find it.

## 2. Set up each till

Make a Chrome shortcut on the till desktop with this target (one line, change the IP):

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --kiosk-printing --unsafely-treat-insecure-origin-as-secure=http://192.168.1.10:3000 http://192.168.1.10:3000
```

- `--kiosk` full screen, no address bar. Alt+F4 closes it.
- `--kiosk-printing` prints receipts straight to the default printer without a dialog. Set the 80 mm receipt printer as the Windows default printer.
- `--unsafely-treat-insecure-origin-as-secure` lets Chrome talk to the scale on the shop network.

The first time, choose **Till 1** or **Till 2**. That choice is remembered on that PC.

### Scale

Plug the scale in (USB or serial), tap **Connect scale** on the till, and pick it once. The reader in `client/src/scale.js` expects the common "continuous output" format and **has not been tested on Tolo's scale yet**. Check the scale's manual for its baud rate (default here is 9600) and output format, and test with known weights before going live. Without a scale, staff type the weight on the keypad, and receipts mark which lines came from the scale.

## 3. Owner and Manager on phone or laptop

Do **not** port-forward the shop router to the internet. Use **Tailscale** (free for small teams):

1. Install Tailscale on the server PC and on the Owner's phone, signed in to the same account.
2. On the phone open `http://<server-name>:3000` (Tailscale shows the name), choose **Back office**, sign in.
3. Add it to the home screen. On the **Alerts** page tap **Pop-up alerts on this device**.

Pop-ups arrive while the app is open. For alerts when the phone app is closed, fill in the `SMTP_*` and `OWNER_EMAIL` settings in `.env` (e.g. a Gmail app password). Warnings are then also emailed.

## 4. Backups (do not skip)

```
npm run backup
```

writes a copy to `backups\` and keeps 30 days. Schedule it nightly in Windows **Task Scheduler** (`npm run backup` in `C:\ToloPOS`), and copy the `backups` folder **off the PC** daily (OneDrive/Google Drive folder or USB). Once a month, restore a backup to a test database to prove it works:

```
createdb -U postgres tolo_restore_test
pg_restore -U postgres -d tolo_restore_test backups\tolo-pos-....dump
```

## 5. Daily routine

1. **Morning:** Manager signs in at each till and opens it with the counted float.
2. **Selling:** Cashiers sign in with their own code. Weighed items: tap the product, use the scale weight or type it. Unit items: tap to add.
3. **Mistakes:** before payment, remove the line (logged). After payment, **Recent sales → Void** with a Manager code and PIN (Owner is alerted).
4. **Evening:** Manager does **Tills & cash-up → Cash up and close**, counting note by note. The expected figure appears only after closing. The Owner gets the result immediately.

## Developing in Cursor

```
npm install            # server
npm run dev            # API on :3000, restarts on save
cd client && npm install && npm run dev   # screens on :5173, talks to the API
```

Tests (on a dev database only, they need a fresh reset and the `SEED_*_PIN` values in `.env`):

```
npm run db:setup -- --reset
npm run test:e2e
```

The 23 tests cover totals and VAT to the cent, gap-free invoice numbers, voids, blind cash-up, permissions, PIN lockout and the database refusing tampering. Run them after every change to sales, tills or stock code.

Read `.cursor/rules/tolo-pos.mdc` before changing anything in `db/` or the sales code.

## Project layout

```
db/schema.sql        tables, triggers (the audit rules), indexes
db/app_role.sql      the locked-down database user the app uses
db/setup.js          first-time setup and starter data
server/              Express API (auth, sales, tills, products, stock, office)
server/money.js      all money maths in cents
client/src/          React screens (Login, Till, Receipt, office/*)
tests/api.test.js    end-to-end rules tests
scripts/backup.js    nightly backup
docs/PROJECT_NOTES.md decisions and open questions
```

## Not built yet

- **Scale:** written, untested on real hardware.
- **Card machine:** not integrated. Staff take the card payment on the machine, then confirm on the till.
- **Refunds** after a till is cashed up (only voids on an open till today).
- **Split payments** (part cash, part card).
- **Selling when the server PC is off.** Tills need the server; keep it on a UPS.
- Customer accounts and loyalty, barcode scale labels, cost and margin reports, multiple branches.
