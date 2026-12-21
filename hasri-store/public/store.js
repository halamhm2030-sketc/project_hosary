const storeState = {
  currency: localStorage.getItem('hasri_currency') || 'USD',
  settings: {
    whatsapp_number: '963900000000',
    syp_rate: 15000,
    store_name: 'حصري للتجارة',
    store_subtitle: 'اكسسوارات وتجهيزات السيارات',
    announcement: ''
  },
  newArrivals: [],
  categories: [],
  totalProducts: 0,
  catalog: [],
  page: 1,
  totalPages: 1,
  category: 'all',
  search: '',
  sort: 'newest',
  selections: {},
  cart: JSON.parse(localStorage.getItem('hasri_cart') || '[]')
};

const STATUS_LABELS = {
  new: { text: 'طلب جديد — بانتظار المراجعة', color: '#38bdf8' },
  processing: { text: 'قيد التجهيز والتغليف 🛠️', color: '#fbbf24' },
  shipped: { text: 'تم الشحن — بالطريق إليك 🚚', color: '#a78bfa' },
  completed: { text: 'تم التسليم بنجاح ✅', color: '#4ade80' },
  cancelled: { text: 'ملغي ❌', color: '#f87171' }
};

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtPrice(usd) {
  const num = Number(usd) || 0;
  if (storeState.currency === 'USD') {
    return '$' + num.toFixed(2);
  }
  const syp = Math.round(num * (storeState.settings.syp_rate || 15000));
  return syp.toLocaleString('en-US') + ' ل.س';
}

// Format the receipt using the currency and exchange-rate snapshot saved with this order.
function fmtOrderPrice(amountUsd, currency, rateSnapshot) {
  const amount = Number(amountUsd) || 0;
  if (currency === 'SYP') {
    const rate = Number(rateSnapshot) > 0 ? Number(rateSnapshot) : 15000;
    return `${Math.round(amount * rate).toLocaleString('en-US')} ل.س`;
  }
  return '$' + amount.toFixed(2);
}

function ensureSelection(prod) {
  if (!storeState.selections[prod.id]) {
    storeState.selections[prod.id] = {
      color: (prod.colors && prod.colors[0]) || 'أسود',
      qty: 1
    };
  }
  return storeState.selections[prod.id];
}

function saveCart() {
  localStorage.setItem('hasri_cart', JSON.stringify(storeState.cart));
}

function showToast(title, subtitle) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `
    <div style="font-weight:800; font-size:0.92rem; margin-bottom:0.15rem;">${escHtml(title)}</div>
    <div style="font-size:0.82rem; color:var(--muted);">${escHtml(subtitle)}</div>
  `;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.3s';
    setTimeout(() => el.remove(), 320);
  }, 5000);
}

// Render static header/FAB icons
function initStaticIcons() {
  document.getElementById('searchIconSlot').innerHTML = renderIcon('search', 'icon-sm');
  document.getElementById('cartFabIcon').innerHTML = renderIcon('cart', 'icon-sm');
  document.getElementById('closeCartIcon').innerHTML = renderIcon('close', 'icon-sm');
}

function applySettingsToDOM() {
  const s = storeState.settings;
  if (s.announcement) {
    document.getElementById('announceBar').textContent = s.announcement;
    document.getElementById('announceBar').style.display = 'block';
  }
  const parts = (s.store_name || 'حصري للتجارة').split(' ');
  document.getElementById('storeNameMain').textContent = parts[0] || 'حصري';
  document.getElementById('storeNameAccent').textContent = parts.slice(1).join(' ') || 'للتجارة';
  document.getElementById('storeSubtitle').textContent = s.store_subtitle || 'اكسسوارات السيارات';
  document.getElementById('rateDisplayStat').textContent = Number(s.syp_rate || 15000).toLocaleString('en-US') + ' ل.س';
  document.getElementById('directWaBtn').href = `https://wa.me/${encodeURIComponent(s.whatsapp_number)}`;
}

