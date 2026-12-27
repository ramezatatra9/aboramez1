/* =====================================================================
   Abu Ramez Admin — Modern UI Controller
   Themes (4 Light Presets) • Accent Colors • Corner Radius • Pinned Favorites
   Unified SVG Icons • Today Summary • Quick Action FAB • Shortcuts (?)
   ===================================================================== */
(function () {
  const THEME_ID_KEY = 'aboramez_admin_theme_id';
  const ACCENT_KEY = 'aboramez_admin_accent';
  const RADIUS_KEY = 'aboramez_admin_radius';
  const SIDEBAR_KEY = 'aboramez_admin_sidebar_collapsed';
  const PINNED_KEY = 'aboramez_pinned_sections';

  const DEFAULT_THEME_ID = 'warm-paper';
  const DEFAULT_ACCENT = 'emerald';

  const THEMES = {
    'warm-paper':     { label: 'عاجي دافئ',   bg: '#f7f5f2', primary: '#059669' },
    'emerald-pos':    { label: 'أخضر زمردي',  bg: '#f3f8f6', primary: '#059669' },
    'executive-blue': { label: 'أزرق تنفيذي', bg: '#f4f7fb', primary: '#2563eb' },
    'royal-indigo':   { label: 'بنفسجي عصري', bg: '#f5f6fb', primary: '#4f46e5' }
  };

  const ACCENTS = ['default', 'emerald', 'blue', 'amber', 'crimson', 'violet'];
  const RADII = ['sharp', 'soft', 'rounded'];

  const NAV_LABELS = {
    'home': 'الرئيسية / اليوم',
    'catalog': 'كتالوج المنتجات',
    'create-invoice': 'فاتورة جديدة',
    'invoices-list': 'سجل الفواتير',
    'receipts': 'سندات القبض والصرف',
    'store-manager': 'إدارة المتجر والطلبات',
    'customers': 'ديون وأرصدة الزبائن',
    'inventory': 'الجرد والمخزون',
    'warranties': 'الكفالات',
    'dashboard': 'الإحصائيات والأرباح',
    'brands-audit': 'أدوات التدقيق (الماركات)',
    'settings': 'الإعدادات'
  };

  // Crisp unified 24x24 outline SVG icons for Android & iOS consistency
  const SVG_ICONS = {
    'home': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6h6v6"/></svg>',
    'catalog': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
    'create-invoice': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="M9 15h6"/></svg>',
    'invoices-list': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>',
    'receipts': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="5" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>',
    'store-manager': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
    'customers': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    'inventory': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/></svg>',
    'warranties': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/></svg>',
    'dashboard': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>',
    'brands-audit': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z"/><path d="M7 7h.01"/></svg>',
    'settings': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
    'more': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>',
    'search': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    'alert': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    'plus': '<svg class="adm-nav-svg" viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg>'
  };

  function getSavedThemeId() {
    try {
      const id = localStorage.getItem(THEME_ID_KEY);
      if (id && THEMES[id]) return id;
      return DEFAULT_THEME_ID;
    } catch (e) {
      return DEFAULT_THEME_ID;
    }
  }

  function getSavedAccent() {
    try {
      const a = localStorage.getItem(ACCENT_KEY);
      return ACCENTS.includes(a) ? a : DEFAULT_ACCENT;
    } catch (e) {
      return DEFAULT_ACCENT;
    }
  }

  function getSavedRadius() {
    try {
      const r = localStorage.getItem(RADIUS_KEY);
      return RADII.includes(r) ? r : 'soft';
    } catch (e) {
      return 'soft';
    }
  }

  function applyThemeId(themeId) {
    const id = THEMES[themeId] ? themeId : DEFAULT_THEME_ID;
    const meta = THEMES[id];

    document.documentElement.setAttribute('data-theme-id', id);
    document.documentElement.removeAttribute('data-theme');

    try {
      localStorage.setItem(THEME_ID_KEY, id);
      localStorage.removeItem('aboramez_admin_theme');
      localStorage.removeItem('aboramez_admin_last_dark_theme');
    } catch (e) {}

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const activeAccent = getSavedAccent();
      const accentColors = {
        emerald: '#059669',
        blue: '#2563eb',
        amber: '#d97706',
        crimson: '#be123c',
        violet: '#7c3aed'
      };
      metaTheme.setAttribute('content', accentColors[activeAccent] || meta.primary);
    }
  }

  function applyAccent(accent) {
    const val = ACCENTS.includes(accent) ? accent : DEFAULT_ACCENT;
    if (val === 'default') {
      document.documentElement.removeAttribute('data-accent');
    } else {
      document.documentElement.setAttribute('data-accent', val);
    }
    try {
      localStorage.setItem(ACCENT_KEY, val);
    } catch (e) {}
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      const accentColors = {
        emerald: '#059669',
        blue: '#2563eb',
        amber: '#d97706',
        crimson: '#be123c',
        violet: '#7c3aed'
      };
      const curTheme = THEMES[getSavedThemeId()] || THEMES[DEFAULT_THEME_ID];
      metaTheme.setAttribute('content', accentColors[val] || curTheme.primary);
    }
  }

  function applyRadius(radius) {
    const val = RADII.includes(radius) ? radius : 'soft';
    document.documentElement.setAttribute('data-radius', val);
    try {
      localStorage.setItem(RADIUS_KEY, val);
    } catch (e) {}
  }

  function toggleAdminTheme() {
    // Dark mode removed — ensure light warm-paper theme remains active
    document.documentElement.removeAttribute('data-theme');
    applyThemeId(getSavedThemeId());
    if (typeof window.syncDisplaySettingsUI === 'function') window.syncDisplaySettingsUI();
  }

  function openAdminSidebarMobile() {
    document.body.classList.add('sidebar-mobile-open');
  }

  function closeAdminSidebarMobile() {
    document.body.classList.remove('sidebar-mobile-open');
  }

  function toggleAdminSidebar() {
    if (window.innerWidth <= 1024) {
      if (document.body.classList.contains('sidebar-mobile-open')) {
        closeAdminSidebarMobile();
      } else {
        openAdminSidebarMobile();
      }
      return;
    }

    const collapsed = document.body.classList.toggle('sidebar-collapsed');
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0');
    } catch (e) {}
  }

  // ─── Unified Inline SVG Icons for Sidebar & Bottom Nav ───
  function enhanceNavIcons() {
    document.querySelectorAll('.app-sidebar .nav-tab-btn[data-tab]').forEach(btn => {
      const tab = btn.getAttribute('data-tab');
      const iconSpan = btn.querySelector('span:first-child');
      if (iconSpan && SVG_ICONS[tab] && !iconSpan.querySelector('svg')) {
        iconSpan.innerHTML = SVG_ICONS[tab];
      }
    });

    const homeBtnIcon = document.querySelector('#tabBtnHomeShortcut span:first-child');
    if (homeBtnIcon && !homeBtnIcon.querySelector('svg')) {
      homeBtnIcon.innerHTML = SVG_ICONS.home;
    }

    document.querySelectorAll('.mobile-bottom-nav .mob-nav-btn').forEach(btn => {
      const tab = btn.getAttribute('data-tab');
      const iconEl = btn.querySelector('.mob-nav-icon');
      if (!iconEl || iconEl.querySelector('svg')) return;
      if (tab && SVG_ICONS[tab]) {
        iconEl.innerHTML = SVG_ICONS[tab];
      } else if (btn.id === 'btnOpenMobMoreSheet') {
        iconEl.innerHTML = SVG_ICONS.more;
      }
    });
  }

  // ─── Pinned Favorites (up to 3 top sections) ───
  function loadPinned() {
    try {
      const raw = localStorage.getItem(PINNED_KEY);
      if (!raw) return ['create-invoice', 'invoices-list', 'customers'];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(k => NAV_LABELS[k]).slice(0, 5) : [];
    } catch (e) {
      return ['create-invoice', 'invoices-list', 'customers'];
    }
  }

  function savePinned(list) {
    try {
      localStorage.setItem(PINNED_KEY, JSON.stringify(list));
    } catch (e) {}
  }

  function togglePinSection(tabKey, ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (!NAV_LABELS[tabKey]) return;
    let list = loadPinned();
    const idx = list.indexOf(tabKey);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      if (list.length >= 4) list.shift();
      list.push(tabKey);
    }
    savePinned(list);
    renderPinnedFavorites();
  }

  function renderPinnedFavorites() {
    const pinned = loadPinned();
    const box = document.getElementById('sidebarFavoritesBox');
    const listEl = document.getElementById('sidebarFavoritesList');
    if (box && listEl) {
      if (pinned.length === 0) {
        box.style.display = 'none';
        listEl.innerHTML = '';
      } else {
        box.style.display = '';
        listEl.innerHTML = pinned.map(key => `
          <button type="button" class="sidebar-fav-item" data-fav-tab="${key}" onclick="switchTab('${key}')">
            <span style="display:inline-flex;align-items:center;">${SVG_ICONS[key] || '⭐'}</span>
            <span class="fav-label">${NAV_LABELS[key] || key}</span>
            <span class="fav-unpin" title="إزالة من المثبتة" onclick="window.togglePinSection('${key}', event)">✕</span>
          </button>
        `).join('');
      }
    }

    // Add / sync star buttons on main sidebar tabs
    document.querySelectorAll('.app-sidebar .nav-tab-btn[data-tab]').forEach(btn => {
      const key = btn.getAttribute('data-tab');
      if (!NAV_LABELS[key]) return;
      let star = btn.querySelector('.nav-pin-star');
      if (!star) {
        star = document.createElement('span');
        star.className = 'nav-pin-star';
        star.setAttribute('role', 'button');
        star.addEventListener('click', (ev) => togglePinSection(key, ev));
        btn.appendChild(star);
      }
      const isPinned = pinned.includes(key);
      star.classList.toggle('pinned', isPinned);
      star.textContent = isPinned ? '★' : '☆';
      star.title = isPinned ? 'إزالة من الأقسام المثبتة' : 'تثبيت في المفضلة أعلى القائمة';
    });
  }

  // ─── Smart Home / Last 24h Summary Strip ───
  function goHomeToday() {
    if (typeof window.switchTab === 'function') window.switchTab('home');
    document.body.classList.remove('adm-hide-today-summary');
  }

  function parseEventMs(val) {
    if (!val) return NaN;
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
      return new Date(`${val.trim()}T12:00:00`).getTime();
    }
    return new Date(val).getTime();
  }

  function updateTodaySummary() {
    const strip = document.getElementById('todaySummaryStrip');
    if (!strip) return;

    const appState = window.state || {};
    const currency = (appState.settings && appState.settings.currency) || 'شيكل';
    const nowMs = Date.now();
    const cutoff24h = nowMs - 24 * 60 * 60 * 1000;
    const stats = appState.lastDashboardStats || null;

    // 1. Last 24 hours sales & count (prefer backend stats.last24h for exact parity)
    let sales24Sum = 0;
    let sales24Count = 0;
    if (stats && stats.last24h) {
      sales24Sum = Number(stats.last24h.salesTotal) || 0;
      sales24Count = Number(stats.last24h.salesCount) || 0;
    } else {
      const invoices = Array.isArray(appState.invoices) ? appState.invoices : [];
      const recentSalesInvoices = invoices.filter(inv => {
        if (!inv || inv.isQuotation || inv.invoiceType === 'quotation') return false;
        const isSale = inv.invoiceType === 'sales' || (!inv.invoiceType && inv.typeCode !== 'H' && inv.typeCode !== 'S' && inv.typeCode !== 'M');
        if (!isSale) return false;
        const ts = parseEventMs(inv.createdAt || inv.date);
        return !Number.isNaN(ts) && ts >= cutoff24h && ts <= nowMs;
      });
      sales24Count = recentSalesInvoices.length;
      sales24Sum = recentSalesInvoices.reduce((acc, inv) => {
        return acc + (Number(inv.summary?.totalAmount ?? inv.totalAmount ?? inv.finalTotal ?? inv.total) || 0);
      }, 0);
    }

    // 2. Pending store orders (from live badge, stats, or state)
    const badgeEl = document.getElementById('adminPendingOrdersBadge');
    const domPending = badgeEl && badgeEl.style.display !== 'none' ? (parseInt(badgeEl.textContent, 10) || 0) : 0;
    const statePending = Array.isArray(appState.storeOrders)
      ? appState.storeOrders.filter(o => o && (o.status === 'pending' || o.status === 'new')).length
      : 0;
    const pendingOrders = Math.max(domPending, statePending, Number(stats?.pendingOrdersCount) || 0);

    // 3. Low stock products (<= 2 and > 0, or out of stock)
    const products = Array.isArray(appState.products) ? appState.products : [];
    const lowStockCount = products.length
      ? products.filter(p => { const s = parseInt(p.stock, 10) || 0; return s > 0 && s <= 2; }).length
      : (Number(stats?.stockHealth?.lowStockCount) || 0);
    const outStockCount = products.length
      ? products.filter(p => (parseInt(p.stock, 10) || 0) <= 0).length
      : (Number(stats?.stockHealth?.outOfStockCount) || 0);

    // 4. Customer debts (excluding suppliers)
    const customers = Array.isArray(appState.customers) ? appState.customers : [];
    let debtorsCount = 0;
    let totalDebt = 0;
    if (customers.length) {
      customers.forEach(c => {
        if (!c || c.isSupplier || c.accountType === 'supplier') return;
        const b = Number(c.shamelBalance !== undefined ? c.shamelBalance : (c.balance ?? c.debt)) || 0;
        if (b > 0) {
          debtorsCount++;
          totalDebt += b;
        }
      });
    } else if (stats && stats.debtsOverview) {
      debtorsCount = Number(stats.debtsOverview.debtorsCount) || 0;
      totalDebt = Number(stats.debtsOverview.totalCustomerDebt) || 0;
    }

    const salesValEl = document.getElementById('todaySalesValue');
    const salesSubEl = document.getElementById('todaySalesSub');
    const ordersValEl = document.getElementById('todayOrdersValue');
    const lowValEl = document.getElementById('todayLowStockValue');
    const lowSubEl = document.getElementById('todayLowStockSub');
    const debtValEl = document.getElementById('todayDebtValue');
    const debtSubEl = document.getElementById('todayDebtSub');

    if (salesValEl) salesValEl.textContent = `${Math.round(sales24Sum).toLocaleString('en-US')} ${currency}`;
    if (salesSubEl) salesSubEl.textContent = `${sales24Count} فاتورة (آخر 24 ساعة)`;
    if (ordersValEl) ordersValEl.textContent = `${pendingOrders} طلب`;
    if (lowValEl) lowValEl.textContent = `${lowStockCount} منخفض`;
    if (lowSubEl) lowSubEl.textContent = `${outStockCount} نفد من المخزون`;
    if (debtValEl) debtValEl.textContent = `${Math.round(totalDebt).toLocaleString('en-US')} ${currency}`;
    if (debtSubEl) debtSubEl.textContent = `${debtorsCount} زبون بذمة`;
  }

  // ─── Mobile Sticky Invoice Summary Bar Sync ───
  function updateMobileInvoiceBar() {
    const qtyEl = document.getElementById('sumTotalQty');
    const amtEl = document.getElementById('sumTotalAmount');
    const mQty = document.getElementById('mobStickyInvQty');
    const mAmt = document.getElementById('mobStickyInvTotal');
    if (mQty && qtyEl) mQty.textContent = qtyEl.textContent || '0 قطعة';
    if (mAmt && amtEl) mAmt.textContent = amtEl.textContent || '0 شيكل';
  }

  function observeInvoiceSummary() {
    const card = document.querySelector('#tab-create-invoice .invoice-summary-card');
    if (!card || !window.MutationObserver) return;
    const obs = new MutationObserver(updateMobileInvoiceBar);
    obs.observe(card, { childList: true, subtree: true, characterData: true });
    updateMobileInvoiceBar();
  }

  // ─── Floating Quick Action FAB (+) & Back-to-Top ───
  function buildFabDOM() {
    if (document.getElementById('admFabContainer')) return;
    const wrap = document.createElement('div');
    wrap.id = 'admFabContainer';
    wrap.className = 'adm-fab-container';
    wrap.innerHTML = `
      <div class="adm-fab-menu" id="admFabMenu">
        <button type="button" class="adm-fab-item" onclick="switchTab('create-invoice');window.toggleAdmFab(false);">
          <span>🧾</span><span>فاتورة جديدة</span>
        </button>
        <button type="button" class="adm-fab-item" onclick="switchTab('receipts');window.toggleAdmFab(false);">
          <span>💰</span><span>سند قبض</span>
        </button>
        <button type="button" class="adm-fab-item" onclick="if(typeof openAddProductModal==='function')openAddProductModal();window.toggleAdmFab(false);">
          <span>📦</span><span>إضافة صنف</span>
        </button>
        <button type="button" class="adm-fab-item" onclick="if(typeof openGlobalSearchModal==='function')openGlobalSearchModal();window.toggleAdmFab(false);">
          <span>🔍</span><span>بحث شامل</span>
        </button>
      </div>
      <button type="button" class="adm-back-top-btn" id="admBackTopBtn" title="العودة للأعلى" aria-label="العودة للأعلى" onclick="window.scrollTo({top:0,behavior:'smooth'})">↑</button>
      <button type="button" class="adm-fab-main" id="admFabMainBtn" title="إجراء سريع" aria-label="إجراء سريع" onclick="window.toggleAdmFab()">+</button>
    `;
    document.body.appendChild(wrap);

    window.addEventListener('scroll', () => {
      const btn = document.getElementById('admBackTopBtn');
      if (btn) btn.classList.toggle('visible', window.scrollY > 360);
    }, { passive: true });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) wrap.classList.remove('open');
    });
  }

  function toggleAdmFab(force) {
    const wrap = document.getElementById('admFabContainer');
    if (!wrap) return;
    if (typeof force === 'boolean') {
      wrap.classList.toggle('open', force);
    } else {
      wrap.classList.toggle('open');
    }
  }

  // ─── Keyboard Shortcuts Guide Modal (?) ───
  function buildShortcutsModal() {
    if (document.getElementById('admShortcutsBackdrop')) return;
    const el = document.createElement('div');
    el.id = 'admShortcutsBackdrop';
    el.className = 'adm-shortcuts-backdrop';
    el.addEventListener('click', (e) => {
      if (e.target === el) closeShortcutsModal();
    });
    el.innerHTML = `
      <div class="adm-shortcuts-modal" role="dialog" aria-modal="true" aria-label="اختصارات لوحة المفاتيح">
        <div class="adm-shortcuts-header">
          <h3>⌨️ اختصارات لوحة المفاتيح</h3>
          <button type="button" class="ds-close-btn" onclick="window.closeShortcutsModal()" aria-label="إغلاق">✕</button>
        </div>
        <div class="adm-shortcut-list">
          <div class="adm-shortcut-row"><span>البحث الشامل في النظام</span><kbd>Ctrl + K</kbd></div>
          <div class="adm-shortcut-row"><span>عرض دليل الاختصارات</span><kbd>?</kbd></div>
          <div class="adm-shortcut-row"><span>إغلاق النوافذ / القوائم</span><kbd>Esc</kbd></div>
          <div class="adm-shortcut-row"><span>فاتورة جديدة</span><kbd>Alt + N</kbd></div>
          <div class="adm-shortcut-row"><span>كتالوج المنتجات</span><kbd>Alt + C</kbd></div>
          <div class="adm-shortcut-row"><span>تخصيص العرض والثيمات</span><kbd>Alt + D</kbd></div>
        </div>
      </div>
    `;
    document.body.appendChild(el);
  }

  function openShortcutsModal() {
    buildShortcutsModal();
    const el = document.getElementById('admShortcutsBackdrop');
    if (el) el.classList.add('open');
  }

  function closeShortcutsModal() {
    const el = document.getElementById('admShortcutsBackdrop');
    if (el) el.classList.remove('open');
  }

  function initAdminModernUI() {
    applyThemeId(getSavedThemeId());
    applyAccent(getSavedAccent());
    applyRadius(getSavedRadius());

    try {
      if (window.innerWidth > 1024 && localStorage.getItem(SIDEBAR_KEY) === '1') {
        document.body.classList.add('sidebar-collapsed');
      }
    } catch (e) {}

    enhanceNavIcons();
    renderPinnedFavorites();
    buildFabDOM();
    observeInvoiceSummary();
    setTimeout(updateTodaySummary, 600);
    setInterval(updateTodaySummary, 15000);

    // Sync active tab attr on body for responsive FAB positioning
    const syncActiveTabAttr = () => {
      const activeSection = document.querySelector('.tab-content.active');
      if (activeSection && activeSection.id) {
        document.body.setAttribute('data-active-tab', activeSection.id.replace(/^tab-/, ''));
      }
    };
    syncActiveTabAttr();
    const mainEl = document.querySelector('main.app-container');
    if (mainEl && window.MutationObserver) {
      new MutationObserver(syncActiveTabAttr).observe(mainEl, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }

    // Auto-close sidebar drawer on mobile/tablet after choosing a section
    const sidebar = document.getElementById('adminSidebar');
    if (sidebar) {
      sidebar.addEventListener('click', function (ev) {
        if (ev.target && ev.target.closest && ev.target.closest('.nav-pin-star')) return;
        const btn = ev.target && ev.target.closest ? ev.target.closest('.nav-tab-btn') : null;
        if (btn && window.innerWidth <= 1024) {
          closeAdminSidebarMobile();
        }
      });
    }

    // Global keyboard shortcuts
    document.addEventListener('keydown', function (ev) {
      const tag = (ev.target && ev.target.tagName || '').toLowerCase();
      const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable);

      if (ev.key === 'Escape') {
        if (document.body.classList.contains('sidebar-mobile-open')) closeAdminSidebarMobile();
        closeShortcutsModal();
        toggleAdmFab(false);
        return;
      }

      if (isTyping) return;

      if (ev.key === '?' || (ev.shiftKey && ev.key === '/')) {
        ev.preventDefault();
        openShortcutsModal();
      } else if (ev.altKey && (ev.key === 'n' || ev.key === 'N')) {
        ev.preventDefault();
        if (typeof window.switchTab === 'function') window.switchTab('create-invoice');
      } else if (ev.altKey && (ev.key === 'c' || ev.key === 'C')) {
        ev.preventDefault();
        if (typeof window.switchTab === 'function') window.switchTab('catalog');
      } else if (ev.altKey && (ev.key === 'd' || ev.key === 'D')) {
        ev.preventDefault();
        if (typeof window.toggleDisplaySettings === 'function') window.toggleDisplaySettings();
      }
    });
  }

  window.ADMIN_THEMES = THEMES;
  window.applyAdminThemeId = applyThemeId;
  window.getAdminThemeId = getSavedThemeId;
  window.applyAdminAccent = applyAccent;
  window.getAdminAccent = getSavedAccent;
  window.applyAdminRadius = applyRadius;
  window.getAdminRadius = getSavedRadius;
  window.toggleAdminTheme = toggleAdminTheme;
  window.toggleAdminSidebar = toggleAdminSidebar;
  window.openAdminSidebarMobile = openAdminSidebarMobile;
  window.closeAdminSidebarMobile = closeAdminSidebarMobile;
  window.togglePinSection = togglePinSection;
  window.renderPinnedFavorites = renderPinnedFavorites;
  window.goHomeToday = goHomeToday;
  window.updateTodaySummary = updateTodaySummary;
  window.updateMobileInvoiceBar = updateMobileInvoiceBar;
  window.toggleAdmFab = toggleAdmFab;
  async function sendAdminTelegramReport(kind, btn) {
    const endpoint = kind === 'checks'
      ? '/api/admin/reports/send-checks-due-telegram'
      : '/api/admin/reports/send-daily-summary-telegram';
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ جاري الإرسال...';
    }
    try {
      const resp = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) {
        throw new Error(data.error || 'تعذر إرسال التقرير إلى تيليجرام');
      }
      if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'تم إرسال التقرير إلى تيليجرام بنجاح', 'success');
      } else {
        alert(data.message || 'تم إرسال التقرير إلى تيليجرام بنجاح');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast(err.message || 'حدث خطأ أثناء الإرسال', 'error');
      } else {
        alert(err.message || 'حدث خطأ أثناء الإرسال');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  window.sendAdminTelegramReport = sendAdminTelegramReport;
  window.openShortcutsModal = openShortcutsModal;
  window.closeShortcutsModal = closeShortcutsModal;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAdminModernUI);
  } else {
    initAdminModernUI();
  }
})();
