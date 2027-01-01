"""OROVELLA Storefront & Admin Studio Backend (Python + Flask + SQLite).

Run locally:
    pip install -r requirements.txt
    python3 app.py

Storefront:   http://localhost:8080
Admin Studio: http://localhost:8080/admin
Database:     data/orovella.db (auto-created & seeded from data/*.json)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

from flask import Flask, Response, jsonify, make_response, request, send_from_directory

import db

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
PUBLIC_DIR = BASE_DIR / "public"
DOCS_DIR = BASE_DIR / "docs"
IMAGES_DIR = PUBLIC_DIR / "images" / "products"
DOCS_IMAGES_DIR = DOCS_DIR / "images" / "products"

CONFIG_FILE = DATA_DIR / "config.json"
SAFE_PUBLIC_DATA_FILES = {
    "products.json",
    "collections.json",
    "config.json",
    "reels.json",
    "reviews.json",
}
ALLOWED_ORDER_STATUSES = {
    "whatsapp_initiated",
    "confirmed",
    "shipped",
    "delivered",
    "cancelled",
}

SESSION_COOKIE = "orovella_admin_session"
SESSION_TTL_SEC = 12 * 60 * 60  # 12 hours
MAX_LOGIN_ATTEMPTS = 6
LOCKOUT_SEC = 5 * 60

STORE_CONFIG: dict[str, Any] = {
    "brandName": "OROVELLA",
    "tagline": "ELEVATE THE EVERYDAY",
    "whatsappNumber": os.environ.get("WHATSAPP_NUMBER", "919004968377"),
    "whatsappConfigured": True,
    "instagramUrl": os.environ.get(
        "INSTAGRAM_URL",
        "https://www.instagram.com/orovella_?utm_source=ig_web_button_share_sheet&evlk=ZDNlZDc0MzIxNw==",
    ),
    "instagramHandle": "@orovella_",
    "currency": "INR",
    "currencySymbol": "₹",
    "freeShippingThreshold": 1999,
    "flatShippingFee": 99,
    "cityLabel": "India · Pan-India Insured Delivery",
}

_login_attempts: dict[str, dict[str, float]] = {}

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024  # 6 MB JSON/image upload cap

# Ensure folders, SQLite schema, and initial seed exist on startup
IMAGES_DIR.mkdir(parents=True, exist_ok=True)
db.init_db(seed_if_empty=True)


# ---------------------------------------------------------------------------
# Security & Auth Helpers (scrypt + compare_digest + SQLite sessions)
# ---------------------------------------------------------------------------
def _read_json(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return fallback


def _hash_password(password: str, salt_hex: str | None = None) -> tuple[str, str]:
    salt = salt_hex or secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    ).hex()
    return salt, digest


def _verify_password(password: str, salt_hex: str, expected_hash_hex: str) -> bool:
    try:
        _, derived_hex = _hash_password(password, salt_hex)
        return hmac.compare_digest(derived_hex, expected_hash_hex)
    except Exception:
        return False


def _get_admin_auth_record() -> dict[str, str] | None:
    env_user = os.environ.get("ADMIN_USERNAME", "").strip().lower()
    env_pass = os.environ.get("ADMIN_PASSWORD", "")
    if env_user and env_pass:
        salt, digest = _hash_password(env_pass, "env-managed-salt-v1")
        return {
            "source": "env",
            "username": env_user,
            "salt": salt,
            "hash": digest,
        }
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT username, salt, password_hash FROM admin_users LIMIT 1"
        ).fetchone()
    if row:
        return {
            "source": "db",
            "username": row["username"],
            "salt": row["salt"],
            "hash": row["password_hash"],
        }
    return None


def _create_session(username: str) -> str:
    token = secrets.token_hex(32)
    expires_at = int(time.time()) + SESSION_TTL_SEC
    with db.get_conn() as conn:
        conn.execute("DELETE FROM admin_sessions WHERE expires_at < ?", (int(time.time()),))
        conn.execute(
            "INSERT INTO admin_sessions (token, username, expires_at) VALUES (?, ?, ?)",
            (token, username, expires_at),
        )
    return token


def _get_session() -> dict[str, Any] | None:
    auth_header = request.headers.get("Authorization", "")
    bearer = re.sub(r"^Bearer\s+", "", auth_header, flags=re.IGNORECASE).strip()
    token = request.cookies.get(SESSION_COOKIE) or bearer
    if not token:
        return None
    now_ts = int(time.time())
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT token, username, expires_at FROM admin_sessions WHERE token = ?",
            (token,),
        ).fetchone()
        if not row:
            return None
        if int(row["expires_at"]) < now_ts:
            conn.execute("DELETE FROM admin_sessions WHERE token = ?", (token,))
            return None
        return {"token": row["token"], "username": row["username"], "expiresAt": row["expires_at"]}


def _set_session_cookie(resp: Response, token: str) -> Response:
    is_prod = bool(os.environ.get("K_SERVICE") or os.environ.get("NODE_ENV") == "production" or os.environ.get("FLASK_ENV") == "production")
    resp.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_TTL_SEC,
        path="/",
        httponly=True,
        samesite="Lax",
        secure=is_prod,
    )
    return resp


def _clear_session_cookie(resp: Response) -> Response:
    resp.set_cookie(SESSION_COOKIE, "", max_age=0, path="/", httponly=True, samesite="Lax")
    return resp


def _require_admin() -> tuple[dict[str, Any] | None, tuple[Response, int] | None]:
    sess = _get_session()
    if not sess:
        return None, (jsonify({"error": "Admin sign-in required."}), 401)
    return sess, None


def _check_rate_limit(ip: str) -> tuple[bool, int]:
    entry = _login_attempts.get(ip)
    if not entry:
        return True, 0
    locked_until = entry.get("locked_until", 0.0)
    if locked_until > time.time():
        return False, int(locked_until - time.time()) + 1
    return True, 0


def _record_failed_login(ip: str) -> None:
    entry = _login_attempts.setdefault(ip, {"count": 0.0, "locked_until": 0.0})
    entry["count"] += 1
    if entry["count"] >= MAX_LOGIN_ATTEMPTS:
        entry["locked_until"] = time.time() + LOCKOUT_SEC
        entry["count"] = 0


def _parse_data_url_image(data_url: str) -> tuple[str, bytes]:
    m = re.match(r"^data:image/(webp|png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$", str(data_url or "").strip())
    if not m:
        raise ValueError("Invalid image format. Please upload a JPG, PNG, or WebP image.")
    ext = "jpg" if m.group(1) == "jpeg" else m.group(1)
    raw = base64.b64decode(m.group(2))
    if len(raw) > 4 * 1024 * 1024:
        raise ValueError("Image size must be 4 MB or smaller.")
    return ext, raw


def _save_uploaded_image(product_id: str, data_url: str) -> str:
    ext, raw = _parse_data_url_image(data_url)
    filename = f"{product_id}-{int(time.time() * 1000)}.{ext}"
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    (IMAGES_DIR / filename).write_bytes(raw)
    if DOCS_DIR.exists():
        try:
            DOCS_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
            (DOCS_IMAGES_DIR / filename).write_bytes(raw)
        except OSError:
            pass
    return f"./images/products/{filename}"


def _format_inr(amount: int) -> str:
    s = str(int(amount))
    if len(s) <= 3:
        return f"₹{s}"
    last3 = s[-3:]
    rest = s[:-3]
    groups = []
    while len(rest) > 2:
        groups.insert(0, rest[-2:])
        rest = rest[:-2]
    if rest:
        groups.insert(0, rest)
    return "₹" + ",".join(groups + [last3])


def _generate_order_ref() -> str:
    now = time.gmtime()
    return f"ORV-{now.tm_year}{now.tm_mon:02d}-{secrets.randbelow(9000) + 1000}"


def _is_valid_image_url(url: str) -> bool:
    return bool(re.match(r"^(\./|/|https?://)", url, flags=re.IGNORECASE))


# ---------------------------------------------------------------------------
# Static Routes & Safe Public /data Allowlist
# ---------------------------------------------------------------------------
@app.get("/admin")
def serve_admin() -> Response:
    resp = make_response(send_from_directory(PUBLIC_DIR, "admin.html"))
    resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


@app.get("/data/<path:filename>")
def serve_public_data(filename: str) -> Response | tuple[Response, int]:
    name = os.path.basename(filename)
    # Never expose orovella.db, WAL/SHM files, orders.json, or admin-auth.json
    if name not in SAFE_PUBLIC_DATA_FILES:
        return jsonify({"error": "Not found"}), 404
    resp = make_response(send_from_directory(DATA_DIR, name))
    resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


@app.get("/images/<path:filename>")
def serve_images(filename: str) -> Response:
    resp = make_response(send_from_directory(PUBLIC_DIR / "images", filename))
    resp.headers["Cache-Control"] = "public, max-age=604800"
    return resp


@app.get("/videos/<path:filename>")
def serve_videos(filename: str) -> Response:
    resp = make_response(send_from_directory(PUBLIC_DIR / "videos", filename))
    resp.headers["Cache-Control"] = "public, max-age=604800"
    return resp


# ---------------------------------------------------------------------------
# Public Storefront API (backed by SQLite data/orovella.db)
# ---------------------------------------------------------------------------
@app.get("/api/health")
def api_health() -> Response:
    stats = db.get_stats()
    return jsonify(
        {
            "status": "ok",
            "brand": STORE_CONFIG["brandName"],
            "engine": "python-flask-sqlite",
            "products": stats["products"],
            "adminReady": True,
        }
    )


@app.get("/api/config")
def api_config() -> Response:
    disk_cfg = _read_json(CONFIG_FILE, {})
    return jsonify({**STORE_CONFIG, **(disk_cfg if isinstance(disk_cfg, dict) else {})})


@app.get("/api/collections")
def api_collections() -> Response:
    with db.get_conn() as conn:
        data = db.fetch_all_collections(conn)
    resp = jsonify(data)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/api/reels")
def api_reels() -> Response:
    return jsonify(_read_json(DATA_DIR / "reels.json", []))


@app.get("/api/reviews")
def api_reviews() -> Response:
    return jsonify(_read_json(DATA_DIR / "reviews.json", []))


@app.get("/api/products")
def api_products() -> Response:
    category = request.args.get("category", "").strip()
    collection = request.args.get("collection", "").strip()
    status = request.args.get("status", "").strip()
    query = request.args.get("q", "").strip()
    sort_by = request.args.get("sort", "featured").strip()

    where: list[str] = []
    params: list[Any] = []

    if category and category.lower() != "all":
        where.append("LOWER(category) = LOWER(?)")
        params.append(category)
    if collection and collection.lower() != "all":
        where.append("collection_id = ?")
        params.append(collection)
    if status and status.lower() != "all" and status in db.ALLOWED_STATUSES:
        where.append("status = ?")
        params.append(status)
    if query:
        like = f"%{query}%"
        where.append(
            "(title LIKE ? OR code LIKE ? OR collection_name LIKE ? OR category LIKE ?)"
        )
        params.extend([like, like, like, like])

    order_sql = {
        "price-asc": "price ASC, sort_order ASC",
        "price-desc": "price DESC, sort_order ASC",
        "name-asc": "title COLLATE NOCASE ASC",
    }.get(sort_by, "featured DESC, sort_order ASC, created_at DESC")

    sql = "SELECT * FROM products"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += f" ORDER BY {order_sql}"

    with db.get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    resp = jsonify([db.product_row_to_dict(r) for r in rows])
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.post("/api/orders")
def api_create_order() -> tuple[Response, int] | Response:
    body = request.get_json(silent=True) or {}
    customer = body.get("customer") or {}
    items = body.get("items") or []

    if not customer.get("name") or not customer.get("phone") or not customer.get("address"):
        return jsonify({"error": "Please complete name, WhatsApp number, and delivery address."}), 400
    if not isinstance(items, list) or len(items) == 0:
        return jsonify({"error": "Your shopping cart is empty."}), 400

    verified_items: list[dict[str, Any]] = []
    subtotal = 0

    with db.get_conn() as conn:
        for item in items:
            pid = str(item.get("id", "")).strip()
            if not pid:
                continue
            row = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            if not row or row["status"] != "in_stock":
                continue
            try:
                qty = max(1, min(20, int(item.get("qty", 1))))
            except (TypeError, ValueError):
                qty = 1
            price = int(row["price"])
            line_total = price * qty
            subtotal += line_total
            variant = item.get("variant", "")
            verified_items.append(
                {
                    "id": row["id"],
                    "code": row["code"],
                    "title": row["title"],
                    "price": price,
                    "qty": qty,
                    "variant": str(variant)[:80] if isinstance(variant, str) else "",
                    "lineTotal": line_total,
                }
            )

        if not verified_items:
            return jsonify({"error": "No currently in-stock products found in your cart."}), 400

        shipping = 0 if subtotal >= STORE_CONFIG["freeShippingThreshold"] else STORE_CONFIG["flatShippingFee"]
        total = subtotal + shipping
        order_ref = _generate_order_ref()
        now_iso = db.utc_now_iso()

        conn.execute(
            """
            INSERT INTO orders (
                order_ref, created_at, status, customer_name, customer_phone,
                customer_address, customer_city, customer_state, customer_pincode,
                payment_method, gift_wrap, gift_note, subtotal, shipping, total
            ) VALUES (?, ?, 'whatsapp_initiated', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_ref,
                now_iso,
                str(customer.get("name", "")).strip()[:120],
                str(customer.get("phone", "")).strip()[:30],
                str(customer.get("address", "")).strip()[:350],
                str(customer.get("city", "")).strip()[:80],
                str(customer.get("state", "")).strip()[:80],
                str(customer.get("pincode", "")).strip()[:15],
                str(body.get("paymentMethod") or "UPI / GPay")[:60],
                1 if body.get("giftWrap") else 0,
                str(body.get("giftNote") or "").strip()[:260],
                subtotal,
                shipping,
                total,
            ),
        )
        for vi in verified_items:
            conn.execute(
                """
                INSERT INTO order_items (
                    order_ref, product_id, code, title, price, qty, variant, line_total
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    order_ref,
                    vi["id"],
                    vi["code"],
                    vi["title"],
                    vi["price"],
                    vi["qty"],
                    vi["variant"],
                    vi["lineTotal"],
                ),
            )

    return jsonify({"orderRef": order_ref, "subtotal": subtotal, "shipping": shipping, "total": total, "items": verified_items}), 201


# ---------------------------------------------------------------------------
# Admin Auth Routes
# ---------------------------------------------------------------------------
@app.get("/api/admin/status")
def api_admin_status() -> Response:
    auth = _get_admin_auth_record()
    sess = _get_session()
    return jsonify(
        {
            "setupRequired": auth is None,
            "authenticated": sess is not None,
            "username": sess["username"] if sess else None,
            "docsSyncEnabled": DOCS_DIR.exists(),
            "database": "SQLite (data/orovella.db)",
        }
    )


@app.post("/api/admin/setup")
def api_admin_setup() -> tuple[Response, int] | Response:
    if _get_admin_auth_record() is not None:
        return jsonify({"error": "Admin account is already configured. Please sign in."}), 409

    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip().lower()
    password = str(body.get("password", ""))

    if len(username) < 3 or not re.match(r"^[a-z0-9._@-]+$", username):
        return jsonify({"error": "Enter a valid username (min 3 characters: letters, numbers, . _ @ -)."}), 400
    if len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters long."}), 400

    salt, digest = _hash_password(password)
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO admin_users (username, salt, password_hash, created_at) VALUES (?, ?, ?, ?)",
            (username, salt, digest, db.utc_now_iso()),
        )

    token = _create_session(username)
    resp = make_response(jsonify({"ok": True, "username": username}), 201)
    return _set_session_cookie(resp, token)


@app.post("/api/admin/login")
def api_admin_login() -> tuple[Response, int] | Response:
    ip = request.remote_addr or "local"
    allowed, retry_after = _check_rate_limit(ip)
    if not allowed:
        return jsonify({"error": f"Too many failed attempts. Try again in {retry_after}s."}), 429

    auth = _get_admin_auth_record()
    if not auth:
        return jsonify({"error": "No admin account configured yet. Complete first-time setup."}), 400

    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip().lower()
    password = str(body.get("password", ""))

    valid_user = hmac.compare_digest(username, auth["username"])
    valid_pass = _verify_password(password, auth["salt"], auth["hash"])
    if not (valid_user and valid_pass):
        _record_failed_login(ip)
        return jsonify({"error": "Invalid username or password."}), 401

    _login_attempts.pop(ip, None)
    token = _create_session(auth["username"])
    resp = make_response(jsonify({"ok": True, "username": auth["username"]}))
    return _set_session_cookie(resp, token)


@app.post("/api/admin/logout")
def api_admin_logout() -> Response:
    sess = _get_session()
    if sess:
        with db.get_conn() as conn:
            conn.execute("DELETE FROM admin_sessions WHERE token = ?", (sess["token"],))
    resp = make_response(jsonify({"ok": True}))
    return _clear_session_cookie(resp)


@app.post("/api/admin/password")
def api_admin_password() -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err

    auth = _get_admin_auth_record()
    if not auth or auth["source"] == "env":
        return jsonify({"error": "Password is managed via environment variables."}), 400

    body = request.get_json(silent=True) or {}
    current_pw = str(body.get("currentPassword", ""))
    new_pw = str(body.get("newPassword", ""))

    if not _verify_password(current_pw, auth["salt"], auth["hash"]):
        return jsonify({"error": "Current password is incorrect."}), 401
    if len(new_pw) < 8:
        return jsonify({"error": "New password must be at least 8 characters long."}), 400

    salt, digest = _hash_password(new_pw)
    with db.get_conn() as conn:
        conn.execute(
            "UPDATE admin_users SET salt = ?, password_hash = ?, updated_at = ? WHERE username = ?",
            (salt, digest, db.utc_now_iso(), auth["username"]),
        )
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Protected Admin Product & Order CRUD API (SQLite + JSON Auto-Export)
# ---------------------------------------------------------------------------
@app.get("/api/admin/products")
def api_admin_list_products() -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err

    with db.get_conn() as conn:
        products = db.fetch_all_products(conn)
        collections = db.fetch_all_collections(conn)
        order_count = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]

    return jsonify(
        {
            "products": products,
            "collections": collections,
            "stats": {
                "total": len(products),
                "inStock": sum(1 for p in products if p["status"] == "in_stock"),
                "outOfStock": sum(1 for p in products if p["status"] == "out_of_stock"),
                "comingSoon": sum(1 for p in products if p["status"] == "coming_soon"),
                "orders": order_count,
            },
        }
    )


@app.post("/api/admin/products")
def api_admin_create_product() -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err

    try:
        body = request.get_json(silent=True) or {}
        title = str(body.get("title", "")).strip()[:120]
        category = str(body.get("category", "")).strip()[:60]
        try:
            price = max(0, int(round(float(body.get("price", 0) or 0))))
        except (TypeError, ValueError):
            price = 0
        try:
            mrp = max(price, int(round(float(body.get("mrp", price) or price))))
        except (TypeError, ValueError):
            mrp = price
        status = body.get("status") if body.get("status") in db.ALLOWED_STATUSES else "in_stock"

        if not title:
            return jsonify({"error": "Product title is required."}), 400
        if not category:
            return jsonify({"error": "Category is required."}), 400
        if price <= 0:
            return jsonify({"error": "Please enter a valid price greater than 0."}), 400

        with db.get_conn() as conn:
            req_col_id = str(body.get("collectionId", "")).strip()
            col_row = None
            if req_col_id:
                col_row = conn.execute(
                    "SELECT * FROM collections WHERE id = ?", (req_col_id,)
                ).fetchone()
            if not col_row:
                col_row = conn.execute(
                    "SELECT * FROM collections WHERE LOWER(category) = LOWER(?) LIMIT 1",
                    (category,),
                ).fetchone()

            if col_row:
                collection_id = col_row["id"]
                collection_name = col_row["name"]
            else:
                collection_id = db.slugify(category) or "general"
                collection_name = str(body.get("collectionName") or category).strip()[:80]
                conn.execute(
                    """
                    INSERT OR IGNORE INTO collections (id, category, name, short_name, sort_order)
                    VALUES (?, ?, ?, ?, 999)
                    """,
                    (collection_id, category, collection_name, collection_name),
                )

            base_id = db.slugify(title) or f"piece-{int(time.time())}"
            product_id = base_id
            suffix = 2
            while conn.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone():
                product_id = f"{base_id}-{suffix}"
                suffix += 1

            total_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
            code = str(body.get("code", "")).strip().upper()[:24]
            if not code:
                prefix = re.sub(r"[^A-Z]", "X", category[:3].upper())
                code = f"ORV-{prefix}-{total_count + 1:02d}"

            image_path = "./images/products/full-set-red-gold-01.webp"
            if body.get("imageData"):
                image_path = _save_uploaded_image(product_id, body["imageData"])
            elif body.get("imageUrl") and str(body["imageUrl"]).strip():
                raw_url = str(body["imageUrl"]).strip()
                if not _is_valid_image_url(raw_url):
                    return jsonify({"error": "Image URL must start with http://, https://, or ./"}), 400
                image_path = raw_url
            elif body.get("image") and str(body["image"]).strip():
                raw_url = str(body["image"]).strip()
                if _is_valid_image_url(raw_url):
                    image_path = raw_url

            raw_hl = body.get("highlights", [])
            if isinstance(raw_hl, list):
                highlights = [str(h).strip() for h in raw_hl if str(h).strip()][:6]
            else:
                highlights = [h.strip() for h in str(raw_hl).splitlines() if h.strip()][:6]
            if not highlights:
                highlights = ["Curated OROVELLA design", "Signature protective packaging"]

            price_range = str(body.get("priceRange", "")).strip() or (
                f"{_format_inr(price)} – {_format_inr(mrp)}" if mrp > price else _format_inr(price)
            )
            description = (
                str(body.get("description") or "Curated by OROVELLA — crafted for effortless everyday elegance.")
                .strip()[:600]
            )
            min_order = conn.execute("SELECT COALESCE(MIN(sort_order), 0) FROM products").fetchone()[0]
            now_iso = db.utc_now_iso()

            conn.execute(
                """
                INSERT INTO products (
                    id, code, title, collection_id, collection_name, category,
                    price, mrp, price_range, badge, featured, description,
                    highlights_json, image, image_large, width, height,
                    source_file, status, in_stock, sort_order, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 440, 550, 'admin-added', ?, ?, ?, ?)
                """,
                (
                    product_id,
                    code,
                    title,
                    collection_id,
                    collection_name,
                    category,
                    price,
                    mrp,
                    price_range,
                    str(body.get("badge", "")).strip()[:36],
                    1 if body.get("featured") else 0,
                    description,
                    json.dumps(highlights, ensure_ascii=False),
                    image_path,
                    image_path,
                    status,
                    1 if status == "in_stock" else 0,
                    int(min_order) - 1,
                    now_iso,
                ),
            )
            db.sync_exports(conn)
            row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            return jsonify(db.product_row_to_dict(row)), 201
    except Exception as exc:
        return jsonify({"error": str(exc) or "Could not add product."}), 400


@app.patch("/api/admin/products/<product_id>")
def api_admin_update_product(product_id: str) -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err

    try:
        body = request.get_json(silent=True) or {}
        with db.get_conn() as conn:
            row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            if not row:
                return jsonify({"error": "Product not found."}), 404

            title = row["title"]
            code = row["code"]
            category = row["category"]
            collection_id = row["collection_id"]
            collection_name = row["collection_name"]
            price = int(row["price"])
            mrp = int(row["mrp"])
            price_range = row["price_range"]
            badge = row["badge"]
            featured = int(row["featured"])
            description = row["description"]
            highlights_json = row["highlights_json"]
            status = row["status"]
            image = row["image"]
            image_large = row["image_large"]

            if "title" in body:
                t = str(body.get("title", "")).strip()[:120]
                if not t:
                    return jsonify({"error": "Title cannot be empty."}), 400
                title = t
            if "code" in body:
                code = str(body.get("code", "")).strip().upper()[:24]
            if "category" in body:
                category = str(body.get("category", "")).strip()[:60]
            if "collectionId" in body and body["collectionId"]:
                col_row = conn.execute(
                    "SELECT * FROM collections WHERE id = ?", (str(body["collectionId"]),)
                ).fetchone()
                if col_row:
                    collection_id = col_row["id"]
                    collection_name = col_row["name"]
            if "price" in body:
                try:
                    pr = int(round(float(body["price"])))
                except (TypeError, ValueError):
                    return jsonify({"error": "Price must be a valid number."}), 400
                if pr <= 0:
                    return jsonify({"error": "Price must be greater than 0."}), 400
                price = pr
            if "mrp" in body:
                try:
                    mrp = max(price, int(round(float(body["mrp"] or price))))
                except (TypeError, ValueError):
                    mrp = max(price, mrp)
            if "priceRange" in body:
                price_range = str(body.get("priceRange", "")).strip()[:48]
            if "badge" in body:
                badge = str(body.get("badge", "")).strip()[:36]
            if "featured" in body:
                featured = 1 if body.get("featured") else 0
            if "description" in body:
                description = str(body.get("description", "")).strip()[:600]
            if "highlights" in body:
                raw_hl = body["highlights"]
                hl_list = (
                    [str(h).strip() for h in raw_hl if str(h).strip()][:6]
                    if isinstance(raw_hl, list)
                    else [h.strip() for h in str(raw_hl).splitlines() if h.strip()][:6]
                )
                highlights_json = json.dumps(hl_list, ensure_ascii=False)
            if "status" in body:
                st = str(body.get("status", ""))
                if st not in db.ALLOWED_STATUSES:
                    return jsonify({"error": "Invalid status. Use in_stock, out_of_stock, or coming_soon."}), 400
                status = st
            if body.get("imageData"):
                saved = _save_uploaded_image(product_id, body["imageData"])
                image = saved
                image_large = saved
            elif body.get("imageUrl") and str(body["imageUrl"]).strip():
                raw_url = str(body["imageUrl"]).strip()
                if not _is_valid_image_url(raw_url):
                    return jsonify({"error": "Image URL must start with http://, https://, or ./"}), 400
                image = raw_url
                image_large = raw_url

            conn.execute(
                """
                UPDATE products
                SET title = ?, code = ?, category = ?, collection_id = ?,
                    collection_name = ?, price = ?, mrp = ?, price_range = ?,
                    badge = ?, featured = ?, description = ?, highlights_json = ?,
                    status = ?, in_stock = ?, image = ?, image_large = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    title,
                    code,
                    category,
                    collection_id,
                    collection_name,
                    price,
                    mrp,
                    price_range,
                    badge,
                    featured,
                    description,
                    highlights_json,
                    status,
                    1 if status == "in_stock" else 0,
                    image,
                    image_large,
                    db.utc_now_iso(),
                    product_id,
                ),
            )
            db.sync_exports(conn)
            updated_row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            return jsonify(db.product_row_to_dict(updated_row))
    except Exception as exc:
        return jsonify({"error": str(exc) or "Could not update product."}), 400