// Build single product card HTML (used in both "وصل حديثاً" and main catalog)
function buildProductCardHtml(p, scopePrefix) {
  const sel = ensureSelection(p);
  const outOfStock = p.stock <= 0;
  const lowStock = p.stock > 0 && p.stock <= 5;
  const hasDiscount = p.old_price_usd && p.old_price_usd > p.price_usd;
  const domKey = `${scopePrefix}-${p.id}`;

  const colorControls = (p.colors || ['أسود']).map(c => {
    const cssBg = window.COLOR_SWATCH_MAP[c];
    const isSel = sel.color === c;
    const safeColorArg = c.replace(/'/g, "\\'");
    if (cssBg) {
      return `<button type="button" title="${escHtml(c)}" class="swatch ${isSel ? 'selected' : ''}" style="background:${cssBg};" onclick="selectProductColor(${p.id}, '${safeColorArg}')"></button>`;
    }
    return `<button type="button" class="color-chip-text ${isSel ? 'selected' : ''}" onclick="selectProductColor(${p.id}, '${safeColorArg}')">${escHtml(c)}</button>`;
  }).join('');

  let rightBadge = '';
  if (p.is_new) {
    rightBadge = `<span class="badge badge-new">🔥 وصل حديثاً • جديد</span>`;
  } else if (hasDiscount) {
    const pct = Math.round(((p.old_price_usd - p.price_usd) / p.old_price_usd) * 100);
    rightBadge = `<span class="badge badge-sale">خصم ${pct}%</span>`;
  } else {
    rightBadge = `<span></span>`;
  }

  let stockBadge = '';
  if (outOfStock) {
    stockBadge = `<span class="badge badge-out">نفد المخزون</span>`;
  } else if (lowStock) {
    stockBadge = `<span class="badge badge-low">بقي ${p.stock} فقط</span>`;
  }

  const mediaContent = p.image_url
    ? `<img src="${escHtml(p.image_url)}" alt="${escHtml(p.name)}" loading="lazy"><span class="zoom-hint">🔍 تكبير الصورة</span>`
    : `<div style="color:var(--red);">${renderIcon(p.icon || 'sparkles', 'icon-xl')}</div>`;

  return `
    <article class="product-card group h-full ${p.is_new ? 'is-new-card' : ''}">
      <div class="card-media relative overflow-hidden" onclick="openImagePreview(${p.id})">
        ${mediaContent}
        <div class="card-badges">
          ${rightBadge}
          ${stockBadge}
        </div>
      </div>

      <div class="card-body">
        <div>
          <div class="card-cat">${escHtml(p.category)}</div>
          <h3 class="card-title font-display">${escHtml(p.name)}</h3>
          <p class="card-desc" style="margin-top:0.25rem;">${escHtml(p.description)}</p>
        </div>

        <div class="color-row">
          <span style="font-size:0.78rem; font-weight:700; color:var(--muted);">الخيار:</span>
          ${colorControls}
          <span style="font-size:0.75rem; color:#d4d4dc;">(${escHtml(sel.color)})</span>
        </div>

        <div class="price-qty-row">
          <div class="qty-stepper">
            <button type="button" onclick="changeCardQty(${p.id}, -1)" ${outOfStock ? 'disabled' : ''}>−</button>
            <span id="qty-${domKey}">${sel.qty}</span>
            <button type="button" onclick="changeCardQty(${p.id}, 1, ${p.stock})" ${outOfStock ? 'disabled' : ''}>+</button>
          </div>
          <div class="price-block">
            ${hasDiscount ? `<span class="price-old">${fmtPrice(p.old_price_usd)}</span>` : ''}
            <span class="price-current">${fmtPrice(p.price_usd)}</span>
          </div>
        </div>

        <button type="button" class="btn btn-red" style="width:100%; margin-top:0.2rem;" onclick="addToCart(${p.id})" ${outOfStock ? 'disabled' : ''}>
          ${outOfStock ? 'غير متوفر حالياً' : `${renderIcon('plus', 'icon-xs')} إضافة للسلة`}
        </button>
      </div>
    </article>
  `;
}

function renderNewArrivals() {
  const wrap = document.getElementById('newArrivalsWrap');
  const grid = document.getElementById('newArrivalsGrid');
  const countLbl = document.getElementById('newArrivalsCountLabel');

  if (!storeState.newArrivals || storeState.newArrivals.length === 0) {
    wrap.style.display = 'none';
    return;
  }

  wrap.style.display = 'block';
  countLbl.textContent = `${storeState.newArrivals.length} أصناف جديدة متوفرة الآن في المحل`;
  grid.innerHTML = storeState.newArrivals.map(p => buildProductCardHtml(p, 'new')).join('');
}

function renderCategoryTabs() {
  const el = document.getElementById('categoryTabs');
  const chips = [
    `<button class="cat-chip ${storeState.category === 'all' ? 'active' : ''}" onclick="selectCategory('all')">الكل (${storeState.totalProducts})</button>`
  ];

  for (const c of storeState.categories) {
    const active = storeState.category === c.category ? 'active' : '';
    const safeCat = c.category.replace(/'/g, "\\'");
    chips.push(
      `<button class="cat-chip ${active}" onclick="selectCategory('${safeCat}')">${escHtml(c.category)} (${c.count})</button>`
    );
  }
  el.innerHTML = chips.join('');
}

function renderCatalog() {
  const grid = document.getElementById('productGrid');
  const empty = document.getElementById('emptyCatalog');

  if (storeState.catalog.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'block';
  } else {
    empty.style.display = 'none';
    grid.innerHTML = storeState.catalog.map(p => buildProductCardHtml(p, 'cat')).join('');
  }

  renderPagination();
}

function renderPagination() {
  const bar = document.getElementById('paginationBar');
  if (storeState.totalPages <= 1) {
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = `
    <button class="btn btn-ghost btn-sm" ${storeState.page <= 1 ? 'disabled' : ''} onclick="goToPage(${storeState.page - 1})">السابق</button>
    <span style="font-size:0.88rem; font-weight:700; color:var(--muted);">صفحة ${storeState.page} من ${storeState.totalPages}</span>
    <button class="btn btn-ghost btn-sm" ${storeState.page >= storeState.totalPages ? 'disabled' : ''} onclick="goToPage(${storeState.page + 1})">التالي</button>
  `;
}

async function loadBootstrap() {
  const res = await fetch('/api/bootstrap');
  const data = await res.json();
  storeState.settings = data.settings;
  storeState.newArrivals = data.newArrivals || [];
  storeState.categories = data.categories || [];
  storeState.totalProducts = data.totalProducts || 0;

  applySettingsToDOM();
  renderNewArrivals();
  renderCategoryTabs();
}

async function loadCatalog() {
  const params = new URLSearchParams({
    category: storeState.category,
    q: storeState.search,
    sort: storeState.sort,
    page: String(storeState.page),
    limit: '12'
  });

  const res = await fetch(`/api/products?${params.toString()}`);
  const data = await res.json();
  storeState.catalog = data.items || [];
  storeState.totalPages = data.totalPages || 1;
  document.getElementById('catalogCountText').textContent = `إجمالي النتائج: ${data.total} صنف`;
  renderCatalog();
}

function findProductAnywhere(id) {
  return (
    storeState.catalog.find(p => p.id === id) ||
    storeState.newArrivals.find(p => p.id === id)
  );
}

window.selectProductColor = function(productId, color) {
  const prod = findProductAnywhere(productId);
  if (!prod) return;
  ensureSelection(prod).color = color;
  renderNewArrivals();
  renderCatalog();
};

window.changeCardQty = function(productId, delta, maxStock = 99) {
  const prod = findProductAnywhere(productId);
  if (!prod) return;
  const sel = ensureSelection(prod);
  const cap = Math.max(1, maxStock || prod.stock || 99);
  sel.qty = Math.min(cap, Math.max(1, sel.qty + delta));
  const newEl = document.getElementById(`qty-new-${productId}`);
  const catEl = document.getElementById(`qty-cat-${productId}`);
  if (newEl) newEl.textContent = sel.qty;
  if (catEl) catEl.textContent = sel.qty;
};

window.setCurrency = function(cur) {
  storeState.currency = cur === 'SYP' ? 'SYP' : 'USD';
  localStorage.setItem('hasri_currency', storeState.currency);
  document.getElementById('btnUSD').classList.toggle('active', storeState.currency === 'USD');
  document.getElementById('btnSYP').classList.toggle('active', storeState.currency === 'SYP');
  renderNewArrivals();
  renderCatalog();
  updateCartUI();
};

let searchTimer = null;
window.onSearchInput = function(val) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    storeState.search = val.trim();
    storeState.page = 1;
    loadCatalog();
  }, 240);
};

