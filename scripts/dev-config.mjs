function port(value, fallback, name) {
  const result = Number(value ?? fallback);
  if (!Number.isInteger(result) || result < 1 || result > 65535) throw new Error(`${name} must be an integer from 1 to 65535.`);
  return result;
}
export function devConfig(env = process.env) {
  const frontendPort = port(env.DEV_PORT, 5173, 'DEV_PORT');
  const backendPort = port(env.DEV_API_PORT, 3100, 'DEV_API_PORT');
  if (frontendPort === backendPort) throw new Error('DEV_PORT and DEV_API_PORT must be different.');
  const host = env.DEV_HOST ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '0.0.0.0'].includes(host)) throw new Error('DEV_HOST must be 127.0.0.1, localhost or explicitly 0.0.0.0 for a trusted remote preview.');
  let previewOrigin = env.DEV_PUBLIC_ORIGIN;
  if (!previewOrigin && env.CODESPACES === 'true') {
    const name = env.CODESPACE_NAME ?? '';
    const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? '';
    if (!/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/.test(name)
      || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*app\.github\.dev$/.test(domain)) {
      throw new Error('Codespaces preview variables are missing or invalid. Set an explicit trusted HTTPS DEV_PUBLIC_ORIGIN.');
    }
    previewOrigin = `https://${name}-${frontendPort}.${domain}`;
  }
  const origin = previewOrigin ?? `http://${host === 'localhost' ? 'localhost' : '127.0.0.1'}:${frontendPort}`;
  let url;
  try { url = new URL(origin); } catch { throw new Error('DEV_PUBLIC_ORIGIN must be an exact HTTP(S) origin, with no path, query or fragment.'); }
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('DEV_PUBLIC_ORIGIN must be an exact HTTP(S) origin, with no trailing slash, path, credentials, query or fragment.');
  const loopback = ['127.0.0.1', 'localhost'].includes(url.hostname);
  if (url.protocol !== 'https:' && (!loopback || host === '0.0.0.0')) throw new Error('Remote development requires an explicit trusted HTTPS DEV_PUBLIC_ORIGIN. HTTP is allowed only on loopback.');
  if (url.protocol === 'http:' && Number(url.port || 80) !== frontendPort) throw new Error('Local DEV_PUBLIC_ORIGIN must use the frontend DEV_PORT.');
  if (host === 'localhost' && url.protocol === 'http:' && url.hostname !== 'localhost') throw new Error('DEV_HOST=localhost requires a localhost origin.');
  return { frontendPort, backendPort, host, origin, secureCookie: url.protocol === 'https:', hostname: url.hostname };
}
