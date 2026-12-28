'use strict';

/**
 * RBAC Service — نظام الأدوار والصلاحيات التفصيلية (Granular Permissions)
 * - يدعم الأدوار الأساسية: super_admin, admin, manager, employee, cashier, inventory
 * - يدعم الأدوار المخصصة (Custom Roles) بصلاحيات دقيقة على مستوى كل قسم وعملية
 * - يحمي حساب Super Admin من التعديل أو الحذف من مستخدمين آخرين
 * - يمنع تصعيد الصلاحيات (Privilege Escalation)
 * - يحافظ على توافق تام مع حسابات admin / cashier / inventory الحالية دون إنشاء حسابات افتراضية خطيرة
 */

const PERMISSION_GROUPS = [
  {
    id: 'settings',
    label: 'إعدادات النظام العامة',
    icon: '⚙️',
    permissions: [
      { key: 'settings.view', label: 'مشاهدة الإعدادات', desc: 'الدخول إلى لوحة الإعدادات وعرض البيانات غير السرية' },
      { key: 'settings.edit', label: 'حفظ وتعديل الإعدادات العامة', desc: 'تعديل بيانات الشركة والشعار والعملة وذيل الفاتورة' },
      { key: 'settings.system_admin', label: 'تغيير إعدادات النظام المتقدمة', desc: 'التحكم في الإعدادات المركزية والتكاملات والعمليات الحساسة' }
    ]
  },
  {
    id: 'telegram',
    label: 'إعدادات Telegram Bot',
    icon: '✈️',
    permissions: [
      { key: 'telegram.view', label: 'مشاهدة حالة الاتصال والبيانات', desc: 'رؤية حالة بوت تيليجرام ومعرّف المحادثة دون كشف التوكن السري' },
      { key: 'telegram.edit', label: 'تعديل رمز البوت وبيانات الربط', desc: 'تحديث Bot Token و Chat ID والمعرّفات المصرح لها' },
      { key: 'telegram.test', label: 'فحص الاتصال وإرسال رسالة تجربة', desc: 'تشغيل اختبار الاتصال مع بوت تيليجرام' },
      { key: 'telegram.webhook', label: 'إدارة وتفعيل Telegram Webhook', desc: 'ضبط أزرار الموافقة الفورية (Inline Keyboard)' }
    ]
  },
  {
    id: 'notifications',
    label: 'الإشعارات والرسائل',
    icon: '🔔',
    permissions: [
      { key: 'notifications.view', label: 'مشاهدة إعدادات الإشعارات', desc: 'عرض قنوات الإشعارات وحالتها' },
      { key: 'notifications.edit', label: 'تعديل تفضيلات الإشعارات', desc: 'تشغيل أو إيقاف أنواع التنبيهات' },
      { key: 'notifications.send', label: 'إرسال التقارير الفورية', desc: 'إرسال الملخص اليومي وتقرير استحقاق الشيكات لتيليجرام' }
    ]
  },
  {
    id: 'automation',
    label: 'الأتمتة والمهام التلقائية',
    icon: '⏱️',
    permissions: [
      { key: 'automation.view', label: 'مشاهدة المهام التلقائية', desc: 'عرض حالة الجدولة والمهام الدورية' },
      { key: 'automation.edit', label: 'التحكم في الأتمتة', desc: 'تعديل خيارات النسخ التلقائي والتحديثات الدورية' }
    ]
  },
  {
    id: 'integrations',
    label: 'الاتصال والتكاملات الخارجية',
    icon: '🔌',
    permissions: [
      { key: 'integrations.view', label: 'مشاهدة التكاملات', desc: 'عرض رابط المعاينة وحالة الخدمات الخارجية' },
      { key: 'integrations.edit', label: 'تعديل إعدادات التكاملات', desc: 'تحديث نطاق المعاينة المستقل وروابط التكامل' },
      { key: 'integrations.sync_view', label: 'مراقبة المزامنة (ShamelSyncPro)', desc: 'الاطلاع على حالة قنوات المزامنة' }
    ]
  },
  {
    id: 'users',
    label: 'إدارة المستخدمين والصلاحيات',
    icon: '👥',
    permissions: [
      { key: 'users.view', label: 'مشاهدة قائمة المستخدمين', desc: 'استعراض المستخدمين وحالتهم وآخر تسجيل دخول' },
      { key: 'users.create', label: 'إضافة مستخدم جديد', desc: 'إنشاء حسابات جديدة وتعيين أدوارها' },
      { key: 'users.edit', label: 'تعديل بيانات المستخدمين', desc: 'تعديل الأسماء والحالة (تفعيل/تعطيل) وربط تيليجرام' },
      { key: 'users.reset_pin', label: 'إعادة تعيين رمز PIN', desc: 'تعيين رمز دخول جديد لمستخدم آخر' },
      { key: 'users.delete', label: 'حذف المستخدمين', desc: 'حذف الحسابات مع الحفاظ على سجل التدقيق' },
      { key: 'users.manage_roles', label: 'إدارة الأدوار والصلاحيات', desc: 'إنشاء وتعديل الأدوار المخصصة وتحديد صلاحيات المستخدمين' }
    ]
  },
  {
    id: 'security',
    label: 'مركز الأمان والمصادقة',
    icon: '🛡️',
    permissions: [
      { key: 'security.view', label: 'مشاهدة مركز الأمان', desc: 'استعراض الأجهزة والجلسات وحالة المصادقة' },
      { key: 'security.manage_devices', label: 'إدارة الأجهزة الموثوقة', desc: 'اعتماد، رفض، إلغاء ثقة، وإعادة تسجيل الأجهزة' },
      { key: 'security.manage_sessions', label: 'إدارة الجلسات النشطة', desc: 'إنهاء جلسات مستخدم أو تسجيل الخروج من جميع الأجهزة' },
      { key: 'security.manage_2fa', label: 'التحكم في المصادقة الثنائية (2FA)', desc: 'تفعيل/إعادة تعيين 2FA وتحديد سياسة الإلزام' },
      { key: 'security.manage_telegram_otp', label: 'التحكم في رموز التحقق عبر Telegram', desc: 'ضبط وإدارة وإلغاء روابط التحقق لمرة واحدة' },
      { key: 'security.manage_policies', label: 'تعديل سياسات الأمان', desc: 'ضبط قفل PIN، قفل الأجهزة، مهل الجلسات، وسياسة المحاولات' }
    ]
  },
  {
    id: 'backups',
    label: 'قاعدة البيانات والنسخ الاحتياطي',
    icon: '☁️',
    permissions: [
      { key: 'backups.view', label: 'مشاهدة سجل النسخ الاحتياطية', desc: 'استعراض النسخ المتاحة وحجمها وتاريخها' },
      { key: 'backups.create', label: 'إنشاء وتحميل نسخة احتياطية', desc: 'إنشاء نسخة جديدة وتنزيل ملف JSON' },
      { key: 'backups.send_telegram', label: 'إرسال نسخة احتياطية لتيليجرام', desc: 'رفع نسخة فورية إلى قناة الإدارة' },
      { key: 'backups.restore', label: 'استعادة البيانات من نسخة', desc: 'استبدال البيانات الحالية من نسخة احتياطية (عملية حساسة)' }
    ]
  },
  {
    id: 'audit',
    label: 'سجل العمليات والأخطاء',
    icon: '📜',
    permissions: [
      { key: 'audit.view', label: 'الوصول إلى سجلات النظام', desc: 'عرض والبحث في سجل التدقيق ومحاولات الدخول وتعديلات الإعدادات' }
    ]
  },
  {
    id: 'data',
    label: 'البيانات والعمليات التشغيلية',
    icon: '📦',
    permissions: [
      { key: 'data.view', label: 'مشاهدة البيانات والأرباح', desc: 'الوصول إلى لوحة الإحصائيات والبيانات التشغيلية' },
      { key: 'data.add', label: 'إضافة بيانات', desc: 'إضافة أصناف وفواتير وسندات وعملاء' },
      { key: 'data.edit', label: 'تعديل البيانات', desc: 'تحديث الأسعار والبيانات التشغيلية' },
      { key: 'data.delete', label: 'حذف البيانات', desc: 'حذف الأصناف والفواتير أو السجلات' },
      { key: 'data.reset_sales', label: 'إعادة تعيين المبيعات (منطقة الخطر)', desc: 'حذف جميع الفواتير والسندات وتصفير الإحصائيات' }
    ]
  }
];