window.onSortChange = function(val) {
  storeState.sort = val;
  storeState.page = 1;
  loadCatalog();
};

window.selectCategory = function(cat) {
  storeState.category = cat;
  storeState.page = 1;
  renderCategoryTabs();
  loadCatalog();
};

window.goToPage = function(p) {
  storeState.page = p;
  loadCatalog();
  document.getElementById('catalogSection').scrollIntoView({ behavior: 'smooth' });
};

// ==========================================
// Cart & Checkout
// ==========================================
window.addToCart = function(productId) {
  const prod = findProductAnywhere(productId);
  if (!prod || prod.stock <= 0) return;

  const sel = ensureSelection(prod);
  const existing = storeState.cart.find(c => c.id === prod.id && c.color === sel.color);

  if (existing) {
    existing.qty = Math.min(prod.stock, existing.qty + sel.qty);
    existing.price_usd = prod.price_usd;
    existing.name = prod.name;
  } else {
    storeState.cart.push({
      id: prod.id,
      name: prod.name,
      color: sel.color,
      qty: Math.min(prod.stock, sel.qty),
      price_usd: prod.price_usd
    });
  }

  sel.qty = 1;
  saveCart();
  renderNewArrivals();
  renderCatalog();
  updateCartUI();
  openCart();
};

