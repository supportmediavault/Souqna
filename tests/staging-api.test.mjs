import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import http from 'node:http';
import sharp from 'sharp';
import { createApp, rejectUpgrade } from '../server/app.mjs';

const PASSWORD = 'Isolated-test-password-2026!';
const CITIES = ['عمّان', 'إربد'];
const success = result => { assert.ok([200, 201].includes(result.status), `Expected success, received ${result.status}: ${result.data?.error ?? ''}`); return result.data; };
async function fixture(t, opts = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'souqna-staging-api-'));
  const clientDir = path.join(directory, 'client');
  mkdirSync(path.join(clientDir, 'images'), { recursive: true });
  writeFileSync(path.join(clientDir, 'images/product-placeholder.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(path.join(clientDir, '_shell.html'), '<!doctype html><html><body><script>window.staging=true</script></body></html>');
  const token = randomBytes(32).toString('base64url');
  const ctx = { directory, token, clientDir };
  let runtime; let server;
  async function start() {
    runtime = createApp({ dataDir: directory, clientDir, publicDir: clientDir, accessToken: token, secureCookie: false, ...opts.app });
    server = await new Promise(resolve => { const value = runtime.app.listen(0, '127.0.0.1', () => resolve(value)); });
    server.on('upgrade', rejectUpgrade);
    ctx.base = `http://127.0.0.1:${server.address().port}`;
  }
  async function stop() { if (server) { await new Promise(resolve => server.close(resolve)); runtime.close(); server = null; } }
  ctx.restart = async () => { await stop(); await start(); };
  t.after(async () => { await stop(); rmSync(directory, { recursive: true, force: true }); });
  await start();
  ctx.emptyClient = () => ({ cookies: new Map(), csrf: '', auth: null, state: null });
  ctx.clone = client => ({ ...client, cookies: new Map(client.cookies) });
  ctx.request = async (client, route, body, options = {}) => {
    const headers = { Origin: ctx.base, Cookie: [...(client?.cookies ?? [])].map(([k, v]) => `${k}=${v}`).join('; '), 'X-CSRF-Token': client?.csrf ?? '',
      ...(options.form ? {} : { 'Content-Type': 'application/json' }), ...options.headers };
    for (const key of Object.keys(headers)) if (headers[key] === undefined) delete headers[key];
    const response = await fetch(ctx.base + route, { method: options.method ?? 'POST', headers, redirect: 'manual',
      body: options.form ?? options.raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    if (client) for (const cookie of response.headers.getSetCookie()) {
      const first = cookie.split(';')[0]; const split = first.indexOf('='); const key = first.slice(0, split); const value = first.slice(split + 1);
      if (/Max-Age=0/i.test(cookie)) client.cookies.delete(key); else client.cookies.set(key, value);
    }
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    if (client && response.ok) {
      const candidate = data.state ?? data;
      if (candidate.csrfToken) client.csrf = candidate.csrfToken;
      if ('setupRequired' in Object(candidate)) client.auth = candidate;
      if (candidate.environment === 'staging' && Array.isArray(candidate.products)) client.state = candidate;
    }
    return { status: response.status, data, headers: response.headers };
  };
  ctx.bootstrap = async (client = ctx.emptyClient()) => {
    const response = await ctx.request(client, '/access', undefined, { method: 'GET' });
    assert.equal(response.status, 200);
    client.csrf = response.data.match(/'X-CSRF-Token':"([A-Za-z0-9_-]{43})"/)[1];
    return client;
  };
  ctx.client = async () => { const client = await ctx.bootstrap(); success(await ctx.request(client, '/api/access', { token })); return client; };
  ctx.get = (client, route = '/api/state') => ctx.request(client, route, undefined, { method: 'GET' });
  ctx.store = async (extra = {}) => {
    success(await ctx.request(ctx.owner, '/api/admin/stores', { name: 'متجر اختبار', city: CITIES[0], category: 'electronics', description: 'متجر بيانات اختبارات معزولة', deliveryCities: CITIES, responseTime: 'خلال يوم', commissionBps: 250, status: 'active', ...extra }));
    return ctx.owner.state.stores[0];
  };
  ctx.courier = async (extra = {}) => {
    success(await ctx.request(ctx.owner, '/api/admin/couriers', { name: 'شركة اختبار', description: 'شركة بيانات اختبارات معزولة', cities: CITIES, types: ['طرد صغير'], eta: 'يوم', basePrice: 3, status: 'active', ...extra }));
    return ctx.owner.state.couriers[0];
  };
  let sequence = 0;
  ctx.invite = async (role = 'customer', extra = {}) => success(await ctx.request(ctx.owner, '/api/admin/invites', { email: `${role}${++sequence}@example.test`, role, ...extra })).invite;
  ctx.account = async (role = 'customer', extra = {}) => {
    const invite = await ctx.invite(role, extra);
    const client = await ctx.client();
    success(await ctx.request(client, '/api/auth/accept-invite', { token: invite.token, name: `حساب ${role}`, password: PASSWORD }));
    await ctx.get(client);
    return client;
  };
  ctx.product = async (client, storeId, extra = {}, approve = true) => {
    const input = { name: 'منتج اختبار', category: 'electronics', price: 12.345, stock: 3, description: 'وصف منتج للاختبارات المعزولة فقط', specs: { الضمان: 'سنة واحدة' }, variants: ['أسود', 'بيج'], image: '/images/product-placeholder.svg', status: 'pending',
      ...(client.auth.user.role === 'owner' ? { storeId } : {}), ...extra };
    success(await ctx.request(client, '/api/products', input));
    const product = client.state.products.find(p => p.name === input.name && p.storeId === storeId);
    if (approve) success(await ctx.request(ctx.owner, `/api/products/${product.id}/review`, { decision: 'approve' }));
    return { ...product, status: approve ? 'published' : product.status };
  };
  ctx.order = product => ({ productId: product.id, quantity: 1, variant: product.variants[0], city: CITIES[0], kind: 'purchase' });
  ctx.sql = work => { const db = new DatabaseSync(path.join(directory, 'staging.sqlite')); try { return work(db); } finally { db.close(); } };
  if (opts.createOwner !== false) {
    ctx.owner = await ctx.client();
    success(await ctx.request(ctx.owner, '/api/auth/setup', { name: 'مالك الاختبار', email: 'owner@example.test', password: PASSWORD }));
    await ctx.get(ctx.owner);
  }
  return ctx;
}

test('private gate protects API, SPA, static/media and WebSocket; bootstrap clears fragment', async t => {
  const ctx = await fixture(t, { createOwner: false });
  for (const route of ['/api/health', '/api/state', '/api/auth/status', '/media/missing.webp']) assert.equal((await ctx.get(null, route)).status, 403);
  for (const route of ['/', '/assets/private.js', '/images/product-placeholder.svg']) {
    const result = await ctx.get(null, route); assert.equal(result.status, 302); assert.equal(result.headers.get('location'), '/access');
  }
  const page = await ctx.get(null, '/access');
  assert.ok(page.data.includes("history.replaceState(null,'','/access')"));
  assert.ok(page.data.includes("sessionStorage.setItem('souqna-invite'"));
  assert.ok(!page.data.includes(ctx.token));
  assert.ok(page.headers.get('content-security-policy').includes("'nonce-"));
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const response = await new Promise((resolve, reject) => {
    const socket = net.connect(Number(new URL(ctx.base).port), '127.0.0.1'); let text = '';
    socket.on('connect', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'));
    socket.on('data', chunk => { text += chunk; }); socket.on('end', () => resolve(text)); socket.on('error', reject);
  });
  assert.ok(response.startsWith('HTTP/1.1 403'));
});

test('external entry navigation works without allowing cross-site API, embeds or writes', async t => {
  const ctx = await fixture(t, { createOwner: false });
  // Use raw HTTP: Node fetch overwrites Sec-Fetch-Mode with its own fetch mode.
  const browserRequest = (route, headers, client = null, method = 'GET', body) => new Promise((resolve, reject) => {
    const request = http.request(ctx.base + route, { method, headers: {
      Cookie: [...(client?.cookies ?? [])].map(([k,v]) => `${k}=${v}`).join('; '),
      Origin: ctx.base, 'X-CSRF-Token': client?.csrf ?? '', 'Content-Type': 'application/json', ...headers,
    } }, response => {
      let text = ''; response.on('data', chunk => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, data: text, headers: response.headers }));
    });
    request.on('error', reject); request.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const client = await ctx.client();
  for (const site of ['cross-site', 'same-site']) {
    const navigation = { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' };
    const page = await browserRequest('/access', navigation);
    assert.equal(page.status, 200); assert.ok(page.data.includes('سوقنا'));
    assert.equal((await browserRequest('/', navigation)).status, 302);
    assert.equal((await browserRequest('/', navigation, client)).status, 200);
    assert.equal((await browserRequest('/index.html', navigation, client)).status, 200);
    for (const route of ['/api/auth/status', '/api/state', '/images/product-placeholder.svg', '/media/missing.webp']) {
      assert.equal((await browserRequest(route, navigation, client)).status, 403);
    }
    for (const headers of [
      { ...navigation, 'Sec-Fetch-Mode': 'cors' },
      { ...navigation, 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
      ...['iframe', 'object', 'embed', 'empty'].map(dest => ({ ...navigation, 'Sec-Fetch-Dest': dest })),
      { 'Sec-Fetch-Site': site },
      { ...navigation, Origin: 'https://foreign.example' },
    ]) assert.equal((await browserRequest('/access', headers)).status, 403);
    assert.equal((await browserRequest('/api/auth/setup', navigation, client, 'POST', {
      name:'Forbidden owner',email:'outside@example.test',password:PASSWORD,
    })).status, 403);
    assert.equal((await browserRequest('/api/access', navigation, client, 'POST', {token:ctx.token})).status, 403);
  }
  assert.equal(success(await ctx.get(client, '/api/auth/status')).setupRequired, true);
});

test('access exchange requires bootstrap CSRF, valid reusable token and same origin', async t => {
  const ctx = await fixture(t, { createOwner: false });
  assert.equal((await ctx.request(null, '/api/access', { token: ctx.token })).status, 403);
  const client = await ctx.bootstrap();
  for (const headers of [{ Origin: 'https://evil.example' }, { 'X-CSRF-Token': 'x'.repeat(43) }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await ctx.request(client, '/api/access', { token: ctx.token }, { headers })).status, 403);
  }
  assert.equal((await ctx.request(client, '/api/access', { token: 'x'.repeat(43) })).status, 403);
  const result = success(await ctx.request(client, '/api/access', { token: ctx.token }));
  assert.equal(result.setupRequired, true); assert.equal(result.user, null);
  const status = success(await ctx.get(client, '/api/auth/status'));
  assert.equal(status.csrfToken, result.csrfToken);
  assert.equal((await ctx.get(client)).status, 401);
  assert.equal((await ctx.get(client, '/')).status, 200);
  assert.equal((await ctx.client()).auth.setupRequired, true);
});

test('owner setup is empty, normalized, exclusive and rejects owner mass assignment', async t => {
  const ctx = await fixture(t, { createOwner: false, app: { ownerEmail: 'owner@example.test' } });
  const client = await ctx.client();
  assert.equal((await ctx.request(client, '/api/auth/setup', { name: 'المالك', email: 'wrong@example.test', password: PASSWORD })).status, 403);
  assert.equal((await ctx.request(client, '/api/auth/setup', { name: 'المالك', email: 'owner@example.test', password: 'short' })).status, 400);
  const old = ctx.clone(client);
  const response = success(await ctx.request(client, '/api/auth/setup', { name: 'المالك', email: ' OWNER@example.test ', password: PASSWORD }));
  assert.equal(response.user.email, 'owner@example.test'); assert.equal(response.user.role, 'owner'); assert.notEqual(client.csrf, old.csrf);
  assert.equal((await ctx.get(old)).status, 403);
  const state = success(await ctx.get(client));
  for (const key of ['products', 'stores', 'couriers', 'orders', 'tickets']) assert.deepEqual(state[key], []);
  assert.equal(state.demo, false); assert.equal(state.admin.users.length, 1);
  const other = await ctx.client();
  assert.equal((await ctx.request(other, '/api/auth/setup', { name: 'مالك آخر', email: 'other@example.test', password: PASSWORD })).status, 409);
  assert.equal((await ctx.request(client, `/api/admin/users/${response.user.id}`, { active: false }, { method: 'PATCH' })).status, 403);
  assert.equal((await ctx.request(client, '/api/admin/invites', { email: 'bad@example.test', role: 'owner' })).status, 400);
  assert.equal((await ctx.request(client, '/api/reset', {})).status, 404);
});

test('owner setup race creates exactly one owner and stores costly salted hashes only', async t => {
  const ctx = await fixture(t, { createOwner: false });
  const a = await ctx.client(); const b = await ctx.client();
  const results = await Promise.all([a, b].map((client, i) => ctx.request(client, '/api/auth/setup', { name: 'مالك اختبار', email: `owner${i}@example.test`, password: PASSWORD })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  ctx.sql(db => {
    const users = db.prepare('SELECT * FROM users').all(); assert.equal(users.length, 1);
    assert.match(users[0].password_hash, /^scrypt\$131072\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    const sessions = db.prepare('SELECT * FROM sessions').all();
    for (const row of sessions) { assert.match(row.id, /^[a-f0-9]{64}$/); assert.ok(!JSON.stringify(row).includes(PASSWORD)); }
  });
});

test('invites are one use, role-bound, expiring/revocable and absent from safe state', async t => {
  const ctx = await fixture(t); const merchant = await ctx.store();
  for (const input of [{ role: 'merchant' }, { role: 'customer', storeId: merchant.id }, { role: 'courier', courierId: 'missing' }]) {
    assert.ok((await ctx.request(ctx.owner, '/api/admin/invites', { email: 'bad@example.test', ...input })).status >= 400);
  }
  const invite = await ctx.invite('merchant', { storeId: merchant.id });
  assert.ok(invite.url.includes('#access=')); assert.ok(invite.url.includes('&invite='));
  const client = await ctx.client();
  const details = success(await ctx.request(client, '/api/auth/invite', { token: invite.token }));
  assert.equal(details.role, 'merchant'); assert.equal('token' in details, false);
  assert.equal((await ctx.get(client, '/api/auth/invite?token=' + invite.token)).status, 401);
  success(await ctx.request(client, '/api/auth/accept-invite', { token: invite.token, name: 'تاجر اختبار', password: PASSWORD }));
  assert.equal(client.auth.user.storeId, merchant.id); assert.equal(client.auth.user.role, 'merchant');
  const fresh = await ctx.client();
  assert.equal((await ctx.request(fresh, '/api/auth/accept-invite', { token: invite.token, name: 'إعادة استخدام', password: PASSWORD })).status, 404);
  const revoked = await ctx.invite(); success(await ctx.request(ctx.owner, `/api/admin/invites/${revoked.id}/revoke`, {}));
  assert.equal((await ctx.request(fresh, '/api/auth/invite', { token: revoked.token })).status, 404);
  const expired = await ctx.invite(); ctx.sql(db => db.prepare('UPDATE invites SET expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', expired.id));
  assert.equal((await ctx.request(fresh, '/api/auth/invite', { token: expired.token })).status, 404);
  const state = success(await ctx.get(ctx.owner)); const text = JSON.stringify(state);
  for (const secret of [invite.token, revoked.token, expired.token, ctx.token, PASSWORD, 'password_hash', 'token_hash']) assert.ok(!text.includes(secret));
});

test('login/logout, repeated gate links and restart preserve identity while rotating sessions', async t => {
  const ctx = await fixture(t); const userId = ctx.owner.auth.user.id;
  const old = ctx.clone(ctx.owner); const oldCsrf = ctx.owner.csrf;
  await ctx.bootstrap(ctx.owner); success(await ctx.request(ctx.owner, '/api/access', { token: ctx.token }));
  assert.equal(ctx.owner.auth.user.id, userId); assert.notEqual(ctx.owner.csrf, oldCsrf);
  assert.equal((await ctx.get(old)).status, 403);
  await ctx.restart(); assert.equal(success(await ctx.get(ctx.owner)).user.id, userId);
  await ctx.bootstrap(ctx.owner); success(await ctx.request(ctx.owner, '/api/access', { token: ctx.token }));
  assert.equal(ctx.owner.auth.user.id, userId);
  const beforeLogout = ctx.clone(ctx.owner);
  success(await ctx.request(ctx.owner, '/api/auth/logout', {})); assert.equal(ctx.owner.auth.user, null);
  assert.equal((await ctx.get(beforeLogout)).status, 403);
  const wrong = await ctx.request(ctx.owner, '/api/auth/login', { email: 'owner@example.test', password: 'Wrong-password-2026!' });
  const unknown = await ctx.request(ctx.owner, '/api/auth/login', { email: 'unknown@example.test', password: 'Wrong-password-2026!' });
  assert.equal(wrong.status, 401); assert.equal(unknown.status, 401); assert.equal(wrong.data.error, unknown.data.error);
  success(await ctx.request(ctx.owner, '/api/auth/login', { email: 'OWNER@example.test', password: PASSWORD }));
  assert.equal(ctx.owner.auth.user.id, userId);
});

test('password change and suspension revoke other sessions and login does not bypass inactivity', async t => {
  const ctx = await fixture(t); const customer = await ctx.account();
  const second = await ctx.client();
  success(await ctx.request(second, '/api/auth/login', { email: customer.auth.user.email, password: PASSWORD }));
  const oldCurrent = ctx.clone(customer);
  const nextPassword = 'Changed-isolated-password-2026!';
  success(await ctx.request(customer, '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: nextPassword }));
  assert.equal((await ctx.get(second)).status, 401); assert.equal((await ctx.get(oldCurrent)).status, 403);
  assert.equal((await ctx.request(second, '/api/auth/login', { email: customer.auth.user.email, password: PASSWORD })).status, 401);
  success(await ctx.request(second, '/api/auth/login', { email: customer.auth.user.email, password: nextPassword }));
  success(await ctx.request(ctx.owner, `/api/admin/users/${customer.auth.user.id}`, { active: false }, { method: 'PATCH' }));
  assert.equal((await ctx.get(customer)).status, 401); assert.equal((await ctx.get(second)).status, 401);
  await ctx.get(second, '/api/auth/status');
  assert.equal((await ctx.request(second, '/api/auth/login', { email: customer.auth.user.email, password: nextPassword })).status, 401);
  success(await ctx.request(ctx.owner, `/api/admin/users/${customer.auth.user.id}`, { active: true }, { method: 'PATCH' }));
  success(await ctx.request(second, '/api/auth/login', { email: customer.auth.user.email, password: nextPassword }));
  ctx.sql(db => db.prepare("UPDATE sessions SET expires_at=1 WHERE kind='app' AND user_id=?").run(customer.auth.user.id));
  assert.equal((await ctx.get(second)).status, 401);
});

test('CSRF, origin and unknown fields protect authenticated changes', async t => {
  const ctx = await fixture(t);
  for (const headers of [{ 'X-CSRF-Token': undefined }, { 'X-CSRF-Token': 'é'.repeat(43) }, { Origin: undefined }, { Origin: 'https://evil.example' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await ctx.request(ctx.owner, '/api/auth/logout', {}, { headers })).status, 403);
  }
  assert.equal((await ctx.request(ctx.owner, '/api/admin/settings', { name: 'اسم صحيح', launchPublic: true }, { method: 'PATCH' })).status, 400);
  assert.equal((await ctx.request(ctx.owner, '/api/admin/settings', { notice: 'x'.repeat(40000) }, { method: 'PATCH' })).status, 413);
  assert.equal((await ctx.request(ctx.owner, '/api/auth/logout', undefined, { raw: '{invalid' })).status, 400);
  assert.equal((await ctx.request(ctx.owner, '/api/auth/logout', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await ctx.request(ctx.owner, '/api/auth/setup', { name: 'اسم', email: 'test@example.test', password: PASSWORD, role: 'owner' })).status, 400);
});

test('catalogue is shared but drafts, products edits and moderation enforce merchant ownership', async t => {
  const ctx = await fixture(t); const s1 = await ctx.store(); const s2 = await ctx.store({ name: 'متجر ثان' });
  const m1 = await ctx.account('merchant', { storeId: s1.id }); const m2 = await ctx.account('merchant', { storeId: s2.id }); const customer = await ctx.account();
  const product = await ctx.product(m1, s1.id, {}, false);
  assert.equal(success(await ctx.get(customer)).products.length, 0); assert.equal(success(await ctx.get(m2)).products.length, 0);
  assert.equal((await ctx.request(m2, `/api/products/${product.id}`, { stock: 9 }, { method: 'PATCH' })).status, 404);
  assert.equal((await ctx.request(m1, `/api/products/${product.id}/review`, { decision: 'approve' })).status, 403);
  assert.equal((await ctx.request(customer, '/api/orders', ctx.order(product))).status, 404);
  success(await ctx.request(ctx.owner, `/api/products/${product.id}/review`, { decision: 'approve' }));
  assert.equal(success(await ctx.get(customer)).products[0].id, product.id);
  success(await ctx.request(m1, `/api/products/${product.id}`, { price: 14, stock: 5 }, { method: 'PATCH' }));
  assert.equal(success(await ctx.get(customer)).products[0].status, 'published');
  success(await ctx.request(m1, `/api/products/${product.id}`, { description: 'وصف جديد يحتاج موافقة المالك' }, { method: 'PATCH' }));
  assert.equal(m1.state.products[0].status, 'pending'); assert.equal(success(await ctx.get(customer)).products.length, 0);
  success(await ctx.request(ctx.owner, `/api/products/${product.id}/review`, { decision: 'reject', note: 'أضف التفاصيل' }));
  assert.equal(ctx.owner.state.products.find(p => p.id === product.id).reviewNote, 'أضف التفاصيل');
  assert.equal((await ctx.request(m1, `/api/products/${product.id}`, { status: 'published' }, { method: 'PATCH' })).status, 400);
  success(await ctx.request(m1, `/api/products/${product.id}`, { status: 'archive' }, { method: 'PATCH' }));
  assert.equal(m1.state.products[0].status, 'archived');
  assert.equal((await ctx.request(customer, '/api/admin/stores', {})).status >= 400, true);
});

test('suspended stores hide their catalogue and prevent orders, invites and merchant changes', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const merchant = await ctx.account('merchant', { storeId: shop.id }); const customer = await ctx.account();
  const product = await ctx.product(merchant, shop.id);
  success(await ctx.request(ctx.owner, `/api/admin/stores/${shop.id}`, { status: 'suspended' }, { method: 'PATCH' }));
  assert.equal(success(await ctx.get(customer)).products.length, 0); assert.equal(customer.state.stores.length, 0);
  assert.equal(success(await ctx.get(merchant)).stores[0].status, 'suspended');
  assert.equal((await ctx.request(customer, '/api/orders', ctx.order(product))).status, 404);
  assert.equal((await ctx.request(merchant, `/api/products/${product.id}`, { stock: 99 }, { method: 'PATCH' })).status, 403);
  assert.equal((await ctx.request(ctx.owner, '/api/admin/invites', { role: 'merchant', email: 'blocked@example.test', storeId: shop.id })).status, 403);
});

test('customer requests and operator order visibility are isolated with stock deducted atomically once', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const otherShop = await ctx.store({ name: 'متجر آخر' });
  const merchant = await ctx.account('merchant', { storeId: shop.id }); const outsider = await ctx.account('merchant', { storeId: otherShop.id });
  const a = await ctx.account(); const b = await ctx.account(); const product = await ctx.product(merchant, shop.id);
  success(await ctx.request(a, '/api/orders', { ...ctx.order(product), quantity: 2 })); const first = a.state.orders[0];
  success(await ctx.request(b, '/api/orders', { ...ctx.order(product), quantity: 2 })); const second = b.state.orders[0];
  assert.equal(success(await ctx.get(a)).orders.length, 1); assert.equal(success(await ctx.get(merchant)).orders.length, 2);
  assert.equal(success(await ctx.get(outsider)).orders.length, 0);
  assert.equal((await ctx.request(a, `/api/orders/${first.id}/status`, { status: 'accepted' })).status, 403);
  assert.equal((await ctx.request(outsider, `/api/orders/${first.id}/status`, { status: 'accepted' })).status, 404);
  const results = await Promise.all([first, second].map(order => ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'accepted' })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const state = success(await ctx.get(merchant)); assert.equal(state.products[0].stock, 1);
  const accepted = state.orders.find(order => order.status === 'accepted');
  assert.equal('_inventoryDeducted' in accepted, false); assert.equal(accepted.price, 12.345); assert.equal(accepted.total, 24.69); assert.equal(accepted.commissionEstimate, 0.617);
  assert.equal(accepted.productSnapshot.specs['الضمان'], 'سنة واحدة');
  success(await ctx.request(merchant, `/api/orders/${accepted.id}/status`, { status: 'cancelled' })); assert.equal(merchant.state.products[0].stock, 3);
  assert.equal((await ctx.request(merchant, `/api/orders/${accepted.id}/status`, { status: 'cancelled' })).status, 409);
  assert.equal(success(await ctx.get(merchant)).products[0].stock, 3);
});

test('purchase statuses cannot skip or reverse, and customers cancel only their requested orders', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const merchant = await ctx.account('merchant', { storeId: shop.id }); const customer = await ctx.account();
  const product = await ctx.product(merchant, shop.id);
  success(await ctx.request(customer, '/api/orders', ctx.order(product))); const cancelled = customer.state.orders[0];
  success(await ctx.request(customer, `/api/orders/${cancelled.id}/status`, { status: 'cancelled' }));
  success(await ctx.request(customer, '/api/orders', ctx.order(product))); const order = customer.state.orders[0];
  assert.equal((await ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'delivered' })).status, 409);
  for (const status of ['accepted', 'preparing', 'ready', 'in_transit', 'delivered']) {
    success(await ctx.request(merchant, `/api/orders/${order.id}/status`, { status }));
    assert.equal((await ctx.request(customer, `/api/orders/${order.id}/status`, { status: 'cancelled' })).status, 403);
  }
  assert.equal((await ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'cancelled' })).status, 409);
  assert.equal(merchant.state.products[0].stock, 2);
});

test('sourcing stays an availability inquiry and order snapshots survive later price/content edits', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const merchant = await ctx.account('merchant', { storeId: shop.id }); const customer = await ctx.account();
  const product = await ctx.product(merchant, shop.id, { stock: 0 });
  assert.equal((await ctx.request(customer, '/api/orders', ctx.order(product))).status, 409);
  success(await ctx.request(customer, '/api/orders', { ...ctx.order(product), kind: 'sourcing' })); const order = customer.state.orders[0];
  success(await ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'accepted' }));
  assert.equal(merchant.state.products[0].stock, 0); assert.equal(merchant.state.orders[0].kind, 'sourcing');
  assert.equal((await ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'preparing' })).status, 409);
  success(await ctx.request(merchant, `/api/products/${product.id}`, { price: 99, specs: { الضمان: 'لا يوجد' } }, { method: 'PATCH' }));
  const after = success(await ctx.get(customer)).orders[0]; assert.equal(after.price, 12.345); assert.equal(after.productSnapshot.specs['الضمان'], 'سنة واحدة');
  success(await ctx.request(merchant, `/api/orders/${order.id}/status`, { status: 'cancelled' })); assert.equal(merchant.state.products[0].stock, 0);
});

