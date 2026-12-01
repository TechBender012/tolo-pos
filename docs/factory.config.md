---
# ════════════════════ FACTORY CONFIG — Tolo Butcher POS ════════════════════
project:   tolo-pos
company:   Atomic Intuition Pty (Ltd)
language:  en

tracker:
  driver:   github
  repo:     TBD   # GitHub repo not created yet (owner/repo, e.g. <your-github-user>/tolo-pos). Fill in after creating it.
  status:
    backlog:         { state: open, label: backlog }
    in_progress:     { state: open, label: in-progress }
    qa_gate:         { state: open, label: ready-for-qa }
    in_qa:           { state: open, label: in-qa }
    done:            { state: closed }
    review_gate:     { state: open, label: ready-for-review }
    in_review:       { state: open, label: in-review }
    review_approved: { state: open, label: review-approved }
    review_returned: { state: open, label: changes-requested }
  labels:
    approved:     approved
    needs_human:  needs-human
    generated:    factory-generated
    upstream_bug: upstream-bug

issue:    { prefix: "#", id_regex: '#?(\d+)' }

git:
  base_branch: origin/main
  dev_base:    origin/main
  protected:   [ main ]
  branch_prefix: { story: 'feat/', bug: 'fix/' }
  commit_format: '<type>: <summary> (#<issue>)'
  remote: origin

scm:
  driver: github
  repos:
    backend:  { repo: TBD }   # same GitHub repo as tracker.repo (single app: server/ + client/)
    frontend: { repo: TBD }   # same GitHub repo as tracker.repo
  mr_target: main
  branch_convention: '{branch_prefix}{id}'

workspace:
  root:   /home/claude/tolo-pos
  layout: single
  repos:
    backend:  { path: . }   # Express API in server/, database in db/
    frontend: { path: . }   # React screens in client/

stack:
  backend:
    framework: "Express 4 (Node.js 20+)"
    orm:       none          # raw SQL through node-postgres (pg); audit rules live in db/schema.sql triggers
    db:        PostgreSQL 16
    pkg:       npm
    test:      "node tests/api.test.js (custom end-to-end API tests, node:assert)"
    build:     'npm run build'
  frontend:
    framework: "React 18 + Vite 5"
    ui:        "hand-written CSS (client/src/styles.css), no UI library"
    e2e:       TBD   # suggestion: "playwright" — evidence: no E2E tool in package.json yet; Playwright is installed in this workspace and has a Factory driver. Needed only for the QA factory.
    build:     'npm --prefix client run build'
  arch_notes_doc: README.md

env:
  app_url: http://localhost:3000
  api_url: http://localhost:3000/api

docker:
  ensure_up: false           # no Docker: PostgreSQL and the Node server run directly on the machine
  run:       'npm run db:setup -- --reset && npm run test:e2e'   # DEV DATABASE ONLY: --reset wipes it

evidence:
  mode_var: EVIDENCE_MODE
  slowmo_var: SLOW_MO
  slowmo: 500
  resolution: 1920x1080
  artifacts:
    videos:          tests/evidence/videos
    screenshots:     tests/evidence/screenshots
    backend_result:  tests/evidence/backend-result.txt
    frontend_result: tests/evidence/frontend-result.json

tests:
  dir: tests
  layout:
    backend:  'tests/*.test.js'
    frontend: 'tests/e2e/*.spec.js'   # none yet
  seeder: 'npm run db:setup -- --reset'

docs_map:
  codebase:    docs
  conventions: .cursor/rules/tolo-pos.mdc

product:
  domain: "Point of sale for a family butcher in Gauteng, South Africa: weighed and unit sales, cash control, stock ledger, suppliers, Owner oversight"
  personas:
    - "Owner (CEO): wants full oversight and live alerts, often remote on a phone"
    - "Manager: opens and cashes up tills, manages stock, prices and suppliers"
    - "Cashier: fast touch-screen selling, often with wet or gloved hands"
  competitors: [ GAAP ]
  compliance:
    - "SARS VAT (15%): sequential, gap-free tax invoice numbers; abridged tax invoices under R5 000"
    - "Audit trail: no edits or deletes of financial records"

dev:
  developer_split: false     # one app, small team: one developer covers server and client
  doc_sync_order:  after_self_test
  retries:         3
  commit: { by: doc_sync, push: mr }
---

# Project notes
- READ `.cursor/rules/tolo-pos.mdc` before changing `db/` or `server/routes/sales.js`, `tills.js`, `stock.js`. The audit rules there must not be weakened.
- `npm run db:setup -- --reset` WIPES the database. Never run it on the shop's live server (it refuses when NODE_ENV=production).
- The tests need the `SEED_*_PIN` values in `.env` and a running server (`npm start`).
- All money maths is server-side in cents (`server/money.js`); the client total is display-only.
- Blind cash-up: only the Owner sees expected cash on an open till.