window.changeCartItemQty = function(index, delta) {
  const item = storeState.cart[index];
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    storeState.cart.splice(index, 1);
  }
  saveCart();
  updateCartUI();
};

window.removeFromCart = function(index) {
  storeState.cart.splice(index, 1);
  saveCart();
  updateCartUI();
};

function updateCartUI() {
  const count = storeState.cart.reduce((s, c) => s + c.qty, 0);
  document.getElementById('cartCount').textContent = count;

  const listEl = document.getElementById('cartItemsList');
  const emptyEl = document.getElementById('cartEmptyMsg');
  const summaryEl = document.getElementById('cartSummaryBlock');

  if (storeState.cart.length === 0) {
    listEl.innerHTML = '';
    emptyEl.style.display = 'block';
    summaryEl.style.display = 'none';
    return;
  }

  emptyEl.style.display = 'none';
  summaryEl.style.display = 'block';

  listEl.innerHTML = storeState.cart.map((c, idx) => `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; background:#141418; border:1px solid var(--line); border-radius:10px; padding:0.75rem;">
      <div style="flex:1;">
        <div style="font-weight:800; font-size:0.94rem;">${escHtml(c.name)}</div>
        <div style="font-size:0.8rem; color:var(--muted);">الخيار: ${escHtml(c.color)}</div>
      </div>
      <div class="qty-stepper">
        <button type="button" onclick="changeCartItemQty(${idx}, -1)">−</button>
        <span>${c.qty}</span>
        <button type="button" onclick="changeCartItemQty(${idx}, 1)">+</button>
      </div>
      <div style="font-weight:900; color:var(--red-hover); min-width:78px; text-align:left;">
        ${fmtPrice(c.price_usd * c.qty)}
      </div>
      <button type="button" onclick="removeFromCart(${idx})" style="color:#f87171;" title="حذف">
        ${renderIcon('trash', 'icon-sm')}
      </button>
    </div>
  `).join('');

  const totalUsd = storeState.cart.reduce((s, c) => s + c.price_usd * c.qty, 0);
  document.getElementById('cartTotalDisplay').textContent = fmtPrice(totalUsd);
}

window.openCart = function() {
  document.getElementById('cartCheckoutView').style.display = 'block';
  document.getElementById('orderSuccessView').style.display = 'none';
  document.getElementById('checkoutError').style.display = 'none';
  document.getElementById('cartModal').classList.add('open');
};

window.closeCart = function() {
  document.getElementById('cartModal').classList.remove('open');
};

