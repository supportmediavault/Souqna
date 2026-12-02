import multer from 'multer';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fail } from './validation.mjs';
import { activeStore, canSeeProduct, canSeeOrder } from './domain.mjs';
import { iso } from './db.mjs';

function imageFormat(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpeg';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
export function installUploads(app, { store, security, mediaDir }) {
  sharp.concurrency(1);
  let activeUploads = 0;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 1, fieldNameSize: 30 },
    fileFilter(_req, file, cb) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(Object.assign(new Error('invalid image type'), { uploadTypeError: true }));
      cb(null, true);
    } }).single('file');
  function permission(req) {
    const current = security.requireCurrent(req);
    security.csrf(req, current);
    if (!['owner', 'merchant'].includes(current.user.role)) fail(403, 'رفع الصور متاح للتاجر والمالك فقط.');
    if (current.user.role === 'merchant') activeStore(store.read(), current.user.storeId);
    return current;
  }
  app.post('/api/uploads', (req, res, next) => {
    const current = permission(req);
    security.limit('uploads', current.user.id, 30, 3600000);
    if (!req.is('multipart/form-data')) fail(415, 'يرجى رفع الصورة بصيغة multipart/form-data.');
    if (activeUploads >= 2) fail(429, 'رفع الصور مشغول حالياً. يرجى المحاولة بعد قليل.');
    if (store.db.prepare('SELECT count(*) AS count FROM uploads WHERE user_id=?').get(current.user.id).count >= 200
      || store.db.prepare('SELECT count(*) AS count FROM uploads').get().count >= 5000) fail(409, 'وصلت إلى الحد المسموح به لرفع الصور.');
    activeUploads++;
    let released = false;
    const release = () => { if (!released) { activeUploads--; released = true; } };
    res.once('finish', release); res.once('close', release);
    upload(req, res, next);
  }, async (req, res) => {
    if (!req.file) fail(400, 'يرجى اختيار صورة واحدة.');
    if (!imageFormat(req.file.buffer)) fail(400, 'الملف ليس صورة JPEG أو PNG أو WebP صالحة.');
    let output;
    try {
      const decoder = sharp(req.file.buffer, { limitInputPixels: 20000000, failOn: 'warning', animated: false });
      const info = await decoder.metadata();
      if (!['jpeg', 'png', 'webp'].includes(info.format) || !info.width || !info.height || info.width * info.height > 20000000 || (info.pages ?? 1) > 1) fail(400, 'الصورة غير مدعومة أو أبعادها كبيرة جداً.');
      output = await decoder.rotate().resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    } catch { fail(400, 'تعذر قراءة الصورة. استخدم صورة ثابتة صالحة لا تتجاوز 20 مليون بكسل.'); }
    permission(req);
    const filename = randomUUID() + '.webp';
    const filePath = path.join(mediaDir, filename);
    await writeFile(filePath, output, { flag: 'wx', mode: 0o600 });
    try {
      store.tx(() => {
        const current = permission(req);
        store.db.prepare('INSERT INTO uploads(id,user_id,filename,bytes,created_at) VALUES(?,?,?,?,?)').run(randomUUID(), current.user.id, filename, output.length, iso());
        store.audit('image.uploaded', current.user, filename);
      });
    } catch (error) { await unlink(filePath).catch(() => {}); throw error; }
    res.status(201).json({ url: '/media/' + filename });
  });
  app.get('/media/:filename', (req, res) => {
    const current = security.current(req);
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.webp$/.test(req.params.filename)) fail(404, 'الصورة غير موجودة.');
    const upload = store.db.prepare('SELECT * FROM uploads WHERE filename=?').get(req.params.filename);
    if (!upload) fail(404, 'الصورة غير موجودة.');
    const state = store.read(); const url = '/media/' + upload.filename;
    const user = current.user ?? null;
    const visible = Boolean(user && (user.role === 'owner' || upload.user_id === user.id))
      || state.products.some(product => product.image === url && canSeeProduct(state, user, product))
      || (Boolean(user) && state.orders.some(order => order.image === url && canSeeOrder(user, order)));
    if (!visible) fail(404, 'الصورة غير موجودة.');
    res.set('Cache-Control', 'private, no-store').type('image/webp').sendFile(path.join(mediaDir, upload.filename));
  });
}