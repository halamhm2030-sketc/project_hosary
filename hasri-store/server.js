const express = require('express');
const compression = require('compression');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const configuredAdminPath = String(process.env.ADMIN_SECRET_PATH || '/admin').trim();
const adminPath = configuredAdminPath.startsWith('/') && !configuredAdminPath.startsWith('//')
  ? configuredAdminPath
  : '/admin';

// All browser-facing static assets (Tailwind-inlined HTML companion assets, images and local fonts) live in public/.
const publicDir = path.join(__dirname, 'public');
const uploadsDir = path.join(publicDir, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// High-speed Gzip compression (skip SSE stream so chunks flush immediately)
app.use(compression({
  filter: (req, res) => {
    if (req.path === '/api/stream') return false;
    return compression.filter(req, res);
  }
}));

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '512kb' }));

const isProduction = process.env.NODE_ENV === 'production';
function normalizeHttpOrigin(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch (_) {
    return '';
  }
}
const configuredCorsOrigins = new Set([
  process.env.CORS_ALLOWED_ORIGINS || '',
  process.env.STORE_URL || '',
  process.env.RENDER_EXTERNAL_URL || ''
].flatMap(value => String(value).split(','))
  .map(normalizeHttpOrigin)
  .filter(Boolean));

// Security & preview-compatible HTTP headers
app.use((req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const origin = req.get('Origin');
  if (origin) {
    const normalizedOrigin = normalizeHttpOrigin(origin);
    const requestOrigin = normalizeHttpOrigin(`${req.protocol}://${req.get('host')}`);
    const originAllowed = !isProduction || Boolean(
      normalizedOrigin && (normalizedOrigin === requestOrigin || configuredCorsOrigins.has(normalizedOrigin))
    );
    if (!originAllowed) {
      return res.status(403).json({ error: 'هذا النطاق غير مخوّل للوصول إلى المتجر' });
    }
    res.setHeader('Access-Control-Allow-Origin', isProduction ? normalizedOrigin : '*');
    res.vary('Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Keep the dynamic storefront (including its environment-aware admin button) as the canonical home page.
app.get('/index.html', (req, res) => res.redirect(302, '/'));

// Serve static assets with smart caching & strict content-type protection
app.use('/uploads', (req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  next();
}, express.static(uploadsDir, {
  maxAge: '7d',
  fallthrough: true,
  dotfiles: 'deny',
  immutable: true
}));
app.use(express.static(publicDir, {
  index: false,
  maxAge: '1h',
  fallthrough: true,
  dotfiles: 'deny',
  setHeaders(res, filePath) {
    if (filePath.toLowerCase().endsWith('.woff2')) {
      res.setHeader('Content-Type', 'font/woff2');
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    }
  }
}));

// ==========================================
// In-Memory Cache Layer (20,000+ Visitors Ready)
// ==========================================
const cache = new Map();
function getCached(key, ttlMs, computeFn) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  const value = computeFn();
  cache.set(key, { value, expiresAt: now + ttlMs });
  return value;
}
function invalidateCatalogCache() {
  cache.clear();
}

// ==========================================
// Real-Time Server-Sent Events (SSE)
// ==========================================
const sseClients = new Set();
function broadcastEvent(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(msg);
    } catch (_) {
      sseClients.delete(client);
    }
  }
}

app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  res.write(`event: connected\ndata: {"ok":true}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// ==========================================
// Lightweight Rate Limiter (Anti-Spam)
// ==========================================
const rateLimits = new Map();
function rateLimit(maxReqs, windowMs) {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const record = rateLimits.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > record.resetAt) {
      record.count = 0;
      record.resetAt = now + windowMs;
    }
    record.count += 1;
    rateLimits.set(key, record);
    if (record.count > maxReqs) {
      return res.status(429).json({ error: 'طلبات كثيرة جداً خلال وقت قصير، يرجى الانتظار قليلاً والمحاولة مجدداً.' });
    }
    next();
  };
}

// ==========================================
// Cryptographic Password Hashing, Lockout & Expiring Admin Sessions
// ==========================================
const activeAdminSessions = new Map(); // token -> expiresAt
const loginFailures = new Map(); // ip -> { count, lockedUntil }
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function hashSecret(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

// Preferred modern name plus legacy alias. Initialize only an unconfigured database; never overwrite an existing password.
const initialAdminPassword = String(process.env.ADMIN_INITIAL_PASSWORD || process.env.ADMIN_INITIAL_PIN || '').trim();
const currentAdminPassword = db.prepare("SELECT value FROM settings WHERE key = 'admin_pin'").get();
if ((!currentAdminPassword || !currentAdminPassword.value) && initialAdminPassword) {
  if (initialAdminPassword.length < 8 || initialAdminPassword.length > 256) {
    throw new Error('ADMIN_INITIAL_PASSWORD (or legacy ADMIN_INITIAL_PIN) must contain 8 to 256 characters');
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('admin_pin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(hashSecret(initialAdminPassword));
}

function verifySecret(plain, stored) {
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const [, salt, hashHex] = stored.split('$');
    if (!salt || !hashHex) return false;
    const candidate = crypto.scryptSync(String(plain), salt, 64);
    const expected = Buffer.from(hashHex, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  }
  // Timing-safe check for an existing plaintext PIN before automatic upgrade to scrypt
  const a = Buffer.from(String(plain));
  const b = Buffer.from(String(stored));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isRealImageBuffer(buf) {
  if (!buf || buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return true;
  // GIF: GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return true;
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return true;
  return false;
}

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

function getPublicSettings() {
  const all = getSettingsMap();
  return {
    whatsapp_number: all.whatsapp_number || '963900000000',
    syp_rate: Number(all.syp_rate) || 15000,
    store_name: all.store_name || 'حصري للتجارة',
    store_subtitle: all.store_subtitle || 'اكسسوارات وتجهيزات السيارات',
    announcement: all.announcement || ''
  };
}

function formatProductRow(row) {
  let colors = ['أسود'];
  try {
    const parsed = JSON.parse(row.colors_json);
    if (Array.isArray(parsed) && parsed.length > 0) colors = parsed;
  } catch (_) {}
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    price_usd: Number(row.price_usd),
    old_price_usd: row.old_price_usd ? Number(row.old_price_usd) : null,
    stock: Number(row.stock),
    colors,
    image_url: row.image_url || '',
    icon: row.icon || 'sparkles',
    is_new: Boolean(row.is_new),
    is_active: Boolean(row.is_active),
    sold_count: Number(row.sold_count || 0),
    created_at: row.created_at
  };
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const expiresAt = token ? activeAdminSessions.get(token) : null;
  if (!expiresAt || Date.now() > expiresAt) {
    if (token) activeAdminSessions.delete(token);
    return res.status(401).json({ error: 'يرجى تسجيل الدخول إلى لوحة التحكم أولاً' });
  }
  next();
}

// ==========================================
// Multer Upload Configuration
// ==========================================
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadsDir),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext) ? ext : '.jpg';
    cb(null, `prod-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safeExt}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }
});