window.resetOrderModal = function() {
  closeCart();
  document.getElementById('cartCheckoutView').style.display = 'block';
  document.getElementById('orderSuccessView').style.display = 'none';
};

window.submitOrder = async function(e) {
  e.preventDefault();
  const errBox = document.getElementById('checkoutError');
  const btn = document.getElementById('submitOrderBtn');
  errBox.style.display = 'none';

  if (storeState.cart.length === 0) return;

  const customer_name = document.getElementById('custName').value.trim();
  const customer_phone = document.getElementById('custPhone').value.trim();
  const governorate = document.getElementById('custGov').value;
  const address = document.getElementById('custAddress').value.trim();
  const notes = document.getElementById('custNotes').value.trim();
  const payRadio = document.querySelector('input[name="payMethod"]:checked');
  const payment_method = payRadio ? payRadio.value : 'شام كاش';

  btn.disabled = true;
  btn.textContent = 'جاري حفظ الطلب وتأكيد المخزون...';

  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name,
        customer_phone,
        governorate,
        address,
        payment_method,
        notes,
        currency_used: storeState.currency,
        items: storeState.cart
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'حدث خطأ أثناء إرسال الطلب');
    }

    // Build clean WhatsApp message including the official database Order Code!
    const lines = [
      `طلب جديد من متجر ${storeState.settings.store_name}`,
      `رقم الطلب: ${data.order_code}`,
      ``,
      `الاسم: ${customer_name}`,
      `الهاتف: ${customer_phone}`,
      `المحافظة: ${governorate}${address ? ' - ' + address : ''}`,
      `طريقة الدفع: ${payment_method}`,
      notes ? `ملاحظات: ${notes}` : '',
      ``,
      `تفاصيل الأصناف:`
    ].filter(Boolean);

    const orderCurrency = data.currency_used || storeState.currency;
    const orderRate = Number(data.syp_rate_snapshot || data.syp_rate) || storeState.settings.syp_rate || 15000;
    for (const it of data.items) {
      lines.push(`• ${it.name} (${it.color}) × ${it.qty} = ${fmtOrderPrice(it.price_usd * it.qty, orderCurrency, orderRate)}`);
    }
    lines.push('');
    lines.push(`المجموع الكلي: ${fmtOrderPrice(data.total_usd, orderCurrency, orderRate)}`);
    lines.push(`سعر الصرف المحفوظ للطلب: ${Number(orderRate).toLocaleString('en-US')} ل.س / $1`);

    const waUrl = `https://wa.me/${encodeURIComponent(data.whatsapp_number)}?text=${encodeURIComponent(lines.join('\n'))}`;

    // Clear cart & show receipt
    storeState.cart = [];
    saveCart();
    updateCartUI();
    document.getElementById('checkoutForm').reset();

    document.getElementById('confirmedOrderCode').textContent = data.order_code;
    document.getElementById('confirmedWaLink').href = waUrl;
    document.getElementById('cartCheckoutView').style.display = 'none';
    document.getElementById('orderSuccessView').style.display = 'block';

    // Refresh catalog stock counts
    await Promise.all([loadBootstrap(), loadCatalog()]);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = '✅ تسجيل الطلب وإرساله عبر واتساب';
  }
};