@app.delete("/api/admin/products/<product_id>")
def api_admin_delete_product(product_id: str) -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err

    with db.get_conn() as conn:
        row = conn.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone()
        if not row:
            return jsonify({"error": "Product not found."}), 404
        conn.execute("DELETE FROM products WHERE id = ?", (product_id,))
        db.sync_exports(conn)
        remaining = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
    return jsonify({"ok": True, "deletedId": product_id, "remaining": remaining})


@app.get("/api/admin/orders")
def api_admin_orders() -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err
    with db.get_conn() as conn:
        return jsonify(db.fetch_all_orders(conn))


@app.patch("/api/admin/orders/<order_ref>")
def api_admin_update_order(order_ref: str) -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err
    body = request.get_json(silent=True) or {}
    next_status = str(body.get("status", ""))
    if next_status not in ALLOWED_ORDER_STATUSES:
        return jsonify({"error": "Invalid order status."}), 400
    with db.get_conn() as conn:
        row = conn.execute("SELECT order_ref FROM orders WHERE order_ref = ?", (order_ref,)).fetchone()
        if not row:
            return jsonify({"error": "Order not found."}), 404
        conn.execute(
            "UPDATE orders SET status = ?, updated_at = ? WHERE order_ref = ?",
            (next_status, db.utc_now_iso(), order_ref),
        )
        orders = [o for o in db.fetch_all_orders(conn) if o["orderRef"] == order_ref]
    return jsonify(orders[0])


