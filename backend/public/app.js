'use strict';

// ============================================================
// Cicafood Frontend Client — Full Feature Parity with Original PHP App
// OWASP #2: DOMPurify sanitizes every rendered HTML fragment
// OWASP #5: Automatic Double Submit CSRF Token on POST/PUT/PATCH/DELETE
// ============================================================

const state = {
  user: null,
  accessToken: localStorage.getItem('cica_access_token') || null,
  csrfToken: null,
  view: 'home',
  provinces: [],
  categories: [],
  restaurants: [],
  filters: { q: '', category: '', province: '', freeship: false, deal: false, sort: 'featured' },
  currentRestaurant: null,
  merchantTab: 'dashboard',
  voucherTab: 'wallet',
  cart: JSON.parse(
    localStorage.getItem('cica_cart') ||
    '{"restaurantId":null,"restaurantName":"","deliveryFee":15000,"items":[]}'
  ),
  appliedDiscount: null,
  appliedShip: null,
};

// ============================================================
// Utilities (OWASP #2 DOMPurify + HTML Escape)
// ============================================================
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function setSafeHtml(el, html) {
  if (typeof window.DOMPurify !== 'undefined') {
    el.innerHTML = window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      ADD_ATTR: ['data-nav', 'data-cat', 'data-open-rest', 'data-save-voucher', 'data-add-item',
        'data-cart-dec', 'data-cart-inc', 'data-cancel-order', 'data-view-order', 'data-save-v',
        'data-mtab', 'data-vtab', 'data-ord-id', 'data-ord-st', 'data-del-item', 'data-del-cat',
        'data-del-voucher', 'data-toggle-user', 'data-unfav', 'data-pick-rest', 'data-edit-item', 'data-img-item'],
    });
  } else {
    el.innerHTML = html;
  }
}

function fmtPrice(n) {
  return Number(n || 0).toLocaleString('vi-VN') + 'đ';
}

const ORDER_STATUS_VI = {
  pending: 'Chờ xác nhận',
  confirmed: 'Đã xác nhận',
  preparing: 'Đang chuẩn bị',
  delivering: 'Đang giao',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
};

function toast(msg, type = 'info') {
  const colors = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-red-600 text-white',
    info: 'bg-gray-900 text-white',
    warning: 'bg-amber-500 text-white',
  };
  const el = document.createElement('div');
  el.className = `${colors[type] || colors.info} px-4 py-3 rounded-xl shadow-lg text-sm font-medium fade-in`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function saveCart() {
  localStorage.setItem('cica_cart', JSON.stringify(state.cart));
  updateCartBadge();
}

