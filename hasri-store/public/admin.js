const adminState = {
  token: localStorage.getItem('hasri_admin_token') || '',
  sypRate: 15000,
  products: [],
  orders: [],
  selectedIcon: 'sparkles'
};

const ICON_CHOICES = ['sparkles', 'car', 'grid', 'steering', 'phone', 'bolt', 'scent', 'seat', 'light', 'camera', 'gauge', 'headlight'];

const ORDER_STATUS_META = {
  new: { label: 'جديد', color: '#38bdf8' },
  processing: { label: 'قيد التجهيز', color: '#fbbf24' },
  shipped: { label: 'تم الشحن', color: '#a78bfa' },
  completed: { label: 'مكتمل', color: '#4ade80' },
  cancelled: { label: 'ملغي (يُعاد للمخزون)', color: '#f87171' }
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showAdminToast(title, sub = '') {
  const c = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<div style="font-weight:800; font-size:0.9rem;">${esc(title)}</div>${sub ? `<div style="font-size:0.8rem; color:var(--muted);">${esc(sub)}</div>` : ''}`;
  c.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function apiAdmin(url, options = {}) {
  const headers = {
    ...(options.headers || {}),
    Authorization: `Bearer ${adminState.token}`
  };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    logoutAdmin();
    throw new Error('انتهت الجلسة، يرجى تسجيل الدخول');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}

window.handleAdminLogin = async function(e) {
  e.preventDefault();
  const password = document.getElementById('adminPinInput').value;
  const errEl = document.getElementById('loginError');
  errEl.style.display = 'none';

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'خطأ في الدخول');

    adminState.token = data.token;
    localStorage.setItem('hasri_admin_token', data.token);
    showDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  }
};

window.logoutAdmin = function() {
  adminState.token = '';
  localStorage.removeItem('hasri_admin_token');
  document.getElementById('adminApp').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
};

window.switchAdminTab = function(tab) {
  for (const t of ['overview', 'products', 'orders', 'settings']) {
    document.getElementById(`tab-${t}`).style.display = t === tab ? 'block' : 'none';
    document.getElementById(`tabBtn-${t}`).classList.toggle('active', t === tab);
  }
  if (tab === 'overview') loadAdminStats();
  if (tab === 'products') loadAdminProducts();
  if (tab === 'orders') loadAdminOrders();
};

async function loadAdminStats() {
  const data = await apiAdmin('/api/admin/stats');
  const { settings, kpis, lowStockItems, topProducts } = data;
  adminState.sypRate = Number(settings.syp_rate) || 15000;

  document.getElementById('quickRateInput').value = adminState.sypRate;
  document.getElementById('kpiRevenue').textContent = '$' + Number(kpis.revenue_usd).toFixed(2);
  document.getElementById('kpiRevenueSyp').textContent = Math.round(kpis.revenue_usd * adminState.sypRate).toLocaleString('en-US') + ' ل.س';
  document.getElementById('kpiOrders').textContent = kpis.total_orders;
  document.getElementById('kpiNewOrdersSub').textContent = `${kpis.new_orders} طلب جديد • ${kpis.unique_customers} زبون`;
  document.getElementById('newOrdersBadge').textContent = kpis.new_orders;
  document.getElementById('kpiNewArrivals').textContent = kpis.new_arrivals_count;
  document.getElementById('kpiTotalProductsSub').textContent = `من أصل ${kpis.total_products} صنف بالمتجر`;
  document.getElementById('kpiLowStock').textContent = kpis.low_stock_count;

  // Fill settings form
  document.getElementById('setStoreName').value = settings.store_name || '';
  document.getElementById('setStoreSub').value = settings.store_subtitle || '';
  document.getElementById('setWhatsapp').value = settings.whatsapp_number || '';
  document.getElementById('setSypRate').value = adminState.sypRate;
  document.getElementById('setAnnouncement').value = settings.announcement || '';

  // Top products
  const topEl = document.getElementById('topProductsList');
  topEl.innerHTML = topProducts.length
    ? topProducts.map(p => `
        <div style="display:flex; justify-content:space-between; padding:0.55rem 0; border-bottom:1px solid var(--line); font-size:0.88rem;">
          <span>${esc(p.name)}</span>
          <strong style="color:#4ade80;">${p.sold_count} مبيع</strong>
        </div>
      `).join('')
    : `<div style="color:var(--muted); font-size:0.86rem;">لا توجد مبيعات بعد</div>`;

  // Low stock
  const lowEl = document.getElementById('lowStockList');
  lowEl.innerHTML = lowStockItems.length
    ? lowStockItems.map(p => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:0.55rem 0; border-bottom:1px solid var(--line); font-size:0.88rem;">
          <span>${esc(p.name)}</span>
          <span style="color:${p.stock === 0 ? '#f87171' : '#fbbf24'}; font-weight:800;">متبقي: ${p.stock}</span>
        </div>
      `).join('')
    : `<div style="color:#4ade80; font-size:0.86rem;">ممتاز! جميع الأصناف متوفرة بكميات جيدة</div>`;
}

