import { pathToFileURL } from 'node:url';

export function requireNode24(version = process.versions.node) {
  if (Number(version.split('.')[0]) !== 24) {
    throw new Error(`Souqna requires native Node.js 24.x; this runtime reports ${version}. Select Node 24 on your computer or a native Node development host. A browser editor runtime is not automatically equivalent to native Node.`);
  }
}

export async function checkRuntime(load = specifier => import(specifier)) {
  requireNode24();
  let database;
  try {
    const { DatabaseSync } = await load('node:sqlite');
    database = new DatabaseSync(':memory:');
    database.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL); BEGIN IMMEDIATE;');
    const insert = database.prepare('INSERT INTO probe(value) VALUES(?) RETURNING id');
    if (insert.get('native-sqlite').id !== 1) throw new Error('SQLite RETURNING failed');
    database.prepare('UPDATE probe SET value=? WHERE id=1').run('verified');
    if (database.prepare('SELECT value FROM probe').all()[0]?.value !== 'verified') throw new Error('SQLite statement methods failed');
    database.exec('ROLLBACK');
  } catch (error) {
    throw new Error(`Native node:sqlite is unavailable or incomplete (${error.message}). Souqna needs DatabaseSync with exec/prepare/get/run/all and transactions. Use a native Node.js 24 host; this browser/WebContainer runtime cannot run the backend as-is. No database substitute was started.`);
  } finally {
    if (database && typeof database.close === 'function') database.close();
  }
  try {
    const { default: sharp } = await load('sharp');
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#438568' } }).png().toBuffer();
    const webp = await sharp(png, { limitInputPixels: 20000000 }).rotate().webp().toBuffer();
    const metadata = await sharp(webp).metadata();
    if (metadata.format !== 'webp' || metadata.width !== 2) throw new Error('Image decoding/re-encoding failed');
  } catch (error) {
    throw new Error(`Sharp's image runtime is unavailable (${error.message}). Install dependencies including optional platform packages on native Node.js 24 (npm ci --include=optional). If this browser runtime cannot load Sharp, move the complete app to a native Node host; image uploads were not replaced by mocks.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkRuntime().then(() => console.log('[dev] Native Node 24, SQLite transactions and Sharp decoding/re-encoding passed.')).catch(error => {
    console.error(`[dev] ${error.message}`);
    process.exitCode = 1;
  });
}
