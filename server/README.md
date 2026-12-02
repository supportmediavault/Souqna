# Souqna private prelaunch API

Node 24 ESM, Express, SQLite (`node:sqlite`), Helmet, Zod, Multer and Sharp. This instance starts with an empty shared catalogue and no users. It never reads the demo seed or creates an owner automatically. The owner completes setup in the protected browser form, then invites customers, merchants and couriers.

## Deployment

```sh
NODE_ENV=production \
HOST=127.0.0.1 PORT=3100 \
DATA_DIR=/workspace/souqna-staging-data \
PUBLIC_ORIGIN=https://souqna-staging-37p7647.solid.site \
STAGING_ACCESS_TOKEN_FILE=/path/to/private/access-token \
COOKIE_SECURE=true \
node server/index.mjs
```

Use a dedicated service user. Bind only to loopback behind the HTTPS endpoint. The server trusts the loopback proxy; it must supply trustworthy forwarding headers. `PUBLIC_ORIGIN` must be the exact HTTPS browser origin without a trailing slash. Production startup refuses insecure cookies or an absent origin. `OWNER_EMAIL`, if configured before setup, restricts owner setup to that normalized address; otherwise the owner chooses an email in the protected form.

The access-token file must be readable only by its owner (for example mode `0600`) and contain a persistent cryptographically random token, 43–128 base64url characters. Provision a token once and retain it; do not regenerate it during deployment. `STAGING_ACCESS_TOKEN` is an alternative, but a private file avoids embedding credentials in service configuration. Never include its content in logs, repository files or diagnostics.

SQLite is `DATA_DIR/staging.sqlite`; WAL and SHM sidecars can exist while running. Uploaded images are in `DATA_DIR/media/`. The data/media directories have mode `0700`; database and image files have mode `0600`. Back up the database using SQLite's online backup API, together with the media directory and separately protected access-token file. Do not copy only a live database main file while ignoring WAL. Restore consistent data and retain the access token for saved links to continue working. Keep data outside release directories. The service handles SIGTERM/SIGINT gracefully.

The runtime dependencies verified for this backend are Express 5.3.0, Helmet 8.3.0, Zod 4.6.7, Multer 2.5.0 and Sharp 0.35.6. Use Sharp 0.35.6 or a later compatible patched release; the initially proposed 0.34 line has dependency security advisories. The application package and lockfile belong to the deployment owner.

## Gate and authentication

The private entry link has the form `/access#access=TOKEN`; invitation links additionally contain `&invite=ONE_USE_TOKEN`. The minimal page immediately clears the fragment, stores an invitation in `sessionStorage['souqna-invite']`, then exchanges the gate token by POST with bootstrap CSRF. Credentials are not sent in URL query strings. A valid saved link can be reused; re-entry preserves an existing valid app identity while rotating gate/app sessions and CSRF.

Everything except the access page and access-token exchange requires the gate, including assets, health checks and media. Unauthenticated navigation redirects to `/access`; APIs/media return 403. WebSocket upgrades are rejected. The gate alone permits the app shell and authentication endpoints; business APIs require a signed-in account. Protected media additionally enforces uploader/product/order visibility.

`GET /api/auth/status` returns `{csrfToken,user,setupRequired}`. Auth mutations return this same shape:

- `POST /api/auth/setup`: `{name,email,password}`, only while no owner exists.
- `POST /api/auth/login`: `{email,password}`.
- `POST /api/auth/accept-invite`: `{token,name,password}`.
- `POST /api/auth/logout`: `{}`.
- `POST /api/auth/change-password`: `{currentPassword,newPassword}`.

`POST /api/auth/invite` takes `{token}` with pre-authentication CSRF and returns only `{email,role,expiresAt}` for a valid unused invitation. Public registration is disabled. Invitations are valid for seven days, single use and revocable. Raw invitation tokens are returned only at creation; database storage uses hashes.

Session tokens have 32 random bytes and are stored hashed. Cookies use `Secure`, `HttpOnly`, `SameSite=Lax`, path `/`, and the `__Host-` prefix. App sessions expire after 12 hours, gate sessions after 30 days, and bootstrap sessions after 10 minutes. App sessions are bound to their gate. Login/logout and password changes rotate browser sessions; suspension and password changes revoke other app sessions. Changing the persistent gate token invalidates old gate/app sessions. Existing cookies and server-side sessions survive a process restart until their expiry.

Passwords are 12–128 characters. Hashing uses asynchronous scrypt with N=131072, r=8, p=1, 16-byte random salt and maxmem=256 MiB. At most two costly password operations run concurrently; additional attempts receive 429. Login failures are generic. Rate limits are persisted in SQLite, including limits per IP and normalized email. There is no password recovery, email verification or MFA integration in this prelaunch version.

## Business contract

