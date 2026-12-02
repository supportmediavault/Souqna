import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { devConfig } from './dev-config.mjs';
import { checkRuntime, requireNode24 } from './check-runtime.mjs';
import { prepareLocal, projectRoot } from './setup-local.mjs';

const frontendPort = Number(process.env.DEV_TEST_PORT ?? 5198);
const backendPort = Number(process.env.DEV_TEST_API_PORT ?? 3198);
const origin = `http://127.0.0.1:${frontendPort}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'souqna-dev-workflow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function child(root, overrides = {}) {
  const env = { ...process.env, DEV_PORT: String(frontendPort), DEV_API_PORT: String(backendPort), DEV_HOST: '127.0.0.1', DEV_PUBLIC_ORIGIN: origin, ...overrides };
  const processChild = spawn(process.execPath, ['scripts/dev.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  processChild.stdout.on('data', data => { output += data; });
  processChild.stderr.on('data', data => { output += data; });
  const ended = new Promise(resolve => processChild.once('exit', (code, signal) => resolve({ code, signal })));
  return { process: processChild, ended, output: () => output };
}
async function waitFor(predicate, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await predicate()) return; await sleep(100); }
  throw new Error('Timed out waiting for dev workflow');
}
async function stop(runner, signal = 'SIGTERM') {
  runner.process.kill(signal);
  return Promise.race([runner.ended, sleep(15000).then(() => { throw new Error('Dev child cleanup timed out'); })]);
}
async function portClosed(port) {
  return new Promise(resolve => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(true));
  });
}
function client() {
  const cookies = new Map();
  return async (url, options = {}) => {
    const response = await fetch(origin + url, { ...options, headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...options.headers }, redirect: 'manual' });
    for (const value of response.headers.getSetCookie()) {
      const first = value.split(';')[0];
      const split = first.indexOf('=');
      cookies.set(first.slice(0, split), first.slice(split + 1));
    }
    return response;
  };
}

test('configuration requires coherent exact origins and trusts only explicit previews', () => {
  assert.equal(devConfig({}).origin, 'http://127.0.0.1:5173');
  assert.equal(devConfig({ DEV_PORT: '5198', DEV_API_PORT: '3198' }).origin, origin);
  assert.throws(() => devConfig({ DEV_PORT: '3100' }), /different/);
  assert.throws(() => devConfig({ DEV_HOST: '0.0.0.0' }), /HTTPS/);
  assert.throws(() => devConfig({ DEV_PUBLIC_ORIGIN: 'https://trusted.example/path' }), /exact/);
  assert.throws(() => devConfig({ DEV_PUBLIC_ORIGIN: 'http://evil.example:5173' }), /HTTPS/);
  assert.throws(() => devConfig({ DEV_PUBLIC_ORIGIN: 'http://127.0.0.1:3100' }), /frontend/);
  assert.throws(() => devConfig({ CODESPACES: 'true', CODESPACE_NAME: 'name', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'evil.example' }), /invalid/);
  const remote = devConfig({ DEV_HOST: '0.0.0.0', DEV_PUBLIC_ORIGIN: 'https://trusted.example' });
  assert.equal(remote.secureCookie, true); assert.equal(remote.hostname, 'trusted.example');
  assert.equal(devConfig({ CODESPACES: 'true', CODESPACE_NAME: 'happy-editor-123', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev' }).origin, 'https://happy-editor-123-5173.app.github.dev');
});

test('setup preserves key, config and data and keeps private files restricted', t => {
  const root = fixture(t); const first = prepareLocal(root);
  const config = readFileSync(first.config, 'utf8');
  mkdirSync(first.dataDir); writeFileSync(path.join(first.dataDir, 'marker'), 'preserve');
  const second = prepareLocal(root);
  assert.equal(second.key, first.key); assert.equal(readFileSync(second.config, 'utf8'), config);
  assert.equal(readFileSync(path.join(second.dataDir, 'marker'), 'utf8'), 'preserve');
  assert.equal(statSync(second.keyFile).mode & 0o777, 0o600);
  assert.equal(statSync(second.local).mode & 0o777, 0o700);
});

test('native preflight exercises SQLite and Sharp and diagnoses unsupported methods', async () => {
  await checkRuntime();
  assert.throws(() => requireNode24('22.0.0'), /Node.js 24/);
  await assert.rejects(checkRuntime(async name => name === 'node:sqlite' ? { DatabaseSync: class {} } : import(name)), /node:sqlite.*incomplete/);
  await assert.rejects(checkRuntime(async name => { if (name === 'sharp') throw new Error('native load unavailable'); return import(name); }), /Sharp.*unavailable/);
});

test('one dev command proxies gate/API/media, rejects cross-origin/CSRF and protects private files; restart and signals clean up', { timeout: 150000 }, async t => {
  const root = fixture(t);
  for (const name of ['scripts', 'server', 'src', 'public', 'package.json', 'vite.config.ts', 'tsconfig.json']) {
    if (existsSync(path.join(projectRoot, name))) cpSync(path.join(projectRoot, name), path.join(root, name), { recursive: true });
  }
  symlinkSync(path.join(projectRoot, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  let runner = child(root);
  t.after(async () => { if (runner.process.exitCode === null && runner.process.signalCode === null) await stop(runner); });
  await waitFor(() => runner.output().includes('[dev] Ready:') || runner.process.exitCode !== null);
  assert.equal(runner.process.exitCode, null, runner.output());
  const key = readFileSync(path.join(root, '.local/access-token'), 'utf8').trim();
  writeFileSync(path.join(root, 'owner.key'), 'private-key-test-marker');
  writeFileSync(path.join(root, 'private.sqlite'), 'private-database-test-marker');
  assert.ok(!runner.output().includes(key), 'private key was printed');
  assert.equal(new URL(readFileSync(path.join(root, '.local/dev-access-url.txt'), 'utf8').trim()).origin, origin);
  const request = client();
  assert.equal((await request('/api/health')).status, 403);
  assert.equal((await request('/media/unknown.webp')).status, 403);
  for (const url of ['/.local/dev-access-url.txt', `/@fs${root}/.local/dev-access-url.txt`, `/@fs${root}/.local/access-token`, '/.env.local', `/@fs${root}/owner.key`, `/@fs${root}/private.sqlite`]) {
    const denied = await request(url); const text = await denied.text();
    assert.ok([403, 404].includes(denied.status), `private file route ${url}: ${denied.status}`);
    assert.ok(!text.includes(key));
  }
  const access = await request('/access'); const html = await access.text();
  assert.equal(access.status, 200); assert.match(access.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const csrf = html.match(/'X-CSRF-Token':"([A-Za-z0-9_-]+)"/)[1];
  const exchange = headers => request('/api/access', { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-csrf-token': csrf, ...headers }, body: JSON.stringify({ token: key }) });
  assert.equal((await exchange({ origin: 'http://evil.example' })).status, 403);
  assert.equal((await exchange({ 'x-csrf-token': 'wrong' })).status, 403);
  const accepted = await exchange({}); assert.equal(accepted.status, 200); const auth = await accepted.json();
  assert.equal(auth.user, null); assert.equal(auth.setupRequired, true);
  assert.equal((await request('/api/health')).status, 200);
  assert.equal((await request('/api/state')).status, 401);
  assert.equal((await request('/media/unknown.webp')).status, 401);
  const frontend = await request('/'); assert.equal(frontend.status, 200); assert.match(await frontend.text(), /html/);
  assert.equal((await stop(runner, 'SIGINT')).code, 0);
  await waitFor(async () => await portClosed(frontendPort) && await portClosed(backendPort));
  runner = child(root);
  await waitFor(() => runner.output().includes('[dev] Ready:') || runner.process.exitCode !== null);
  assert.equal(runner.process.exitCode, null, runner.output());
  assert.equal(readFileSync(path.join(root, '.local/access-token'), 'utf8').trim(), key);
  const persisted = await request('/api/auth/status'); assert.equal(persisted.status, 200);
  assert.equal((await persisted.json()).setupRequired, true);
  assert.equal((await stop(runner)).code, 0);
  await waitFor(async () => await portClosed(frontendPort) && await portClosed(backendPort));
  // Kill only this test's backend after readiness; the surviving Vite child must stop too.
  const backendEntry = path.join(root, 'server/index.mjs');
  writeFileSync(backendEntry, readFileSync(backendEntry, 'utf8') + `