test('courier accounts see only assigned delivery requests and coverage is enforced', async t => {
  const ctx = await fixture(t); const c1 = await ctx.courier(); const c2 = await ctx.courier({ name: 'شركة ثانية' });
  const courier = await ctx.account('courier', { courierId: c1.id }); const other = await ctx.account('courier', { courierId: c2.id }); const customer = await ctx.account();
  const body = { courierId: c1.id, fromCity: CITIES[0], toCity: CITIES[1], parcelType: 'طرد صغير' };
  for (const extra of [{ fromCity: 'غير مغطاة' }, { toCity: 'غير مغطاة' }, { parcelType: 'غير مدعوم' }, { total: 1 }]) assert.equal((await ctx.request(customer, '/api/delivery', { ...body, ...extra })).status, 400);
  success(await ctx.request(customer, '/api/delivery', body)); const order = customer.state.orders[0];
  assert.equal(order.total, 3); assert.equal(success(await ctx.get(courier)).orders.length, 1); assert.equal(success(await ctx.get(other)).orders.length, 0);
  assert.equal((await ctx.request(other, `/api/orders/${order.id}/status`, { status: 'accepted' })).status, 404);
  success(await ctx.request(courier, `/api/orders/${order.id}/status`, { status: 'accepted' }));
  success(await ctx.request(ctx.owner, `/api/admin/couriers/${c1.id}`, { status: 'suspended' }, { method: 'PATCH' }));
  assert.equal((await ctx.request(courier, `/api/orders/${order.id}/status`, { status: 'preparing' })).status, 403);
  assert.equal((await ctx.request(customer, '/api/delivery', body)).status, 404);
});

