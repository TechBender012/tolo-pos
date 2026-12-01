-- ============================================================
-- Tolo Butcher POS — Database schema v2
-- PostgreSQL 15+
--
-- Principles
--   1. Nothing financial is ever edited or deleted. Mistakes are fixed
--      with a new, opposite record (void, correcting stock movement).
--      Database triggers enforce this, so a bug or a rogue script in the
--      app cannot rewrite history.
--   2. Every change to products, prices, staff, suppliers, settings and
--      till sessions is written to audit_log automatically by a trigger.
--      The app tells the database who is acting with
--      set_config('app.staff_id', ...) at the start of each transaction.
--   3. Invoice numbers come from a locked counter row, so they are
--      sequential with no gaps (a plain sequence can skip numbers when a
--      sale fails half way).
--   4. Prices are VAT-inclusive, as shown on the shelf. VAT is extracted
--      per line on the server.
-- ============================================================

-- ---------- Settings & organisation ----------

CREATE TABLE settings (
    key   VARCHAR(60) PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE stores (
    store_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(120) NOT NULL,
    address     TEXT,
    vat_number  VARCHAR(30),
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tills (
    till_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id    UUID NOT NULL REFERENCES stores(store_id),
    name        VARCHAR(40) NOT NULL,            -- 'Till 1', 'Till 2'
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (store_id, name)
);

-- ---------- Roles & staff ----------

CREATE TABLE roles (
    role_id     SMALLINT PRIMARY KEY,
    role_name   VARCHAR(40) NOT NULL UNIQUE
);

INSERT INTO roles (role_id, role_name) VALUES
    (1, 'Owner'),
    (2, 'Manager'),
    (3, 'Cashier');

CREATE TABLE role_permissions (
    role_id     SMALLINT REFERENCES roles(role_id),
    permission  VARCHAR(40) NOT NULL,
    PRIMARY KEY (role_id, permission)
);

INSERT INTO role_permissions (role_id, permission)
SELECT 1, p FROM unnest(ARRAY[
    'make_sale','void_sale','open_close_till','adjust_stock','receive_stock',
    'manage_suppliers','manage_products','edit_price','view_reports','view_audit',
    'manage_staff','manage_settings','receive_notifications']) AS p
UNION ALL
SELECT 2, p FROM unnest(ARRAY[
    'make_sale','void_sale','open_close_till','adjust_stock','receive_stock',
    'manage_suppliers','manage_products','edit_price','view_reports','view_audit']) AS p
UNION ALL
SELECT 3, 'make_sale';

CREATE TABLE staff (
    staff_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role_id         SMALLINT NOT NULL REFERENCES roles(role_id),
    store_id        UUID REFERENCES stores(store_id),   -- NULL only for the Owner
    full_name       VARCHAR(120) NOT NULL,
    employee_code   VARCHAR(20) NOT NULL UNIQUE,
    pin_hash        VARCHAR(255) NOT NULL,              -- bcrypt, never the PIN itself
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    failed_attempts SMALLINT NOT NULL DEFAULT 0,
    locked_until    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (role_id = 1 OR store_id IS NOT NULL)
);

-- ---------- Products, prices, suppliers ----------

CREATE TABLE product_categories (
    category_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(60) NOT NULL UNIQUE,
    sort_order  SMALLINT NOT NULL DEFAULT 0
);

CREATE TABLE products (
    product_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id        UUID NOT NULL REFERENCES stores(store_id),
    category_id     UUID REFERENCES product_categories(category_id),
    sku             VARCHAR(30) NOT NULL UNIQUE,
    name            VARCHAR(120) NOT NULL,
    pricing_type    VARCHAR(10) NOT NULL CHECK (pricing_type IN ('weight','unit')),
    current_price   NUMERIC(10,2) NOT NULL CHECK (current_price >= 0), -- VAT-inclusive, per kg or per unit
    vat_rate        NUMERIC(5,2) NOT NULL DEFAULT 15.00,
    low_stock_level NUMERIC(10,3) NOT NULL DEFAULT 0,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE price_history (
    price_history_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id  UUID NOT NULL REFERENCES products(product_id),
    old_price   NUMERIC(10,2) NOT NULL,
    new_price   NUMERIC(10,2) NOT NULL,
    changed_by  UUID REFERENCES staff(staff_id),
    reason      TEXT,
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE suppliers (
    supplier_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name              VARCHAR(150) NOT NULL,
    relationship_type VARCHAR(20) NOT NULL DEFAULT 'supplier'
        CHECK (relationship_type IN ('supplier','potential_partner','long_term_partner')),
    contact_person    VARCHAR(120),
    phone             VARCHAR(30),
    email             VARCHAR(120),
    address           TEXT,
    vat_number        VARCHAR(30),
    payment_terms     VARCHAR(60),
    products_supplied TEXT,
    status            VARCHAR(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
    notes             TEXT,
    created_by        UUID REFERENCES staff(staff_id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Till sessions (cash-up) ----------

CREATE TABLE till_sessions (
    till_session_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    till_id          UUID NOT NULL REFERENCES tills(till_id),
    store_id         UUID NOT NULL REFERENCES stores(store_id),
    opened_by        UUID NOT NULL REFERENCES staff(staff_id),
    closed_by        UUID REFERENCES staff(staff_id),
    opening_float    NUMERIC(10,2) NOT NULL CHECK (opening_float >= 0),
    closing_declared NUMERIC(10,2),
    closing_system   NUMERIC(10,2),
    variance         NUMERIC(10,2) GENERATED ALWAYS AS (closing_declared - closing_system) STORED,
    close_note       TEXT,
    status           VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    opened_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at        TIMESTAMPTZ
);
-- A till can only have one open session at a time.
CREATE UNIQUE INDEX one_open_session_per_till ON till_sessions(till_id) WHERE status = 'open';

-- ---------- Sales ----------

CREATE TABLE invoice_counter (
    store_id     UUID PRIMARY KEY REFERENCES stores(store_id),
    last_number  BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE transactions (
    transaction_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number  BIGINT NOT NULL,
    store_id        UUID NOT NULL REFERENCES stores(store_id),
    till_session_id UUID NOT NULL REFERENCES till_sessions(till_session_id),
    served_by       UUID NOT NULL REFERENCES staff(staff_id),
    subtotal        NUMERIC(10,2) NOT NULL,   -- excl. VAT
    vat_total       NUMERIC(10,2) NOT NULL,
    grand_total     NUMERIC(10,2) NOT NULL,   -- incl. VAT
    payment_method  VARCHAR(10) NOT NULL CHECK (payment_method IN ('cash','card','eft')),
    cash_tendered   NUMERIC(10,2),
    change_given    NUMERIC(10,2),
    status          VARCHAR(10) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','voided')),
    void_reason     TEXT,
    voided_by       UUID REFERENCES staff(staff_id),
    voided_at       TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (store_id, invoice_number),
    CHECK (status <> 'voided' OR (void_reason IS NOT NULL AND voided_by IS NOT NULL))
);

CREATE TABLE transaction_line_items (
    line_item_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id   UUID NOT NULL REFERENCES transactions(transaction_id),
    product_id       UUID NOT NULL REFERENCES products(product_id),
    product_name     VARCHAR(120) NOT NULL,     -- name as it was at time of sale
    quantity         NUMERIC(10,3) NOT NULL CHECK (quantity > 0),
    unit_price       NUMERIC(10,2) NOT NULL,    -- price as it was at time of sale
    vat_rate         NUMERIC(5,2) NOT NULL,
    line_total       NUMERIC(10,2) NOT NULL,
    vat_amount       NUMERIC(10,2) NOT NULL,
    weighed_by_scale BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE payments (
    payment_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id  UUID NOT NULL REFERENCES transactions(transaction_id),
    method          VARCHAR(10) NOT NULL CHECK (method IN ('cash','card','eft')),
    amount          NUMERIC(10,2) NOT NULL,
    paid_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Stock ledger ----------

CREATE TABLE stock_movements (
    movement_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id      UUID NOT NULL REFERENCES products(product_id),
    store_id        UUID NOT NULL REFERENCES stores(store_id),
    movement_type   VARCHAR(15) NOT NULL
        CHECK (movement_type IN ('receipt','sale','void_return','adjust_add','adjust_deduct')),
    quantity        NUMERIC(10,3) NOT NULL CHECK (quantity > 0),
    unit_cost       NUMERIC(10,2),                 -- cost price on deliveries
    reason          VARCHAR(30),
    note            TEXT,
    transaction_id  UUID REFERENCES transactions(transaction_id),
    supplier_id     UUID REFERENCES suppliers(supplier_id),
    performed_by    UUID NOT NULL REFERENCES staff(staff_id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (movement_type NOT IN ('adjust_add','adjust_deduct') OR reason IS NOT NULL)
);

CREATE VIEW stock_on_hand AS
SELECT p.product_id,
       COALESCE(SUM(CASE WHEN m.movement_type IN ('receipt','adjust_add','void_return')
                         THEN m.quantity ELSE -m.quantity END), 0) AS on_hand
FROM products p
LEFT JOIN stock_movements m ON m.product_id = p.product_id
GROUP BY p.product_id;

-- ---------- Owner notifications ----------

CREATE TABLE notifications (
    notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    store_id    UUID REFERENCES stores(store_id),
    type        VARCHAR(30) NOT NULL,
    severity    VARCHAR(10) NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
    title       VARCHAR(160) NOT NULL,
    body        TEXT,
    ref_id      UUID,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at     TIMESTAMPTZ
);

-- ---------- Audit log ----------

CREATE TABLE audit_log (
    audit_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    staff_id    UUID REFERENCES staff(staff_id),
    action      VARCHAR(60) NOT NULL,
    table_name  VARCHAR(60),
    record_id   TEXT,
    old_value   JSONB,
    new_value   JSONB,
    reason      TEXT,
    ip_address  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- TRIGGERS — the part that makes this audit-friendly
-- ============================================================

CREATE FUNCTION app_staff_id() RETURNS UUID AS $$
    SELECT NULLIF(current_setting('app.staff_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

CREATE FUNCTION app_reason() RETURNS TEXT AS $$
    SELECT NULLIF(current_setting('app.reason', true), '');
$$ LANGUAGE sql STABLE;

-- 1. Tables that are append-only: no UPDATE, DELETE or TRUNCATE ever.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed. Post a correcting record instead.',
        TG_TABLE_NAME, TG_OP USING ERRCODE = 'P0001';
END; $$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['audit_log','price_history','stock_movements',
                             'transaction_line_items','payments'] LOOP
        EXECUTE format('CREATE TRIGGER %I_no_change BEFORE UPDATE OR DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION forbid_change()', t, t);
        EXECUTE format('CREATE TRIGGER %I_no_truncate BEFORE TRUNCATE ON %I
                        FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t, t);
    END LOOP;
    -- Master records are deactivated, never deleted (history must keep pointing at them).
    FOREACH t IN ARRAY ARRAY['transactions','till_sessions','staff','products',
                             'suppliers','tills','stores','notifications'] LOOP
        EXECUTE format('CREATE TRIGGER %I_no_delete BEFORE DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION forbid_change()', t, t);
        EXECUTE format('CREATE TRIGGER %I_no_truncate BEFORE TRUNCATE ON %I
                        FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t, t);
    END LOOP;
END $$;

-- 2. A completed sale can only change one way: to 'voided', with a reason.
--    Amounts, items, dates and invoice numbers can never be edited.
CREATE FUNCTION transactions_guard() RETURNS trigger AS $$
DECLARE allowed TEXT[] := ARRAY['status','void_reason','voided_by','voided_at'];
BEGIN
    IF OLD.status <> 'completed' OR NEW.status <> 'voided' THEN
        RAISE EXCEPTION 'A sale can only be changed from completed to voided' USING ERRCODE = 'P0001';
    END IF;
    IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
        RAISE EXCEPTION 'Sale amounts, items and invoice numbers cannot be edited' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO audit_log (staff_id, action, table_name, record_id, old_value, new_value, reason)
    VALUES (app_staff_id(), 'sale_voided', 'transactions', OLD.transaction_id::text,
            jsonb_build_object('status', OLD.status, 'invoice_number', OLD.invoice_number, 'grand_total', OLD.grand_total),
            jsonb_build_object('status', NEW.status, 'voided_by', NEW.voided_by),
            NEW.void_reason);
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER transactions_guard BEFORE UPDATE ON transactions
    FOR EACH ROW EXECUTE FUNCTION transactions_guard();

-- 3. A till session can only be closed once, and only its closing fields change.
CREATE FUNCTION till_sessions_guard() RETURNS trigger AS $$
DECLARE allowed TEXT[] := ARRAY['status','closed_by','closing_declared','closing_system','variance','close_note','closed_at'];
BEGIN
    IF OLD.status <> 'open' OR NEW.status <> 'closed' THEN
        RAISE EXCEPTION 'A till session can only be closed once, and never reopened' USING ERRCODE = 'P0001';
    END IF;
    IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
        RAISE EXCEPTION 'Opening details of a till session cannot be edited' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER till_sessions_guard BEFORE UPDATE ON till_sessions
    FOR EACH ROW EXECUTE FUNCTION till_sessions_guard();

-- 4. Price changes go to price_history automatically.
CREATE FUNCTION products_price_history() RETURNS trigger AS $$
BEGIN
    IF NEW.current_price IS DISTINCT FROM OLD.current_price THEN
        INSERT INTO price_history (product_id, old_price, new_price, changed_by, reason)
        VALUES (NEW.product_id, OLD.current_price, NEW.current_price, app_staff_id(), app_reason());
    END IF;
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER products_price_history AFTER UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION products_price_history();

-- 5. Generic audit of master data: who changed what, before and after.
CREATE FUNCTION audit_row() RETURNS trigger AS $$
DECLARE o JSONB; n JSONB; pk TEXT;
BEGIN
    o := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) - 'pin_hash' - 'failed_attempts' - 'locked_until' END;
    n := to_jsonb(NEW) - 'pin_hash' - 'failed_attempts' - 'locked_until';
    IF TG_OP = 'UPDATE' AND o = n THEN
        -- Only a PIN or lockout counter changed. Log PIN resets, skip counter noise.
        IF TG_TABLE_NAME = 'staff' AND NEW.pin_hash IS DISTINCT FROM OLD.pin_hash THEN
            INSERT INTO audit_log (staff_id, action, table_name, record_id, reason)
            VALUES (app_staff_id(), 'pin_changed', 'staff', NEW.staff_id::text, app_reason());
        END IF;
        RETURN NEW;
    END IF;
    pk := n ->> (TG_ARGV[0]);
    INSERT INTO audit_log (staff_id, action, table_name, record_id, old_value, new_value, reason)
    VALUES (app_staff_id(), lower(TG_OP), TG_TABLE_NAME, pk, o, n, app_reason());
    RETURN NEW;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_products    AFTER INSERT OR UPDATE ON products      FOR EACH ROW EXECUTE FUNCTION audit_row('product_id');
CREATE TRIGGER audit_staff       AFTER INSERT OR UPDATE ON staff         FOR EACH ROW EXECUTE FUNCTION audit_row('staff_id');
CREATE TRIGGER audit_suppliers   AFTER INSERT OR UPDATE ON suppliers     FOR EACH ROW EXECUTE FUNCTION audit_row('supplier_id');
CREATE TRIGGER audit_tills       AFTER INSERT OR UPDATE ON tills         FOR EACH ROW EXECUTE FUNCTION audit_row('till_id');
CREATE TRIGGER audit_till_sess   AFTER INSERT OR UPDATE ON till_sessions FOR EACH ROW EXECUTE FUNCTION audit_row('till_session_id');
CREATE TRIGGER audit_settings    AFTER INSERT OR UPDATE ON settings      FOR EACH ROW EXECUTE FUNCTION audit_row('key');
CREATE TRIGGER audit_stock       AFTER INSERT ON stock_movements
    FOR EACH ROW WHEN (NEW.movement_type IN ('adjust_add','adjust_deduct','receipt'))
    EXECUTE FUNCTION audit_row('movement_id');

-- ---------- Indexes ----------
CREATE INDEX idx_tx_store_created   ON transactions(store_id, created_at);
CREATE INDEX idx_tx_session         ON transactions(till_session_id);
CREATE INDEX idx_lines_tx           ON transaction_line_items(transaction_id);
CREATE INDEX idx_stock_product      ON stock_movements(product_id, created_at);
CREATE INDEX idx_audit_created      ON audit_log(created_at DESC);
CREATE INDEX idx_notif_unread       ON notifications(created_at DESC) WHERE read_at IS NULL;
