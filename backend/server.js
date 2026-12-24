import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import crypto from 'crypto';
import pg from 'pg';

const { Pool } = pg;

const app = express();
const PORT = process.env.PORT || 4000;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const DATABASE_URL = process.env.DATABASE_URL;
const ALLOWED_CURRENCIES = new Set(['USD', 'NGN']);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://eclatestates.github.io,http://localhost:5500,http://127.0.0.1:5500')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (!DATABASE_URL) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000
});

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(new Error('CORS origin not allowed'));
  }
}));

// Keep rawBody strictly for Paystack webhook HMAC verification
app.use(express.json({
  limit: '100kb',
  verify: (req, _res, buf) => {
    if (req.originalUrl.split('?')[0] === '/webhooks/paystack') {
      req.rawBody = buf;
    }
  }
}));

// Lightweight in-memory rate limiter (no Redis needed for V1)
const rateBuckets = new Map();
function rateLimit({ windowMs, max }) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > max) {
      return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    }
    return next();
  };
}

// Periodically clear expired rate limit buckets
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
}, 5 * 60 * 1000).unref();

const SEED_PRODUCTS = [
  ['anna-glow-serum', 'Anna Glow Serum', 'Core Routine & Sets', 3800, 18],
  ['complete-3-step-set', 'Complete 3-Step Set', 'Core Routine & Sets', 8800, 12],
  ['honey-aloe-cleanser', 'Honey & Aloe Cleanser', 'Core Routine & Sets', 2200, 24],
  ['niacinamide-spot-serum', 'Niacinamide Spot Serum', 'Targeted Treatments', 3400, 15],
  ['vitamin-c-drops', 'Vitamin C Radiance Drops', 'Targeted Treatments', 4000, 10],
  ['bha-rescue-gel', 'BHA Breakout Rescue Gel', 'Targeted Treatments', 3000, 14],
  ['rosehip-recovery-oil', 'Pure Rosehip Recovery Oil', 'Targeted Treatments', 3600, 9],
  ['aloe-rose-mist', 'Aloe & Rose Balancing Mist', 'Cleansers & Toning Mists', 2400, 20],
  ['oat-milk-cleanser', 'Gentle Oat Milk Cleanser', 'Cleansers & Toning Mists', 2300, 16],
  ['green-tea-polish', 'Green Tea & Jojoba Polish', 'Cleansers & Toning Mists', 2600, 11],
  ['barrier-moisture-cream', 'Ceramide Barrier Moisture Cream', 'Moisturizers & Sun Care', 4200, 14],
  ['invisible-spf-50', 'Invisible Shield SPF 50 Gel', 'Moisturizers & Sun Care', 3200, 19],
  ['overnight-repair-mask', 'Overnight Peptide Repair Mask', 'Moisturizers & Sun Care', 4500, 8]
];

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      section TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      stock_qty INTEGER NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE
    );

    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer_json JSONB NOT NULL,
      items_json JSONB NOT NULL,
      total_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled',
      reference TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      paid_at TIMESTAMPTZ
    );

    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS fulfillment_status TEXT NOT NULL DEFAULT 'unfulfilled';
  `);

  for (const [id, name, section, priceCents, stockQty] of SEED_PRODUCTS) {
    await pool.query(
      `INSERT INTO products (id, name, section, price_cents, stock_qty, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [id, name, section, priceCents, stockQty]
    );
  }
}

function formatProduct(row) {
  return {
    id: row.id,
    name: row.name,
    section: row.section,
    priceCents: row.price_cents,
    stockQty: row.stock_qty,
    isActive: row.is_active
  };
}