test('favorites, restock and tickets persist per account; only owner can answer', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const product = await ctx.product(ctx.owner, shop.id); const a = await ctx.account(); const b = await ctx.account();
  for (const route of ['favorites', 'restock', 'restock']) success(await ctx.request(a, '/api/' + route, { productId: product.id }));
  assert.deepEqual(a.state.favorites, [product.id]); assert.deepEqual(a.state.restockRequests, [product.id]);
  success(await ctx.request(a, '/api/tickets', { subject: 'استفسار اختبار', message: 'أريد تفاصيل عن هذا المنتج', productId: product.id })); const ticket = a.state.tickets[0];
  assert.equal(success(await ctx.get(b)).tickets.length, 0); assert.deepEqual(b.state.favorites, []);
  assert.equal((await ctx.request(b, `/api/admin/tickets/${ticket.id}/reply`, { reply: 'رد غير مصرح', status: 'answered' })).status, 403);
  success(await ctx.request(ctx.owner, `/api/admin/tickets/${ticket.id}/reply`, { reply: 'رد حقيقي من المالك في الاختبار', status: 'answered' }));
  await ctx.restart(); const saved = success(await ctx.get(a));
  assert.equal(saved.tickets[0].reply, 'رد حقيقي من المالك في الاختبار'); assert.deepEqual(saved.favorites, [product.id]);
  assert.equal('admin' in saved, false); assert.equal('users' in saved, false);
});

