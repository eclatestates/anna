import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import pg from 'pg';

const { Pool } = pg;

const app = express();
const PORT = process.env.PORT || 4000;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

app.use(cors({
  origin: ['https://eclatestates.github.io', 'http://localhost:5500', 'http://127.0.0.1:5500']
}));
app.use(express.json());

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
      stock_qty INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer_json JSONB NOT NULL,
      items_json JSONB NOT NULL,
      total_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      reference TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      paid_at TIMESTAMPTZ
    );
  `);

  for (const [id, name, section, priceCents, stockQty] of SEED_PRODUCTS) {
    await pool.query(
      `INSERT INTO products (id, name, section, price_cents, stock_qty)
       VALUES ($1, $2, $3, $4, $5)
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
    stockQty: row.stock_qty
  };
}

async function getAllProducts() {
  const { rows } = await pool.query('SELECT * FROM products ORDER BY name ASC');
  return rows.map(formatProduct);
}

// 1. Public catalog + live stock endpoint
app.get('/api/products', async (_req, res) => {
  try {
    const products = await getAllProducts();
    res.json({ products });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load products.' });
  }
});

// 2. Create server-validated order & verify stock before opening Paystack
app.post('/api/orders/checkout', async (req, res) => {
  const { customer, items, currency = 'NGN' } = req.body || {};

  if (!customer?.name || !customer?.email || !customer?.phone || !customer?.address) {
    return res.status(400).json({ error: 'Customer name, email, phone, and address are required.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Cart is empty.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let totalCents = 0;
    const normalizedItems = [];

    for (const raw of items) {
      const qty = Number(raw?.qty);
      if (!raw?.id || !Number.isInteger(qty) || qty <= 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Invalid cart item quantity.' });
      }

      const { rows } = await client.query('SELECT * FROM products WHERE id = $1', [raw.id]);
      const prod = rows[0];
      if (!prod) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: `Unknown product: ${raw.id}` });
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
          name: String(customer.name).trim(),
          email: String(customer.email).trim(),
          phone: String(customer.phone).trim(),
          address: String(customer.address).trim()
        }),
        JSON.stringify(normalizedItems),
        totalCents,
        currency
      ]
    );

    await client.query('COMMIT');
    res.status(201).json({ orderId, totalCents, currency });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to create order.' });
  } finally {
    client.release();
  }
});

// 3. Verify Paystack payment on the server & atomically deduct stock
app.post('/api/orders/verify', async (req, res) => {
  const { orderId, reference } = req.body || {};
  if (!orderId || !reference) {
    return res.status(400).json({ error: 'orderId and reference are required.' });
  }
  if (!PAYSTACK_SECRET_KEY) {
    return res.status(500).json({ error: 'Server missing PAYSTACK_SECRET_KEY.' });
  }

  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT * FROM orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    if (order.status === 'paid') {
      const products = await getAllProducts();
      return res.json({ status: 'paid', orderId, products });
    }

    const paystackRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` }
      }
    );
    const paystackJson = await paystackRes.json();
    const tx = paystackJson?.data;

    if (!paystackRes.ok || !paystackJson?.status || tx?.status !== 'success') {
      return res.status(402).json({ error: 'Payment verification failed with Paystack.' });
    }

    const paidAmount = Number(tx.amount);
    if (!Number.isFinite(paidAmount) || paidAmount < order.total_cents) {
      return res.status(400).json({ error: 'Paid amount does not match order total.' });
    }

    await client.query('BEGIN');

    for (const item of order.items_json) {
      const updated = await client.query(
        `UPDATE products
         SET stock_qty = GREATEST(0, stock_qty - $1)
         WHERE id = $2`,
        [item.qty, item.id]
      );
      if (updated.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: `Product missing during stock deduction: ${item.id}` });
      }
    }

    await client.query(
      `UPDATE orders
       SET status = 'paid', reference = $1, paid_at = NOW()
       WHERE id = $2`,
      [reference, orderId]
    );

    await client.query('COMMIT');

    const products = await getAllProducts();
    res.json({ status: 'paid', orderId, reference, products });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(502).json({ error: 'Error verifying payment.' });
  } finally {
    client.release();
  }
});

// 4. Protected admin routes to view orders and update stock
app.get('/api/admin/orders', async (req, res) => {
  const auth = req.headers.authorization || '';
  if (!ADMIN_TOKEN || auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const [ordersRes, products] = await Promise.all([
      pool.query('SELECT * FROM orders ORDER BY created_at DESC'),
      getAllProducts()
    ]);
    res.json({ orders: ordersRes.rows, products });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load admin data.' });
  }
});

app.patch('/api/admin/products/:id/stock', async (req, res) => {
  const auth = req.headers.authorization || '';
  if (!ADMIN_TOKEN || auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const stockQty = Number(req.body?.stockQty);
  if (!Number.isInteger(stockQty) || stockQty < 0) {
    return res.status(400).json({ error: 'Invalid stockQty.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE products
       SET stock_qty = $1
       WHERE id = $2
       RETURNING *`,
      [stockQty, req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    res.json({ product: formatProduct(rows[0]) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update stock.' });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Anna Skincare backend running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });