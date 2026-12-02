import { defineConfig, loadEnv } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { devConfig } from './scripts/dev-config.mjs'

export default defineConfig(({ mode, command }) => {
  if (command === 'build') return { plugins: [tanstackStart({ spa: { enabled: true } }), react()] }
  const dev = devConfig({ ...loadEnv(mode, process.cwd(), 'DEV_'), ...process.env })
  const target = `http://127.0.0.1:${dev.backendPort}`
  return {
    plugins: [tanstackStart({ spa: { enabled: true } }), react()],
    server: {
      host: dev.host,
      port: dev.frontendPort,
      strictPort: true,
      origin: dev.origin,
      allowedHosts: [dev.hostname],
      fs: { strict: true, deny: ['**/.local/**', '**/.env*', '**/*.sqlite*', '**/*access-token*', '**/*access-url*', '**/*.{pem,key,crt}', '**/.git/**'] },
      cors: { origin: dev.origin },
      hmr: dev.secureCookie ? { protocol: 'wss', host: dev.hostname, clientPort: Number(new URL(dev.origin).port || 443) } : undefined,
      proxy: Object.fromEntries(['/api', '/access', '/media'].map(route => [route, {
        target,
        changeOrigin: false,
        // Keep the browser Origin intact: backend origin and CSRF enforcement still apply.
        ws: false,
      }])),
    },
  }
})