test('uploads decode and reencode, strip metadata, enforce ownership and protect unpublished media', async t => {
  const ctx = await fixture(t); const shop = await ctx.store(); const otherShop = await ctx.store({ name: 'متجر آخر' });
  const merchant = await ctx.account('merchant', { storeId: shop.id }); const other = await ctx.account('merchant', { storeId: otherShop.id }); const customer = await ctx.account();
  const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#dd0000' } }).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'private-test-metadata' } } }).toBuffer();
  const form = () => { const data = new FormData(); data.append('file', new Blob([image], { type: 'image/jpeg' }), '../../evil.jpg'); return data; };
  assert.equal((await ctx.request(customer, '/api/uploads', undefined, { form: form() })).status, 403);
  assert.equal((await ctx.request(merchant, '/api/uploads', undefined, { form: form(), headers: { 'X-CSRF-Token': 'wrong' } })).status, 403);
  const result = success(await ctx.request(merchant, '/api/uploads', undefined, { form: form() }));
  assert.match(result.url, /^\/media\/[a-f0-9-]{36}\.webp$/);
  const filename = path.join(ctx.directory, 'media', result.url.split('/').at(-1)); const metadata = await sharp(filename).metadata();
  assert.equal(metadata.format, 'webp'); assert.equal(metadata.exif, undefined); assert.equal(metadata.icc, undefined);
  assert.equal((await ctx.get(null, result.url)).status, 403); assert.equal((await ctx.get(customer, result.url)).status, 404); assert.equal((await ctx.get(other, result.url)).status, 404);
  const payload = { name: 'صورة متجر آخر', category: 'electronics', price: 10, stock: 1, description: 'وصف طويل للصورة في الاختبار', specs: {}, variants: ['أسود'], image: result.url, status: 'pending' };
  assert.equal((await ctx.request(other, '/api/products', payload)).status, 403);
  const product = await ctx.product(merchant, shop.id, { image: result.url }, false);
  assert.equal((await ctx.get(customer, result.url)).status, 404);
  success(await ctx.request(ctx.owner, `/api/products/${product.id}/review`, { decision: 'approve' }));
  assert.equal((await ctx.get(customer, result.url)).status, 200);
  assert.equal(readdirSync(path.join(ctx.directory, 'media')).length, 1);
});