function updateCartBadge() {
  const count = state.cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const badge = document.getElementById('cart-badge');
  if (count > 0) {
    badge.textContent = String(count);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// ============================================================
// OWASP #5: Double Submit CSRF Token Manager + API Client
// ============================================================
async function ensureCsrfToken() {
  if (state.csrfToken) return state.csrfToken;
  const res = await fetch('/api/auth/csrf-token', { credentials: 'same-origin' });
  if (res.ok) {
    const data = await res.json();
    state.csrfToken = data.csrfToken;
  }
  return state.csrfToken;
}

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.accessToken) {
    headers['Authorization'] = `Bearer ${state.accessToken}`;
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = await ensureCsrfToken();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  let res = await fetch(path, { ...options, method, headers, credentials: 'same-origin' });

  // Retry once if CSRF cookie rotated/expired
  if (res.status === 403 && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const peek = await res.clone().json().catch(() => null);
    if (peek && peek.code === 'CSRF_TOKEN_INVALID') {
      state.csrfToken = null;
      const freshCsrf = await ensureCsrfToken();
      if (freshCsrf) headers['X-CSRF-Token'] = freshCsrf;
      res = await fetch(path, { ...options, method, headers, credentials: 'same-origin' });
    }
  }

  const data = await res.json().catch(() => ({ success: false, message: 'Phản hồi không hợp lệ' }));
  if (res.status === 401 && (data.code === 'TOKEN_EXPIRED' || data.code === 'TOKEN_REVOKED')) {
    clearSession();
  }
  return { ok: res.ok, status: res.status, data };
}

function setSessionToken(accessToken) {
  state.accessToken = accessToken;
  if (accessToken) localStorage.setItem('cica_access_token', accessToken);
}

function clearSession() {
  state.user = null;
  state.accessToken = null;
  localStorage.removeItem('cica_access_token');
  renderAuthHeader();
}

function renderAuthHeader() {
  const guest = document.getElementById('auth-guest');
  const userBox = document.getElementById('auth-user');
  const navMerchant = document.getElementById('nav-merchant');
  const navMerchantMob = document.getElementById('nav-merchant-mobile');
  const navAdmin = document.getElementById('nav-admin');
  const navAdminMob = document.getElementById('nav-admin-mobile');

  if (state.user) {
    guest.classList.add('hidden');
    userBox.classList.remove('hidden');
    document.getElementById('header-username').textContent = state.user.full_name;
    document.getElementById('header-role').textContent = state.user.role;
    const isMerchant = state.user.role === 'admin' || state.user.role === 'merchant';
    const isAdmin = state.user.role === 'admin';
    navMerchant.classList.toggle('hidden', !isMerchant);
    navMerchantMob.classList.toggle('hidden', !isMerchant);
    navAdmin.classList.toggle('hidden', !isAdmin);
    navAdminMob.classList.toggle('hidden', !isAdmin);
  } else {
    guest.classList.remove('hidden');
    userBox.classList.add('hidden');
    navMerchant.classList.add('hidden');
    navMerchantMob.classList.add('hidden');
    navAdmin.classList.add('hidden');
    navAdminMob.classList.add('hidden');
  }
}

async function restoreSession() {
  if (!state.accessToken) return;
  const { ok, data } = await api('/api/auth/me');
  if (ok && data.user) state.user = data.user;
  else clearSession();
  renderAuthHeader();
}

async function loadProvinces() {
  if (state.provinces.length > 0) return;
  const res = await api('/api/provinces');
  if (res.ok) state.provinces = res.data.data || [];
  const sel = document.getElementById('header-province');
  if (sel) {
    setSafeHtml(
      sel,
      `<option value="">Toàn quốc</option>` +
      state.provinces.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')
    );
  }
}

// ============================================================
// Navigation
// ============================================================
async function navigate(view, param = null) {
  state.view = view;
  const main = document.getElementById('app-main');
  setSafeHtml(
    main,
    `<div class="py-16 text-center text-gray-400"><i class="fas fa-spinner fa-spin text-2xl text-cica"></i><p class="mt-2 text-sm">Đang tải...</p></div>`
  );

  if (view === 'home') return renderHomeView();
  if (view === 'restaurant') return renderRestaurantDetail(param);
  if (view === 'orders') return renderOrdersView();
  if (view === 'order-success') return renderOrderSuccessView(param);
  if (view === 'favorites') return renderFavoritesView();
  if (view === 'vouchers') return renderVouchersView();
  if (view === 'profile') return renderProfileView();
  if (view === 'merchant') return renderMerchantView();
  if (view === 'admin') return renderAdminView();
}

// ============================================================
// VIEW 1: HOME & RESTAURANTS (63 Provinces + Autocomplete + Filters)
// ============================================================
async function renderHomeView() {
  if (state.categories.length === 0) {
    const catRes = await api('/api/categories');
    if (catRes.ok) state.categories = catRes.data.data || [];
  }

  const params = new URLSearchParams();
  if (state.filters.q) params.set('q', state.filters.q);
  if (state.filters.category) params.set('category', state.filters.category);
  if (state.filters.province) params.set('province', state.filters.province);
  if (state.filters.freeship) params.set('freeship', '1');
  if (state.filters.deal) params.set('deal', '1');
  params.set('sort', state.filters.sort);

  const restRes = await api(`/api/restaurants?${params.toString()}`);
  state.restaurants = restRes.ok ? restRes.data.data || [] : [];

  const main = document.getElementById('app-main');
  setSafeHtml(
    main,
    `
    <section class="bg-gradient-to-r from-[#ee2624] to-[#c41e1c] rounded-3xl p-6 md:p-10 text-white shadow-lg mb-8 fade-in">
      <div class="max-w-2xl">
        <h1 class="text-3xl md:text-4xl font-black leading-tight">Đặt đồ ăn ngon, giao nhanh tận nơi cùng Cicafood</h1>
        <p class="text-red-100 mt-2 text-sm">Hàng trăm quán ăn ngon trên 63 tỉnh thành Việt Nam, áp mã giảm giá &amp; freeship mỗi ngày.</p>
        <div class="relative mt-5">
          <form id="home-search-form" class="flex flex-col sm:flex-row gap-2">
            <input id="search-q" type="text" autocomplete="off" value="${esc(state.filters.q)}" placeholder="Tìm phở, cơm tấm, trà sữa, tên quán..."
                   class="flex-1 px-4 py-3 rounded-xl text-gray-800 text-sm focus:outline-none shadow-sm">
            <button type="submit" class="px-6 py-3 bg-gray-900 hover:bg-black text-white font-bold rounded-xl text-sm shadow transition">
              <i class="fas fa-search mr-1"></i> Tìm kiếm
            </button>
          </form>
          <div id="autocomplete-box" class="hidden absolute left-0 right-0 top-14 bg-white text-gray-800 rounded-2xl shadow-xl border border-gray-100 z-30 p-3 space-y-2 max-h-72 overflow-y-auto"></div>
        </div>
      </div>
    </section>

    <!-- Categories -->
    <section class="mb-6">
      <div class="flex flex-wrap gap-2">
        <button data-cat="" class="cat-chip px-3.5 py-2 rounded-xl text-xs font-bold border transition ${!state.filters.category ? 'bg-cica text-white border-cica' : 'bg-white text-gray-700 border-gray-200 hover:border-red-300'}">
          Tất cả
        </button>
        ${state.categories
      .map(
        (c) => `
          <button data-cat="${esc(c.slug)}" class="cat-chip px-3.5 py-2 rounded-xl text-xs font-bold border transition ${state.filters.category === c.slug ? 'bg-cica text-white border-cica' : 'bg-white text-gray-700 border-gray-200 hover:border-red-300'}">
            <i class="fas ${esc(c.icon || 'fa-utensils')} mr-1"></i>${esc(c.name)}
          </button>`
      )
      .join('')}
      </div>

      <!-- Filter Bar -->
      <div class="mt-4 flex flex-wrap items-center gap-3 text-xs">
        <select id="filter-province" class="bg-white px-3 py-2 rounded-xl border border-gray-200 font-semibold">
          <option value="">Tất cả 63 tỉnh/thành</option>
          ${state.provinces.map((p) => `<option value="${esc(p)}" ${state.filters.province === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
        </select>
        <label class="inline-flex items-center gap-1.5 bg-white px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
          <input id="filter-freeship" type="checkbox" ${state.filters.freeship ? 'checked' : ''} class="accent-red-600">
          <span class="font-semibold">Freeship</span>
        </label>
        <label class="inline-flex items-center gap-1.5 bg-white px-3 py-2 rounded-xl border border-gray-200 cursor-pointer">
          <input id="filter-deal" type="checkbox" ${state.filters.deal ? 'checked' : ''} class="accent-red-600">
          <span class="font-semibold">Có Deal</span>
        </label>
        <select id="filter-sort" class="bg-white px-3 py-2 rounded-xl border border-gray-200 font-semibold">
          <option value="featured" ${state.filters.sort === 'featured' ? 'selected' : ''}>Nổi bật nhất</option>
          <option value="rating" ${state.filters.sort === 'rating' ? 'selected' : ''}>Đánh giá cao</option>
          <option value="distance" ${state.filters.sort === 'distance' ? 'selected' : ''}>Gần nhất</option>
          <option value="delivery_time" ${state.filters.sort === 'delivery_time' ? 'selected' : ''}>Giao nhanh nhất</option>
        </select>
        <span class="text-gray-500 ml-auto font-semibold">${state.restaurants.length} nhà hàng</span>
      </div>
    </section>

    <!-- Restaurant Grid -->
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
      ${state.restaurants.length === 0
      ? `<div class="col-span-full bg-white rounded-2xl p-12 text-center text-gray-400">Không tìm thấy nhà hàng phù hợp.</div>`
      : state.restaurants
        .map(
          (r) => `
          <div data-open-rest="${r.id}" class="rest-card bg-white rounded-2xl shadow-sm hover:shadow-md border border-gray-100 overflow-hidden cursor-pointer transition group flex flex-col">
            <div class="relative h-44 bg-gray-100 overflow-hidden">
              <img src="${esc(r.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80')}" alt="${esc(r.name)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300">
              <div class="absolute top-2.5 left-2.5 flex gap-1.5">
                ${r.has_freeship ? '<span class="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-md">FREESHIP</span>' : ''}
                ${r.has_deal ? '<span class="bg-cica text-white text-[10px] font-bold px-2 py-0.5 rounded-md">DEAL</span>' : ''}
              </div>
              ${!r.is_open ? '<div class="absolute inset-0 bg-black/50 flex items-center justify-center text-white font-bold text-xs">TẠM ĐÓNG CỬA</div>' : ''}
            </div>
            <div class="p-4 flex-1 flex flex-col">
              <div class="text-[11px] font-semibold text-gray-400">${esc(r.category_name || 'Ẩm thực')} · ${esc(r.province || '')}</div>
              <h3 class="font-bold text-gray-900 mt-0.5 line-clamp-1 group-hover:text-cica transition">${esc(r.name)}</h3>
              <p class="text-xs text-gray-500 mt-1 line-clamp-1"><i class="fas fa-location-dot mr-1"></i>${esc(r.address)}</p>
              <div class="mt-auto pt-3 flex items-center justify-between text-xs text-gray-600 border-t border-gray-50">
                <span class="font-bold text-amber-500"><i class="fas fa-star mr-1"></i>${esc(r.rating)} <span class="text-gray-400 font-normal">(${r.total_reviews})</span></span>
                <span><i class="far fa-clock mr-1"></i>${r.delivery_time || 30}p</span>
                <span class="font-semibold">${r.delivery_fee ? fmtPrice(r.delivery_fee) : 'Miễn phí'}</span>
              </div>
            </div>
          </div>`
        )
        .join('')
    }
    </section>
  `
  );

  // Search & Autocomplete
  let acTimer = null;
  const searchInput = document.getElementById('search-q');
  const acBox = document.getElementById('autocomplete-box');
  searchInput.addEventListener('input', () => {
    clearTimeout(acTimer);
    const val = searchInput.value.trim();
    if (val.length < 2) {
      acBox.classList.add('hidden');
      return;
    }
    acTimer = setTimeout(async () => {
      const res = await api(`/api/restaurants/autocomplete?q=${encodeURIComponent(val)}`);
      if (!res.ok) return;
      const { restaurants = [], menuItems = [] } = res.data;
      if (restaurants.length === 0 && menuItems.length === 0) {
        acBox.classList.add('hidden');
        return;
      }
      setSafeHtml(
        acBox,
        `
        ${restaurants.length > 0
          ? `<div class="text-[11px] font-bold text-gray-400 uppercase">Nhà hàng</div>` +
          restaurants
            .map(
              (r) =>
                `<div data-pick-rest="${r.id}" class="ac-pick flex items-center justify-between p-2 rounded-lg hover:bg-red-50 cursor-pointer text-xs"><span class="font-bold">${esc(r.name)}</span><span class="text-amber-500 font-bold">★ ${esc(r.rating)}</span></div>`
            )
            .join('')
          : ''
        }
        ${menuItems.length > 0
          ? `<div class="text-[11px] font-bold text-gray-400 uppercase pt-1">Món ăn</div>` +
          menuItems
            .map(
              (m) =>
                `<div data-pick-rest="${m.restaurant_id}" class="ac-pick flex items-center justify-between p-2 rounded-lg hover:bg-red-50 cursor-pointer text-xs"><span><strong>${esc(m.name)}</strong> <span class="text-gray-400">— ${esc(m.restaurant_name)}</span></span><span class="text-cica font-bold">${fmtPrice(m.price)}</span></div>`
            )
            .join('')
          : ''
        }`
      );
      acBox.classList.remove('hidden');
      acBox.querySelectorAll('.ac-pick').forEach((el) =>
        el.addEventListener('click', () => navigate('restaurant', Number(el.dataset.pickRest)))
      );
    }, 250);
  });

  document.getElementById('home-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    acBox.classList.add('hidden');
    state.filters.q = searchInput.value.trim();
    renderHomeView();
  });
  main.querySelectorAll('.cat-chip').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.filters.category = btn.dataset.cat;
      renderHomeView();
    })
  );
  document.getElementById('filter-province').addEventListener('change', (e) => {
    state.filters.province = e.target.value;
    document.getElementById('header-province').value = e.target.value;
    renderHomeView();
  });
  document.getElementById('filter-freeship').addEventListener('change', (e) => {
    state.filters.freeship = e.target.checked;
    renderHomeView();
  });
  document.getElementById('filter-deal').addEventListener('change', (e) => {
    state.filters.deal = e.target.checked;
    renderHomeView();
  });
  document.getElementById('filter-sort').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    renderHomeView();
  });
  main.querySelectorAll('.rest-card').forEach((card) =>
    card.addEventListener('click', () => navigate('restaurant', Number(card.dataset.openRest)))
  );
}

// ============================================================
// VIEW 2: RESTAURANT DETAIL + GROUPED MENU + REVIEWS
// ============================================================
async function renderRestaurantDetail(id) {
  const { ok, data } = await api(`/api/restaurants/${id}`);
  if (!ok || !data.data) {
    toast(data.message || 'Không tìm thấy nhà hàng', 'error');
    return navigate('home');
  }
  const r = data.data;
  state.currentRestaurant = r;

  // Group menu_items by menu_categories (như PHP detail.php gốc)
  const catMap = new Map();
  (r.menu_categories || []).forEach((mc) => catMap.set(mc.id, { name: mc.name, items: [] }));
  const uncategorized = [];
  (r.menu_items || []).forEach((item) => {
    if (item.menu_category_id && catMap.has(item.menu_category_id)) {
      catMap.get(item.menu_category_id).items.push(item);
    } else {
      uncategorized.push(item);
    }
  });
  const menuGroups = [...catMap.values()].filter((g) => g.items.length > 0);
  if (uncategorized.length > 0) menuGroups.push({ name: 'Món khác', items: uncategorized });

  const main = document.getElementById('app-main');
  setSafeHtml(
    main,
    `
    <button id="btn-back-home" class="mb-4 text-sm font-semibold text-gray-600 hover:text-cica transition">
      <i class="fas fa-arrow-left mr-1"></i> Quay lại danh sách
    </button>

    <div class="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden mb-6 fade-in">
      <div class="h-52 md:h-64 relative bg-gray-200">
        <img src="${esc(r.cover_image || r.image)}" alt="${esc(r.name)}" class="w-full h-full object-cover">
        <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent"></div>
        <div class="absolute bottom-4 left-5 right-5 flex flex-wrap items-end justify-between gap-3 text-white">
          <div>
            <span class="text-xs font-bold bg-cica px-2.5 py-1 rounded-lg">${esc(r.category_name || 'Nhà hàng')}</span>
            <h1 class="text-2xl md:text-3xl font-black mt-2">${esc(r.name)}</h1>
            <p class="text-xs text-gray-200 mt-1"><i class="fas fa-location-dot mr-1"></i>${esc(r.address)} · ${esc(r.province || '')}</p>
          </div>
          <button id="btn-toggle-fav" class="px-4 py-2 rounded-xl text-xs font-bold ${r.is_favorite ? 'bg-red-600 text-white' : 'bg-white/90 text-gray-800'} shadow">
            <i class="${r.is_favorite ? 'fas' : 'far'} fa-heart mr-1"></i> ${r.is_favorite ? 'Đã yêu thích' : 'Yêu thích'}
          </button>
        </div>
      </div>
      <div class="p-5 flex flex-wrap gap-6 text-sm text-gray-600">
        <div><strong class="text-amber-500"><i class="fas fa-star"></i> ${esc(r.rating)}</strong> (${r.total_reviews} đánh giá)</div>
        <div><i class="far fa-clock text-cica mr-1"></i>Giao dự kiến: <strong>${r.delivery_time || 30} phút</strong></div>
        <div><i class="fas fa-motorcycle text-cica mr-1"></i>Phí ship: <strong>${r.delivery_fee ? fmtPrice(r.delivery_fee) : 'Miễn phí'}</strong></div>
        <div><i class="fas fa-coins text-cica mr-1"></i>Đơn tối thiểu: <strong>${fmtPrice(r.min_order)}</strong></div>
        <div>${r.is_open ? '<span class="text-emerald-600 font-bold">● Đang mở cửa</span>' : '<span class="text-red-600 font-bold">● Tạm đóng cửa</span>'}</div>
      </div>
    </div>

    ${r.vouchers && r.vouchers.length > 0
      ? `
    <div class="mb-6">
      <h2 class="text-base font-black mb-3"><i class="fas fa-ticket text-cica mr-1.5"></i>Voucher của quán &amp; Cicafood</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        ${r.vouchers
        .map(
          (v) => `
          <div class="bg-white border border-dashed border-red-200 rounded-xl p-3 flex items-center justify-between gap-3">
            <div>
              <span class="text-xs font-black text-cica bg-red-50 px-2 py-0.5 rounded">${esc(v.code)}</span>
              <div class="text-xs font-bold mt-1">${esc(v.name)}</div>
              <div class="text-[11px] text-gray-500">Đơn tối thiểu ${fmtPrice(v.min_order)}</div>
            </div>
            <button data-save-voucher="${v.id}" class="btn-save-v px-3 py-1.5 rounded-lg text-xs font-bold ${v.is_saved ? 'bg-gray-100 text-gray-500' : 'bg-cica text-white'}">
              ${v.is_saved ? 'Đã lưu' : 'Lưu mã'}
            </button>
          </div>`
        )
        .join('')}
      </div>
    </div>`
      : ''
    }

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <!-- Grouped Menu -->
      <div class="lg:col-span-2 space-y-6">
        ${menuGroups
      .map(
        (group) => `
          <div>
            <h2 class="text-base font-black mb-3 text-gray-800 border-l-4 border-cica pl-2.5">${esc(group.name)} (${group.items.length})</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              ${group.items
            .map(
              (item) => `
                <div class="bg-white rounded-2xl p-3.5 border border-gray-100 shadow-xs flex gap-3 items-center">
                  <img src="${esc(item.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=300&q=80')}" alt="${esc(item.name)}" class="w-20 h-20 rounded-xl object-cover shrink-0 bg-gray-100">
                  <div class="flex-1 min-w-0">
                    <h4 class="font-bold text-sm text-gray-900 line-clamp-1">${esc(item.name)}</h4>
                    <p class="text-xs text-gray-500 line-clamp-2 mt-0.5">${esc(item.description || '')}</p>
                    <div class="mt-2 flex items-center justify-between">
                      <div>
                        <span class="font-black text-cica text-sm">${fmtPrice(item.price)}</span>
                        ${item.original_price ? `<span class="text-[11px] text-gray-400 line-through ml-1">${fmtPrice(item.original_price)}</span>` : ''}
                      </div>
                      <button data-add-item="${item.id}" class="btn-add-cart w-8 h-8 rounded-lg bg-cica hover:bg-red-700 text-white font-bold flex items-center justify-center transition">
                        <i class="fas fa-plus text-xs"></i>
                      </button>
                    </div>
                  </div>
                </div>`
            )
            .join('')}
            </div>
          </div>`
      )
      .join('')}
      </div>

      <!-- Reviews -->
      <div class="space-y-4">
        <h2 class="text-lg font-black"><i class="fas fa-comments text-cica mr-1.5"></i>Đánh giá khách hàng</h2>
        <div class="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
          ${r.reviews.length === 0
      ? '<p class="text-xs text-gray-400">Chưa có đánh giá nào.</p>'
      : r.reviews
        .map(
          (rv) => `
              <div class="border-b border-gray-100 pb-3 last:border-0 last:pb-0">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold">${esc(rv.full_name)}</span>
                  <span class="text-amber-500 font-bold">${'★'.repeat(rv.rating)}</span>
                </div>
                <p class="text-xs text-gray-600 mt-1">${esc(rv.comment)}</p>
              </div>`
        )
        .join('')
    }
          ${state.user
      ? `
          <form id="form-review" class="pt-3 border-t border-gray-100 space-y-2">
            <div class="text-xs font-bold text-gray-700">Viết đánh giá (sau khi hoàn thành đơn)</div>
            <select name="rating" class="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs">
              <option value="5">5 sao — Tuyệt vời</option>
              <option value="4">4 sao — Rất ngon</option>
              <option value="3">3 sao — Tạm ổn</option>
              <option value="2">2 sao — Chưa tốt</option>
              <option value="1">1 sao — Rất tệ</option>
            </select>
            <textarea name="comment" rows="2" placeholder="Chia sẻ trải nghiệm..." class="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs"></textarea>
            <button type="submit" class="w-full py-2 bg-gray-900 text-white text-xs font-bold rounded-lg">Gửi đánh giá</button>
          </form>`
      : ''
    }
        </div>
      </div>
    </div>
  `
  );

  document.getElementById('btn-back-home').addEventListener('click', () => navigate('home'));
  document.getElementById('btn-toggle-fav').addEventListener('click', async () => {
    if (!state.user) return openAuthModal('login');
    const res = await api(`/api/restaurants/${r.id}/favorite`, { method: 'POST' });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) renderRestaurantDetail(r.id);
  });
  main.querySelectorAll('.btn-save-v').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!state.user) return openAuthModal('login');
      const res = await api('/api/vouchers/save', {
        method: 'POST',
        body: JSON.stringify({ voucher_id: Number(btn.dataset.saveVoucher) }),
      });
      toast(res.data.message, res.ok ? 'success' : 'warning');
      if (res.ok) renderRestaurantDetail(r.id);
    })
  );
  main.querySelectorAll('.btn-add-cart').forEach((btn) =>
    btn.addEventListener('click', () => {
      const itemId = Number(btn.dataset.addItem);
      const item = r.menu_items.find((m) => m.id === itemId);
      if (!item) return;
      if (state.cart.restaurantId && state.cart.restaurantId !== r.id && state.cart.items.length > 0) {
        if (!confirm('Giỏ hàng đang có món của quán khác. Xóa giỏ cũ để chọn món quán này?')) return;
        state.cart.items = [];
      }
      state.cart.restaurantId = r.id;
      state.cart.restaurantName = r.name;
      state.cart.deliveryFee = Number(r.delivery_fee || 0);
      const existing = state.cart.items.find((i) => i.menu_item_id === item.id);
      if (existing) existing.quantity += 1;
      else state.cart.items.push({ menu_item_id: item.id, name: item.name, price: Number(item.price), quantity: 1 });
      saveCart();
      toast(`Đã thêm "${item.name}" vào giỏ hàng`, 'success');
    })
  );

  const reviewForm = document.getElementById('form-review');
  if (reviewForm) {
    reviewForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(reviewForm);
      const res = await api('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          restaurant_id: r.id,
          rating: Number(fd.get('rating')),
          comment: fd.get('comment'),
        }),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderRestaurantDetail(r.id);
    });
  }
}

// ============================================================
// CART DRAWER & CHECKOUT
// ============================================================
function renderCartDrawer() {
  const body = document.getElementById('cart-body');
  if (state.cart.items.length === 0) {
    setSafeHtml(
      body,
      `<div class="py-20 text-center text-gray-400"><i class="fas fa-shopping-bag text-4xl mb-3"></i><p class="text-sm">Giỏ hàng đang trống</p></div>`
    );
    return;
  }

  const subtotal = state.cart.items.reduce((s, i) => s + i.price * i.quantity, 0);
  const serviceFee = Math.round(subtotal * 0.02);
  const deliveryFee = state.cart.deliveryFee || 0;
  const discount = state.appliedDiscount?.discount_amount || 0;
  const shipDiscount = state.appliedShip?.discount_amount || 0;
  const total = Math.max(0, subtotal + deliveryFee + serviceFee - discount - shipDiscount);

  setSafeHtml(
    body,
    `
    <div class="text-xs font-bold text-cica uppercase">${esc(state.cart.restaurantName)}</div>
    <div class="space-y-2.5">
      ${state.cart.items
      .map(
        (i, idx) => `
        <div class="flex items-center justify-between gap-2 bg-gray-50 p-2.5 rounded-xl text-sm">
          <div class="min-w-0 flex-1">
            <div class="font-bold text-xs truncate">${esc(i.name)}</div>
            <div class="text-xs text-cica font-semibold">${fmtPrice(i.price)}</div>
          </div>
          <div class="flex items-center gap-1.5">
            <button data-cart-dec="${idx}" class="w-6 h-6 rounded bg-white border text-xs font-bold">-</button>
            <span class="text-xs font-bold w-5 text-center">${i.quantity}</span>
            <button data-cart-inc="${idx}" class="w-6 h-6 rounded bg-white border text-xs font-bold">+</button>
          </div>
        </div>`
      )
      .join('')}
    </div>

    <!-- Voucher -->
    <div class="flex gap-2">
      <input id="cart-voucher-code" type="text" placeholder="Mã giảm giá / Freeship (VD: CICA20, SHIP0)" class="flex-1 px-3 py-2 border border-gray-200 rounded-xl text-xs uppercase">
      <button id="btn-apply-voucher" class="px-3.5 py-2 bg-gray-900 text-white text-xs font-bold rounded-xl">Áp mã</button>
    </div>

    <!-- Totals -->
    <div class="bg-gray-50 rounded-xl p-3 space-y-1.5 text-xs">
      <div class="flex justify-between"><span>Tạm tính</span><span>${fmtPrice(subtotal)}</span></div>
      <div class="flex justify-between"><span>Phí giao hàng</span><span>${fmtPrice(deliveryFee)}</span></div>
      <div class="flex justify-between"><span>Phí dịch vụ (2%)</span><span>${fmtPrice(serviceFee)}</span></div>
      ${discount > 0 ? `<div class="flex justify-between text-emerald-600 font-bold"><span>Giảm giá (${esc(state.appliedDiscount.code)})</span><span>-${fmtPrice(discount)}</span></div>` : ''}
      ${shipDiscount > 0 ? `<div class="flex justify-between text-emerald-600 font-bold"><span>Freeship (${esc(state.appliedShip.code)})</span><span>-${fmtPrice(shipDiscount)}</span></div>` : ''}
      <div class="flex justify-between text-base font-black border-t border-gray-200 pt-2"><span>Tổng cộng</span><span class="text-cica">${fmtPrice(total)}</span></div>
    </div>

    <form id="form-checkout" class="space-y-3 border-t border-gray-100 pt-3">
      <input name="recipient_name" required value="${esc(state.user?.full_name || '')}" placeholder="Tên người nhận" class="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs">
      <input name="recipient_phone" required value="${esc(state.user?.phone || '')}" placeholder="SĐT (VD: 0912345678)" class="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs">
      <input name="delivery_address" required value="${esc(state.user?.address || '')}" placeholder="Địa chỉ giao hàng chi tiết" class="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs">
      <input name="note" placeholder="Ghi chú cho quán (tùy chọn)" class="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs">
      <select name="payment_method" class="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs font-bold">
        <option value="cod">Thanh toán khi nhận hàng (COD)</option>
        <option value="vnpay">Thanh toán Online VNPay</option>
      </select>
      <button type="submit" class="w-full py-3 bg-cica bg-cica-dark text-white font-black rounded-xl shadow text-sm">
        Đặt hàng ngay (${fmtPrice(total)})
      </button>
    </form>
  `
  );

  body.querySelectorAll('[data-cart-dec]').forEach((b) =>
    b.addEventListener('click', () => {
      const idx = Number(b.dataset.cartDec);
      state.cart.items[idx].quantity -= 1;
      if (state.cart.items[idx].quantity <= 0) state.cart.items.splice(idx, 1);
      saveCart();
      renderCartDrawer();
    })
  );
  body.querySelectorAll('[data-cart-inc]').forEach((b) =>
    b.addEventListener('click', () => {
      state.cart.items[Number(b.dataset.cartInc)].quantity += 1;
      saveCart();
      renderCartDrawer();
    })
  );

  document.getElementById('btn-apply-voucher').addEventListener('click', async () => {
    const code = document.getElementById('cart-voucher-code').value.trim().toUpperCase();
    if (!code) return;
    const res = await api('/api/vouchers/apply', {
      method: 'POST',
      body: JSON.stringify({ code, subtotal, restaurant_id: state.cart.restaurantId }),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) {
      if (res.data.apply_type === 'ship') state.appliedShip = { code, discount_amount: res.data.discount_amount };
      else state.appliedDiscount = { code, discount_amount: res.data.discount_amount };
      renderCartDrawer();
    }
  });

  document.getElementById('form-checkout').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) {
      document.getElementById('cart-drawer').classList.add('hidden');
      return openAuthModal('login');
    }
    const fd = new FormData(e.target);
    const payload = {
      restaurant_id: state.cart.restaurantId,
      items: state.cart.items.map((i) => ({ menu_item_id: i.menu_item_id, quantity: i.quantity })),
      recipient_name: fd.get('recipient_name'),
      recipient_phone: fd.get('recipient_phone'),
      delivery_address: fd.get('delivery_address'),
      note: fd.get('note'),
      payment_method: fd.get('payment_method'),
      voucher_code: state.appliedDiscount?.code || null,
      voucher_ship_code: state.appliedShip?.code || null,
    };

    const res = await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) return toast(res.data.message, 'error');

    const order = res.data.data;
    state.cart = { restaurantId: null, restaurantName: '', deliveryFee: 15000, items: [] };
    state.appliedDiscount = null;
    state.appliedShip = null;
    saveCart();
    document.getElementById('cart-drawer').classList.add('hidden');

    if (payload.payment_method === 'vnpay') {
      const payRes = await api('/api/payment/vnpay/create', {
        method: 'POST',
        body: JSON.stringify({ order_id: order.id }),
      });
      if (payRes.ok && payRes.data.paymentUrl) {
        toast('Đang chuyển tới cổng thanh toán VNPay Sandbox...', 'success');
        window.location.href = payRes.data.paymentUrl;
        return;
      }
      toast(payRes.data?.message || 'Không thể tạo liên kết thanh toán VNPay.', 'error');
    }
    navigate('order-success', order);
  });
}

// ============================================================
// VIEW 3: ORDER SUCCESS
// ============================================================
function renderOrderSuccessView(order) {
  const main = document.getElementById('app-main');
  setSafeHtml(
    main,
    `
    <div class="max-w-lg mx-auto bg-white rounded-3xl p-8 text-center shadow-sm border border-gray-100 fade-in">
      <div class="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl mb-4">
        <i class="fas fa-check"></i>
      </div>
      <h1 class="text-2xl font-black text-gray-900">Đặt hàng thành công!</h1>
      <p class="text-sm text-gray-500 mt-1">Mã đơn hàng: <strong class="text-cica">${esc(order?.order_code || '')}</strong></p>
      <p class="text-lg font-black text-gray-900 mt-3">Tổng thanh toán: ${fmtPrice(order?.total_amount)}</p>
      <div class="mt-6 flex justify-center gap-3">
        <button data-nav="orders" class="px-5 py-2.5 bg-cica text-white font-bold rounded-xl text-sm">Xem lịch sử đơn</button>
        <button data-nav="home" class="px-5 py-2.5 bg-gray-100 text-gray-700 font-bold rounded-xl text-sm">Tiếp tục đặt món</button>
      </div>
    </div>
  `
  );
  main.querySelectorAll('[data-nav]').forEach((b) =>
    b.addEventListener('click', () => navigate(b.dataset.nav))
  );
}

// ============================================================
// VIEW 4: MY ORDERS (with Order Detail Modal + Cancel)
// ============================================================
async function renderOrdersView() {
  const main = document.getElementById('app-main');
  if (!state.user) {
    setSafeHtml(
      main,
      `<div class="bg-white rounded-2xl p-10 text-center"><p class="text-sm text-gray-500 mb-4">Vui lòng đăng nhập để xem lịch sử đơn hàng.</p><button id="orders-login-btn" class="px-5 py-2.5 bg-cica text-white font-bold rounded-xl text-sm">Đăng nhập</button></div>`
    );
    document.getElementById('orders-login-btn').addEventListener('click', () => openAuthModal('login'));
    return;
  }

  const { ok, data } = await api('/api/orders');
  const orders = ok ? data.data || [] : [];

  setSafeHtml(
    main,
    `
    <h1 class="text-2xl font-black mb-5"><i class="fas fa-receipt text-cica mr-2"></i>Lịch sử đơn hàng</h1>
    <div class="space-y-3">
      ${orders.length === 0
      ? '<div class="bg-white rounded-2xl p-10 text-center text-gray-400">Bạn chưa có đơn hàng nào.</div>'
      : orders
        .map(
          (o) => `
          <div class="bg-white rounded-2xl p-4 border border-gray-100 shadow-xs flex flex-wrap items-center justify-between gap-4">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-black text-sm">${esc(o.order_code)}</span>
                <span class="text-[11px] font-bold px-2 py-0.5 rounded bg-gray-100">${esc(ORDER_STATUS_VI[o.status] || o.status)}</span>
                <span class="text-[11px] font-bold uppercase px-2 py-0.5 rounded bg-blue-50 text-blue-700">${esc(o.payment_method)} · ${esc(o.payment_status)}</span>
              </div>
              <div class="text-sm font-bold text-gray-800 mt-1">${esc(o.restaurant_name)}</div>
              <div class="text-xs text-gray-500">${esc(o.delivery_address)}</div>
            </div>
            <div class="text-right space-y-1.5">
              <div class="text-lg font-black text-cica">${fmtPrice(o.total_amount)}</div>
              <div class="flex gap-2 justify-end">
                <button data-view-order="${o.id}" class="btn-view-order px-3 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded-lg">Chi tiết</button>
                ${o.status === 'pending'
              ? `<button data-cancel-order="${o.id}" class="btn-cancel-order px-3 py-1 bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold rounded-lg">Hủy đơn</button>`
              : ''
            }
              </div>
            </div>
          </div>`
        )
        .join('')
    }
    </div>
  `
  );

  main.querySelectorAll('.btn-view-order').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/orders/${b.dataset.viewOrder}`);
      if (!res.ok) return toast(res.data.message, 'error');
      const o = res.data.data;
      const modal = document.getElementById('order-detail-modal');
      setSafeHtml(
        document.getElementById('order-detail-content'),
        `
        <h3 class="text-lg font-black mb-1">Chi tiết đơn ${esc(o.order_code)}</h3>
        <p class="text-xs text-gray-500 mb-4">${esc(o.restaurant_name)} · ${esc(ORDER_STATUS_VI[o.status] || o.status)}</p>
        <div class="space-y-2 border-y border-gray-100 py-3 text-xs">
          ${(o.items || [])
          .map(
            (it) =>
              `<div class="flex justify-between"><span>${it.quantity}x <strong>${esc(it.item_name)}</strong></span><span>${fmtPrice(it.subtotal)}</span></div>`
          )
          .join('')}
        </div>
        <div class="mt-3 space-y-1 text-xs">
          <div class="flex justify-between"><span>Tạm tính</span><span>${fmtPrice(o.subtotal)}</span></div>
          <div class="flex justify-between"><span>Phí ship</span><span>${fmtPrice(o.delivery_fee)}</span></div>
          <div class="flex justify-between"><span>Phí dịch vụ</span><span>${fmtPrice(o.service_fee)}</span></div>
          ${o.discount_amount ? `<div class="flex justify-between text-emerald-600"><span>Giảm giá</span><span>-${fmtPrice(o.discount_amount)}</span></div>` : ''}
          ${o.shipping_discount ? `<div class="flex justify-between text-emerald-600"><span>Giảm phí ship</span><span>-${fmtPrice(o.shipping_discount)}</span></div>` : ''}
          <div class="flex justify-between text-base font-black pt-2 border-t"><span>Tổng cộng</span><span class="text-cica">${fmtPrice(o.total_amount)}</span></div>
        </div>`
      );
      modal.classList.remove('hidden');
    })
  );

  main.querySelectorAll('.btn-cancel-order').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/orders/${b.dataset.cancelOrder}/cancel`, { method: 'POST' });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderOrdersView();
    })
  );
}

// ============================================================
// VIEW 5: FAVORITES (Nhà hàng yêu thích)
// ============================================================
async function renderFavoritesView() {
  const main = document.getElementById('app-main');
  if (!state.user) {
    setSafeHtml(
      main,
      `<div class="bg-white rounded-2xl p-10 text-center"><p class="text-sm text-gray-500 mb-4">Vui lòng đăng nhập để xem nhà hàng yêu thích.</p><button id="fav-login-btn" class="px-5 py-2.5 bg-cica text-white font-bold rounded-xl text-sm">Đăng nhập</button></div>`
    );
    document.getElementById('fav-login-btn').addEventListener('click', () => openAuthModal('login'));
    return;
  }

  const { ok, data } = await api('/api/user/favorites');
  const favs = ok ? data.data || [] : [];

  setSafeHtml(
    main,
    `
    <h1 class="text-2xl font-black mb-5"><i class="fas fa-heart text-cica mr-2"></i>Nhà hàng yêu thích (${favs.length})</h1>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
      ${favs.length === 0
      ? '<div class="col-span-full bg-white rounded-2xl p-10 text-center text-gray-400">Bạn chưa lưu nhà hàng yêu thích nào.</div>'
      : favs
        .map(
          (r) => `
          <div class="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-xs flex flex-col">
            <img data-open-rest="${r.id}" src="${esc(r.image)}" alt="${esc(r.name)}" class="rest-open h-40 w-full object-cover cursor-pointer">
            <div class="p-4 flex-1 flex flex-col">
              <h3 data-open-rest="${r.id}" class="rest-open font-bold text-sm cursor-pointer hover:text-cica">${esc(r.name)}</h3>
              <p class="text-xs text-gray-500 mt-1 line-clamp-1">${esc(r.address)}</p>
              <div class="mt-auto pt-3 flex items-center justify-between">
                <span class="text-xs font-bold text-amber-500">★ ${esc(r.rating)}</span>
                <button data-unfav="${r.id}" class="btn-unfav text-xs text-red-600 font-bold hover:underline">Bỏ thích</button>
              </div>
            </div>
          </div>`
        )
        .join('')
    }
    </div>
  `
  );

  main.querySelectorAll('.rest-open').forEach((el) =>
    el.addEventListener('click', () => navigate('restaurant', Number(el.dataset.openRest)))
  );
  main.querySelectorAll('.btn-unfav').forEach((b) =>
    b.addEventListener('click', async () => {
      await api(`/api/restaurants/${b.dataset.unfav}/favorite`, { method: 'POST' });
      renderFavoritesView();
    })
  );
}

// ============================================================
// VIEW 6: VOUCHERS (Ví của tôi + Săn Voucher)
// ============================================================
async function renderVouchersView() {
  const main = document.getElementById('app-main');
  const [allRes, myRes] = await Promise.all([
    api('/api/vouchers'),
    state.user ? api('/api/user/vouchers') : Promise.resolve({ ok: false, data: { data: [] } }),
  ]);

  const allVouchers = allRes.ok ? allRes.data.data || [] : [];
  const myVouchers = myRes.ok ? myRes.data.data || [] : [];
  const activeTab = state.user ? state.voucherTab : 'discover';

  setSafeHtml(
    main,
    `
    <div class="flex flex-wrap items-center justify-between gap-4 mb-5">
      <h1 class="text-2xl font-black"><i class="fas fa-ticket text-cica mr-2"></i>Ví &amp; Kho Voucher</h1>
      <div class="flex gap-2 text-xs font-bold">
        <button data-vtab="wallet" class="vtab-btn px-4 py-2 rounded-xl ${activeTab === 'wallet' ? 'bg-cica text-white' : 'bg-white border'}">Ví của tôi (${myVouchers.length})</button>
        <button data-vtab="discover" class="vtab-btn px-4 py-2 rounded-xl ${activeTab === 'discover' ? 'bg-cica text-white' : 'bg-white border'}">Săn Voucher (${allVouchers.length})</button>
      </div>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      ${activeTab === 'wallet'
      ? myVouchers.length === 0
        ? '<div class="col-span-full bg-white rounded-2xl p-10 text-center text-gray-400">Ví voucher đang trống. Chuyển sang "Săn Voucher" để lưu mã!</div>'
        : myVouchers
          .map(
            (v) => `
              <div class="bg-white rounded-2xl p-4 border border-dashed ${v.is_used ? 'border-gray-200 opacity-60' : 'border-red-300'} flex items-center justify-between gap-3">
                <div>
                  <span class="text-xs font-black bg-red-50 text-cica px-2.5 py-1 rounded-lg">${esc(v.code)}</span>
                  <h3 class="font-bold text-sm mt-2">${esc(v.name)}</h3>
                  <div class="text-[11px] text-gray-500">Đơn tối thiểu: ${fmtPrice(v.min_order)}</div>
                </div>
                <span class="text-xs font-bold px-2.5 py-1 rounded-lg ${v.is_used ? 'bg-gray-100 text-gray-500' : 'bg-emerald-50 text-emerald-700'}">
                  ${v.is_used ? 'Đã dùng' : 'Sẵn sàng'}
                </span>
              </div>`
          )
          .join('')
      : allVouchers
        .map(
          (v) => `
            <div class="bg-white rounded-2xl p-4 border border-dashed border-red-200 flex items-center justify-between gap-3 shadow-xs">
              <div>
                <span class="text-xs font-black bg-red-50 text-cica px-2.5 py-1 rounded-lg">${esc(v.code)}</span>
                <h3 class="font-bold text-sm mt-2">${esc(v.name)}</h3>
                <p class="text-xs text-gray-500 mt-0.5">${esc(v.description || '')}</p>
                <div class="text-[11px] text-gray-400 mt-1">Đơn tối thiểu: ${fmtPrice(v.min_order)}</div>
              </div>
              <button data-save-v="${v.id}" class="btn-save-v px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 ${v.is_saved ? 'bg-gray-100 text-gray-500' : 'bg-cica text-white'}">
                ${v.is_saved ? 'Đã lưu' : 'Lưu vào ví'}
              </button>
            </div>`
        )
        .join('')
    }
    </div>
  `
  );

  main.querySelectorAll('.vtab-btn').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.vtab === 'wallet' && !state.user) return openAuthModal('login');
      state.voucherTab = b.dataset.vtab;
      renderVouchersView();
    })
  );
  main.querySelectorAll('.btn-save-v').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!state.user) return openAuthModal('login');
      const res = await api('/api/vouchers/save', {
        method: 'POST',
        body: JSON.stringify({ voucher_id: Number(b.dataset.saveV) }),
      });
      toast(res.data.message, res.ok ? 'success' : 'warning');
      if (res.ok) renderVouchersView();
    })
  );
}

// ============================================================
// VIEW 7: PROFILE (Info + Avatar Upload + Password + OWASP #7 Encrypted PII)
// ============================================================
async function renderProfileView() {
  const main = document.getElementById('app-main');
  if (!state.user) return navigate('home');

  const { data } = await api('/api/user/profile');
  const u = data.data || state.user;

  setSafeHtml(
    main,
    `
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 fade-in">
      <!-- Basic Info & Avatar -->
      <div class="bg-white rounded-2xl p-6 border border-gray-100 shadow-xs space-y-4">
        <h2 class="text-lg font-black"><i class="fas fa-user text-cica mr-2"></i>Hồ sơ cá nhân</h2>
        <div class="flex items-center gap-4">
          <img id="profile-avatar-img" src="${u.avatar && u.avatar.startsWith('/') ? esc(u.avatar) : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=120&q=80'}" class="w-16 h-16 rounded-full object-cover border">
          <div>
            <input id="input-avatar-file" type="file" accept="image/*" class="text-xs">
            <button id="btn-upload-avatar" class="mt-1 px-3 py-1 bg-gray-900 text-white text-xs font-bold rounded-lg">Cập nhật Avatar</button>
          </div>
        </div>
        <form id="form-profile" class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">Email</label>
            <input type="text" disabled value="${esc(u.email)}" class="w-full px-3.5 py-2 bg-gray-100 rounded-xl text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">Họ tên</label>
            <input name="full_name" required value="${esc(u.full_name)}" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">Số điện thoại</label>
            <input name="phone" value="${esc(u.phone || '')}" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">Tỉnh / Thành phố</label>
            <select name="province" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
              ${state.provinces.map((p) => `<option value="${esc(p)}" ${u.province === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">Địa chỉ</label>
            <input name="address" value="${esc(u.address || '')}" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
          </div>
          <button type="submit" class="px-5 py-2.5 bg-cica text-white font-bold rounded-xl text-sm">Lưu thông tin</button>
        </form>
      </div>

      <div class="space-y-6">
        <!-- OWASP #7: Encrypted CCCD / Payment Card -->
        <div class="bg-white rounded-2xl p-6 border border-gray-100 shadow-xs space-y-3">
          <h2 class="text-base font-black"><i class="fas fa-credit-card text-cica mr-2"></i>Thông tin thanh toán &amp; Định danh (Mã hóa AES-256-GCM)</h2>
          <div class="text-xs text-gray-500">
            CCCD đã lưu: <strong>${esc(u.id_card_masked || 'Chưa cập nhật')}</strong> ·
            Thẻ thanh toán: <strong>${esc(u.payment_card_masked || 'Chưa cập nhật')}</strong>
          </div>
          <form id="form-sensitive" class="space-y-2.5">
            <input name="id_card" placeholder="Số CCCD/CMND (9-12 số)" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
            <input name="payment_card" placeholder="Số thẻ thanh toán (12-19 số)" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
            <button type="submit" class="px-4 py-2 bg-gray-900 text-white text-xs font-bold rounded-xl">Mã hóa &amp; Lưu an toàn</button>
          </form>
        </div>

        <!-- Change Password -->
        <div class="bg-white rounded-2xl p-6 border border-gray-100 shadow-xs space-y-3">
          <h2 class="text-base font-black"><i class="fas fa-lock text-cica mr-2"></i>Đổi mật khẩu</h2>
          <form id="form-change-pass" class="space-y-2.5">
            <input name="current_password" type="password" required placeholder="Mật khẩu hiện tại" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
            <input name="new_password" type="password" required placeholder="Mật khẩu mới (≥8 ký tự, chữ + số)" class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm">
            <button type="submit" class="px-4 py-2 bg-cica text-white text-xs font-bold rounded-xl">Đổi mật khẩu</button>
          </form>
        </div>
      </div>
    </div>
  `
  );

  document.getElementById('btn-upload-avatar').addEventListener('click', async () => {
    const file = document.getElementById('input-avatar-file').files[0];
    if (!file) return toast('Vui lòng chọn ảnh!', 'warning');
    const fd = new FormData();
    fd.append('image', file);
    const up = await api('/api/upload?folder=avatars', { method: 'POST', body: fd });
    if (!up.ok) return toast(up.data.message, 'error');
    const prof = await api('/api/user/profile', {
      method: 'PUT',
      body: JSON.stringify({
        full_name: u.full_name,
        phone: u.phone || '',
        address: u.address || '',
        province: u.province || 'TP. Hồ Chí Minh',
        avatar: up.data.url,
      }),
    });
    toast(prof.ok ? 'Cập nhật avatar thành công!' : prof.data.message, prof.ok ? 'success' : 'error');
    if (prof.ok) renderProfileView();
  });

  document.getElementById('form-profile').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('/api/user/profile', {
      method: 'PUT',
      body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) {
      state.user = res.data.data;
      renderAuthHeader();
    }
  });

  document.getElementById('form-sensitive').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('/api/user/sensitive-info', {
      method: 'PUT',
      body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) renderProfileView();
  });

  document.getElementById('form-change-pass').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('/api/user/password', {
      method: 'PUT',
      body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) e.target.reset();
  });
}

