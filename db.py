"""OROVELLA SQLite database layer and CLI helper.

Usage:
    python3 db.py init         Create schema & seed from data/*.json if empty
    python3 db.py stats        Show table counts and stock breakdown
    python3 db.py export       Export catalog JSON to data/ and docs/data/
    python3 db.py backup       Write a timestamped backup under data/backups/
    python3 db.py reset-admin  Remove local admin account so /admin setup runs again
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = BASE_DIR / "docs"
DOCS_DATA_DIR = DOCS_DIR / "data"
SQL_SCHEMA_PATH = BASE_DIR / "sql" / "schema.sql"

DB_PATH = Path(os.environ.get("OROVELLA_DB_PATH", str(DATA_DIR / "orovella.db")))
PRODUCTS_JSON = DATA_DIR / "products.json"
COLLECTIONS_JSON = DATA_DIR / "collections.json"

ALLOWED_STATUSES = {"in_stock", "out_of_stock", "coming_soon"}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def slugify(value: Any) -> str:
    raw = str(value or "").lower()
    out: list[str] = []
    prev_dash = False
    for ch in raw:
        if ch.isalnum():
            out.append(ch)
            prev_dash = False
        elif not prev_dash:
            out.append("-")
            prev_dash = True
    return "".join(out).strip("-")[:48]


def _write_json_atomic(path: Path, data: Any, compact: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.{os.getpid()}.tmp")
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) if compact else json.dumps(data, ensure_ascii=False, indent=2)
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def _read_json(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return fallback


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(seed_if_empty: bool = True) -> dict[str, int]:
    """Create tables from sql/schema.sql and seed catalog from JSON if empty."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    schema_sql = SQL_SCHEMA_PATH.read_text(encoding="utf-8")
    with get_conn() as conn:
        conn.executescript(schema_sql)
        col_count = conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0]
        prod_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]

        if seed_if_empty and col_count == 0 and COLLECTIONS_JSON.exists():
            raw_cols = _read_json(COLLECTIONS_JSON, [])
            for idx, col in enumerate(raw_cols):
                conn.execute(
                    """
                    INSERT OR IGNORE INTO collections (
                        id, category, name, short_name, price, mrp, price_label,
                        price_range, badge, description, highlights_json, count,
                        cover_image, cover_image_large, sort_order
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        col["id"],
                        col.get("category", "Jewellery"),
                        col.get("name", col["id"]),
                        col.get("shortName", col.get("name", col["id"])),
                        col.get("price"),
                        col.get("mrp"),
                        col.get("priceLabel", ""),
                        col.get("priceRange", ""),
                        col.get("badge", ""),
                        col.get("description", ""),
                        json.dumps(col.get("highlights", []), ensure_ascii=False),
                        int(col.get("count", 0)),
                        col.get("coverImage", ""),
                        col.get("coverImageLarge", col.get("coverImage", "")),
                        idx,
                    ),
                )

        if seed_if_empty and prod_count == 0 and PRODUCTS_JSON.exists():
            raw_prods = _read_json(PRODUCTS_JSON, [])
            for idx, p in enumerate(raw_prods):
                col_id = p.get("collectionId") or slugify(p.get("category", "general")) or "general"
                col_name = p.get("collectionName") or p.get("category", "Jewellery")
                # Guarantee FK target exists even if JSON had a custom collectionId
                conn.execute(
                    """
                    INSERT OR IGNORE INTO collections (
                        id, category, name, short_name, sort_order
                    ) VALUES (?, ?, ?, ?, ?)
                    """,
                    (col_id, p.get("category", "Jewellery"), col_name, col_name, 999),
                )
                status = p.get("status") if p.get("status") in ALLOWED_STATUSES else (
                    "out_of_stock" if p.get("inStock") is False else "in_stock"
                )
                price = max(0, int(round(float(p.get("price", 0) or 0))))
                mrp = max(price, int(round(float(p.get("mrp", price) or price))))
                conn.execute(
                    """
                    INSERT OR IGNORE INTO products (
                        id, code, title, collection_id, collection_name, category,
                        price, mrp, price_range, badge, featured, description,
                        highlights_json, image, image_large, width, height,
                        source_file, status, in_stock, sort_order, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        p["id"],
                        str(p.get("code", "")).upper(),
                        p.get("title", p["id"]),
                        col_id,
                        col_name,
                        p.get("category", "Jewellery"),
                        price,
                        mrp,
                        p.get("priceRange", f"₹{price:,}"),
                        p.get("badge", "") or "",
                        1 if p.get("featured") else 0,
                        p.get("description", "") or "",
                        json.dumps(p.get("highlights", []), ensure_ascii=False),
                        p.get("image", ""),
                        p.get("imageLarge", p.get("image", "")),
                        int(p.get("width", 440) or 440),
                        int(p.get("height", 550) or 550),
                        p.get("sourceFile", "seeded-json"),
                        status,
                        1 if status == "in_stock" else 0,
                        idx,
                        p.get("createdAt") or utc_now_iso(),
                        p.get("updatedAt"),
                    ),
                )
            recompute_collections(conn)

        final_cols = conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0]
        final_prods = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        return {"collections": final_cols, "products": final_prods}


