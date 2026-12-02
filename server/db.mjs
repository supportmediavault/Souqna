import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const iso = () => new Date().toISOString();
export const initialState = () => ({ products: [], stores: [], couriers: [], orders: [], tickets: [], settings: {
  name: 'سوقنا', supportEmail: '', notice: '', commissionBps: 0,
} });
export function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, active: Boolean(row.active), createdAt: row.created_at,
    ...(row.store_id ? { storeId: row.store_id } : {}), ...(row.courier_id ? { courierId: row.courier_id } : {}) };
}
export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const filename = path.join(dataDir, 'staging.sqlite');
  const db = new DatabaseSync(filename);
  chmodSync(filename, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','merchant','courier','customer')), store_id TEXT, courier_id TEXT,
      active INTEGER NOT NULL DEFAULT 1, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS single_owner ON users(role) WHERE role='owner';
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users(id), parent_id TEXT,
      csrf TEXT NOT NULL, gate_fingerprint TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preferences (user_id TEXT PRIMARY KEY REFERENCES users(id), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, email TEXT NOT NULL, role TEXT NOT NULL, store_id TEXT, courier_id TEXT,
      token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), filename TEXT NOT NULL UNIQUE,
      bytes INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, action TEXT NOT NULL, actor_name TEXT NOT NULL, entity_id TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS price_alerts (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, product_id TEXT NOT NULL,
      product_name TEXT NOT NULL, old_price REAL NOT NULL, new_price REAL NOT NULL, actor_name TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits (id TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO workspace(id,payload) VALUES(1,?)').run(JSON.stringify(initialState()));
  function tx(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const read = () => JSON.parse(db.prepare('SELECT payload FROM workspace WHERE id=1').get().payload);
  const save = state => db.prepare('UPDATE workspace SET payload=? WHERE id=1').run(JSON.stringify(state));
  const user = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);
  const preferences = userId => JSON.parse(db.prepare('SELECT payload FROM preferences WHERE user_id=?').get(userId)?.payload ?? '{"favorites":[],"restockRequests":[]}');
  const savePreferences = (userId, value) => db.prepare('INSERT INTO preferences(user_id,payload) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload').run(userId, JSON.stringify(value));
  const audit = (action, actor, entityId = null) => db.prepare('INSERT INTO audit(id,action,actor_name,entity_id,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), action, actor?.name ?? 'النظام', entityId, iso());
  const addPriceAlert = ({ storeId, productId, productName, oldPrice, newPrice, actorName }) => db.prepare(
    'INSERT INTO price_alerts(id,store_id,product_id,product_name,old_price,new_price,actor_name,created_at) VALUES(?,?,?,?,?,?,?,?)'
  ).run(randomUUID(), storeId, productId, productName, oldPrice, newPrice, actorName, iso());
  const listPriceAlerts = (user) => {
    if (!user) return [];
    if (user.role === 'owner') {
      return db.prepare('SELECT id,store_id AS storeId,product_id AS productId,product_name AS productName,old_price AS oldPrice,new_price AS newPrice,actor_name AS actorName,created_at AS createdAt FROM price_alerts ORDER BY created_at DESC,rowid DESC LIMIT 200').all();
    }
    if (user.role === 'merchant' && user.storeId) {
      return db.prepare('SELECT id,store_id AS storeId,product_id AS productId,product_name AS productName,old_price AS oldPrice,new_price AS newPrice,actor_name AS actorName,created_at AS createdAt FROM price_alerts WHERE store_id=? ORDER BY created_at DESC,rowid DESC LIMIT 200').all(user.storeId);
    }
    return [];
  };
  return { db, tx, read, save, user, preferences, savePreferences, audit, addPriceAlert, listPriceAlerts, close: () => db.close() };
}
export function publicInvite(row) {
  return { id: row.id, email: row.email, role: row.role, expiresAt: row.expires_at,
    ...(row.store_id ? { storeId: row.store_id } : {}), ...(row.courier_id ? { courierId: row.courier_id } : {}),
    ...(row.used_at ? { usedAt: row.used_at } : {}), ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}) };
}