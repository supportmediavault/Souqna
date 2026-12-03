import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail } from './validation.mjs';
import { publicUser } from './db.mjs';

const derive = promisify(scrypt);
const SCRYPT = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const digest = value => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
const equal = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const TTL = { bootstrap: 10 * 60000, gate: 30 * 86400000, app: 12 * 3600000 };

export function createSecurity(store, { accessToken, secureCookie, publicOrigin, rateMultiplier = 1 }) {
  const { db } = store;
  const gateFingerprint = digest(accessToken);
  const prefix = secureCookie ? '__Host-' : '';
  const cookieNames = Object.fromEntries(['bootstrap', 'gate', 'app'].map(kind => [kind, `${prefix}souqna_staging_${kind}`]));
  let activeHashes = 0;
  let lastCleanup = 0;
  const dummySalt = randomBytes(16).toString('hex');
  const dummyKey = randomBytes(64).toString('hex');

  async function expensive(work) {
    if (activeHashes >= 2) fail(429, 'خدمة تسجيل الدخول مشغولة. يرجى الانتظار قليلاً.');
    activeHashes++;
    try { return await work(); } finally { activeHashes--; }
  }

  async function hashPassword(password) {
    return expensive(async () => {
      const salt = randomBytes(16).toString('hex');
      const key = await derive(password, salt, 64, SCRYPT);
      return `scrypt$131072$8$1$${salt}$${key.toString('hex')}`;
    });
  }

  async function verifyPassword(password, encoded) {
    return expensive(async () => {
      const parts = encoded?.split('$');
      const valid = parts?.length === 6 && parts[0] === 'scrypt' && parts[1] === '131072' && parts[2] === '8' && parts[3] === '1'
        && /^[a-f0-9]{32}$/.test(parts[4]) && /^[a-f0-9]{128}$/.test(parts[5]);
      const key = await derive(password, valid ? parts[4] : dummySalt, 64, SCRYPT);
      return equal(key.toString('hex'), valid ? parts[5] : dummyKey) && Boolean(valid);
    });
  }

  function limit(bucket, identity, maximum, windowMs) {
    const now = Date.now();
    if (now - lastCleanup > 60000) {
      db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').run(now);
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
      db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
      lastCleanup = now;
    }
    const row = db.prepare(`INSERT INTO rate_limits(id,count,reset_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET
      count=CASE WHEN rate_limits.reset_at<=? THEN 1 ELSE rate_limits.count+1 END,
      reset_at=CASE WHEN rate_limits.reset_at<=? THEN excluded.reset_at ELSE rate_limits.reset_at END RETURNING count`).get(digest(`${bucket}:${identity}`), now + windowMs, now, now);
    if (row.count > maximum * rateMultiplier) fail(429, 'طلبات كثيرة خلال وقت قصير. يرجى الانتظار والمحاولة لاحقاً.');
  }

  function origin(req, required = true) {
    const entryNavigation = !required && req.method === 'GET'
      && ['/', '/access', '/index.html'].includes(req.path)
      && req.get('sec-fetch-mode') === 'navigate'
      && req.get('sec-fetch-dest') === 'document';
    if (req.get('sec-fetch-site') && !['same-origin', 'none'].includes(req.get('sec-fetch-site')) && !entryNavigation) fail(403, 'هذا الطلب غير مسموح من خارج الموقع.');
    const value = req.get('origin');
    if (!value && !required) return;
    const expected = publicOrigin ?? `${req.protocol}://${req.get('host')}`;
    if (!value || value !== expected) fail(403, 'تعذر التحقق من مصدر الطلب. أعد تحميل الصفحة.');
  }

  function cookieHash(req, kind) {
    const parts = (req.get('cookie') ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(cookieNames[kind] + '='));
    if (parts.length !== 1) return null;
    const value = parts[0].slice(cookieNames[kind].length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : null;
  }

  function readSession(req, kind) {
    const id = cookieHash(req, kind);
    if (!id) return null;
    const row = db.prepare('SELECT * FROM sessions WHERE id=? AND kind=? AND expires_at>? AND gate_fingerprint=?').get(id, kind, Date.now(), gateFingerprint);
    return row ?? null;
  }

  function current(req) {
    const gate = readSession(req, 'gate');
    let session = gate ? readSession(req, 'app') : null;
    let row = session ? store.user(session.user_id) : null;
    if (!row?.active || session?.parent_id !== gate?.id) { row = null; session = null; }
    const bootstrap = readSession(req, 'bootstrap');
    return { gate, session, user: publicUser(row), userRow: row, csrf: session?.csrf ?? gate?.csrf ?? bootstrap?.csrf };
  }

  function requireCurrent(req, needsUser = true) {
    const value = current(req);
    if (needsUser && !value.user) fail(401, 'يرجى تسجيل الدخول من جديد.');
    return value;
  }

  function csrf(req, value) {
    const headerToken = req.get('x-csrf-token') ?? '';
    if (!headerToken) fail(403, 'تعذر التحقق من الطلب. أعد تحميل الصفحة.');
    if (value?.csrf && !equal(headerToken, value.csrf)) fail(403, 'تعذر التحقق من الطلب. أعد تحميل الصفحة.');
  }

  function issue(req, res, kind, userId = null, parentId = null, csrfToken = randomToken()) {
    const token = randomToken();
    const id = digest(token);
    db.prepare('INSERT INTO sessions(id,kind,user_id,parent_id,csrf,gate_fingerprint,expires_at) VALUES(?,?,?,?,?,?,?)').run(id, kind, userId, parentId, csrfToken, gateFingerprint, Date.now() + TTL[kind]);
    res.cookie(cookieNames[kind], token, { httpOnly: true, secure: secureCookie, sameSite: 'lax', path: '/', maxAge: TTL[kind] });
    return { id, csrf: csrfToken };
  }

  function revokeBrowser(req, res, fullReset = false) {
    const gateId = cookieHash(req, 'gate');
    const appId = cookieHash(req, 'app');
    if (fullReset && gateId) {
      db.prepare('DELETE FROM sessions WHERE id=? OR parent_id=?').run(gateId, gateId);
    } else if (gateId) {
      db.prepare('DELETE FROM sessions WHERE kind=? AND parent_id=?').run('app', gateId);
    }
    if (appId) db.prepare('DELETE FROM sessions WHERE id=?').run(appId);
    res.clearCookie(cookieNames.app, { httpOnly: true, secure: secureCookie, sameSite: 'lax', path: '/' });
  }

  function rotate(req, res, user = null) {
    const existingGate = readSession(req, 'gate');
    revokeBrowser(req, res, false);
    const csrfToken = randomToken();
    const gate = existingGate && existingGate.expires_at > Date.now()
      ? (db.prepare('INSERT INTO sessions(id,kind,user_id,parent_id,csrf,gate_fingerprint,expires_at) VALUES(?,?,?,?,?,?,?)').run(existingGate.id, 'gate', null, null, csrfToken, gateFingerprint, existingGate.expires_at), { id: existingGate.id, csrf: csrfToken })
      : issue(req, res, 'gate', null, null, csrfToken);
    if (!existingGate) {
      db.prepare('DELETE FROM sessions WHERE id=?').run(gate.id);
      const freshGate = issue(req, res, 'gate', null, null, csrfToken);
      if (user) issue(req, res, 'app', user.id, freshGate.id, csrfToken);
      return { csrfToken, user, setupRequired: !db.prepare("SELECT id FROM users WHERE role='owner'").get() };
    }
    if (user) issue(req, res, 'app', user.id, gate.id, csrfToken);
    return { csrfToken, user, setupRequired: !db.prepare("SELECT id FROM users WHERE role='owner'").get() };
  }

  function status(req, res) {
    const value = current(req);
    let csrfToken = value.csrf;
    if (!csrfToken) {
      const issued = issue(req, res, 'bootstrap');
      csrfToken = issued.csrf;
    }
    return { csrfToken, user: value.user, setupRequired: !db.prepare("SELECT id FROM users WHERE role='owner'").get() };
  }

  function accessPage(req, res) {
    if (req.method !== 'GET') return res.sendStatus(405);
    limit('access-page', req.ip, 80, 3600000);
    const prior = cookieHash(req, 'bootstrap');
    if (prior) db.prepare('DELETE FROM sessions WHERE id=? AND kind=?').run(prior, 'bootstrap');
    const bootstrap = issue(req, res, 'bootstrap');
    const script = `(()=>{const p=new URLSearchParams(location.hash.slice(1));const token=p.get('access');const invitation=p.get('invite');const reset=p.get('reset');history.replaceState(null,'','/access');if(invitation&&/^[A-Za-z0-9_-]{43}$/.test(invitation))sessionStorage.setItem('souqna-invite',invitation);if(reset&&/^[A-Za-z0-9_-]{43}$/.test(reset))sessionStorage.setItem('souqna-reset',reset);const el=document.getElementById('status');(async()=>{try{if(token){const r=await fetch('/api/access',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':${JSON.stringify(bootstrap.csrf)}},body:JSON.stringify({token})});if(!r.ok)throw new Error();location.replace('/');}else{const r=await fetch('/api/auth/status');if(r.ok)location.replace('/');else el.textContent='استخدم رابط الوصول الخاص الذي وصلك من صاحب المنصة.'}}catch{el.textContent='تعذر فتح الرابط. تحقق من رابط الوصول الخاص وحاول مجدداً.'}})()})();`;
    res.type('html').send(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>وصول خاص — سوقنا</title><style>body{font-family:system-ui;max-width:42rem;margin:15vh auto;padding:2rem;background:#f6f5f0;color:#244f43}p{line-height:1.8}</style></head><body><h1>سوقنا</h1><p id="status">جارٍ التحقق من رابط الوصول…</p><noscript>يلزم تفعيل JavaScript لفتح رابط الوصول الخاص.</noscript><script nonce="${res.locals.nonce}">${script}</script></body></html>`);
  }

  function exchange(req, res, token) {
    origin(req);
    const bootstrap = readSession(req, 'bootstrap');
    csrf(req, bootstrap);
    if (!equal(digest(token), gateFingerprint)) fail(403, 'رابط الوصول غير صالح.');
    const existingUser = current(req).user;
    if (bootstrap) db.prepare('DELETE FROM sessions WHERE id=?').run(bootstrap.id);
    res.clearCookie(cookieNames.bootstrap, { httpOnly: true, secure: secureCookie, sameSite: 'lax', path: '/' });
    return rotate(req, res, existingUser);
  }

  return { hashPassword, verifyPassword, limit, origin, current, requireCurrent, csrf, rotate, status, accessPage, exchange, cookieNames };
}