import { createApp, rejectUpgrade } from './app.mjs';
const port = Number(process.env.PORT ?? 3100);
const host = process.env.HOST ?? '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535.');
if (!['127.0.0.1', '::1', 'localhost', '0.0.0.0'].includes(host)) throw new Error('Staging must bind to a loopback address or 0.0.0.0.');
const { app, close } = createApp();
const server = app.listen(port, host, () => console.log(`Souqna private staging listening on ${host}:${port}`));
server.on('upgrade', rejectUpgrade);
server.headersTimeout = 15000; server.requestTimeout = 30000;
let stopping = false;
function stop() {
  if (stopping) return; stopping = true;
  server.close(() => { close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', stop); process.on('SIGINT', stop);