const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.key));
const ALL_PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

const SYSTEM_ROLES = {
  super_admin: {
    id: 'super_admin',
    name: 'مدير عام خارق (Super Admin)',
    shortName: 'Super Admin',
    description: 'تحكم كامل وغير مقيد في جميع أقسام وإعدادات وأمان النظام وحماية الحسابات.',
    rank: 100,
    isSystem: true,
    color: '#7c3aed',
    icon: '👑',
    permissions: [...ALL_PERMISSION_KEYS]
  },
  admin: {
    id: 'admin',
    name: 'مدير نظام (Admin)',
    shortName: 'Admin',
    description: 'صلاحيات إدارية شاملة على الإعدادات والمستخدمين والأمان باستثناء حذف أو تعديل Super Admin.',
    rank: 80,
    isSystem: true,
    color: '#2563eb',
    icon: '🛡️',
    permissions: ALL_PERMISSION_KEYS.filter(k => k !== 'data.reset_sales')
  },
  manager: {
    id: 'manager',
    name: 'مشرف / مدير فرع (Manager)',
    shortName: 'Manager',
    description: 'إدارة تشغيلية ومتابعة الإحصائيات والإشعارات والمزامنة وسجل العمليات دون تعديل أسرار النظام.',
    rank: 60,
    isSystem: true,
    color: '#059669',
    icon: '📊',
    permissions: [
      'settings.view',
      'telegram.view',
      'notifications.view', 'notifications.send',
      'automation.view',
      'integrations.view', 'integrations.sync_view',
      'users.view',
      'security.view',
      'backups.view',
      'audit.view',
      'data.view', 'data.add', 'data.edit'
    ]
  },
  employee: {
    id: 'employee',
    name: 'موظف (Employee)',
    shortName: 'Employee',
    description: 'صلاحيات تشغيلية محدودة لإنجاز المبيعات والسندات اليومية دون وصول للإعدادات أو الأرباح.',
    rank: 40,
    isSystem: true,
    color: '#0284c7',
    icon: '👤',
    permissions: ['data.add', 'data.edit']
  },
  cashier: {
    id: 'cashier',
    name: 'كاشير / مبيعات (Cashier)',
    shortName: 'Cashier',
    description: 'إصدار الفواتير وسندات القبض والاطلاع على الكتالوج دون رؤية التكلفة أو الإعدادات.',
    rank: 35,
    isSystem: true,
    color: '#0d9488',
    icon: '💼',
    permissions: ['data.add', 'data.edit']
  },
  inventory: {
    id: 'inventory',
    name: 'أمين مستودع وجرد (Inventory)',
    shortName: 'Inventory',
    description: 'إدارة الجرد والمخزون وتحديث الكميات دون رؤية الأرباح أو إعدادات النظام.',
    rank: 35,
    isSystem: true,
    color: '#d97706',
    icon: '📦',
    permissions: ['data.add', 'data.edit']
  }
};

