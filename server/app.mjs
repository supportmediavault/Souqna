import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { mkdirSync, chmodSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.mjs';
import { createSecurity } from './security.mjs';
import { ApiError, schemas, parse, fail } from './validation.mjs';
import { installAuth } from './auth.mjs';
import { installDomain } from './domain.mjs';
import { installUploads } from './uploads.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function imagePaths(directories) {
  const result = new Set();
  for (const directory of directories) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const relative = path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      if (/^[a-zA-Z0-9_./-]+\.(?:avif|webp|png|jpe?g|svg)$/.test(relative) && !relative.includes('..')) result.add('/images/' + relative);
    }
  }
  return result;
}
/** Creates an empty private prelaunch instance. It never imports the demo seed. */
export function createApp(options = {}) {
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? '/workspace/souqna-staging-data';
  const clientDir = options.clientDir ?? path.join(ROOT, 'dist/client');
  const publicDir = options.publicDir ?? path.join(ROOT, 'public');
  const publicOrigin = options.publicOrigin ?? process.env.PUBLIC_ORIGIN;
  const secureCookie = options.secureCookie ?? process.env.COOKIE_SECURE !== 'false';
  if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || (secureCookie && !publicOrigin.startsWith('https://')))) throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash.');
  if (process.env.NODE_ENV === 'production' && (!publicOrigin || !secureCookie)) throw new Error('Production requires PUBLIC_ORIGIN and secure cookies.');
  let accessToken = options.accessToken;
  if (!accessToken && process.env.STAGING_ACCESS_TOKEN_FILE) {
    const tokenFile = process.env.STAGING_ACCESS_TOKEN_FILE;
    if (statSync(tokenFile).mode & 0o077) throw new Error('Access token file must not be accessible to other users.');
    accessToken = readFileSync(tokenFile, 'utf8').trim();
  }
  accessToken ??= process.env.STAGING_ACCESS_TOKEN;
  if (!accessToken || !/^[A-Za-z0-9_-]{43,128}$/.test(accessToken)) throw new Error('A persistent random STAGING_ACCESS_TOKEN_FILE is required.');
  const ownerEmail = (options.ownerEmail ?? process.env.OWNER_EMAIL)?.trim().toLowerCase();
  const store = openDatabase(dataDir);
  const mediaDir = path.join(dataDir, 'media');
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 }); chmodSync(mediaDir, 0o700);
  const security = createSecurity(store, { accessToken, secureCookie, publicOrigin, rateMultiplier: options.rateMultiplier });
  const knownImages = imagePaths([path.join(clientDir, 'images'), path.join(publicDir, 'images')]);
  const ctx = { store, security, publicOrigin, accessToken, ownerEmail, mediaDir, knownImages };
  const app = express();
  app.disable('x-powered-by'); app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => { res.locals.nonce = randomBytes(18).toString('base64'); next(); });
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", (_req, res) => `'nonce-${res.locals.nonce}'`], scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"],
    upgradeInsecureRequests: secureCookie ? [] : null,
  } }, referrerPolicy: { policy: 'no-referrer' } }));
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()' }); next();
  });
  app.use((req, _res, next) => { security.limit('requests', req.ip, 600, 60000); next(); });
  app.get('/access', (req, res) => { security.origin(req, false); security.accessPage(req, res); });
  app.post('/api/access', (req, _res, next) => { security.origin(req); if (!req.is('application/json')) fail(415, 'يجب إرسال الطلب بصيغة JSON.'); next(); },
    express.json({ limit: '2kb', strict: true }), (req, res) => {
      const input = parse(schemas.access, req.body);
      security.limit('access-exchange', req.ip, 20, 3600000);
      const result = store.tx(() => security.exchange(req, res, input.token));
      res.json(result);
    });
  app.use((req, _res, next) => {
    security.origin(req, false);
    req.identity = security.current(req);
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true, environment: 'staging' }));
  app.use('/api', (req, _res, next) => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
      security.origin(req); security.csrf(req, req.identity);
      security.limit('writes', req.identity.session?.id ?? req.identity.gate?.id ?? req.ip, 120, 60000);
      if (req.path !== '/uploads' && !req.is('application/json')) fail(415, 'يجب إرسال الطلب بصيغة JSON.');
    }
    next();
  }, express.json({ limit: '32kb', strict: true }));
  installAuth(app, ctx);
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' && req.path === '/state') return next();
    if (!req.identity?.gate) return res.status(403).json({ error: 'رابط الوصول الخاص مطلوب للدخول.' });
    security.requireCurrent(req);
    next();
  });
  installDomain(app, ctx); installUploads(app, ctx);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'المسار المطلوب غير موجود.' }));
  app.use('/media', (_req, res) => res.status(404).json({ error: 'الصورة غير موجودة.' }));
  function sendShell(req, res) {
    if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405);
    if (!req.accepts('html')) return res.sendStatus(404);
    const shell = ['_shell.html', 'index.html'].map(file => path.join(clientDir, file)).find(existsSync);
    if (!shell) return res.status(503).type('text').send('تعذر تحميل الواجهة.');
    const html = readFileSync(shell, 'utf8').replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${res.locals.nonce}"`);
    res.type('html').send(html);
  }
  app.get(['/', '/index.html', '/_shell.html'], sendShell);
  app.use(express.static(clientDir, { index: false, dotfiles: 'deny', maxAge: 0, setHeaders(res) { res.setHeader('Cache-Control', 'private, no-store'); } }));
  app.use((req, res) => { if (path.extname(req.path) || req.path.startsWith('/assets/') || req.path.startsWith('/images/')) return res.sendStatus(404); return sendShell(req, res); });
  app.use((error, _req, res, _next) => {
    if (error instanceof ApiError) { if (error.status === 429) res.set('Retry-After', '60'); return res.status(error.status).json({ error: error.message }); }
    if (error instanceof multer.MulterError) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'ارفع صورة واحدة فقط بحجم لا يتجاوز 5 ميغابايت.' });
    if (error.uploadTypeError) return res.status(400).json({ error: 'الصور المسموحة هي JPEG وPNG وWebP فقط.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'حجم الطلب أكبر من الحد المسموح.' });
    if (error.type === 'entity.parse.failed' || error instanceof URIError) return res.status(400).json({ error: 'صيغة الطلب غير صالحة.' });
    if (error.status === 415) return res.status(415).json({ error: 'صيغة الطلب غير مدعومة.' });
    if (error.status === 404 || error.code === 'ENOENT') return res.status(404).json({ error: 'الملف غير موجود.' });
    console.error('Staging API error:', error.code ?? error.name);
    return res.status(500).json({ error: 'تعذر إتمام الطلب. يرجى المحاولة لاحقاً.' });
  });
  return { app, close: store.close };
}
export function rejectUpgrade(_request, socket) {
  socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
}
```[cite: 4]

ملاحظة سريعة بخصوص `GET /media/:filename` في `server/uploads.mjs`: إذا فتحت واجهة السوق للزائر غير المسجل وكانت صور المنتجات مرفوعة على `/media/...webp`، هل تريد أن أرسل لك تعديل `server/uploads.mjs` أيضاً ليسمح بعرض صور المنتجات المنشورة للزائر العام، أم ننتقل مباشرة إلى **`src/App.tsx`**؟