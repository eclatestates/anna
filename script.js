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
      ? `translateY(&#8358;{y * 0.12}px) scale(1.03)` : '';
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
        el.style.transitionDelay = `&#8358;{Math.min(idx * 45, 180)}ms`;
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


/* ── SHOPPING CART DRAWER & PAYSTACK CHECKOUT ── */
(function () {
  // REPLACE THIS WITH YOUR PAYSTACK PUBLIC KEY (Settings > API Keys & Webhooks)
  const PAYSTACK_PUBLIC_KEY = 'pk_live_02a5c29475bd2a44d68e1aa84970afa5ad9cfcce';
  const CURRENCY = 'NGN'; // Change to 'NGN' if your Paystack account charges in Naira

  const STORAGE_KEY = 'anna_skincare_cart';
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
    if (cartSubtotalEl) cartSubtotalEl.textContent = `&#8358;&#8358;{subtotal.toFixed(2)}`;
    if (checkoutCartBtn) {
      checkoutCartBtn.disabled = cart.length === 0;
      checkoutCartBtn.textContent = cart.length === 0
        ? 'Pay Now with Paystack'
        : `Pay &#8358;&#8358;{subtotal.toFixed(2)} with Paystack`;
    }

    if (!cartItemsEl) return;

    if (cart.length === 0) {
      cartItemsEl.innerHTML = '<p class="cart-drawer__empty">Your cart is empty. Add products from the collection to get started.</p>';
      return;
    }

    cartItemsEl.innerHTML = cart.map((item) => `
      <div class="cart-item">
        <img class="cart-item__img" src="&#8358;{esc(item.img)}" alt="&#8358;{esc(item.name)}" />
        <div class="cart-item__info">
          <div class="cart-item__name">&#8358;{esc(item.name)}</div>
          <div class="cart-item__price">&#8358;&#8358;{(item.price * item.qty).toFixed(2)} (&#8358;&#8358;{item.price} each)</div>
          <div class="cart-item__controls">
            <button type="button" class="cart-item__qty-btn" data-cart-dec="&#8358;{esc(item.id)}" aria-label="Decrease quantity">-</button>
            <span>&#8358;{item.qty}</span>
            <button type="button" class="cart-item__qty-btn" data-cart-inc="&#8358;{esc(item.id)}" aria-label="Increase quantity">+</button>
            <button type="button" class="cart-item__remove" data-cart-rem="&#8358;{esc(item.id)}">Remove</button>
          </div>
        </div>
      </div>
    `).join('');
  }

  document.addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-add-cart]');
    if (addBtn) {
      const id = addBtn.dataset.id;
      const name = addBtn.dataset.name;
      const price = parseFloat(addBtn.dataset.price);
      const img = addBtn.dataset.img || '';

      const existing = cart.find((item) => item.id === id);
      if (existing) {
        existing.qty += 1;
      } else {
        cart.push({ id, name, price, img, qty: 1 });
      }

      saveCart();
      renderCart();
      openCart();
      return;
    }

    const incBtn = e.target.closest('[data-cart-inc]');
    if (incBtn) {
      const item = cart.find((i) => i.id === incBtn.dataset.cartInc);
      if (item) item.qty += 1;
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
    checkoutForm.addEventListener('submit', (e) => {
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

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+&#8358;/.test(email)) {
        if (formErrorEl) formErrorEl.textContent = 'Please enter a valid email address.';
        return;
      }

      if (typeof PaystackPop !== 'function') {
        if (formErrorEl) formErrorEl.textContent = 'Payment system is still loading. Please check your connection and try again.';
        return;
      }

      const { totalItems, subtotal } = getTotals();
      const amountInSubunit = Math.round(subtotal * 100); // Paystack expects cents/kobo
      const orderSummary = cart.map((i) => `&#8358;{i.qty}x &#8358;{i.name} (&#8358;&#8358;{(i.price * i.qty).toFixed(2)})`).join(' | ');
      const nameParts = fullName.split(/\s+/);
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';

      closeCart();

      const popup = new PaystackPop();
      popup.newTransaction({
        key: PAYSTACK_PUBLIC_KEY,
        email: email,
        amount: amountInSubunit,
        currency: CURRENCY,
        firstName: firstName,
        lastName: lastName,
        phone: phone,
        metadata: {
          total_items: totalItems,
          order_items: orderSummary,
          delivery_address: address,
          custom_fields: [
            {
              display_name: 'Customer Name',
              variable_name: 'customer_name',
              value: fullName
            },
            {
              display_name: 'Phone Number',
              variable_name: 'phone_number',
              value: phone
            },
            {
              display_name: 'Delivery Address',
              variable_name: 'delivery_address',
              value: address
            },
            {
              display_name: 'Total Items',
              variable_name: 'total_items',
              value: String(totalItems)
            },
            {
              display_name: 'Items Ordered',
              variable_name: 'items_ordered',
              value: orderSummary
            }
          ]
        },
        onSuccess: (transaction) => {
          cart = [];
          saveCart();
          renderCart();
          checkoutForm.reset();
          alert(`Payment successful! Reference: &#8358;{transaction.reference}. Your order (&#8358;{totalItems} item&#8358;{totalItems > 1 ? 's' : ''}) has been received.`);
        },
        onCancel: () => {
          openCart();
        }
      });
    });
  }

  renderCart();
})();