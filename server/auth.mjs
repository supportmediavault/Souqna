import { randomUUID } from 'node:crypto';
import { schemas, parse, fail } from './validation.mjs';
import { publicUser, iso } from './db.mjs';
import { digest } from './security.mjs';

const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

export function installAuth(app, { store, security, ownerEmail }) {
  const { db } = store;
  const recheck = (req, needsUser = false) => {
    const current = security.requireCurrent(req, needsUser);
    security.csrf(req, current);
    return current;
  };
  function findInvite(token) {
    const invitation = db.prepare('SELECT * FROM invites WHERE token_hash=?').get(digest(token));
    if (!invitation || invitation.used_at || invitation.revoked_at || invitation.expires_at <= iso()) fail(404, 'الدعوة غير صالحة أو انتهت صلاحيتها.');
    const state = store.read();
    if (invitation.role === 'merchant' && !state.stores.some(s => s.id === invitation.store_id && s.status === 'active')) fail(409, 'المتجر المرتبط بالدعوة غير نشط.');
    if (invitation.role === 'courier' && !state.couriers.some(c => c.id === invitation.courier_id && c.status === 'active')) fail(409, 'شركة التوصيل المرتبطة بالدعوة غير نشطة.');
    return invitation;
  }
  function createUser({ email, name, role, passwordHash, storeId = null, courierId = null }) {
    const cleanEmail = normalizeEmail(email);
    const cleanName = String(name ?? '').trim();
    if (db.prepare('SELECT id FROM users WHERE email=?').get(cleanEmail)) fail(409, 'يوجد حساب بهذا البريد الإلكتروني.');
    const id = randomUUID();
    db.prepare('INSERT INTO users(id,email,name,role,store_id,courier_id,active,password_hash,created_at) VALUES(?,?,?,?,?,?,1,?,?)').run(id, cleanEmail, cleanName, role, storeId, courierId, passwordHash, iso());
    return publicUser(store.user(id));
  }
  app.get('/api/auth/status', (req, res) => res.json(security.status(req, res)));
  app.post('/api/auth/invite', (req, res) => {
    security.limit('invite-check', req.identity.gate.id, 60, 60000);
    const input = parse(schemas.inviteQuery, req.body);
    const invite = findInvite(input.token);
    res.json({ email: invite.email, role: invite.role, expiresAt: invite.expires_at });
  });
  app.post('/api/auth/setup', async (req, res) => {
    const input = parse(schemas.setup, req.body);
    const cleanEmail = normalizeEmail(input.email);
    security.limit('setup', req.ip, 5, 3600000);
    if (db.prepare("SELECT id FROM users WHERE role='owner'").get()) fail(409, 'تم إعداد حساب المالك مسبقاً.');
    if (ownerEmail && cleanEmail !== normalizeEmail(ownerEmail)) fail(403, 'يرجى استخدام بريد المالك المحدد.');
    const passwordHash = await security.hashPassword(input.password);
    const result = store.tx(() => {
      recheck(req);
      if (db.prepare("SELECT id FROM users WHERE role='owner'").get()) fail(409, 'تم إعداد حساب المالك مسبقاً.');
      const user = createUser({ ...input, email: cleanEmail, role: 'owner', passwordHash });
      store.audit('auth.owner_setup', user, user.id);
      return security.rotate(req, res, user);
    });
    res.json(result);
  });
  app.post('/api/auth/register', async (req, res) => {
    const input = parse(schemas.setup, req.body);
    const cleanEmail = normalizeEmail(input.email);
    security.limit('register', req.ip, 20, 3600000);
    if (req.identity.user) fail(409, 'سجّل الخروج أولاً لإنشاء حساب جديد.');
    if (db.prepare('SELECT id FROM users WHERE email=?').get(cleanEmail)) fail(409, 'يوجد حساب بهذا البريد الإلكتروني.');
    const passwordHash = await security.hashPassword(input.password);
    const result = store.tx(() => {
      const current = recheck(req);
      if (current.user) fail(409, 'سجّل الخروج أولاً لإنشاء حساب جديد.');
      const user = createUser({ ...input, email: cleanEmail, role: 'customer', passwordHash });
      store.audit('auth.registered', user, user.id);
      return security.rotate(req, res, user);
    });
    res.json(result);
  });
  app.post('/api/auth/login', async (req, res) => {
    const input = parse(schemas.login, req.body);
    const cleanEmail = normalizeEmail(input.email);
    security.limit('login-ip', req.ip, 30, 15 * 60000);
    security.limit('login-email', cleanEmail, 8, 15 * 60000);
    const row = db.prepare('SELECT * FROM users WHERE email=?').get(cleanEmail);
    const valid = await security.verifyPassword(input.password, row?.password_hash);
    if (!valid || !row?.active) {
      store.audit('auth.login_failed', null, row?.id ?? null);
      fail(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
    }
    const result = store.tx(() => {
      recheck(req);
      const latest = store.user(row.id);
      if (!latest?.active || latest.password_hash !== row.password_hash) fail(401, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      const user = publicUser(latest);
      store.audit('auth.login', user, user.id);
      return security.rotate(req, res, user);
    });
    res.json(result);
  });
  app.post('/api/auth/forgot-password', (req, res) => {
    const cleanEmail = normalizeEmail(req.body?.email);
    if (!cleanEmail || !cleanEmail.includes('@')) fail(400, 'يرجى إدخال بريد إلكتروني صحيح.');
    security.limit('forgot-password', cleanEmail, 6, 15 * 60000);
    const row = db.prepare('SELECT id, email, name FROM users WHERE email=?').get(cleanEmail);
    store.tx(() => {
      recheck(req);
      store.audit('auth.password_reset_requested', null, row?.id ?? null);
    });
    res.json({ ok: true, message: 'إذا كان البريد مسجلاً في المنصة، تم تسجيل طلب الاستعادة؛ يمكنك التواصل مع إدارة المنصة لإعادة ضبط كلمة المرور.' });
  });
  app.post('/api/auth/accept-invite', async (req, res) => {
    const input = parse(schemas.acceptInvite, req.body);
    security.limit('accept-invite', req.ip, 20, 3600000);
    if (req.identity.user) fail(409, 'سجّل الخروج قبل قبول دعوة لحساب آخر.');
    findInvite(input.token);
    const passwordHash = await security.hashPassword(input.password);
    const result = store.tx(() => {
      const current = recheck(req);
      if (current.user) fail(409, 'سجّل الخروج قبل قبول الدعوة.');
      const invite = findInvite(input.token);
      const user = createUser({ email: invite.email, name: input.name, role: invite.role, storeId: invite.store_id, courierId: invite.courier_id, passwordHash });
      db.prepare('UPDATE invites SET used_at=? WHERE id=?').run(iso(), invite.id);
      store.audit('auth.invite_accepted', user, invite.id);
      return security.rotate(req, res, user);
    });
    res.json(result);
  });
  app.post('/api/auth/logout', (req, res) => {
    parse(schemas.empty, req.body);
    const result = store.tx(() => {
      const current = recheck(req);
      if (current.user) store.audit('auth.logout', current.user, current.user.id);
      return security.rotate(req, res);
    });
    res.json(result);
  });
  app.post('/api/auth/change-password', async (req, res) => {
    const input = parse(schemas.changePassword, req.body);
    const current = security.requireCurrent(req);
    security.limit('password-change', current.user.id, 5, 3600000);
    if (!await security.verifyPassword(input.currentPassword, current.userRow.password_hash)) fail(400, 'كلمة المرور الحالية غير صحيحة.');
    const passwordHash = await security.hashPassword(input.newPassword);
    const result = store.tx(() => {
      const latest = recheck(req, true);
      if (latest.user.id !== current.user.id || latest.userRow.password_hash !== current.userRow.password_hash) fail(401, 'تغيّرت الجلسة. يرجى تسجيل الدخول من جديد.');
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash, current.user.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(current.user.id);
      store.audit('auth.password_changed', current.user, current.user.id);
      return security.rotate(req, res, current.user);
    });
    res.json(result);
  });
}