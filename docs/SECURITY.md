# Security

How Directory protects its members' personal data (an owner and, since
D-051, at most one partner), what is checked
automatically, and what is still open. Changing anything here needs owner
approval (AGENTS.md).

## Model

- **One owner per deployment.** Setup is open only until the first passkey
  is registered, and needs `DIRECTORY_SETUP_TOKEN`. After that it answers
  `409 setup_unavailable`.
- **At most one partner** (D-051, owner-approved 2026-12-02). Only the owner,
  from an interactive session, can create an invite. Its secret (`inv_…`,
  256 random bits) is shown once; only its SHA-256 hash is stored. One invite
  is active at a time (a new one revokes the old), and it expires after 7
  days. Joining registers the partner's own passkey through a `join`
  challenge bound to the invite; the claim, the new user, their membership,
  and the passkey are one D1 transaction, so a link works once and a second
  partner is refused (`UNIQUE (household_id, role)` backs this up). Every
  unusable invite answers the same `410 invite_invalid`. Join is rate limited
  like setup. Removing the partner deletes their passkeys, sessions, and
  device tokens; their user row and data stay, private to them. Each member
  still sees only their own data: every query is scoped by
  `principal.user_id`, except what the owner of an item explicitly shares.
- **Sharing is by proposal** (D-052). Nothing is shared by migration. An item
  becomes visible to the partner only after its owner proposes it and the
  partner accepts; the partner then sees a redacted snapshot (omitted fields
  are removed server-side). Changes to shared items, and creating shared
  items, are proposals; the confirmed item stays as it is until the
  recipient accepts. **Only an interactive session can accept, decline, or
  counter**: device and JARVIS tokens and MCP assistants can only
  propose, so an assistant never stands in for partner approval. Accepting
  claims the proposal atomically (`pending → applying`), refuses stale
  proposals by the item's `updated_at`, and is retry-safe. The partner sees
  only busy times (no titles) for private events. Removing the partner
  deletes every share and withdraws open proposals.
- **Shared budget items are projections** (D-053): a shared expense or
  category never carries account ids, balances, or other transactions; a
  summary category carries only its limit and the month's total. Accounts
  and recurring templates can't be shared. The balance counts only shared
  expenses, and only the partner who is owed can record a payment.
- **Every personal-data route resolves a `Principal`** (`http::auth::principal`).
  Core services scope every query by `principal.user_id`. Public routes are
  only health, the sign-in, setup, and join ceremonies, the session probe,
  and sign-out.
- **Passkeys only** (WebAuthn, ES256/RS256, user verification required). No
  passwords exist to phish or reuse.
- **Sessions:** a random token whose SHA-256 hash is stored. The cookie is
  `__Host-dir_session` (HttpOnly, Secure, SameSite=Strict, Path=/). It slides
  to 30 days, with a hard 90-day maximum. With "Remember me" (D-051,
  owner-approved 2026-12-02) it slides to one year from last use with no
  hard maximum; the session check re-sends the cookie so the browser's
  expiry matches. Sign-out revokes it server-side. Leave Remember me off on
  shared devices.
- **CSRF:** on top of SameSite=Strict, cookie-authenticated writes must send
  an `Origin` in `DIRECTORY_ORIGINS`, or get `403 origin_not_allowed`.
- **Device tokens** (`dir_…` bearer) are for native clients and scripts.
  They're hashed at rest and shown once. They can read and write data but
  can't manage credentials (`403 session_required`), so a leaked token can't
  mint more access. Old **JARVIS-only** tokens (D-042, retired by D-056)
  are refused by every route (`403 token_scope`), and new ones can't be
  created.
- **Assistants over MCP** (D-055): Claude or ChatGPT get a `dmcp_` bearer
  through OAuth 2.1 with PKCE S256, after the partner approves on a passkey
  session. Tokens are hashed; access lasts 1 h, refresh 90 days and rotates.
  Scopes are enforced in `authenticate` (`403 assistant_scope`): `read` is
  GETs on planner data, `write` adds create and edit. Assistants can never
  delete, reach files, credentials, settings, export, or grants, or answer
  proposals. Disconnecting in Settings revokes every token at once.
  Partner chat and comments (`/api/v1/messages`, D-057) and Listen Together
  (`/api/v1/listen`, D-058) are outside the assistant allowlist.
