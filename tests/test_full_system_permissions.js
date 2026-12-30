'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rbacService = require('../rbacService');
const permissionRedactor = require('../permissionRedactor');
const authSecurity = require('../authSecurity');

const ROOT = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ FAIL: ${name}\n   -> ${err.message}`);
  }
}

console.log('=== Full System Permissions (RBAC) Verification Suite ===\n');

// 1. Catalog completeness & uniqueness
test('Catalog contains 21 groups and unique permission keys', () => {
  assert.strictEqual(rbacService.PERMISSION_GROUPS.length, 21);
  assert.ok(rbacService.ALL_PERMISSION_KEYS.length >= 120, 'Expected >= 120 permissions');
  const set = new Set(rbacService.ALL_PERMISSION_KEYS);
  assert.strictEqual(set.size, rbacService.ALL_PERMISSION_KEYS.length, 'Duplicate permission keys found');
  for (const g of rbacService.PERMISSION_GROUPS) {
    assert.ok(g.id && g.label && Array.isArray(g.permissions) && g.permissions.length > 0);
    for (const p of g.permissions) {
      assert.ok(p.key && p.label && ['section', 'field', 'action'].includes(p.kind), `Invalid perm ${JSON.stringify(p)}`);
    }
  }
});

// 2. All 12 tabs in index.html are registered in PermissionGuard
test('Every HTML tab in index.html is mapped in PermissionGuard.TAB_PERMISSIONS', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const htmlTabs = [...indexHtml.matchAll(/<section id="tab-([^"]+)"/g)].map(m => m[1]);
  assert.ok(htmlTabs.length === 12, `Expected 12 tabs in index.html, found ${htmlTabs.length}`);

  const guardCode = fs.readFileSync(path.join(ROOT, 'public/js/permission-guard.js'), 'utf8');
  const sandbox = {
    window: {},
    document: {
      body: { classList: { toggle() {} } },
      head: { appendChild() {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: '', textContent: '' })
    }
  };
  vm.runInNewContext(guardCode, sandbox);
  const PG = sandbox.window.PermissionGuard;
  assert.ok(PG, 'PermissionGuard did not attach to window');

  for (const tabId of htmlTabs) {
    assert.ok(Array.isArray(PG.TAB_PERMISSIONS[tabId]) && PG.TAB_PERMISSIONS[tabId].length > 0, `Tab ${tabId} missing in TAB_PERMISSIONS`);
    for (const pk of PG.TAB_PERMISSIONS[tabId]) {
      assert.ok(rbacService.ALL_PERMISSION_KEYS.includes(pk), `Unknown perm ${pk} referenced by tab ${tabId}`);
    }
  }

  // Default deny for future unregistered tab
  assert.strictEqual(PG.canAccessTab('future-secret-tab', { role: 'cashier', permissions: ['catalog.view'] }), false);
  assert.strictEqual(PG.canAccessTab('future-secret-tab', { role: 'admin', permissions: ['catalog.view'] }), false);
  assert.strictEqual(PG.canAccessTab('future-secret-tab', { role: 'super_admin', isSuperAdmin: true, permissions: ['*'] }), true);
  assert.strictEqual(PG.can('future.unknown_perm', { role: 'admin', permissions: ['catalog.view'] }), false);
  assert.strictEqual(PG.can('future.unknown_perm', { role: 'super_admin', isSuperAdmin: true, permissions: [] }), true);
});

// 3. Super Admin & Default Deny
test('Super Admin has all permissions including future unknown checks; others default-deny', () => {
  const sa = { id: 'u1', role: 'super_admin', active: true };
  const emp = { id: 'u2', role: 'employee', active: true };
  const saPerms = rbacService.getUserEffectivePermissions(sa, [], [sa, emp]);
  const empPerms = rbacService.getUserEffectivePermissions(emp, [], [sa, emp]);

  assert.strictEqual(saPerms.length, rbacService.ALL_PERMISSION_KEYS.length);
  assert.strictEqual(rbacService.hasPermission(empPerms, 'profits.view'), false);
  assert.strictEqual(rbacService.hasPermission(empPerms, 'products.view_cost'), false);
  assert.strictEqual(rbacService.hasPermission(empPerms, 'customers.view_phones'), false);
  assert.strictEqual(rbacService.hasPermission(empPerms, 'future.new_module'), false);
  assert.strictEqual(rbacService.hasPermission(empPerms, 'catalog.view'), true);
});

// 4. Custom individual permissions & grant/deny overrides
test('Custom individual permissions override role defaults accurately', () => {
  const customUser = {
    id: 'u3',
    role: 'cashier',
    useCustomPermissions: true,
    permissions: ['invoices.view', 'invoices.view_details', 'catalog.view', 'unknown.hack_perm']
  };
  const eff = rbacService.getUserEffectivePermissions(customUser);
  assert.deepStrictEqual(eff.sort(), ['catalog.view', 'invoices.view', 'invoices.view_details']);
  assert.strictEqual(eff.includes('invoices.view_profit'), false);
  assert.strictEqual(eff.includes('customers.view_phones'), false);
});

// 5. Privilege escalation protection
test('Privilege escalation boundaries block unauthorized role/permission grants', () => {
  const adminActor = { id: 'a1', role: 'admin' };
  const adminPerms = rbacService.SYSTEM_ROLES.admin.permissions;
  const superTarget = { id: 's1', role: 'super_admin' };

  // Non-super cannot edit super_admin
  let res = rbacService.validatePrivilegeBoundaries({
    actor: adminActor, actorPermissions: adminPerms, actorIsSuperAdmin: false,
    targetExisting: superTarget, desiredRole: 'cashier', desiredPermissions: []
  });
  assert.strictEqual(res.ok, false);

  // Non-super cannot promote to super_admin
  res = rbacService.validatePrivilegeBoundaries({
    actor: adminActor, actorPermissions: adminPerms, actorIsSuperAdmin: false,
    targetExisting: null, desiredRole: 'super_admin', desiredPermissions: []
  });
  assert.strictEqual(res.ok, false);

  // Admin cannot grant data.reset_sales (which Admin lacks)
  res = rbacService.validatePrivilegeBoundaries({
    actor: adminActor, actorPermissions: adminPerms, actorIsSuperAdmin: false,
    targetExisting: null, desiredRole: 'cashier', desiredPermissions: ['data.reset_sales']
  });
  assert.strictEqual(res.ok, false);

  // Super Admin can do anything
  res = rbacService.validatePrivilegeBoundaries({
    actor: superTarget, actorPermissions: rbacService.ALL_PERMISSION_KEYS, actorIsSuperAdmin: true,
    targetExisting: null, desiredRole: 'admin', desiredPermissions: rbacService.ALL_PERMISSION_KEYS
  });
  assert.strictEqual(res.ok, true);
});

// 6. Custom role CRUD helpers
test('Custom roles sanitize permissions and cannot override system roles', () => {
  const roles = rbacService.getAllRoles([
    { id: 'super_admin', name: 'Evil Override', permissions: [] },
    { id: 'branch_acct', name: 'محاسب فرع', permissions: ['profits.view', 'invalid.perm', 'profits.view'] }
  ]);
  const sa = roles.find(r => r.id === 'super_admin');
  assert.strictEqual(sa.isSystem, true);
  assert.strictEqual(sa.permissions.length, rbacService.ALL_PERMISSION_KEYS.length);

  const custom = roles.find(r => r.id === 'branch_acct');
  assert.strictEqual(custom.isSystem, false);
  assert.deepStrictEqual(custom.permissions, ['profits.view']);
});

// 7. Field-level redaction: Product
test('redactProduct strips cost, price, and stock independently', () => {
  const raw = { id: 'p1', name: 'TV', costPrice: 100, sellPrice: 200, stock: 5, profit: 100 };
  const viewOnly = permissionRedactor.redactProduct(raw, ['catalog.view']);
  assert.strictEqual('costPrice' in viewOnly, false);
  assert.strictEqual('sellPrice' in viewOnly, false);
  assert.strictEqual('stock' in viewOnly, false);
  assert.strictEqual('profit' in viewOnly, false);
  assert.strictEqual(viewOnly.name, 'TV');

  const noCost = permissionRedactor.redactProduct(raw, ['catalog.view', 'products.view_price', 'products.view_stock']);
  assert.strictEqual('costPrice' in noCost, false);
  assert.strictEqual(noCost.sellPrice, 200);
  assert.strictEqual(noCost.stock, 5);
});

// 8. Field-level redaction: Invoice
test('redactInvoice strips profit/cost, details, phone, and address independently', () => {
  const inv = {
    id: 'i1', invoiceNumber: 101, totalAmount: 500, totalCost: 300, totalProfit: 200,
    customerName: 'أحمد', customerPhone: '0599999999', customerAddress: 'رام الله',
    summary: { totalAmount: 500, totalCost: 300, totalProfit: 200 },
    items: [{ name: 'غسالة', price: 500, costPrice: 300, profit: 200 }],
    notes: 'سري'
  };
  const safe = permissionRedactor.redactInvoice(inv, ['invoices.view', 'invoices.view_details'], { isDetail: true });
  assert.strictEqual(safe.totalAmount, 500);
  assert.strictEqual('totalCost' in safe, false);
  assert.strictEqual('totalProfit' in safe, false);
  assert.strictEqual('totalCost' in safe.summary, false);
  assert.strictEqual('costPrice' in safe.items[0], false);
  assert.strictEqual('profit' in safe.items[0], false);
  assert.strictEqual('customerPhone' in safe, false);
  assert.strictEqual('customerAddress' in safe, false);

  const listNoDetails = permissionRedactor.redactInvoice(inv, ['invoices.view']);
  assert.strictEqual('items' in listNoDetails, false);
  assert.strictEqual('notes' in listNoDetails, false);
});

// 9. Field-level redaction: Contact & Statement
test('redactContact and redactStatement hide names, phones, balances, checks, and movements', () => {
  const cust = { id: 'c1', name: 'خالد', phone: '059111', address: 'نابلس', balance: 450, history: [1, 2] };
  const anon = permissionRedactor.redactContact(cust, ['customers.view']);
  assert.strictEqual(anon.name, 'عميل محجوب');
  assert.strictEqual('phone' in anon, false);
  assert.strictEqual('address' in anon, false);
  assert.strictEqual('balance' in anon, false);
  assert.strictEqual('history' in anon, false);

  const st = {
    customer: cust,
    summary: { totalDebt: 450 },
    movements: [{ id: 'm1', amount: 100, debit: 100, credit: 0, balanceAfter: 450, checks: [{ id: 'ch1' }], checkAmount: 100 }]
  };
  const safeSt = permissionRedactor.redactStatement(st, ['customers.view_names', 'customers.view_history']);
  assert.strictEqual('summary' in safeSt, false);
  assert.strictEqual(safeSt.movements.length, 1);
  assert.strictEqual('balanceAfter' in safeSt.movements[0], false);
  assert.strictEqual('amount' in safeSt.movements[0], false);
  assert.strictEqual('checks' in safeSt.movements[0], false);

  const noHistSt = permissionRedactor.redactStatement(st, ['customers.view_financial']);
  assert.strictEqual('movements' in noHistSt, false);
  assert.strictEqual(noHistSt.summary.totalDebt, 450);
});

// 10. Field-level redaction: Dashboard Stats
test('redactDashboardStats strips profits, costs, expenses, revenue, inventory value, and charts', () => {
  const rawStats = {
    totalProfit: 1000, profitMarginPercentage: 25, cashSalesProfit: 800,
    totalCost: 3000, totalPurchases: 4000,
    paymentVouchersTotal: 500, netVouchersCashFlow: 200,
    totalSales: 5000, cashSales: 4000,
    totalInventoryCapital: 20000, totalInventoryRetail: 30000, expectedInventoryProfit: 10000,
    totalStockUnits: 120, stockHealth: { out: 2 },
    debtsOverview: { total: 900 },
    charts: { daily: [{ date: '2026-12-01', sales: 500, profit: 100, debts: 50 }] }
  };
  const revOnly = permissionRedactor.redactDashboardStats(rawStats, ['dashboard.view', 'profits.view_revenue']);
  assert.strictEqual(revOnly.totalSales, 5000);
  assert.strictEqual('totalProfit' in revOnly, false);
  assert.strictEqual('profitMarginPercentage' in revOnly, false);
  assert.strictEqual('totalCost' in revOnly, false);
  assert.strictEqual('paymentVouchersTotal' in revOnly, false);
  assert.strictEqual('totalInventoryCapital' in revOnly, false);
  assert.strictEqual('totalStockUnits' in revOnly, false);
  assert.strictEqual('debtsOverview' in revOnly, false);
  assert.strictEqual('charts' in revOnly, false);
});

// 11. Settings sanitization per permission
test('sanitizeSettingsForCaller redacts secrets, users list, roles, and telegram fields', () => {
  const rawSettings = {
    companyName: 'أبو رامز',
    telegramBotToken: '123456:SECRET_TOKEN',
    telegramChatId: '-100123',
    telegramAllowedUserIds: '999',
    telegramWebhookSecret: 'whsec',
    sessionSigningSecret: 'sesssec',
    securityUsers: [{ id: 'u1', name: 'Admin', pin: '1234', role: 'admin', active: true }],
    customRoles: [{ id: 'r1', name: 'Custom', permissions: [] }]
  };
  const unauth = authSecurity.sanitizeSettingsForCaller(rawSettings, false);
  assert.ok(!unauth.telegramBotToken, 'Unauth must not receive telegramBotToken');
  assert.ok(!unauth.telegramChatId, 'Unauth must not receive telegramChatId');
  assert.strictEqual(unauth.securityUsers, undefined);
  assert.strictEqual(unauth.customRoles, undefined);

  const viewOnly = authSecurity.sanitizeSettingsForCaller(rawSettings, true, ['settings.view']);
  assert.strictEqual(viewOnly.telegramBotToken, '');
  assert.strictEqual(viewOnly.telegramChatId, '');
  assert.strictEqual(viewOnly.telegramAllowedUserIds, '');
  assert.strictEqual(viewOnly.securityUsers, undefined);
  assert.strictEqual(viewOnly.customRoles, undefined);

  const usersViewer = authSecurity.sanitizeSettingsForCaller(rawSettings, true, ['users.view']);
  assert.ok(Array.isArray(usersViewer.securityUsers));
  assert.ok(Array.isArray(usersViewer.customRoles));
  assert.strictEqual(usersViewer.telegramBotToken, '');

  const tgEditor = authSecurity.sanitizeSettingsForCaller(rawSettings, true, ['telegram.edit']);
  assert.strictEqual(tgEditor.telegramBotToken, '123456:SECRET_TOKEN');
  assert.strictEqual(tgEditor.telegramChatId, '-100123');
});

// 12. Preview builder
test('buildPermissionPreview reports accurate tabs and hidden sensitive fields', () => {
  const preview = rbacService.buildPermissionPreview(['catalog.view', 'inventory.view', 'inventory.view_quantities']);
  assert.deepStrictEqual(preview.visibleTabs.sort(), ['catalog', 'inventory']);
  assert.strictEqual(preview.grantedCount, 3);
  assert.ok(preview.hiddenSensitiveCount > 10);
  assert.ok(preview.hiddenSensitive.some(s => s.includes('تكلفة')));
});

// 13. Static audit: no unguarded non-public API routes in server.js / adminSecurityRoutes.js
test('Every non-public API route in server.js and adminSecurityRoutes.js enforces RBAC middleware', () => {
  const allowPublicOrSelfSanitized = new Set([
    '/api/health',
    '/api/ready',
    '/api/products',
    '/api/products/:id',
    '/api/settings',
    '/api/categories',
    '/api/telegram/webhook'
  ]);
  for (const file of ['server.js', 'adminSecurityRoutes.js']) {
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const m = line.match(/app\.(get|post|put|patch|delete)\(([^,]+),\s*(.*)/);
      if (!m) return;
      const routePath = m[2].trim();
      if (!routePath.includes('/api/')) return;
      if (routePath.includes('/api/auth/') || routePath.includes('/api/public/') || routePath.includes('/api/internal/')) return;
      const cleanPaths = [...routePath.matchAll(/'([^']+)'/g)].map(x => x[1]);
      if (cleanPaths.every(p => allowPublicOrSelfSanitized.has(p) || p.startsWith('/api/public/'))) return;
      const hasMiddleware = /requirePermission|requireAnyPermission|requireSyncOrAnyPermission|requireAuth|requireSyncAuth/.test(m[3]);
      assert.ok(hasMiddleware, `Unguarded API route in ${file}:${i + 1}: ${routePath}`);
    });
  }
});

// 14. Frontend registration in index.html & sw.js
test('permission-guard.js is loaded in index.html and cached in sw.js', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.ok(html.includes('/js/permission-guard.js'), 'permission-guard.js missing in index.html');
  assert.ok(sw.includes('/js/permission-guard.js'), 'permission-guard.js missing in sw.js');
});

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
