# OROVELLA — Elevate the Everyday

Luxury jewellery e-commerce storefront featuring 68 curated pieces across Gifting Sets, Rings, Earrings, and Brooches, continuously playing showcase videos, customer reviews, a WhatsApp Order System, and a **zero-cost Python (Flask) + SQLite Admin Studio backend** (`data/orovella.db`).

## Quick Start (Python + Flask + SQLite)

```bash
pip install -r requirements.txt
python3 app.py
```

- **Storefront**: `http://localhost:8080`
- **Admin Studio**: `http://localhost:8080/admin`
- **SQLite Database**: `data/orovella.db` *(auto-created from `sql/schema.sql` and seeded from `data/products.json` & `data/collections.json` on first run)*

### First-Time Admin Login Setup
There are **no hardcoded passwords** in the repository.
1. Open `http://localhost:8080/admin` the first time you run the server.
2. Create your own admin username and password (stored securely as a salted `scrypt` hash inside the `admin_users` table in `data/orovella.db`, which is gitignored and never served publicly).
3. *(Optional for cloud hosting)* Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` as environment variables on your host.

### Database CLI Helper (`db.py`)
```bash
python3 db.py init          # Create schema & seed SQLite DB if empty
python3 db.py stats         # Show table counts & stock breakdown
python3 db.py export        # Export public catalog JSON to data/ & docs/data/
python3 db.py backup        # Save a timestamped backup under data/backups/
python3 db.py reset-admin   # Clear local admin login so /admin setup runs again
```

### Database Schema (`sql/schema.sql`)
- `collections` — 13 curated jewellery collections (counts & cover images stay synced automatically)
- `products` — All pieces with price, MRP, category, collection FK, highlights, image paths, and status (`in_stock`, `out_of_stock`, `coming_soon`)
- `orders` & `order_items` — WhatsApp checkout orders (kept local/private inside `data/orovella.db`, never exported to GitHub Pages)
- `admin_users` & `admin_sessions` — Salted `scrypt` admin credentials & expiring session tokens

### Security & Git Privacy
`data/orovella.db`, WAL/SHM sidecars, and `data/backups/` are **gitignored** and blocked from `/data/` HTTP requests so admin password hashes and customer phone numbers/addresses are **never** pushed to a public GitHub repo.

## Updating the Free GitHub Pages Storefront

GitHub Pages (`docs/` folder on the `main` branch) is static hosting and cannot write to a SQLite database directly from the browser. Every catalog change made in Admin Studio automatically exports public catalog files (no orders or passwords) into `data/` and `docs/data/`:

```bash
git add data/products.json data/collections.json docs/data/ public/images/products/ docs/images/products/
git commit -m "Update OROVELLA catalog"
git push origin main
```

GitHub Pages rebuilds automatically within ~1 minute.

*(Legacy note: `server.js` is also kept in the repo as an optional Node.js JSON fallback.)*

## Free 24/7 Hosting Options for the Python Backend
If you want `/admin` accessible from your phone without keeping your computer on, free-tier Python hosts exist (note that free tiers have usage limits, sleep periods, or terms that can change):
- **Render (Free Web Service)**: Build `pip install -r requirements.txt`, start `python3 app.py`, set `ADMIN_USERNAME` / `ADMIN_PASSWORD`. *(Note: ephemeral disk resets on redeploy unless paired with persistent storage or committing exported `products.json`.)*
- **Oracle Cloud Always Free VM**: Persistent disk storage for `data/orovella.db` and uploaded images.

## Quick Customization
- **WhatsApp Business Number**: Update `"whatsappNumber"` in `data/config.json`, `docs/data/config.json`, and `public/js/config.js` (country code + digits only, e.g. `919004968377`).
- **Showcase Videos & Reels**: Replace MP4s/posters in `public/videos/` (and `docs/videos/`), and update `data/reels.json`.
- **Customer Reviews**: Edit `data/reviews.json` and `docs/data/reviews.json`.
