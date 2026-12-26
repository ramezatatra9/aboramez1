/* =====================================================================
   Abu Ramez Admin — Display, Themes, Accent, Font, Zoom & Sections
   Persists automatically in localStorage & works immediately
   on Web, PWA, Android APK, and iOS IPA without rebuilding.
   ===================================================================== */
(function () {
  const STORAGE_KEY = 'aboramez_display_prefs_v1';

  const DEFAULT_PREFS = {
    fontScale: 100,           // 80% - 140%
    screenZoom: 100,          // 75% - 125%
    contentWidth: 'standard', // compact | standard | wide | full
    density: 'comfortable',   // compact | comfortable | spacious
    hideBottomNav: false,
    hideTodaySummary: false,
    hideFab: false,
    hiddenSections: []        // array of data-tab keys
  };

  const WIDTH_MAP = {
    compact: '1180px',
    standard: '1520px',
    wide: '1920px',
    full: '100%'
  };

  const THEME_CARDS = [
    { id: 'executive-blue', label: 'الأزرق التنفيذي', bg: '#f4f7fb', primary: '#2563eb' },
    { id: 'emerald-pos',    label: 'الأخضر الزمردي',  bg: '#f3f8f6', primary: '#059669' },
    { id: 'warm-paper',     label: 'العاجي الدافئ',   bg: '#f7f5f2', primary: '#b45309' },
    { id: 'royal-indigo',   label: 'البنفسجي العصري', bg: '#f5f6fb', primary: '#4f46e5' },
    { id: 'midnight-slate', label: 'الليلي العميق',   bg: '#0b1120', primary: '#3b82f6' },
    { id: 'obsidian-gold',  label: 'الفحمي الذهبي',   bg: '#111113', primary: '#d97706' }
  ];

  const ACCENT_OPTIONS = [
    { id: 'default', label: 'لون الثيم الافتراضي', color: '' },
    { id: 'blue',    label: 'أزرق',    color: '#2563eb' },
    { id: 'emerald', label: 'أخضر',    color: '#059669' },
    { id: 'amber',   label: 'كهرماني / ذهبي', color: '#d97706' },
    { id: 'crimson', label: 'عنّابي',  color: '#be123c' },
    { id: 'violet',  label: 'بنفسجي',  color: '#7c3aed' }
  ];

  // Ordered to match the reorganized 4-group sidebar
  const SECTIONS = [
    { key: 'catalog', icon: '📦', label: 'كتالوج المنتجات' },
    { key: 'create-invoice', icon: '🧾', label: 'فاتورة جديدة' },
    { key: 'invoices-list', icon: '📑', label: 'سجل الفواتير' },
    { key: 'receipts', icon: '💰', label: 'سندات القبض والصرف' },
    { key: 'store-manager', icon: '🛍️', label: 'إدارة المتجر والطلبات' },
    { key: 'customers', icon: '👥', label: 'ديون وأرصدة الزبائن' },
    { key: 'inventory', icon: '📋', label: 'الجرد والمخزون' },
    { key: 'warranties', icon: '🛡️', label: 'الكفالات' },
    { key: 'dashboard', icon: '📊', label: 'الإحصائيات والأرباح' },
    { key: 'brands-audit', icon: '🏷️', label: 'أدوات التدقيق (الماركات)' },
    { key: 'settings', icon: '⚙️', label: 'الإعدادات', locked: true }
  ];

  function clamp(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PREFS, hiddenSections: [] };
      const parsed = JSON.parse(raw) || {};
      const validKeys = new Set(SECTIONS.filter(s => !s.locked).map(s => s.key));
      const hidden = Array.isArray(parsed.hiddenSections)
        ? parsed.hiddenSections.filter(k => validKeys.has(k))
        : [];
      return {
        fontScale: clamp(parsed.fontScale, 80, 140, 100),
        screenZoom: clamp(parsed.screenZoom, 75, 125, 100),
        contentWidth: WIDTH_MAP[parsed.contentWidth] ? parsed.contentWidth : 'standard',
        density: ['compact', 'comfortable', 'spacious'].includes(parsed.density) ? parsed.density : 'comfortable',
        hideBottomNav: Boolean(parsed.hideBottomNav),
        hideTodaySummary: Boolean(parsed.hideTodaySummary),
        hideFab: Boolean(parsed.hideFab),
        hiddenSections: Array.from(new Set(hidden))
      };
    } catch (e) {
      return { ...DEFAULT_PREFS, hiddenSections: [] };
    }
  }

  let prefs = loadPrefs();

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function applyPrefs() {
    const root = document.documentElement;
    const body = document.body;

    root.classList.add('adm-prefs-active');
    root.style.setProperty('--adm-root-font-size', ((16 * prefs.fontScale) / 100).toFixed(2) + 'px');
    root.style.setProperty('--adm-content-zoom', (prefs.screenZoom / 100).toFixed(2));
    root.style.setProperty('--adm-content-max-width', WIDTH_MAP[prefs.contentWidth] || '1520px');

    if (!body) return;

    body.classList.remove('adm-density-compact', 'adm-density-comfortable', 'adm-density-spacious');
    body.classList.add('adm-density-' + prefs.density);

    body.classList.toggle('adm-hide-bottom-nav', prefs.hideBottomNav);
    body.classList.toggle('adm-hide-today-summary', prefs.hideTodaySummary);
    body.classList.toggle('adm-hide-fab', prefs.hideFab);

    const hiddenSet = new Set(prefs.hiddenSections);

    document.querySelectorAll('.app-sidebar .nav-tab-btn[data-tab], .mobile-bottom-nav .mob-nav-btn[data-tab]').forEach(btn => {
      const tab = btn.getAttribute('data-tab');
      btn.classList.toggle('adm-section-hidden', hiddenSet.has(tab));
    });

    const moreSheet = document.getElementById('mobMoreSheet');
    if (moreSheet) {
      moreSheet.querySelectorAll('.sheet-item-btn').forEach(btn => {
        const oc = btn.getAttribute('onclick') || '';
        const match = oc.match(/switchTabAndCloseMore\(['"]([^'"]+)['"]\)/);
        if (match) {
          btn.classList.toggle('adm-section-hidden', hiddenSet.has(match[1]));
        }
      });
    }

    const headerStoreBtn = document.querySelector('.header-store-btn');
    if (headerStoreBtn) {
      headerStoreBtn.classList.toggle('adm-section-hidden', hiddenSet.has('store-manager'));
    }

    // Hide empty sidebar group headings
    const nav = document.querySelector('.app-sidebar .sidebar-nav');
    if (nav) {
      const children = Array.from(nav.children);
      let currentLabel = null;
      let hasVisibleInGroup = false;
      children.forEach(el => {
        if (el.classList.contains('sidebar-favorites-box')) return;
        if (el.classList.contains('sidebar-group-label')) {
          if (currentLabel) currentLabel.classList.toggle('adm-section-hidden', !hasVisibleInGroup);
          currentLabel = el;
          hasVisibleInGroup = false;
        } else if (el.classList.contains('nav-tab-btn') && !el.classList.contains('adm-section-hidden')) {
          hasVisibleInGroup = true;
        }
      });
      if (currentLabel) currentLabel.classList.toggle('adm-section-hidden', !hasVisibleInGroup);
    }

    const activeBtn = document.querySelector('.app-sidebar .nav-tab-btn.active');
    if (activeBtn && hiddenSet.has(activeBtn.getAttribute('data-tab')) && typeof window.switchTab === 'function') {
      const fallbackBtn = document.querySelector('.app-sidebar .nav-tab-btn:not(.adm-section-hidden)');
      if (fallbackBtn) {
        const fallbackTab = fallbackBtn.getAttribute('data-tab');
        if (fallbackTab) window.switchTab(fallbackTab);
      }
    }

    syncPanelUI();
  }

  function showMiniToast(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, 'info');
      return;
    }
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const t = document.createElement('div');
    t.className = 'toast info';
    t.textContent = msg;
    container.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  function updatePref(patch) {
    prefs = { ...prefs, ...patch };
    savePrefs();
    applyPrefs();
  }

  function resetPrefs() {
    prefs = { ...DEFAULT_PREFS, hiddenSections: [] };
    savePrefs();
    if (typeof window.applyAdminThemeId === 'function') window.applyAdminThemeId('executive-blue');
    if (typeof window.applyAdminAccent === 'function') window.applyAdminAccent('default');
    if (typeof window.applyAdminRadius === 'function') window.applyAdminRadius('soft');
    applyPrefs();
    showMiniToast('تمت إعادة إعدادات العرض والثيمات للوضع الافتراضي');
  }

  function toggleSection(key, visible) {
    const sec = SECTIONS.find(s => s.key === key);
    if (!sec || sec.locked) return;
    const next = new Set(prefs.hiddenSections);
    if (visible) {
      next.delete(key);
    } else {
      next.add(key);
    }
    updatePref({ hiddenSections: Array.from(next) });
  }

  function showAllSections() {
    updatePref({ hiddenSections: [] });
    showMiniToast('تم إظهار جميع أقسام التطبيق');
  }

  function toggleFullscreenMode() {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(() => {
            showMiniToast('وضع ملء الشاشة غير مدعوم في هذا المتصفح');
          });
        } else {
          showMiniToast('وضع ملء الشاشة غير مدعوم على هذا الجهاز');
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch (e) {
      showMiniToast('تعذر تبديل وضع ملء الشاشة');
    }
  }

  function syncPanelUI() {
    const drawer = document.getElementById('displaySettingsDrawer');
    if (!drawer) return;

    const fontVal = drawer.querySelector('#dsFontValue');
    const fontRange = drawer.querySelector('#dsFontRange');
    if (fontVal) fontVal.textContent = prefs.fontScale + '%';
    if (fontRange) fontRange.value = String(prefs.fontScale);
    drawer.querySelectorAll('[data-ds-font]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.getAttribute('data-ds-font')) === prefs.fontScale);
    });

    const zoomVal = drawer.querySelector('#dsZoomValue');
    const zoomRange = drawer.querySelector('#dsZoomRange');
    if (zoomVal) zoomVal.textContent = prefs.screenZoom + '%';
    if (zoomRange) zoomRange.value = String(prefs.screenZoom);
    drawer.querySelectorAll('[data-ds-zoom]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.getAttribute('data-ds-zoom')) === prefs.screenZoom);
    });

    drawer.querySelectorAll('[data-ds-width]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-width') === prefs.contentWidth);
    });

    drawer.querySelectorAll('[data-ds-density]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-density') === prefs.density);
    });

    // 6 Preset Themes
    const curTheme = typeof window.getAdminThemeId === 'function'
      ? window.getAdminThemeId()
      : (document.documentElement.getAttribute('data-theme-id') || 'executive-blue');
    drawer.querySelectorAll('[data-ds-theme-id]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-theme-id') === curTheme);
    });

    // Accent color
    const curAccent = typeof window.getAdminAccent === 'function'
      ? window.getAdminAccent()
      : (document.documentElement.getAttribute('data-accent') || 'default');
    drawer.querySelectorAll('[data-ds-accent]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-accent') === curAccent);
    });

    // Radius
    const curRadius = typeof window.getAdminRadius === 'function'
      ? window.getAdminRadius()
      : (document.documentElement.getAttribute('data-radius') || 'soft');
    drawer.querySelectorAll('[data-ds-radius]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-radius') === curRadius);
    });

    // Catalog view mode
    let curCatalogView = 'list';
    try {
      curCatalogView = (window.state && window.state.catalogViewMode)
        || localStorage.getItem('aboramez_catalog_view_mode')
        || 'list';
    } catch (e) {}
    drawer.querySelectorAll('[data-ds-catalog-view]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-ds-catalog-view') === curCatalogView);
    });

    const bottomNavToggle = drawer.querySelector('#dsShowBottomNav');
    if (bottomNavToggle) bottomNavToggle.checked = !prefs.hideBottomNav;

    const todayToggle = drawer.querySelector('#dsShowTodaySummary');
    if (todayToggle) todayToggle.checked = !prefs.hideTodaySummary;

    const fabToggle = drawer.querySelector('#dsShowFab');
    if (fabToggle) fabToggle.checked = !prefs.hideFab;

    const sidebarToggle = drawer.querySelector('#dsSidebarBtnText');
    if (sidebarToggle) {
      sidebarToggle.textContent = document.body.classList.contains('sidebar-collapsed')
        ? 'توسيع القائمة الجانبية'
        : 'طي القائمة الجانبية';
    }

    const fsBtnText = drawer.querySelector('#dsFullscreenBtnText');
    if (fsBtnText) {
      fsBtnText.textContent = document.fullscreenElement ? 'إنهاء ملء الشاشة' : 'تفعيل ملء الشاشة';
    }

    const hiddenSet = new Set(prefs.hiddenSections);
    SECTIONS.forEach(s => {
      const cb = drawer.querySelector('#dsSec_' + s.key);
      if (cb) cb.checked = s.locked ? true : !hiddenSet.has(s.key);
    });

    const visibleCount = SECTIONS.length - prefs.hiddenSections.length;
    const countPill = drawer.querySelector('#dsSectionsCount');
    if (countPill) countPill.textContent = `${visibleCount} / ${SECTIONS.length}`;
  }

  function buildDrawerDOM() {
    if (document.getElementById('displaySettingsDrawer')) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'displaySettingsBackdrop';
    backdrop.className = 'display-settings-backdrop';
    backdrop.addEventListener('click', closeDisplaySettings);

    const themesHtml = THEME_CARDS.map(t => `
      <button type="button" class="ds-theme-card" data-ds-theme-id="${t.id}">
        <span class="ds-theme-swatch" style="background:${t.bg}; --swatch-primary:${t.primary};"></span>
        <span>${t.label}</span>
      </button>
    `).join('');

    const accentsHtml = ACCENT_OPTIONS.map(a => `
      <button type="button"
        class="ds-accent-dot ${a.id === 'default' ? 'is-default' : ''}"
        data-ds-accent="${a.id}"
        title="${a.label}"
        aria-label="${a.label}"
        ${a.color ? `style="background:${a.color};"` : ''}></button>
    `).join('');

    const sectionsHtml = SECTIONS.map(s => `
      <label class="ds-toggle-row ${s.locked ? 'locked' : ''}">
        <span class="ds-toggle-info">
          <span>${s.icon}</span>
          <span>${s.label}</span>
          ${s.locked ? '<span class="ds-lock-tag">ثابت</span>' : ''}
        </span>
        <span class="ds-switch">
          <input type="checkbox" id="dsSec_${s.key}" ${s.locked ? 'checked disabled' : 'checked'} data-ds-sec="${s.key}">
          <span class="ds-switch-track"></span>
        </span>
      </label>
    `).join('');

    const drawer = document.createElement('aside');
    drawer.id = 'displaySettingsDrawer';
    drawer.className = 'display-settings-drawer';
    drawer.setAttribute('aria-label', 'إعدادات العرض والثيمات والأقسام');
    drawer.innerHTML = `
      <div class="ds-handle"></div>
      <div class="ds-header">
        <div class="ds-header-title">
          <div class="ds-header-icon">🎛️</div>
          <div>
            <h3>تخصيص العرض والثيمات</h3>
            <p>تحكم فوري بالألوان والخط والشاشة وأقسام لوحة الإدارة</p>
          </div>
        </div>
        <button type="button" class="ds-close-btn" id="dsCloseBtn" aria-label="إغلاق">✕</button>
      </div>

      <div class="ds-body">
        <!-- 6 Preset Themes -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">🎨 الثيمات الجاهزة</span>
          </div>
          <div class="ds-theme-grid">
            ${themesHtml}
          </div>
          <div class="ds-group-header" style="margin-top: 6px; margin-bottom: 6px;">
            <span class="ds-group-title" style="font-size: 12px;">✨ لون التمييز (مستقل)</span>
          </div>
          <div class="ds-accent-row">
            ${accentsHtml}
          </div>
        </div>

        <!-- Corner Radius & Catalog View Mode -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">⬜ استدارة الزوايا</span>
          </div>
          <div class="ds-chip-grid cols-3" style="margin-bottom: 10px;">
            <button type="button" class="ds-chip" data-ds-radius="sharp">حادّ عصري</button>
            <button type="button" class="ds-chip" data-ds-radius="soft">ناعم</button>
            <button type="button" class="ds-chip" data-ds-radius="rounded">دائري</button>
          </div>
          <div class="ds-group-header" style="margin-bottom: 6px;">
            <span class="ds-group-title">🗂️ نمط عرض الكتالوج</span>
          </div>
          <div class="ds-chip-grid cols-3">
            <button type="button" class="ds-chip" data-ds-catalog-view="list">📋 قائمة</button>
            <button type="button" class="ds-chip" data-ds-catalog-view="grid">🔲 شبكة</button>
            <button type="button" class="ds-chip" data-ds-catalog-view="table">📊 جدول</button>
          </div>
        </div>

        <!-- Font Size -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">🔤 حجم الخط</span>
            <span class="ds-value-pill" id="dsFontValue">100%</span>
          </div>
          <div class="ds-slider-row">
            <button type="button" class="ds-step-btn" id="dsFontMinus" aria-label="تصغير الخط">−</button>
            <input type="range" class="ds-range" id="dsFontRange" min="80" max="140" step="5" value="100">
            <button type="button" class="ds-step-btn" id="dsFontPlus" aria-label="تكبير الخط">+</button>
          </div>
          <div class="ds-chip-grid">
            <button type="button" class="ds-chip" data-ds-font="85">صغير</button>
            <button type="button" class="ds-chip" data-ds-font="100">عادي</button>
            <button type="button" class="ds-chip" data-ds-font="115">كبير</button>
            <button type="button" class="ds-chip" data-ds-font="130">أكبر</button>
          </div>
        </div>

        <!-- Screen Zoom -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">🔍 حجم الشاشة (Zoom)</span>
            <span class="ds-value-pill" id="dsZoomValue">100%</span>
          </div>
          <div class="ds-slider-row">
            <button type="button" class="ds-step-btn" id="dsZoomMinus" aria-label="تصغير الشاشة">−</button>
            <input type="range" class="ds-range" id="dsZoomRange" min="75" max="125" step="5" value="100">
            <button type="button" class="ds-step-btn" id="dsZoomPlus" aria-label="تكبير الشاشة">+</button>
          </div>
          <div class="ds-chip-grid">
            <button type="button" class="ds-chip" data-ds-zoom="80">80%</button>
            <button type="button" class="ds-chip" data-ds-zoom="90">90%</button>
            <button type="button" class="ds-chip" data-ds-zoom="100">100%</button>
            <button type="button" class="ds-chip" data-ds-zoom="115">115%</button>
          </div>
        </div>

        <!-- Content Width -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">📐 عرض الصفحة</span>
          </div>
          <div class="ds-chip-grid">
            <button type="button" class="ds-chip" data-ds-width="compact">مضغوط</button>
            <button type="button" class="ds-chip" data-ds-width="standard">قياسي</button>
            <button type="button" class="ds-chip" data-ds-width="wide">عريض</button>
            <button type="button" class="ds-chip" data-ds-width="full">ملء</button>
          </div>
        </div>

        <!-- Density -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">📏 كثافة العرض والمسافات</span>
          </div>
          <div class="ds-chip-grid cols-3">
            <button type="button" class="ds-chip" data-ds-density="compact">مضغوط</button>
            <button type="button" class="ds-chip" data-ds-density="comfortable">مريح</button>
            <button type="button" class="ds-chip" data-ds-density="spacious">واسع</button>
          </div>
        </div>

        <!-- Layout Quick Controls -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">⚙️ التخطيط والأدوات السريعة</span>
          </div>
          <div class="ds-action-row" style="margin-bottom: 8px;">
            <button type="button" class="ds-action-btn" id="dsSidebarBtn">
              <span>⇄</span>
              <span id="dsSidebarBtnText">طي القائمة الجانبية</span>
            </button>
            <button type="button" class="ds-action-btn" id="dsFullscreenBtn">
              <span>⛶</span>
              <span id="dsFullscreenBtnText">تفعيل ملء الشاشة</span>
            </button>
          </div>
          <div class="ds-toggle-list">
            <label class="ds-toggle-row">
              <span class="ds-toggle-info">
                <span>⚡</span>
                <span>إظهار شريط ملخص اليوم السريع</span>
              </span>
              <span class="ds-switch">
                <input type="checkbox" id="dsShowTodaySummary" checked>
                <span class="ds-switch-track"></span>
              </span>
            </label>
            <label class="ds-toggle-row">
              <span class="ds-toggle-info">
                <span>➕</span>
                <span>إظهار زر الإجراء السريع العائم (+)</span>
              </span>
              <span class="ds-switch">
                <input type="checkbox" id="dsShowFab" checked>
                <span class="ds-switch-track"></span>
              </span>
            </label>
            <label class="ds-toggle-row">
              <span class="ds-toggle-info">
                <span>📱</span>
                <span>إظهار الشريط السفلي على الجوال</span>
              </span>
              <span class="ds-switch">
                <input type="checkbox" id="dsShowBottomNav" checked>
                <span class="ds-switch-track"></span>
              </span>
            </label>
          </div>
          <button type="button" class="ds-action-btn" id="dsShortcutsBtn" style="width:100%; margin-top:8px;">
            <span>⌨️</span>
            <span>دليل اختصارات لوحة المفاتيح (?)</span>
          </button>
        </div>

        <!-- Sections Visibility -->
        <div class="ds-group">
          <div class="ds-group-header">
            <span class="ds-group-title">🧩 أقسام التطبيق الظاهرة</span>
            <div style="display:flex; align-items:center; gap:6px;">
              <button type="button" class="ds-mini-link" id="dsShowAllSections">إظهار الكل</button>
              <span class="ds-value-pill" id="dsSectionsCount">11 / 11</span>
            </div>
          </div>
          <div class="ds-toggle-list">
            ${sectionsHtml}
          </div>
        </div>

        <p class="ds-note">تُحفظ جميع التعديلات تلقائياً على هذا الجهاز ولا تؤثر على الطباعة أو الـ PDF أو متجر الزبائن العام.</p>
      </div>

      <div class="ds-footer">
        <button type="button" class="ds-btn-reset" id="dsResetBtn">↺ إعادة الضبط</button>
        <button type="button" class="ds-btn-done" id="dsDoneBtn">تم</button>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(drawer);

    // Wire events
    drawer.querySelector('#dsCloseBtn').addEventListener('click', closeDisplaySettings);
    drawer.querySelector('#dsDoneBtn').addEventListener('click', closeDisplaySettings);
    drawer.querySelector('#dsResetBtn').addEventListener('click', resetPrefs);
    drawer.querySelector('#dsShowAllSections').addEventListener('click', showAllSections);

    drawer.querySelectorAll('[data-ds-theme-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-ds-theme-id');
        if (typeof window.applyAdminThemeId === 'function') window.applyAdminThemeId(id);
        syncPanelUI();
      });
    });

    drawer.querySelectorAll('[data-ds-accent]').forEach(btn => {
      btn.addEventListener('click', () => {
        const acc = btn.getAttribute('data-ds-accent');
        if (typeof window.applyAdminAccent === 'function') window.applyAdminAccent(acc);
        syncPanelUI();
      });
    });

    drawer.querySelectorAll('[data-ds-radius]').forEach(btn => {
      btn.addEventListener('click', () => {
        const r = btn.getAttribute('data-ds-radius');
        if (typeof window.applyAdminRadius === 'function') window.applyAdminRadius(r);
        syncPanelUI();
      });
    });

    drawer.querySelectorAll('[data-ds-catalog-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-ds-catalog-view');
        if (typeof window.setCatalogViewMode === 'function') {
          window.setCatalogViewMode(mode);
        } else {
          try { localStorage.setItem('aboramez_catalog_view_mode', mode); } catch (e) {}
        }
        syncPanelUI();
      });
    });

    drawer.querySelector('#dsFontRange').addEventListener('input', e => {
      updatePref({ fontScale: clamp(e.target.value, 80, 140, 100) });
    });
    drawer.querySelector('#dsFontMinus').addEventListener('click', () => {
      updatePref({ fontScale: clamp(prefs.fontScale - 5, 80, 140, 100) });
    });
    drawer.querySelector('#dsFontPlus').addEventListener('click', () => {
      updatePref({ fontScale: clamp(prefs.fontScale + 5, 80, 140, 100) });
    });
    drawer.querySelectorAll('[data-ds-font]').forEach(btn => {
      btn.addEventListener('click', () => updatePref({ fontScale: Number(btn.getAttribute('data-ds-font')) }));
    });

    drawer.querySelector('#dsZoomRange').addEventListener('input', e => {
      updatePref({ screenZoom: clamp(e.target.value, 75, 125, 100) });
    });
    drawer.querySelector('#dsZoomMinus').addEventListener('click', () => {
      updatePref({ screenZoom: clamp(prefs.screenZoom - 5, 75, 125, 100) });
    });
    drawer.querySelector('#dsZoomPlus').addEventListener('click', () => {
      updatePref({ screenZoom: clamp(prefs.screenZoom + 5, 75, 125, 100) });
    });
    drawer.querySelectorAll('[data-ds-zoom]').forEach(btn => {
      btn.addEventListener('click', () => updatePref({ screenZoom: Number(btn.getAttribute('data-ds-zoom')) }));
    });

    drawer.querySelectorAll('[data-ds-width]').forEach(btn => {
      btn.addEventListener('click', () => updatePref({ contentWidth: btn.getAttribute('data-ds-width') }));
    });

    drawer.querySelectorAll('[data-ds-density]').forEach(btn => {
      btn.addEventListener('click', () => updatePref({ density: btn.getAttribute('data-ds-density') }));
    });

    drawer.querySelector('#dsSidebarBtn').addEventListener('click', () => {
      if (typeof window.toggleAdminSidebar === 'function') window.toggleAdminSidebar();
      syncPanelUI();
    });

    drawer.querySelector('#dsFullscreenBtn').addEventListener('click', () => {
      toggleFullscreenMode();
      setTimeout(syncPanelUI, 150);
    });

    drawer.querySelector('#dsShowTodaySummary').addEventListener('change', e => {
      updatePref({ hideTodaySummary: !e.target.checked });
    });

    drawer.querySelector('#dsShowFab').addEventListener('change', e => {
      updatePref({ hideFab: !e.target.checked });
    });

    drawer.querySelector('#dsShowBottomNav').addEventListener('change', e => {
      updatePref({ hideBottomNav: !e.target.checked });
    });

    drawer.querySelector('#dsShortcutsBtn').addEventListener('click', () => {
      closeDisplaySettings();
      if (typeof window.openShortcutsModal === 'function') window.openShortcutsModal();
    });

    drawer.querySelectorAll('[data-ds-sec]').forEach(cb => {
      cb.addEventListener('change', e => {
        toggleSection(cb.getAttribute('data-ds-sec'), e.target.checked);
      });
    });

    document.addEventListener('fullscreenchange', syncPanelUI);
  }

  function openDisplaySettings() {
    buildDrawerDOM();
    if (typeof window.closeMobileMoreSheet === 'function') {
      try { window.closeMobileMoreSheet(); } catch (e) {}
    }
    syncPanelUI();
    const drawer = document.getElementById('displaySettingsDrawer');
    const backdrop = document.getElementById('displaySettingsBackdrop');
    const btn = document.getElementById('displaySettingsBtn');
    if (drawer) drawer.classList.add('open');
    if (backdrop) backdrop.classList.add('open');
    if (btn) btn.classList.add('active');
  }

  function closeDisplaySettings() {
    const drawer = document.getElementById('displaySettingsDrawer');
    const backdrop = document.getElementById('displaySettingsBackdrop');
    const btn = document.getElementById('displaySettingsBtn');
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    if (btn) btn.classList.remove('active');
  }

  function toggleDisplaySettings() {
    const drawer = document.getElementById('displaySettingsDrawer');
    if (drawer && drawer.classList.contains('open')) {
      closeDisplaySettings();
    } else {
      openDisplaySettings();
    }
  }

  function init() {
    applyPrefs();
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeDisplaySettings();
    });
  }

  window.openDisplaySettings = openDisplaySettings;
  window.closeDisplaySettings = closeDisplaySettings;
  window.toggleDisplaySettings = toggleDisplaySettings;
  window.resetDisplaySettings = resetPrefs;
  window.syncDisplaySettingsUI = syncPanelUI;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
