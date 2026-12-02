// Prepare a separate local instance. Never overwrite an existing key or config.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import path from 'node:path';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function prepareLocal(root = projectRoot) {
  const local = path.join(root, '.local');
  mkdirSync(local, { recursive: true, mode: 0o700 });
  chmodSync(local, 0o700);
  const keyFile = path.join(local, 'access-token');
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(48).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(keyFile, 0o600);
  const key = readFileSync(keyFile, 'utf8').trim();
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(key)) throw new Error('Existing local access key is invalid; it was not replaced.');
  const config = path.join(root, '.env.local');
  if (!existsSync(config)) writeFileSync(config, [
    '# Built local instance: npm run build, then npm run start:local.',
    '# npm run dev uses its own DEV_* origin/ports and this same private .local data.',
    'NODE_ENV=development', 'HOST=127.0.0.1', 'PORT=3100',
    'PUBLIC_ORIGIN=http://127.0.0.1:3100', 'COOKIE_SECURE=false',
    'DATA_DIR=.local/data', 'STAGING_ACCESS_TOKEN_FILE=.local/access-token', '',
  ].join('\n'), { mode: 0o600, flag: 'wx' });
  chmodSync(config, 0o600);
  const values = parseEnv(readFileSync(config, 'utf8'));
  return { local, keyFile, key, config, values, dataDir: path.join(local, 'data') };
}

export function writePrivateLink(filename, origin, key) {
  writeFileSync(filename, `${origin}/access#access=${key}\n`, { mode: 0o600 });
  chmodSync(filename, 0o600);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const local = prepareLocal();
    const origin = local.values.PUBLIC_ORIGIN;
    if (!origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) throw new Error('Built local config origin must be loopback HTTP. Existing config was preserved; for a remote development preview use DEV_PUBLIC_ORIGIN with npm run dev.');
    writePrivateLink(path.join(local.local, 'access-url.txt'), origin, local.key);
    console.log('Local setup ready. Existing data and keys were preserved.');
    console.log('For live editing: npm run dev. For a built preview: npm run build, then npm run start:local.');
    console.log('Built preview link: open .local/access-url.txt privately and paste its complete link into your browser.');
  } catch (error) {
    console.error(`[setup] ${error.message}`);
    process.exitCode = 1;
  }
}