All business mutation responses are the full current role-filtered state, except image upload and invitation creation. Every mutation requires a same-origin `Origin` header and `X-CSRF-Token` from the latest auth/state response. Session rotation changes the token. JSON must use `Content-Type: application/json`; image upload uses multipart field `file`. Errors are Arabic `{error:string}` with an appropriate HTTP status.

State contains `demo:false`, `environment:'staging'`, current user and CSRF, products/stores/couriers/orders, per-account favorites/restock/tickets, settings, and owner-only admin data. Merchants see their own drafts and store orders; couriers see their assigned delivery orders; every role also sees its own customer orders. Owners see all operational records. Account permissions are enforced on the server. Suspended stores disappear from the customer catalogue and block new operations and merchant writes. Owner actions, authentication events, invitations, moderation and order transitions are audited without secrets.

The complete route and field contract is in `../STAGING_CONTRACT.md`. Implementation details relevant to the frontend:

- Store/courier/account/settings names are limited to 100 characters; product names to 160. Generated store/courier initials and colors are server-controlled. No fake ratings are created.
- Product categories are food/fashion/electronics/home/beauty/grocery. Prices accept up to three decimal places; stock is an integer. Unknown object fields are rejected. Merchants cannot choose another store; owners supply a store ID when creating a product.
- Canonical archived product status is `archived`; `archive` is an accepted PATCH alias. Publishing requires owner approval of a pending product. Changes to published content return it to moderation unless explicitly drafted/archived; stock/price-only edits preserve publication.
- Product images must be known local `/images/` assets, including an existing `/images/product-placeholder.svg`, or an authorized uploaded image. Remote image URLs are rejected. An upload cannot be borrowed from another merchant's unattached files.
- Uploads allow one JPEG, PNG or WebP, at most 5 MiB and 20 million decoded pixels. Magic-byte validation, decoding and re-encoding reject malformed files, SVG and unsupported/animated formats. The server strips metadata, resizes within 1800 pixels and stores a randomly named WebP. Response: `{url:'/media/uuid.webp'}`. At most two uploads run concurrently; quotas are 200 uploads per user and 5000 total.
- Order creation validates publication, active entity, coverage and variant. Purchase stock is checked at request time but reserved only when accepted, inside the same SQLite transaction as the status change. Cancellation before dispatch restores deducted stock once.
- Purchase/delivery transitions are requested → accepted → preparing → ready → in_transit → delivered. Cancellation is allowed before dispatch. Customers can cancel only their own requested orders. Sourcing remains an availability inquiry: requested → accepted/cancelled, and accepted → cancelled; it never deducts stock or automatically becomes a purchase.
- Orders retain price, product description/specification/image and commission snapshots. `productSnapshot` is an additional immutable object. Commission estimates and delivery prices are prelaunch estimates, not collections or dispatch records. An optional courier-assignment endpoint for purchase orders is not implemented.
- Creating an invitation returns `{state,invite:{id,token,expiresAt,url}}`; show/copy the link once. Admin state and JSON export exclude password hashes, session identifiers and raw invitation/gate tokens. JSON export contains operational data, not a full restorable backup.

Request JSON is limited to 32 KiB (gate exchange: 2 KiB). Other rate limits include 600 requests/IP/minute, 120 writes/session/minute, 80 access-page requests/IP/hour, 20 gate exchanges/IP/hour, 30 login attempts/IP/15 minutes, eight login attempts/email/15 minutes and 30 uploads/account/hour. Collection limits bound catalogue, orders, tickets and invitations. No demo reset endpoint exists.

Static assets come from `dist/client`; navigation uses `_shell.html`, falling back to `index.html`. Scripts receive a fresh CSP nonce per response. Keep scripts/assets local. All responses use private/no-store caching and no-referrer/noindex headers. Top-level GET navigation to `/access`, `/`, or `/index.html` is allowed from external pages when Fetch Metadata identifies a document navigation. Cross-site API reads, embedded loads, and all writes remain blocked; the private gate and account checks still apply. The frontend's ClientOnly route boundary is required for the pre-rendered TanStack SPA shell to hydrate consistently.

## Verification and scope

```sh
node --test tests/staging-api.test.mjs
npm audit --omit=dev
```

The isolated Node v24.23.0 suite passed 20 tests (including external-link navigation regression) covering gate protection, CSRF/origin checks, owner setup races, scrypt storage, invitations, RBAC and catalogue/order isolation, stock races/transitions, session rotation and revocation, process restart persistence, uploads and media visibility, safe export/audit, and authentication concurrency/rate limits. Test data and passwords are synthetic; fixtures remove their temporary databases and files. Upload tests are also rerun against the patched Sharp version.

This is a bounded single-process private prelaunch implementation, not a production security certification. Shared business records are serialized transactionally in SQLite. There are no payment, email, external carrier or real dispatch integrations. The owner controls setup and invitation; agents must not create a real owner account or populate real records during deployment testing.