window.saveQuickRate = async function(e) {
  e.preventDefault();
  const syp_rate = document.getElementById('quickRateInput').value.trim();
  await apiAdmin('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ syp_rate })
  });
  showAdminToast('✅ تم تحديث سعر الصرف فوراً', `السعر الجديد المعتمد في المتجر: ${Number(syp_rate).toLocaleString('en-US')} ل.س`);
  loadAdminStats();
};

window.saveFullSettings = async function(e) {
  e.preventDefault();
  const payload = {
    store_name: document.getElementById('setStoreName').value.trim(),
    store_subtitle: document.getElementById('setStoreSub').value.trim(),
    whatsapp_number: document.getElementById('setWhatsapp').value.trim(),
    syp_rate: document.getElementById('setSypRate').value.trim(),
    announcement: document.getElementById('setAnnouncement').value.trim()
  };
  const newPassword = document.getElementById('setNewPin').value;
  if (newPassword) payload.admin_password = newPassword;

  const result = await apiAdmin('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify(payload)
  });
  document.getElementById('setNewPin').value = '';
  if (result.password_changed) {
    logoutAdmin();
    showAdminToast('✅ تم تغيير كلمة المرور؛ سجّلي الدخول من جديد بالكلمة الجديدة');
    return;
  }
  showAdminToast('✅ تم حفظ إعدادات المتجر بنجاح');
  loadAdminStats();
};

// ==========================================
// Products & New Arrivals Management
// ==========================================
window.loadAdminProducts = async function(q = '') {
  const query = q || (document.getElementById('adminProdSearch')?.value || '');
  const data = await apiAdmin(`/api/admin/products?q=${encodeURIComponent(query)}`);
  adminState.products = data.items || [];

  const tbody = document.getElementById('adminProductsTbody');
  tbody.innerHTML = adminState.products.map(p => `
    <tr>
      <td>
        <div style="display:flex; align-items:center; gap:0.65rem;">
          <div style="width:40px; height:40px; border-radius:8px; background:#141418; display:flex; align-items:center; justify-content:center; overflow:hidden; color:var(--red); flex-shrink:0;">
            ${p.image_url ? `<img src="${esc(p.image_url)}" style="width:100%; height:100%; object-fit:cover;">` : renderIcon(p.icon, 'icon-sm')}
          </div>
          <div>
            <div style="font-weight:800;">${esc(p.name)}</div>
            <div style="font-size:0.75rem; color:var(--muted);">المبيعات: ${p.sold_count}</div>
          </div>
        </div>
      </td>
      <td><span style="font-size:0.82rem; color:var(--muted);">${esc(p.category)}</span></td>
      <td>
        <strong>$${p.price_usd.toFixed(2)}</strong>
        <div style="font-size:0.74rem; color:var(--muted);">${Math.round(p.price_usd * adminState.sypRate).toLocaleString('en-US')} ل.س</div>
      </td>
      <td>
        <div class="qty-stepper">
          <button type="button" onclick="quickAdjustStock(${p.id}, ${p.stock - 1})">−</button>
          <span style="color:${p.stock <= 5 ? '#fbbf24' : '#fff'};">${p.stock}</span>
          <button type="button" onclick="quickAdjustStock(${p.id}, ${p.stock + 1})">+</button>
        </div>
      </td>
      <td>
        <button type="button" class="toggle-pill ${p.is_new ? 'on' : 'off'}" onclick="toggleNewArrival(${p.id}, ${!p.is_new})">
          ${p.is_new ? '🔥 معروض بـ وصل حديثاً' : 'عادي (اضغط لتمييزه كجديد)'}
        </button>
      </td>
      <td>
        <button type="button" class="toggle-pill ${p.is_active ? 'on' : 'off'}" style="${p.is_active ? 'border-color:#18b76c; color:#4ade80; background:rgba(24,183,108,0.14);' : ''}" onclick="toggleProductActive(${p.id}, ${!p.is_active})">
          ${p.is_active ? 'ظاهر بالمتجر' : 'مخفي'}
        </button>
      </td>
      <td>
        <div style="display:flex; gap:0.4rem;">
          <button type="button" class="btn btn-ghost btn-sm" onclick="editProduct(${p.id})" title="تعديل">${renderIcon('edit', 'icon-xs')}</button>
          <button type="button" class="btn btn-ghost btn-sm" style="color:#f87171;" onclick="deleteProduct(${p.id})" title="حذف">${renderIcon('trash', 'icon-xs')}</button>
        </div>
      </td>
    </tr>
  `).join('');
};

