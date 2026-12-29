'use strict';

/**
 * Admin Security, RBAC, 2FA (TOTP), Telegram OTP, Sessions & System Info Routes
 * - Enforces granular server-side RBAC permissions on EVERY endpoint
 * - Protects Super Admin account from modification/deletion by other users
 * - Prevents privilege escalation (users cannot grant permissions/roles above themselves)
 * - Encrypts TOTP secrets at rest with AES-256-GCM and stores hashed recovery codes only
 * - Never exposes raw OTP tokens, TOTP secrets, PINs, or secrets in API responses or audit logs
 */

const rbacService = require('./rbacService');
const totpSecurity = require('./totpSecurity');
const telegramOtpService = require('./telegramOtpService');
const deviceCrypto = require('./deviceCrypto');
const securityStore = require('./securityStore');
const authSecurity = require('./authSecurity');
const dataStore = require('./dataStore');
const systemMode = require('./systemMode');
const supabaseClient = require('./supabaseClient');

function getSessionPerms(req) {
  return Array.isArray(req?.authSession?.permissions) ? req.authSession.permissions : [];
}

function isActorSuperAdmin(req) {
  return Boolean(req?.authSession?.isSuperAdmin || req?.authSession?.role === 'super_admin');
}

function resolveUserDesiredPermsForCheck(body, customRoles) {
  if (body?.useCustomPermissions && Array.isArray(body?.permissions)) {
    return rbacService.sanitizePermissionList(body.permissions);
  }
  const grant = body?.customPermissions && Array.isArray(body.customPermissions.grant)
    ? rbacService.sanitizePermissionList(body.customPermissions.grant)
    : [];
  const roleDef = rbacService.getRoleDefinition(body?.role || 'cashier', customRoles);
  return Array.from(new Set([...(roleDef.permissions || []), ...grant]));
}

function validatePinAgainstPolicy(rawPin, settings) {
  const clean = authSecurity.normalizePinDigits(rawPin || '');
  const { pinMinLength } = authSecurity.getPinLockoutPolicy(settings);
  if (!clean) return { ok: false, error: 'يرجى إدخال رمز PIN.' };
  if (!/^\d{4,6}$/.test(clean)) return { ok: false, error: 'يجب أن يتكون رمز PIN من أرقام فقط (4 إلى 6 أرقام).' };
  if (clean.length < pinMinLength) {
    return { ok: false, error: `سياسة الأمان الحالية تشترط أن يكون طول رمز PIN على الأقل ${pinMinLength} أرقام.` };
  }
  return { ok: true, pin: clean };
}

