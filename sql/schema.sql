-- ==========================================================================
-- OROVELLA Jewellery Storefront — SQLite Relational Schema
-- Used by db.py and app.py (Python + Flask + sqlite3)
-- Zero external database server required; stored locally in data/orovella.db
-- ==========================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS collections (
  id                TEXT PRIMARY KEY,
  category          TEXT NOT NULL,
  name              TEXT NOT NULL,
  short_name        TEXT NOT NULL,
  price             INTEGER,
  mrp               INTEGER,
  price_label       TEXT NOT NULL DEFAULT '',
  price_range       TEXT NOT NULL DEFAULT '',
  badge             TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  highlights_json   TEXT NOT NULL DEFAULT '[]',
  count             INTEGER NOT NULL DEFAULT 0,
  cover_image       TEXT NOT NULL DEFAULT '',
  cover_image_large TEXT NOT NULL DEFAULT '',
  sort_order        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL,
  title           TEXT NOT NULL,
  collection_id   TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  category        TEXT NOT NULL,
  price           INTEGER NOT NULL CHECK(price >= 0),
  mrp             INTEGER NOT NULL CHECK(mrp >= 0),
  price_range     TEXT NOT NULL DEFAULT '',
  badge           TEXT NOT NULL DEFAULT '',
  featured        INTEGER NOT NULL DEFAULT 0 CHECK(featured IN (0, 1)),
  description     TEXT NOT NULL DEFAULT '',
  highlights_json TEXT NOT NULL DEFAULT '[]',
  image           TEXT NOT NULL,
  image_large     TEXT NOT NULL,
  width           INTEGER NOT NULL DEFAULT 440,
  height          INTEGER NOT NULL DEFAULT 550,
  source_file     TEXT NOT NULL DEFAULT 'admin-added',
  status          TEXT NOT NULL DEFAULT 'in_stock'
                  CHECK(status IN ('in_stock', 'out_of_stock', 'coming_soon')),
  in_stock        INTEGER NOT NULL DEFAULT 1 CHECK(in_stock IN (0, 1)),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at      TEXT,
  FOREIGN KEY (collection_id) REFERENCES collections(id)
    ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS orders (
  order_ref        TEXT PRIMARY KEY,
  created_at       TEXT NOT NULL,
  updated_at       TEXT,
  status           TEXT NOT NULL DEFAULT 'whatsapp_initiated'
                   CHECK(status IN ('whatsapp_initiated', 'confirmed', 'shipped', 'delivered', 'cancelled')),
  customer_name    TEXT NOT NULL,
  customer_phone   TEXT NOT NULL,
  customer_address TEXT NOT NULL,
  customer_city    TEXT NOT NULL DEFAULT '',
  customer_state   TEXT NOT NULL DEFAULT '',
  customer_pincode TEXT NOT NULL DEFAULT '',
  payment_method   TEXT NOT NULL DEFAULT 'UPI / GPay',
  gift_wrap        INTEGER NOT NULL DEFAULT 1 CHECK(gift_wrap IN (0, 1)),
  gift_note        TEXT NOT NULL DEFAULT '',
  subtotal         INTEGER NOT NULL CHECK(subtotal >= 0),
  shipping         INTEGER NOT NULL CHECK(shipping >= 0),
  total            INTEGER NOT NULL CHECK(total >= 0)
);

CREATE TABLE IF NOT EXISTS order_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_ref  TEXT NOT NULL,
  product_id TEXT NOT NULL,
  code       TEXT NOT NULL,
  title      TEXT NOT NULL,
  price      INTEGER NOT NULL CHECK(price >= 0),
  qty        INTEGER NOT NULL CHECK(qty >= 1 AND qty <= 20),
  variant    TEXT NOT NULL DEFAULT '',
  line_total INTEGER NOT NULL CHECK(line_total >= 0),
  FOREIGN KEY (order_ref) REFERENCES orders(order_ref) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS admin_users (
  username      TEXT PRIMARY KEY,
  salt          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token      TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (username) REFERENCES admin_users(username) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_products_category   ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_collection ON products(collection_id);
CREATE INDEX IF NOT EXISTS idx_products_status     ON products(status);
CREATE INDEX IF NOT EXISTS idx_products_featured   ON products(featured DESC, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_orders_created_at   ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_ref     ON order_items(order_ref);
CREATE INDEX IF NOT EXISTS idx_sessions_expires    ON admin_sessions(expires_at);