// ==========================================
// Public Storefront APIs
// ==========================================

// Bootstrap endpoint: loads store settings, categories & "وصل حديثاً" in one fast cached call
app.get('/api/bootstrap', (req, res) => {
  const data = getCached('bootstrap', 30000, () => {
    const settings = getPublicSettings();

    const newRows = db.prepare(`
      SELECT * FROM products
      WHERE is_active = 1 AND is_new = 1
      ORDER BY id DESC
      LIMIT 12
    `).all();

    const catRows = db.prepare(`
      SELECT category, COUNT(*) AS count
      FROM products
      WHERE is_active = 1
      GROUP BY category
      ORDER BY count DESC
    `).all();

    const totalActive = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1').get().cnt;

    return {
      settings,
      newArrivals: newRows.map(formatProductRow),
      categories: catRows,
      totalProducts: totalActive
    };
  });

  res.json(data);
});

// Paginated, searchable, filterable product catalog
app.get('/api/products', (req, res) => {
  const category = (req.query.category || 'all').trim();
  const q = (req.query.q || '').trim();
  const sort = (req.query.sort || 'newest').trim();
  const onlyNew = req.query.onlyNew === '1';
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const limit = Math.min(48, Math.max(1, parseInt(req.query.limit || '12', 10) || 12));
  const offset = (page - 1) * limit;

  const cacheKey = `products:${category}:${q}:${sort}:${onlyNew}:${page}:${limit}`;
  const result = getCached(cacheKey, 20000, () => {
    const where = ['is_active = 1'];
    const params = {};

    if (category && category !== 'all') {
      where.push('category = @category');
      params.category = category;
    }
    if (onlyNew) {
      where.push('is_new = 1');
    }
    if (q) {
      where.push('(name LIKE @q OR description LIKE @q OR category LIKE @q)');
      params.q = `%${q}%`;
    }

    let orderBy = 'id DESC';
    if (sort === 'price_asc') orderBy = 'price_usd ASC, id DESC';
    else if (sort === 'price_desc') orderBy = 'price_usd DESC, id DESC';
    else if (sort === 'popular') orderBy = 'sold_count DESC, id DESC';

    const whereSql = where.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE ${whereSql}`).get(params).cnt;
    const rows = db.prepare(`
      SELECT * FROM products
      WHERE ${whereSql}
      ORDER BY ${orderBy}
      LIMIT @limit OFFSET @offset
    `).all({ ...params, limit, offset });

    return {
      items: rows.map(formatProductRow),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit))
    };
  });

  res.json(result);
});

// Create Order (Transactional stock verification + Order ID generation)
const createOrderTx = db.transaction((payload) => {
  const { customer_name, customer_phone, governorate, address, payment_method, notes, currency_used, items } = payload;
  const settings = getPublicSettings();
  const sypRateSnapshot = Number(settings.syp_rate) || 15000;

  const getProd = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1');
  const deductStock = db.prepare('UPDATE products SET stock = stock - @qty, sold_count = sold_count + @qty, updated_at = datetime(\'now\') WHERE id = @id');

  const verifiedItems = [];
  let totalUsd = 0;

  for (const reqItem of items) {
    const qty = Math.max(1, parseInt(reqItem.qty, 10) || 1);
    const prod = getProd.get(reqItem.id);
    if (!prod) {
      throw new Error(`المنتج المطلوب غير متوفر حالياً`);
    }
    if (prod.stock < qty) {
      if (prod.stock <= 0) {
        throw new Error(`عذراً، نفد مخزون "${prod.name}" للتو`);
      }
      throw new Error(`عذراً، المتوفر حالياً من "${prod.name}" هو ${prod.stock} قطع فقط`);
    }

    const lineUsd = Number((prod.price_usd * qty).toFixed(2));
    totalUsd += lineUsd;

    verifiedItems.push({
      id: prod.id,
      name: prod.name,
      color: String(reqItem.color || 'أسود').slice(0, 40),
      qty,
      price_usd: Number(prod.price_usd)
    });

    deductStock.run({ id: prod.id, qty });
  }

  totalUsd = Number(totalUsd.toFixed(2));

  // Generate sequential human-friendly order code HSR-100X
  const lastOrder = db.prepare('SELECT id FROM orders ORDER BY id DESC LIMIT 1').get();
  const nextNum = 1001 + (lastOrder ? lastOrder.id : 0);
  const orderCode = `HSR-${nextNum}`;

  const insertOrder = db.prepare(`
    INSERT INTO orders (
      order_code, customer_name, customer_phone, governorate, address,
      payment_method, notes, currency_used, syp_rate_snapshot, total_usd, status, items_json
    ) VALUES (
      @order_code, @customer_name, @customer_phone, @governorate, @address,
      @payment_method, @notes, @currency_used, @syp_rate_snapshot, @total_usd, 'new', @items_json
    )
  `);

  const info = insertOrder.run({
    order_code: orderCode,
    customer_name,
    customer_phone,
    governorate,
    address,
    payment_method,
    notes,
    currency_used,
    syp_rate_snapshot: sypRateSnapshot,
    total_usd: totalUsd,
    items_json: JSON.stringify(verifiedItems)
  });

  return {
    id: info.lastInsertRowid,
    order_code: orderCode,
    total_usd: totalUsd,
    total_syp: Math.round(totalUsd * sypRateSnapshot),
    currency_used,
    syp_rate: sypRateSnapshot,
    syp_rate_snapshot: sypRateSnapshot,
    whatsapp_number: settings.whatsapp_number,
    items: verifiedItems
  };
});

async function notifyTelegramNewOrder(order) {
  const botToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!botToken || !chatId) return;

  const rate = Number(order.syp_rate_snapshot || order.syp_rate) || 15000;
  const itemLines = (order.items || []).slice(0, 25).map(item =>
    `• ${String(item.name || 'صنف').slice(0, 90)} × ${item.qty} — $${Number(item.price_usd * item.qty).toFixed(2)}`
  );
  const lines = [
    '🛍️ طلب جديد — حُصَري للتجارة',
    `رقم الطلب: ${order.order_code}`,
    `الزبون: ${order.customer_name}`,
    `الهاتف: ${order.customer_phone}`,
    `المحافظة: ${order.governorate}`,
    order.address ? `العنوان: ${order.address}` : '',
    `الدفع: ${order.payment_method}`,
    `الأصناف:`,
    ...itemLines,
    (order.items || []).length > 25 ? `… و ${(order.items || []).length - 25} أصناف أخرى` : '',
    `الإجمالي: $${Number(order.total_usd).toFixed(2)} — ${Math.round(Number(order.total_usd) * rate).toLocaleString('en-US')} ل.س`,
    `سعر الصرف المحفوظ: ${rate.toLocaleString('en-US')} ل.س / $1`,
    order.notes ? `ملاحظات: ${String(order.notes).slice(0, 300)}` : ''
  ].filter(Boolean);
  const text = lines.join('\n').slice(0, 3900);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error('Telegram API rejected the notification');
  } finally {
    clearTimeout(timeout);
  }
}

app.post('/api/orders', rateLimit(20, 60 * 1000), (req, res) => {
  try {
    const customer_name = String(req.body.customer_name || '').trim().slice(0, 120);
    const customer_phone = String(req.body.customer_phone || '').trim().slice(0, 32);
    const governorate = String(req.body.governorate || '').trim().slice(0, 60);
    const address = String(req.body.address || '').trim().slice(0, 250);
    const payment_method = String(req.body.payment_method || '').trim().slice(0, 80);
    const supportedPaymentMethods = new Set(['شام كاش', 'الدفع عند الاستلام', 'الدفع عند مركز حصري']);
    const notes = String(req.body.notes || '').trim().slice(0, 400);
    const currency_used = req.body.currency_used === 'SYP' ? 'SYP' : 'USD';
    const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 50) : [];

    if (!customer_name || !customer_phone || !governorate) {
      return res.status(400).json({ error: 'يرجى تعبئة الاسم ورقم الهاتف والمحافظة' });
    }
    if (!supportedPaymentMethods.has(payment_method)) {
      return res.status(400).json({ error: 'طريقة الدفع المختارة غير مدعومة' });
    }
    if (items.length === 0) {
      return res.status(400).json({ error: 'سلة المشتريات فارغة' });
    }

    const created = createOrderTx({
      customer_name,
      customer_phone,
      governorate,
      address,
      payment_method,
      notes,
      currency_used,
      items
    });

    invalidateCatalogCache();
    broadcastEvent('new_order', {
      order_code: created.order_code,
      customer_name,
      governorate,
      total_usd: created.total_usd
    });
    broadcastEvent('catalog_updated', { reason: 'stock_change' });

    // Database commit and the HTTP response must not depend on Telegram availability.
    notifyTelegramNewOrder({
      ...created,
      customer_name,
      customer_phone,
      governorate,
      address,
      payment_method,
      notes
    }).catch(() => console.error(`[telegram] Notification delivery failed for ${created.order_code}.`));

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message || 'تعذر تسجيل الطلب' });
  }
});

// Track Order Status by Order Code or Phone Number
app.get('/api/orders/track', rateLimit(30, 60 * 1000), (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    return res.status(400).json({ error: 'يرجى إدخال رقم الطلب (مثال: HSR-1001) أو رقم الهاتف' });
  }

  const normalizedCode = q.toUpperCase();
  const rows = db.prepare(`
    SELECT order_code, customer_name, governorate, payment_method, currency_used, syp_rate_snapshot, total_usd, status, items_json, created_at
    FROM orders
    WHERE UPPER(order_code) = @code OR customer_phone = @raw
    ORDER BY id DESC
    LIMIT 5
  `).all({ code: normalizedCode, raw: q });

  if (rows.length === 0) {
    return res.status(404).json({ error: 'لم يتم العثور على طلب مطابق لهذا الرقم' });
  }

  const formatted = rows.map(r => ({
    ...r,
    items: JSON.parse(r.items_json || '[]')
  }));

  res.json({ orders: formatted });
});

// ==========================================
// Admin Dashboard APIs
// ==========================================
app.post('/api/admin/login', rateLimit(10, 15 * 60 * 1000), (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const failRecord = loginFailures.get(ip);
  if (failRecord && failRecord.lockedUntil > Date.now()) {
    return res.status(429).json({ error: 'تم إيقاف المحاولات مؤقتاً لمدة 15 دقيقة لحماية الحساب من التخمين' });
  }

  const password = String(req.body.password ?? req.body.pin ?? '').trim();
  if (password.length > 256) {
    return res.status(400).json({ error: 'كلمة المرور طويلة جداً' });
  }
  const storedPassword = getSettingsMap().admin_pin || '';
  if (!storedPassword) {
    return res.status(503).json({ error: 'لوحة الإدارة غير مهيأة بعد؛ عيّني ADMIN_INITIAL_PASSWORD في إعدادات الاستضافة ثم أعيدي تشغيل الخدمة' });
  }
  if (!verifySecret(password, storedPassword)) {
    const count = (failRecord ? failRecord.count : 0) + 1;
    loginFailures.set(ip, {
      count,
      lockedUntil: count >= 5 ? Date.now() + 15 * 60 * 1000 : 0
    });
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
  }

  // Upgrade any legacy plaintext credential to a salted scrypt password hash automatically.
  if (!storedPassword.startsWith('scrypt$')) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('admin_pin', hashSecret(password));
  }

  loginFailures.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  activeAdminSessions.set(token, Date.now() + SESSION_TTL_MS);
  res.json({ token });
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const settings = getSettingsMap();
  const sypRate = Number(settings.syp_rate) || 15000;

  const orderAgg = db.prepare(`
    SELECT
      COUNT(*) AS total_orders,
      SUM(CASE WHEN status != 'cancelled' THEN total_usd ELSE 0 END) AS revenue_usd,
      SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_orders,
      SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing_orders,
      COUNT(DISTINCT customer_phone) AS unique_customers
    FROM orders
  `).get();

  const prodAgg = db.prepare(`
    SELECT
      COUNT(*) AS total_products,
      SUM(CASE WHEN is_new = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS new_arrivals_count,
      SUM(CASE WHEN stock <= 5 THEN 1 ELSE 0 END) AS low_stock_count
    FROM products
  `).get();

  const lowStockItems = db.prepare(`
    SELECT id, name, stock, category FROM products
    WHERE stock <= 5
    ORDER BY stock ASC
    LIMIT 6
  `).all();

  const topProducts = db.prepare(`
    SELECT id, name, sold_count, stock, price_usd FROM products
    ORDER BY sold_count DESC
    LIMIT 5
  `).all();

  res.json({
    settings: {
      whatsapp_number: settings.whatsapp_number,
      syp_rate: sypRate,
      store_name: settings.store_name,
      store_subtitle: settings.store_subtitle,
      announcement: settings.announcement
    },
    kpis: {
      total_orders: orderAgg.total_orders || 0,
      revenue_usd: Number((orderAgg.revenue_usd || 0).toFixed(2)),
      new_orders: orderAgg.new_orders || 0,
      processing_orders: orderAgg.processing_orders || 0,
      unique_customers: orderAgg.unique_customers || 0,
      total_products: prodAgg.total_products || 0,
      new_arrivals_count: prodAgg.new_arrivals_count || 0,
      low_stock_count: prodAgg.low_stock_count || 0
    },
    lowStockItems,
    topProducts
  });
});

app.get('/api/admin/products', requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    rows = db.prepare(`
      SELECT * FROM products
      WHERE name LIKE @q OR category LIKE @q OR description LIKE @q
      ORDER BY id DESC
    `).all({ q: `%${q}%` });
  } else {
    rows = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  }
  res.json({ items: rows.map(formatProductRow) });
});

app.post('/api/admin/upload', requireAdmin, upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'لم يتم اختيار صورة' });
  }
  try {
    const fd = fs.openSync(req.file.path, 'r');
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    if (!isRealImageBuffer(head)) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'الملف المرفوع ليس صورة صالحة (مسموح فقط JPG, PNG, WEBP, GIF)' });
    }
  } catch (_) {
    return res.status(400).json({ error: 'تعذر التحقق من ملف الصورة' });
  }
  res.json({ image_url: `/uploads/${req.file.filename}` });
});

app.post('/api/admin/products', requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const category = String(req.body.category || 'إكسسوارات داخلية').trim();
  const price_usd = Number(req.body.price_usd);
  const old_price_usd = req.body.old_price_usd ? Number(req.body.old_price_usd) : null;
  const stock = Math.max(0, parseInt(req.body.stock ?? '20', 10) || 0);
  const colors = Array.isArray(req.body.colors) && req.body.colors.length > 0
    ? req.body.colors.map(c => String(c).trim()).filter(Boolean)
    : ['أسود'];
  const image_url = String(req.body.image_url || '').trim();
  const icon = String(req.body.icon || 'sparkles').trim();
  const is_new = req.body.is_new === false ? 0 : 1; // Default TRUE so new shop items show immediately!
  const is_active = req.body.is_active === false ? 0 : 1;

  if (!name || !description || isNaN(price_usd) || price_usd <= 0) {
    return res.status(400).json({ error: 'يرجى إدخال اسم الصنف والوصف والسعر بشكل صحيح' });
  }

  const info = db.prepare(`
    INSERT INTO products (name, description, category, price_usd, old_price_usd, stock, colors_json, image_url, icon, is_new, is_active)
    VALUES (@name, @description, @category, @price_usd, @old_price_usd, @stock, @colors_json, @image_url, @icon, @is_new, @is_active)
  `).run({
    name,
    description,
    category,
    price_usd,
    old_price_usd,
    stock,
    colors_json: JSON.stringify(colors),
    image_url,
    icon,
    is_new,
    is_active
  });

  const createdRow = db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid);
  const product = formatProductRow(createdRow);

  invalidateCatalogCache();
  if (product.is_active && product.is_new) {
    broadcastEvent('new_arrival', { product });
  } else {
    broadcastEvent('catalog_updated', { reason: 'product_added' });
  }

  res.status(201).json({ product });
});

app.put('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: 'الصنف غير موجود' });
  }

  const currentFormatted = formatProductRow(existing);
  const name = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
  const description = req.body.description !== undefined ? String(req.body.description).trim() : existing.description;
  const category = req.body.category !== undefined ? String(req.body.category).trim() : existing.category;
  const price_usd = req.body.price_usd !== undefined ? Number(req.body.price_usd) : existing.price_usd;
  const old_price_usd = req.body.old_price_usd !== undefined
    ? (req.body.old_price_usd ? Number(req.body.old_price_usd) : null)
    : existing.old_price_usd;
  const stock = req.body.stock !== undefined ? Math.max(0, parseInt(req.body.stock, 10) || 0) : existing.stock;
  const colors = Array.isArray(req.body.colors) && req.body.colors.length > 0
    ? req.body.colors.map(c => String(c).trim()).filter(Boolean)
    : currentFormatted.colors;
  const image_url = req.body.image_url !== undefined ? String(req.body.image_url).trim() : existing.image_url;
  const icon = req.body.icon !== undefined ? String(req.body.icon).trim() : existing.icon;
  const is_new = req.body.is_new !== undefined ? (req.body.is_new ? 1 : 0) : existing.is_new;
  const is_active = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE products SET
      name = @name,
      description = @description,
      category = @category,
      price_usd = @price_usd,
      old_price_usd = @old_price_usd,
      stock = @stock,
      colors_json = @colors_json,
      image_url = @image_url,
      icon = @icon,
      is_new = @is_new,
      is_active = @is_active,
      updated_at = datetime('now')
    WHERE id = @id
  `).run({
    id,
    name,
    description,
    category,
    price_usd,
    old_price_usd,
    stock,
    colors_json: JSON.stringify(colors),
    image_url,
    icon,
    is_new,
    is_active
  });

  const updated = formatProductRow(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
  invalidateCatalogCache();

  if (!existing.is_new && updated.is_new && updated.is_active) {
    broadcastEvent('new_arrival', { product: updated });
  } else {
    broadcastEvent('catalog_updated', { reason: 'product_updated' });
  }

  res.json({ product: updated });
});

function deleteUnusedProductImage(imageUrl, productId) {
  if (!imageUrl) return false;
  try {
    const parsed = new URL(String(imageUrl), 'https://store.local');
    if (parsed.origin !== 'https://store.local' || !parsed.pathname.startsWith('/uploads/')) return false;

    const relativeName = decodeURIComponent(parsed.pathname.slice('/uploads/'.length));
    if (!relativeName || relativeName.includes('/') || relativeName.includes('\\')) return false;
    if (!/^[a-z0-9_-]+\.(?:jpe?g|png|webp|gif)$/i.test(relativeName)) return false;
    if (['logo.png', 'favicon.png', 'og-banner.jpg'].includes(relativeName.toLowerCase())) return false;

    const referenced = db.prepare('SELECT 1 FROM products WHERE id <> ? AND image_url = ? LIMIT 1').get(productId, imageUrl);
    if (referenced) return false;

    const uploadsRoot = path.resolve(uploadsDir);
    const filePath = path.resolve(uploadsRoot, relativeName);
    if (path.dirname(filePath) !== uploadsRoot || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
    fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    console.warn(`[products] Could not remove the image for product ${productId}.`);
    return false;
  }
}

app.delete('/api/admin/products/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'رقم الصنف غير صالح' });
  const existing = db.prepare('SELECT id, image_url FROM products WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'الصنف غير موجود' });

  db.prepare('DELETE FROM products WHERE id = ?').run(id);
  const imageDeleted = deleteUnusedProductImage(existing.image_url, id);
  invalidateCatalogCache();
  broadcastEvent('catalog_updated', { reason: 'product_deleted' });
  res.json({ ok: true, image_deleted: imageDeleted });
});

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const status = String(req.query.status || 'all').trim();
  const q = String(req.query.q || '').trim();
  const where = ['1 = 1'];
  const params = {};

  if (status && status !== 'all') {
    where.push('status = @status');
    params.status = status;
  }
  if (q) {
    where.push('(order_code LIKE @q OR customer_name LIKE @q OR customer_phone LIKE @q OR governorate LIKE @q)');
    params.q = `%${q}%`;
  }

  const rows = db.prepare(`
    SELECT * FROM orders
    WHERE ${where.join(' AND ')}
    ORDER BY id DESC
    LIMIT 200
  `).all(params);

  const orders = rows.map(r => ({
    ...r,
    items: JSON.parse(r.items_json || '[]')
  }));

  res.json({ orders });
});

const updateOrderStatusTx = db.transaction((id, newStatus) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) throw new Error('الطلب غير موجود');

  const items = JSON.parse(order.items_json || '[]');
  // Restore stock if cancelling a previously active order
  if (order.status !== 'cancelled' && newStatus === 'cancelled') {
    const restore = db.prepare('UPDATE products SET stock = stock + @qty, sold_count = MAX(0, sold_count - @qty) WHERE id = @id');
    for (const item of items) {
      restore.run({ id: item.id, qty: item.qty });
    }
  } else if (order.status === 'cancelled' && newStatus !== 'cancelled') {
    const deduct = db.prepare('UPDATE products SET stock = MAX(0, stock - @qty), sold_count = sold_count + @qty WHERE id = @id');
    for (const item of items) {
      deduct.run({ id: item.id, qty: item.qty });
    }
  }

  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(newStatus, id);
});