function registerAdminSecurityRoutes(app, { requireAuth, requirePermission, requireAnyPermission }) {
  // Pending TOTP setup secrets kept strictly in memory until user confirms 6-digit code (10 min TTL)
  const pending2FASetups = new Map();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of pending2FASetups.entries()) {
      if (v.expiresAt < now) pending2FASetups.delete(k);
    }
  }, 60 * 1000);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  // ── 1. الأدوار والصلاحيات (RBAC Roles) ──
  app.get('/api/admin/roles', requireAnyPermission(['users.view', 'users.manage_roles', 'security.view']), async (req, res) => {
    try {
      const settings = (await dataStore.getSettingsAsync()) || {};
      const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      res.json({
        success: true,
        roles: rbacService.getAllRoles(customRoles),
        permissionGroups: rbacService.PERMISSION_GROUPS,
        allPermissions: rbacService.ALL_PERMISSION_KEYS
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/roles', requirePermission('users.manage_roles'), async (req, res) => {
    try {
      const { id, name, description, permissions, color, icon, rank } = req.body || {};
      const cleanName = String(name || '').trim();
      if (!cleanName) return res.status(400).json({ success: false, error: 'يرجى كتابة اسم الدور المخصص.' });

      const cleanPerms = rbacService.sanitizePermissionList(permissions || []);
      const actorSuper = isActorSuperAdmin(req);
      const actorPerms = new Set(getSessionPerms(req));
      if (!actorSuper) {
        const illegal = cleanPerms.filter(p => !actorPerms.has(p));
        if (illegal.length > 0) {
          return res.status(403).json({
            success: false,
            error: `غير مصرح: لا يمكنك إنشاء دور يحتوي صلاحيات لا تملكها (${illegal.slice(0, 3).join(', ')}).`
          });
        }
      }

      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const existing = Array.isArray(settings.customRoles) ? [...settings.customRoles] : [];
      const rawId = id ? String(id).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : `role_${Date.now().toString(36)}`;
      if (rbacService.SYSTEM_ROLES[rawId]) {
        return res.status(400).json({ success: false, error: 'لا يمكن تعديل أو استبدال الأدوار الأساسية للنظام.' });
      }

      const nowIso = new Date().toISOString();
      const idx = existing.findIndex(r => r && r.id === rawId);
      const roleObj = {
        id: rawId,
        name: cleanName.slice(0, 80),
        shortName: cleanName.slice(0, 40),
        description: String(description || '').trim().slice(0, 220),
        permissions: cleanPerms,
        isSystem: false,
        color: String(color || '#6366f1').slice(0, 24),
        icon: String(icon || '🏷️').slice(0, 8),
        rank: Math.min(70, Math.max(10, parseInt(rank) || 45)),
        createdAt: idx >= 0 ? (existing[idx].createdAt || nowIso) : nowIso,
        updatedAt: nowIso
      };

      if (idx >= 0) existing[idx] = roleObj;
      else existing.push(roleObj);

      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        customRoles: existing,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: idx >= 0 ? 'RBAC_ROLE_UPDATED' : 'RBAC_ROLE_CREATED',
        category: 'users',
        targetId: roleObj.id,
        targetLabel: roleObj.name,
        details: { permissionsCount: cleanPerms.length }
      });

      res.json({ success: true, role: roleObj, roles: rbacService.getAllRoles(existing) });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/admin/roles/:roleId', requirePermission('users.manage_roles'), async (req, res) => {
    try {
      const roleId = String(req.params.roleId || '').trim();
      if (rbacService.SYSTEM_ROLES[roleId]) {
        return res.status(400).json({ success: false, error: 'لا يمكن حذف الأدوار الأساسية للنظام.' });
      }
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const existing = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      const found = existing.find(r => r && r.id === roleId);
      if (!found) return res.status(404).json({ success: false, error: 'الدور غير موجود.' });

      const usersUsing = authSecurity.getConfiguredSecurityUsers(settings).filter(u => u.role === roleId);
      if (usersUsing.length > 0) {
        return res.status(400).json({
          success: false,
          error: `لا يمكن حذف هذا الدور لأنه مرتبط بـ ${usersUsing.length} مستخدم. انقل المستخدمين لدور آخر أولاً.`
        });
      }

      const next = existing.filter(r => r && r.id !== roleId);
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        customRoles: next,
        settingsUpdatedAt: new Date().toISOString(),
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: 'RBAC_ROLE_DELETED',
        category: 'users',
        targetId: roleId,
        targetLabel: found.name
      });

      res.json({ success: true, roles: rbacService.getAllRoles(next) });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 2. عمليات المستخدمين الفردية (User Lifecycle CRUD + Activity) ──
  app.post('/api/admin/users/create', requirePermission('users.create'), async (req, res) => {
    try {
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) return res.status(400).json({ success: false, error: 'يرجى كتابة اسم المستخدم.' });

      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      const users = authSecurity.getConfiguredSecurityUsers(settings);
      const pinCheck = validatePinAgainstPolicy(body.pin, settings);
      if (!pinCheck.ok) return res.status(400).json({ success: false, error: pinCheck.error });

      // Ensure PIN is unique
      if (users.some(u => u.pin && deviceCrypto.verifyPin(pinCheck.pin, u.pin))) {
        return res.status(400).json({ success: false, error: 'رمز PIN مستخدم بالفعل لموظف آخر. اختر رمزاً مختلفاً.' });
      }

      const validRoleIds = new Set(rbacService.getAllRoles(customRoles).map(r => r.id));
      const desiredRole = validRoleIds.has(String(body.role || '')) ? String(body.role) : 'cashier';
      const desiredPerms = resolveUserDesiredPermsForCheck({ ...body, role: desiredRole }, customRoles);

      const privCheck = rbacService.validatePrivilegeBoundaries({
        actor: req.authSession,
        actorPermissions: getSessionPerms(req),
        actorIsSuperAdmin: isActorSuperAdmin(req),
        targetExisting: null,
        desiredRole,
        desiredPermissions: desiredPerms,
        customRoles
      });
      if (!privCheck.ok) return res.status(privCheck.status || 403).json({ success: false, error: privCheck.error });

      const nowIso = new Date().toISOString();
      const uid = `u-${desiredRole}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const isAdminTier = rbacService.isAdminTierRole(desiredRole);
      const newUser = {
        id: uid,
        name: name.slice(0, 80),
        pin: deviceCrypto.hashPin(pinCheck.pin),
        pinLength: pinCheck.pin.length,
        role: desiredRole,
        active: body.active !== false,
        disabledUntil: null,
        hideCosts: isAdminTier ? false : (body.hideCosts !== false),
        telegramChatId: String(body.telegramChatId || '').trim().slice(0, 32),
        telegramLoginOtpEnabled: body.telegramLoginOtpEnabled !== false,
        phone: String(body.phone || '').trim().slice(0, 32),
        jobTitle: String(body.jobTitle || '').trim().slice(0, 60),
        useCustomPermissions: Boolean(body.useCustomPermissions),
        permissions: Array.isArray(body.permissions) ? rbacService.sanitizePermissionList(body.permissions) : [],
        customPermissions: body.customPermissions && typeof body.customPermissions === 'object' ? {
          grant: rbacService.sanitizePermissionList(body.customPermissions.grant || []),
          deny: rbacService.sanitizePermissionList(body.customPermissions.deny || [])
        } : { grant: [], deny: [] },
        totpEnabled: false,
        totpSecretEnc: '',
        totpEnabledAt: null,
        totpRecoveryCodes: [],
        lastLoginAt: null,
        lastLoginIp: null,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const rawList = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      rawList.push(newUser);
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawList,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_CREATED',
        category: 'users',
        targetId: newUser.id,
        targetLabel: newUser.name,
        details: { role: newUser.role, active: newUser.active }
      });

      const refreshedUsers = authSecurity.getConfiguredSecurityUsers({ ...settings, securityUsers: rawList });
      const createdSafe = authSecurity.sanitizeUserForAdminList(
        refreshedUsers.find(u => u.id === uid),
        settings,
        refreshedUsers
      );
      res.json({ success: true, user: createdSafe });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.patch('/api/admin/users/:userId', requireAnyPermission(['users.edit', 'users.manage_roles']), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const body = req.body || {};
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const targetIdx = rawUsers.findIndex(u => u && u.id === targetId);
      if (targetIdx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });

      const targetParsed = parsedUsers.find(u => u.id === targetId);
      const validRoleIds = new Set(rbacService.getAllRoles(customRoles).map(r => r.id));
      const actorPerms = getSessionPerms(req);
      const actorSuper = isActorSuperAdmin(req);

      const isChangingRoleOrPerms =
        body.role !== undefined ||
        body.permissions !== undefined ||
        body.customPermissions !== undefined ||
        body.useCustomPermissions !== undefined;

      if (isChangingRoleOrPerms && !actorSuper && !rbacService.hasPermission(actorPerms, 'users.manage_roles')) {
        return res.status(403).json({ success: false, error: 'ليس لديك صلاحية تعديل الأدوار أو الصلاحيات.' });
      }

      // منع المستخدم من ترقية نفسه أو منح نفسه صلاحيات إضافية
      if (req.authSession?.userId === targetId && !actorSuper && isChangingRoleOrPerms) {
        return res.status(403).json({ success: false, error: 'غير مصرح: لا يمكنك تعديل دورك أو صلاحياتك بنفسك.' });
      }

      const desiredRole = body.role !== undefined && validRoleIds.has(String(body.role))
        ? String(body.role)
        : targetParsed.role;

      const desiredPerms = isChangingRoleOrPerms
        ? resolveUserDesiredPermsForCheck({ ...targetParsed, ...body, role: desiredRole }, customRoles)
        : undefined;

      const privCheck = rbacService.validatePrivilegeBoundaries({
        actor: req.authSession,
        actorPermissions: actorPerms,
        actorIsSuperAdmin: actorSuper,
        targetExisting: targetParsed,
        desiredRole,
        desiredPermissions: desiredPerms,
        customRoles
      });
      if (!privCheck.ok) return res.status(privCheck.status || 403).json({ success: false, error: privCheck.error });

      // حماية آخر مدير عام نشط
      const nextActive = body.active !== undefined ? Boolean(body.active) : targetParsed.rawActive;
      if (rbacService.isAdminTierRole(targetParsed.role) && (!nextActive || !rbacService.isAdminTierRole(desiredRole))) {
        const otherActiveAdmins = parsedUsers.filter(u => u.id !== targetId && u.active && rbacService.isAdminTierRole(u.role));
        if (otherActiveAdmins.length === 0) {
          return res.status(400).json({ success: false, error: 'لا يمكن تعطيل أو خفض صلاحية آخر حساب مدير نشط في النظام.' });
        }
      }

      const nowIso = new Date().toISOString();
      const prevRaw = rawUsers[targetIdx];
      const updated = {
        ...prevRaw,
        name: body.name !== undefined ? String(body.name || '').trim().slice(0, 80) || prevRaw.name : prevRaw.name,
        role: desiredRole,
        active: nextActive,
        disabledUntil: body.disabledUntil !== undefined ? (body.disabledUntil || null) : (prevRaw.disabledUntil || null),
        hideCosts: rbacService.isAdminTierRole(desiredRole) ? false : (body.hideCosts !== undefined ? Boolean(body.hideCosts) : prevRaw.hideCosts),
        telegramChatId: body.telegramChatId !== undefined ? String(body.telegramChatId || '').trim().slice(0, 32) : (prevRaw.telegramChatId || ''),
        telegramLoginOtpEnabled: body.telegramLoginOtpEnabled !== undefined ? Boolean(body.telegramLoginOtpEnabled) : (prevRaw.telegramLoginOtpEnabled !== false),
        phone: body.phone !== undefined ? String(body.phone || '').trim().slice(0, 32) : (prevRaw.phone || ''),
        jobTitle: body.jobTitle !== undefined ? String(body.jobTitle || '').trim().slice(0, 60) : (prevRaw.jobTitle || ''),
        useCustomPermissions: body.useCustomPermissions !== undefined ? Boolean(body.useCustomPermissions) : Boolean(prevRaw.useCustomPermissions),
        permissions: body.permissions !== undefined ? rbacService.sanitizePermissionList(body.permissions) : (prevRaw.permissions || []),
        customPermissions: body.customPermissions !== undefined && typeof body.customPermissions === 'object' ? {
          grant: rbacService.sanitizePermissionList(body.customPermissions.grant || []),
          deny: rbacService.sanitizePermissionList(body.customPermissions.deny || [])
        } : (prevRaw.customPermissions || { grant: [], deny: [] }),
        updatedAt: nowIso
      };

      rawUsers[targetIdx] = updated;
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      if (!nextActive || (updated.disabledUntil && new Date(updated.disabledUntil).getTime() > Date.now())) {
        await securityStore.revokeSessionsByUserId(targetId, 'USER_DISABLED').catch(() => {});
      }

      const prevEff = rbacService.getUserEffectivePermissions(targetParsed, customRoles, parsedUsers);
      const nextEff = rbacService.getUserEffectivePermissions(updated, customRoles, parsedUsers);
      const prevSet = new Set(prevEff);
      const nextSet = new Set(nextEff);
      const addedPermissions = nextEff.filter(p => !prevSet.has(p));
      const removedPermissions = prevEff.filter(p => !nextSet.has(p));

      await securityStore.appendAuditLog({
        ...actor,
        action: isChangingRoleOrPerms ? 'USER_PERMISSIONS_UPDATED' : 'USER_UPDATED',
        category: 'users',
        targetId,
        targetLabel: updated.name,
        details: {
          prevRole: targetParsed.role,
          role: updated.role,
          active: updated.active,
          useCustomPermissions: updated.useCustomPermissions,
          addedCount: addedPermissions.length,
          removedCount: removedPermissions.length,
          addedPermissions: addedPermissions.slice(0, 40),
          removedPermissions: removedPermissions.slice(0, 40)
        }
      });

      const refreshed = authSecurity.getConfiguredSecurityUsers({ ...settings, securityUsers: rawUsers });
      res.json({
        success: true,
        user: authSecurity.sanitizeUserForAdminList(refreshed.find(u => u.id === targetId), settings, refreshed)
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/users/:userId/toggle-active', requirePermission('users.edit'), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const idx = rawUsers.findIndex(u => u && u.id === targetId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });

      const target = parsedUsers.find(u => u.id === targetId);
      const nextActive = req.body?.active !== undefined ? Boolean(req.body.active) : !target.rawActive;

      if (target.role === 'super_admin' && !isActorSuperAdmin(req)) {
        return res.status(403).json({ success: false, error: 'محمي: لا يمكن تعطيل حساب Super Admin.' });
      }
      if (!nextActive && rbacService.isAdminTierRole(target.role)) {
        const others = parsedUsers.filter(u => u.id !== targetId && u.active && rbacService.isAdminTierRole(u.role));
        if (others.length === 0) {
          return res.status(400).json({ success: false, error: 'لا يمكن تعطيل آخر حساب مدير نشط.' });
        }
      }

      const disabledUntil = !nextActive && req.body?.disabledUntil ? String(req.body.disabledUntil) : null;
      const nowIso = new Date().toISOString();
      rawUsers[idx] = { ...rawUsers[idx], active: nextActive, disabledUntil, updatedAt: nowIso };
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      let revokedCount = 0;
      if (!nextActive) {
        revokedCount = await securityStore.revokeSessionsByUserId(targetId, 'USER_DISABLED').catch(() => 0);
      }

      await securityStore.appendAuditLog({
        ...actor,
        action: nextActive ? 'USER_ENABLED' : 'USER_DISABLED',
        category: 'users',
        targetId,
        targetLabel: target.name,
        details: { revokedSessions: revokedCount, disabledUntil }
      });

      res.json({
        success: true,
        active: nextActive,
        revokedSessions: revokedCount,
        message: nextActive ? `تم تفعيل حساب "${target.name}" بنجاح.` : `تم تعطيل حساب "${target.name}" وإنهاء جلساته النشطة.`
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/users/:userId/reset-pin', requirePermission('users.reset_pin'), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const idx = rawUsers.findIndex(u => u && u.id === targetId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });

      const target = parsedUsers.find(u => u.id === targetId);
      if (target.role === 'super_admin' && !isActorSuperAdmin(req) && req.authSession?.userId !== targetId) {
        return res.status(403).json({ success: false, error: 'محمي: لا يمكن تغيير رمز دخول Super Admin.' });
      }

      const pinCheck = validatePinAgainstPolicy(req.body?.pin, settings);
      if (!pinCheck.ok) return res.status(400).json({ success: false, error: pinCheck.error });

      const dup = parsedUsers.some(u => u.id !== targetId && u.pin && deviceCrypto.verifyPin(pinCheck.pin, u.pin));
      if (dup) return res.status(400).json({ success: false, error: 'رمز PIN مستخدم بالفعل لموظف آخر.' });

      const nowIso = new Date().toISOString();
      rawUsers[idx] = {
        ...rawUsers[idx],
        pin: deviceCrypto.hashPin(pinCheck.pin),
        pinLength: pinCheck.pin.length,
        updatedAt: nowIso
      };
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      const revokedCount = await securityStore.revokeSessionsByUserId(targetId, 'PIN_RESET', req.authSession?.sessionId || null).catch(() => 0);

      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_PIN_RESET',
        category: 'security',
        targetId,
        targetLabel: target.name,
        details: { revokedSessions: revokedCount }
      });

      res.json({ success: true, message: `تم إعادة تعيين رمز PIN للمستخدم "${target.name}" بنجاح.` });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/admin/users/:userId', requirePermission('users.delete'), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const target = parsedUsers.find(u => u.id === targetId);
      if (!target) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });

      if (req.authSession?.userId === targetId) {
        return res.status(400).json({ success: false, error: 'لا يمكنك حذف حسابك النشط حالياً.' });
      }
      if (target.role === 'super_admin' || rbacService.isSuperAdminUser(target, parsedUsers)) {
        return res.status(403).json({ success: false, error: 'محمي: لا يمكن حذف حساب Super Admin.' });
      }
      if (rbacService.isAdminTierRole(target.role)) {
        const others = parsedUsers.filter(u => u.id !== targetId && u.active && rbacService.isAdminTierRole(u.role));
        if (others.length === 0) {
          return res.status(400).json({ success: false, error: 'لا يمكن حذف آخر حساب مدير نشط.' });
        }
      }

      const next = rawUsers.filter(u => u && u.id !== targetId);
      const nowIso = new Date().toISOString();
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: next,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.revokeSessionsByUserId(targetId, 'USER_DELETED').catch(() => {});
      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_DELETED',
        category: 'users',
        targetId,
        targetLabel: target.name,
        details: { preservedAuditLogs: true, role: target.role }
      });

      res.json({ success: true, message: `تم حذف المستخدم "${target.name}" مع الاحتفاظ بكافة السجلات السابقة.` });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/admin/users/:userId/activity', requireAnyPermission(['users.view', 'audit.view']), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const [secLogs, legacyLogs] = await Promise.all([
        securityStore.listAuditLogs(400).catch(() => []),
        dataStore.getAuditLogsAsync(false).catch(() => [])
      ]);
      const merged = [...secLogs, ...legacyLogs]
        .filter(l => l && (l.actorId === targetId || l.targetId === targetId))
        .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
        .slice(0, 100);
      res.json({ success: true, logs: merged });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // نسخ صلاحيات مستخدم إلى مستخدم آخر (مع منع تصعيد الصلاحيات وتسجيل كامل في التدقيق)
  app.post('/api/admin/users/:userId/copy-permissions', requirePermission('users.manage_roles'), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const sourceUserId = String(req.body?.sourceUserId || '').trim();
      if (!sourceUserId) return res.status(400).json({ success: false, error: 'يرجى تحديد المستخدم المصدر لنسخ صلاحياته.' });
      if (targetId === sourceUserId) return res.status(400).json({ success: false, error: 'لا يمكن نسخ الصلاحيات من نفس الحساب.' });

      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const targetIdx = rawUsers.findIndex(u => u && u.id === targetId);
      const source = parsedUsers.find(u => u && u.id === sourceUserId);
      const target = parsedUsers.find(u => u && u.id === targetId);
      if (targetIdx === -1 || !target) return res.status(404).json({ success: false, error: 'المستخدم المستهدف غير موجود.' });
      if (!source) return res.status(404).json({ success: false, error: 'المستخدم المصدر غير موجود.' });

      const sourceEffective = rbacService.getUserEffectivePermissions(source, customRoles, parsedUsers);
      const privCheck = rbacService.validatePrivilegeBoundaries({
        actor: req.authSession,
        actorPermissions: getSessionPerms(req),
        actorIsSuperAdmin: isActorSuperAdmin(req),
        targetExisting: target,
        desiredRole: target.role,
        desiredPermissions: sourceEffective,
        customRoles
      });
      if (!privCheck.ok) return res.status(privCheck.status || 403).json({ success: false, error: privCheck.error });

      const nowIso = new Date().toISOString();
      const copyHideCosts = source.hideCosts === true && !sourceEffective.includes('products.view_cost');
      rawUsers[targetIdx] = {
        ...rawUsers[targetIdx],
        useCustomPermissions: true,
        permissions: sourceEffective,
        customPermissions: { grant: [], deny: [] },
        hideCosts: rbacService.isAdminTierRole(target.role) ? false : copyHideCosts,
        updatedAt: nowIso
      };

      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_PERMISSIONS_COPIED',
        category: 'users',
        targetId,
        targetLabel: target.name,
        details: { fromUserId: source.id, fromUserName: source.name, copiedCount: sourceEffective.length }
      });

      const refreshed = authSecurity.getConfiguredSecurityUsers({ ...settings, securityUsers: rawUsers });
      res.json({
        success: true,
        message: `تم نسخ ${sourceEffective.length} صلاحية من "${source.name}" إلى "${target.name}" بنجاح.`,
        user: authSecurity.sanitizeUserForAdminList(refreshed.find(u => u.id === targetId), settings, refreshed)
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // معاينة ما يستطيع المستخدم مشاهدته وتنفيذه قبل حفظ الصلاحيات
  app.post('/api/admin/permissions/preview', requireAnyPermission(['users.view', 'users.manage_roles']), async (req, res) => {
    try {
      const body = req.body || {};
      const settings = (await dataStore.getSettingsAsync()) || {};
      const customRoles = Array.isArray(settings.customRoles) ? settings.customRoles : [];
      const mockUser = {
        id: 'preview',
        role: String(body.role || 'cashier'),
        useCustomPermissions: Boolean(body.useCustomPermissions),
        permissions: Array.isArray(body.permissions) ? body.permissions : [],
        hideCosts: body.hideCosts !== undefined ? Boolean(body.hideCosts) : false,
        customPermissions: body.customPermissions && typeof body.customPermissions === 'object' ? body.customPermissions : undefined
      };
      const effective = rbacService.getUserEffectivePermissions(mockUser, customRoles, []);
      const preview = rbacService.buildPermissionPreview(effective);
      res.json({ success: true, preview, effectivePermissions: effective });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 3. إدارة الجلسات النشطة (Active Sessions Management) ──
  app.get('/api/admin/sessions', requireAnyPermission(['security.view', 'security.manage_sessions']), async (req, res) => {
    try {
      const sessions = await securityStore.listSessions();
      const nowMs = Date.now();
      const currentSessionId = req.authSession?.sessionId || null;
      const active = sessions
        .filter(s => s && !s.revokedAt && (!s.absoluteExpiresAt || new Date(s.absoluteExpiresAt).getTime() > nowMs) && (!s.idleExpiresAt || new Date(s.idleExpiresAt).getTime() > nowMs))
        .map(s => ({
          sessionId: s.sessionId,
          userId: s.userId,
          userName: s.userName,
          role: s.role,
          deviceId: s.deviceId,
          deviceCode: s.deviceCode || '—',
          ipMeta: s.ipMeta || '—',
          userAgentMeta: s.userAgentMeta || '',
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          idleExpiresAt: s.idleExpiresAt,
          absoluteExpiresAt: s.absoluteExpiresAt,
          isCurrent: s.sessionId === currentSessionId
        }))
        .sort((a, b) => new Date(b.lastActivityAt || 0).getTime() - new Date(a.lastActivityAt || 0).getTime());

      res.json({ success: true, sessions: active, total: active.length });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/admin/sessions/:sessionId', requirePermission('security.manage_sessions'), async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || '').trim();
      const count = await securityStore.revokeSessionById(sessionId, 'ADMIN_TERMINATED');
      if (count === 0) return res.status(404).json({ success: false, error: 'الجلسة غير موجودة أو منتهية بالفعل.' });
      const isSelf = req.authSession?.sessionId === sessionId;
      if (isSelf) authSecurity.clearAuthCookies(res);
      const actor = authSecurity.getAuditActor(req);
      await securityStore.appendAuditLog({
        ...actor,
        action: 'SESSION_TERMINATED',
        category: 'security',
        targetId: sessionId,
        details: { terminatedCurrent: isSelf }
      });
      res.json({ success: true, loggedOutCurrent: isSelf, message: 'تم إنهاء الجلسة بنجاح.' });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/sessions/revoke-all', requirePermission('security.manage_sessions'), async (req, res) => {
    try {
      const includeCurrent = Boolean(req.body?.includeCurrent);
      const exceptTokenHash = (!includeCurrent && req.authSession?.tokenHash) ? req.authSession.tokenHash : null;
      const count = await securityStore.revokeAllSessions({
        exceptTokenHash,
        reason: includeCurrent ? 'LOGOUT_ALL_DEVICES' : 'LOGOUT_OTHER_DEVICES'
      });
      if (includeCurrent) authSecurity.clearAuthCookies(res);
      const actor = authSecurity.getAuditActor(req);
      await securityStore.appendAuditLog({
        ...actor,
        action: includeCurrent ? 'SESSIONS_REVOKED_ALL' : 'SESSIONS_REVOKED_OTHERS',
        category: 'security',
        details: { count }
      });
      res.json({
        success: true,
        count,
        loggedOutCurrent: includeCurrent,
        message: includeCurrent
          ? `تم تسجيل الخروج من جميع الأجهزة (${count} جلسة).`
          : `تم إنهاء جميع الجلسات الأخرى (${count} جلسة).`
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/sessions/revoke-user/:userId', requirePermission('security.manage_sessions'), async (req, res) => {
    try {
      const targetUserId = String(req.params.userId || '').trim();
      const count = await securityStore.revokeSessionsByUserId(targetUserId, 'ADMIN_LOGOUT_USER');
      const actor = authSecurity.getAuditActor(req);
      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_SESSIONS_REVOKED',
        category: 'security',
        targetId: targetUserId,
        details: { count }
      });
      res.json({ success: true, count, message: `تم إنهاء ${count} جلسة للمستخدم.` });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 4. المصادقة الثنائية Google Authenticator (TOTP 2FA) ──
  app.get('/api/admin/2fa/status', requireAuth, async (req, res) => {
    try {
      const settings = (await dataStore.getSettingsAsync()) || {};
      const users = authSecurity.getConfiguredSecurityUsers(settings);
      const me = users.find(u => u.id === req.authSession?.userId);
      const canManageAll = isActorSuperAdmin(req) || rbacService.hasPermission(getSessionPerms(req), 'security.manage_2fa');
      res.json({
        success: true,
        me: me ? {
          id: me.id,
          name: me.name,
          totpEnabled: Boolean(me.totpEnabled),
          totpEnabledAt: me.totpEnabledAt || null,
          recoveryCodesRemaining: (me.totpRecoveryCodes || []).filter(c => c && !c.usedAt).length
        } : null,
        policy: {
          require2FAForAll: Boolean(settings.require2FAForAll),
          require2FAForAdmins: Boolean(settings.require2FAForAdmins)
        },
        users: canManageAll ? users.map(u => ({
          id: u.id,
          name: u.name,
          role: u.role,
          totpEnabled: Boolean(u.totpEnabled),
          totpEnabledAt: u.totpEnabledAt || null,
          recoveryCodesRemaining: (u.totpRecoveryCodes || []).filter(c => c && !c.usedAt).length
        })) : []
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/2fa/setup', requireAuth, async (req, res) => {
    try {
      const userId = req.authSession?.userId;
      if (!userId) return res.status(401).json({ success: false, error: 'يرجى تسجيل الدخول أولاً.' });
      const settings = (await dataStore.getSettingsAsync()) || {};
      const secret = totpSecurity.generateTotpSecret(20);
      const issuer = String(settings.companyName || 'AbuRamez Admin').trim().slice(0, 40) || 'AbuRamez Admin';
      const accountName = req.authSession.userName || userId;
      const otpauthUri = totpSecurity.buildOtpAuthUri({ secretBase32: secret, accountName, issuer });
      const qrSvg = totpSecurity.generateQrSvg(otpauthUri, { size: 220, margin: 3 });

      pending2FASetups.set(userId, {
        secret,
        expiresAt: Date.now() + 10 * 60 * 1000
      });

      res.json({
        success: true,
        qrSvg,
        manualKey: secret.match(/.{1,4}/g)?.join(' ') || secret,
        accountName,
        issuer,
        expiresInMinutes: 10
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/2fa/confirm', requireAuth, async (req, res) => {
    try {
      const userId = req.authSession?.userId;
      const code = String(req.body?.code || '').trim();
      const pending = pending2FASetups.get(userId);
      if (!pending || pending.expiresAt < Date.now()) {
        pending2FASetups.delete(userId);
        return res.status(400).json({ success: false, error: 'انتهت جلسة إعداد المصادقة الثنائية. اضغط "بدء التفعيل" مجدداً.' });
      }
      const check = totpSecurity.verifyTotpCode(pending.secret, code, { window: 1 });
      if (!check.ok) {
        return res.status(400).json({ success: false, error: 'رمز التحقق غير صحيح. تأكد من إدخال الأرقام الـ 6 الظاهرة في Google Authenticator.' });
      }

      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const idx = rawUsers.findIndex(u => u && u.id === userId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'تعذر العثور على حسابك.' });

      const masterKey = authSecurity.getTotpMasterKey(settings);
      const encryptedSecret = totpSecurity.encryptSecret(pending.secret, masterKey);
      const { plain, hashed } = totpSecurity.generateRecoveryCodes(8);
      const nowIso = new Date().toISOString();

      rawUsers[idx] = {
        ...rawUsers[idx],
        totpEnabled: true,
        totpSecretEnc: encryptedSecret,
        totpEnabledAt: nowIso,
        totpRecoveryCodes: hashed,
        updatedAt: nowIso
      };
      pending2FASetups.delete(userId);

      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_2FA_ENABLED',
        category: 'security',
        targetId: userId,
        targetLabel: req.authSession.userName
      });

      res.json({
        success: true,
        message: 'تم تفعيل المصادقة الثنائية (Google Authenticator) بنجاح! احفظ رموز الاسترداد في مكان آمن الآن.',
        recoveryCodes: plain
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/2fa/disable', requireAuth, async (req, res) => {
    try {
      const userId = req.authSession?.userId;
      const { code, isRecoveryCode } = req.body || {};
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const idx = rawUsers.findIndex(u => u && u.id === userId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });

      const target = rawUsers[idx];
      if (!target.totpEnabled || !target.totpSecretEnc) {
        return res.status(400).json({ success: false, error: 'المصادقة الثنائية غير مفعّلة على حسابك.' });
      }
      if (settings.require2FAForAll && !isActorSuperAdmin(req)) {
        return res.status(403).json({ success: false, error: 'سياسة النظام تفرض تفعيل المصادقة الثنائية على جميع المستخدمين.' });
      }

      let ok = false;
      if (isRecoveryCode) {
        ok = totpSecurity.verifyAndConsumeRecoveryCode(code, target.totpRecoveryCodes || []).ok;
      } else {
        const secret = totpSecurity.decryptSecret(target.totpSecretEnc, authSecurity.getTotpMasterKey(settings));
        ok = totpSecurity.verifyTotpCode(secret, code, { window: 1 }).ok;
      }
      if (!ok) {
        return res.status(401).json({ success: false, error: 'رمز التحقق غير صحيح. لا يمكن تعطيل المصادقة الثنائية دون تحقق.' });
      }

      const nowIso = new Date().toISOString();
      rawUsers[idx] = {
        ...target,
        totpEnabled: false,
        totpSecretEnc: '',
        totpEnabledAt: null,
        totpRecoveryCodes: [],
        updatedAt: nowIso
      };
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });

      await securityStore.appendAuditLog({
        ...actor,
        action: 'USER_2FA_DISABLED',
        category: 'security',
        targetId: userId,
        targetLabel: target.name
      });

      res.json({ success: true, message: 'تم إلغاء تفعيل المصادقة الثنائية لحسابك.' });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/2fa/regenerate-recovery', requireAuth, async (req, res) => {
    try {
      const userId = req.authSession?.userId;
      const code = String(req.body?.code || '').trim();
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const idx = rawUsers.findIndex(u => u && u.id === userId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });
      const target = rawUsers[idx];
      if (!target.totpEnabled || !target.totpSecretEnc) {
        return res.status(400).json({ success: false, error: 'المصادقة الثنائية غير مفعّلة.' });
      }
      const secret = totpSecurity.decryptSecret(target.totpSecretEnc, authSecurity.getTotpMasterKey(settings));
      if (!totpSecurity.verifyTotpCode(secret, code, { window: 1 }).ok) {
        return res.status(401).json({ success: false, error: 'يرجى إدخال رمز 6 أرقام صحيح لتوليد رموز استرداد جديدة.' });
      }
      const { plain, hashed } = totpSecurity.generateRecoveryCodes(8);
      rawUsers[idx] = { ...target, totpRecoveryCodes: hashed, updatedAt: new Date().toISOString() };
      await dataStore.saveSettings({ securityUsers: rawUsers });
      await securityStore.appendAuditLog({
        ...authSecurity.getAuditActor(req),
        action: 'USER_2FA_RECOVERY_REGENERATED',
        category: 'security',
        targetId: userId,
        targetLabel: target.name
      });
      res.json({ success: true, recoveryCodes: plain, message: 'تم توليد 8 رموز استرداد جديدة وإبطال القديمة.' });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/2fa/admin-reset/:userId', requirePermission('security.manage_2fa'), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const idx = rawUsers.findIndex(u => u && u.id === targetId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });
      const target = parsedUsers.find(u => u.id === targetId);
      if (target.role === 'super_admin' && !isActorSuperAdmin(req)) {
        return res.status(403).json({ success: false, error: 'محمي: لا يمكن إعادة تعيين 2FA لحساب Super Admin.' });
      }
      const nowIso = new Date().toISOString();
      rawUsers[idx] = { ...rawUsers[idx], totpEnabled: false, totpSecretEnc: '', totpEnabledAt: null, totpRecoveryCodes: [], updatedAt: nowIso };
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({ securityUsers: rawUsers, settingsUpdatedAt: nowIso, settingsUpdatedBy: actor.actorName });
      await securityStore.appendAuditLog({
        ...actor,
        action: 'ADMIN_RESET_USER_2FA',
        category: 'security',
        targetId,
        targetLabel: target.name
      });
      res.json({ success: true, message: `تم إعادة تعيين المصادقة الثنائية للمستخدم "${target.name}".` });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 5. رموز التحقق عبر Telegram (One-Time Verification Tokens) ──
  app.get('/api/admin/telegram-otp/tokens', requireAnyPermission(['security.view', 'security.manage_telegram_otp']), async (req, res) => {
    try {
      const tokens = await securityStore.listOtpTokens(60);
      res.json({
        success: true,
        tokens: tokens.map(telegramOtpService.sanitizeOtpForDisplay)
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/telegram-otp/request', requirePermission('security.manage_telegram_otp'), async (req, res) => {
    try {
      const { userId, action, actionLabel } = req.body || {};
      const { settings, botToken, chatId } = await authSecurity.resolveAuthTelegramSettings();
      if (settings.telegramOtpEnabled === false) {
        return res.status(400).json({ success: false, error: 'ميزة رموز التحقق عبر Telegram معطّلة حالياً من السياسات.' });
      }
      const users = authSecurity.getConfiguredSecurityUsers(settings);
      const targetUser = userId ? users.find(u => u.id === userId) : users.find(u => u.id === req.authSession?.userId);
      const userObj = targetUser || { id: req.authSession.userId, name: req.authSession.userName, role: req.authSession.role };

      const result = await telegramOtpService.createAndSendVerificationToken({
        user: userObj,
        action: action || 'manual_security_check',
        actionLabel: actionLabel || 'تحقق أمني إضافي عبر Telegram',
        baseUrl: authSecurity.buildBaseUrl(req),
        settings,
        botToken,
        chatId: userObj.telegramChatId || chatId,
        requestIp: authSecurity.getClientIp(req)
      });

      if (!result.ok) return res.status(result.status || 400).json({ success: false, error: result.error });
      res.json({
        success: true,
        otpId: result.otpId,
        expiresAt: result.expiresAt,
        telegramSent: result.telegramSent,
        telegramError: result.telegramError,
        message: result.telegramSent
          ? 'تم إنشاء رمز التحقق لمرة واحدة وإرسال الرابط عبر Telegram بنجاح.'
          : `تم إنشاء الطلب (${result.otpId}) لكن تعذر الإرسال: ${result.telegramError || 'تحقق من إعدادات البوت'}`
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/telegram-otp/:otpId/revoke', requirePermission('security.manage_telegram_otp'), async (req, res) => {
    try {
      const otpId = String(req.params.otpId || '').trim();
      const result = await telegramOtpService.revokeOtpToken(otpId, authSecurity.getAuditActor(req), 'ADMIN_REVOKED');
      if (!result.ok) return res.status(result.status || 400).json({ success: false, error: result.error });
      res.json({ success: true, message: 'تم إبطال رابط التحقق بنجاح.' });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/admin/telegram-otp/user/:userId', requireAnyPermission(['security.manage_telegram_otp', 'users.edit']), async (req, res) => {
    try {
      const targetId = String(req.params.userId || '').trim();
      const enabled = Boolean(req.body?.enabled);
      const settings = (await dataStore.getSettingsAsync(true)) || {};
      const parsedUsers = authSecurity.getConfiguredSecurityUsers(settings);
      const rawUsers = Array.isArray(settings.securityUsers) ? [...settings.securityUsers] : [];
      const idx = rawUsers.findIndex(u => u && u.id === targetId);
      if (idx === -1) return res.status(404).json({ success: false, error: 'المستخدم غير موجود.' });
      const target = parsedUsers.find(u => u.id === targetId);
      if (target && rbacService.isSuperAdminUser(target, parsedUsers) && !isActorSuperAdmin(req)) {
        return res.status(403).json({ success: false, error: 'محمي: لا يمكن تعديل تحقق Telegram لحساب Super Admin.' });
      }
      const nowIso = new Date().toISOString();
      rawUsers[idx] = { ...rawUsers[idx], telegramLoginOtpEnabled: enabled, updatedAt: nowIso };
      const actor = authSecurity.getAuditActor(req);
      await dataStore.saveSettings({
        securityUsers: rawUsers,
        settingsUpdatedAt: nowIso,
        settingsUpdatedBy: actor.actorName
      });
      await securityStore.appendAuditLog({
        ...actor,
        action: enabled ? 'USER_TELEGRAM_OTP_ENABLED' : 'USER_TELEGRAM_OTP_DISABLED',
        category: 'security',
        targetId,
        targetLabel: target ? target.name : targetId,
        details: { telegramLoginOtpEnabled: enabled }
      });
      const refreshedUsers = authSecurity.getConfiguredSecurityUsers({ ...settings, securityUsers: rawUsers });
      const safeUser = authSecurity.sanitizeUserForAdminList(
        refreshedUsers.find(u => u.id === targetId),
        settings,
        refreshedUsers
      );
      res.json({
        success: true,
        user: safeUser,
        message: enabled
          ? `تم تفعيل كود تحقق تيليجرام عند الدخول للمستخدم "${safeUser?.name || targetId}".`
          : `تم إلغاء كود تحقق تيليجرام عند الدخول للمستخدم "${safeUser?.name || targetId}".`
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 6. معلومات وتشخيص النظام المتقدم (System Info) ──
  app.get('/api/admin/system-info', requireAnyPermission(['settings.view', 'settings.system_admin', 'backups.view', 'security.view']), async (req, res) => {
    try {
      const settings = (await dataStore.getSettingsAsync()) || {};
      const keyMeta = typeof supabaseClient.getSafeKeyMetadata === 'function' ? supabaseClient.getSafeKeyMetadata() : {};
      const storageModes = securityStore.getStorageModeReport();
      const sysStatus = systemMode.getStatus();
      res.json({
        success: true,
        system: {
          mode: sysStatus.mode,
          isWriteReady: sysStatus.isWriteReady,
          lastCheckedAt: sysStatus.lastCheckedAt,
          uptimeSeconds: Math.floor(process.uptime()),
          nodeVersion: process.version,
          env: process.env.NODE_ENV || 'production',
          appMode: process.env.APP_MODE || 'full',
          storageModes,
          keyMeta,
          settingsUpdatedAt: settings.settingsUpdatedAt || null,
          settingsUpdatedBy: settings.settingsUpdatedBy || null,
          automation: {
            autoBackupEnabled: settings.autoBackupEnabled !== false,
            autoBackupSendTelegram: settings.autoBackupSendTelegram !== false,
            cloudRefreshIntervalMinutes: 3,
            healthCheckIntervalSeconds: 30
          },
          telegramConfigured: Boolean((settings.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN) && (settings.telegramChatId || process.env.TELEGRAM_CHAT_ID)),
          webhookConfigured: Boolean(settings.telegramWebhookSecret || process.env.TELEGRAM_WEBHOOK_SECRET)
        }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
}

module.exports = { registerAdminSecurityRoutes };