function sanitizePermissionList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const key = String(item || '').trim();
    if (key === '*') return [...ALL_PERMISSION_KEYS];
    if (ALL_PERMISSION_SET.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function getAllRoles(customRoles = []) {
  const custom = Array.isArray(customRoles) ? customRoles : [];
  const formattedCustom = custom
    .filter(r => r && r.id && !SYSTEM_ROLES[r.id])
    .map(r => ({
      id: String(r.id).trim(),
      name: String(r.name || r.id).trim(),
      shortName: String(r.shortName || r.name || r.id).trim(),
      description: String(r.description || 'دور مخصص').trim(),
      rank: Math.min(70, Math.max(10, parseInt(r.rank) || 45)),
      isSystem: false,
      color: String(r.color || '#64748b'),
      icon: String(r.icon || '🏷️'),
      permissions: sanitizePermissionList(r.permissions),
      createdAt: r.createdAt || null,
      updatedAt: r.updatedAt || null
    }));
  return [...Object.values(SYSTEM_ROLES), ...formattedCustom];
}

function getRoleDefinition(roleId, customRoles = []) {
  const key = String(roleId || 'cashier').trim();
  if (SYSTEM_ROLES[key]) return SYSTEM_ROLES[key];
  const found = (Array.isArray(customRoles) ? customRoles : []).find(r => r && r.id === key);
  if (found) {
    return {
      ...found,
      isSystem: false,
      rank: Math.min(70, Math.max(10, parseInt(found.rank) || 45)),
      permissions: sanitizePermissionList(found.permissions)
    };
  }
  return SYSTEM_ROLES.cashier;
}

function getRoleRank(roleId, customRoles = []) {
  return getRoleDefinition(roleId, customRoles).rank || 0;
}

/**
 * تحديد ما إذا كان المستخدم يملك صلاحية Super Admin.
 * - إذا كان الدور super_admin صراحةً -> true.
 * - للتوافق الآمن مع الأنظمة السابقة دون إنشاء حسابات افتراضية:
 *   إذا لم يوجد أي حساب بدور super_admin في النظام، يُعامل أقدم/أول حساب admin نشط كـ super_admin مؤهل لإدارة النظام.
 */
function isSuperAdminUser(user, allUsers = []) {
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  if (user.role !== 'admin') return false;
  const users = Array.isArray(allUsers) ? allUsers : [];
  if (users.length === 0) return false;
  const hasExplicitSuper = users.some(u => u && u.active !== false && u.role === 'super_admin');
  if (hasExplicitSuper) return false;
  const activeAdmins = users.filter(u => u && u.active !== false && u.role === 'admin');
  if (activeAdmins.length === 0) return false;
  // أول حساب admin نشط يُعامل كمالك للنظام إلى أن تتم ترقية الحساب صراحةً
  return activeAdmins[0].id === user.id;
}

function isAdminTierRole(roleId) {
  return roleId === 'super_admin' || roleId === 'admin';
}

/**
 * حساب الصلاحيات الفعلية للمستخدم (دور + صلاحيات مخصصة إضافية أو مستثناة)
 */
function getUserEffectivePermissions(user, customRoles = [], allUsers = []) {
  if (!user) return [];
  if (user.role === 'super_admin' || isSuperAdminUser(user, allUsers)) {
    return [...ALL_PERMISSION_KEYS];
  }
  const roleDef = getRoleDefinition(user.role, customRoles);
  const base = new Set(roleDef.permissions || []);

  // تطبيق التخصيصات الفردية إن وُجدت (مسموح/ممنوع لكل مستخدم بشكل مستقل)
  if (user.customPermissions && typeof user.customPermissions === 'object' && !Array.isArray(user.customPermissions)) {
    const grant = sanitizePermissionList(user.customPermissions.grant || []);
    const deny = new Set(sanitizePermissionList(user.customPermissions.deny || []));
    grant.forEach(p => base.add(p));
    deny.forEach(p => base.delete(p));
  } else if (Array.isArray(user.permissions) && user.permissions.length > 0 && user.useCustomPermissions) {
    return sanitizePermissionList(user.permissions);
  }
  return Array.from(base);
}

function hasPermission(userPermissions, requiredPermission) {
  if (!requiredPermission) return true;
  if (!Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  if (Array.isArray(requiredPermission)) {
    return requiredPermission.every(p => userPermissions.includes(p));
  }
  return userPermissions.includes(requiredPermission);
}

function hasAnyPermission(userPermissions, requiredPermissions = []) {
  if (!Array.isArray(requiredPermissions) || requiredPermissions.length === 0) return true;
  if (!Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  return requiredPermissions.some(p => userPermissions.includes(p));
}

function isLegacyAdminCompatible(roleId, permissions = []) {
  if (isAdminTierRole(roleId)) return true;
  return hasAnyPermission(permissions, [
    'settings.view', 'users.view', 'security.view', 'audit.view', 'backups.view'
  ]);
}

/**
 * التحقق من منع تصعيد الصلاحيات عند إنشاء أو تعديل مستخدم.
 */
function validatePrivilegeBoundaries({
  actor,
  actorPermissions,
  actorIsSuperAdmin,
  targetExisting,
  desiredRole,
  desiredPermissions,
  customRoles = []
}) {
  if (actorIsSuperAdmin) return { ok: true };

  // حماية حساب Super Admin من التعديل أو الحذف من أي مستخدم آخر
  if (targetExisting && targetExisting.role === 'super_admin') {
    return { ok: false, status: 403, error: 'محمي: لا يمكن تعديل أو حذف حساب Super Admin إلا من صاحب الحساب نفسه.' };
  }

  // منع أي مستخدم غير Super Admin من تعيين دور super_admin
  if (desiredRole === 'super_admin') {
    return { ok: false, status: 403, error: 'غير مصرح: فقط Super Admin يمكنه تعيين دور Super Admin.' };
  }

  const actorRank = getRoleRank(actor?.role, customRoles);
  const desiredRank = getRoleRank(desiredRole, customRoles);
  if (desiredRank > actorRank) {
    return { ok: false, status: 403, error: 'غير مصرح: لا يمكنك منح دور أعلى من مستواك الحالي.' };
  }
  if (targetExisting && getRoleRank(targetExisting.role, customRoles) > actorRank) {
    return { ok: false, status: 403, error: 'غير مصرح: لا يمكنك تعديل حساب أعلى من مستواك.' };
  }

  // منع منح صلاحيات لا يملكها المُنفّذ نفسه
  const actorPermSet = new Set(Array.isArray(actorPermissions) ? actorPermissions : []);
  if (Array.isArray(desiredPermissions)) {
    const unauthorized = desiredPermissions.filter(p => ALL_PERMISSION_SET.has(p) && !actorPermSet.has(p));
    if (unauthorized.length > 0) {
      return {
        ok: false,
        status: 403,
        error: `غير مصرح: لا يمكنك منح صلاحيات لا تملكها (${unauthorized.slice(0, 3).join(', ')}).`
      };
    }
  }

  return { ok: true };
}

module.exports = {
  PERMISSION_GROUPS,
  ALL_PERMISSION_KEYS,
  SYSTEM_ROLES,
  sanitizePermissionList,
  getAllRoles,
  getRoleDefinition,
  getRoleRank,
  isSuperAdminUser,
  isAdminTierRole,
  getUserEffectivePermissions,
  hasPermission,
  hasAnyPermission,
  isLegacyAdminCompatible,
  validatePrivilegeBoundaries
};