test('upload limits reject SVG/polyglots, malformed files, oversized bodies and excessive pixels', async t => {
  const ctx = await fixture(t);
  async function upload(bytes, type = 'image/png', name = 'file.png') { const form = new FormData(); form.append('file', new Blob([bytes], { type }), name); return ctx.request(ctx.owner, '/api/uploads', undefined, { form }); }
  assert.equal((await upload('<svg><script>alert(1)</script></svg>', 'image/svg+xml', 'a.svg')).status, 400);
  assert.equal((await upload('<html>not an image</html>', 'image/png')).status, 400);
  assert.equal((await upload(Buffer.from([137,80,78,71,13,10,26,10]))).status, 400);
  assert.equal((await upload(Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
  const large = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: 'white' } }).png().toBuffer();
  assert.equal((await upload(large)).status, 400);
  assert.equal(readdirSync(path.join(ctx.directory, 'media')).length, 0);
});

test('owner operational export and audit never expose secrets or password/session hashes', async t => {
  const ctx = await fixture(t); const invite = await ctx.invite(); const customer = await ctx.account();
  assert.equal((await ctx.get(customer, '/api/admin/export')).status, 403);
  success(await ctx.request(ctx.owner, '/api/admin/settings', { name: 'سوقنا الخاص', supportEmail: 'support@example.test', commissionBps: 300 }, { method: 'PATCH' }));
  const result = await ctx.get(ctx.owner, '/api/admin/export'); const text = JSON.stringify(success(result));
  assert.ok(result.headers.get('content-disposition').includes('attachment'));
  for (const secret of [PASSWORD, invite.token, ctx.token, 'csrfToken', 'password_hash', 'token_hash', 'gate_fingerprint', 'sessions']) assert.ok(!text.includes(secret));
  assert.ok(result.data.admin.audit.some(event => event.action === 'admin.export'));
  assert.equal(success(await ctx.get(customer)).settings.name, 'سوقنا الخاص');
  assert.equal((await ctx.request(customer, '/api/admin/settings', { name: 'اختراق' }, { method: 'PATCH' })).status, 403);
});

test('expensive authentication has bounded concurrency and durable email rate limits', async t => {
  const ctx = await fixture(t, { createOwner: false }); const client = await ctx.client();
  const results = await Promise.all([1, 2, 3].map(i => ctx.request(client, '/api/auth/login', { email: `unknown${i}@example.test`, password: PASSWORD })));
  assert.deepEqual(results.map(r => r.status).sort(), [401, 401, 429]);
  for (let i = 0; i < 7; i++) assert.equal((await ctx.request(client, '/api/auth/login', { email: 'unknown1@example.test', password: PASSWORD })).status, 401);
  await ctx.restart();
  const denied = await ctx.request(client, '/api/auth/login', { email: 'unknown1@example.test', password: PASSWORD });
  assert.equal(denied.status, 429); assert.equal(denied.headers.get('retry-after'), '60');
});