- **Listen Together** (D-058) streams only audio files shared with the
  household, through `/api/v1/listen/files/:id/content`; the R2 bucket stays
  private and `/api/v1/files/*` stays owner-only.
- **Messages** (D-057) are scoped to the household; comments only while the
  item is shared. Message pushes carry no payload and the claimed notice
  never includes the text.
- **Rate limiting:** sign-in and setup endpoints allow 30 requests per 10
  minutes per client IP (`429` + `Retry-After`).
- **Files** live in a private R2 bucket (no public URL). Content is served
  only by an authenticated route, as an attachment with
  `Content-Security-Policy: sandbox` and `nosniff`, so uploaded HTML or SVG
  can't run on the app origin.
- **JARVIS** runs typed, parsed commands through module services as the
  caller (no raw database access). Writes need per-plan approval, and a plan
  runs at most once. **Automations** may run only additive commands,
  pre-approved when the rule is saved, and are injection-safe (D-024).
- **Input limits:** JSON bodies are capped at 64 KiB by default (notes
  512 KiB, restore 4 MiB, error reports 32 KiB). Field lengths and formats
  are validated in core, and lists are capped (D-022).
- **Headers:**
  - App shell: CSP `default-src 'self'`, with blob: allowed only for images
    and media; `frame-ancestors 'none'`, `X-Frame-Options: DENY`, and
    `nosniff`.
  - `Referrer-Policy: strict-origin-when-cross-origin`, and a
    Permissions-Policy that denies camera, microphone, and geolocation.
  - API responses: `no-store`.
- **Offline data** (IndexedDB) stays in the owner's browser profile. The
  service worker never caches `/api/*`. Plain sign-out keeps the copy for
  offline use; "sign out and forget this device" deletes it (D-028).
- **Secrets:** only in Wrangler secrets or `.dev.vars` (gitignored). Exports
  never contain credential material.

## Checked automatically (`npm run ci`)

- **Security sweep (smoke):** reads every route from the Worker's router. It
  asserts that each non-public route answers `401` to anonymous callers, and
  that each cookie-authenticated write from a foreign Origin gets `403`. New
  routes are covered without editing the test.
- Credential routes refuse device tokens; setup closes after first use;
  sign-in is rate limited; export holds no secrets; R2 content is sandboxed;
  JARVIS plans run once; automations can't be injected; JARVIS-only tokens
  are refused by data and credential routes.
- MCP: discovery, registration (plain-http redirects refused), the passkey
  consent, a wrong PKCE verifier, read-only tools, assistant 403s on
  deletes, approvals, tokens, grants, and files, refresh rotation (reuse
  refused), and disconnect (401 at once).
- The browser e2e plays a saved track from a `blob:` URL, which catches CSP
  regressions in media playback.

## Review log

- **2026-10-22.** Walked all routes and the auth layer; no unauthenticated or
  unscoped data route was found. Fixed: the app-shell CSP blocked `blob:`
  media, so tracks saved offline wouldn't play. `media-src 'self' blob:` was
  added, and a browser test covers it.

## Open items

- `rsa` 0.9 advisory RUSTSEC-2023-0071 (timing, private-key operations
  only; Directory only verifies). Revisit when `rsa` 0.10 is stable.
- On a shared computer, use "sign out and forget this device" (D-028);
  plain sign-out leaves the offline copy in that browser.
- No rate limit on authenticated routes (single owner; D-022 caps bound
  storage). Revisit if device tokens are given to third-party scripts.
- Signature-verification CPU time hasn't been measured against the Workers
  Free limit (see PROGRESS.md).
- After the first production deploy, run the remote smoke
  (`BASE_URL=https://… npm run smoke`). It checks that every non-public route
  answers 401 anonymously and that the deployed shell sends the security
  headers. The cross-origin half of the sweep needs a session cookie, so it
  runs only locally.
