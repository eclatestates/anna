const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = new Date().getFullYear();

const nav = document.getElementById('nav');
const scBtn = document.getElementById('scrollTop');
const ham = document.getElementById('ham');
const mob = document.getElementById('mobMenu');
const heroBgImg = document.querySelector('.hero__bg img');

let menuOpen = false;

function setMenu(open) {
  menuOpen = open;
  if (ham) {
    ham.classList.toggle('open', open);
    ham.setAttribute('aria-expanded', open);
  }
  if (mob) mob.classList.toggle('open', open);
  if (nav) nav.classList.toggle('scrolled', open || window.scrollY > 50);
  document.body.style.overflow = open ? 'hidden' : '';
}

function onScroll() {
  const y = window.scrollY;
  if (nav) nav.classList.toggle('scrolled', menuOpen || y > 50);
  if (scBtn) scBtn.classList.toggle('visible', y > 500);
  if (heroBgImg) {
    heroBgImg.style.transform = y < window.innerHeight
      ? `translateY(${y * 0.12}px) scale(1.03)` : '';
  }
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

if (scBtn) {
  scBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

// Mobile menu
if (ham) ham.addEventListener('click', () => setMenu(!menuOpen));
document.querySelectorAll('.mob-link').forEach(el => {
  el.addEventListener('click', () => setMenu(false));
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menuOpen) setMenu(false);
});

// Reveal on scroll
const revealEls = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
  const obs = new IntersectionObserver(entries => {
    entries.forEach((e, idx) => {
      if (e.isIntersecting) {
        const el = e.target;
        el.style.transitionDelay = `${Math.min(idx * 45, 180)}ms`;
        el.classList.add('visible');
        setTimeout(() => { el.style.transitionDelay = ''; }, 700);
        obs.unobserve(el);
      }
    });
  }, { threshold: 0.02, rootMargin: '0px 0px 40px 0px' });
  revealEls.forEach(el => obs.observe(el));
} else {
  revealEls.forEach(el => el.classList.add('visible'));
}

// Smooth scroll with nav offset
document.querySelectorAll('a[href^="#"]').forEach(a => {
  a.addEventListener('click', e => {
    const href = a.getAttribute('href');
    if (href === '#') return;
    const target = document.querySelector(href);
    if (!target) return;
    e.preventDefault();
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
  });
});

// Hide broken images
document.querySelectorAll('img').forEach(img => {
  if (img.id === 'pgImg') return; // Product details modal image is handled separately
  const hide = () => { img.style.visibility = 'hidden'; };
  img.addEventListener('error', hide);
  if (img.complete && img.naturalWidth === 0) hide();
});

// FAQ accordion
document.querySelectorAll('.obj-btn').forEach(btn => {
  btn.addEventListener('click', function () {
    const item = this.closest('.obj-item');
    if (!item) return;
    const isOpen = item.classList.contains('open');
    document.querySelectorAll('.obj-item.open').forEach(i => {
      i.classList.remove('open');
      const iBtn = i.querySelector('.obj-btn');
      if (iBtn) iBtn.setAttribute('aria-expanded', 'false');
    });
    if (!isOpen) {
      item.classList.add('open');
      this.setAttribute('aria-expanded', 'true');
    }
  });
});


