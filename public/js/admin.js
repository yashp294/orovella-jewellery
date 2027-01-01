/* ==========================================================================
   OROVELLA Admin Studio Client
   Product CRUD, instant In Stock / Out of Stock / Coming Soon toggles,
   image upload compression, WhatsApp orders, and GitHub Pages export.
   ========================================================================== */

(() => {
  'use strict';

  const state = {
    username: null,
    docsSyncEnabled: false,
    products: [],
    collections: [],
    orders: [],
    search: '',
    category: 'all',
    statusFilter: 'all',
    uploadedImageData: '',
    pendingDeleteId: null
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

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

  let toastTimer;
  function showToast(msg) {
    const t = $('#admin-toast');
    t.textContent = msg;
    t.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-visible'), 2800);
  }

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = !msg;
  }

  // Client-side resize to keep uploaded product photos lightweight (WebP/JPEG max 820px)
  async function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read selected file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image file.'));
        img.onload = () => {
          const maxW = 820;
          let w = img.width;
          let h = img.height;
          if (w > maxW) {
            h = Math.round(h * (maxW / w));
            w = maxW;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const webp = canvas.toDataURL('image/webp', 0.78);
          resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.8));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // -------------------------------------------------------------------------
  // Auth Bootstrap
  // -------------------------------------------------------------------------
  async function checkStatus() {
    $('#auth-loading').hidden = false;
    $('#static-notice').hidden = true;
    $('#setup-form').hidden = true;
    $('#login-form').hidden = true;

    try {
      const resp = await fetch('/api/admin/status', { credentials: 'same-origin' });
      if (!resp.ok) throw new Error('No backend');
      const data = await resp.json();
      $('#auth-loading').hidden = true;
      state.docsSyncEnabled = Boolean(data.docsSyncEnabled);

      if (data.authenticated) {
        state.username = data.username;
        enterDashboard();
      } else if (data.setupRequired) {
        $('#setup-form').hidden = false;
        $('#setup-user').focus();
      } else {
        $('#login-form').hidden = false;
        $('#login-user').focus();
      }
    } catch {
      $('#auth-loading').hidden = true;
      $('#static-notice').hidden = false;
    }
  }

  async function enterDashboard() {
    $('#auth-screen').hidden = true;
    $('#admin-shell').hidden = false;
    $('#current-admin-user').textContent = state.username || 'admin';
    $('#sync-status-line').textContent = state.docsSyncEnabled
      ? '✓ Auto-sync active: changes automatically update data/ and docs/data/.'
      : 'Standalone server mode: download products.json to update GitHub Pages.';
    await loadCatalog();
    await loadOrders();
  }

  function returnToLogin() {
    $('#admin-shell').hidden = true;
    $('#auth-screen').hidden = false;
    checkStatus();
  }

  // -------------------------------------------------------------------------
  // Data Loading & Rendering
  // -------------------------------------------------------------------------
  async function loadCatalog() {
    const resp = await fetch('/api/admin/products', { credentials: 'same-origin' });
    if (resp.status === 401) return returnToLogin();
    const data = await resp.json();
    state.products = data.products || [];
    state.collections = data.collections || [];
    updateKpis(data.stats);
    populateCollectionSelect();
    renderProducts();
  }

  function updateKpis(stats) {
    const s = stats || {
      total: state.products.length,
      inStock: state.products.filter((p) => p.status === 'in_stock').length,
      outOfStock: state.products.filter((p) => p.status === 'out_of_stock').length,
      comingSoon: state.products.filter((p) => p.status === 'coming_soon').length,
      orders: state.orders.length
    };
    $('#kpi-total').textContent = s.total;
    $('#kpi-in-stock').textContent = s.inStock;
    $('#kpi-out').textContent = s.outOfStock;
    $('#kpi-soon').textContent = s.comingSoon;
    $('#kpi-orders').textContent = s.orders;
  }

  function populateCollectionSelect() {
    const sel = $('#pf-collection');
    sel.innerHTML = state.collections
      .map((c) => `<option value="${escapeHtml(c.id)}" data-cat="${escapeHtml(c.category)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  function getFilteredProducts() {
    return state.products.filter((p) => {
      if (state.category !== 'all' && p.category !== state.category) return false;
      if (state.statusFilter !== 'all' && p.status !== state.statusFilter) return false;
      if (state.search.trim()) {
        const q = state.search.trim().toLowerCase();
        const hay = `${p.title} ${p.code} ${p.category} ${p.collectionName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderProducts() {
    const list = getFilteredProducts();
    const tbody = $('#products-tbody');
    const empty = $('#products-empty');

    if (!list.length) {
      tbody.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = list
      .map((p) => {
        const status = p.status || 'in_stock';
        const imgSrc = p.image || './images/products/full-set-red-gold-01.webp';
        return `
          <tr data-id="${escapeHtml(p.id)}">
            <td>
              <div class="prod-cell">
                <img class="prod-thumb" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(p.title)}" loading="lazy">
                <div>
                  <div class="prod-title">${escapeHtml(p.title)}</div>
                  <div class="prod-code">${escapeHtml(p.code)}</div>
                </div>
              </div>
            </td>
            <td>
              <div>${escapeHtml(p.category)}</div>
              <span class="prod-range">${escapeHtml(p.collectionName)}</span>
            </td>
            <td class="prod-price">
              ${formatINR(p.price)}
              ${p.priceRange && p.priceRange !== formatINR(p.price) ? `<span class="prod-range">${escapeHtml(p.priceRange)}</span>` : ''}
            </td>
            <td>
              <div class="status-seg" role="group" aria-label="Status for ${escapeHtml(p.title)}">
                <button type="button" class="status-opt${status === 'in_stock' ? ' is-selected' : ''}" data-set-status="in_stock" data-pid="${escapeHtml(p.id)}">In Stock</button>
                <button type="button" class="status-opt${status === 'out_of_stock' ? ' is-selected' : ''}" data-set-status="out_of_stock" data-pid="${escapeHtml(p.id)}">Out of Stock</button>
                <button type="button" class="status-opt${status === 'coming_soon' ? ' is-selected' : ''}" data-set-status="coming_soon" data-pid="${escapeHtml(p.id)}">Coming Soon</button>
              </div>
            </td>
            <td style="text-align:right;">
              <div class="row-actions">
                <button type="button" class="action-btn" data-edit-pid="${escapeHtml(p.id)}">Edit</button>
                <button type="button" class="action-btn is-danger" data-del-pid="${escapeHtml(p.id)}">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  async function loadOrders() {
    const resp = await fetch('/api/admin/orders', { credentials: 'same-origin' });
    if (resp.status === 401) return returnToLogin();
    state.orders = await resp.json();
    updateKpis();
    renderOrders();
  }

  function renderOrders() {
    const wrap = $('#orders-list');
    const empty = $('#orders-empty');
    if (!state.orders.length) {
      wrap.innerHTML = '';
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    wrap.innerHTML = state.orders
      .map((o) => {
        const cleanPhone = String(o.customer?.phone || '').replace(/\D/g, '');
        const waPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
        const waText = encodeURIComponent(`Hello ${o.customer?.name || ''}, regarding your OROVELLA order *${o.orderRef}* (${formatINR(o.total)}).`);
        const dt = o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
        return `
          <article class="order-card">
            <div class="order-head">
              <span class="order-ref">${escapeHtml(o.orderRef)}</span>
              <span class="order-date">${escapeHtml(dt)}</span>
            </div>
            <div style="font-size:0.84rem;">
              <strong>${escapeHtml(o.customer?.name)}</strong> · ${escapeHtml(o.customer?.phone)}<br>
              <span style="color:var(--color-muted);">${escapeHtml(o.customer?.address)}, ${escapeHtml(o.customer?.city)} ${escapeHtml(o.customer?.pincode)}</span>
            </div>
            <ul class="order-items">
              ${(o.items || []).map((it) => `<li>${it.qty}× <strong>${escapeHtml(it.title)}</strong> (${escapeHtml(it.code)}) — ${formatINR(it.lineTotal)}</li>`).join('')}
            </ul>
            <div class="order-foot">
              <strong style="color:var(--color-emerald);">${formatINR(o.total)}</strong>
              <select class="sort-select" data-order-status="${escapeHtml(o.orderRef)}" style="min-block-size:34px;border-radius:999px;padding:0.25rem 0.7rem;border:1px solid var(--color-rose-border);font-size:0.74rem;">
                ${['whatsapp_initiated', 'confirmed', 'shipped', 'delivered', 'cancelled']
                  .map((st) => `<option value="${st}"${o.status === st ? ' selected' : ''}>${st.replace('_', ' ')}</option>`)
                  .join('')}
              </select>
              ${waPhone ? `<a href="https://wa.me/${waPhone}?text=${waText}" target="_blank" rel="noopener" class="action-btn">WhatsApp ↗</a>` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  }

  // -------------------------------------------------------------------------
  // Product Form Modal
  // -------------------------------------------------------------------------
  function openProductForm(product = null) {
    const form = $('#product-form');
    form.reset();
    state.uploadedImageData = '';
    showError($('#pf-error'), '');
    $('#pf-preview-box').hidden = true;

    if (product) {
      $('#pform-title').textContent = 'Edit Product';
      $('#pform-submit').textContent = 'Save Changes';
      $('#pf-id').value = product.id;
      $('#pf-title').value = product.title || '';
      $('#pf-code').value = product.code || '';
      $('#pf-category').value = product.category || 'Rings';
      $('#pf-collection').value = product.collectionId || '';
      $('#pf-status').value = product.status || 'in_stock';
      $('#pf-price').value = product.price || '';
      $('#pf-mrp').value = product.mrp || '';
      $('#pf-badge').value = product.badge || '';
      $('#pf-description').value = product.description || '';
      $('#pf-highlights').value = (product.highlights || []).join('\n');
      $('#pf-image-url').value = product.image || '';
      $('#pf-featured').checked = Boolean(product.featured);
      if (product.image) {
        $('#pf-preview-img').src = product.image;
        $('#pf-preview-box').hidden = false;
      }
    } else {
      $('#pform-title').textContent = 'Add New Product';
      $('#pform-submit').textContent = 'Add Product';
      $('#pf-id').value = '';
      $('#pf-status').value = 'in_stock';
    }
    $('#product-form-dialog').showModal();
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------
  function bindEvents() {
    // Password visibility toggle
    $$('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.togglePw);
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        btn.textContent = show ? 'Hide' : 'Show';
      });
    });

    // Setup form
    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#setup-error');
      showError(err, '');
      const username = $('#setup-user').value.trim();
      const password = $('#setup-pass').value;
      const confirm = $('#setup-pass-confirm').value;
      if (password !== confirm) return showError(err, 'Passwords do not match.');
      try {
        const resp = await fetch('/api/admin/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ username, password })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) return showError(err, data.error || `Setup failed (HTTP ${resp.status}).`);
        state.username = data.username;
        enterDashboard();
        showToast('Admin account created! Welcome to OROVELLA Studio.');
      } catch {
        showError(err, 'Could not reach the backend server. Confirm `python3 app.py` is running.');
      }
    });

    // Login form
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#login-error');
      showError(err, '');
      try {
        const resp = await fetch('/api/admin/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            username: $('#login-user').value.trim(),
            password: $('#login-pass').value
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) return showError(err, data.error || `Sign-in failed (HTTP ${resp.status}).`);
        state.username = data.username;
        $('#login-pass').value = '';
        enterDashboard();
        showToast(`Signed in as ${data.username}`);
      } catch {
        showError(err, 'Could not reach the backend server. Confirm `python3 app.py` is running.');
      }
    });

    // Logout
    $('#logout-btn').addEventListener('click', async () => {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
      state.username = null;
      returnToLogin();
    });

    // Tabs
    $$('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        $$('.admin-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
        ['products', 'orders', 'sync'].forEach((name) => {
          $(`#tab-${name}`).hidden = tab.dataset.tab !== name;
        });
        if (tab.dataset.tab === 'orders') loadOrders();
      });
    });

    // Filters
    $('#admin-search').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderProducts();
    });
    $('#admin-cat-filter').addEventListener('change', (e) => {
      state.category = e.target.value;
      renderProducts();
    });
    $$('[data-status-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.statusFilter = btn.dataset.statusFilter;
        $$('[data-status-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderProducts();
      });
    });

    // Add / Edit product modal
    $('#add-product-btn').addEventListener('click', () => openProductForm(null));
    $('#pform-close').addEventListener('click', () => $('#product-form-dialog').close());
    $('#pform-cancel').addEventListener('click', () => $('#product-form-dialog').close());

    $('#pf-image-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressImageFile(file);
        state.uploadedImageData = dataUrl;
        $('#pf-preview-img').src = dataUrl;
        $('#pf-preview-box').hidden = false;
      } catch (err) {
        showError($('#pf-error'), err.message);
      }
    });

    $('#pf-clear-img').addEventListener('click', () => {
      state.uploadedImageData = '';
      $('#pf-image-file').value = '';
      $('#pf-image-url').value = '';
      $('#pf-preview-box').hidden = true;
    });

    $('#product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#pf-error');
      showError(err, '');
      const id = $('#pf-id').value;
      const payload = {
        title: $('#pf-title').value.trim(),
        code: $('#pf-code').value.trim(),
        category: $('#pf-category').value,
        collectionId: $('#pf-collection').value,
        status: $('#pf-status').value,
        price: Number($('#pf-price').value),
        mrp: Number($('#pf-mrp').value) || Number($('#pf-price').value),
        badge: $('#pf-badge').value.trim(),
        description: $('#pf-description').value.trim(),
        highlights: $('#pf-highlights').value,
        featured: $('#pf-featured').checked
      };
      if (state.uploadedImageData) payload.imageData = state.uploadedImageData;
      else if ($('#pf-image-url').value.trim()) payload.imageUrl = $('#pf-image-url').value.trim();

      const btn = $('#pform-submit');
      btn.disabled = true;
      try {
        const resp = await fetch(id ? `/api/admin/products/${encodeURIComponent(id)}` : '/api/admin/products', {
          method: id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(payload)
        });
        const data = await resp.json();
        if (!resp.ok) return showError(err, data.error || 'Could not save product.');
        $('#product-form-dialog').close();
        await loadCatalog();
        showToast(id ? `Updated "${data.title}"` : `Added "${data.title}"`);
      } finally {
        btn.disabled = false;
      }
    });

    // Delete confirmation dialog
    $('#del-close').addEventListener('click', () => $('#delete-dialog').close());
    $('#del-cancel').addEventListener('click', () => $('#delete-dialog').close());
    $('#del-confirm').addEventListener('click', async () => {
      if (!state.pendingDeleteId) return;
      const resp = await fetch(`/api/admin/products/${encodeURIComponent(state.pendingDeleteId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (resp.ok) {
        $('#delete-dialog').close();
        state.pendingDeleteId = null;
        await loadCatalog();
        showToast('Product deleted');
      } else {
        showToast('Could not delete product');
      }
    });

    // Delegated table clicks (status toggle, edit, delete)
    $('#products-tbody').addEventListener('click', async (e) => {
      const statusBtn = e.target.closest('[data-set-status]');
      if (statusBtn) {
        const pid = statusBtn.dataset.pid;
        const nextStatus = statusBtn.dataset.setStatus;
        const resp = await fetch(`/api/admin/products/${encodeURIComponent(pid)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ status: nextStatus })
        });
        if (resp.ok) {
          const labels = { in_stock: 'In Stock', out_of_stock: 'Out of Stock', coming_soon: 'Coming Soon' };
          await loadCatalog();
          showToast(`Marked as ${labels[nextStatus]}`);
        } else {
          showToast('Could not update status');
        }
        return;
      }

      const editBtn = e.target.closest('[data-edit-pid]');
      if (editBtn) {
        const prod = state.products.find((p) => p.id === editBtn.dataset.editPid);
        if (prod) openProductForm(prod);
        return;
      }

      const delBtn = e.target.closest('[data-del-pid]');
      if (delBtn) {
        const prod = state.products.find((p) => p.id === delBtn.dataset.delPid);
        if (prod) {
          state.pendingDeleteId = prod.id;
          $('#del-product-name').textContent = `${prod.title} (${prod.code})`;
          $('#delete-dialog').showModal();
        }
      }
    });

    // Orders controls
    $('#refresh-orders-btn').addEventListener('click', loadOrders);
    $('#orders-list').addEventListener('change', async (e) => {
      const sel = e.target.closest('[data-order-status]');
      if (!sel) return;
      const resp = await fetch(`/api/admin/orders/${encodeURIComponent(sel.dataset.orderStatus)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ status: sel.value })
      });
      if (resp.ok) showToast('Order status updated');
    });

    // Export JSON
    $('#export-json-btn').addEventListener('click', () => {
      window.location.href = '/api/admin/export';
    });

    // Change password
    $('#password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#pw-error');
      showError(err, '');
      const resp = await fetch('/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          currentPassword: $('#pw-current').value,
          newPassword: $('#pw-new').value
        })
      });
      const data = await resp.json();
      if (!resp.ok) return showError(err, data.error || 'Could not change password.');
      $('#password-form').reset();
      showToast('Password updated successfully');
    });
  }

  bindEvents();
  checkStatus();
})();
