import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';

const app = express();
const PORT = process.env.PORT || 4000;
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'dev-admin-token';

app.use(cors());
app.use(express.json());

// Authoritative product catalog & live inventory (swap for Postgres/Supabase/SQLite in production)
const products = new Map([
  ['anna-glow-serum', { id: 'anna-glow-serum', name: 'Anna Glow Serum', section: 'Core Routine & Sets', priceCents: 3800, stockQty: 15 }],
  ['complete-3-step-set', { id: 'complete-3-step-set', name: 'Complete 3-Step Set', section: 'Core Routine & Sets', priceCents: 8800, stockQty: 8 }],
  ['honey-aloe-cleanser', { id: 'honey-aloe-cleanser', name: 'Honey & Aloe Cleanser', section: 'Core Routine & Sets', priceCents: 2800, stockQty: 12 }],
  ['niacinamide-spot-serum', { id: 'niacinamide-spot-serum', name: 'Niacinamide Spot Serum', section: 'Targeted Treatments', priceCents: 3400, stockQty: 10 }],
  ['vitamin-c-drops', { id: 'vitamin-c-drops', name: 'Vitamin C Radiance Drops', section: 'Targeted Treatments', priceCents: 4000, stockQty: 7 }],
  ['bha-rescue-gel', { id: 'bha-rescue-gel', name: 'BHA Breakout Rescue Gel', section: 'Targeted Treatments', priceCents: 3000, stockQty: 9 }],
  ['rosehip-recovery-oil', { id: 'rosehip-recovery-oil', name: 'Pure Rosehip Recovery Oil', section: 'Targeted Treatments', priceCents: 3600, stockQty: 6 }],
  ['aloe-rose-mist', { id: 'aloe-rose-mist', name: 'Aloe & Rose Balancing Mist', section: 'Cleansers & Toning Mists', priceCents: 2400, stockQty: 14 }],
  ['oat-milk-cleanser', { id: 'oat-milk-cleanser', name: 'Gentle Oat Milk Cleanser', section: 'Cleansers & Toning Mists', priceCents: 2900, stockQty: 11 }],
  ['green-tea-polish', { id: 'green-tea-polish', name: 'Green Tea Exfoliating Polish', section: 'Cleansers & Toning Mists', priceCents: 3200, stockQty: 5 }],
  ['barrier-moisture-cream', { id: 'barrier-moisture-cream', name: 'Barrier Moisture Cream', section: 'Moisturizers & Sun Protection', priceCents: 3500, stockQty: 9 }],
  ['invisible-spf-50', { id: 'invisible-spf-50', name: 'Invisible Daily SPF 50 Gel', section: 'Moisturizers & Sun Protection', priceCents: 3300, stockQty: 12 }],
  ['overnight-repair-mask', { id: 'overnight-repair-mask', name: 'Overnight Repair Sleeping Mask', section: 'Moisturizers & Sun Protection', priceCents: 4200, stockQty: 4 }]
]);

const orders = new Map();

// 1. Get all products + current stock counts
app.get('/api/products', (_req, res) => {
  res.json({ products: Array.from(products.values()) });
});

// 2. Validate cart, check stock, compute authoritative total, and create a pending order
app.post('/api/orders/checkout', (req, res) => {
  const { customer, items, currency = 'USD' } = req.body || {};

  if (!customer?.name || !customer?.email || !customer?.phone || !customer?.address) {
    return res.status(400).json({ error: 'Customer name, email, phone, and delivery address are required.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Cart cannot be empty.' });
  }

  let totalCents = 0;
  const lineItems = [];

  for (const rawItem of items) {
    const prod = products.get(rawItem.id);
    const qty = Number(rawItem.qty);

    if (!prod) {
      return res.status(400).json({ error: `Unknown product: ${rawItem.id}` });
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({ error: `Invalid quantity for ${prod.name}` });
    }
    if (prod.stockQty < qty) {
      return res.status(409).json({
        error: prod.stockQty === 0
          ? `${prod.name} is sold out.`
          : `Only ${prod.stockQty} left of ${prod.name}.`
      });
    }

    const lineTotalCents = prod.priceCents * qty;
    totalCents += lineTotalCents;
    lineItems.push({
      id: prod.id,
      name: prod.name,
      qty,
      unitPriceCents: prod.priceCents,
      lineTotalCents
    });
  }

  const orderId = 'ORD-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const order = {
    orderId,
    customer,
    items: lineItems,
    totalCents,
    currency,
    status: 'pending_payment',
    paymentReference: null,
    createdAt: new Date().toISOString()
  };

  orders.set(orderId, order);
  return res.status(201).json({ orderId, totalCents, currency, items: lineItems });
});

// 3. Verify payment with Paystack on the server, finalize order, and deduct stock
app.post('/api/orders/verify', async (req, res) => {
  const { orderId, reference } = req.body || {};
  const order = orders.get(orderId);

  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (order.status === 'paid') {
    return res.json({ status: 'paid', order });
  }
  if (!reference || typeof reference !== 'string') {
    return res.status(400).json({ error: 'Payment reference is required.' });
  }
  if (!PAYSTACK_SECRET_KEY) {
    return res.status(500).json({ error: 'Server PAYSTACK_SECRET_KEY is not configured.' });
  }

  try {
    const psRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` }
    });
    const psData = await psRes.json();

    if (!psRes.ok || !psData?.status || psData?.data?.status !== 'success') {
      return res.status(400).json({ error: 'Payment could not be verified with Paystack.' });
    }

    const paidAmount = Number(psData.data.amount);
    if (paidAmount < order.totalCents) {
      return res.status(400).json({ error: 'Paid amount does not match order total.' });
    }

    // Re-check stock before deducting
    for (const item of order.items) {
      const prod = products.get(item.id);
      if (!prod || prod.stockQty < item.qty) {
        return res.status(409).json({ error: `Insufficient stock to fulfill ${item.name} after payment.` });
      }
    }

    for (const item of order.items) {
      const prod = products.get(item.id);
      prod.stockQty -= item.qty;
    }

    order.status = 'paid';
    order.paymentReference = reference;
    order.paidAt = new Date().toISOString();

    return res.json({ status: 'paid', order, products: Array.from(products.values()) });
  } catch (err) {
    return res.status(502).json({ error: 'Error verifying transaction with Paystack.' });
  }
});

// 4. Protected admin route to view orders and adjust stock
app.get('/api/admin/orders', (req, res) => {
  const auth = req.headers.authorization || '';
  if (auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json({ orders: Array.from(orders.values()), products: Array.from(products.values()) });
});

app.patch('/api/admin/products/:id/stock', (req, res) => {
  const auth = req.headers.authorization || '';
  if (auth !== `Bearer ${ADMIN_TOKEN}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const prod = products.get(req.params.id);
  const stockQty = Number(req.body?.stockQty);
  if (!prod || !Number.isInteger(stockQty) || stockQty < 0) {
    return res.status(400).json({ error: 'Invalid product ID or stockQty.' });
  }
  prod.stockQty = stockQty;
  res.json({ product: prod });
});

app.listen(PORT, () => {
  console.log(`Anna Skincare backend running on http://localhost:${PORT}`);
});