/* ── LIVE BACKEND INVENTORY, CART & PAYSTACK VERIFICATION ── */
(function () {
  const API_BASE = 'https://anna-skincare-api.onrender.com';
  const PAYSTACK_PUBLIC_KEY = 'pk_live_02a5c29475bd2a44d68e1aa84970afa5ad9cfcce';
  const CURRENCY = 'USD'; // Change to 'NGN' if your Paystack account only processes Naira

  const STORAGE_KEY = 'anna_skincare_cart_usd';
  const stockMap = new Map();
  let cart = [];

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    cart = Array.isArray(saved)
      ? saved.filter(i => i && typeof i.id === 'string' && Number.isFinite(i.price) && Number.isInteger(i.qty) && i.qty > 0)
      : [];
  } catch (e) {
    cart = [];
  }

  const cartDrawer = document.getElementById('cartDrawer');
  const openCartBtn = document.getElementById('openCartBtn');
  const closeCartBtn = document.getElementById('closeCartBtn');
  const closeCartBackdrop = document.getElementById('closeCartBackdrop');
  const cartItemsEl = document.getElementById('cartItems');
  const cartCountEl = document.getElementById('cartCount');
  const drawerCartCountEl = document.getElementById('drawerCartCount');
  const summaryItemCountEl = document.getElementById('summaryItemCount');
  const cartSubtotalEl = document.getElementById('cartSubtotal');
  const checkoutForm = document.getElementById('cartCheckoutForm');
  const checkoutCartBtn = document.getElementById('checkoutCartBtn');
  const clearCartBtn = document.getElementById('clearCartBtn');
  const formErrorEl = document.getElementById('cartFormError');

  function saveCart() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cart)); } catch (e) {}
  }

  function fmt(n) {
    return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function openCart() {
    if (!cartDrawer) return;
    cartDrawer.classList.add('is-open');
    cartDrawer.setAttribute('aria-hidden', 'false');
  }

  function closeCart() {
    if (!cartDrawer) return;
    cartDrawer.classList.remove('is-open');
    cartDrawer.setAttribute('aria-hidden', 'true');
  }

  function setButtonStockState(btn, qty) {
    if (!btn) return;
    btn.dataset.stock = String(qty);
    if (qty <= 0) {
      btn.disabled = true;
      btn.textContent = 'Out of stock';
      btn.classList.add('is-out-of-stock');
    } else {
      btn.disabled = false;
      btn.classList.remove('is-out-of-stock');
      if (btn.textContent === 'Out of stock' || btn.textContent === 'Sold Out') {
        btn.textContent = 'Add to Cart';
      }
    }
  }

  function applyStockToCards(productList) {
    productList.forEach((p) => {
      stockMap.set(p.id, Number(p.stockQty ?? 0));
    });

    document.querySelectorAll('.product-card').forEach((card) => {
      const addBtn = card.querySelector('[data-add-cart]');
      if (!addBtn) return;
      const id = addBtn.dataset.id;
      if (!stockMap.has(id)) return;

      const qty = stockMap.get(id);
      const body = card.querySelector('.product-card__body');
      const actions = card.querySelector('.product-card__actions');
      let badge = card.querySelector('.product-card__stock');

      if (!badge && body && actions) {
        badge = document.createElement('span');
        badge.className = 'product-card__stock';
        body.insertBefore(badge, actions);
      }

      if (badge) {
        badge.classList.remove('product-card__stock--low', 'product-card__stock--out');
        if (qty <= 0) {
          badge.textContent = 'Out of stock';
          badge.classList.add('product-card__stock--out');
        } else if (qty <= 5) {
          badge.textContent = `Only ${qty} left`;
          badge.classList.add('product-card__stock--low');
        } else {
          badge.textContent = `In Stock · ${qty} available`;
        }
      }

      setButtonStockState(addBtn, qty);
    });

    cart = cart
      .map((item) => {
        if (!stockMap.has(item.id)) return item;
        const max = stockMap.get(item.id);
        return max <= 0 ? null : { ...item, qty: Math.min(item.qty, max) };
      })
      .filter(Boolean);

    saveCart();
    renderCart();
  }

 async function loadLiveProducts() {
    try {
      const res = await fetch(`${API_BASE}/api/products`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.products)) {
        const activeIds = new Set(data.products.map((p) => p.id));

        // 1. Update price, visibility, and stock for all active products returned by the API
        data.products.forEach((p) => {
          const priceDollars = (p.priceCents / 100).toFixed(2).replace(/\.00$/, '');
          const btn = document.querySelector(`[data-add-cart][data-id="${p.id}"]`);
          if (!btn) return;

          btn.dataset.price = (p.priceCents / 100).toFixed(2);
          const card = btn.closest('.product-card');
          const priceEl = card?.querySelector('.product-card__price');
          if (priceEl) priceEl.textContent = `$${priceDollars}`;
          if (card) card.style.display = p.isActive === false ? 'none' : '';

          const stock = Number(p.stockQty ?? 0);
          setButtonStockState(btn, stock);
        });

        // 2. Hide any product card NOT in the API response (i.e. set to Hidden in admin)
        document.querySelectorAll('.product-card').forEach((card) => {
          const btn = card.querySelector('[data-add-cart]');
          if (!btn) return;
          if (!activeIds.has(btn.dataset.id)) {
            card.style.display = 'none';
            setButtonStockState(btn, 0);
          }
        });

        applyStockToCards(data.products);
      }
    } catch (err) {
      console.error('loadLiveProducts failed:', err);
    }
  }

  function getTotals() {
    const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
    const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
    return { totalItems, subtotal };
  }

  function renderCart() {
    const { totalItems, subtotal } = getTotals();

    if (cartCountEl) cartCountEl.textContent = totalItems;
    if (drawerCartCountEl) drawerCartCountEl.textContent = totalItems;
    if (summaryItemCountEl) summaryItemCountEl.textContent = totalItems;
    if (cartSubtotalEl) cartSubtotalEl.textContent = fmt(subtotal);
    if (checkoutCartBtn) {
      checkoutCartBtn.disabled = cart.length === 0;
      checkoutCartBtn.textContent = cart.length === 0
        ? 'Pay Securely'
        : `Pay ${fmt(subtotal)} Securely`;
    }

    if (!cartItemsEl) return;

    if (cart.length === 0) {
      cartItemsEl.innerHTML = '<p class="cart-drawer__empty">Your cart is empty. Add products from the collection to get started.</p>';
      return;
    }

    cartItemsEl.innerHTML = cart.map((item) => {
      const maxStock = stockMap.has(item.id) ? stockMap.get(item.id) : 99;
      const atMax = item.qty >= maxStock;
      return `
        <div class="cart-item">
          <img class="cart-item__img" src="${esc(item.img)}" alt="${esc(item.name)}" />
          <div class="cart-item__info">
            <div class="cart-item__name">${esc(item.name)}</div>
            <div class="cart-item__price">${fmt(item.price * item.qty)} (${fmt(item.price)} each)</div>
            <div class="cart-item__controls">
              <button type="button" class="cart-item__qty-btn" data-cart-dec="${esc(item.id)}" aria-label="Decrease quantity">-</button>
              <span>${item.qty}</span>
              <button type="button" class="cart-item__qty-btn" data-cart-inc="${esc(item.id)}" aria-label="Increase quantity" ${atMax ? 'disabled' : ''}>+</button>
              <button type="button" class="cart-item__remove" data-cart-rem="${esc(item.id)}">Remove</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  document.addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-add-cart]');
    if (addBtn) {
      const id = addBtn.dataset.id;
      const name = addBtn.dataset.name;
      const price = parseFloat(String(addBtn.dataset.price).replace(/,/g, ''));
      const img = addBtn.dataset.img || '';
      const maxStock = stockMap.has(id)
        ? stockMap.get(id)
        : (addBtn.dataset.stock !== undefined ? Number(addBtn.dataset.stock) : 99);

      if (maxStock <= 0) {
        alert('Sorry, this product is currently out of stock.');
        setButtonStockState(addBtn, 0);
        return;
      }

      const existing = cart.find((item) => item.id === id);
      let added = true;

      if (existing) {
        if (existing.qty < maxStock) {
          existing.qty += 1;
        } else {
          added = false;
          alert(`Only ${maxStock} left in stock.`);
        }
      } else {
        cart.push({ id, name, price, img, qty: 1 });
      }

      saveCart();
      renderCart();

      const original = addBtn.textContent;
      addBtn.textContent = added ? 'Added ✓' : 'Max in cart';
      addBtn.disabled = true;
      setTimeout(() => {
        const currentStock = stockMap.has(id)
          ? stockMap.get(id)
          : (addBtn.dataset.stock !== undefined ? Number(addBtn.dataset.stock) : 99);
        setButtonStockState(addBtn, currentStock);
        if (currentStock > 0) {
          addBtn.textContent = original === 'Out of stock' || original === 'Sold Out' ? 'Add to Cart' : original;
        }
      }, 1000);
      return;
    }

    const incBtn = e.target.closest('[data-cart-inc]');
    if (incBtn) {
      const id = incBtn.dataset.cartInc;
      const item = cart.find((i) => i.id === id);
      const maxStock = stockMap.has(id) ? stockMap.get(id) : 99;
      if (item && item.qty < maxStock) {
        item.qty += 1;
      } else if (item) {
        alert(`Only ${maxStock} left in stock.`);
      }
      saveCart();
      renderCart();
      return;
    }

    const decBtn = e.target.closest('[data-cart-dec]');
    if (decBtn) {
      const idx = cart.findIndex((i) => i.id === decBtn.dataset.cartDec);
      if (idx > -1) {
        if (cart[idx].qty > 1) {
          cart[idx].qty -= 1;
        } else {
          cart.splice(idx, 1);
        }
      }
      saveCart();
      renderCart();
      return;
    }

    const remBtn = e.target.closest('[data-cart-rem]');
    if (remBtn) {
      cart = cart.filter((i) => i.id !== remBtn.dataset.cartRem);
      saveCart();
      renderCart();
    }
  });

  if (openCartBtn) openCartBtn.addEventListener('click', openCart);
  if (closeCartBtn) closeCartBtn.addEventListener('click', closeCart);
  if (closeCartBackdrop) closeCartBackdrop.addEventListener('click', closeCart);

  if (clearCartBtn) {
    clearCartBtn.addEventListener('click', () => {
      cart = [];
      saveCart();
      renderCart();
      if (formErrorEl) formErrorEl.textContent = '';
    });
  }

  if (checkoutForm) {
    checkoutForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (formErrorEl) formErrorEl.textContent = '';

      if (cart.length === 0) {
        if (formErrorEl) formErrorEl.textContent = 'Your cart is empty.';
        return;
      }

      const fullName = document.getElementById('custName').value.trim();
      const email = document.getElementById('custEmail').value.trim();
      const phone = document.getElementById('custPhone').value.trim();
      const address = document.getElementById('custAddress').value.trim();

      if (!fullName || !email || !phone || !address) {
        if (formErrorEl) formErrorEl.textContent = 'Please fill in your name, email, phone, and delivery address.';
        return;
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (formErrorEl) formErrorEl.textContent = 'Please enter a valid email address.';
        return;
      }

      if (typeof PaystackPop !== 'function') {
        if (formErrorEl) formErrorEl.textContent = 'Paystack is still loading. Please check your connection and try again.';
        return;
      }

      checkoutCartBtn.disabled = true;
      checkoutCartBtn.textContent = 'Checking Stock...';

      try {
        const orderRes = await fetch(`${API_BASE}/api/orders/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer: { name: fullName, email, phone, address },
            items: cart.map((i) => ({ id: i.id, qty: i.qty })),
            currency: CURRENCY
          })
        });

        const orderData = await orderRes.json();
        if (!orderRes.ok) {
          throw new Error(orderData.error || 'Unable to start checkout.');
        }

        const { orderId, totalCents } = orderData;
        const { totalItems } = getTotals();
        const orderSummary = cart.map((i) => `${i.qty}x ${i.name} (${fmt(i.price * i.qty)})`).join(' | ');
        const nameParts = fullName.split(/\s+/);

        closeCart();

        const popup = new PaystackPop();
        popup.newTransaction({
          key: PAYSTACK_PUBLIC_KEY,
          email: email,
          amount: totalCents,
          currency: CURRENCY,
          firstName: nameParts[0] || '',
          lastName: nameParts.slice(1).join(' ') || '',
          phone: phone,
          metadata: {
            order_id: orderId,
            total_items: totalItems,
            order_items: orderSummary,
            delivery_address: address,
            custom_fields: [
              { display_name: 'Order ID', variable_name: 'order_id', value: orderId },
              { display_name: 'Customer Name', variable_name: 'customer_name', value: fullName },
              { display_name: 'Phone Number', variable_name: 'phone_number', value: phone },
              { display_name: 'Delivery Address', variable_name: 'delivery_address', value: address },
              { display_name: 'Items Ordered', variable_name: 'items_ordered', value: orderSummary }
            ]
          },
          onSuccess: async (transaction) => {
            let status = 'unverified';
            try {
              const verifyRes = await fetch(`${API_BASE}/api/orders/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId, reference: transaction.reference })
              });
              const verifyData = await verifyRes.json().catch(() => ({}));
              if (verifyRes.ok) {
                status = verifyData.status || 'paid';
                if (Array.isArray(verifyData.products)) applyStockToCards(verifyData.products);
              } else {
                loadLiveProducts();
              }
            } catch (err) {
              loadLiveProducts();
            }

            cart = [];
            saveCart();
            renderCart();
            checkoutForm.reset();

            if (status === 'paid') {
              alert(`Order ${orderId} confirmed! Payment reference: ${transaction.reference}.`);
            } else if (status === 'needs_review') {
              alert(`Payment received for order ${orderId} (ref ${transaction.reference}), but we need to double-check stock. We will contact you shortly.`);
            } else {
              alert(`Payment received (ref ${transaction.reference}). We are still confirming order ${orderId}. If you hear nothing within 24 hours, contact us with this reference.`);
            }
          },
          onCancel: () => {
            openCart();
          }
        });
      } catch (err) {
        if (formErrorEl) formErrorEl.textContent = err.message || 'Checkout failed. Please try again.';
        loadLiveProducts();
      } finally {
        renderCart();
      }
    });
  }

  renderCart();
  loadLiveProducts();
})();

/* ── PRODUCT DETAILS MODAL ── */
(function () {
  const PRODUCT_DETAILS = {
    'anna-glow-serum': {
      size: '30ml',
      desc: 'A daily brightening serum made for dark skin tones. It targets stubborn dark spots and post-blemish marks while keeping skin hydrated and calm.',
      benefits: ['Fades dark spots and uneven tone over time', 'Calms visible breakouts and redness', 'All-day hydration without a greasy feel', 'Layers well under moisturizer and SPF'],
      texture: 'Lightweight, silky serum that absorbs in seconds and leaves a soft, non-sticky finish.',
      ingredients: 'Niacinamide, Hyaluronic Acid, Alpha Arbutin, Licorice Root Extract, Aloe Vera, Vitamin E.',
      how: 'Morning and night, apply 3-4 drops to clean, damp skin. Press in gently, then follow with moisturizer. Use SPF in the daytime.'
    },
    'complete-3-step-set': {
      size: 'Cleanser + Serum 30ml + Moisture Cream',
      desc: 'Our full daily routine in one bundle: cleanse, treat, and moisturize. Everything you need to start, at a saving.',
      benefits: ['Complete routine, nothing to figure out', 'Saves $13 compared with buying each separately', 'Formulated to work together without clashing', 'Suitable for daily morning and evening use'],
      texture: 'A gel-cream cleanser, a silky serum, and a rich satin-finish cream.',
      ingredients: 'Honey & Aloe Cleanser, Anna Glow Serum, and Barrier Moisture Cream. See each product for its full ingredient list.',
      how: 'Step 1: Cleanse with the Honey & Aloe Cleanser. Step 2: Apply Anna Glow Serum to damp skin. Step 3: Seal with Barrier Moisture Cream. Repeat morning and night.'
    },
    'honey-aloe-cleanser': {
      size: '120ml',
      desc: 'A gentle gel cleanser that clears excess oil, dirt, and acne-causing bacteria without stripping or drying dark skin.',
      benefits: ['Deep cleans without tightness', 'Helps reduce acne-causing bacteria', 'Soothes with aloe and honey', 'Keeps the skin barrier comfortable'],
      texture: 'Clear-to-golden gel that lathers lightly and rinses clean.',
      ingredients: 'Raw Honey, Aloe Vera, Glycerin, Mild Coco-Glucoside Cleansers, Green Tea Extract.',
      how: 'Massage a small amount onto damp skin for 30-60 seconds. Rinse with lukewarm water and pat dry. Use morning and night.'
    },
    'niacinamide-spot-serum': {
      size: '30ml',
      desc: 'A targeted serum that balances oil, refines the look of pores, and fades marks left behind after breakouts.',
      benefits: ['Balances excess oil', 'Visibly refines pores', 'Fades post-blemish marks', 'Strengthens the skin barrier'],
      texture: 'Clear, water-light serum with no stickiness, ideal for oily and combination skin.',
      ingredients: 'Niacinamide, Zinc PCA, Panthenol (Vitamin B5), Hyaluronic Acid, Centella Asiatica.',
      how: 'Apply 3-4 drops to clean skin, focusing on oily areas and marks. Use once or twice daily, before moisturizer.'
    },
    'vitamin-c-drops': {
      size: '30ml',
      desc: 'A high-potency antioxidant concentrate that brightens dull, uneven skin and protects against daily environmental stress.',
      benefits: ['Brightens dull skin', 'Evens out tone', 'Antioxidant protection', 'Boosts radiance with regular use'],
      texture: 'Fluid, lightweight drops that sink in quickly with a fresh, non-oily feel.',
      ingredients: 'Ascorbic Acid derivative (Vitamin C), Ferulic Acid, Vitamin E, Hyaluronic Acid, Aloe Vera.',
      how: 'Use in the morning. Apply 4-5 drops to clean skin, let it absorb, then moisturizer and SPF. Start every other day if your skin is sensitive. Keep tightly closed, away from light and heat.'
    },
    'bha-rescue-gel': {
      size: '20ml',
      desc: 'A fast-acting overnight spot gel that calms active blemishes without harsh peeling.',
      benefits: ['Targets active spots overnight', 'Helps unclog pores', 'Reduces redness and swelling', 'Gentle on surrounding skin'],
      texture: 'Clear, cooling gel that dries down to a light, invisible layer.',
      ingredients: 'Salicylic Acid (BHA), Willow Bark Extract, Tea Tree Leaf Oil, Allantoin, Aloe Vera.',
      how: 'At night, dab a thin layer on clean, dry spots only. Do not rub in. Use up to once a day. Avoid eyes and broken skin. Use SPF the next morning.'
    },
    'rosehip-recovery-oil': {
      size: '30ml',
      desc: 'A cold-pressed botanical facial oil that seals in moisture and softens the look of old marks and scars.',
      benefits: ['Seals in moisture', 'Softens the look of old marks and scars', 'Supports skin recovery overnight', 'Leaves skin with a healthy glow'],
      texture: 'Light, dry-touch oil that absorbs without leaving a heavy film.',
      ingredients: 'Cold-pressed Rosehip Seed Oil, Squalane, Jojoba Oil, Vitamin E.',
      how: 'At night, warm 3-5 drops between your palms and press onto face and neck as the last step of your routine. Can also be mixed into moisturizer.'
    },
    'aloe-rose-mist': {
      size: '100ml',
      desc: 'An alcohol-free hydrating toner mist that cools and refreshes skin and preps it for serums.',
      benefits: ['Instant hydration and cooling', 'Alcohol-free and non-stripping', 'Preps skin so serums absorb better', 'Refreshes over makeup or during the day'],
      texture: 'Ultra-fine, water-light mist with a soft rose scent.',
      ingredients: 'Aloe Vera Juice, Rose Water, Glycerin, Hyaluronic Acid, Panthenol.',
      how: 'Hold 20cm from your face, close your eyes, and spritz 2-3 times after cleansing or any time through the day. Follow with serum and moisturizer.'
    },
    'oat-milk-cleanser': {
      size: '150ml',
      desc: 'A creamy daily wash made for dry, sensitive, or reactive skin that cleans without leaving it tight.',
      benefits: ['Cleans gently without drying', 'Soothes sensitive and reactive skin', 'Leaves skin soft and comfortable', 'Fragrance-light formula'],
      texture: 'Soft, milky cream that foams very lightly and rinses off easily.',
      ingredients: 'Colloidal Oat Extract, Oat Milk, Shea Butter, Glycerin, Ceramides.',
      how: 'Massage onto damp skin in circles, then rinse with lukewarm water. Use morning and night.'
    },
    'green-tea-polish': {
      size: '80g',
      desc: 'A fine exfoliating polish that smooths rough texture and unclogs pores without causing micro-tears.',
      benefits: ['Smooths rough, bumpy texture', 'Unclogs pores', 'Soothes with green tea antioxidants', 'Gentle, rounded exfoliating particles'],
      texture: 'Soft, creamy scrub with fine, smooth grains that melt slightly with water.',
      ingredients: 'Green Tea Extract, Jojoba Beads, Rice Powder, Kaolin Clay, Glycerin.',
      how: 'Twice a week, massage a small amount onto damp skin using light circular motions for 30 seconds. Avoid the eye area. Rinse well and moisturize.'
    },
    'barrier-moisture-cream': {
      size: '50ml',
      desc: 'A ceramide-rich daily cream that locks in 24-hour hydration and strengthens the skin barrier with a natural satin finish.',
      benefits: ['24-hour hydration', 'Strengthens the skin barrier', 'Reduces dryness and flaking', 'Natural satin finish, no white cast'],
      texture: 'Rich but breathable cream that melts into skin and finishes soft, not greasy.',
      ingredients: 'Ceramides, Shea Butter, Squalane, Glycerin, Panthenol, Niacinamide.',
      how: 'Morning and night, apply a pea-to-almond sized amount to face and neck after serum. Use SPF over it in the daytime.'
    },
    'invisible-spf-50': {
      size: '50ml',
      desc: 'A broad-spectrum SPF 50 gel designed to leave no white cast on dark skin, so you can protect your skin and your tone.',
      benefits: ['SPF 50 broad-spectrum protection', 'No white cast', 'Lightweight and non-greasy', 'Works well under makeup'],
      texture: 'Clear, fresh gel that blends in completely and dries to a smooth, matte-natural finish.',
      ingredients: 'Modern UV filters, Niacinamide, Aloe Vera, Vitamin E, Hyaluronic Acid.',
      how: 'As the last step of your morning routine, apply generously to face and neck (about two finger-lengths). Reapply every 2 hours in strong sun.'
    },
    'overnight-repair-mask': {
      size: '60ml',
      desc: 'A rich sleeping mask that works while you rest to repair, replenish, and wake you up with softer, plumper skin.',
      benefits: ['Deep overnight hydration', 'Supports skin repair while you sleep', 'Softens dry and rough patches', 'Wake up to smoother, glowing skin'],
      texture: 'Thick, cushiony gel-cream that sinks in and leaves a soft, slightly dewy finish.',
      ingredients: 'Shea Butter, Hyaluronic Acid, Peptides, Ceramides, Aloe Vera, Centella Asiatica.',
      how: 'As the last step of your night routine, apply a thin, even layer to face and neck. Leave on overnight and rinse in the morning. Use 2-3 times a week or as needed.'
    }
  };

  const modal = document.getElementById('pdModal');
  if (!modal) return;
  const $ = (id) => document.getElementById(id);
  const orderBtn = $('pdOrderBtn');
  let lastFocus = null;

  function openModal(id) {
    const info = PRODUCT_DETAILS[id];
    const src = document.querySelector('[data-add-cart][data-id="' + id + '"]:not(#pdOrderBtn)');
    if (!info || !src) return;

    $('pdTitle').textContent = src.dataset.name;
    $('pdPrice').textContent = '$' + Number(String(src.dataset.price).replace(/,/g, '')).toFixed(2);
    $('pdSize').textContent = info.size;
    $('pdDesc').textContent = info.desc;
    $('pdTexture').textContent = info.texture;
    $('pdIngredients').textContent = info.ingredients;
    $('pdHow').textContent = info.how;
    $('pdBenefits').innerHTML = info.benefits.map((b) => '<li>' + b + '</li>').join('');

    const img = $('pdImg');
    img.src = src.dataset.img.replace('w=400', 'w=800');
    img.alt = src.dataset.name;
    img.style.visibility = 'visible';

    orderBtn.dataset.id = src.dataset.id;
    orderBtn.dataset.name = src.dataset.name;
    orderBtn.dataset.price = src.dataset.price;
    orderBtn.dataset.img = src.dataset.img;
    const label = src.textContent.trim();
    const soldOut = src.disabled || label === 'Out of stock' || label === 'Sold Out';
    orderBtn.disabled = soldOut;
    orderBtn.textContent = soldOut ? 'Out of stock' : 'Add to Cart';
    orderBtn.classList.toggle('is-out-of-stock', soldOut);

    lastFocus = document.activeElement;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    modal.querySelector('.pd-modal__panel').scrollTop = 0;
    modal.querySelector('.pd-modal__close').focus();
  }

  function closeModal() {
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('click', (e) => {
    const d = e.target.closest('[data-details]');
    if (d) { openModal(d.dataset.details); return; }
    if (e.target.closest('[data-pd-close]')) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('is-open')) closeModal();
  });
})();

/* ── STORE POLICY MODAL ── */
(function () {
  const POLICIES = {
    shipping: {
      eyebrow: 'Delivery & Dispatch',
      title: 'Worldwide Shipping Policy',
      html: `
        <h4>Order Processing</h4>
        <p>All verified orders are packed and dispatched within 24 hours (Monday–Saturday). You will receive confirmation once your parcel leaves our facility.</p>
        <h4>Estimated Delivery Times</h4>
        <p><strong>Nigeria:</strong> 1–3 business days nationwide via tracked courier.</p>
        <p><strong>International (US, UK, Canada &amp; Worldwide):</strong> 4–8 business days via express international shipping. Customs duties or local import taxes, if applicable, are covered by the recipient.</p>
        <h4>Accurate Address</h4>
        <p>Please ensure your phone number, street address, city, and country are entered accurately at checkout so couriers can reach you without delay.</p>
      `
    },
    refund: {
      eyebrow: 'Returns & Hygiene',
      title: 'Refund & Return Policy',
      html: `
        <h4>No Returns on Opened Items</h4>
        <p>For strict hygiene and product safety reasons, <strong>we do not accept returns or issue refunds on any skincare product that has been opened, unsealed, or used</strong>.</p>
        <h4>Unopened Items &amp; Damaged Deliveries</h4>
        <p>If your item arrives damaged in transit or you received the wrong product, email <strong>yusufeniola883@gmail.com</strong> within 48 hours of delivery with your Order ID and clear photos so we can send a replacement.</p>
        <p>Unopened items in their original sealed packaging may be requested for return within 7 days of delivery; return shipping costs are paid by the customer.</p>
      `
    },
    terms: {
      eyebrow: 'Store Terms',
      title: 'Terms & Conditions',
      html: `
        <h4>Product Use &amp; Patch Testing</h4>
        <p>Anna Skincare formulas are cosmetic skincare products intended for external use only and are not medical treatments. Always perform a 24-hour patch test before full application and discontinue use if irritation occurs.</p>
        <h4>Pricing &amp; Inventory</h4>
        <p>All prices and live stock availability are verified at checkout. Orders are confirmed only after payment verification.</p>
      `
    }
  };

  const modal = document.getElementById('policyModal');
  if (!modal) return;

  function openPolicy(key) {
    const data = POLICIES[key];
    if (!data) return;
    document.getElementById('policyEyebrow').textContent = data.eyebrow;
    document.getElementById('policyTitle').textContent = data.title;
    document.getElementById('policyContent').innerHTML = data.html;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closePolicy() {
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-policy]');
    if (trigger) { openPolicy(trigger.dataset.policy); return; }
    if (e.target.closest('[data-policy-close]')) closePolicy();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('is-open')) closePolicy();
  });
})();