async function getAllProducts(onlyActive = true) {
  const query = onlyActive
    ? 'SELECT * FROM products WHERE is_active = TRUE ORDER BY name ASC'
    : 'SELECT * FROM products ORDER BY name ASC';
  const { rows } = await pool.query(query);
  return rows.map(formatProduct);
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  if (!ADMIN_TOKEN || auth.length !== `Bearer ${ADMIN_TOKEN}`.length) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const ok = crypto.timingSafeEqual(
    Buffer.from(auth),
    Buffer.from(`Bearer ${ADMIN_TOKEN}`)
  );
  if (!ok) return res.status(401).json({ error: 'Unauthorized' });
  return next();
}

// Shared idempotent order fulfillment helper (used by BOTH /verify and /webhooks/paystack)
async function markOrderPaid({ orderId, reference, paidAmount, paidCurrency }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [orderId]
    );
    const order = rows[0];
    if (!order) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'Order not found.' };
    }

    if (order.status === 'paid') {
      await client.query('COMMIT');
      return { ok: true, alreadyPaid: true, orderId, reference: order.reference };
    }

    if (paidCurrency && String(paidCurrency).toUpperCase() !== order.currency) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'Payment currency mismatch.' };
    }

    if (!Number.isFinite(paidAmount) || paidAmount < order.total_cents) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'Paid amount does not match order total.' };
    }

    // Check reference hasn't been used by another order
    const dupRef = await client.query(
      'SELECT id FROM orders WHERE reference = $1 AND id <> $2',
      [reference, orderId]
    );
    if (dupRef.rowCount > 0) {
      await client.query('ROLLBACK');
      return { ok: false, status: 409, error: 'Payment reference already used.' };
    }

    const sorted = [...order.items_json].sort((a, b) => a.id.localeCompare(b.id));
    let enough = true;
    for (const item of sorted) {
      const { rows: pr } = await client.query(
        'SELECT stock_qty FROM products WHERE id = $1 FOR UPDATE',
        [item.id]
      );
      if (!pr[0]) {
        await client.query('ROLLBACK');
        return { ok: false, status: 404, error: `Product missing: ${item.id}` };
      }
      if (pr[0].stock_qty < item.qty) enough = false;
    }

    if (!enough) {
      await client.query(
        `UPDATE orders SET status = 'needs_review', reference = $1, paid_at = NOW() WHERE id = $2`,
        [reference, orderId]
      );
      await client.query('COMMIT');
      return { ok: true, needsReview: true, orderId, reference };
    }

    for (const item of sorted) {
      await client.query(
        'UPDATE products SET stock_qty = stock_qty - $1 WHERE id = $2',
        [item.qty, item.id]
      );
    }

    await client.query(
      `UPDATE orders SET status = 'paid', reference = $1, paid_at = NOW() WHERE id = $2`,
      [reference, orderId]
    );
    await client.query('COMMIT');
    return { ok: true, orderId, reference };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// 0. Health check (for Render + uptime monitors)
