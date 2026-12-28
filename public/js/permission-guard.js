/* =====================================================================
   Abu Ramez Admin — Dynamic Permission Guard (Full System RBAC UI)
   NOTE: UI hiding is for UX only. All security & sensitive field stripping
   are strictly enforced server-side in server.js + permissionRedactor.js.
   ===================================================================== */
(function () {
  'use strict';

  const TAB_PERMISSIONS = {
    'home': ['home.view'],
    'catalog': ['catalog.view'],
    'create-invoice': ['invoices.create'],
    'invoices-list': ['invoices.view', 'invoices.view_previous'],
    'receipts': ['receipts.view', 'receipts.create'],
    'store-manager': ['store.view', 'store.orders_view', 'store.restock_view', 'store.config_manage'],
    'customers': ['customers.view', 'suppliers.view'],
    'inventory': ['inventory.view'],
    'warranties': ['warranties.view'],
    'dashboard': ['dashboard.view', 'profits.view', 'profits.view_revenue'],
    'brands-audit': ['brands_audit.view'],
    'settings': [
      'settings.view', 'settings.edit', 'settings.system_admin',
      'telegram.view', 'telegram.edit', 'telegram.test', 'telegram.webhook',
      'notifications.view', 'notifications.edit', 'notifications.send',
      'automation.view', 'automation.edit',
      'integrations.view', 'integrations.edit', 'integrations.sync_view',
      'users.view', 'users.create', 'users.edit', 'users.manage_roles',
      'security.view', 'security.manage_devices', 'security.manage_sessions',
      'security.manage_2fa', 'security.manage_telegram_otp', 'security.manage_policies',
      'backups.view', 'backups.create', 'backups.send_telegram', 'backups.restore',
      'audit.view', 'data.reset_sales'
    ]
  };

  // خريطة إخفاء العناصر والبطاقات والأزرار الحساسة تلقائياً عبر CSS classes
  const BODY_DENY_CLASSES = [
    ['perm-no-cost', 'products.view_cost'],
    ['perm-no-price', 'products.view_price'],
    ['perm-no-stock', 'products.view_stock'],
    ['perm-no-inv-profit', 'invoices.view_profit'],
    ['perm-no-profit', 'profits.view'],
    ['perm-no-net-profit', 'profits.view_net'],
    ['perm-no-costs', 'profits.view_costs'],
    ['perm-no-expenses', 'profits.view_expenses'],
    ['perm-no-revenue', 'profits.view_revenue'],
    ['perm-no-charts', 'profits.view_charts'],
    ['perm-no-inv-value', 'inventory.view_value'],
    ['perm-no-inv-qty', 'inventory.view_quantities'],
    ['perm-no-cust-phones', 'customers.view_phones'],
    ['perm-no-cust-addresses', 'customers.view_addresses'],
    ['perm-no-cust-financial', 'customers.view_financial'],
    ['perm-no-quick-actions', 'home.quick_actions']
  ];

  function getActiveUser(userArg) {
    return userArg || window.currentUser || null;
  }

  function isSuper(user) {
    return Boolean(user && (user.isSuperAdmin || user.role === 'super_admin'));
  }

  function can(perm, userArg) {
    if (!perm) return true;
    const u = getActiveUser(userArg);
    if (!u) return false;
    if (isSuper(u)) return true;
    if (Array.isArray(u.permissions)) {
      if (u.permissions.includes('*')) return true;
      return u.permissions.includes(perm);
    }
    return u.role === 'admin';
  }

  function canAny(perms, userArg) {
    if (!Array.isArray(perms) || perms.length === 0) return true;
    const u = getActiveUser(userArg);
    if (!u) return false;
    if (isSuper(u)) return true;
    if (Array.isArray(u.permissions)) {
      if (u.permissions.includes('*')) return true;
      return perms.some(p => u.permissions.includes(p));
    }
    return u.role === 'admin';
  }

  function canAccessTab(tabId, userArg) {
    const u = getActiveUser(userArg);
    if (!u) return false;
    if (isSuper(u)) return true;
    const required = TAB_PERMISSIONS[tabId];
    // Default deny for any unregistered future tab
    if (!required) return false;
    return canAny(required, u);
  }

  function getFirstAllowedTab(userArg) {
    const preferredOrder = [
      'catalog', 'home', 'create-invoice', 'invoices-list',
      'receipts', 'customers', 'inventory', 'store-manager',
      'warranties', 'dashboard', 'brands-audit', 'settings'
    ];
    for (const tab of preferredOrder) {
      if (canAccessTab(tab, userArg)) return tab;
    }
    return null;
  }

  function injectGuardStyles() {
    if (document.getElementById('permissionGuardDynamicStyles')) return;
    const style = document.createElement('style');
    style.id = 'permissionGuardDynamicStyles';
    style.textContent = `
      .perm-denied { display: none !important; }
      body.perm-no-cost [data-sensitive="cost"],
      body.perm-no-profit [data-sensitive="profit"],
      body.perm-no-net-profit [data-sensitive="net-profit"],
      body.perm-no-costs [data-sensitive="costs"],
      body.perm-no-expenses [data-sensitive="expenses"],
      body.perm-no-revenue [data-sensitive="revenue"],
      body.perm-no-charts [data-sensitive="charts"],
      body.perm-no-inv-value [data-sensitive="inv-value"],
      body.perm-no-inv-qty [data-sensitive="inv-qty"],
      body.perm-no-cust-phones [data-sensitive="cust-phone"],
      body.perm-no-cust-addresses [data-sensitive="cust-address"],
      body.perm-no-cust-financial [data-sensitive="cust-financial"],
      body.perm-no-profit #kpiTotalProfit,
      body.perm-no-profit #dashCashProfit,
      body.perm-no-profit #dashInstallmentsProfit,
      body.perm-no-profit #dashProfitMargin,
      body.perm-no-costs #dashTotalCost,
      body.perm-no-costs #kpiTotalPurchases,
      body.perm-no-costs #dashSuppliersTotalPurchases,
      body.perm-no-expenses #dashPaymentVouchersTotal,
      body.perm-no-expenses #dashNetVouchersFlow,
      body.perm-no-inv-profit .invoice-profit-cell,
      body.perm-no-inv-profit .invoice-profit-row,
      body.perm-no-quick-actions .today-qa-grid {
        display: none !important;
      }
      /* Permission Tree UI in Settings Modal */
      .sd-perm-tree-toolbar {
        display: flex;
        gap: 0.5rem;
        flex-wrap: wrap;
        align-items: center;
        margin-bottom: 0.85rem;
        padding: 0.65rem;
        border-radius: 10px;
        background: var(--adm-bg-subtle, #f8fafc);
        border: 1px solid var(--adm-border, #e2e8f0);
      }
      .sd-perm-accordion {
        border: 1px solid var(--adm-border, #e2e8f0);
        border-radius: 10px;
        margin-bottom: 0.55rem;
        overflow: hidden;
        background: var(--adm-bg-surface, #ffffff);
      }
      .sd-perm-accordion > summary {
        list-style: none;
        padding: 0.68rem 0.9rem;
        background: var(--adm-bg-subtle, #f8fafc);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
        font-size: 0.85rem;
        font-weight: 800;
        user-select: none;
      }
      .sd-perm-accordion > summary::-webkit-details-marker { display: none; }
      .sd-perm-accordion[open] > summary {
        border-bottom: 1px solid var(--adm-border, #e2e8f0);
      }
      .sd-perm-accordion-body {
        padding: 0.75rem 0.9rem;
      }
      .sd-perm-kind-tag {
        font-size: 0.66rem;
        font-weight: 700;
        padding: 0.08rem 0.4rem;
        border-radius: 999px;
        background: #f1f5f9;
        color: #475569;
        white-space: nowrap;
      }
      .sd-perm-kind-tag.is-sensitive {
        background: rgba(220, 38, 38, 0.1);
        color: #b91c1c;
      }
      .sd-perm-kind-tag.is-section {
        background: rgba(2, 132, 199, 0.1);
        color: #0369a1;
      }
      .sd-perm-kind-tag.is-field {
        background: rgba(217, 119, 6, 0.12);
        color: #b45309;
      }
      .sd-preview-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 0.6rem;
        margin-top: 0.75rem;
      }
      .sd-preview-card {
        border: 1px solid var(--adm-border, #e2e8f0);
        border-radius: 10px;
        padding: 0.7rem 0.8rem;
        background: var(--adm-bg-subtle, #f8fafc);
        font-size: 0.8rem;
      }
      .sd-preview-card.is-hidden {
        opacity: 0.58;
        border-style: dashed;
      }
    `;
    document.head.appendChild(style);
  }

  function applyElementGuards(user) {
    // 1. Declarative attributes [data-perm] and [data-any-perm]
    document.querySelectorAll('[data-perm]').forEach(el => {
      const ok = can(el.getAttribute('data-perm'), user);
      el.classList.toggle('perm-denied', !ok);
    });
    document.querySelectorAll('[data-any-perm]').forEach(el => {
      const keys = (el.getAttribute('data-any-perm') || '').split(',').map(s => s.trim()).filter(Boolean);
      const ok = canAny(keys, user);
      el.classList.toggle('perm-denied', !ok);
    });

    // 2. Targeted key action buttons (without needing edits on thousands of lines of index.html)
    const buttonGuards = [
      ['#btnAddNewUser', ['users.create']],
      ['#btnAddNewRole', ['users.manage_roles']],
      ['#btnResetSales', ['data.reset_sales']],
      ['#btnSendDailySummary', ['notifications.send']],
      ['#btnSendChecksDue', ['notifications.send']],
      ['#btnCreateDownloadBackup', ['backups.create']],
      ['#btnSendBackupTelegram', ['backups.send_telegram']],
      ['#btnTestTelegram', ['telegram.test']],
      ['#btnSetupWebhook', ['telegram.webhook']],
      ['#btnSaveGeneralSettings', ['settings.edit']],
      ['#btnSaveTelegramSettings', ['telegram.edit']],
      ['#btnSaveNotifications', ['notifications.edit']],
      ['#btnSaveAutomation', ['automation.edit']],
      ['#btnSaveIntegrations', ['integrations.edit']],
      ['#btnSaveSecurityPolicies', ['security.manage_policies']],
      ['#btnSaveTelegramOtpPolicy', ['security.manage_policies']],
      ['#btnSendTelegramOtp', ['security.manage_telegram_otp']]
    ];
    buttonGuards.forEach(([sel, perms]) => {
      document.querySelectorAll(sel).forEach(el => {
        el.classList.toggle('perm-denied', !canAny(perms, user));
      });
    });

    // 3. Home KPI tiles based on granular field permissions
    document.querySelectorAll('#tab-home .hm-kpi-tile, #tab-home .today-summary-card').forEach(tile => {
      const txt = (tile.getAttribute('onclick') || '') + ' ' + (tile.textContent || '');
      if (/store-manager|الطلبات/.test(txt)) tile.classList.toggle('perm-denied', !can('home.kpi_orders', user));
      else if (/customers|الديون|الذمم/.test(txt)) tile.classList.toggle('perm-denied', !can('home.kpi_debts', user));
      else if (/inventory|المخزون|الجرد/.test(txt)) tile.classList.toggle('perm-denied', !can('home.kpi_stock', user));
      else if (/invoices|المبيعات|اليوم/.test(txt)) tile.classList.toggle('perm-denied', !can('home.kpi_sales', user));
    });
  }

  function applyToUI(userArg) {
    injectGuardStyles();
    const u = getActiveUser(userArg);
    if (!u) return;

    // 1. Body classes for sensitive data hiding
    const superFlag = isSuper(u);
    BODY_DENY_CLASSES.forEach(([cls, perm]) => {
      document.body.classList.toggle(cls, !superFlag && !can(perm, u));
    });

    // 2. Sidebar, mobile nav, bottom sheet, and quick-link buttons
    Object.keys(TAB_PERMISSIONS).forEach(tabId => {
      const allowed = canAccessTab(tabId, u);
      document.querySelectorAll(`.nav-tab-btn[data-tab="${tabId}"], .mob-nav-btn[data-tab="${tabId}"], .sidebar-fav-item[data-fav-tab="${tabId}"]`).forEach(el => {
        el.style.display = allowed ? '' : 'none';
      });
      document.querySelectorAll(`.sheet-item-btn[onclick*="'${tabId}'"], .header-store-btn[onclick*="'${tabId}'"]`).forEach(el => {
        el.style.display = allowed ? '' : 'none';
      });
    });

    // 3. Elements & action buttons
    applyElementGuards(u);

    // 4. Redirect if currently active tab is not permitted
    const activeTab = document.querySelector('.tab-content.active');
    if (activeTab && activeTab.id && activeTab.id.startsWith('tab-')) {
      const activeKey = activeTab.id.slice(4);
      if (!canAccessTab(activeKey, u)) {
        const fallback = getFirstAllowedTab(u);
        if (fallback && typeof window.actuallySwitchTab === 'function') {
          window.actuallySwitchTab(fallback, false);
        }
      }
    }

    // 5. Refresh Settings Dashboard nav if open
    if (window.SettingsDashboard && typeof window.SettingsDashboard.applyRBACNavHints === 'function') {
      window.SettingsDashboard.applyRBACNavHints();
    }
  }

  window.PermissionGuard = {
    TAB_PERMISSIONS,
    can,
    canAny,
    canAccessTab,
    getFirstAllowedTab,
    applyToUI,
    applyElementGuards
  };
})();