window.toggleNewArrival = async function(id, is_new) {
  await apiAdmin(`/api/admin/products/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ is_new })
  });
  showAdminToast(is_new ? '🔥 أُضيف الصنف إلى قسم «وصل حديثاً للمحل»' : 'تمت إزالة الصنف من قسم وصل حديثاً');
  loadAdminProducts();
  loadAdminStats();
};

window.toggleProductActive = async function(id, is_active) {
  await apiAdmin(`/api/admin/products/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ is_active })
  });
  loadAdminProducts();
};

window.quickAdjustStock = async function(id, newStock) {
  const stock = Math.max(0, newStock);
  await apiAdmin(`/api/admin/products/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ stock })
  });
  loadAdminProducts();
  loadAdminStats();
};

window.deleteProduct = async function(id) {
  if (!confirm('هل أنت متأكد من حذف هذا الصنف نهائياً؟')) return;
  const result = await apiAdmin(`/api/admin/products/${id}`, { method: 'DELETE' });
  showAdminToast(result.image_deleted ? 'تم حذف الصنف وصورته المحلية' : 'تم حذف الصنف');
  loadAdminProducts();
  loadAdminStats();
};

function renderIconPicker() {
  const grid = document.getElementById('iconPickerGrid');
  grid.innerHTML = ICON_CHOICES.map(ic => `
    <button type="button" class="icon-choice ${adminState.selectedIcon === ic ? 'selected' : ''}" onclick="pickModalIcon('${ic}')">
      ${renderIcon(ic, 'icon-sm')}
    </button>
  `).join('');
}

window.pickModalIcon = function(ic) {
  adminState.selectedIcon = ic;
  renderIconPicker();
};

window.updateModalSypHint = function() {
  const usd = Number(document.getElementById('prodPriceUsd').value) || 0;
  const el = document.getElementById('modalSypHint');
  el.textContent = usd > 0 ? `يعادل: ${Math.round(usd * adminState.sypRate).toLocaleString('en-US')} ل.س` : '';
};

window.openProductModal = function() {
  document.getElementById('productForm').reset();
  document.getElementById('prodEditId').value = '';
  document.getElementById('prodModalTitle').textContent = '➕ إضافة صنف جديد وصل للمحل';
  document.getElementById('prodIsNew').checked = true;
  document.getElementById('prodIsActive').checked = true;
  document.getElementById('prodStock').value = '25';
  document.getElementById('prodColors').value = 'أسود, أحمر, كروم/فضي';
  document.getElementById('prodImageUrl').value = '';
  document.getElementById('uploadPreviewWrap').style.display = 'none';
  document.getElementById('modalSypHint').textContent = '';
  adminState.selectedIcon = 'sparkles';
  renderIconPicker();
  document.getElementById('productModal').classList.add('open');
};

window.editProduct = function(id) {
  const p = adminState.products.find(x => x.id === id);
  if (!p) return;

  document.getElementById('prodEditId').value = p.id;
  document.getElementById('prodModalTitle').textContent = `✏️ تعديل الصنف: ${p.name}`;
  document.getElementById('prodName').value = p.name;
  document.getElementById('prodCategory').value = p.category;
  document.getElementById('prodDesc').value = p.description;
  document.getElementById('prodPriceUsd').value = p.price_usd;
  document.getElementById('prodOldPriceUsd').value = p.old_price_usd || '';
  document.getElementById('prodStock').value = p.stock;
  document.getElementById('prodColors').value = (p.colors || []).join(', ');
  document.getElementById('prodImageUrl').value = p.image_url || '';
  document.getElementById('prodIsNew').checked = Boolean(p.is_new);
  document.getElementById('prodIsActive').checked = Boolean(p.is_active);

  if (p.image_url) {
    document.getElementById('uploadPreviewImg').src = p.image_url;
    document.getElementById('uploadPreviewWrap').style.display = 'flex';
  } else {
    document.getElementById('uploadPreviewWrap').style.display = 'none';
  }

  adminState.selectedIcon = p.icon || 'sparkles';
  renderIconPicker();
  updateModalSypHint();
  document.getElementById('productModal').classList.add('open');
};

window.closeProductModal = function() {
  document.getElementById('productModal').classList.remove('open');
};

window.uploadProductPhoto = async function(input) {
  if (!input.files || !input.files[0]) return;
  const fd = new FormData();
  fd.append('image', input.files[0]);
  try {
    const data = await apiAdmin('/api/admin/upload', {
      method: 'POST',
      body: fd
    });
    document.getElementById('prodImageUrl').value = data.image_url;
    document.getElementById('uploadPreviewImg').src = data.image_url;
    document.getElementById('uploadPreviewWrap').style.display = 'flex';
    showAdminToast('📸 تم رفع الصورة بنجاح');
  } catch (err) {
    alert(err.message);
  }
};

window.clearProductImage = function() {
  document.getElementById('prodImageUrl').value = '';
  document.getElementById('prodImageFile').value = '';
  document.getElementById('uploadPreviewWrap').style.display = 'none';
};

window.submitProductForm = async function(e) {
  e.preventDefault();
  const editId = document.getElementById('prodEditId').value;
  const colorsRaw = document.getElementById('prodColors').value;
  const colors = colorsRaw.split(/[،,]/).map(s => s.trim()).filter(Boolean);

  const payload = {
    name: document.getElementById('prodName').value.trim(),
    category: document.getElementById('prodCategory').value.trim(),
    description: document.getElementById('prodDesc').value.trim(),
    price_usd: Number(document.getElementById('prodPriceUsd').value),
    old_price_usd: document.getElementById('prodOldPriceUsd').value ? Number(document.getElementById('prodOldPriceUsd').value) : null,
    stock: Number(document.getElementById('prodStock').value),
    colors: colors.length ? colors : ['أسود'],
    image_url: document.getElementById('prodImageUrl').value.trim(),
    icon: adminState.selectedIcon,
    is_new: document.getElementById('prodIsNew').checked,
    is_active: document.getElementById('prodIsActive').checked
  };

  if (editId) {
    await apiAdmin(`/api/admin/products/${editId}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    showAdminToast('✅ تم تحديث بيانات الصنف');
  } else {
    await apiAdmin('/api/admin/products', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    showAdminToast('🔥 تم نشر الصنف الجديد في المتجر!', payload.is_new ? 'يظهر الآن في قسم «وصل حديثاً للمحل» لدى جميع الزبائن' : '');
  }

  closeProductModal();
  loadAdminProducts();
  loadAdminStats();
};

// ==========================================
// Orders Management
// ==========================================
window.loadAdminOrders = async function() {
  const status = document.getElementById('adminOrderStatusFilter').value;
  const q = document.getElementById('adminOrderSearch').value.trim();
  const data = await apiAdmin(`/api/admin/orders?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`);
  adminState.orders = data.orders || [];

  const container = document.getElementById('adminOrdersContainer');
  if (adminState.orders.length === 0) {
    container.innerHTML = `<div style="text-align:center; color:var(--muted); padding:2rem;">لا توجد طلبات مطابقة</div>`;
    return;
  }

  container.innerHTML = adminState.orders.map(o => {
    const meta = ORDER_STATUS_META[o.status] || { label: o.status, color: '#fff' };
    const cleanPhone = String(o.customer_phone).replace(/^0/, '963').replace(/\D/g, '');
    const waMsg = encodeURIComponent(`مرحباً ${o.customer_name}، نتواصل معك من متجر حصري للتجارة بخصوص طلبك رقم ${o.order_code}.`);

    const itemsStr = (o.items || []).map(it =>
      `<span style="display:inline-block; background:#1c1c22; border:1px solid var(--line); border-radius:6px; padding:0.2rem 0.55rem; font-size:0.8rem; margin:0.15rem;">${esc(it.name)} (${esc(it.color)}) × ${it.qty}</span>`
    ).join('');

    return `
      <div style="background:#141418; border:1px solid var(--line); border-radius:12px; padding:1rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.65rem; margin-bottom:0.65rem;">
          <div style="display:flex; align-items:center; gap:0.65rem;">
            <strong class="font-display" style="font-size:1.1rem; color:var(--red-hover);">${esc(o.order_code)}</strong>
            <span style="font-size:0.82rem; color:var(--muted);">${esc(o.created_at)}</span>
            <span style="font-size:0.8rem; font-weight:800; color:${meta.color};">● ${meta.label}</span>
          </div>

          <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <select class="select-input" style="padding:0.38rem 0.65rem; font-size:0.82rem;" onchange="changeOrderStatus(${o.id}, this.value)">
              <option value="new" ${o.status === 'new' ? 'selected' : ''}>جديد</option>
              <option value="processing" ${o.status === 'processing' ? 'selected' : ''}>قيد التجهيز</option>
              <option value="shipped" ${o.status === 'shipped' ? 'selected' : ''}>تم الشحن</option>
              <option value="completed" ${o.status === 'completed' ? 'selected' : ''}>مكتمل</option>
              <option value="cancelled" ${o.status === 'cancelled' ? 'selected' : ''}>ملغي (إرجاع للمخزون)</option>
            </select>
            <a href="https://wa.me/${cleanPhone}?text=${waMsg}" target="_blank" rel="noopener" class="btn btn-green btn-sm">
              💬 مراسلة الزبون
            </a>
          </div>
        </div>

        <div style="font-size:0.88rem; margin-bottom:0.5rem;">
          <strong>${esc(o.customer_name)}</strong> • هاتف: <span dir="ltr">${esc(o.customer_phone)}</span> • المحافظة: <strong>${esc(o.governorate)}</strong> ${o.address ? `(${esc(o.address)})` : ''} • الدفع: <strong>${esc(o.payment_method)}</strong>
        </div>

        ${o.notes ? `<div style="font-size:0.82rem; color:#fbbf24; margin-bottom:0.45rem;">ملاحظة الزبون: ${esc(o.notes)}</div>` : ''}

        <div style="margin-bottom:0.55rem;">${itemsStr}</div>

        <div style="font-weight:900; font-size:0.95rem;">
          الإجمالي: <span style="color:#4ade80;">$${Number(o.total_usd).toFixed(2)}</span>
          <span style="color:var(--muted); font-size:0.82rem; font-weight:600;">(${Math.round(o.total_usd * o.syp_rate_snapshot).toLocaleString('en-US')} ل.س • ${esc(o.currency_used || 'USD')} وقت الطلب • سعر الصرف ${Number(o.syp_rate_snapshot).toLocaleString('en-US')})</span>
        </div>
      </div>
    `;
  }).join('');
};

window.changeOrderStatus = async function(id, status) {
  await apiAdmin(`/api/admin/orders/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
  showAdminToast('✅ تم تحديث حالة الطلب');
  loadAdminOrders();
  loadAdminStats();
};

function connectAdminLiveStream() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/stream');
  es.addEventListener('new_order', (ev) => {
    try {
      const p = JSON.parse(ev.data);
      showAdminToast(`🔔 وصل طلب جديد (${p.order_code})`, `${p.customer_name} — ${p.governorate} ($${p.total_usd})`);
      loadAdminStats();
      if (document.getElementById('tab-orders').style.display !== 'none') {
        loadAdminOrders();
      }
    } catch (_) {}
  });
}

async function showDashboard() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('adminApp').style.display = 'block';
  try {
    await loadAdminStats();
    await loadAdminProducts();
    connectAdminLiveStream();
  } catch (_) {
    logoutAdmin();
  }
}

(function initAdmin() {
  document.getElementById('loginLogo').innerHTML = `<img src="/uploads/logo.png" alt="شعار حصري للتجارة">`;
  document.getElementById('adminHeaderLogo').innerHTML = `<img src="/uploads/logo.png" alt="شعار حصري للتجارة">`;
  if (adminState.token) {
    showDashboard();
  } else {
    document.getElementById('loginScreen').style.display = 'flex';
  }
})();