app.get('/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// 1. Public catalog + live stock endpoint
app.get('/api/products', rateLimit({ windowMs: 60_000, max: 60 }), async (_req, res) => {
  try {
    const products = await getAllProducts(true);
    res.json({ products });
  } catch (err) {
    console.error('GET /api/products failed:', err);
    res.status(500).json({ error: 'Failed to load products.' });
  }
});

// 2. Create server-validated order & verify stock before opening Paystack
app.post('/api/orders/checkout', rateLimit({ windowMs: 60_000, max: 15 }), async (req, res) => {
  const { customer, items } = req.body || {};
  const normalizedCurrency = 'USD'; // the server decides, never the browser

  const name = String(customer?.name || '').trim();
  const email = String(customer?.email || '').trim();
  const phone = String(customer?.phone || '').trim();
  const address = String(customer?.address || '').trim();

  if (!name || !email || !phone || !address) {
    return res.status(400).json({ error: 'Customer name, email, phone, and address are required.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email address.' });
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    return res.status(400).json({ error: 'Cart is empty or exceeds item limit.' });
  }

  // Merge duplicate product IDs so stock limits can't be bypassed
  const qtyById = new Map();
  for (const raw of items) {
    const id = String(raw?.id || '').trim();
    const qty = Number(raw?.qty);
    if (!id || !Number.isInteger(qty) || qty <= 0 || qty > 99) {
      return res.status(400).json({ error: 'Invalid cart item quantity.' });
    }
    qtyById.set(id, (qtyById.get(id) || 0) + qty);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let totalCents = 0;
    const normalizedItems = [];

    for (const [id, qty] of qtyById.entries()) {
      const { rows } = await client.query(
        'SELECT * FROM products WHERE id = $1 FOR UPDATE',
        [id]
      );
      const prod = rows[0];
      if (!prod || !prod.is_active) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: `Unavailable product: ${id}` });
      }
      if (prod.stock_qty <= 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: `${prod.name} is out of stock.` });
      }
      if (prod.stock_qty < qty) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Only ${prod.stock_qty} left for ${prod.name}.`
        });
      }

      totalCents += prod.price_cents * qty;
      normalizedItems.push({
        id: prod.id,
        name: prod.name,
        qty,
        unitPriceCents: prod.price_cents
      });
    }

    const orderId = 'ORD-' + crypto.randomBytes(4).toString('hex').toUpperCase();

    await client.query(
      `INSERT INTO orders (id, customer_json, items_json, total_cents, currency, status)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, 'pending')`,
      [
        orderId,
        JSON.stringify({
          name: name.slice(0, 120),
          email: email.slice(0, 160),
          phone: phone.slice(0, 40),
          address: address.slice(0, 300)
        }),
        JSON.stringify(normalizedItems),
        totalCents,
        normalizedCurrency
      ]
    );

    await client.query('COMMIT');
    res.status(201).json({ orderId, totalCents, currency: normalizedCurrency });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('POST /api/orders/checkout failed:', err);
    res.status(500).json({ error: 'Failed to create order.' });
  } finally {
    client.release();
  }
});

// 3. Verify Paystack payment on the server & atomically deduct stock
app.post('/api/orders/verify', rateLimit({ windowMs: 60_000, max: 20 }), async (req, res) => {
  const orderId = String(req.body?.orderId || '').trim();
  const reference = String(req.body?.reference || '').trim();
  if (!orderId || !reference) {
    return res.status(400).json({ error: 'orderId and reference are required.' });
  }
  if (!PAYSTACK_SECRET_KEY) {
    return res.status(500).json({ error: 'Server missing PAYSTACK_SECRET_KEY.' });
  }

  try {
    const paystackRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` } }
    );
    const paystackJson = await paystackRes.json();
    const tx = paystackJson?.data;

    if (!paystackRes.ok || !paystackJson?.status || tx?.status !== 'success') {
      return res.status(402).json({ error: 'Payment verification failed with Paystack.' });
    }
    if (tx.metadata?.order_id !== orderId) {
      return res.status(400).json({ error: 'Payment does not belong to this order.' });
    }

    const r = await markOrderPaid({
      orderId,
      reference,
      paidAmount: Number(tx.amount),
      paidCurrency: tx.currency
    });
    if (!r.ok) {
      console.error('VERIFY REJECTED', orderId, reference, r.error);
      return res.status(r.status || 400).json({ error: r.error || 'Order verification failed.' });
    }

    const products = await getAllProducts(true);
    const status = r.needsReview ? 'needs_review' : 'paid';
    res.json({ status, orderId, reference, products });
  } catch (err) {
    console.error('POST /api/orders/verify failed:', err);
    res.status(502).json({ error: 'Error verifying payment.' });
  }
});

