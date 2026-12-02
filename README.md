# Souqna portable source v2

Open **START-HERE.html** or **README-AR.md** for the Arabic guide.
UI: TypeScript/React/CSS. API: JavaScript/Node/Express. Data: native SQLite. Build: Vite/TanStack.

For live editing on full Node.js 24:

```sh
npm ci
npm run dev
```

This checks the native runtime, prepares private local data, then starts the API and Vite together. Privately open `.local/dev-access-url.txt` and paste its complete link into a browser tab. Frontend changes hot-reload; restart after backend changes. Ctrl+C stops both servers. No owner account is created for you.

**Browser editor:** `.devcontainer/devcontainer.json` configures GitHub Codespaces with Node 24. Follow `docs/CODESPACES-AR.md`; `docs/DEV-WORKFLOW.md` documents exact preview origins, ports, and protections. Keep the forwarded port private. No GitHub account/repository was created by this handoff, and an actual Codespaces run remains to be verified in your account.

**StackBlitz:** the supplied project was probed directly. Its `node:sqlite` DatabaseSync instance lacked exec/prepare/close. Correcting the legacy proxy alone cannot run this backend there. See `docs/STACKBLITZ-CHECK.json`. No mock backend or alternative data storage has been substituted.

For a built local preview (stop the dev servers first):

```sh
npm run setup:local
npm run check
npm run build
npm run start:local
```

Use `.local/access-url.txt` for that built preview. Both workflows use local data, independently from the hosted site. Linux/Node 24 is the verified runtime; first dependency installation needs internet.

`npm test` runs isolated API tests; `npm run test:dev` checks the development workflow. `deploy/README.md` covers independent hosting; `scripts/backup.py` backs up SQLite/media consistently.

Included: frontend/backend/owner dashboard, assets/licenses, tests, lockfile, configuration and guides. Excluded: live database, credentials/private entry links, Solid infrastructure scripts, node_modules and generated build output. Keep third-party license notices.

The src tree and server .mjs files are unchanged copies of the delivered application. Development tooling and guides were improved in v2. This archive does not migrate hosting, register a domain or finish the remaining public-launch work.
