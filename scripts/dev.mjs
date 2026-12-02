import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { checkRuntime } from './check-runtime.mjs';
import { projectRoot, prepareLocal, writePrivateLink } from './setup-local.mjs';
import { devConfig } from './dev-config.mjs';

const children = new Set();
let stopping = false;
let finish;
const done = new Promise(resolve => { finish = resolve; });
async function stop(code) {
  if (stopping) return;
  stopping = true;
  const waiting = [...children].map(child => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
  }));
  const timer = setTimeout(() => { for (const child of children) child.kill('SIGKILL'); }, 11000);
  await Promise.all(waiting);
  clearTimeout(timer);
  process.exitCode = code;
  finish();
}
process.on('SIGINT', () => { void stop(0); });
process.on('SIGTERM', () => { void stop(0); });
function launch(name, filename, env) {
  if (stopping) throw new Error('Startup interrupted.');
  const child = spawn(process.execPath, [filename], { cwd: projectRoot, env, stdio: 'inherit' });
  children.add(child);
  child.once('error', error => {
    children.delete(child);
    console.error(`[dev] ${name} failed to start: ${error.message}`);
    void stop(1);
  });
  child.once('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[dev] ${name} stopped unexpectedly (${signal ?? `exit ${code}`}); stopping both servers.`);
      void stop(1);
    }
  });
  return child;
}
async function available(port, host, label) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', error => reject(new Error(`${label} ${host}:${port} is unavailable (${error.code}). Choose DEV_PORT/DEV_API_PORT explicitly; no existing process was stopped.`)));
    server.listen(port, host, () => server.close(resolve));
  });
}
async function ready(url, expectedStatus, label) {
  const deadline = Date.now() + 45000;
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000), redirect: 'manual' });
      await response.arrayBuffer();
      if (response.status === expectedStatus) return;
    } catch { /* Retry while the child is starting. */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`${label} did not become ready; inspect the diagnostic above. Both servers are stopping.`);
}
try {
  // Validate overrides and native features before creating keys/data or starting Vite.
  const configFile = path.join(projectRoot, '.env.local');
  const env = { ...(existsSync(configFile) ? parseEnv(readFileSync(configFile, 'utf8')) : {}), ...process.env };
  const config = devConfig(env);
  console.log('[dev] Checking native Node 24, SQLite and Sharp before starting the frontend…');
  await checkRuntime();
  if (stopping) throw new Error('Startup interrupted.');
  await available(config.backendPort, '127.0.0.1', 'Backend port');
  await available(config.frontendPort, config.host, 'Frontend port');
  const local = prepareLocal();
  writePrivateLink(path.join(local.local, 'dev-access-url.txt'), config.origin, local.key);
  const childEnv = { ...env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(config.backendPort),
    PUBLIC_ORIGIN: config.origin, COOKIE_SECURE: String(config.secureCookie),
    DATA_DIR: local.dataDir, STAGING_ACCESS_TOKEN_FILE: local.keyFile,
    DEV_PORT: String(config.frontendPort), DEV_API_PORT: String(config.backendPort), DEV_HOST: config.host, DEV_PUBLIC_ORIGIN: config.origin,
  };
  delete childEnv.STAGING_ACCESS_TOKEN;
  launch('Backend', path.join(projectRoot, 'server/index.mjs'), childEnv);
  await ready(`http://127.0.0.1:${config.backendPort}/api/health`, 403, 'Backend');
  const require = createRequire(import.meta.url);
  const vite = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
  launch('Vite', vite, childEnv);
  const probeHost = config.host === 'localhost' ? 'localhost' : '127.0.0.1';
  await ready(`http://${probeHost}:${config.frontendPort}/api/health`, 403, 'Vite API proxy');
  console.log(`[dev] Ready: ${config.origin} (backend on loopback port ${config.backendPort}).`);
  console.log('[dev] Open .local/dev-access-url.txt privately and paste its COMPLETE link into the browser. It is not printed here.');
  console.log('[dev] No owner account was created. Ctrl+C stops both servers.');
} catch (error) {
  if (!stopping) console.error(`[dev] ${error.message}`);
  await stop(1);
}
await done;
