# Independent deployment

This application runs as one Node 24 process with persistent local SQLite storage.
It does not need a Solid SDK, a Solid API key, a Solid database, or a solid.site domain.
Use a host that supports a persistent process and disk. Static-only hosting does not run the API.

1. Put the source in `/opt/souqna`; run `npm ci`, `npm run check`, `npm run build`, `npm test` with Node 24.23.0 (the verified version).
2. Create an unprivileged `souqna` system user and writable private `/var/lib/souqna` (0700). Keep source read-only to that user.
3. Create private `/etc/souqna`; copy `.env.example` to `/etc/souqna/app.env` and edit the exact HTTPS `PUBLIC_ORIGIN`, with no trailing slash.
4. Generate a new cryptographically random 48-byte base64url token into `/etc/souqna/access-token`. Set file owner to the service user and mode 0600; parent directory 0700. Never paste it into source or logs. Preserve it on subsequent deployments.
5. Place a trusted HTTPS reverse proxy on the same machine, terminating TLS for your own domain and proxying to `127.0.0.1:3100`. It must overwrite untrusted forwarding headers with the actual client/protocol/host. Keep the application port loopback-only. The app trusts loopback proxies. Configure DNS and certificate issuance for your chosen provider.
6. Adapt `souqna.service.example` (including Node binary path), install it as a systemd service, and enable/start it. The server refuses non-loopback binding and insecure production cookies.
7. The private entry is `https://YOUR-DOMAIN/access#access=YOUR-PRIVATE-TOKEN`. Open it privately, then set up the first owner or sign into a restored account. Do not publish the entry token in a public repository. Changing domain does not remove the private prelaunch gate.
8. Schedule `python3 scripts/backup.py --data /var/lib/souqna --output /YOUR-PRIVATE-BACKUP-DIR` with systemd/cron, and copy encrypted backups to an independently controlled destination. The helper never prunes older archives; choose retention separately.

## Migration with existing data

The source archive itself contains no live accounts, uploads, or access keys. To move existing records, use a **consistent database backup and matching media**, not the admin JSON export. Take a final backup at cutover after preventing new writes to the old instance. Stop the destination service before restoring. Do not let both hosts accept writes independently; they would diverge.

Extract a trusted backup into a new, empty `DATA_DIR` using an archive tool. The expected files at the data directory root are `staging.sqlite` and `media/`. Apply owner/group and restrictive permissions, then start one destination process. The schema is initialized automatically by `server/db.mjs`; there is no separate SQL server to provision.

Existing account password hashes work with the same application; no plaintext passwords are needed. A new gate key invalidates old sessions, and a new domain requires newly shared entry/invitation URLs. Do not overwrite the existing database with an empty instance. Test restore on an isolated copy first, and verify users, products, images and orders before redirecting traffic.

The `DATA_DIR` must be set on every destination; its legacy fallback path in `server/app.mjs` is overridable. Node dependencies are installed from `package-lock.json` using `npm ci`. Solid automation scripts and workspace credentials are deliberately absent from this portable source package.