// 4. Paystack Webhook (source of truth if customer closes browser early)
app.post('/webhooks/paystack', async (req, res) => {
  const signature = req.headers['x-paystack-signature'];
  if (!PAYSTACK_SECRET_KEY || !signature || !req.rawBody) {
    return res.sendStatus(401);
  }

  const expected = crypto
    .createHmac('sha512', PAYSTACK_SECRET_KEY)
    .update(req.rawBody)
    .digest('hex');

  if (signature.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return res.sendStatus(401);
  }

  const event = req.body;
  if (event?.event === 'charge.success') {
    const tx = event.data;
    const orderId = tx?.metadata?.order_id;
    const reference = tx?.reference;
    if (orderId && reference) {
      try {
        await markOrderPaid({
          orderId,
          reference,
          paidAmount: Number(tx.amount),
          paidCurrency: tx.currency
        });
      } catch (err) {
        console.error('Webhook markOrderPaid error:', err);
        return res.sendStatus(500);
      }
    }
  }

  res.sendStatus(200);
});

// 5. Protected admin routes
app.get('/api/admin/orders', rateLimit({ windowMs: 60_000, max: 30 }), requireAdmin, async (_req, res) => {
  try {
    const [ordersRes, products] = await Promise.all([
      pool.query('SELECT * FROM orders ORDER BY created_at DESC'),
      getAllProducts(false)
    ]);
    res.json({ orders: ordersRes.rows, products });
  } catch (err) {
    console.error('GET /api/admin/orders failed:', err);
    res.status(500).json({ error: 'Failed to load admin data.' });
  }
});

app.patch('/api/admin/products/:id/stock', rateLimit({ windowMs: 60_000, max: 30 }), requireAdmin, async (req, res) => {
  const stockQty = Number(req.body?.stockQty);
  if (!Number.isInteger(stockQty) || stockQty < 0) {
    return res.status(400).json({ error: 'Invalid stockQty.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE products SET stock_qty = $1 WHERE id = $2 RETURNING *`,
      [stockQty, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Product not found.' });
    res.json({ product: formatProduct(rows[0]) });
  } catch (err) {
    console.error('PATCH stock failed:', err);
    res.status(500).json({ error: 'Failed to update stock.' });
  }
});

// Update order fulfillment status (unfulfilled -> packed -> shipped -> delivered -> cancelled)
app.patch('/api/admin/orders/:id/fulfillment', rateLimit({ windowMs: 60_000, max: 30 }), requireAdmin, async (req, res) => {
  const allowed = new Set(['unfulfilled', 'packed', 'shipped', 'delivered', 'cancelled']);
  const status = String(req.body?.status || '').toLowerCase();
  if (!allowed.has(status)) {
    return res.status(400).json({ error: 'Invalid fulfillment status.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE orders SET fulfillment_status = $1 WHERE id = $2 RETURNING *`,
      [status, req.params.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Order not found.' });
    res.json({ order: rows[0] });
  } catch (err) {
    console.error('PATCH fulfillment failed:', err);
    res.status(500).json({ error: 'Failed to update fulfillment status.' });
  }
});

// Toggle product active/inactive (hide or show on storefront) + update price
app.patch('/api/admin/products/:id', rateLimit({ windowMs: 60_000, max: 30 }), requireAdmin, async (req, res) => {
  const { priceCents, isActive } = req.body || {};
  const updates = [];
  const values = [];

  if (priceCents !== undefined) {
    const p = Number(priceCents);
    if (!Number.isInteger(p) || p < 1) return res.status(400).json({ error: 'Invalid priceCents.' });
    values.push(p);
    updates.push(`price_cents = $${values.length}`);
  }
  if (isActive !== undefined) {
    values.push(Boolean(isActive));
    updates.push(`is_active = $${values.length}`);
  }
  if (updates.length === 0) return res.status(400).json({ error: 'Nothing to update.' });

  values.push(req.params.id);
  try {
    const { rows } = await pool.query(
      `UPDATE products SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    );
    if (!rows[0]) return res.status(404).json({ error: 'Product not found.' });
    res.json({ product: formatProduct(rows[0]) });
  } catch (err) {
    console.error('PATCH product failed:', err);
    res.status(500).json({ error: 'Failed to update product.' });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Anna Skincare backend running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });