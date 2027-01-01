# OROVELLA — Elevate the Everyday

Luxury jewellery e-commerce storefront featuring 68 curated pieces across Gifting Sets, Rings, Earrings, and Brooches, continuously playing showcase videos, customer reviews, a WhatsApp Order System, and a **zero-cost Admin Studio backend** to add, edit, delete, or mark products as **Out of Stock** or **Coming Soon**.

## Quick Start (Free Local Backend & Admin Studio)

```bash
npm install
npm start
```

- **Storefront**: `http://localhost:8080`
- **Admin Studio**: `http://localhost:8080/admin`

### First-Time Admin Login Setup
There are **no hardcoded passwords** in the repository.
1. Open `http://localhost:8080/admin` the first time you run the server.
2. Create your own admin username and password (stored securely as a salted `scrypt` hash inside `data/admin-auth.json`, which is gitignored and never served publicly).
3. *(Optional for cloud hosting)* Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` as environment variables on your host so credentials survive restarts.

### What You Can Manage in Admin Studio
- **Add / Edit Products**: Title, code, price, price range, category, collection, badge, description, highlights, and image upload (automatically compressed to WebP/JPEG and mirrored to `docs/images/products/`) or URL.
- **1-Click Stock Status**: Switch any piece between **In Stock**, **Out of Stock** (shows *Notify Me on WhatsApp*, disables cart), and **Coming Soon** (shows *Pre-Book on WhatsApp*, disables cart).
- **Delete Products**: Remove discontinued items from both storefront and GitHub Pages mirror.
- **WhatsApp Orders Log**: View and update statuses of orders initiated through your Node backend (`data/orders.json`, gitignored).
- **Sync & Export**: Every catalog mutation automatically writes to `data/products.json` / `data/collections.json` and mirrors to `docs/data/`. Download a clean `products.json` backup anytime from the **Sync & Security** tab.

## Updating the Free GitHub Pages Storefront

GitHub Pages (`docs/` folder on the `main` branch) is static hosting and cannot run a Node backend directly. After making edits in local Admin Studio:

```bash
git add docs/data/ data/products.json data/collections.json docs/images/products/ public/images/products/
git commit -m "Update OROVELLA catalog"
git push origin main
```

GitHub Pages will rebuild automatically within ~1 minute.

## Free 24/7 Hosting Options for the Admin Backend

If you want to access `/admin` from your phone without keeping your computer on, you can deploy this repo to a free-tier Node.js host (be aware that free tiers have limits, sleep periods, or terms that can change):
- **Render (Free Web Service)**: Connect your GitHub repo with `npm start` and set `ADMIN_USERNAME` / `ADMIN_PASSWORD`. *(Note: ephemeral filesystem resets on redeploy unless paired with persistent storage or committing exported `products.json`.)*
- **Oracle Cloud Always Free VM**: Run `node server.js` behind a reverse proxy for persistent disk storage of `data/` and uploaded images.

## Quick Customization

- **WhatsApp Business Number**: Update `"whatsappNumber"` in `docs/data/config.json`, `data/config.json`, and `public/js/config.js` (country code + digits only, e.g. `919004968377`).
- **Showcase Videos & Reels**: Replace MP4s/posters in `public/videos/` (and `docs/videos/`), and update `data/reels.json`.
- **Customer Reviews**: Edit `data/reviews.json` and `docs/data/reviews.json`.

