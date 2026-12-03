import { randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

export const iso = () => new Date().toISOString();
export const initialState = () => ({
  products: [], stores: [], couriers: [], orders: [], tickets: [],
  settings: { name: 'سوقنا', supportEmail: '', notice: '', commissionBps: 0 },
});
export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id, email: row.email, name: row.name, role: row.role,
    active: Boolean(row.active), createdAt: row.created_at,
    ...(row.store_id ? { storeId: row.store_id } : {}),
    ...(row.courier_id ? { courierId: row.courier_id } : {}),
  };
}
export function publicInvite(row) {
  return {
    id: row.id, email: row.email, role: row.role, expiresAt: row.expires_at,
    ...(row.store_id ? { storeId: row.store_id } : {}),
    ...(row.courier_id ? { courierId: row.courier_id } : {}),
    ...(row.used_at ? { usedAt: row.used_at } : {}),
    ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
  };
}

const toActiveInt = (val, fallback = 1) => {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return n ? 1 : 0;
};

const toIsoOrNow = (val) => {
  if (typeof val === 'string' && val.trim()) return val.trim();
  return iso();
};

export function openDatabase() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is required');

  const pool = new Pool({
    connectionString: url,
    ssl: url.includes('localhost') || url.includes('127.0.0.1') ? false : { rejectUnauthorized: false },
  });

  pool.on('error', (err) => {
    console.error('[db.pg.pool]', err.message);
  });

  const mem = {
    users: new Map(),
    sessions: new Map(),
    passwordResets: new Map(),
    workspace: initialState(),
    preferences: new Map(),
    invites: new Map(),
    uploads: new Map(),
    audit: [],
    priceAlerts: [],
    rateLimits: new Map(),
  };

  const q = (sql, params = []) =>
    pool.query(sql, params).catch((err) => {
      console.error('[db.pg.query]', err.message, '| SQL:', sql.slice(0, 120));
    });

  const ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('owner','merchant','courier','customer')),
        store_id TEXT, courier_id TEXT, active INTEGER NOT NULL DEFAULT 1,
        password_hash TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS single_owner ON users(role) WHERE role='owner';
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        parent_id TEXT, csrf TEXT NOT NULL, gate_fingerprint TEXT NOT NULL, expires_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS password_resets (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE, expires_at BIGINT NOT NULL, used_at TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invites (
        id TEXT PRIMARY KEY, email TEXT NOT NULL, role TEXT NOT NULL, store_id TEXT, courier_id TEXT,
        token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS uploads (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filename TEXT NOT NULL UNIQUE, bytes INTEGER NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit (
        id TEXT PRIMARY KEY, action TEXT NOT NULL, actor_name TEXT NOT NULL, entity_id TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS price_alerts (
        id TEXT PRIMARY KEY, store_id TEXT NOT NULL, product_id TEXT NOT NULL, product_name TEXT NOT NULL,
        old_price DOUBLE PRECISION NOT NULL, new_price DOUBLE PRECISION NOT NULL, actor_name TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rate_limits (id TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at BIGINT NOT NULL);
    `);

    await pool.query(
      'INSERT INTO workspace(id, payload) VALUES(1, $1) ON CONFLICT(id) DO NOTHING',
      [JSON.stringify(initialState())]
    );

    const [ws, users, sess, resets, prefs, invs, ups, aud, alerts, rl] = await Promise.all([
      pool.query('SELECT payload FROM workspace WHERE id=1'),
      pool.query('SELECT * FROM users ORDER BY created_at DESC'),
      pool.query('SELECT * FROM sessions'),
      pool.query('SELECT * FROM password_resets'),
      pool.query('SELECT * FROM preferences'),
      pool.query('SELECT * FROM invites ORDER BY created_at DESC'),
      pool.query('SELECT * FROM uploads'),
      pool.query('SELECT id, action, actor_name, entity_id, created_at FROM audit ORDER BY created_at DESC LIMIT 500'),
      pool.query('SELECT id, store_id, product_id, product_name, old_price, new_price, actor_name, created_at FROM price_alerts ORDER BY created_at DESC LIMIT 200'),
      pool.query('SELECT * FROM rate_limits'),
    ]);

    if (ws.rows[0]?.payload) mem.workspace = JSON.parse(ws.rows[0].payload);
    for (const r of users.rows) {
      mem.users.set(r.id, {
        ...r,
        active: toActiveInt(r.active, 1),
        created_at: toIsoOrNow(r.created_at),
      });
    }
    for (const r of sess.rows) mem.sessions.set(r.id, { ...r, expires_at: Number(r.expires_at) });
    for (const r of resets.rows) mem.passwordResets.set(r.id, { ...r, expires_at: Number(r.expires_at) });
    for (const r of prefs.rows) mem.preferences.set(r.user_id, JSON.parse(r.payload));
    for (const r of invs.rows) mem.invites.set(r.id, r);
    for (const r of ups.rows) mem.uploads.set(r.filename, { ...r, bytes: Number(r.bytes) });
    mem.audit = aud.rows.map(r => ({
      id: r.id, action: r.action, actorName: r.actor_name, entityId: r.entity_id, createdAt: r.created_at,
    }));
    mem.priceAlerts = alerts.rows.map(r => ({
      id: r.id, storeId: r.store_id, productId: r.product_id, productName: r.product_name,
      oldPrice: Number(r.old_price), newPrice: Number(r.new_price), actorName: r.actor_name, createdAt: r.created_at,
    }));
    for (const r of rl.rows) mem.rateLimits.set(r.id, { id: r.id, count: Number(r.count), reset_at: Number(r.reset_at) });
  })();

  const syncWorkspace = () => q('UPDATE workspace SET payload=$1 WHERE id=1', [JSON.stringify(mem.workspace)]);

  const db = {
    prepare(sql) {
      const s = sql.trim().replace(/\s+/g, ' ');
      return {
        get(...p) {
          if (s.startsWith("SELECT id FROM users WHERE role='owner'")) {
            for (const u of mem.users.values()) if (u.role === 'owner') return { id: u.id };
            return undefined;
          }
          if (s.startsWith('SELECT id FROM users WHERE email=?')) {
            const e = String(p[0] ?? '').trim().toLowerCase();
            for (const u of mem.users.values()) if (u.email.trim().toLowerCase() === e) return { id: u.id };
            return undefined;
          }
          if (s.startsWith('SELECT * FROM users WHERE email=?')) {
            const e = String(p[0] ?? '').trim().toLowerCase();
            for (const u of mem.users.values()) if (u.email.trim().toLowerCase() === e) return { ...u };
            return undefined;
          }
          if (s.startsWith('SELECT * FROM users WHERE id=?')) {
            return mem.users.get(p[0]) ? { ...mem.users.get(p[0]) } : undefined;
          }
          if (s.startsWith('SELECT * FROM password_resets WHERE token_hash=?')) {
            for (const r of mem.passwordResets.values()) if (r.token_hash === p[0]) return { ...r };
            return undefined;
          }
          if (s.startsWith('SELECT * FROM invites WHERE token_hash=?')) {
            for (const i of mem.invites.values()) if (i.token_hash === p[0]) return { ...i };
            return undefined;
          }
          if (s.startsWith('SELECT * FROM invites WHERE id=?')) {
            return mem.invites.get(p[0]) ? { ...mem.invites.get(p[0]) } : undefined;
          }
          if (s.startsWith('SELECT id FROM invites WHERE email=?')) {
            const e = String(p[0] ?? '').trim().toLowerCase(), now = String(p[1] ?? iso());
            for (const i of mem.invites.values()) {
              if (i.email.trim().toLowerCase() === e && !i.used_at && !i.revoked_at && i.expires_at > now) {
                return { id: i.id };
              }
            }
            return undefined;
          }
          if (s.startsWith('SELECT * FROM uploads WHERE filename=?')) {
            return mem.uploads.get(p[0]) ? { ...mem.uploads.get(p[0]) } : undefined;
          }
          if (s.startsWith('SELECT * FROM sessions WHERE id=? AND kind=? AND expires_at>? AND gate_fingerprint=?')) {
            const [id, kind, exp, fp] = p, row = mem.sessions.get(id);
            if (!row || row.kind !== kind || Number(row.expires_at) <= Number(exp) || row.gate_fingerprint !== fp) {
              return undefined;
            }
            return { ...row };
          }
          if (s.includes('INTO rate_limits')) {
            const [id, resetAt, now] = p, cur = mem.rateLimits.get(id);
            const next = (!cur || Number(cur.reset_at) <= Number(now))
              ? { id, count: 1, reset_at: Number(resetAt) }
              : { id, count: Number(cur.count) + 1, reset_at: Number(cur.reset_at) };
            mem.rateLimits.set(id, next);
            q(
              'INSERT INTO rate_limits(id,count,reset_at) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET count=EXCLUDED.count, reset_at=EXCLUDED.reset_at',
              [next.id, next.count, next.reset_at]
            );
            return { count: next.count };
          }
          return undefined;
        },
        all(...p) {
          if (s.startsWith('SELECT * FROM users ORDER BY created_at DESC')) {
            return [...mem.users.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(u => ({ ...u }));
          }
          if (s.startsWith('SELECT * FROM invites ORDER BY created_at DESC')) {
            return [...mem.invites.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(i => ({ ...i }));
          }
          if (s.startsWith('SELECT id,action,actor_name AS actorName')) {
            return mem.audit.slice(0, 500).map(a => ({ ...a }));
          }
          if (s.includes('FROM price_alerts') && s.includes('WHERE store_id=?')) {
            return mem.priceAlerts.filter(a => a.storeId === p[0]).slice(0, 200).map(a => ({ ...a }));
          }
          if (s.includes('FROM price_alerts')) {
            return mem.priceAlerts.slice(0, 200).map(a => ({ ...a }));
          }
          return [];
        },
        run(...p) {
          if (s.startsWith('INSERT INTO users(')) {
            const [id, email, name, role, store_id, courier_id, active, password_hash, created_at] = p;
            const normalizedEmail = String(email ?? '').trim().toLowerCase();
            const activeInt = toActiveInt(active, 1);
            const createdAtIso = toIsoOrNow(created_at);
            const record = {
              id,
              email: normalizedEmail,
              name,
              role,
              store_id: store_id ?? null,
              courier_id: courier_id ?? null,
              active: activeInt,
              password_hash,
              created_at: createdAtIso,
            };
            mem.users.set(id, record);
            q(
              `INSERT INTO users(id,email,name,role,store_id,courier_id,active,password_hash,created_at)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT(id) DO UPDATE SET
                 email=EXCLUDED.email, name=EXCLUDED.name, role=EXCLUDED.role,
                 store_id=EXCLUDED.store_id, courier_id=EXCLUDED.courier_id,
                 active=EXCLUDED.active, password_hash=EXCLUDED.password_hash,
                 created_at=COALESCE(users.created_at, EXCLUDED.created_at)`,
              [id, normalizedEmail, name, role, record.store_id, record.courier_id, activeInt, password_hash, createdAtIso]
            );
            return { changes: 1 };
          }
          if (s.startsWith('UPDATE users SET name=? WHERE id=?')) {
            const [name, id] = p, u = mem.users.get(id);
            if (u) {
              u.name = name;
              q('UPDATE users SET name=$1 WHERE id=$2', [name, id]);
            }
            return { changes: u ? 1 : 0 };
          }
          if (s.startsWith('UPDATE users SET active=? WHERE id=?')) {
            const [active, id] = p, u = mem.users.get(id);
            const activeInt = toActiveInt(active, 1);
            if (u) {
              u.active = activeInt;
              q('UPDATE users SET active=$1 WHERE id=$2', [activeInt, id]);
            }
            return { changes: u ? 1 : 0 };
          }
          if (s.startsWith('UPDATE users SET password_hash=? WHERE id=?')) {
            const [hash, id] = p, u = mem.users.get(id);
            if (u) {
              u.password_hash = hash;
              q('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, id]);
            }
            return { changes: u ? 1 : 0 };
          }
          if (s.startsWith('INSERT INTO password_resets(')) {
            const [id, user_id, token_hash, expires_at, created_at] = p;
            const createdAtIso = toIsoOrNow(created_at);
            mem.passwordResets.set(id, {
              id, user_id, token_hash, expires_at: Number(expires_at), used_at: null, created_at: createdAtIso,
            });
            q(
              'INSERT INTO password_resets(id,user_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5)',
              [id, user_id, token_hash, Number(expires_at), createdAtIso]
            );
            return { changes: 1 };
          }
          if (s.startsWith('UPDATE password_resets SET used_at=? WHERE id=?')) {
            const [usedAt, id] = p, r = mem.passwordResets.get(id);
            if (r) {
              r.used_at = usedAt;
              q('UPDATE password_resets SET used_at=$1 WHERE id=$2', [usedAt, id]);
            }
            return { changes: r ? 1 : 0 };
          }
          if (s.startsWith('DELETE FROM password_resets WHERE user_id=?')) {
            for (const [k, v] of mem.passwordResets.entries()) if (v.user_id === p[0]) mem.passwordResets.delete(k);
            q('DELETE FROM password_resets WHERE user_id=$1', [p[0]]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM password_resets WHERE expires_at <= ?')) {
            for (const [k, v] of mem.passwordResets.entries()) if (Number(v.expires_at) <= Number(p[0])) mem.passwordResets.delete(k);
            q('DELETE FROM password_resets WHERE expires_at <= $1', [Number(p[0])]);
            return { changes: 1 };
          }
          if (s.startsWith('INSERT INTO sessions(')) {
            const [id, kind, user_id, parent_id, csrf, gate_fingerprint, expires_at] = p;
            mem.sessions.set(id, { id, kind, user_id, parent_id, csrf, gate_fingerprint, expires_at: Number(expires_at) });
            q(
              `INSERT INTO sessions(id,kind,user_id,parent_id,csrf,gate_fingerprint,expires_at)
               VALUES($1,$2,$3,$4,$5,$6,$7)
               ON CONFLICT(id) DO UPDATE SET
                 kind=EXCLUDED.kind, user_id=EXCLUDED.user_id, parent_id=EXCLUDED.parent_id,
                 csrf=EXCLUDED.csrf, gate_fingerprint=EXCLUDED.gate_fingerprint, expires_at=EXCLUDED.expires_at`,
              [id, kind, user_id, parent_id, csrf, gate_fingerprint, Number(expires_at)]
            );
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM sessions WHERE user_id=?')) {
            for (const [k, v] of mem.sessions.entries()) if (v.user_id === p[0]) mem.sessions.delete(k);
            q('DELETE FROM sessions WHERE user_id=$1', [p[0]]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM sessions WHERE id=? OR parent_id=?')) {
            for (const [k, v] of mem.sessions.entries()) if (v.id === p[0] || v.parent_id === p[0]) mem.sessions.delete(k);
            q('DELETE FROM sessions WHERE id=$1 OR parent_id=$1', [p[0]]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM sessions WHERE id=? AND kind=?')) {
            const row = mem.sessions.get(p[0]);
            if (row && row.kind === p[1]) mem.sessions.delete(p[0]);
            q('DELETE FROM sessions WHERE id=$1 AND kind=$2', [p[0], p[1]]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM sessions WHERE id=?')) {
            mem.sessions.delete(p[0]);
            q('DELETE FROM sessions WHERE id=$1', [p[0]]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM sessions WHERE expires_at <= ?')) {
            for (const [k, v] of mem.sessions.entries()) if (Number(v.expires_at) <= Number(p[0])) mem.sessions.delete(k);
            q('DELETE FROM sessions WHERE expires_at <= $1', [Number(p[0])]);
            return { changes: 1 };
          }
          if (s.startsWith('DELETE FROM rate_limits WHERE reset_at <= ?')) {
            for (const [k, v] of mem.rateLimits.entries()) if (Number(v.reset_at) <= Number(p[0])) mem.rateLimits.delete(k);
            q('DELETE FROM rate_limits WHERE reset_at <= $1', [Number(p[0])]);
            return { changes: 1 };
          }
          if (s.startsWith('INSERT INTO invites(')) {
            const [id, email, role, store_id, courier_id, token_hash, expires_at, created_at] = p;
            const normalizedEmail = String(email ?? '').trim().toLowerCase();
            const createdAtIso = toIsoOrNow(created_at);
            mem.invites.set(id, { id, email: normalizedEmail, role, store_id, courier_id, token_hash, expires_at, used_at: null, revoked_at: null, created_at: createdAtIso });
            q(
              'INSERT INTO invites(id,email,role,store_id,courier_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
              [id, normalizedEmail, role, store_id, courier_id, token_hash, expires_at, createdAtIso]
            );
            return { changes: 1 };
          }
          if (s.startsWith('UPDATE invites SET used_at=? WHERE id=?')) {
            const inv = mem.invites.get(p[1]);
            if (inv) {
              inv.used_at = p[0];
              q('UPDATE invites SET used_at=$1 WHERE id=$2', [p[0], p[1]]);
            }
            return { changes: inv ? 1 : 0 };
          }
          if (s.startsWith('UPDATE invites SET revoked_at=? WHERE id=?')) {
            const inv = mem.invites.get(p[1]);
            if (inv) {
              inv.revoked_at = p[0];
              q('UPDATE invites SET revoked_at=$1 WHERE id=$2', [p[0], p[1]]);
            }
            return { changes: inv ? 1 : 0 };
          }
          if (s.startsWith('INSERT INTO uploads(')) {
            const [id, user_id, filename, bytes, created_at] = p;
            const createdAtIso = toIsoOrNow(created_at);
            mem.uploads.set(filename, { id, user_id, filename, bytes: Number(bytes), created_at: createdAtIso });
            q(
              'INSERT INTO uploads(id,user_id,filename,bytes,created_at) VALUES($1,$2,$3,$4,$5)',
              [id, user_id, filename, Number(bytes), createdAtIso]
            );
            return { changes: 1 };
          }
          return { changes: 0 };
        },
      };
    },
  };

  const tx = work => { const res = work(); syncWorkspace(); return res; };
  const read = () => structuredClone(mem.workspace);
  const save = state => { mem.workspace = structuredClone(state); syncWorkspace(); };
  const user = id => (mem.users.get(id) ? { ...mem.users.get(id) } : undefined);
  const preferences = userId => structuredClone(mem.preferences.get(userId) ?? { favorites: [], restockRequests: [] });
  const savePreferences = (userId, value) => {
    const cloned = structuredClone(value);
    mem.preferences.set(userId, cloned);
    q(
      'INSERT INTO preferences(user_id,payload) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET payload=EXCLUDED.payload',
      [userId, JSON.stringify(cloned)]
    );
  };
  const audit = (action, actor, entityId = null) => {
    const entry = { id: randomUUID(), action, actorName: actor?.name ?? 'النظام', entityId, createdAt: iso() };
    mem.audit.unshift(entry);
    if (mem.audit.length > 500) mem.audit.length = 500;
    q(
      'INSERT INTO audit(id,action,actor_name,entity_id,created_at) VALUES($1,$2,$3,$4,$5)',
      [entry.id, entry.action, entry.actorName, entry.entityId, entry.createdAt]
    );
  };
  const addPriceAlert = ({ storeId, productId, productName, oldPrice, newPrice, actorName }) => {
    const entry = {
      id: randomUUID(), storeId, productId, productName,
      oldPrice: Number(oldPrice), newPrice: Number(newPrice), actorName, createdAt: iso(),
    };
    mem.priceAlerts.unshift(entry);
    if (mem.priceAlerts.length > 200) mem.priceAlerts.length = 200;
    q(
      'INSERT INTO price_alerts(id,store_id,product_id,product_name,old_price,new_price,actor_name,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [entry.id, entry.storeId, entry.productId, entry.productName, entry.oldPrice, entry.newPrice, entry.actorName, entry.createdAt]
    );
  };
  const listPriceAlerts = currentUser => {
    if (!currentUser) return [];
    if (currentUser.role === 'owner') return mem.priceAlerts.slice(0, 200).map(a => ({ ...a }));
    if (currentUser.role === 'merchant' && currentUser.storeId) {
      return mem.priceAlerts.filter(a => a.storeId === currentUser.storeId).slice(0, 200).map(a => ({ ...a }));
    }
    return [];
  };

  return { db, tx, read, save, user, preferences, savePreferences, audit, addPriceAlert, listPriceAlerts, ready, close: () => pool.end() };
}