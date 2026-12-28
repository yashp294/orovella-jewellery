# OROVELLA — Elevate the Everyday

Static luxury jewellery e-commerce storefront featuring 68 curated pieces across Gifting Sets, Rings, Earrings, and Brooches, click-to-load Instagram Reels (`@orovella_`), and a WhatsApp Order System.

## Quick Customization

- **WhatsApp Business Number**: Update `"whatsappNumber"` in `docs/data/config.json` and `public/js/config.js` (country code + number, digits only, e.g. `9198XXXXXXXX`).
- **Instagram Reels**: Add or update `"embedShortcode"` entries in `docs/data/reels.json` (and `data/reels.json`). Reels render as lightweight click-to-load cards so initial page load stays fast.
- **Products & Prices**: Edit `docs/data/products.json` (and `data/products.json`).

## Local Preview

```bash
npm install
npm start
# Opens http://localhost:8080
```

## GitHub Pages

Served from the `docs/` folder on the `main` branch.
