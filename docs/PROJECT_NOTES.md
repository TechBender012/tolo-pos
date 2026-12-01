# Tolo Butcher POS — Project Notes

_Decisions so far, for anyone (or any AI) continuing the build in Cursor. Update when a decision changes._

## Overview
- **Business:** Tolo Butcher (the logo reads "Tolo's Meat Market"; the name on screens and receipts is one setting, `store_name`).
- **Built under:** Atomic Intuition Pty (Ltd).
- **Goal:** a fast, reliable, audit-friendly POS that beats competitors (e.g. GAAP) on butcher-specific workflow: weighed sales, cash control and an honest audit trail, rather than a longer feature list.
- **Toolchain:** VS Code and Cursor.

## Architecture (decided)
- **One web app**, served from a server PC in the shop. Both tills run it in Chrome kiosk mode; Owner and Manager use the same app in a browser or on a phone. No separate installed app: one codebase to update.
- **Stack:** Node.js + Express API, React (Vite) screens, PostgreSQL 16.
- **Offline:** the tills only need the shop network, not the internet. The server PC, router and tills go on a UPS.
- **Remote access:** Tailscale (private network). The shop router is never opened to the internet.
- **Backups:** nightly `npm run backup`, copied off the PC; monthly test restore.

## Roles (decided)
| Role | Replaces | Can do |
|---|---|---|
| Owner | CEO | Everything; staff, settings; the only one who gets alerts and sees expected cash before cash-up |
| Manager | Block Till Manager | Open and cash up tills, approve voids, prices, stock add/deduct, deliveries, suppliers & partners, reports, audit log |
| Cashier | Employees | Sell only. Voids need a Manager or Owner code + PIN |

PINs: Cashier 4–8 digits, Owner/Manager 6–8 (they can sign in remotely). 5 wrong PINs lock the code for 15 minutes and alert the Owner. Tills sign out after 15 minutes idle.

## Audit design (built and tested)
- Database triggers block edits and deletes of sales, line items, payments, stock movements, price history and the audit log. A sale can only go completed → voided, with a reason and approver.
- Master records (staff, products, suppliers, tills) can't be deleted, only deactivated.
- Generic trigger logs every insert/update of products, staff, suppliers, tills, till sessions and settings with before/after values and who acted.
- Removing a line or clearing a sale before payment is logged (common way to hide theft).
- Invoice numbers are gap-free (locked counter row), as SARS expects.
- The app uses a database user without DELETE/TRUNCATE that cannot disable triggers.
- **Blind cash-up:** the Manager counts without seeing the expected figure; the Owner gets the variance. (A determined Manager could still add up the day's cash sales elsewhere, so it is a deterrent, not a guarantee.)

## Stock
- Ledger only (`stock_movements`): deliveries (with supplier and cost), sales, void returns, Manager add/deduct with a reason. On hand = sum of movements.
- Deduction reasons: missing, wastage, spoilage, count correction, staff meal. Add reasons: count correction, returned by customer, found.

## Suppliers & partners
- `suppliers` with type supplier / potential partner / long-term partner, contacts, VAT number, terms, what they supply, notes. Owner and Manager can add and edit; never deleted, only inactive.

## Owner alerts
Void (flags self-approved voids), cash-up result (warning if out by more than the setting, default R20), stock add/deduct (warning above R200 value), price change (warning on 10%+ drop), low stock, locked account. Delivered live in the app, as pop-ups on the Owner's device, and optionally by email.

## Compliance notes (check with the accountant, not legal advice)
- 15% VAT assumed on everything; set per product if any item is zero-rated.
- Receipts are abridged tax invoices: need the VAT number and address filled in under Settings if Tolo is VAT registered.

## Open questions
- [ ] Business name on receipts: "Tolo Butcher" or "Tolo's Meat Market"?
- [ ] Scale make and model (protocol, baud rate) — the reader is untested on real hardware.
- [ ] Which PC is the server: a dedicated mini PC (recommended) or Till 1?
- [ ] Receipt printer model (80 mm assumed).
- [ ] Real product list, prices and opening stock (the seeded ones are samples).
- [ ] Customer accounts / loyalty: wanted or not?

## Not built yet
Refunds after cash-up, split payments, card machine integration, selling while the server PC is off, cost/margin reports, multiple branches.