import { existsSync as probeFlagExists } from 'node:fs';
setInterval(() => { if (probeFlagExists(new URL('../.local/stop-backend-probe', import.meta.url))) process.exit(42); }, 100).unref();
`);
  runner = child(root);
  await waitFor(() => runner.output().includes('[dev] Ready:') || runner.process.exitCode !== null);
  assert.equal(runner.process.exitCode, null, runner.output());
  writeFileSync(path.join(root, '.local/stop-backend-probe'), 'test');
  const failed = await Promise.race([runner.ended, sleep(15000).then(() => { throw new Error('Surviving Vite child was not stopped'); })]);
  assert.equal(failed.code, 1); assert.match(runner.output(), /Backend stopped unexpectedly.*42/);
  await waitFor(async () => await portClosed(frontendPort) && await portClosed(backendPort));
  const blocker = createServer();
  await new Promise(resolve => blocker.listen(frontendPort, '127.0.0.1', resolve));
  try {
    runner = child(root);
    const stopped = await Promise.race([runner.ended, sleep(15000).then(() => { throw new Error('Port collision did not fail fast'); })]);
    assert.equal(stopped.code, 1); assert.match(runner.output(), /Frontend port.*unavailable/);
    assert.equal(await portClosed(backendPort), true);
  } finally { await new Promise(resolve => blocker.close(resolve)); }
});