// ============================================================
// VIEW 8: MERCHANT PORTAL (Full 5 Tabs matching original PHP merchant/)
// ============================================================
async function renderMerchantView() {
  const main = document.getElementById('app-main');
  const dash = await api('/api/merchant/dashboard');
  if (!dash.ok) {
    setSafeHtml(main, `<div class="bg-red-50 text-red-700 p-6 rounded-2xl text-sm font-bold">${esc(dash.data.message)}</div>`);
    return;
  }

  const { restaurant, stats } = dash.data;
  const tab = state.merchantTab;

  let merchantMenuItems = [];
  let merchantMenuCats = [];
  let tabContent = '';
  if (tab === 'dashboard') {
    const orders = dash.data.recent_orders || [];
    tabContent = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Tổng đơn</div><div class="text-2xl font-black mt-1">${stats.total_orders || 0}</div></div>
        <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Chờ xác nhận</div><div class="text-2xl font-black text-amber-600 mt-1">${stats.pending_orders || 0}</div></div>
        <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Hoàn thành</div><div class="text-2xl font-black text-emerald-600 mt-1">${stats.completed_orders || 0}</div></div>
        <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Doanh thu</div><div class="text-2xl font-black text-cica mt-1">${fmtPrice(stats.total_revenue)}</div></div>
      </div>
      <div class="bg-white rounded-2xl p-5 border">
        <h2 class="font-black text-sm mb-3">Đơn hàng gần đây</h2>
        <div class="space-y-2">${orders.length === 0 ? '<p class="text-xs text-gray-400">Chưa có đơn hàng.</p>' : orders.map((o) => `<div class="flex justify-between items-center p-3 bg-gray-50 rounded-xl text-xs"><div><strong>${esc(o.order_code)}</strong> · ${esc(o.recipient_name)}</div><div class="font-bold text-cica">${fmtPrice(o.total_amount)} (${esc(ORDER_STATUS_VI[o.status] || o.status)})</div></div>`).join('')}</div>
      </div>`;
  } else if (tab === 'menu') {
    const mRes = await api('/api/merchant/menu');
    merchantMenuCats = mRes.ok ? mRes.data.categories || [] : [];
    merchantMenuItems = mRes.ok ? mRes.data.items || [] : [];
    const cats = merchantMenuCats;
    const items = merchantMenuItems;
    tabContent = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="space-y-4">
          <div class="bg-white p-5 rounded-2xl border space-y-3">
            <h3 class="font-black text-sm">Danh mục thực đơn</h3>
            <form id="form-add-mcat" class="flex gap-2">
              <input name="name" required placeholder="Tên danh mục mới" class="flex-1 px-3 py-1.5 border rounded-xl text-xs">
              <button type="submit" class="px-3 py-1.5 bg-gray-900 text-white text-xs font-bold rounded-xl">Thêm</button>
            </form>
            <div class="space-y-1.5 text-xs">
              ${cats.map((c) => `<div class="flex justify-between items-center bg-gray-50 px-3 py-1.5 rounded-lg"><span>${esc(c.name)}</span><button data-del-cat="${c.id}" class="btn-del-cat text-red-600 font-bold">Xóa</button></div>`).join('')}
            </div>
          </div>

          <div class="bg-white p-5 rounded-2xl border space-y-3">
            <h3 class="font-black text-sm"><i class="fas fa-plus-circle text-cica mr-1"></i>Thêm món ăn mới</h3>
            <form id="form-add-mitem" class="space-y-2.5 text-xs">
              <select name="menu_category_id" class="w-full px-3 py-2 border rounded-xl">
                <option value="">-- Chọn danh mục --</option>
                ${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
              </select>
              <input name="name" required placeholder="Tên món ăn *" class="w-full px-3 py-2 border rounded-xl">
              <input name="price" type="number" required min="1000" placeholder="Giá bán (VND) *" class="w-full px-3 py-2 border rounded-xl">
              <textarea name="description" rows="2" placeholder="Mô tả món" class="w-full px-3 py-2 border rounded-xl"></textarea>
              <div class="space-y-1.5 bg-gray-50 p-2.5 rounded-xl border border-dashed border-gray-300">
                <label class="block font-bold text-gray-600"><i class="fas fa-image text-cica mr-1"></i>Ảnh món ăn (tải từ máy hoặc dán URL)</label>
                <img id="mitem-preview" class="hidden w-full h-32 object-cover rounded-lg border">
                <input id="mitem-image-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="w-full text-xs">
                <input name="image_url" type="url" placeholder="Hoặc dán link ảnh https://..." class="w-full px-2.5 py-1.5 bg-white border rounded-lg text-xs">
              </div>
              <button type="submit" class="w-full py-2 bg-cica text-white font-bold rounded-xl">Thêm món</button>
            </form>
          </div>
        </div>

        <div class="lg:col-span-2 bg-white p-5 rounded-2xl border">
          <h3 class="font-black text-sm mb-3">Danh sách món ăn (${items.length})</h3>
          <input id="quick-item-img-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="hidden">
          <div class="space-y-2.5">
            ${items
        .map(
          (i) => `
              <div class="flex flex-wrap items-center justify-between gap-3 p-3 bg-gray-50 rounded-xl text-xs">
                <div class="flex items-center gap-3 min-w-0">
                  <img src="${esc(i.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=100&q=80')}" class="w-14 h-14 rounded-lg object-cover border shrink-0">
                  <div class="min-w-0">
                    <div class="font-bold text-sm truncate">${esc(i.name)}</div>
                    <div class="text-cica font-bold">${fmtPrice(i.price)}</div>
                    <div class="text-gray-400 truncate max-w-[260px]">${esc(i.description || '')}</div>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button data-img-item="${i.id}" class="btn-img-item px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-lg"><i class="fas fa-camera mr-1"></i>Đổi ảnh</button>
                  <button data-edit-item="${i.id}" class="btn-edit-item px-2.5 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 font-bold rounded-lg"><i class="fas fa-pen mr-1"></i>Sửa</button>
                  <button data-del-item="${i.id}" class="btn-del-item px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 font-bold rounded-lg">Xóa</button>
                </div>
              </div>`
        )
        .join('')}
          </div>
        </div>
      </div>`;
  } else if (tab === 'orders') {
    const oRes = await api('/api/merchant/orders');
    const orders = oRes.ok ? oRes.data.data || [] : [];
    const nextMap = {
      pending: ['confirmed', 'Xác nhận'],
      confirmed: ['preparing', 'Chuẩn bị'],
      preparing: ['delivering', 'Giao hàng'],
      delivering: ['completed', 'Hoàn thành'],
    };
    tabContent = `
      <div class="bg-white p-5 rounded-2xl border space-y-3">
        <h3 class="font-black text-sm">Quản lý đơn hàng (${orders.length})</h3>
        ${orders.length === 0 ? '<p class="text-xs text-gray-400">Chưa có đơn hàng nào.</p>' : orders
        .map((o) => {
          const nxt = nextMap[o.status];
          return `
            <div class="flex flex-wrap items-center justify-between gap-3 p-3 bg-gray-50 rounded-xl text-xs">
              <div>
                <strong>${esc(o.order_code)}</strong> · ${esc(o.recipient_name)} (${esc(o.recipient_phone)})
                <div class="text-gray-500">${esc(o.delivery_address)}</div>
              </div>
              <div class="flex items-center gap-2">
                <span class="font-black text-cica">${fmtPrice(o.total_amount)}</span>
                <span class="px-2 py-0.5 bg-white border rounded font-bold">${esc(ORDER_STATUS_VI[o.status] || o.status)}</span>
                ${nxt ? `<button data-ord-id="${o.id}" data-ord-st="${nxt[0]}" class="btn-ord-st px-2.5 py-1 bg-emerald-600 text-white rounded-lg font-bold">${nxt[1]}</button>` : ''}
                ${o.status === 'pending' ? `<button data-ord-id="${o.id}" data-ord-st="cancelled" class="btn-ord-st px-2.5 py-1 bg-red-100 text-red-600 rounded-lg font-bold">Hủy</button>` : ''}
              </div>
            </div>`;
        })
        .join('')}
      </div>`;
  } else if (tab === 'vouchers') {
    const vRes = await api('/api/merchant/vouchers');
    const vouchers = vRes.ok ? vRes.data.data || [] : [];
    tabContent = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div class="bg-white p-5 rounded-2xl border">
          <h3 class="font-black text-sm mb-3">Tạo Voucher mới</h3>
          <form id="form-add-mvoucher" class="space-y-2.5 text-xs">
            <input name="code" required placeholder="Mã (VD: QUANGIAM20)" class="w-full px-3 py-2 border rounded-xl uppercase">
            <input name="name" required placeholder="Tên chương trình" class="w-full px-3 py-2 border rounded-xl">
            <select name="type" class="w-full px-3 py-2 border rounded-xl">
              <option value="percent">Giảm theo %</option>
              <option value="fixed">Giảm tiền cố định (VND)</option>
              <option value="freeship">Freeship</option>
            </select>
            <input name="value" type="number" required min="1" placeholder="Giá trị (% hoặc VND)" class="w-full px-3 py-2 border rounded-xl">
            <input name="max_discount" type="number" placeholder="Giảm tối đa (VND)" class="w-full px-3 py-2 border rounded-xl">
            <input name="min_order" type="number" value="0" placeholder="Đơn tối thiểu" class="w-full px-3 py-2 border rounded-xl">
            <input name="end_date" type="date" required value="2026-12-31" class="w-full px-3 py-2 border rounded-xl">
            <button type="submit" class="w-full py-2 bg-cica text-white font-bold rounded-xl">Tạo Voucher</button>
          </form>
        </div>
        <div class="lg:col-span-2 bg-white p-5 rounded-2xl border space-y-2.5">
          <h3 class="font-black text-sm">Voucher của quán (${vouchers.length})</h3>
          ${vouchers.length === 0 ? '<p class="text-xs text-gray-400">Chưa có voucher riêng.</p>' : vouchers.map((v) => `<div class="flex justify-between items-center p-3 bg-gray-50 rounded-xl text-xs"><div><strong class="text-cica">${esc(v.code)}</strong> — ${esc(v.name)} (HSD: ${esc(String(v.end_date || '').slice(0, 10))})</div><button data-del-voucher="${v.id}" class="btn-del-voucher text-red-600 font-bold">Xóa</button></div>`).join('')}
        </div>
      </div>`;
  } else if (tab === 'settings') {
    tabContent = `
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <!-- Ảnh đại diện & Ảnh bìa nhà hàng -->
        <div class="space-y-4">
          <div class="bg-white p-5 rounded-2xl border space-y-3">
            <h3 class="font-black text-sm"><i class="fas fa-camera text-cica mr-1.5"></i>Ảnh đại diện nhà hàng</h3>
            <img id="merchant-avatar-preview" src="${esc(restaurant.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=400&q=80')}" alt="Avatar nhà hàng" class="w-32 h-32 rounded-2xl object-cover border mx-auto">
            <input id="merchant-avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="w-full text-xs">
            <button id="btn-upload-merchant-avatar" type="button" class="w-full py-2 bg-cica text-white text-xs font-bold rounded-xl">
              <i class="fas fa-upload mr-1"></i>Tải ảnh đại diện lên
            </button>
          </div>

          <div class="bg-white p-5 rounded-2xl border space-y-3">
            <h3 class="font-black text-sm"><i class="fas fa-panorama text-cica mr-1.5"></i>Ảnh bìa nhà hàng</h3>
            <img id="merchant-cover-preview" src="${esc(restaurant.cover_image || restaurant.image || 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=600&q=80')}" alt="Ảnh bìa nhà hàng" class="w-full h-28 rounded-xl object-cover border">
            <input id="merchant-cover-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="w-full text-xs">
            <button id="btn-upload-merchant-cover" type="button" class="w-full py-2 bg-gray-900 text-white text-xs font-bold rounded-xl">
              <i class="fas fa-upload mr-1"></i>Tải ảnh bìa lên
            </button>
          </div>
        </div>

        <!-- Thông tin cơ bản -->
        <div class="lg:col-span-2 bg-white p-6 rounded-2xl border">
          <h3 class="font-black text-base mb-4">Cài đặt thông tin nhà hàng</h3>
          <form id="form-msettings" class="space-y-3 text-sm">
            <input name="name" required value="${esc(restaurant.name)}" placeholder="Tên nhà hàng" class="w-full px-3.5 py-2 border rounded-xl">
            <textarea name="description" rows="2" placeholder="Mô tả" class="w-full px-3.5 py-2 border rounded-xl">${esc(restaurant.description || '')}</textarea>
            <input name="address" required value="${esc(restaurant.address)}" placeholder="Địa chỉ" class="w-full px-3.5 py-2 border rounded-xl">
            <select name="province" class="w-full px-3.5 py-2 border rounded-xl">
              ${state.provinces.map((p) => `<option value="${esc(p)}" ${restaurant.province === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
            <div class="grid grid-cols-2 gap-3">
              <input name="phone" value="${esc(restaurant.phone || '')}" placeholder="SĐT" class="px-3.5 py-2 border rounded-xl">
              <input name="delivery_fee" type="number" value="${restaurant.delivery_fee || 0}" placeholder="Phí ship" class="px-3.5 py-2 border rounded-xl">
              <input name="min_order" type="number" value="${restaurant.min_order || 0}" placeholder="Đơn tối thiểu" class="px-3.5 py-2 border rounded-xl">
              <input name="delivery_time" type="number" value="${restaurant.delivery_time || 30}" placeholder="Thời gian giao (phút)" class="px-3.5 py-2 border rounded-xl">
            </div>
            <button type="submit" class="px-5 py-2.5 bg-cica text-white font-bold rounded-xl">Lưu cài đặt</button>
          </form>
        </div>
      </div>`;
  }

  setSafeHtml(
    main,
    `
    <div class="flex flex-wrap items-center justify-between gap-4 mb-5 fade-in">
      <div class="flex items-center gap-3">
        <img src="${esc(restaurant.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=120&q=80')}" alt="${esc(restaurant.name)}" class="w-12 h-12 rounded-2xl object-cover border shadow-xs">
        <h1 class="text-2xl font-black">Merchant Portal — ${esc(restaurant.name)}</h1>
      </div>
      <button id="btn-toggle-open" class="px-4 py-2 rounded-xl text-xs font-bold ${restaurant.is_open ? 'bg-emerald-600 text-white' : 'bg-gray-300 text-gray-800'}">
        <i class="fas fa-power-off mr-1"></i> ${restaurant.is_open ? 'Đang mở cửa' : 'Đang đóng cửa'}
      </button>
    </div>
    <div class="flex flex-wrap gap-2 mb-6 text-xs font-bold">
      ${[
      ['dashboard', 'Tổng quan'],
      ['menu', 'Thực đơn'],
      ['orders', 'Đơn hàng'],
      ['vouchers', 'Voucher'],
      ['settings', 'Cài đặt'],
    ]
      .map(
        ([k, label]) =>
          `<button data-mtab="${k}" class="mtab-btn px-4 py-2 rounded-xl ${tab === k ? 'bg-cica text-white' : 'bg-white border'}">${label}</button>`
      )
      .join('')}
    </div>
    ${tabContent}
  `
  );

  main.querySelectorAll('.mtab-btn').forEach((b) =>
    b.addEventListener('click', () => {
      state.merchantTab = b.dataset.mtab;
      renderMerchantView();
    })
  );
  document.getElementById('btn-toggle-open').addEventListener('click', async () => {
    const res = await api('/api/merchant/toggle-open', { method: 'PATCH' });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) renderMerchantView();
  });

  const addCatForm = document.getElementById('form-add-mcat');
  if (addCatForm) {
    addCatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('/api/merchant/menu-categories', {
        method: 'POST',
        body: JSON.stringify({ name: new FormData(e.target).get('name') }),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    });
  }
  main.querySelectorAll('.btn-del-cat').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/merchant/menu-categories/${b.dataset.delCat}`, { method: 'DELETE' });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    })
  );

  const addItemForm = document.getElementById('form-add-mitem');
  if (addItemForm) {
    const fileInput = document.getElementById('mitem-image-file');
    const previewImg = document.getElementById('mitem-preview');
    fileInput.addEventListener('change', () => {
      const f = fileInput.files[0];
      if (f) {
        previewImg.src = URL.createObjectURL(f);
        previewImg.classList.remove('hidden');
      } else {
        previewImg.classList.add('hidden');
      }
    });

    addItemForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      let imageUrl = (fd.get('image_url') || '').trim() || null;
      const file = fileInput.files[0];
      if (file) {
        const upFd = new FormData();
        upFd.append('image', file);
        const up = await api('/api/upload?folder=menu_items', { method: 'POST', body: upFd });
        if (!up.ok) return toast(up.data.message, 'error');
        imageUrl = up.data.url;
      }
      const res = await api('/api/merchant/menu', {
        method: 'POST',
        body: JSON.stringify({
          menu_category_id: fd.get('menu_category_id') ? Number(fd.get('menu_category_id')) : null,
          name: fd.get('name'),
          price: Number(fd.get('price')),
          description: fd.get('description'),
          image: imageUrl,
        }),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    });
  }

  // Quick change image on an existing menu item
  const quickImgInput = document.getElementById('quick-item-img-input');
  let targetImgItemId = null;
  if (quickImgInput) {
    quickImgInput.addEventListener('change', async () => {
      const file = quickImgInput.files[0];
      if (!file || !targetImgItemId) return;
      const upFd = new FormData();
      upFd.append('image', file);
      const up = await api('/api/upload?folder=menu_items', { method: 'POST', body: upFd });
      if (!up.ok) return toast(up.data.message, 'error');
      const res = await api(`/api/merchant/menu/${targetImgItemId}/image`, {
        method: 'PATCH',
        body: JSON.stringify({ image: up.data.url }),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      quickImgInput.value = '';
      if (res.ok) renderMerchantView();
    });
  }
  main.querySelectorAll('.btn-img-item').forEach((b) =>
    b.addEventListener('click', () => {
      targetImgItemId = Number(b.dataset.imgItem);
      if (quickImgInput) quickImgInput.click();
    })
  );

  // Full Edit Modal for existing menu item (including image upload)
  main.querySelectorAll('.btn-edit-item').forEach((b) =>
    b.addEventListener('click', () => {
      const item = merchantMenuItems.find((x) => x.id === Number(b.dataset.editItem));
      if (!item) return;
      const modal = document.getElementById('order-detail-modal');
      setSafeHtml(
        document.getElementById('order-detail-content'),
        `
        <h3 class="text-lg font-black mb-3"><i class="fas fa-pen text-cica mr-1.5"></i>Chỉnh sửa món ăn</h3>
        <form id="form-edit-mitem" class="space-y-3 text-xs">
          <select name="menu_category_id" class="w-full px-3 py-2 border rounded-xl">
            <option value="">-- Chọn danh mục --</option>
            ${merchantMenuCats.map((c) => `<option value="${c.id}" ${item.menu_category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          <input name="name" required value="${esc(item.name)}" placeholder="Tên món ăn" class="w-full px-3 py-2 border rounded-xl">
          <input name="price" type="number" required min="1000" value="${item.price}" placeholder="Giá bán" class="w-full px-3 py-2 border rounded-xl">
          <textarea name="description" rows="2" placeholder="Mô tả" class="w-full px-3 py-2 border rounded-xl">${esc(item.description || '')}</textarea>
          <div class="bg-gray-50 p-3 rounded-xl border space-y-2">
            <img id="edit-mitem-preview" src="${esc(item.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=200&q=80')}" class="w-full h-32 object-cover rounded-lg border">
            <input id="edit-mitem-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" class="w-full text-xs">
          </div>
          <button type="submit" class="w-full py-2.5 bg-cica text-white font-bold rounded-xl text-sm">Lưu thay đổi</button>
        </form>`
      );
      modal.classList.remove('hidden');

      const editFile = document.getElementById('edit-mitem-file');
      const editPrev = document.getElementById('edit-mitem-preview');
      editFile.addEventListener('change', () => {
        if (editFile.files[0]) editPrev.src = URL.createObjectURL(editFile.files[0]);
      });

      document.getElementById('form-edit-mitem').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        let imageUrl = item.image || null;
        if (editFile.files[0]) {
          const upFd = new FormData();
          upFd.append('image', editFile.files[0]);
          const up = await api('/api/upload?folder=menu_items', { method: 'POST', body: upFd });
          if (!up.ok) return toast(up.data.message, 'error');
          imageUrl = up.data.url;
        }
        const res = await api(`/api/merchant/menu/${item.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            menu_category_id: fd.get('menu_category_id') ? Number(fd.get('menu_category_id')) : null,
            name: fd.get('name'),
            price: Number(fd.get('price')),
            description: fd.get('description'),
            image: imageUrl,
          }),
        });
        toast(res.data.message, res.ok ? 'success' : 'error');
        if (res.ok) {
          modal.classList.add('hidden');
          renderMerchantView();
        }
      });
    })
  );

  main.querySelectorAll('.btn-del-item').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/merchant/menu/${b.dataset.delItem}`, { method: 'DELETE' });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    })
  );

  main.querySelectorAll('.btn-ord-st').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/merchant/orders/${b.dataset.ordId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: b.dataset.ordSt }),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    })
  );

  const addVForm = document.getElementById('form-add-mvoucher');
  if (addVForm) {
    addVForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const obj = Object.fromEntries(new FormData(e.target).entries());
      if (!obj.max_discount) delete obj.max_discount;
      const res = await api('/api/merchant/vouchers', { method: 'POST', body: JSON.stringify(obj) });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    });
  }
  main.querySelectorAll('.btn-del-voucher').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/merchant/vouchers/${b.dataset.delVoucher}`, { method: 'DELETE' });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    })
  );

  // Merchant Avatar & Cover Image Uploads
  const btnUpAvatar = document.getElementById('btn-upload-merchant-avatar');
  if (btnUpAvatar) {
    const avatarFile = document.getElementById('merchant-avatar-file');
    const avatarPrev = document.getElementById('merchant-avatar-preview');
    avatarFile.addEventListener('change', () => {
      if (avatarFile.files[0]) avatarPrev.src = URL.createObjectURL(avatarFile.files[0]);
    });
    btnUpAvatar.addEventListener('click', async () => {
      const file = avatarFile.files[0];
      if (!file) return toast('Vui lòng chọn ảnh đại diện nhà hàng!', 'warning');
      const fd = new FormData();
      fd.append('image', file);
      const up = await api('/api/upload?folder=restaurants', { method: 'POST', body: fd });
      if (!up.ok) return toast(up.data.message, 'error');
      const save = await api('/api/merchant/images', {
        method: 'PATCH',
        body: JSON.stringify({ image: up.data.url }),
      });
      toast(save.data.message, save.ok ? 'success' : 'error');
      if (save.ok) renderMerchantView();
    });
  }

  const btnUpCover = document.getElementById('btn-upload-merchant-cover');
  if (btnUpCover) {
    const coverFile = document.getElementById('merchant-cover-file');
    const coverPrev = document.getElementById('merchant-cover-preview');
    coverFile.addEventListener('change', () => {
      if (coverFile.files[0]) coverPrev.src = URL.createObjectURL(coverFile.files[0]);
    });
    btnUpCover.addEventListener('click', async () => {
      const file = coverFile.files[0];
      if (!file) return toast('Vui lòng chọn ảnh bìa nhà hàng!', 'warning');
      const fd = new FormData();
      fd.append('image', file);
      const up = await api('/api/upload?folder=restaurants', { method: 'POST', body: fd });
      if (!up.ok) return toast(up.data.message, 'error');
      const save = await api('/api/merchant/images', {
        method: 'PATCH',
        body: JSON.stringify({ cover_image: up.data.url }),
      });
      toast(save.data.message, save.ok ? 'success' : 'error');
      if (save.ok) renderMerchantView();
    });
  }

  const setForm = document.getElementById('form-msettings');
  if (setForm) {
    setForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await api('/api/merchant/settings', {
        method: 'PUT',
        body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
      });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderMerchantView();
    });
  }
}

// ============================================================
// VIEW 9: ADMIN DASHBOARD (OWASP #8 Strict /api/admin RBAC)
// ============================================================
async function renderAdminView() {
  const main = document.getElementById('app-main');
  const [dashRes, usersRes] = await Promise.all([
    api('/api/admin/dashboard'),
    api('/api/admin/users'),
  ]);
  if (!dashRes.ok) {
    setSafeHtml(main, `<div class="bg-red-50 text-red-700 p-6 rounded-2xl text-sm font-bold">${esc(dashRes.data.message)}</div>`);
    return;
  }

  const s = dashRes.data.stats;
  const users = usersRes.ok ? usersRes.data.data || [] : [];

  setSafeHtml(
    main,
    `
    <h1 class="text-2xl font-black mb-5"><i class="fas fa-user-shield text-cica mr-2"></i>Quản trị hệ thống (Admin)</h1>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Người dùng</div><div class="text-2xl font-black mt-1">${s.total_users}</div></div>
      <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Nhà hàng</div><div class="text-2xl font-black mt-1">${s.total_restaurants}</div></div>
      <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Tổng đơn hàng</div><div class="text-2xl font-black mt-1">${s.total_orders}</div></div>
      <div class="bg-white p-4 rounded-2xl border"><div class="text-xs text-gray-500">Doanh thu hoàn thành</div><div class="text-2xl font-black text-cica mt-1">${fmtPrice(s.total_revenue)}</div></div>
    </div>
    <div class="bg-white rounded-2xl p-5 border overflow-x-auto">
      <h2 class="font-black text-sm mb-3">Quản lý tài khoản người dùng</h2>
      <table class="w-full text-left text-xs border-collapse">
        <thead><tr class="border-b text-gray-500"><th class="py-2 pr-3">ID</th><th class="py-2 pr-3">Họ tên</th><th class="py-2 pr-3">Email</th><th class="py-2 pr-3">Vai trò</th><th class="py-2 pr-3">Trạng thái</th><th class="py-2">Thao tác</th></tr></thead>
        <tbody>
          ${users
      .map(
        (u) => `
            <tr class="border-b border-gray-100">
              <td class="py-2 pr-3">#${u.id}</td>
              <td class="py-2 pr-3 font-bold">${esc(u.full_name)}</td>
              <td class="py-2 pr-3">${esc(u.email)}</td>
              <td class="py-2 pr-3 uppercase font-bold">${esc(u.role)}</td>
              <td class="py-2 pr-3">${u.is_active ? '<span class="text-emerald-600 font-bold">Hoạt động</span>' : '<span class="text-red-600 font-bold">Đã khóa</span>'}</td>
              <td class="py-2">${u.id !== state.user?.id ? `<button data-toggle-user="${u.id}" class="btn-toggle-u px-2.5 py-1 rounded bg-gray-100 hover:bg-gray-200 font-bold">${u.is_active ? 'Khóa' : 'Mở khóa'}</button>` : '-'}</td>
            </tr>`
      )
      .join('')}
        </tbody>
      </table>
    </div>
  `
  );

  main.querySelectorAll('.btn-toggle-u').forEach((b) =>
    b.addEventListener('click', async () => {
      const res = await api(`/api/admin/users/${b.dataset.toggleUser}/toggle-active`, { method: 'PATCH' });
      toast(res.data.message, res.ok ? 'success' : 'error');
      if (res.ok) renderAdminView();
    })
  );
}

// ============================================================
// AUTH MODAL & BOOTSTRAP
// ============================================================
function openAuthModal(tab = 'login') {
  document.getElementById('auth-modal').classList.remove('hidden');
  switchAuthTab(tab);
}
function closeAuthModal() {
  document.getElementById('auth-modal').classList.add('hidden');
}
function switchAuthTab(tab) {
  ['login', 'register', 'forgot'].forEach((t) => {
    document.getElementById(`tab-${t}`).className = t === tab ? 'pb-2.5 tab-active' : 'pb-2.5 text-gray-500';
  });
  document.getElementById('form-login').classList.toggle('hidden', tab !== 'login');
  document.getElementById('form-register').classList.toggle('hidden', tab !== 'register');
  document.getElementById('form-forgot-wrap').classList.toggle('hidden', tab !== 'forgot');
}

document.addEventListener('DOMContentLoaded', async () => {
  const devBox = document.getElementById('dev-test-accounts-box');
  if (devBox && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    devBox.classList.remove('hidden');
  }

  await ensureCsrfToken();
  await loadProvinces();

  document.getElementById('header-province').addEventListener('change', (e) => {
    state.filters.province = e.target.value;
    if (state.view === 'home') renderHomeView();
    else navigate('home');
  });

  document.querySelectorAll('[data-nav]').forEach((btn) =>
    btn.addEventListener('click', () => navigate(btn.dataset.nav))
  );

  document.getElementById('btn-open-login').addEventListener('click', () => openAuthModal('login'));
  document.getElementById('btn-open-register').addEventListener('click', () => openAuthModal('register'));
  document.getElementById('btn-close-auth').addEventListener('click', closeAuthModal);
  document.getElementById('btn-close-order-detail').addEventListener('click', () =>
    document.getElementById('order-detail-modal').classList.add('hidden')
  );
  document.getElementById('tab-login').addEventListener('click', () => switchAuthTab('login'));
  document.getElementById('tab-register').addEventListener('click', () => switchAuthTab('register'));
  document.getElementById('tab-forgot').addEventListener('click', () => switchAuthTab('forgot'));

  document.getElementById('btn-open-cart').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.remove('hidden');
    renderCartDrawer();
  });
  document.getElementById('btn-close-cart').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.add('hidden');
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    clearSession();
    toast('Đã đăng xuất và thu hồi phiên đăng nhập.', 'info');
    navigate('home');
  });

  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ account: fd.get('account'), password: fd.get('password') }),
    });
    if (!res.ok) return toast(res.data.message, 'error');
    setSessionToken(res.data.accessToken);
    state.user = res.data.user;
    renderAuthHeader();
    closeAuthModal();
    toast(`Chào mừng ${state.user.full_name}!`, 'success');
    navigate(state.view);
  });

  document.getElementById('form-register').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
    });
    if (!res.ok) return toast(res.data.message, 'error');
    setSessionToken(res.data.accessToken);
    state.user = res.data.user;
    renderAuthHeader();
    closeAuthModal();
    toast('Đăng ký thành công!', 'success');
    navigate('home');
  });

  document.getElementById('form-forgot').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = new FormData(e.target).get('email');
    const res = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.data.dev_reset_token) {
      const box = document.getElementById('forgot-token-box');
      box.classList.remove('hidden');
      setSafeHtml(box, `<strong>Mã xác nhận (hiệu lực 15p):</strong><br><code>${esc(res.data.dev_reset_token)}</code>`);
      const resetForm = document.getElementById('form-reset');
      resetForm.querySelector('[name="email"]').value = email;
      resetForm.querySelector('[name="token"]').value = res.data.dev_reset_token;
    }
  });

  document.getElementById('form-reset').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())),
    });
    toast(res.data.message, res.ok ? 'success' : 'error');
    if (res.ok) switchAuthTab('login');
  });

  updateCartBadge();
  await restoreSession();

  // Handle VNPay Sandbox browser return callback (?vnpay_status=success|failed&order_code=...)
  const urlParams = new URLSearchParams(window.location.search);
  const vnpStatus = urlParams.get('vnpay_status');
  const vnpOrderCode = urlParams.get('order_code');
  if (vnpStatus) {
    window.history.replaceState({}, '', '/');
    if (vnpStatus === 'success') {
      toast(`Thanh toán VNPay thành công cho đơn ${vnpOrderCode || ''}!`, 'success');
    } else {
      toast(`Thanh toán VNPay chưa hoàn tất (mã: ${urlParams.get('code') || '99'}).`, 'warning');
    }
    if (state.user) return navigate('orders');
  }

  navigate('home');
});
