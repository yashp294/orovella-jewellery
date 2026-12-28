const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

// Storefront configuration (override via environment variables when deploying)
const STORE_CONFIG = {
  brandName: 'OROVELLA',
  tagline: 'ELEVATE THE EVERYDAY',
  whatsappNumber: process.env.WHATSAPP_NUMBER || '919800000000',
  whatsappConfigured: Boolean(process.env.WHATSAPP_NUMBER),
  instagramUrl:
    process.env.INSTAGRAM_URL ||
    'https://www.instagram.com/orovella_?utm_source=ig_web_button_share_sheet&evlk=ZDNlZDc0MzIxNw==',
  instagramHandle: '@orovella_',
  currency: 'INR',
  currencySymbol: '₹',
  freeShippingThreshold: 1999,
  flatShippingFee: 99,
  cityLabel: 'India · Pan-India Insured Delivery'
};

function readJson(filePath, fallback = []) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveOrder(order) {
  const existing = readJson(ORDERS_FILE, []);
  existing.unshift(order);
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(existing.slice(0, 500), null, 2));
}

function generateOrderRef() {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `ORV-${ym}-${rand}`;
}

app.use(express.json({ limit: '1mb' }));

// Static assets with smart caching
app.use(
  '/images',
  express.static(path.join(PUBLIC_DIR, 'images'), {
    maxAge: '7d',
    immutable: false
  })
);
app.use('/data', express.static(DATA_DIR, { maxAge: 0 }));
app.use(
  express.static(PUBLIC_DIR, {
    maxAge: 0,
    setHeaders: (res, filePath) => {
      if (/\.(html|css|js)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    }
  })
);

// API Routes
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', brand: STORE_CONFIG.brandName });
});

app.get('/api/config', (_req, res) => {
  res.json(STORE_CONFIG);
});

app.get('/api/collections', (_req, res) => {
  res.json(readJson(path.join(DATA_DIR, 'collections.json'), []));
});

app.get('/api/reels', (_req, res) => {
  res.json(readJson(path.join(DATA_DIR, 'reels.json'), []));
});

app.get('/api/products', (req, res) => {
  const products = readJson(path.join(DATA_DIR, 'products.json'), []);
  const { category, collection, q, sort } = req.query;

  let filtered = products;
  if (category && category !== 'all') {
    filtered = filtered.filter(
      (p) => p.category.toLowerCase() === String(category).toLowerCase()
    );
  }
  if (collection && collection !== 'all') {
    filtered = filtered.filter((p) => p.collectionId === String(collection));
  }
  if (q && String(q).trim()) {
    const query = String(q).trim().toLowerCase();
    filtered = filtered.filter(
      (p) =>
        p.title.toLowerCase().includes(query) ||
        p.code.toLowerCase().includes(query) ||
        p.collectionName.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query)
    );
  }

  switch (sort) {
    case 'price-asc':
      filtered = [...filtered].sort((a, b) => a.price - b.price);
      break;
    case 'price-desc':
      filtered = [...filtered].sort((a, b) => b.price - a.price);
      break;
    case 'name-asc':
      filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title));
      break;
    default:
      filtered = [...filtered].sort((a, b) => Number(b.featured) - Number(a.featured));
      break;
  }

  res.json(filtered);
});

app.post('/api/orders', (req, res) => {
  const { customer, items, paymentMethod, giftWrap, giftNote } = req.body || {};

  if (!customer || !customer.name || !customer.phone || !customer.address) {
    return res.status(400).json({ error: 'Please complete name, WhatsApp number, and delivery address.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Your shopping bag is empty.' });
  }

  const catalog = readJson(path.join(DATA_DIR, 'products.json'), []);
  const catalogMap = new Map(catalog.map((p) => [p.id, p]));

  const verifiedItems = [];
  let subtotal = 0;

  for (const item of items) {
    const prod = catalogMap.get(item.id);
    if (!prod) continue;
    const qty = Math.max(1, Math.min(20, Number(item.qty) || 1));
    const lineTotal = prod.price * qty;
    subtotal += lineTotal;
    verifiedItems.push({
      id: prod.id,
      code: prod.code,
      title: prod.title,
      price: prod.price,
      qty,
      variant: typeof item.variant === 'string' ? item.variant.slice(0, 80) : '',
      lineTotal
    });
  }

  if (verifiedItems.length === 0) {
    return res.status(400).json({ error: 'No valid products found in bag.' });
  }

  const shipping = subtotal >= STORE_CONFIG.freeShippingThreshold ? 0 : STORE_CONFIG.flatShippingFee;
  const total = subtotal + shipping;
  const orderRef = generateOrderRef();

  const order = {
    orderRef,
    createdAt: new Date().toISOString(),
    status: 'whatsapp_initiated',
    customer: {
      name: String(customer.name).trim().slice(0, 120),
      phone: String(customer.phone).trim().slice(0, 30),
      address: String(customer.address).trim().slice(0, 350),
      city: String(customer.city || '').trim().slice(0, 80),
      state: String(customer.state || '').trim().slice(0, 80),
      pincode: String(customer.pincode || '').trim().slice(0, 15)
    },
    paymentMethod: String(paymentMethod || 'UPI / GPay').slice(0, 60),
    giftWrap: Boolean(giftWrap),
    giftNote: String(giftNote || '').trim().slice(0, 260),
    items: verifiedItems,
    subtotal,
    shipping,
    total
  };

  try {
    saveOrder(order);
  } catch (err) {
    console.error('Could not persist order locally:', err.message);
  }

  res.status(201).json({ orderRef, subtotal, shipping, total, items: verifiedItems });
});

app.get('/api/orders/summary', (_req, res) => {
  const orders = readJson(ORDERS_FILE, []);
  res.json({ count: orders.length });
});

// SPA fallback for clean paths
app.use((_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`OROVELLA storefront running at http://localhost:${PORT}`);
});