@app.get("/api/admin/export")
def api_admin_export() -> tuple[Response, int] | Response:
    _, err = _require_admin()
    if err:
        return err
    with db.get_conn() as conn:
        products = db.fetch_all_products(conn)
    payload = json.dumps(products, ensure_ascii=False, indent=2)
    return Response(
        payload,
        mimetype="application/json",
        headers={"Content-Disposition": 'attachment; filename="products.json"'},
    )


# ---------------------------------------------------------------------------
# Static Public Assets & SPA Fallback
# ---------------------------------------------------------------------------
@app.get("/")
def serve_root() -> Response:
    resp = make_response(send_from_directory(PUBLIC_DIR, "index.html"))
    resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


@app.get("/<path:req_path>")
def serve_static_or_fallback(req_path: str) -> Response | tuple[Response, int]:
    if req_path.startswith("api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    candidate = (PUBLIC_DIR / req_path).resolve()
    try:
        candidate.relative_to(PUBLIC_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Not found"}), 404
    if candidate.is_file():
        resp = make_response(send_from_directory(PUBLIC_DIR, req_path))
        if re.search(r"\.(html|css|js)$", req_path, flags=re.IGNORECASE):
            resp.headers["Cache-Control"] = "no-cache, must-revalidate"
        return resp
    resp = make_response(send_from_directory(PUBLIC_DIR, "index.html"))
    resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    return resp


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    host = "0.0.0.0" if os.environ.get("K_SERVICE") else "127.0.0.1"
    print(f"OROVELLA (Python/Flask + SQLite) storefront: http://localhost:{port}")
    print(f"OROVELLA Admin Studio:                       http://localhost:{port}/admin")
    print(f"SQLite Database:                             {db.DB_PATH}")
    app.run(host=host, port=port, debug=False)