def recompute_collections(conn: sqlite3.Connection) -> None:
    """Keep collection counts and cover images in sync with products table."""
    cols = conn.execute("SELECT id FROM collections").fetchall()
    for row in cols:
        cid = row["id"]
        items = conn.execute(
            """
            SELECT image, image_large
            FROM products
            WHERE collection_id = ?
            ORDER BY sort_order ASC, created_at DESC
            """,
            (cid,),
        ).fetchall()
        if items:
            conn.execute(
                """
                UPDATE collections
                SET count = ?, cover_image = ?, cover_image_large = ?
                WHERE id = ?
                """,
                (len(items), items[0]["image"], items[0]["image_large"], cid),
            )
        else:
            conn.execute("UPDATE collections SET count = 0 WHERE id = ?", (cid,))


def product_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    try:
        highlights = json.loads(row["highlights_json"] or "[]")
        if not isinstance(highlights, list):
            highlights = []
    except json.JSONDecodeError:
        highlights = []
    status = row["status"] if row["status"] in ALLOWED_STATUSES else "in_stock"
    out: dict[str, Any] = {
        "id": row["id"],
        "code": row["code"],
        "title": row["title"],
        "collectionId": row["collection_id"],
        "collectionName": row["collection_name"],
        "category": row["category"],
        "price": int(row["price"]),
        "mrp": int(row["mrp"]),
        "priceRange": row["price_range"],
        "badge": row["badge"],
        "featured": bool(row["featured"]),
        "description": row["description"],
        "highlights": highlights,
        "image": row["image"],
        "imageLarge": row["image_large"],
        "width": int(row["width"]),
        "height": int(row["height"]),
        "sourceFile": row["source_file"],
        "inStock": status == "in_stock",
        "status": status,
    }
    if row["created_at"]:
        out["createdAt"] = row["created_at"]
    if row["updated_at"]:
        out["updatedAt"] = row["updated_at"]
    return out


def collection_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    try:
        highlights = json.loads(row["highlights_json"] or "[]")
        if not isinstance(highlights, list):
            highlights = []
    except json.JSONDecodeError:
        highlights = []
    return {
        "id": row["id"],
        "category": row["category"],
        "name": row["name"],
        "shortName": row["short_name"],
        "price": row["price"],
        "mrp": row["mrp"],
        "priceLabel": row["price_label"],
        "priceRange": row["price_range"],
        "badge": row["badge"],
        "description": row["description"],
        "highlights": highlights,
        "count": int(row["count"]),
        "coverImage": row["cover_image"],
        "coverImageLarge": row["cover_image_large"],
    }


def fetch_all_products(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM products ORDER BY sort_order ASC, created_at DESC"
    ).fetchall()
    return [product_row_to_dict(r) for r in rows]


def fetch_all_collections(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM collections ORDER BY sort_order ASC, name ASC"
    ).fetchall()
    return [collection_row_to_dict(r) for r in rows]


