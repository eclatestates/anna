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

window.addEventListener('scroll', () => {
  const y = window.scrollY;
  if (nav) nav.classList.toggle('scrolled', menuOpen || y > 50);
  if (scBtn) scBtn.classList.toggle('visible', y > 500);
  if (heroBgImg) {
    heroBgImg.style.transform = y < window.innerHeight
      ? `translateY(${y * 0.12}px) scale(1.03)`
      : '';
  }
}, { passive: true });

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

// Reveal on scroll (falls back to visible if IntersectionObserver is missing)
const revealEls = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
  const obs = new IntersectionObserver(entries => {
    entries.forEach((e, idx) => {
      if (e.isIntersecting) {
        e.target.style.transitionDelay = `${Math.min(idx * 45, 180)}ms`;
        e.target.classList.add('visible');
        obs.unobserve(e.target);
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

// Hide broken images instead of showing the broken-image icon
document.querySelectorAll('img').forEach(img => {
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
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