app.patch('/api/admin/orders/:id/status', requireAdmin, (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const status = String(req.body.status || '').trim();
    const allowed = ['new', 'processing', 'shipped', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'حالة طلب غير صالحة' });
    }
    updateOrderStatusTx(id, status);
    invalidateCatalogCache();
    broadcastEvent('catalog_updated', { reason: 'order_status' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  if (req.body.syp_rate !== undefined) {
    const rate = Number(req.body.syp_rate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1000000000) {
      return res.status(400).json({ error: 'أدخل سعر صرف موجباً وصحيحاً' });
    }
  }
  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const fields = ['whatsapp_number', 'syp_rate', 'store_name', 'store_subtitle', 'announcement'];
  let passwordChanged = false;

  const saveTx = db.transaction(() => {
    for (const key of fields) {
      if (req.body[key] !== undefined && String(req.body[key]).trim() !== '') {
        upsert.run(key, String(req.body[key]).trim().slice(0, 300));
      }
    }
    const passwordInput = req.body.admin_password ?? req.body.admin_pin;
    if (passwordInput !== undefined && String(passwordInput).trim() !== '') {
      const newPassword = String(passwordInput).trim();
      if (newPassword.length < 8 || newPassword.length > 256) {
        throw new Error('يجب أن تكون كلمة المرور الجديدة 8 أحرف على الأقل ولا تتجاوز 256 حرفاً');
      }
      upsert.run('admin_pin', hashSecret(newPassword));
      passwordChanged = true;
    }
  });
  try {
    saveTx();
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  if (passwordChanged) activeAdminSessions.clear();
  invalidateCatalogCache();
  broadcastEvent('settings_updated', { settings: getPublicSettings() });
  res.json({ ok: true, password_changed: passwordChanged, settings: getPublicSettings() });
});

// ==========================================
// HTML Entry Routes with Dynamic WhatsApp/Instagram OpenGraph Cards
// ==========================================
function escapeMetaAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderStoreHtmlWithMeta(req, res, productRow = null) {
  const indexPath = path.join(publicDir, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const settings = getPublicSettings();
  const proto = req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : req.protocol;
  const baseUrl = `${proto}://${req.get('host')}`;

  const cleanSubtitle = String(settings.store_subtitle || 'إكسسوارات سيارات')
    .replace(/^[\s—–|·-]+|[\s—–|·-]+$/g, '')
    .trim();
  const title = productRow
    ? `${productRow.name} — $${Number(productRow.price_usd).toFixed(2)} | ${settings.store_name}`
    : `${settings.store_name} | ${cleanSubtitle || 'إكسسوارات سيارات'}`;

  const desc = productRow
    ? productRow.description
    : 'تشكيلة واسعة من أحدث إكسسوارات وتجهيزات السيارات (جملة ومفرّق) • دمشق – الحلبوني – سوق زينة السيارات • توصيل وشحن لجميع المحافظات السورية.';

  const rawImg = (productRow && productRow.image_url) ? productRow.image_url : '/uploads/og-banner.jpg';
  const fullImg = rawImg.startsWith('http') ? rawImg : `${baseUrl}${rawImg}`;
  const pageUrl = `${baseUrl}${req.originalUrl.split('?')[0]}`;

  const ogTags = [
    `<meta name="description" content="${escapeMetaAttr(desc)}">`,
    `<meta name="author" content="${escapeMetaAttr(settings.store_name)}">`,
    `<meta property="og:title" content="${escapeMetaAttr(title)}">`,
    `<meta property="og:description" content="${escapeMetaAttr(desc)}">`,
    `<meta property="og:url" content="${escapeMetaAttr(pageUrl)}">`,
    `<meta property="og:site_name" content="${escapeMetaAttr(settings.store_name)}">`,
    `<meta property="og:locale" content="ar_SY">`,
    `<meta property="og:image" content="${escapeMetaAttr(fullImg)}">`,
    `<meta property="og:image:secure_url" content="${escapeMetaAttr(fullImg)}">`,
    ...(productRow ? [] : [
      `<meta property="og:image:type" content="image/jpeg">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="شعار حُصَري للتجارة — إكسسوارات وتجهيزات السيارات">`
    ]),
    `<meta property="og:type" content="${productRow ? 'product' : 'website'}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeMetaAttr(title)}">`,
    `<meta name="twitter:description" content="${escapeMetaAttr(desc)}">`,
    `<meta name="twitter:image" content="${escapeMetaAttr(fullImg)}">`
  ].join('\n  ');

  html = html.replace('<!-- OG_META_SLOT -->', ogTags);
  html = html.replace('<!-- ADMIN_PATH_SLOT -->', escapeMetaAttr(adminPath));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
}

app.get('/', (req, res) => {
  renderStoreHtmlWithMeta(req, res, null);
});

app.get('/products/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  const prod = id ? db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(id) : null;
  renderStoreHtmlWithMeta(req, res, prod || null);
});

// Admin login route; the public button receives this same path during server-side rendering.
app.get(adminPath, (req, res) => {
  res.setHeader('Robots', 'noindex, nofollow');
  res.sendFile(path.join(publicDir, 'admin.html'));
});
if (adminPath !== '/admin') {
  app.get('/admin', (_, res) => res.status(404).send('Not Found'));
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Hasri Auto Accessories Platform running on http://0.0.0.0:${PORT}`);
});