def fetch_all_orders(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    orders = conn.execute("SELECT * FROM orders ORDER BY created_at DESC LIMIT 500").fetchall()
    items_by_ref: dict[str, list[dict[str, Any]]] = {}
    if orders:
        refs = [o["order_ref"] for o in orders]
        placeholders = ",".join("?" for _ in refs)
        item_rows = conn.execute(
            f"SELECT * FROM order_items WHERE order_ref IN ({placeholders}) ORDER BY id ASC",
            refs,
        ).fetchall()
        for ir in item_rows:
            items_by_ref.setdefault(ir["order_ref"], []).append(
                {
                    "id": ir["product_id"],
                    "code": ir["code"],
                    "title": ir["title"],
                    "price": int(ir["price"]),
                    "qty": int(ir["qty"]),
                    "variant": ir["variant"],
                    "lineTotal": int(ir["line_total"]),
                }
            )
    result: list[dict[str, Any]] = []
    for o in orders:
        entry: dict[str, Any] = {
            "orderRef": o["order_ref"],
            "createdAt": o["created_at"],
            "status": o["status"],
            "customer": {
                "name": o["customer_name"],
                "phone": o["customer_phone"],
                "address": o["customer_address"],
                "city": o["customer_city"],
                "state": o["customer_state"],
                "pincode": o["customer_pincode"],
            },
            "paymentMethod": o["payment_method"],
            "giftWrap": bool(o["gift_wrap"]),
            "giftNote": o["gift_note"],
            "items": items_by_ref.get(o["order_ref"], []),
            "subtotal": int(o["subtotal"]),
            "shipping": int(o["shipping"]),
            "total": int(o["total"]),
        }
        if o["updated_at"]:
            entry["updatedAt"] = o["updated_at"]
        result.append(entry)
    return result


def sync_exports(conn: sqlite3.Connection | None = None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Export public catalog tables (never orders or admin credentials!) to JSON."""
    if conn is None:
        with get_conn() as managed:
            return sync_exports(managed)
    recompute_collections(conn)
    products = fetch_all_products(conn)
    collections = fetch_all_collections(conn)
    _write_json_atomic(PRODUCTS_JSON, products, compact=True)
    _write_json_atomic(COLLECTIONS_JSON, collections, compact=True)
    if DOCS_DIR.exists():
        _write_json_atomic(DOCS_DATA_DIR / "products.json", products, compact=True)
        _write_json_atomic(DOCS_DATA_DIR / "collections.json", collections, compact=True)
    return products, collections


def get_stats() -> dict[str, Any]:
    with get_conn() as conn:
        total = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        in_stock = conn.execute("SELECT COUNT(*) FROM products WHERE status = 'in_stock'").fetchone()[0]
        out_of_stock = conn.execute("SELECT COUNT(*) FROM products WHERE status = 'out_of_stock'").fetchone()[0]
        coming_soon = conn.execute("SELECT COUNT(*) FROM products WHERE status = 'coming_soon'").fetchone()[0]
        collections = conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0]
        orders = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
        admins = conn.execute("SELECT COUNT(*) FROM admin_users").fetchone()[0]
    return {
        "dbPath": str(DB_PATH),
        "collections": collections,
        "products": total,
        "inStock": in_stock,
        "outOfStock": out_of_stock,
        "comingSoon": coming_soon,
        "orders": orders,
        "adminAccounts": admins,
    }


def backup_db() -> Path:
    init_db(seed_if_empty=True)
    backup_dir = DATA_DIR / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = backup_dir / f"orovella-{ts}.db"
    src_conn = sqlite3.connect(str(DB_PATH))
    dst_conn = sqlite3.connect(str(dest))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    return dest


def reset_admin() -> None:
    init_db(seed_if_empty=True)
    with get_conn() as conn:
        conn.execute("DELETE FROM admin_sessions")
        conn.execute("DELETE FROM admin_users")


def _main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "stats"
    if cmd == "init":
        counts = init_db(seed_if_empty=True)
        print(f"SQLite ready at {DB_PATH} ({counts['collections']} collections, {counts['products']} products)")
    elif cmd == "stats":
        init_db(seed_if_empty=True)
        print(json.dumps(get_stats(), indent=2))
    elif cmd == "export":
        init_db(seed_if_empty=True)
        products, collections = sync_exports()
        print(f"Exported {len(products)} products and {len(collections)} collections to data/ and docs/data/")
    elif cmd == "backup":
        dest = backup_db()
        print(f"Backup written to {dest}")
    elif cmd == "reset-admin":
        reset_admin()
        print("Cleared local admin user and sessions. Visit /admin to create a new login.")
    else:
        print(__doc__.strip())
        raise SystemExit(1)


if __name__ == "__main__":
    _main()
