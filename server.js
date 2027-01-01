const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const DATA_DIR = path.join(__dirname, 'data');
const DOCS_DATA_DIR = path.join(__dirname, 'docs', 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DOCS_DIR = path.join(__dirname, 'docs');
const IMAGES_DIR = path.join(PUBLIC_DIR, 'images', 'products');
const DOCS_IMAGES_DIR = path.join(DOCS_DIR, 'images', 'products');

const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const COLLECTIONS_FILE = path.join(DATA_DIR, 'collections.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const ALLOWED_STATUSES = new Set(['in_stock', 'out_of_stock', 'coming_soon']);
const SESSION_COOKIE = 'orovella_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_LOGIN_ATTEMPTS = 6;
const LOCKOUT_MS = 5 * 60 * 1000;

const sessions = new Map(); // token -> { username, expiresAt }
const loginAttempts = new Map(); // ip -> { count, lockedUntil }

const STORE_CONFIG = {
  brandName: 'OROVELLA',
  tagline: 'ELEVATE THE EVERYDAY',
  whatsappNumber: process.env.WHATSAPP_NUMBER || '919004968377',
  whatsappConfigured: true,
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

// ---------------------------------------------------------------------------
// File Helpers
// ---------------------------------------------------------------------------
function ensureDirs() {
  for (const dir of [DATA_DIR, IMAGES_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

function readJson(filePath, fallback = []) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data, compact = false) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  const payload = compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, payload, 'utf8');
  fs.renameSync(tmp, filePath);
}

function syncCatalogToDocs(products, collections) {
  if (!fs.existsSync(DOCS_DIR)) return;
  try {
    writeJsonAtomic(path.join(DOCS_DATA_DIR, 'products.json'), products, true);
    if (collections) {
      writeJsonAtomic(path.join(DOCS_DATA_DIR, 'collections.json'), collections, true);
    }
  } catch (err) {
    console.warn('Could not mirror catalog to docs/data:', err.message);
  }
}

function normalizeProduct(p) {
  const status = ALLOWED_STATUSES.has(p.status)
    ? p.status
    : p.inStock === false
      ? 'out_of_stock'
      : 'in_stock';
  return { ...p, status, inStock: status === 'in_stock' };
}

function recomputeCollections(products) {
  const collections = readJson(COLLECTIONS_FILE, []);
  const byCol = new Map();
  for (const p of products) {
    if (!byCol.has(p.collectionId)) byCol.set(p.collectionId, []);
    byCol.get(p.collectionId).push(p);
  }
  return collections.map((c) => {
    const items = byCol.get(c.id) || [];
    return {
      ...c,
      count: items.length,
      coverImage: items[0]?.image || c.coverImage || '',
      coverImageLarge: items[0]?.imageLarge || items[0]?.image || c.coverImageLarge || ''
    };
  });
}

function saveCatalog(products) {
  const normalized = products.map(normalizeProduct);
  const collections = recomputeCollections(normalized);
  writeJsonAtomic(PRODUCTS_FILE, normalized, true);
  writeJsonAtomic(COLLECTIONS_FILE, collections, true);
  syncCatalogToDocs(normalized, collections);
  return { products: normalized, collections };
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function parseDataUrlImage(dataUrl) {
  const match = /^data:image\/(webp|png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(
    String(dataUrl || '').trim()
  );
  if (!match) return null;
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 4 * 1024 * 1024) {
    throw new Error('Image size must be 4 MB or smaller.');
  }
  return { ext, buffer };
}

function saveUploadedImage(productId, dataUrl) {
  const parsed = parseDataUrlImage(dataUrl);
  if (!parsed) throw new Error('Invalid image format. Please upload a JPG, PNG, or WebP image.');
  const filename = `${productId}-${Date.now()}.${parsed.ext}`;
  const dest = path.join(IMAGES_DIR, filename);
  fs.writeFileSync(dest, parsed.buffer);
  if (fs.existsSync(DOCS_DIR)) {
    try {
      if (!fs.existsSync(DOCS_IMAGES_DIR)) fs.mkdirSync(DOCS_IMAGES_DIR, { recursive: true });
      fs.writeFileSync(path.join(DOCS_IMAGES_DIR, filename), parsed.buffer);
    } catch (err) {
      console.warn('Could not mirror uploaded image to docs:', err.message);
    }
  }
  return `./images/products/${filename}`;
}

function saveOrder(order) {
  const existing = readJson(ORDERS_FILE, []);
  existing.unshift(order);
  writeJsonAtomic(ORDERS_FILE, existing.slice(0, 500));
}

function generateOrderRef() {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `ORV-${ym}-${rand}`;
}

// ---------------------------------------------------------------------------
// Secure Admin Auth (scrypt + timingSafeEqual + HttpOnly session cookie)
// Zero hardcoded passwords — configured via env vars or first-run /admin setup
// ---------------------------------------------------------------------------
function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const hashHex = crypto.scryptSync(String(password), saltHex, 64).toString('hex');
  return { salt: saltHex, hash: hashHex };
}

function verifyPassword(password, saltHex, expectedHashHex) {
  try {
    const derived = crypto.scryptSync(String(password), saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getAdminAuthRecord() {
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
    const { salt, hash } = hashPassword(process.env.ADMIN_PASSWORD, 'env-managed-salt-v1');
    return {
      source: 'env',
      username: process.env.ADMIN_USERNAME.trim().toLowerCase(),
      salt,
      hash
    };
  }
  if (fs.existsSync(AUTH_FILE)) {
    const saved = readJson(AUTH_FILE, null);
    if (saved && saved.username && saved.salt && saved.hash) {
      return { source: 'file', ...saved };
    }
  }
  return null;
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function setSessionCookie(res, token) {
  const secure = process.env.K_SERVICE || process.env.NODE_ENV === 'production';
  const flags = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (secure) flags.push('Secure');
  res.setHeader('Set-Cookie', flags.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function createSession(username) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getAuthenticatedSession(req) {
  const cookies = parseCookies(req);
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const token = cookies[SESSION_COOKIE] || bearer;
  if (!token) return null;
  const sess = sessions.get(token);
  if (!sess) return null;
  if (sess.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { token, ...sess };
}

function requireAdmin(req, res, next) {
  const sess = getAuthenticatedSession(req);
  if (!sess) {
    return res.status(401).json({ error: 'Admin sign-in required.' });
  }
  req.adminSession = sess;
  next();
}

function checkRateLimit(ip) {
  const entry = loginAttempts.get(ip);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) {
    const secs = Math.ceil((entry.lockedUntil - Date.now()) / 1000);
    return { allowed: false, retryAfterSec: secs };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const entry = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS;
    entry.count = 0;
  }
  loginAttempts.set(ip, entry);
}

// ---------------------------------------------------------------------------
// Middleware & Static Routes
// ---------------------------------------------------------------------------
ensureDirs();
app.use(express.json({ limit: '6mb' }));

// Clean route for /admin
app.get('/admin', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.use(
  '/images',
  express.static(path.join(PUBLIC_DIR, 'images'), {
    maxAge: '7d',
    immutable: false
  })
);
app.use('/videos', express.static(path.join(PUBLIC_DIR, 'videos'), { maxAge: '7d' }));

// Expose only public catalog JSON under /data (never admin-auth.json or orders.json!)
app.get('/data/:file', (req, res) => {
  const safeFiles = new Set(['products.json', 'collections.json', 'config.json', 'reels.json', 'reviews.json']);
  const name = path.basename(req.params.file);
  if (!safeFiles.has(name)) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(path.join(DATA_DIR, name));
});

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

// ---------------------------------------------------------------------------
// Public Storefront API
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', brand: STORE_CONFIG.brandName, adminReady: true });
});

app.get('/api/config', (_req, res) => {
  const diskConfig = readJson(CONFIG_FILE, STORE_CONFIG);
  res.json({ ...STORE_CONFIG, ...diskConfig });
});

app.get('/api/collections', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.json(readJson(COLLECTIONS_FILE, []));
});

app.get('/api/reels', (_req, res) => {
  res.json(readJson(path.join(DATA_DIR, 'reels.json'), []));
});

app.get('/api/reviews', (_req, res) => {
  res.json(readJson(path.join(DATA_DIR, 'reviews.json'), []));
});

app.get('/api/products', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
  const { category, collection, status, q, sort } = req.query;

  let filtered = products;
  if (category && category !== 'all') {
    filtered = filtered.filter(
      (p) => p.category.toLowerCase() === String(category).toLowerCase()
    );
  }
  if (collection && collection !== 'all') {
    filtered = filtered.filter((p) => p.collectionId === String(collection));
  }
  if (status && status !== 'all' && ALLOWED_STATUSES.has(String(status))) {
    filtered = filtered.filter((p) => p.status === String(status));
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
    return res.status(400).json({ error: 'Your shopping cart is empty.' });
  }

  const catalog = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
  const catalogMap = new Map(catalog.map((p) => [p.id, p]));

  const verifiedItems = [];
  let subtotal = 0;

  for (const item of items) {
    const prod = catalogMap.get(item.id);
    if (!prod || prod.status !== 'in_stock') continue;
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
    return res.status(400).json({ error: 'No currently in-stock products found in your cart.' });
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

// ---------------------------------------------------------------------------
// Admin Auth Routes
// ---------------------------------------------------------------------------
app.get('/api/admin/status', (req, res) => {
  const auth = getAdminAuthRecord();
  const sess = getAuthenticatedSession(req);
  res.json({
    setupRequired: !auth,
    authenticated: Boolean(sess),
    username: sess ? sess.username : null,
    docsSyncEnabled: fs.existsSync(DOCS_DIR)
  });
});

app.post('/api/admin/setup', (req, res) => {
  if (getAdminAuthRecord()) {
    return res.status(409).json({ error: 'Admin account is already configured. Please sign in.' });
  }
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (username.length < 3 || !/^[a-z0-9._@-]+$/.test(username)) {
    return res.status(400).json({ error: 'Enter a valid username (min 3 characters: letters, numbers, . _ @ -).' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }
  const { salt, hash } = hashPassword(password);
  writeJsonAtomic(AUTH_FILE, {
    username,
    salt,
    hash,
    createdAt: new Date().toISOString()
  });
  const token = createSession(username);
  setSessionCookie(res, token);
  res.status(201).json({ ok: true, username });
});

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip || 'local';
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` });
  }

  const auth = getAdminAuthRecord();
  if (!auth) {
    return res.status(400).json({ error: 'No admin account configured yet. Complete first-time setup.' });
  }

  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const validUser = username === auth.username;
  const validPass = verifyPassword(password, auth.salt, auth.hash);

  if (!validUser || !validPass) {
    recordFailedLogin(ip);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  loginAttempts.delete(ip);
  const token = createSession(auth.username);
  setSessionCookie(res, token);
  res.json({ ok: true, username: auth.username });
});

app.post('/api/admin/logout', (req, res) => {
  const sess = getAuthenticatedSession(req);
  if (sess) sessions.delete(sess.token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/admin/password', requireAdmin, (req, res) => {
  const auth = getAdminAuthRecord();
  if (!auth || auth.source === 'env') {
    return res.status(400).json({ error: 'Password is managed via environment variables.' });
  }
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!verifyPassword(currentPassword, auth.salt, auth.hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
  }
  const { salt, hash } = hashPassword(newPassword);
  writeJsonAtomic(AUTH_FILE, {
    ...auth,
    salt,
    hash,
    updatedAt: new Date().toISOString()
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Protected Admin Product & Order CRUD API
// ---------------------------------------------------------------------------
app.get('/api/admin/products', requireAdmin, (_req, res) => {
  const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
  const collections = readJson(COLLECTIONS_FILE, []);
  const orders = readJson(ORDERS_FILE, []);
  res.json({
    products,
    collections,
    stats: {
      total: products.length,
      inStock: products.filter((p) => p.status === 'in_stock').length,
      outOfStock: products.filter((p) => p.status === 'out_of_stock').length,
      comingSoon: products.filter((p) => p.status === 'coming_soon').length,
      orders: orders.length
    }
  });
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  try {
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 120);
    const category = String(body.category || '').trim().slice(0, 60);
    const price = Math.max(0, Math.round(Number(body.price) || 0));
    const mrp = Math.max(price, Math.round(Number(body.mrp) || price));
    const status = ALLOWED_STATUSES.has(body.status) ? body.status : 'in_stock';

    if (!title) return res.status(400).json({ error: 'Product title is required.' });
    if (!category) return res.status(400).json({ error: 'Category is required.' });
    if (price <= 0) return res.status(400).json({ error: 'Please enter a valid price greater than 0.' });

    const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
    const collections = readJson(COLLECTIONS_FILE, []);
    const matchedCol = collections.find(
      (c) => c.id === body.collectionId || c.category === category
    );
    const collectionId = matchedCol ? matchedCol.id : slugify(category) || 'general';
    const collectionName = matchedCol
      ? matchedCol.name
      : String(body.collectionName || category).trim().slice(0, 80);

    const baseId = slugify(title) || `piece-${Date.now()}`;
    let id = baseId;
    let suffix = 2;
    while (products.some((p) => p.id === id)) {
      id = `${baseId}-${suffix++}`;
    }

    let code = String(body.code || '').trim().toUpperCase().slice(0, 24);
    if (!code) {
      const catPrefix = category.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X');
      code = `ORV-${catPrefix}-${String(products.length + 1).padStart(2, '0')}`;
    }

    let imagePath = './images/products/full-set-red-gold-01.webp';
    if (body.imageData) {
      imagePath = saveUploadedImage(id, body.imageData);
    } else if (body.imageUrl && String(body.imageUrl).trim()) {
      const rawUrl = String(body.imageUrl).trim();
      if (!/^(\.\/|\/|https?:\/\/)/i.test(rawUrl)) {
        return res.status(400).json({ error: 'Image URL must start with http://, https://, or ./' });
      }
      imagePath = rawUrl;
    }

    const highlights = Array.isArray(body.highlights)
      ? body.highlights.map((h) => String(h).trim()).filter(Boolean).slice(0, 6)
      : String(body.highlights || '')
          .split('\n')
          .map((h) => h.trim())
          .filter(Boolean)
          .slice(0, 6);

    const priceRange =
      String(body.priceRange || '').trim() ||
      (mrp > price
        ? `₹${price.toLocaleString('en-IN')} – ₹${mrp.toLocaleString('en-IN')}`
        : `₹${price.toLocaleString('en-IN')}`);

    const newProduct = normalizeProduct({
      id,
      code,
      title,
      collectionId,
      collectionName,
      category,
      price,
      mrp,
      priceRange,
      badge: String(body.badge || '').trim().slice(0, 36),
      featured: Boolean(body.featured),
      description: String(body.description || 'Curated by OROVELLA — crafted for effortless everyday elegance.').trim().slice(0, 600),
      highlights: highlights.length
        ? highlights
        : ['Curated OROVELLA design', 'Signature protective packaging'],
      image: imagePath,
      imageLarge: imagePath,
      width: 440,
      height: 550,
      sourceFile: 'admin-added',
      status,
      inStock: status === 'in_stock',
      createdAt: new Date().toISOString()
    });

    products.unshift(newProduct);
    saveCatalog(products);
    res.status(201).json(newProduct);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not add product.' });
  }
});

app.patch('/api/admin/products/:id', requireAdmin, (req, res) => {
  try {
    const id = req.params.id;
    const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
    const idx = products.findIndex((p) => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const current = products[idx];
    const body = req.body || {};
    const updated = { ...current };

    if (body.title !== undefined) {
      const t = String(body.title).trim().slice(0, 120);
      if (!t) return res.status(400).json({ error: 'Title cannot be empty.' });
      updated.title = t;
    }
    if (body.code !== undefined) updated.code = String(body.code).trim().toUpperCase().slice(0, 24);
    if (body.category !== undefined) updated.category = String(body.category).trim().slice(0, 60);
    if (body.collectionId !== undefined) {
      const cols = readJson(COLLECTIONS_FILE, []);
      const col = cols.find((c) => c.id === body.collectionId);
      if (col) {
        updated.collectionId = col.id;
        updated.collectionName = col.name;
      }
    }
    if (body.price !== undefined) {
      const pr = Math.round(Number(body.price));
      if (!Number.isFinite(pr) || pr <= 0) {
        return res.status(400).json({ error: 'Price must be greater than 0.' });
      }
      updated.price = pr;
    }
    if (body.mrp !== undefined) updated.mrp = Math.max(updated.price, Math.round(Number(body.mrp) || updated.price));
    if (body.priceRange !== undefined) updated.priceRange = String(body.priceRange).trim().slice(0, 48);
    if (body.badge !== undefined) updated.badge = String(body.badge).trim().slice(0, 36);
    if (body.featured !== undefined) updated.featured = Boolean(body.featured);
    if (body.description !== undefined) updated.description = String(body.description).trim().slice(0, 600);
    if (body.highlights !== undefined) {
      updated.highlights = Array.isArray(body.highlights)
        ? body.highlights.map((h) => String(h).trim()).filter(Boolean).slice(0, 6)
        : String(body.highlights).split('\n').map((h) => h.trim()).filter(Boolean).slice(0, 6);
    }
    if (body.status !== undefined) {
      if (!ALLOWED_STATUSES.has(body.status)) {
        return res.status(400).json({ error: 'Invalid status. Use in_stock, out_of_stock, or coming_soon.' });
      }
      updated.status = body.status;
      updated.inStock = body.status === 'in_stock';
    }
    if (body.imageData) {
      const saved = saveUploadedImage(id, body.imageData);
      updated.image = saved;
      updated.imageLarge = saved;
    } else if (body.imageUrl && String(body.imageUrl).trim()) {
      const rawUrl = String(body.imageUrl).trim();
      if (!/^(\.\/|\/|https?:\/\/)/i.test(rawUrl)) {
        return res.status(400).json({ error: 'Image URL must start with http://, https://, or ./' });
      }
      updated.image = rawUrl;
      updated.imageLarge = rawUrl;
    }

    updated.updatedAt = new Date().toISOString();
    products[idx] = normalizeProduct(updated);
    saveCatalog(products);
    res.json(products[idx]);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not update product.' });
  }
});

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
  const idx = products.findIndex((p) => p.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Product not found.' });
  }
  const [removed] = products.splice(idx, 1);
  saveCatalog(products);
  res.json({ ok: true, deletedId: removed.id, remaining: products.length });
});

app.get('/api/admin/orders', requireAdmin, (_req, res) => {
  res.json(readJson(ORDERS_FILE, []));
});

app.patch('/api/admin/orders/:orderRef', requireAdmin, (req, res) => {
  const allowed = new Set(['whatsapp_initiated', 'confirmed', 'shipped', 'delivered', 'cancelled']);
  const nextStatus = String(req.body?.status || '');
  if (!allowed.has(nextStatus)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }
  const orders = readJson(ORDERS_FILE, []);
  const order = orders.find((o) => o.orderRef === req.params.orderRef);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  order.status = nextStatus;
  order.updatedAt = new Date().toISOString();
  writeJsonAtomic(ORDERS_FILE, orders);
  res.json(order);
});

app.get('/api/admin/export', requireAdmin, (_req, res) => {
  const products = readJson(PRODUCTS_FILE, []).map(normalizeProduct);
  res.setHeader('Content-Disposition', 'attachment; filename="products.json"');
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(products, null, 2));
});

// SPA fallback for clean paths
app.use((_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`OROVELLA storefront running at http://localhost:${PORT}`);
  console.log(`OROVELLA Admin Dashboard at http://localhost:${PORT}/admin`);
});
