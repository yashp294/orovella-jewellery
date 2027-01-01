/* ==========================================================================
   OROVELLA Storefront Client Application
   Features: Catalog filtering, Quick-View, Wishlist, Bag, Instagram Reels
             Carousel + Viewer, and Complete WhatsApp Order System
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    bag: 'orovella_bag_v1',
    wishlist: 'orovella_wishlist_v1',
    lastCustomer: 'orovella_customer_v1',
    customReviews: 'orovella_reviews_v1'
  };

  const state = {
    config: { ...(window.OROVELLA_DEFAULTS || {}) },
    products: [],
    collections: [],
    reels: [],
    reviews: [],
    filtered: [],
    activeCategory: 'all',
    activeCollection: 'all',
    searchQuery: '',
    sortBy: 'featured',
    visibleLimit: 16,
    bag: loadJson(STORAGE_KEYS.bag, []),
    wishlist: loadJson(STORAGE_KEYS.wishlist, []),
    bagStep: 'cart', // 'cart' | 'checkout' | 'confirmed'
    lastOrder: null,
    currentQuickViewId: null,
    qvQty: 1
  };

  // DOM References
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const el = {
    header: $('#site-header'),
    searchToggle: $('#header-search-toggle'),
    searchPanel: $('#header-search-panel'),
    searchForm: $('#header-search-form'),
    searchInputHeader: $('#header-search-input'),
    searchClose: $('#header-search-close'),
    mobileOpen: $('#mobile-menu-open'),
    mobileDrawer: $('#mobile-nav-drawer'),
    mobileClose: $('#mobile-menu-close'),
    categoryTabs: $('#category-tabs'),
    collectionChips: $('#collection-chips'),
    catalogSearch: $('#catalog-search'),
    catalogSort: $('#catalog-sort'),
    resultsCount: $('#results-count'),
    clearFilters: $('#clear-filters-btn'),
    productGrid: $('#product-grid'),
    loadMoreWrap: $('#load-more-wrap'),
    loadMoreProgress: $('#load-more-progress'),
    loadMoreBtn: $('#load-more-btn'),
    reelsTrack: $('#reels-track'),
    reelsDots: $('#reels-dots'),
    reelsPrev: $('#reels-prev'),
    reelsNext: $('#reels-next'),
    bagOpenBtn: $('#bag-open-btn'),
    bagDrawer: $('#bag-drawer'),
    bagCloseBtn: $('#bag-close-btn'),
    bagBody: $('#bag-body'),
    bagFoot: $('#bag-foot'),
    bagTitle: $('#bag-drawer-title'),
    bagCount: $('#bag-count'),
    wishlistOpenBtn: $('#wishlist-open-btn'),
    wishlistDrawer: $('#wishlist-drawer'),
    wishlistCloseBtn: $('#wishlist-close-btn'),
    wishlistBody: $('#wishlist-body'),
    wishlistCount: $('#wishlist-count'),
    productModal: $('#product-modal'),
    productModalClose: $('#product-modal-close'),
    quickviewContent: $('#quickview-content'),
    reelModal: $('#reel-modal'),
    reelModalClose: $('#reel-modal-close'),
    reelViewerContent: $('#reel-viewer-content'),
    toast: $('#toast')
  };

  // Helpers
  function loadJson(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val ? JSON.parse(val) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // Storage unavailable
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(num) {
    return `₹${Number(num || 0).toLocaleString('en-IN')}`;
  }

  function getProductById(id) {
    return state.products.find((p) => p.id === id);
  }

  function buildWhatsAppUrl(message) {
    const cleanPhone = String(state.config.whatsappNumber || '').replace(/\D/g, '');
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('is-visible');
    }, 2800);
  }

  // Light-dismiss fallback for <dialog closedby="any"> on browsers without native support
  function installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of $$('dialog[closedby="any"]')) {
      let downOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        downOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (downOutside && isOutside(e, dialog)) closeTopLayer(dialog);
      });
      dialog.addEventListener('cancel', (e) => {
        if (e.cancelable) { e.preventDefault(); closeTopLayer(dialog); }
      });
    }
  }

  // Top-Layer Exit Animation Helper (@starting-style + allow-discrete + fallback)
  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) return false;
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
  }

  async function closeTopLayer(dialog) {
    if (!dialog || !dialog.open) return;
    if (!supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const anims = dialog.getAnimations({ subtree: true });
      if (anims.length > 0) {
        await Promise.race([
          Promise.allSettled(anims.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 600))
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    dialog.close();
  }

  // Smooth Scroll Reveal Observer (zero dependencies, 60fps compositor)
  function initScrollReveals() {
    document.documentElement.classList.add('js-ready');
    const targets = $$('.reveal');
    if (!targets.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      targets.forEach((t) => t.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const idx = Number(entry.target.dataset.revealIdx || 0);
          entry.target.style.setProperty('--reveal-delay', `${Math.min(idx, 5) * 65}ms`);
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -36px 0px' }
    );
    targets.forEach((t, i) => {
      const siblingIdx = t.parentElement ? [...t.parentElement.children].indexOf(t) : i;
      t.dataset.revealIdx = String(Math.max(0, siblingIdx));
      io.observe(t);
    });
  }

  // Bag & Wishlist State Helpers
  function updateCounts() {
    const bagTotalQty = state.bag.reduce((sum, item) => sum + item.qty, 0);
    const prevBag = Number(el.bagCount.dataset.count || 0);
    const prevWish = Number(el.wishlistCount.dataset.count || 0);
    el.bagCount.textContent = bagTotalQty;
    el.bagCount.dataset.count = String(bagTotalQty);
    if (bagTotalQty !== prevBag) {
      el.bagCount.classList.remove('is-popping');
      void el.bagCount.offsetWidth;
      el.bagCount.classList.add('is-popping');
    }
    el.wishlistCount.textContent = state.wishlist.length;
    el.wishlistCount.dataset.count = String(state.wishlist.length);
    if (state.wishlist.length !== prevWish) {
      el.wishlistCount.classList.remove('is-popping');
      void el.wishlistCount.offsetWidth;
      el.wishlistCount.classList.add('is-popping');
    }
  }

  function getProductStatus(p) {
    if (!p) return 'in_stock';
    if (p.status === 'out_of_stock' || p.status === 'coming_soon' || p.status === 'in_stock') {
      return p.status;
    }
    return p.inStock === false ? 'out_of_stock' : 'in_stock';
  }

  function getStatusLabel(status) {
    if (status === 'out_of_stock') return 'Out of Stock';
    if (status === 'coming_soon') return 'Coming Soon';
    return 'In Stock';
  }

  function isStaticHosting() {
    return location.hostname.endsWith('github.io') || location.protocol === 'file:';
  }

  function getBagTotals() {
    let subtotal = 0;
    const enriched = state.bag
      .map((item) => {
        const product = getProductById(item.id);
        if (!product || getProductStatus(product) !== 'in_stock') return null;
        const lineTotal = product.price * item.qty;
        subtotal += lineTotal;
        return { ...item, product, lineTotal };
      })
      .filter(Boolean);
    const threshold = Number(state.config.freeShippingThreshold) || 1999;
    const flatFee = Number(state.config.flatShippingFee) || 99;
    const shipping = subtotal === 0 || subtotal >= threshold ? 0 : flatFee;
    return { enriched, subtotal, shipping, total: subtotal + shipping, threshold };
  }

  function addToBag(productId, qty = 1, variant = '') {
    const product = getProductById(productId);
    if (!product) return;
    const status = getProductStatus(product);
    if (status !== 'in_stock') {
      showToast(
        status === 'coming_soon'
          ? `"${product.title}" is coming soon — tap Pre-Book on WhatsApp`
          : `"${product.title}" is currently out of stock — tap Notify Me`
      );
      return;
    }
    const existing = state.bag.find((i) => i.id === productId && (i.variant || '') === (variant || ''));
    if (existing) {
      existing.qty = Math.min(20, existing.qty + qty);
    } else {
      state.bag.push({ id: productId, qty: Math.min(20, qty), variant: variant || '' });
    }
    saveJson(STORAGE_KEYS.bag, state.bag);
    updateCounts();
    syncCartButtons();
    showToast(`Added "${product.title}" — tap View in Cart`);
  }

  function updateBagQty(index, delta) {
    if (!state.bag[index]) return;
    state.bag[index].qty += delta;
    if (state.bag[index].qty <= 0) {
      state.bag.splice(index, 1);
    } else {
      state.bag[index].qty = Math.min(20, state.bag[index].qty);
    }
    saveJson(STORAGE_KEYS.bag, state.bag);
    updateCounts();
    syncCartButtons();
    renderBagDrawer();
  }

  function isInBag(productId) {
    return state.bag.some((item) => item.id === productId);
  }

  function syncCartButtons() {
    $$('[data-cart-btn]').forEach((btn) => {
      const id = btn.dataset.cartBtn;
      const inCart = isInBag(id);
      if (inCart) {
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-in-cart');
        btn.textContent = '✓ View in Cart';
        btn.setAttribute('data-action', 'view-cart');
      } else {
        btn.classList.remove('btn-in-cart');
        btn.classList.add('btn-primary');
        btn.textContent = 'Add to Cart';
        btn.setAttribute('data-action', 'add');
      }
    });
  }

  function removeBagItem(index) {
    state.bag.splice(index, 1);
    saveJson(STORAGE_KEYS.bag, state.bag);
    updateCounts();
    syncCartButtons();
    renderBagDrawer();
  }

  function toggleWishlist(productId) {
    const product = getProductById(productId);
    if (!product) return;
    const idx = state.wishlist.indexOf(productId);
    let saved = false;
    if (idx === -1) {
      state.wishlist.push(productId);
      saved = true;
    } else {
      state.wishlist.splice(idx, 1);
    }
    saveJson(STORAGE_KEYS.wishlist, state.wishlist);
    updateCounts();
    // Sync all visible heart buttons for this product
    $$(`[data-wishlist-id="${CSS.escape(productId)}"]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(saved));
      btn.setAttribute('aria-label', saved ? `Remove ${product.title} from wishlist` : `Save ${product.title} to wishlist`);
      btn.classList.remove('is-popping');
      void btn.offsetWidth;
      btn.classList.add('is-popping');
    });
    showToast(saved ? `Saved "${product.title}"` : `Removed from saved pieces`);
    if (el.wishlistDrawer.open) renderWishlistDrawer();
  }

  // WhatsApp Single-Item Message
  function orderSingleOnWhatsApp(productId, qty = 1, variant = '') {
    const p = getProductById(productId);
    if (!p) return;
    const status = getProductStatus(p);
    const intro =
      status === 'out_of_stock'
        ? `Hello *OROVELLA*! Please notify me when this piece is back in stock:`
        : status === 'coming_soon'
          ? `Hello *OROVELLA*! I would like to pre-book this upcoming piece:`
          : `Hello *OROVELLA*! I would like to enquire / order this piece:`;
    const outro =
      status === 'out_of_stock'
        ? `Let me know when it restocks or if a similar design is available. Thank you!`
        : status === 'coming_soon'
          ? `Please share launch date & pre-booking details. Thank you!`
          : `Please confirm availability & delivery details. Thank you!`;
    const lines = [
      intro,
      ``,
      `• *${p.title}*`,
      `• Design Code: ${p.code}`,
      `• Collection: ${p.collectionName}`,
      status !== 'in_stock' ? `• Status: ${getStatusLabel(status)}` : null,
      variant ? `• Preference: ${variant}` : null,
      status === 'in_stock' ? `• Quantity: ${qty}` : null,
      `• Listed Price: ${formatINR(p.price)}${p.priceRange ? ` (${p.priceRange})` : ''}`,
      ``,
      outro
    ].filter((l) => l !== null);
    window.open(buildWhatsAppUrl(lines.join('\n')), '_blank', 'noopener,noreferrer');
  }

  // Filtering & Rendering Catalog
  function renderCollectionChips() {
    const relevant =
      state.activeCategory === 'all'
        ? state.collections
        : state.collections.filter((c) => c.category === state.activeCategory);

    if (relevant.length <= 1) {
      el.collectionChips.innerHTML = '';
      return;
    }

    const allBtn = `<button type="button" class="collection-chip" data-collection="all" aria-pressed="${state.activeCollection === 'all'}">All ${state.activeCategory === 'all' ? 'Collections' : escapeHtml(state.activeCategory)}</button>`;
    const chips = relevant
      .map(
        (c) =>
          `<button type="button" class="collection-chip" data-collection="${escapeHtml(c.id)}" aria-pressed="${state.activeCollection === c.id}">${escapeHtml(c.shortName)} (${c.count})</button>`
      )
      .join('');
    el.collectionChips.innerHTML = allBtn + chips;
  }

  function applyFilters() {
    let list = state.products;

    if (state.activeCategory !== 'all') {
      list = list.filter((p) => p.category === state.activeCategory);
    }
    if (state.activeCollection !== 'all') {
      list = list.filter((p) => p.collectionId === state.activeCollection);
    }
    if (state.searchQuery.trim()) {
      const q = state.searchQuery.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          p.collectionName.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }

    if (state.sortBy === 'price-asc') {
      list = [...list].sort((a, b) => a.price - b.price || a.code.localeCompare(b.code));
    } else if (state.sortBy === 'price-desc') {
      list = [...list].sort((a, b) => b.price - a.price || a.code.localeCompare(b.code));
    } else if (state.sortBy === 'name-asc') {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title));
    } else {
      list = [...list].sort((a, b) => Number(b.featured) - Number(a.featured));
    }

    state.filtered = list;
    renderCatalog();
  }

  function renderCatalog() {
    const total = state.filtered.length;
    const isFiltering =
      state.activeCategory !== 'all' || state.activeCollection !== 'all' || state.searchQuery.trim() !== '';

    el.clearFilters.hidden = !isFiltering;
    el.resultsCount.textContent =
      total === 0
        ? 'No pieces match your search'
        : `Showing ${Math.min(state.visibleLimit, total)} of ${total} ${total === 1 ? 'piece' : 'pieces'}`;

    if (total === 0) {
      el.productGrid.innerHTML = `
        <div class="empty-state">
          <h3 style="margin:0 0 0.4rem;font-family:var(--font-serif);font-size:1.5rem;color:var(--color-emerald);">No matching pieces found</h3>
          <p style="margin:0 0 1.25rem;color:var(--color-muted);font-size:0.9rem;">Try searching a category like "rings", "hoops", "brooch", or reset your filters to browse all 68 designs.</p>
          <button type="button" class="btn btn-primary btn-sm" id="empty-reset-btn">View All Pieces</button>
        </div>
      `;
      el.loadMoreWrap.hidden = true;
      const resetBtn = $('#empty-reset-btn');
      if (resetBtn) resetBtn.addEventListener('click', resetFilters);
      return;
    }

    const slice = state.filtered.slice(0, state.visibleLimit);
    el.productGrid.innerHTML = slice
      .map((p, idx) => {
        const saved = state.wishlist.includes(p.id);
        const status = getProductStatus(p);
        const cardStateClass =
          status === 'out_of_stock' ? ' is-out-of-stock' : status === 'coming_soon' ? ' is-coming-soon' : '';
        let badgeText = p.badge || '';
        let badgeClass =
          p.badge === 'Limited Edition' || p.badge === 'Festive Favorite' ? 'product-badge is-ruby' : 'product-badge';
        if (status === 'out_of_stock') {
          badgeText = 'Out of Stock';
          badgeClass = 'product-badge is-out';
        } else if (status === 'coming_soon') {
          badgeText = 'Coming Soon';
          badgeClass = 'product-badge is-soon';
        }
        return `
          <article class="product-card is-entering${cardStateClass}" style="--stagger:${Math.min(idx, 11) * 40}ms;">
            <div class="product-media">
              <button type="button" class="product-media-btn" data-open-product="${escapeHtml(p.id)}" aria-label="View details for ${escapeHtml(p.title)}">
                <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.title)} — ${escapeHtml(p.collectionName)}" loading="lazy" width="${p.width || 640}" height="${p.height || 800}">
              </button>
              ${badgeText ? `<span class="${badgeClass}">${escapeHtml(badgeText)}</span>` : ''}
              <button
                type="button"
                class="wishlist-toggle"
                data-wishlist-id="${escapeHtml(p.id)}"
                aria-pressed="${saved}"
                aria-label="${saved ? 'Remove' : 'Save'} ${escapeHtml(p.title)} ${saved ? 'from' : 'to'} wishlist"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                  <path d="M12 20.5s-7-4.4-9.2-8.4C1 8.8 3.1 4.8 7 4.8c2.2 0 3.9 1.2 5 2.9 1.1-1.7 2.8-2.9 5-2.9 3.9 0 6 4 4.2 7.3C19 16.1 12 20.5 12 20.5z"/>
                </svg>
              </button>
            </div>
            <div class="product-body">
              <div class="product-meta">
                <span>${escapeHtml(p.category)}</span>
                <span class="product-code">${escapeHtml(p.code)}</span>
              </div>
              <h3 class="product-title">
                <button type="button" data-open-product="${escapeHtml(p.id)}">${escapeHtml(p.title)}</button>
              </h3>
              <div class="product-price-row">
                <span class="price-current">${formatINR(p.price)}</span>
                ${p.priceRange && p.priceRange !== formatINR(p.price) ? `<span class="price-range">Range ${escapeHtml(p.priceRange)}</span>` : ''}
              </div>
              <div class="product-actions">
                ${
                  status === 'out_of_stock'
                    ? `<button type="button" class="btn btn-notify btn-sm" data-wa-product="${escapeHtml(p.id)}">Notify Me</button>`
                    : status === 'coming_soon'
                      ? `<button type="button" class="btn btn-prebook btn-sm" data-wa-product="${escapeHtml(p.id)}">Pre-Book</button>`
                      : isInBag(p.id)
                        ? `<button type="button" class="btn btn-in-cart btn-sm" data-cart-btn="${escapeHtml(p.id)}" data-action="view-cart">✓ View in Cart</button>`
                        : `<button type="button" class="btn btn-primary btn-sm" data-cart-btn="${escapeHtml(p.id)}" data-action="add">Add to Cart</button>`
                }
                <button type="button" class="product-wa-btn" data-wa-product="${escapeHtml(p.id)}" aria-label="${status === 'out_of_stock' ? 'Notify me about' : status === 'coming_soon' ? 'Pre-book' : 'Order'} ${escapeHtml(p.title)} on WhatsApp" title="${status === 'out_of_stock' ? 'Notify Me on WhatsApp' : status === 'coming_soon' ? 'Pre-Book on WhatsApp' : 'Order on WhatsApp'}">
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.5 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-1.6-.1a14 14 0 0 1-1.5-.5c-2.6-1.1-4.3-3.7-4.4-3.9-.1-.2-1-1.4-1-2.6s.6-1.9.9-2.1c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.3.4-.3.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.8-1c.2-.2.4-.2.7-.1l1.8.9c.3.1.5.2.5.3 0 .2 0 .7-.2 1.3z"/>
                  </svg>
                </button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    if (state.visibleLimit < total) {
      el.loadMoreWrap.hidden = false;
      el.loadMoreProgress.textContent = `Viewed ${slice.length} of ${total} designs`;
      el.loadMoreBtn.textContent = total - slice.length <= 24 ? `View All ${total} Pieces` : 'Show More Pieces';
    } else {
      el.loadMoreWrap.hidden = true;
    }
  }

  function setCategory(category, scroll = false) {
    state.activeCategory = category;
    state.activeCollection = 'all';
    state.visibleLimit = category === 'all' ? 16 : 40;
    $$('.filter-tab', el.categoryTabs).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.category === category));
    });
    renderCollectionChips();
    applyFilters();
    if (scroll) {
      $('#shop').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function resetFilters() {
    state.searchQuery = '';
    el.catalogSearch.value = '';
    el.searchInputHeader.value = '';
    state.sortBy = 'featured';
    el.catalogSort.value = 'featured';
    setCategory('all', false);
  }

  // Instagram Reels Carousel + Real-Time Scroll Snap Feedback
  function renderReels() {
    if (!el.reelsTrack || !state.reels.length) return;

    const featuredGrid = $('#featured-reels-grid');
    const embeddedReels = state.reels.filter((r) => r.embedShortcode || r.videoSrc);
    if (featuredGrid) {
      featuredGrid.innerHTML = embeddedReels
        .map((r) => {
          const product = r.productId ? getProductById(r.productId) : null;
          const facadeHtml = r.videoSrc
            ? `<video controls loading="lazy" playsinline preload="metadata" poster="${escapeHtml(r.coverImage)}" width="360" height="560"><source src="${escapeHtml(r.videoSrc)}" type="video/mp4"></video>`
            : `<button type="button" class="reel-facade-btn" data-load-reel-embed="${escapeHtml(r.embedShortcode)}" data-reel-title="${escapeHtml(r.title)}" aria-label="Play Instagram Reel: ${escapeHtml(r.title)}">
                <img src="${escapeHtml(r.coverImage)}" alt="${escapeHtml(r.title)}" loading="lazy" width="440" height="550">
                <span class="reel-facade-overlay">
                  <span class="reel-facade-play" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  </span>
                  <span class="reel-facade-label">Tap to Play Reel</span>
                  <span class="reel-facade-hint">@orovella_ · Instagram</span>
                </span>
              </button>`;
          return `
            <article class="reel-embed-card">
              <div class="reel-embed-frame">${facadeHtml}</div>
              <div class="reel-embed-footer">
                <span>${escapeHtml(r.tag)} · @orovella_</span>
                <div style="display:flex;gap:0.4rem;">
                  ${product ? `<button type="button" class="btn btn-primary btn-sm" data-open-product="${escapeHtml(product.id)}">Shop</button>` : ''}
                  <a href="${escapeHtml(r.instagramUrl || state.config.instagramUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm">Instagram</a>
                </div>
              </div>
            </article>
          `;
        })
        .join('');
    }

    el.reelsTrack.innerHTML = state.reels
      .map(
        (r, idx) => `
          <button type="button" class="reel-card" data-open-reel="${escapeHtml(r.id)}" aria-label="Play story: ${escapeHtml(r.title)}">
            <img class="reel-cover" src="${escapeHtml(r.coverImage)}" alt="${escapeHtml(r.title)}" loading="lazy" width="480" height="800">
            <div class="reel-scrim">
              <div class="reel-top">
                <span class="reel-pill">${escapeHtml(r.tag)}</span>
                <span>${escapeHtml(r.duration || 'Reel')}</span>
              </div>
              <span class="reel-play-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              </span>
              <div class="reel-bottom">
                <h3>${escapeHtml(r.title)}</h3>
                <p>
                  <span>${r.videoSrc || r.embedShortcode ? 'Watch Reel' : 'Preview & Shop Look'}</span>
                  <span aria-hidden="true">→</span>
                </p>
              </div>
            </div>
          </button>
        `
      )
      .join('');

    el.reelsDots.innerHTML = state.reels
      .map(
        (r, idx) =>
          `<button type="button" class="reel-dot${idx === 0 ? ' active' : ''}" data-reel-dot="${idx}" aria-label="Jump to ${escapeHtml(r.title)}"${idx === 0 ? ' aria-current="true"' : ''}></button>`
      )
      .join('');

    initReelSnapSync();
  }

  function initReelSnapSync() {
    const container = el.reelsTrack;
    const items = $$('.reel-card', container);
    const dots = $$('.reel-dot', el.reelsDots);
    if (!items.length || !dots.length) return;

    const setActiveDot = (index, pendingOnly = false) => {
      dots.forEach((d, i) => {
        if (pendingOnly) {
          d.classList.toggle('pending', i === index);
        } else {
          d.classList.remove('pending');
          d.classList.toggle('active', i === index);
          if (i === index) d.setAttribute('aria-current', 'true');
          else d.removeAttribute('aria-current');
        }
      });
    };

    const findClosestIndex = () => {
      let closest = 0;
      let min = Infinity;
      items.forEach((item, i) => {
        const dist = Math.abs(container.scrollLeft - item.offsetLeft);
        if (dist < min) {
          min = dist;
          closest = i;
        }
      });
      return closest;
    };

    if ('onscrollsnapchanging' in HTMLElement.prototype) {
      container.addEventListener('scrollsnapchanging', (e) => {
        const idx = items.indexOf(e.snapTargetInline);
        if (idx !== -1) setActiveDot(idx, true);
      });
      container.addEventListener('scrollsnapchange', (e) => {
        const idx = items.indexOf(e.snapTargetInline);
        if (idx !== -1) setActiveDot(idx, false);
      });
    } else {
      let raf = null;
      let timeout = null;
      container.addEventListener(
        'scroll',
        () => {
          if (!raf) {
            raf = requestAnimationFrame(() => {
              raf = null;
              setActiveDot(findClosestIndex(), true);
            });
          }
          clearTimeout(timeout);
          timeout = setTimeout(() => setActiveDot(findClosestIndex(), false), 110);
        },
        { passive: true }
      );
      container.addEventListener('scrollend', () => {
        clearTimeout(timeout);
        setActiveDot(findClosestIndex(), false);
      });
    }

    dots.forEach((dot) => {
      dot.addEventListener('click', () => {
        const idx = Number(dot.dataset.reelDot);
        if (items[idx]) {
          container.scrollTo({ left: items[idx].offsetLeft, behavior: 'smooth' });
        }
      });
    });
  }

  function openReelModal(reelId) {
    const reel = state.reels.find((r) => r.id === reelId);
    if (!reel) return;
    const product = reel.productId ? getProductById(reel.productId) : null;

    let stageMarkup = '';
    if (reel.videoSrc) {
      stageMarkup = `
        <video controls loading="lazy" playsinline preload="metadata" poster="${escapeHtml(reel.coverImage)}" width="440" height="640">
          <source src="${escapeHtml(reel.videoSrc)}" type="video/mp4">
          Your browser does not support video playback.
        </video>
      `;
    } else if (reel.embedShortcode) {
      const code = encodeURIComponent(reel.embedShortcode);
      stageMarkup = `
        <iframe
          src="https://www.instagram.com/reel/${code}/embed/"
          title="${escapeHtml(reel.title)}"
          allow="encrypted-media; fullscreen"
          allowfullscreen
          loading="lazy"
          scrolling="no"
        ></iframe>
      `;
    } else {
      stageMarkup = `
        <img class="ken-burns" src="${escapeHtml(reel.coverImage)}" alt="${escapeHtml(reel.title)}" width="640" height="900">
      `;
    }

    el.reelViewerContent.innerHTML = `
      <div class="reel-media-stage">${stageMarkup}</div>
      <div class="reel-viewer-info">
        <span style="font-size:0.7rem;letter-spacing:0.16em;text-transform:uppercase;color:var(--color-gold-light);">${escapeHtml(reel.tag)} · @orovella_</span>
        <h1 id="reel-modal-title">${escapeHtml(reel.title)}</h1>
        <p>${escapeHtml(reel.caption)}</p>
        <div class="reel-viewer-actions">
          ${product ? `<button type="button" class="btn btn-gold btn-sm" id="reel-shop-btn">Shop This Piece</button>` : ''}
          <a href="${escapeHtml(reel.instagramUrl || state.config.instagramUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-light btn-sm">Open on Instagram</a>
        </div>
        ${product ? `<button type="button" class="btn btn-whatsapp btn-sm" id="reel-wa-btn">Order on WhatsApp · ${formatINR(product.price)}</button>` : ''}
      </div>
    `;

    const shopBtn = $('#reel-shop-btn');
    if (shopBtn && product) {
      shopBtn.addEventListener('click', () => {
        el.reelModal.close();
        openProductModal(product.id);
      });
    }
    const waBtn = $('#reel-wa-btn');
    if (waBtn && product) {
      waBtn.addEventListener('click', () => orderSingleOnWhatsApp(product.id, 1));
    }

    el.reelModal.showModal();
  }

  // Product Quick-View Modal
  function openProductModal(productId) {
    const p = getProductById(productId);
    if (!p) return;
    state.currentQuickViewId = p.id;
    state.qvQty = 1;
    const saved = state.wishlist.includes(p.id);
    const status = getProductStatus(p);
    const isAvailable = status === 'in_stock';
    const siblings = state.products.filter((x) => x.collectionId === p.collectionId).slice(0, 8);
    const isRing = p.category === 'Rings';

    el.quickviewContent.innerHTML = `
      <div class="quickview-media">
        <div class="quickview-media-stage">
          <img src="${escapeHtml(p.imageLarge || p.image)}" alt="${escapeHtml(p.title)}" width="900" height="1200">
        </div>
        ${
          siblings.length > 1
            ? `
          <div class="quickview-related-dock">
            <span class="quickview-related-label">More from ${escapeHtml(p.collectionName)}</span>
            <div class="related-thumbs">
              ${siblings
                .map(
                  (sib) => `
                  <button type="button" class="related-thumb${sib.id === p.id ? ' is-current' : ''}" data-open-product="${escapeHtml(sib.id)}" aria-label="View ${escapeHtml(sib.title)}">
                    <img src="${escapeHtml(sib.image)}" alt="${escapeHtml(sib.title)}" loading="lazy">
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>
      <div class="quickview-details">
        <div class="product-meta">
          <span>${escapeHtml(p.collectionName)}</span>
          <span class="product-code">${escapeHtml(p.code)}</span>
        </div>
        <h1 id="qv-title">${escapeHtml(p.title)}</h1>
        ${
          status === 'out_of_stock'
            ? `<span class="qv-status-note is-out">Currently Out of Stock · Tap Notify Me on WhatsApp</span>`
            : status === 'coming_soon'
              ? `<span class="qv-status-note is-soon">Coming Soon · Early Pre-Booking Open on WhatsApp</span>`
              : ''
        }
        <div class="quickview-price">
          <strong>${formatINR(p.price)}</strong>
          ${p.priceRange && p.priceRange !== formatINR(p.price) ? `<span class="price-range">Collection range ${escapeHtml(p.priceRange)}</span>` : ''}
        </div>
        <p class="quickview-desc">${escapeHtml(p.description)}</p>
        <ul class="highlights-list">
          ${(p.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
        </ul>

        ${
          isAvailable
            ? `
        <div class="qv-controls-row">
          <div class="field">
            <label for="qv-variant">${isRing ? 'Size / Fit Note' : 'Packaging Note'}</label>
            <select id="qv-variant">
              ${
                isRing
                  ? `<option value="Adjustable / Free Size">Adjustable / Free Size</option>
                     <option value="Small (US 6–7)">Small (US 6–7)</option>
                     <option value="Medium (US 7.5–8.5)">Medium (US 7.5–8.5)</option>
                     <option value="Large (US 9+)">Large (US 9+)</option>`
                  : `<option value="Signature Orovella Box">Signature Orovella Box</option>
                     <option value="Include Gift Note">Include Gift Note</option>`
              }
            </select>
          </div>
          <div class="field">
            <label>Quantity</label>
            <div class="qty-stepper">
              <button type="button" id="qv-qty-dec" aria-label="Decrease quantity">−</button>
              <span id="qv-qty-val">1</span>
              <button type="button" id="qv-qty-inc" aria-label="Increase quantity">+</button>
            </div>
          </div>
        </div>`
            : ''
        }

        <div class="qv-actions-stack">
          ${
            isAvailable
              ? `<button type="button" class="btn ${isInBag(p.id) ? 'btn-in-cart' : 'btn-primary'}" id="qv-add-bag">${isInBag(p.id) ? '✓ View in Cart' : `Add to Cart — ${formatINR(p.price)}`}</button>`
              : `<button type="button" class="btn ${status === 'coming_soon' ? 'btn-prebook' : 'btn-notify'}" disabled aria-disabled="true">${status === 'coming_soon' ? 'Coming Soon — Not Yet in Cart' : 'Currently Out of Stock'}</button>`
          }
          <div style="display:grid;grid-template-columns:1fr auto;gap:0.55rem;">
            <button type="button" class="btn btn-whatsapp" id="qv-wa-btn">${status === 'out_of_stock' ? 'Notify Me on WhatsApp' : status === 'coming_soon' ? 'Pre-Book on WhatsApp' : 'Order Immediately on WhatsApp'}</button>
            <button
              type="button"
              class="btn btn-outline"
              style="padding-inline:0.9rem;"
              data-wishlist-id="${escapeHtml(p.id)}"
              aria-pressed="${saved}"
              aria-label="${saved ? 'Remove from wishlist' : 'Save to wishlist'}"
            >
              <svg viewBox="0 0 24 24" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                <path d="M12 20.5s-7-4.4-9.2-8.4C1 8.8 3.1 4.8 7 4.8c2.2 0 3.9 1.2 5 2.9 1.1-1.7 2.8-2.9 5-2.9 3.9 0 6 4 4.2 7.3C19 16.1 12 20.5 12 20.5z"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;

    const qtyVal = $('#qv-qty-val');
    const addBtn = $('#qv-add-bag');
    const variantSel = $('#qv-variant');
    if (isAvailable && qtyVal && addBtn && variantSel) {
      let qvDirty = false;
      const syncPrice = () => {
        qtyVal.textContent = String(state.qvQty);
        qvDirty = true;
        addBtn.classList.remove('btn-in-cart');
        addBtn.classList.add('btn-primary');
        addBtn.textContent = `Add to Cart — ${formatINR(p.price * state.qvQty)}`;
      };
      $('#qv-qty-dec').addEventListener('click', () => {
        if (state.qvQty > 1) {
          state.qvQty -= 1;
          syncPrice();
        }
      });
      $('#qv-qty-inc').addEventListener('click', () => {
        if (state.qvQty < 20) {
          state.qvQty += 1;
          syncPrice();
        }
      });
      addBtn.addEventListener('click', () => {
        if (isInBag(p.id) && !qvDirty) {
          el.productModal.close();
          state.bagStep = 'cart';
          renderBagDrawer();
          el.bagDrawer.showModal();
          return;
        }
        addToBag(p.id, state.qvQty, variantSel.value);
        qvDirty = false;
        addBtn.classList.remove('btn-primary');
        addBtn.classList.add('btn-in-cart');
        addBtn.textContent = '✓ View in Cart';
      });
    }
    $('#qv-wa-btn').addEventListener('click', () => {
      orderSingleOnWhatsApp(p.id, state.qvQty, variantSel ? variantSel.value : '');
    });

    const qvStage = $('.quickview-media-stage', el.quickviewContent);
    if (qvStage) {
      qvStage.addEventListener('dblclick', () => {
        if (!state.wishlist.includes(p.id)) toggleWishlist(p.id);
        const burst = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        burst.setAttribute('viewBox', '0 0 24 24');
        burst.setAttribute('fill', 'currentColor');
        burst.setAttribute('class', 'qv-heart-flash');
        burst.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M12 20.5s-7-4.4-9.2-8.4C1 8.8 3.1 4.8 7 4.8c2.2 0 3.9 1.2 5 2.9 1.1-1.7 2.8-2.9 5-2.9 3.9 0 6 4 4.2 7.3C19 16.1 12 20.5 12 20.5z');
        burst.appendChild(path);
        qvStage.appendChild(burst);
        setTimeout(() => burst.remove(), 750);
      });
    }

    if (!el.productModal.open) {
      el.productModal.showModal();
    }
  }

  // Shopping Bag & WhatsApp Checkout Drawer
  function renderBagDrawer() {
    const { enriched, subtotal, shipping, total, threshold } = getBagTotals();

    if (state.bagStep === 'confirmed' && state.lastOrder) {
      el.bagTitle.textContent = 'Order Ready';
      el.bagBody.innerHTML = `
        <div class="order-confirmation">
          <span style="font-size:0.72rem;letter-spacing:0.18em;text-transform:uppercase;color:var(--color-gold);font-weight:600;">Reference · ${escapeHtml(state.lastOrder.orderRef)}</span>
          <h3>Ready to Send on WhatsApp</h3>
          <p style="margin:0;font-size:0.86rem;color:var(--color-ink-soft);line-height:1.6;">
            Your itemized OROVELLA order has been prepared. If WhatsApp did not open automatically, tap the button below or copy the order summary to message us directly.
          </p>
          <div class="order-preview-box">${escapeHtml(state.lastOrder.message)}</div>
          <a href="${escapeHtml(state.lastOrder.waUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp">Open WhatsApp &amp; Send Order</a>
          <button type="button" class="btn btn-outline btn-sm" id="copy-order-msg-btn">Copy Order Summary</button>
          <button type="button" class="text-link-btn" id="start-new-order-btn" style="justify-self:center;margin-block-start:0.25rem;">Continue Shopping</button>
        </div>
      `;
      el.bagFoot.innerHTML = '';

      $('#copy-order-msg-btn').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(state.lastOrder.message);
          showToast('Order summary copied to clipboard');
        } catch {
          showToast('Select the summary text above to copy');
        }
      });
      $('#start-new-order-btn').addEventListener('click', () => {
        state.bagStep = 'cart';
        el.bagDrawer.close();
      });
      return;
    }

    if (enriched.length === 0) {
      el.bagTitle.textContent = 'Shopping Cart';
      el.bagBody.innerHTML = `
        <div style="text-align:center;padding:3rem 1rem;display:grid;gap:0.85rem;justify-items:center;">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="var(--color-gold)" stroke-width="1.3" aria-hidden="true">
            <path d="M6 8h12l1 12H5L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>
          </svg>
          <h3 style="margin:0;font-family:var(--font-serif);font-size:1.4rem;color:var(--color-emerald);">Your bag is empty</h3>
          <p style="margin:0;font-size:0.86rem;color:var(--color-muted);max-inline-size:28ch;">Explore our curated gifting sets, rings, hoops, and brooches to begin your WhatsApp order.</p>
          <button type="button" class="btn btn-primary btn-sm" id="bag-browse-btn">Browse Jewellery</button>
        </div>
      `;
      el.bagFoot.innerHTML = '';
      $('#bag-browse-btn').addEventListener('click', () => {
        el.bagDrawer.close();
        $('#shop').scrollIntoView({ behavior: 'smooth' });
      });
      return;
    }

    if (state.bagStep === 'checkout') {
      const savedCustomer = loadJson(STORAGE_KEYS.lastCustomer, {});
      el.bagTitle.textContent = 'WhatsApp Checkout';
      el.bagBody.innerHTML = `
        <button type="button" class="text-link-btn" id="back-to-bag-btn" style="justify-self:start;">← Back to bag (${enriched.length} ${enriched.length === 1 ? 'item' : 'items'})</button>
        <form class="checkout-form" id="wa-checkout-form" novalidate>
          <div class="field">
            <label for="cust-name">Full Name <span aria-hidden="true">*</span></label>
            <input type="text" id="cust-name" name="name" autocomplete="name" required value="${escapeHtml(savedCustomer.name || '')}">
          </div>
          <div class="field">
            <label for="cust-phone">Your WhatsApp Number <span aria-hidden="true">*</span></label>
            <input type="tel" id="cust-phone" name="phone" autocomplete="tel" inputmode="tel" required placeholder="+91 98765 43210" aria-describedby="phone-hint" value="${escapeHtml(savedCustomer.phone || '')}">
            <span class="field-hint" id="phone-hint">Used to confirm availability &amp; share dispatch updates.</span>
          </div>
          <div class="field">
            <label for="cust-address">Delivery Address <span aria-hidden="true">*</span></label>
            <textarea id="cust-address" name="address" autocomplete="street-address" required placeholder="Flat / House No., Building, Street, Landmark">${escapeHtml(savedCustomer.address || '')}</textarea>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="cust-city">City <span aria-hidden="true">*</span></label>
              <input type="text" id="cust-city" name="city" autocomplete="address-level2" required value="${escapeHtml(savedCustomer.city || '')}">
            </div>
            <div class="field">
              <label for="cust-pincode">PIN Code <span aria-hidden="true">*</span></label>
              <input type="text" id="cust-pincode" name="pincode" autocomplete="postal-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="411001" value="${escapeHtml(savedCustomer.pincode || '')}">
            </div>
          </div>
          <div class="field">
            <label for="cust-state">State</label>
            <input type="text" id="cust-state" name="state" autocomplete="address-level1" placeholder="Maharashtra" value="${escapeHtml(savedCustomer.state || '')}">
          </div>
          <fieldset class="radio-group">
            <legend>Preferred Payment Mode</legend>
            <label class="radio-option"><input type="radio" name="paymentMethod" value="UPI / GPay / PhonePe" checked> UPI / GPay / PhonePe</label>
            <label class="radio-option"><input type="radio" name="paymentMethod" value="Bank Transfer"> Direct Bank Transfer</label>
            <label class="radio-option"><input type="radio" name="paymentMethod" value="COD (Confirm on WhatsApp)"> Cash on Delivery (subject to PIN confirmation)</label>
          </fieldset>
          <label class="checkbox-option">
            <input type="checkbox" id="gift-wrap" name="giftWrap" checked>
            <span>Include complimentary ribboned gift box &amp; card</span>
          </label>
          <div class="field">
            <label for="gift-note">Gift Message / Order Note (Optional)</label>
            <textarea id="gift-note" name="giftNote" maxlength="260" placeholder="Write a personal note or ring size preference…"></textarea>
          </div>
          <p id="checkout-error" role="alert" style="margin:0;color:var(--color-error);font-size:0.82rem;font-weight:600;" hidden></p>
        </form>
      `;

      el.bagFoot.innerHTML = `
        <div class="summary-lines">
          <div class="summary-line"><span>Subtotal</span><span>${formatINR(subtotal)}</span></div>
          <div class="summary-line"><span>Shipping</span><span>${shipping === 0 ? 'Complimentary' : formatINR(shipping)}</span></div>
          <div class="summary-line total"><span>Estimated Total</span><span>${formatINR(total)}</span></div>
        </div>
        <button type="submit" form="wa-checkout-form" class="btn btn-whatsapp" id="submit-wa-order-btn">Send Order on WhatsApp</button>
      `;

      $('#back-to-bag-btn').addEventListener('click', () => {
        state.bagStep = 'cart';
        renderBagDrawer();
      });

      const form = $('#wa-checkout-form');
      const errBox = $('#checkout-error');

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;

        if (!form.checkValidity()) {
          const firstInvalid = form.querySelector(':invalid');
          errBox.textContent =
            firstInvalid && firstInvalid.id === 'cust-pincode'
              ? 'Please enter a valid 6-digit PIN code.'
              : 'Please complete all required delivery details to continue.';
          errBox.hidden = false;
          if (firstInvalid) firstInvalid.focus();
          return;
        }

        const fd = new FormData(form);
        const customer = {
          name: String(fd.get('name')).trim(),
          phone: String(fd.get('phone')).trim(),
          address: String(fd.get('address')).trim(),
          city: String(fd.get('city')).trim(),
          state: String(fd.get('state') || '').trim(),
          pincode: String(fd.get('pincode')).trim()
        };
        const paymentMethod = String(fd.get('paymentMethod') || 'UPI / GPay');
        const giftWrap = Boolean($('#gift-wrap').checked);
        const giftNote = String(fd.get('giftNote') || '').trim();

        saveJson(STORAGE_KEYS.lastCustomer, customer);

        const submitBtn = $('#submit-wa-order-btn');
        submitBtn.disabled = true;
        submitBtn.textContent = 'Preparing Order…';

        const now = new Date();
        const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
        let orderRef = `ORV-${ym}-${Math.floor(1000 + Math.random() * 9000)}`;
        let finalSubtotal = subtotal;
        let finalShipping = shipping;
        let finalTotal = total;

        if (!isStaticHosting()) {
          try {
            const resp = await fetch('./api/orders', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                customer,
                items: state.bag,
                paymentMethod,
                giftWrap,
                giftNote
              })
            });
            if (resp.ok) {
              const data = await resp.json();
              orderRef = data.orderRef;
              finalSubtotal = data.subtotal;
              finalShipping = data.shipping;
              finalTotal = data.total;
            } else if (resp.status === 400) {
              const errData = await resp.json().catch(() => ({}));
              errBox.textContent = errData.error || 'One or more pieces in your bag are no longer in stock.';
              errBox.hidden = false;
              submitBtn.disabled = false;
              submitBtn.textContent = 'Send Order on WhatsApp';
              return;
            }
          } catch {
            // Proceed seamlessly with client-side order reference if offline
          }
        }

        const itemLines = enriched.map(
          (row, idx) =>
            `${idx + 1}. *${row.product.title}* (${row.product.code})\n   Qty: ${row.qty} × ${formatINR(row.product.price)} = ${formatINR(row.lineTotal)}${row.variant ? `\n   Note: ${row.variant}` : ''}`
        );

        const message = [
          `*NEW ORDER — OROVELLA*`,
          `Order Ref: *${orderRef}*`,
          ``,
          `*Selected Pieces:*`,
          ...itemLines,
          ``,
          `Subtotal: ${formatINR(finalSubtotal)}`,
          `Shipping: ${finalShipping === 0 ? 'Complimentary' : formatINR(finalShipping)}`,
          `*Estimated Total: ${formatINR(finalTotal)}*`,
          ``,
          `*Delivery Details:*`,
          `Name: ${customer.name}`,
          `Phone: ${customer.phone}`,
          `Address: ${customer.address}`,
          `${customer.city}${customer.state ? `, ${customer.state}` : ''} – ${customer.pincode}`,
          ``,
          `Payment Preference: ${paymentMethod}`,
          `Gift Packaging: ${giftWrap ? 'Yes (Complimentary Box & Ribbon)' : 'Standard'}`,
          giftNote ? `Gift / Order Note: ${giftNote}` : null,
          ``,
          `Please confirm availability and share payment details. Thank you!`
        ]
          .filter((l) => l !== null)
          .join('\n');

        const waUrl = buildWhatsAppUrl(message);
        state.lastOrder = { orderRef, message, waUrl };
        state.bag = [];
        saveJson(STORAGE_KEYS.bag, state.bag);
        updateCounts();
        syncCartButtons();
        state.bagStep = 'confirmed';
        renderBagDrawer();
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      });

      return;
    }

    // Step 1: Bag Review
    el.bagTitle.textContent = `Shopping Cart (${enriched.reduce((s, r) => s + r.qty, 0)})`;
    const freeLeft = Math.max(0, threshold - subtotal);

    el.bagBody.innerHTML = `
      <div style="background:var(--color-gold-tint);border:1px solid var(--color-gold-soft);padding:0.65rem 0.85rem;font-size:0.78rem;color:var(--color-emerald);text-align:center;">
        ${freeLeft === 0 ? '✦ You unlocked <strong>complimentary pan-India shipping</strong>!' : `Add <strong>${formatINR(freeLeft)}</strong> more for complimentary shipping.`}
      </div>
      ${enriched
        .map(
          (row, idx) => `
          <div class="bag-item">
            <img src="${escapeHtml(row.product.image)}" alt="${escapeHtml(row.product.title)}" width="76" height="95">
            <div class="bag-item-info">
              <div class="bag-item-top">
                <div>
                  <span class="bag-item-code">${escapeHtml(row.product.code)}</span>
                  <h3 class="bag-item-title">${escapeHtml(row.product.title)}</h3>
                </div>
                <button type="button" data-bag-remove="${idx}" aria-label="Remove ${escapeHtml(row.product.title)}" style="color:var(--color-muted);padding:0.15rem;">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </div>
              ${row.variant ? `<span class="bag-item-variant">${escapeHtml(row.variant)}</span>` : ''}
              <div class="bag-item-bottom">
                <div class="qty-stepper">
                  <button type="button" data-bag-dec="${idx}" aria-label="Decrease quantity">−</button>
                  <span>${row.qty}</span>
                  <button type="button" data-bag-inc="${idx}" aria-label="Increase quantity">+</button>
                </div>
                <strong style="color:var(--color-emerald);font-variant-numeric:tabular-nums;">${formatINR(row.lineTotal)}</strong>
              </div>
            </div>
          </div>
        `
        )
        .join('')}
    `;

    el.bagFoot.innerHTML = `
      <div class="summary-lines">
        <div class="summary-line"><span>Subtotal</span><span>${formatINR(subtotal)}</span></div>
        <div class="summary-line"><span>Estimated Shipping</span><span>${shipping === 0 ? 'Complimentary' : formatINR(shipping)}</span></div>
        <div class="summary-line total"><span>Total</span><span>${formatINR(total)}</span></div>
      </div>
      <button type="button" class="btn btn-whatsapp" id="proceed-checkout-btn">Proceed to WhatsApp Order</button>
      <span style="font-size:0.72rem;color:var(--color-muted);text-align:center;">Final total &amp; dispatch confirmed personally on WhatsApp.</span>
    `;

    $('#proceed-checkout-btn').addEventListener('click', () => {
      state.bagStep = 'checkout';
      renderBagDrawer();
    });
  }

  // Wishlist Drawer
  function renderWishlistDrawer() {
    const items = state.wishlist.map(getProductById).filter(Boolean);
    if (!items.length) {
      el.wishlistBody.innerHTML = `
        <div style="text-align:center;padding:3rem 1rem;display:grid;gap:0.75rem;justify-items:center;">
          <h3 style="margin:0;font-family:var(--font-serif);font-size:1.4rem;color:var(--color-emerald);">No saved pieces yet</h3>
          <p style="margin:0;font-size:0.86rem;color:var(--color-muted);">Tap the heart on any jewellery piece to save it here for later.</p>
        </div>
      `;
      return;
    }

    el.wishlistBody.innerHTML = items
      .map((p) => {
        const wStatus = getProductStatus(p);
        const wBtn =
          wStatus === 'out_of_stock'
            ? `<button type="button" class="btn btn-notify btn-sm" style="flex:1;" data-wa-product="${escapeHtml(p.id)}">Out of Stock · Notify Me</button>`
            : wStatus === 'coming_soon'
              ? `<button type="button" class="btn btn-prebook btn-sm" style="flex:1;" data-wa-product="${escapeHtml(p.id)}">Coming Soon · Pre-Book</button>`
              : `<button type="button" class="btn btn-primary btn-sm" style="flex:1;" data-move-to-bag="${escapeHtml(p.id)}">Add to Bag</button>`;
        return `
        <div class="bag-item">
          <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.title)}" width="76" height="95">
          <div class="bag-item-info">
            <div class="bag-item-top">
              <div>
                <span class="bag-item-code">${escapeHtml(p.code)}</span>
                <h3 class="bag-item-title">${escapeHtml(p.title)}</h3>
              </div>
              <button type="button" data-wishlist-id="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.title)} from wishlist" style="color:var(--color-muted);padding:0.15rem;">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
              </button>
            </div>
            <strong style="color:var(--color-emerald);font-size:0.9rem;">${formatINR(p.price)}</strong>
            <div style="display:flex;gap:0.45rem;margin-block-start:auto;padding-block-start:0.4rem;">
              ${wBtn}
              <button type="button" class="product-wa-btn" data-wa-product="${escapeHtml(p.id)}" aria-label="Order on WhatsApp">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.5 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .1-1.6-.1a14 14 0 0 1-1.5-.5c-2.6-1.1-4.3-3.7-4.4-3.9-.1-.2-1-1.4-1-2.6s.6-1.9.9-2.1c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.3.4-.3.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.8-1c.2-.2.4-.2.7-.1l1.8.9c.3.1.5.2.5.3 0 .2 0 .7-.2 1.3z"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;
      })
      .join('');
  }

  // Event Wiring
  function bindEvents() {
    // Scroll shadow
    const progressBar = $('#scroll-progress-bar');
    const backToTop = $('#back-to-top-btn');
    let scrollRaf = null;
    window.addEventListener(
      'scroll',
      () => {
        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = null;
          const y = window.scrollY;
          el.header.classList.toggle('is-scrolled', y > 12);
          if (progressBar) {
            const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
            progressBar.style.setProperty('--scroll-progress', String(Math.min(1, y / max)));
          }
          if (backToTop) backToTop.classList.toggle('is-visible', y > 520);
        });
      },
      { passive: true }
    );
    if (backToTop) {
      backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    // Header search toggle
    el.searchToggle.addEventListener('click', () => {
      const opening = el.searchPanel.hidden;
      el.searchPanel.hidden = !opening;
      el.searchToggle.setAttribute('aria-expanded', String(opening));
      if (opening) el.searchInputHeader.focus();
    });
    el.searchClose.addEventListener('click', () => {
      el.searchPanel.hidden = true;
      el.searchToggle.setAttribute('aria-expanded', 'false');
    });
    el.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      state.searchQuery = el.searchInputHeader.value;
      el.catalogSearch.value = state.searchQuery;
      state.activeCategory = 'all';
      state.activeCollection = 'all';
      state.visibleLimit = 40;
      $$('.filter-tab', el.categoryTabs).forEach((b) =>
        b.setAttribute('aria-pressed', String(b.dataset.category === 'all'))
      );
      renderCollectionChips();
      applyFilters();
      el.searchPanel.hidden = true;
      el.searchToggle.setAttribute('aria-expanded', 'false');
      $('#shop').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Mobile drawer
    el.mobileOpen.addEventListener('click', () => {
      el.mobileDrawer.showModal();
      el.mobileOpen.setAttribute('aria-expanded', 'true');
    });
    el.mobileClose.addEventListener('click', () => closeTopLayer(el.mobileDrawer));
    el.mobileDrawer.addEventListener('close', () => {
      el.mobileOpen.setAttribute('aria-expanded', 'false');
    });

    // Bag & Wishlist drawers
    el.bagOpenBtn.addEventListener('click', () => {
      state.bagStep = state.bagStep === 'confirmed' && state.bag.length > 0 ? 'cart' : state.bagStep;
      renderBagDrawer();
      el.bagDrawer.showModal();
    });
    el.bagCloseBtn.addEventListener('click', () => closeTopLayer(el.bagDrawer));

    el.wishlistOpenBtn.addEventListener('click', () => {
      renderWishlistDrawer();
      el.wishlistDrawer.showModal();
    });
    el.wishlistCloseBtn.addEventListener('click', () => closeTopLayer(el.wishlistDrawer));

    el.productModalClose.addEventListener('click', () => closeTopLayer(el.productModal));
    if (el.reelModalClose && el.reelModal) el.reelModalClose.addEventListener('click', () => closeTopLayer(el.reelModal));
    if (el.reelModal) el.reelModal.addEventListener('close', () => { if (el.reelViewerContent) el.reelViewerContent.innerHTML = ''; });

    // Category tabs
    el.categoryTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-category]');
      if (btn) setCategory(btn.dataset.category, false);
    });

    // Sub-collection chips
    el.collectionChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-collection]');
      if (!btn) return;
      state.activeCollection = btn.dataset.collection;
      state.visibleLimit = 40;
      $$('.collection-chip', el.collectionChips).forEach((c) =>
        c.setAttribute('aria-pressed', String(c.dataset.collection === state.activeCollection))
      );
      applyFilters();
    });

    // Inline catalog search & sort
    let searchDebounce = null;
    el.catalogSearch.addEventListener('input', () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        state.searchQuery = el.catalogSearch.value;
        state.visibleLimit = 40;
        applyFilters();
      }, 140);
    });
    el.catalogSort.addEventListener('change', () => {
      state.sortBy = el.catalogSort.value;
      applyFilters();
    });
    el.clearFilters.addEventListener('click', resetFilters);

    // Load more
    el.loadMoreBtn.addEventListener('click', () => {
      state.visibleLimit += 24;
      renderCatalog();
    });

    // Reels carousel arrow scroll
    if (el.reelsPrev && el.reelsTrack) el.reelsPrev.addEventListener('click', () => el.reelsTrack.scrollBy({ left: -310, behavior: 'smooth' }));
    if (el.reelsNext && el.reelsTrack) el.reelsNext.addEventListener('click', () => el.reelsTrack.scrollBy({ left: 310, behavior: 'smooth' }));

    // WhatsApp concierge triggers
    const openConcierge = (msg) => {
      window.open(buildWhatsAppUrl(msg), '_blank', 'noopener,noreferrer');
    };
    const defaultWaMsg = 'Hello *OROVELLA*! I would love to browse your collection and place an order on WhatsApp.';
    $('#hero-wa-btn').addEventListener('click', () => openConcierge(defaultWaMsg));
    $('#wa-float-btn').addEventListener('click', () => openConcierge(defaultWaMsg));
    $('#mobile-wa-btn').addEventListener('click', () => {
      el.mobileDrawer.close();
      openConcierge(defaultWaMsg);
    });
    $('#footer-wa-btn').addEventListener('click', () => openConcierge(defaultWaMsg));
    $('#custom-gift-wa-btn').addEventListener('click', () =>
      openConcierge('Hello *OROVELLA*! I would like to customize a ribboned Gifting Set with a personal note.')
    );
    $('#footer-bag-btn').addEventListener('click', () => {
      state.bagStep = 'cart';
      renderBagDrawer();
      el.bagDrawer.showModal();
    });

    // Delegated document click handlers
    document.addEventListener('click', (e) => {
      const navCat = e.target.closest('[data-nav-category]');
      if (navCat) {
        e.preventDefault();
        if (el.mobileDrawer.open) el.mobileDrawer.close();
        setCategory(navCat.dataset.navCategory, true);
        return;
      }

      const selCat = e.target.closest('[data-select-category]');
      if (selCat) {
        setCategory(selCat.dataset.selectCategory, true);
        return;
      }

      const openProd = e.target.closest('[data-open-product]');
      if (openProd) {
        openProductModal(openProd.dataset.openProduct);
        return;
      }

      const cartBtn = e.target.closest('[data-cart-btn]');
      if (cartBtn) {
        if (cartBtn.dataset.action === 'view-cart') {
          state.bagStep = 'cart';
          renderBagDrawer();
          el.bagDrawer.showModal();
        } else {
          addToBag(cartBtn.dataset.cartBtn, 1);
        }
        return;
      }

      const addBtn = e.target.closest('[data-add-bag]');
      if (addBtn) {
        addToBag(addBtn.dataset.addBag, 1);
        return;
      }

      const moveBag = e.target.closest('[data-move-to-bag]');
      if (moveBag) {
        addToBag(moveBag.dataset.moveToBag, 1);
        el.wishlistDrawer.close();
        state.bagStep = 'cart';
        renderBagDrawer();
        el.bagDrawer.showModal();
        return;
      }

      const waBtn = e.target.closest('[data-wa-product]');
      if (waBtn) {
        orderSingleOnWhatsApp(waBtn.dataset.waProduct, 1);
        return;
      }

      const wishBtn = e.target.closest('[data-wishlist-id]');
      if (wishBtn) {
        toggleWishlist(wishBtn.dataset.wishlistId);
        return;
      }

      const loadEmbedBtn = e.target.closest('[data-load-reel-embed]');
      if (loadEmbedBtn) {
        const code = encodeURIComponent(loadEmbedBtn.dataset.loadReelEmbed);
        const title = loadEmbedBtn.dataset.reelTitle || 'OROVELLA Instagram Reel';
        const frame = loadEmbedBtn.closest('.reel-embed-frame');
        if (frame) {
          const iframe = document.createElement('iframe');
          iframe.src = `https://www.instagram.com/reel/${code}/embed/`;
          iframe.title = title;
          iframe.setAttribute('allow', 'encrypted-media; fullscreen');
          iframe.setAttribute('allowfullscreen', '');
          iframe.setAttribute('scrolling', 'no');
          frame.replaceChildren(iframe);
        }
        return;
      }

      const reelBtn = e.target.closest('[data-open-reel]');
      if (reelBtn) {
        openReelModal(reelBtn.dataset.openReel);
        return;
      }

      const bagDec = e.target.closest('[data-bag-dec]');
      if (bagDec) {
        updateBagQty(Number(bagDec.dataset.bagDec), -1);
        return;
      }
      const bagInc = e.target.closest('[data-bag-inc]');
      if (bagInc) {
        updateBagQty(Number(bagInc.dataset.bagInc), 1);
        return;
      }
      const vidToggle = e.target.closest('[data-toggle-video]');
      if (vidToggle) {
        const card = vidToggle.closest('.video-look-card');
        const vid = card && card.querySelector('video');
        if (vid) {
          if (vid.paused) {
            vid.play().catch(() => {});
            vidToggle.textContent = '❚❚';
            vidToggle.setAttribute('aria-label', 'Pause video');
          } else {
            vid.pause();
            vidToggle.textContent = '▶';
            vidToggle.setAttribute('aria-label', 'Play video');
          }
        }
        return;
      }

      const bagRem = e.target.closest('[data-bag-remove]');
      if (bagRem) {
        removeBagItem(Number(bagRem.dataset.bagRemove));
        return;
      }
    });
  }

  // Customer Reviews Carousel & Share-a-Note Modal
  function renderReviews() {
    const track = $('#reviews-track');
    const dotsWrap = $('#reviews-dots');
    const pill = $('.reviews-rating-pill');
    if (!track || !state.reviews.length) return;

    const avg = (state.reviews.reduce((s, r) => s + (Number(r.rating) || 5), 0) / state.reviews.length).toFixed(1);
    if (pill) {
      pill.innerHTML = `<span class="reviews-stars" aria-hidden="true">★★★★★</span><strong>${escapeHtml(avg)}</strong><span>· ${state.reviews.length} Client ${state.reviews.length === 1 ? 'Note' : 'Notes'}</span>`;
    }

    track.innerHTML = state.reviews
      .map((r) => {
        const stars = '★'.repeat(Math.max(1, Math.min(5, Number(r.rating) || 5)));
        const emptyStars = '☆'.repeat(5 - Math.max(1, Math.min(5, Number(r.rating) || 5)));
        const initial = String(r.name || 'O').trim().charAt(0).toUpperCase();
        const productBtn = r.productId && getProductById(r.productId)
          ? `<button type="button" class="review-product-link" data-open-product="${escapeHtml(r.productId)}">View ${escapeHtml(r.productLabel || 'Piece')} →</button>`
          : `<span class="review-product-link">${escapeHtml(r.productLabel || 'OROVELLA Piece')}</span>`;
        return `
          <article class="review-card">
            <div class="reviews-stars" aria-label="${Number(r.rating) || 5} out of 5 stars">${stars}${emptyStars}</div>
            <p class="review-text">“${escapeHtml(r.text)}”</p>
            ${productBtn}
            <div class="review-author">
              <span class="review-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
              <div>
                <strong>${escapeHtml(r.name)}</strong>
                <span>${escapeHtml([r.city, r.date].filter(Boolean).join(' · '))}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    if (dotsWrap) {
      dotsWrap.innerHTML = state.reviews
        .map(
          (r, i) =>
            `<button type="button" class="review-dot${i === 0 ? ' active' : ''}" data-review-dot="${i}" aria-label="Show review from ${escapeHtml(r.name)}"></button>`
        )
        .join('');
      const cards = $$('.review-card', track);
      const dots = $$('.review-dot', dotsWrap);
      const syncDots = () => {
        let best = 0;
        let minD = Infinity;
        cards.forEach((c, i) => {
          const d = Math.abs(track.scrollLeft - c.offsetLeft);
          if (d < minD) { minD = d; best = i; }
        });
        dots.forEach((dot, i) => dot.classList.toggle('active', i === best));
      };
      track.addEventListener('scroll', syncDots, { passive: true });
      dots.forEach((dot) => {
        dot.addEventListener('click', () => {
          const card = cards[Number(dot.dataset.reviewDot)];
          if (card) track.scrollTo({ left: card.offsetLeft, behavior: 'smooth' });
        });
      });
    }
  }

  function initReviewControls() {
    const track = $('#reviews-track');
    const prev = $('#reviews-prev');
    const next = $('#reviews-next');
    const openBtn = $('#open-review-modal-btn');
    const modal = $('#review-modal');
    const closeBtn = $('#review-modal-close');
    const form = $('#review-form');
    const errBox = $('#review-error');

    if (prev && track) prev.addEventListener('click', () => track.scrollBy({ left: -360, behavior: 'smooth' }));
    if (next && track) next.addEventListener('click', () => track.scrollBy({ left: 360, behavior: 'smooth' }));
    if (openBtn && modal) openBtn.addEventListener('click', () => modal.showModal());
    if (closeBtn && modal) closeBtn.addEventListener('click', () => closeTopLayer(modal));

    if (form && modal) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (errBox) errBox.hidden = true;
        if (!form.checkValidity()) {
          if (errBox) {
            errBox.textContent = 'Please add your name and a short review before submitting.';
            errBox.hidden = false;
          }
          const first = form.querySelector(':invalid');
          if (first) first.focus();
          return;
        }
        const fd = new FormData(form);
        const now = new Date();
        const month = now.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
        const newRev = {
          id: `rev-user-${Date.now()}`,
          name: String(fd.get('name')).trim(),
          city: String(fd.get('city') || 'India').trim(),
          rating: Number(fd.get('rating')) || 5,
          productId: '',
          productLabel: String(fd.get('productLabel') || 'OROVELLA Piece'),
          date: month,
          text: String(fd.get('text')).trim()
        };
        const savedList = loadJson(STORAGE_KEYS.customReviews, []);
        savedList.unshift(newRev);
        saveJson(STORAGE_KEYS.customReviews, savedList);
        state.reviews.unshift(newRev);
        renderReviews();
        form.reset();
        closeTopLayer(modal);
        showToast('Thank you for your lovely review!');
        const msg = [
          `*NEW CUSTOMER REVIEW — OROVELLA*`,
          `Rating: ${'★'.repeat(newRev.rating)} (${newRev.rating}/5)`,
          `Name: ${newRev.name}${newRev.city ? ` (${newRev.city})` : ''}`,
          `Piece: ${newRev.productLabel}`,
          ``,
          `"${newRev.text}"`
        ].join('\n');
        window.open(buildWhatsAppUrl(msg), '_blank', 'noopener,noreferrer');
      });
    }
  }

  // Bootstrap
  async function init() {
    installDialogLightDismissFallback();
    initScrollReveals();
    const rmq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncVideoMotion = (reduce) => {
      $$('.video-look-card video').forEach((v) => {
        if (reduce) { v.removeAttribute('autoplay'); v.pause(); }
        else { v.play().catch(() => {}); }
      });
    };
    syncVideoMotion(rmq.matches);
    rmq.addEventListener('change', (ev) => syncVideoMotion(ev.matches));
    bindEvents();
    initReviewControls();
    updateCounts();
    const marqueeBar = $('#marquee-bar');
    const marqueeBtn = $('#marquee-pause-btn');
    if (marqueeBar && marqueeBtn) {
      marqueeBtn.addEventListener('click', () => {
        const paused = marqueeBar.classList.toggle('is-paused');
        marqueeBtn.textContent = paused ? '▶' : '❚❚';
        marqueeBtn.setAttribute('aria-label', paused ? 'Play marquee' : 'Pause marquee');
      });
    }

    try {
      const fetchWithFallback = async (apiUrl, staticUrl) => {
        if (!isStaticHosting()) {
          try {
            const apiRes = await fetch(apiUrl, { cache: 'no-store' });
            if (apiRes.ok) return apiRes;
          } catch {
            // Fall back to static JSON below
          }
        }
        return fetch(staticUrl);
      };

      const [cfgRes, colsRes, prodsRes, reelsRes, revRes] = await Promise.all([
        fetchWithFallback('./api/config', './data/config.json'),
        fetchWithFallback('./api/collections', './data/collections.json'),
        fetchWithFallback('./api/products', './data/products.json'),
        fetch('./data/reels.json'),
        fetch('./data/reviews.json')
      ]);

      if (cfgRes.ok) state.config = await cfgRes.json();
      if (colsRes.ok) state.collections = await colsRes.json();
      if (prodsRes.ok) state.products = await prodsRes.json();
      if (reelsRes.ok) state.reels = await reelsRes.json();
      const baseReviews = revRes.ok ? await revRes.json() : [];
      const customReviews = loadJson(STORAGE_KEYS.customReviews, []);
      state.reviews = [...customReviews, ...baseReviews];

      // Prune bag items that were deleted or marked unavailable by admin
      const validBag = state.bag.filter((item) => {
        const prod = getProductById(item.id);
        return prod && getProductStatus(prod) === 'in_stock';
      });
      if (validBag.length !== state.bag.length) {
        state.bag = validBag;
        saveJson(STORAGE_KEYS.bag, state.bag);
        updateCounts();
      }

      // Update dynamic Instagram links from config
      const followLink = $('#instagram-follow-link');
      if (followLink && state.config.instagramUrl) followLink.href = state.config.instagramUrl;

      renderCollectionChips();
      applyFilters();
      renderReels();
      renderReviews();
    } catch (err) {
      el.resultsCount.textContent = 'Unable to load catalog right now.';
      console.error('Failed to initialize OROVELLA storefront:', err);
    }
  }

  init();
})();
