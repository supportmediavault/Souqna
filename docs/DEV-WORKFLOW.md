# Editing Souqna locally or in a native Node browser editor

Use native **Node.js 24.x** with this project's dependencies installed. From the project directory:

```sh
npm ci --include=optional
npm run dev
```

`npm run dev` checks the real SQLite and Sharp runtimes, prepares private local data idempotently, starts the backend on `127.0.0.1:3100`, then starts Vite on `127.0.0.1:5173`. Vite forwards `/api`, `/access` and `/media` to the backend. The command waits for both servers and the API proxy to be ready; if either fails, it stops the other. Ctrl+C stops both. An occupied port causes an explicit error; no existing service is killed and no alternate port is silently selected.

Open `.local/dev-access-url.txt` privately in your editor and paste its **complete link** into a **new browser tab**. Do not use an embedded editor preview: the private access page deliberately disallows framing. The terminal prints the filename, never the secret link. Do not commit or share `.local`, `.env.local`, private links or database files.

The first run creates `.local/access-token`, `.local/data` and, if absent, `.env.local`. It preserves existing keys, configuration and data. No owner is seeded: complete owner setup yourself in the protected browser page. Later runs reuse the same key and database. Editing `src/` uses Vite hot reload. Restart `npm run dev` after editing backend files.

## Ports, origin and remote preview

These optional environment variables may be set in your shell or `.env.local`; shell values take precedence:

| Variable | Default | Purpose |
| --- | --- | --- |
| `DEV_PORT` | `5173` | Frontend port; must be free. |
| `DEV_API_PORT` | `3100` | Backend loopback port; must differ from the frontend. |
| `DEV_HOST` | `127.0.0.1` | Frontend bind address. `localhost` is also supported. Use `0.0.0.0` only for an explicitly configured trusted HTTPS preview. |
| `DEV_PUBLIC_ORIGIN` | `http://127.0.0.1:DEV_PORT` | Exact browser origin, with no trailing slash or path. For remote preview, supply its trusted HTTPS origin. |

For example, on a computer where port 3100 is already used:

```sh
DEV_PORT=5198 DEV_API_PORT=3198 npm run dev
```

For a trusted remote development host that forwards HTTPS and WebSockets to Vite:

```sh
DEV_HOST=0.0.0.0 \
DEV_PUBLIC_ORIGIN=https://your-private-preview.example \
npm run dev
```

The backend always binds to `127.0.0.1`. The launcher sets backend `PUBLIC_ORIGIN` to the frontend's exact browser origin and chooses secure cookies for HTTPS. It does not loosen CSRF or origin checks and does not enable wildcard CORS. Vite allows the configured preview hostname, uses the same origin for hot reload and denies private files including `.local/**`, environment files, SQLite files and key files, including requests through `/@fs`.

In GitHub Codespaces, when `CODESPACES=true` and `DEV_PUBLIC_ORIGIN` is unset, the launcher derives `https://CODESPACE_NAME-DEV_PORT.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN` from validated Codespaces variables. The automatic domain must be `app.github.dev` or a subdomain of it; otherwise provide an explicit trusted origin. Keep the forwarded frontend port private and open it in a new tab. The backend port does not need to be forwarded. An explicit `DEV_PUBLIC_ORIGIN` overrides automatic detection.

The existing `.env.local` `PORT` and `PUBLIC_ORIGIN` settings belong to the built `start:local` workflow and are not used as dev ports/origin. Development always uses this checkout's `.local/data` and `.local/access-token`, even if other server deployment variables are present. This keeps development separate from deployed server paths. Do not point a production endpoint at Vite; it is a development source server.

## Runtime compatibility and diagnostics

```sh
npm run check:runtime
```

The check actually creates an in-memory SQLite database, executes a transaction and prepared statements, then decodes and re-encodes an image with Sharp. Reporting Node 24 or exposing a `DatabaseSync` constructor alone is not sufficient. In the inspected StackBlitz project, Node reported v24.22.2 but SQLite's `exec`, `prepare` and `close` methods were absent. That runtime cannot run this backend unchanged. The launcher reports this explicitly and stops before starting the frontend. It does not substitute a mock database or bypass authentication. Sharp support in that StackBlitz runtime was not established.

Use a native Node 24 environment such as your own computer or a native development container when the probe fails. If Sharp cannot load, install optional platform packages using `npm ci --include=optional` on the target host; copying `node_modules` from a different operating system or architecture is not a substitute.

Common diagnostics:

- **Port unavailable:** stop your own conflicting dev session or set `DEV_PORT`/`DEV_API_PORT` to unused ports.
- **Origin rejected / access fails:** use the exact complete generated link. `localhost` and `127.0.0.1`, as well as different ports, are different origins. Restart the dev command after changing a remote preview origin and reopen the generated link.
- **Frame refused:** open the link in a new browser tab, outside the editor's embedded preview.
- **Runtime unsupported:** use the native runtime probe result; changing the API proxy port cannot add missing SQLite or image-library capabilities.
- **Private file request denied:** expected. Read the link in the editor's private filesystem, not through an HTTP URL.

## Built preview and verification

The existing built preview remains available separately:

```sh
npm run setup:local
npm run build
npm run start:local
```

For that workflow use `.local/access-url.txt`, whose origin is the backend port from `.env.local`. Do not run built and dev servers simultaneously on the same backend port. Both local workflows share this checkout's local key/data with their default configuration.

Run developer checks with:

```sh
npm run check
npm run test:dev
```

`test:dev` uses temporary checkouts and synthetic data, with ports 5198/3198 by default (`DEV_TEST_PORT` and `DEV_TEST_API_PORT` override them). It checks native features, idempotent setup, proxy routing, exact origin/CSRF enforcement, gate persistence across restart, private-file denial, port conflicts and shutdown. It does not create an owner or use deployed data. Browser hydration/hot-reload checks are separate integration tests.

References: [Node 24 SQLite API](https://nodejs.org/docs/latest-v24.x/api/sqlite.html), [Vite server configuration](https://vite.dev/config/server-options.html), [Codespaces environment variables](https://docs.github.com/en/codespaces/developing-in-a-codespace/default-environment-variables-for-your-codespace).
