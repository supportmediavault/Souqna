import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { schemas, parse, fail } from './validation.mjs';
import { publicUser, iso } from './db.mjs';
import { digest, randomToken } from './security.mjs';

const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();

async function sendResetEmail({ to, resetUrl, name }) {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return false;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || '';
  const pass = process.env.SMTP_PASS || '';
  const from = process.env.SMTP_FROM?.trim() || user || 'noreply@souqna.local';
  const subject = 'إعادة تعيين كلمة المرور — سوقنا';
  const textBody = `مرحباً ${name || ''}،\n\nلإعادة تعيين كلمة المرور الخاصة بحسابك في سوقنا، استخدم الرابط التالي (صالح لمدة 30 دقيقة):\n${resetUrl}\n\nإذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.`;

  await new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect(port, host, { servername: host })
      : net.connect(port, host);
    let step = 0;
    let buf = '';

    const write = (line) => socket.write(line + '\r\n');
    const finish = (err) => {
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(10000, () => finish(new Error('SMTP timeout')));
    socket.on('error', finish);
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (!buf.includes('\r\n')) return;
      const lines = buf.split('\r\n').filter(Boolean);
      const last = lines[lines.length - 1] || '';
      if (!/^\d{3} /.test(last)) return;
      buf = '';
      const code = Number(last.slice(0, 3));
      if (code >= 400) return finish(new Error(`SMTP ${code}`));

      if (step === 0) {
        step = 1;
        write(`EHLO localhost`);
      } else if (step === 1) {
        if (!secure && process.env.SMTP_STARTTLS === 'true') {
          step = 15;
          write('STARTTLS');
        } else if (user) {
          step = 2;
          write('AUTH LOGIN');
        } else {
          step = 4;
          write(`MAIL FROM:<${from}>`);
        }
      } else if (step === 15) {
        const tlsSock = tls.connect({ socket, servername: host }, () => {
          step = user ? 2 : 4;
          tlsSock.on('data', (c) => {
            buf += c.toString('utf8');
            if (!/^\d{3} /.test(buf.trim().split('\r\n').pop() || '')) return;
            const nCode = Number(buf.slice(0, 3));
            buf = '';
            if (nCode >= 400) return finish(new Error(`SMTP ${nCode}`));
            if (step === 2) { step = 3; tlsSock.write(Buffer.from(user).toString('base64') + '\r\n'); }
            else if (step === 4) { step = 5; tlsSock.write(`MAIL FROM:<${from}>\r\n`); }
            else if (step === 5) { step = 6; tlsSock.write(`RCPT TO:<${to}>\r\n`); }
            else if (step === 6) { step = 7; tlsSock.write('DATA\r\n'); }
            else if (step === 7) {
              step = 8;
              tlsSock.write(
                `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${textBody}\r\n.\r\n`
              );
            } else if (step === 8) {
              step = 9;
              tlsSock.write('QUIT\r\n');
              finish();
            }
          });
        });
        tlsSock.on('error', finish);
      } else if (step === 2) {
        step = 3;
        write(Buffer.from(user).toString('base64'));
      } else if (step === 3) {
        step = 4;
        write(Buffer.from(pass).toString('base64'));
      } else if (step === 4) {
        step = 5;
        write(`MAIL FROM:<${from}>`);
      } else if (step === 5) {
        step = 6;
        write(`RCPT TO:<${to}>`);
      } else if (step === 6) {
        step = 7;
        write('DATA');
      } else if (step === 7) {
        step = 8;
        write(
          `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${textBody}\r\n.`
        );
      } else if (step === 8) {
        step = 9;
        write('QUIT');
        finish();
      }
    });
  });
  return true;
}

export function installAuth(app, { store, security, ownerEmail, publicOrigin, accessToken }) {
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
  app.post('/api/auth/forgot-password', async (req, res) => {
    const input = parse(schemas.forgotPassword, req.body);
    const cleanEmail = normalizeEmail(input.email);
    security.limit('forgot-password-ip', req.ip, 20, 15 * 60000);
    security.limit('forgot-password-email', cleanEmail, 6, 15 * 60000);
    recheck(req);

    const row = db.prepare('SELECT * FROM users WHERE email=?').get(cleanEmail);
    let resetToken = null;
    if (row && row.active) {
      const token = randomToken();
      const id = randomUUID();
      const expiresAt = Date.now() + 30 * 60000;
      store.tx(() => {
        db.prepare('DELETE FROM password_resets WHERE user_id=?').run(row.id);
        db.prepare('INSERT INTO password_resets(id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)').run(id, row.id, digest(token), expiresAt, iso());
        store.audit('auth.password_reset_requested', publicUser(row), row.id);
      });
      const origin = publicOrigin ?? `${req.protocol}://${req.get('host')}`;
      const resetUrl = accessToken
        ? `${origin}/access#access=${encodeURIComponent(accessToken)}&reset=${encodeURIComponent(token)}`
        : `${origin}/?reset=${encodeURIComponent(token)}`;
      try {
        await sendResetEmail({ to: row.email, resetUrl, name: row.name });
      } catch (err) {
        console.error('[auth.reset_email]', err.message);
      }
      if (process.env.NODE_ENV !== 'production' && !process.env.SMTP_HOST) {
        resetToken = token;
      }
    }

    res.json({
      ok: true,
      message: 'إذا كان البريد مسجلاً في المنصة، تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني (صالح لمدة 30 دقيقة).',
      ...(resetToken ? { resetToken } : {}),
    });
  });
  app.post('/api/auth/reset-password', async (req, res) => {
    const input = parse(schemas.resetPassword, req.body);
    security.limit('reset-password', req.ip, 20, 15 * 60000);
    const passwordHash = await security.hashPassword(input.password);
    const result = store.tx(() => {
      recheck(req);
      const resetRow = db.prepare('SELECT * FROM password_resets WHERE token_hash=?').get(digest(input.token));
      if (!resetRow || resetRow.used_at || Number(resetRow.expires_at) <= Date.now()) {
        fail(400, 'رابط الاستعادة غير صالح أو منتهي الصلاحية.');
      }
      const targetUser = store.user(resetRow.user_id);
      if (!targetUser || !targetUser.active) fail(404, 'الحساب غير متاح.');
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash, targetUser.id);
      db.prepare('UPDATE password_resets SET used_at=? WHERE id=?').run(iso(), resetRow.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(targetUser.id);
      const updatedUser = publicUser(store.user(targetUser.id));
      store.audit('auth.password_reset_completed', updatedUser, updatedUser.id);
      return security.rotate(req, res, updatedUser);
    });
    res.json(result);
  });
  app.patch('/api/auth/profile', (req, res) => {
    const input = parse(schemas.updateProfile, req.body);
    const current = security.requireCurrent(req);
    security.csrf(req, current);
    security.limit('profile-update', current.user.id, 30, 3600000);
    const result = store.tx(() => {
      const latest = recheck(req, true);
      if (!latest.userRow) fail(404, 'المستخدم غير موجود.');
      db.prepare('UPDATE users SET name=? WHERE id=?').run(input.name, latest.user.id);
      const updatedUser = publicUser(store.user(latest.user.id));
      store.audit('auth.name_updated', updatedUser, updatedUser.id);
      return {
        ok: true,
        user: updatedUser,
        csrfToken: latest.csrf,
        setupRequired: !db.prepare("SELECT id FROM users WHERE role='owner'").get(),
      };
    });
    res.json(result);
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
      return security.rotate(req, res, null);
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