window.openImagePreview = function(productId) {
  const p = findProductAnywhere(productId);
  if (!p) return;
  document.getElementById('previewTitle').textContent = p.name;
  document.getElementById('previewImg').src = p.image_url || '/uploads/og-banner.jpg';
  document.getElementById('previewImg').alt = p.name;
  document.getElementById('previewDesc').textContent = p.description;
  document.getElementById('previewPrice').textContent = fmtPrice(p.price_usd);
  const btn = document.getElementById('previewAddBtn');
  btn.onclick = () => {
    closeImagePreview();
    addToCart(p.id);
  };
  const shareBtn = document.getElementById('previewShareBtn');
  if (shareBtn) {
    shareBtn.onclick = async () => {
      const shareUrl = `${window.location.origin}/products/${p.id}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: p.name, text: p.description, url: shareUrl });
          return;
        } catch (_) {}
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('🔗 تم نسخ رابط المنتج!', 'أرسله على واتساب أو إنستغرام ليظهر مع صورته وسعره');
      }
    };
  }
  document.getElementById('imagePreviewModal').classList.add('open');
};

window.closeImagePreview = function() {
  document.getElementById('imagePreviewModal').classList.remove('open');
};

// ==========================================
// Order Tracking Modal
// ==========================================
window.openTrackModal = function() {
  document.getElementById('trackModal').classList.add('open');
};

window.closeTrackModal = function() {
  document.getElementById('trackModal').classList.remove('open');
};

window.handleTrackOrder = async function(e) {
  e.preventDefault();
  const q = document.getElementById('trackQueryInput').value.trim();
  const out = document.getElementById('trackResults');
  if (!q) return;

  out.innerHTML = `<div style="color:var(--muted); text-align:center; padding:1rem;">جاري البحث...</div>`;
  try {
    const res = await fetch(`/api/orders/track?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!res.ok) {
      out.innerHTML = `<div style="color:#f87171; padding:0.75rem; background:#141418; border-radius:10px; text-align:center;">${escHtml(data.error)}</div>`;
      return;
    }

    out.innerHTML = data.orders.map(o => {
      const st = STATUS_LABELS[o.status] || { text: o.status, color: '#fff' };
      const itemsHtml = (o.items || []).map(i => `<li>${escHtml(i.name)} (${escHtml(i.color)}) × ${i.qty}</li>`).join('');
      return `
        <div style="background:#141418; border:1px solid var(--line); border-radius:12px; padding:0.95rem; margin-bottom:0.75rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.45rem;">
            <strong class="font-display" style="color:var(--red-hover); font-size:1.05rem;">${escHtml(o.order_code)}</strong>
            <span style="font-size:0.82rem; font-weight:800; color:${st.color};">${st.text}</span>
          </div>
          <div style="font-size:0.84rem; color:var(--muted); margin-bottom:0.45rem;">
            الزبون: ${escHtml(o.customer_name)} • ${escHtml(o.governorate)} • ${escHtml(o.payment_method)}
          </div>
          <ul style="padding-right:1.1rem; font-size:0.85rem; margin-bottom:0.45rem;">${itemsHtml}</ul>
          <div style="font-weight:800; font-size:0.9rem;">الإجمالي: $${Number(o.total_usd).toFixed(2)} (${Math.round(o.total_usd * o.syp_rate_snapshot).toLocaleString('en-US')} ل.س)</div>
        </div>
      `;
    }).join('');
  } catch (_) {
    out.innerHTML = `<div style="color:#f87171;">تعذر الاتصال بالخادم</div>`;
  }
};

// ==========================================
// Real-Time SSE Connection (Auto New Arrivals!)
// ==========================================
function connectLiveUpdates() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/stream');

  es.addEventListener('new_arrival', async (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (payload && payload.product) {
        showToast('🔥 وصل صنف جديد للمحل الآن!', `${payload.product.name} — متوفر الآن في قسم وصل حديثاً`);
      }
    } catch (_) {}
    await Promise.all([loadBootstrap(), loadCatalog()]);
  });

  es.addEventListener('settings_updated', async () => {
    await loadBootstrap();
    renderCatalog();
    updateCartUI();
  });

  es.addEventListener('catalog_updated', async () => {
    await Promise.all([loadBootstrap(), loadCatalog()]);
  });
}

// Boot
(async function initStore() {
  initStaticIcons();
  window.setCurrency(storeState.currency);
  updateCartUI();
  await Promise.all([loadBootstrap(), loadCatalog()]);
  connectLiveUpdates();

  // Deep-link support for /products/:id shared on WhatsApp / Instagram
  const m = window.location.pathname.match(/^\/products\/(\d+)/);
  if (m) {
    const pid = parseInt(m[1], 10);
    if (findProductAnywhere(pid)) {
      openImagePreview(pid);
    } else {
      try {
        const res = await fetch('/api/products?limit=48');
        const d = await res.json();
        const found = (d.items || []).find(x => x.id === pid);
        if (found) {
          storeState.catalog.push(found);
          openImagePreview(pid);
        }
      } catch (_) {}
    }
  }
})();
