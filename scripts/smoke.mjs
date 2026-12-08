// End-to-end API tests.
//
//   npm run smoke
//     Starts an isolated `wrangler dev` (fresh local D1/R2), then exercises owner
//     setup, passkey login (software authenticator), sessions, CSRF origin checks,
//     device tokens, private files, and static assets.
//
//   BASE_URL=https://directory.<you>.workers.dev DIRECTORY_API_TOKEN=dir_... npm run smoke
//     Read-mostly checks against a deployed Worker using a device API token.
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { SoftAuthenticator } from "./lib/authenticator.mjs";
import { startDevServer } from "./lib/devserver.mjs";

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${name}\n       ${e.message}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Minimal client with a cookie jar for one session cookie. */
class Client {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
    this.cookie = undefined;
  }
  async req(method, path, { body, headers = {}, origin = true, cookie = true } = {}) {
    const h = { ...headers };
    if (body !== undefined && !(body instanceof Uint8Array) && typeof body !== "string") h["Content-Type"] = "application/json";
    if (origin && this.origin) h.Origin = this.origin;
    if (cookie && this.cookie) h.Cookie = this.cookie;
    const res = await fetch(this.base + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) {
      const [pair] = c.split(";");
      const [name, value] = pair.split("=");
      if (name === "__Host-dir_session") this.cookie = value ? pair : undefined;
    }
    let json;
    const text = await res.text();
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text, headers: res.headers, setCookie: set };
  }
}

async function staticChecks(base) {
  await check("static app shell, SPA fallback, manifest, and service worker are served", async () => {
    const index = await fetch(`${base}/`);
    expect(index.status === 200 && (await index.text()).includes('id="root"'), "index.html");
    const deep = await fetch(`${base}/some/client/route`);
    expect(deep.status === 200, `SPA fallback status ${deep.status}`);
    expect((await fetch(`${base}/manifest.webmanifest`)).status === 200, "manifest");
    const sw = await fetch(`${base}/sw.js`);
    const swText = await sw.text();
    expect(sw.status === 200 && swText.includes("directory-shell-") && !swText.includes("__PRECACHE_MANIFEST__"), "sw.js");
  });
  await check("app shell security headers (docs/SECURITY.md)", async () => {
    const h = (await fetch(`${base}/`)).headers;
    const csp = h.get("content-security-policy") ?? "";
    for (const part of ["default-src 'self'", "frame-ancestors 'none'", "media-src 'self' blob:"]) expect(csp.includes(part), `CSP lacks ${part}: ${csp}`);
    expect(h.get("x-frame-options") === "DENY" && h.get("x-content-type-options") === "nosniff", "frame and sniffing headers");
    expect(/microphone=\(\)/.test(h.get("permissions-policy") ?? ""), "permissions policy");
  });
}

/** Every route in the Worker's router, as [METHOD, path]. */
function routeTable() {
  const src = readFileSync(new URL("../crates/directory-worker/src/lib.rs", import.meta.url), "utf8");
  return [...src.matchAll(/\.(get|post|put|patch|delete)_async\("([^"]+)"/g)].map((m) => [m[1].toUpperCase(), m[2]]);
}
/** Public by design: health, the sign-in/setup/join ceremonies, the session probe, sign-out, and the OAuth endpoints for assistants (D-055). */
const isPublicRoute = (path) => /^\/(oauth\/|\.well-known\/)/.test(path) || /^\/api\/v1\/(health|auth\/(session|login\/|setup\/|join\/|logout))/.test(path);
const fillRoute = (path) => path.replace(/:date/g, "2026-01-01").replace(/:kind/g, "notes").replace(/:[a-z_]+/g, "0".repeat(32));
const bodyFor = (method) => (method === "GET" || method === "DELETE" ? undefined : {});

/** Non-public routes that answer something other than 401 to an anonymous caller. */
async function anonymousLeaks(api) {
  const open = [];
  for (const [method, path] of routeTable()) {
    if (isPublicRoute(path)) continue;
    const r = await api.req(method, fillRoute(path), { body: bodyFor(method), cookie: false });
    if (r.status !== 401) open.push(`${method} ${path} → ${r.status}`);
  }
  return open;
}

/** A local stand-in for a push service: /ok/* answers 201, /gone/* 410. */
async function mockPush(port) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(req.url.startsWith("/gone/") ? 410 : 201).end();
    });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    origin: `http://127.0.0.1:${port}`,
    privateKey: privateKey.export({ format: "jwk" }).d,
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url"),
    requests,
    /** Wait for `n` pushes (up to 10 s). */
    async wait(n) {
      for (let i = 0; i < 100 && requests.length < n; i++) await new Promise((r) => setTimeout(r, 100));
      expect(requests.length >= n, `expected ${n} push(es), got ${requests.length}`);
      return requests.slice(0, n);
    },
    close: () => server.close(),
  };
}

async function local() {
  console.log("starting isolated wrangler dev (fresh D1/R2 state)…");
  const push = await mockPush(8799);
  const server = await startDevServer({
    port: 8790,
    name: "smoke",
    vars: { VAPID_PRIVATE_KEY: push.privateKey, VAPID_SUBJECT: "mailto:smoke@example.com", DIRECTORY_PUSH_TEST_ORIGIN: push.origin },
  });
  const { baseUrl, origin, rpId, setupToken } = server;
  console.log(`smoke: ${baseUrl}`);
  const api = new Client(baseUrl, origin);
  const key = new SoftAuthenticator({ rpId, origin });
  let deviceSecret;
  let deviceTokenId;

  try {
    await check("health ok, schema at expected version", async () => {
      const r = await api.req("GET", "/api/v1/health");
      expect(r.status === 200 && r.json.status === "ok", JSON.stringify(r.json));
      expect(/^schema v\d+$/.test(r.json.checks.find((c) => c.name === "database").detail), "schema");
      expect(r.headers.get("cache-control") === "no-store", "no-store");
    });

    await check("unknown API route → JSON 404", async () => {
      const r = await api.req("GET", "/api/v1/nope");
      expect(r.status === 404 && r.json.error === "not_found", `${r.status}`);
    });

    await check("fresh install: unauthenticated, setup required", async () => {
      const r = await api.req("GET", "/api/v1/auth/session");
      expect(r.status === 200 && !r.json.authenticated && r.json.setupRequired, JSON.stringify(r.json));
    });

    await check("private routes reject anonymous callers", async () => {
      for (const [m, p] of [["GET", "/api/v1/files"], ["GET", "/api/v1/auth/passkeys"], ["GET", "/api/v1/auth/tokens"]]) {
        const r = await api.req(m, p);
        expect(r.status === 401, `${m} ${p} → ${r.status}`);
      }
    });

    await check("setup rejects a wrong setup token", async () => {
      const r = await api.req("POST", "/api/v1/auth/setup/options", { body: { setupToken: "wrong" } });
      expect(r.status === 401 && r.json.error === "setup_token_invalid", `${r.status} ${r.text}`);
    });

    await check("setup registers the owner passkey and starts a session", async () => {
      const opts = await api.req("POST", "/api/v1/auth/setup/options", { body: { setupToken, displayName: "Smoke Owner" } });
      expect(opts.status === 200, `options ${opts.status} ${opts.text}`);
      expect(opts.json.publicKey.rp.id === rpId, "rp id");
      expect(opts.json.publicKey.authenticatorSelection.userVerification === "required", "uv required");
      const r = await api.req("POST", "/api/v1/auth/setup/verify", { body: key.register(opts.json, "Smoke key") });
      expect(r.status === 201, `verify ${r.status} ${r.text}`);
      const cookie = r.setCookie.find((c) => c.startsWith("__Host-dir_session="));
      expect(cookie && /HttpOnly/.test(cookie) && /Secure/.test(cookie) && /SameSite=Strict/.test(cookie), `cookie: ${cookie}`);
      const s = await api.req("GET", "/api/v1/auth/session");
      expect(s.json.authenticated && s.json.user.displayName === "Smoke Owner" && !s.json.setupRequired, JSON.stringify(s.json));
    });

    await check("setup is closed once an owner exists", async () => {
      const r = await api.req("POST", "/api/v1/auth/setup/options", { body: { setupToken } });
      expect(r.status === 409 && r.json.error === "setup_unavailable", `${r.status}`);
    });

    const payload = `directory smoke ${new Date().toISOString()}`;

    await check("cookie-authenticated write without Origin → 403", async () => {
      const r = await api.req("POST", "/api/v1/tasks", { body: { title: "csrf" }, origin: false });
      expect(r.status === 403 && r.json.error === "origin_not_allowed", `${r.status}`);
      const evil = await fetch(`${baseUrl}/api/v1/tasks`, {
        method: "POST",
        headers: { Cookie: api.cookie, Origin: "https://evil.example", "Content-Type": "application/json" },
        body: JSON.stringify({ title: "csrf" }),
      });
      expect(evil.status === 403, `foreign origin → ${evil.status}`);
    });

    await check("files: streamed upload, folders, download (attachment), rename/move, conflicts, quota, delete", async () => {
      const upload = (folder, name, body, type = "text/plain; charset=utf-8") =>
        api.req("POST", `/api/v1/files?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}`, {
          body,
          headers: { "Content-Type": type },
        });
      const up = await upload("docs/2026", "Résumé.txt", payload);
      expect(up.status === 201 && up.json.size === Buffer.byteLength(payload) && up.json.content_type === "text/plain", `upload → ${up.text}`);
      expect((await upload("docs/2026", "Résumé.txt", "dup")).status === 409, "duplicate name");
      expect((await upload("", "../evil", "x")).status === 400, "bad name");

      const root = await api.req("GET", "/api/v1/files");
      expect(root.json.folders.includes("docs") && root.json.files.length === 0, `root → ${root.text}`);
      const docs = await api.req("GET", "/api/v1/files?folder=docs");
      expect(docs.json.folders.join() === "2026", "nested folder");

      const get = await api.req("GET", `/api/v1/files/${up.json.id}/content`);
      expect(get.status === 200 && get.text === payload, "content streamed back");
      expect(/^attachment; filename="R_sum_\.txt"; filename\*=UTF-8''R%C3%A9sum%C3%A9\.txt$/.test(get.headers.get("content-disposition")), get.headers.get("content-disposition"));
      expect(get.headers.get("content-security-policy").includes("sandbox"), "sandboxed");
      expect(get.headers.get("accept-ranges") === "bytes", "advertises ranges");

      // Range requests (media seeking, resumed downloads).
      const size = Buffer.byteLength(payload);
      const part = await api.req("GET", `/api/v1/files/${up.json.id}/content`, { headers: { Range: "bytes=0-4" } });
      expect(part.status === 206 && part.text === Buffer.from(payload).subarray(0, 5).toString(), `range → ${part.status} ${part.text}`);
      expect(part.headers.get("content-range") === `bytes 0-4/${size}` && part.headers.get("content-length") === "5", part.headers.get("content-range"));
      const tail = await api.req("GET", `/api/v1/files/${up.json.id}/content`, { headers: { Range: "bytes=-3" } });
      expect(tail.status === 206 && tail.headers.get("content-range") === `bytes ${size - 3}-${size - 1}/${size}`, "suffix range");
      const past = await api.req("GET", `/api/v1/files/${up.json.id}/content`, { headers: { Range: `bytes=${size}-` } });
      expect(past.status === 416 && past.headers.get("content-range") === `bytes */${size}`, `unsatisfiable → ${past.status}`);

      const moved = await api.req("PATCH", `/api/v1/files/${up.json.id}`, { body: { folder: "archive", name: "cv.txt" } });
      expect(moved.json.folder === "archive" && moved.json.name === "cv.txt", `move → ${moved.text}`);
      expect((await api.req("GET", `/api/v1/files/${up.json.id}/content`)).text === payload, "content survives move");

      const usage = await api.req("GET", "/api/v1/files/usage");
      expect(usage.json.used === Buffer.byteLength(payload) && usage.json.quota === 1_000_000, `usage → ${usage.text}`);
      const big = await upload("", "big.bin", new Uint8Array(1_100_000), "application/octet-stream");
      expect(big.status === 507 && big.json.error === "quota_exceeded", `over quota → ${big.status}`);

      expect((await api.req("DELETE", `/api/v1/files/${up.json.id}`)).status === 204, "delete");
      expect((await api.req("GET", `/api/v1/files/${up.json.id}/content`)).status === 404, "gone");
      expect((await api.req("GET", "/api/v1/files/usage")).json.used === 0, "usage released");

      // Concurrent uploads that each fit but together don't: usage never ends up over the quota (D-033).
      const burst = await Promise.all(
        Array.from({ length: 5 }, (_, i) => upload("burst", `part-${i}.bin`, new Uint8Array(300_000), "application/octet-stream")),
      );
      const stored = burst.filter((r) => r.status === 201);
      expect(stored.length <= 3 && burst.every((r) => r.status === 201 || r.json.error === "quota_exceeded"), `burst → ${burst.map((r) => r.status)}`);
      const after = (await api.req("GET", "/api/v1/files/usage")).json.used;
      expect(after === stored.length * 300_000 && after <= 1_000_000, `burst usage → ${after}`);
      for (const r of stored) expect((await api.req("DELETE", `/api/v1/files/${r.json.id}`)).status === 204, "burst cleanup");
    });

    await check("tasks: create, validate, subtasks one level deep, filters, completion, clear due date, cascade delete", async () => {
      const bad = await api.req("POST", "/api/v1/tasks", { body: { title: "   " } });
      expect(bad.status === 400 && bad.json.error === "invalid_input" && /title/.test(bad.json.message), `blank title → ${bad.status}`);
      const badDate = await api.req("POST", "/api/v1/tasks", { body: { title: "x", due_date: "2026-02-30" } });
      expect(badDate.status === 400 && /due_date/.test(badDate.json.message), `bad date → ${badDate.status}`);

      const parent = await api.req("POST", "/api/v1/tasks", {
        body: { title: "Plan trip", priority: "high", due_date: "2026-12-01", notes: "flights\nhotel" },
      });
      expect(parent.status === 201 && parent.json.status === "todo" && parent.json.priority === "high", `create → ${parent.status} ${parent.text}`);
      expect(!("owner_id" in parent.json), "owner_id hidden");
      const child = await api.req("POST", "/api/v1/tasks", { body: { title: "Book flights", parent_id: parent.json.id } });
      expect(child.status === 201 && child.json.parent_id === parent.json.id, `subtask → ${child.status}`);
      const grandchild = await api.req("POST", "/api/v1/tasks", { body: { title: "Nope", parent_id: child.json.id } });
      expect(grandchild.status === 400, `grandchild → ${grandchild.status}`);

      const done = await api.req("PATCH", `/api/v1/tasks/${child.json.id}`, { body: { status: "done" } });
      expect(done.status === 200 && done.json.completed_at > 0, `complete → ${done.status} ${done.text}`);
      const open = await api.req("GET", "/api/v1/tasks?status=open");
      expect(open.json.tasks.some((t) => t.id === parent.json.id) && !open.json.tasks.some((t) => t.id === child.json.id), "open filter");
      const closed = await api.req("GET", "/api/v1/tasks?status=closed");
      expect(closed.json.tasks.some((t) => t.id === child.json.id), "closed filter");
      expect((await api.req("GET", "/api/v1/tasks?status=bogus")).status === 400, "bad filter");

      const cleared = await api.req("PATCH", `/api/v1/tasks/${parent.json.id}`, { body: { due_date: null, title: "Plan the trip" } });
      expect(cleared.json.due_date === null && cleared.json.title === "Plan the trip" && cleared.json.priority === "high", `patch → ${cleared.text}`);

      expect((await api.req("GET", `/api/v1/tasks/${"0".repeat(32)}`)).status === 404, "unknown id");
      expect((await api.req("DELETE", `/api/v1/tasks/${parent.json.id}`)).status === 204, "delete");
      expect((await api.req("GET", `/api/v1/tasks/${child.json.id}`)).status === 404, "subtask deleted with parent");
      expect((await fetch(`${baseUrl}/api/v1/tasks`)).status === 401, "anonymous → 401");
    });

    await check("categories (D-049): CRUD, unique names, assign (idempotent), foreign ids refused, delete keeps the task", async () => {
      const post = (body) => api.req("POST", "/api/v1/categories", { body });
      const school = await post({ name: "School", color: "#2C7" });
      expect(school.status === 201 && school.json.color === "#22cc77" && school.json.icon === null && !("owner_id" in school.json), `create → ${school.text}`);
      expect((await post({ name: " school " })).json.message?.includes("name"), "duplicate name (any case) refused");
      expect((await post({ name: "x", color: "red" })).status === 400, "bad colour");
      expect((await post({ name: "y".repeat(41) })).status === 400, "long name");
      const replay = await post({ id: "a".repeat(32), name: "Important" });
      expect(replay.status === 201 && (await post({ id: "a".repeat(32), name: "Important" })).status === 409, "replayed create → 409");
      const important = replay.json;

      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Essay" } })).json;
      const put = (id, ids) => api.req("PUT", `/api/v1/tasks/${id}/categories`, { body: { category_ids: ids } });
      const set = await put(task.id, [school.json.id, important.id, school.json.id]);
      expect(set.status === 200 && set.json.category_ids.join() === `${school.json.id},${important.id}`, `assign → ${set.text}`);
      expect((await put(task.id, [school.json.id, important.id])).status === 200, "same set again (idempotent)");
      expect((await put(task.id, ["b".repeat(32)])).status === 400, "unknown category id refused");
      expect((await put("c".repeat(32), [school.json.id])).status === 404, "unknown task → 404");
      let list = (await api.req("GET", "/api/v1/categories")).json;
      expect(list.categories.map((c) => c.name).join() === "Important,School" && list.tasks.length === 2, `list → ${JSON.stringify(list)}`);

      const renamed = await api.req("PATCH", `/api/v1/categories/${important.id}`, { body: { name: "Urgent", icon: "⚡" } });
      expect(renamed.status === 200 && renamed.json.name === "Urgent" && renamed.json.icon === "⚡", `rename → ${renamed.text}`);
      expect((await api.req("PATCH", `/api/v1/categories/${important.id}`, { body: { name: "SCHOOL" } })).status === 400, "rename to a used name");

      expect((await api.req("DELETE", `/api/v1/categories/${school.json.id}`)).status === 204, "delete");
      expect((await api.req("DELETE", `/api/v1/categories/${school.json.id}`)).status === 404, "deleted twice → 404");
      expect((await api.req("GET", `/api/v1/tasks/${task.id}`)).status === 200, "the task stays");
      list = (await api.req("GET", "/api/v1/categories")).json;
      expect(list.tasks.length === 1 && list.tasks[0].category_id === important.id, "only its assignments went");
      const doc = (await api.req("GET", "/api/v1/export")).json;
      expect(doc.categories.length === 1 && doc.task_categories.length === 1, "in export");

      expect((await api.req("DELETE", `/api/v1/tasks/${task.id}`)).status === 204, "delete task");
      expect((await api.req("GET", "/api/v1/categories")).json.tasks.length === 0, "task delete drops its assignments");
      await api.req("DELETE", `/api/v1/categories/${important.id}`);
      for (const [m, p] of [["GET", "/api/v1/categories"], ["PUT", `/api/v1/tasks/${task.id}/categories`]]) {
        expect((await fetch(`${baseUrl}${p}`, { method: m })).status === 401, `anonymous ${m} → 401`);
      }
    });

    await check("budget (D-050): accounts, categories, transfers, recurring post (idempotent), import skips known ids, deletes", async () => {
      const B = "/api/v1/budget";
      const post = (kind, body) => api.req("POST", `${B}/${kind}`, { body });
      const empty = (await api.req("GET", B)).json;
      expect(empty.currency === "CAD" && empty.accounts.length === 0 && empty.transactions.length === 0, `empty → ${JSON.stringify(empty)}`);
      expect((await api.req("PUT", `${B}/settings`, { body: { currency: "eur" } })).json.currency === "EUR", "currency upper-cased");
      expect((await api.req("PUT", `${B}/settings`, { body: { currency: "euro" } })).status === 400, "bad currency");
      await api.req("PUT", `${B}/settings`, { body: { currency: "CAD" } });

      const cheq = await post("accounts", { id: "1".repeat(32), name: "Chequing", kind: "chequing", opening_balance: 100000 });
      expect(cheq.status === 201 && cheq.json.opening_balance === 100000 && !("owner_id" in cheq.json), `account → ${cheq.text}`);
      expect((await post("accounts", { id: "1".repeat(32), name: "Chequing" })).status === 409, "replayed create → 409");
      expect((await post("accounts", { name: " chequing " })).status === 400, "duplicate account name refused");
      const save = (await post("accounts", { name: "Savings", kind: "savings" })).json;
      const food = (await post("categories", { name: "Groceries", kind: "expense", monthly_budget: 40000 })).json;
      const pay = (await post("categories", { name: "Salary", kind: "income" })).json;
      expect((await post("categories", { name: "Bonus", kind: "income", monthly_budget: 5 })).status === 400, "income has no budget");

      const txn = (body) => post("transactions", { account_id: cheq.json.id, date: "2026-11-02", ...body });
      const spend = await txn({ kind: "expense", category_id: food.id, amount: 2550, payee: "Market" });
      expect(spend.status === 201 && spend.json.amount === 2550, `expense → ${spend.text}`);
      expect((await txn({ kind: "expense", category_id: pay.id, amount: 1 })).status === 400, "category kind must match");
      expect((await txn({ kind: "expense", amount: 0 })).status === 400, "zero amount refused");
      expect((await txn({ kind: "transfer", to_account_id: cheq.json.id, amount: 5 })).status === 400, "transfer to itself refused");
      expect((await txn({ kind: "transfer", to_account_id: save.id, amount: 5000 })).status === 201, "transfer");
      const edited = await api.req("PUT", `${B}/transactions/${spend.json.id}`, { body: { kind: "expense", account_id: cheq.json.id, category_id: food.id, amount: 2600, date: "2026-11-02", payee: "Market" } });
      expect(edited.status === 200 && edited.json.amount === 2600, `replace → ${edited.text}`);

      const rent = await post("templates", { kind: "expense", account_id: cheq.json.id, amount: 120000, payee: "Rent", cadence: "monthly", next_date: "2026-01-31" });
      expect(rent.status === 201 && rent.json.anchor_day === 31, `template → ${rent.text}`);
      const occ = "2".repeat(32);
      const posted = await api.req("POST", `${B}/templates/${rent.json.id}/post`, { body: { id: occ } });
      expect(posted.status === 201 && posted.json.transaction.date === "2026-01-31" && posted.json.template.next_date === "2026-02-28", `post → ${posted.text}`);
      expect((await api.req("POST", `${B}/templates/${rent.json.id}/post`, { body: { id: occ } })).status === 409, "replayed post → 409");

      const row = (id) => ({ id, kind: "expense", account_id: cheq.json.id, amount: 300, date: "2026-10-01", payee: "Cafe" });
      const imp = await api.req("POST", `${B}/import`, { body: { transactions: [row("3".repeat(32)), row("4".repeat(32))] } });
      expect(imp.status === 200 && imp.json.imported === 2 && imp.json.skipped === 0, `import → ${imp.text}`);
      const again = await api.req("POST", `${B}/import`, { body: { transactions: [row("3".repeat(32)), row("5".repeat(32))] } });
      expect(again.json.imported === 1 && again.json.skipped === 1, `re-import → ${again.text}`);
      const bad = await api.req("POST", `${B}/import`, { body: { transactions: [row("6".repeat(32)), { ...row("7".repeat(32)), amount: -1 }] } });
      expect(bad.status === 400, "one bad row refuses the whole import");

      const all = (await api.req("GET", B)).json;
      expect(all.transactions.length === 6 && all.templates.length === 1 && all.categories.length === 2, `load → ${all.transactions.length}`);
      expect((await api.req("DELETE", `${B}/accounts/${cheq.json.id}`)).json?.message?.includes("archive"), "account in use refused");
      expect((await api.req("DELETE", `${B}/categories/${food.id}`)).status === 204, "delete category");
      expect((await api.req("GET", B)).json.transactions.every((t) => t.category_id !== food.id), "its transactions stay, uncategorized");
      expect((await api.req("DELETE", `${B}/nonsense/${food.id}`)).status === 404, "unknown kind → 404");
      for (const t of all.transactions) await api.req("DELETE", `${B}/transactions/${t.id}`);
      await api.req("DELETE", `${B}/templates/${rent.json.id}`);
      expect((await api.req("DELETE", `${B}/accounts/${cheq.json.id}`)).status === 204, "unused account deletes");
      for (const [m, p] of [["GET", B], ["POST", `${B}/transactions`], ["POST", `${B}/import`]]) {
        expect((await fetch(`${baseUrl}${p}`, { method: m })).status === 401, `anonymous ${m} ${p} → 401`);
      }
    });

    await check("reminders (D-049): IANA zones, recurrence, complete/uncomplete, snooze, merge conflicts, lists, task links, soft delete", async () => {
      const post = (body) => api.req("POST", "/api/v1/reminders", { body });
      const act = (id, what, body = {}) => api.req("POST", `/api/v1/reminders/${id}/${what}`, { body });
      expect((await post({ title: " " })).status === 400, "blank title");
      expect((await post({ title: "x", timezone: "Mars/Base" })).status === 400, "unknown zone refused");
      expect((await post({ title: "x", due_time: "20:00" })).status === 400, "time without a date");

      // Winter (EST, UTC−5) and summer (EDT, UTC−4) through the runtime's Intl.
      const winter = await post({ title: "Submit assignment", due_date: "2030-01-07", due_time: "20:00", timezone: "America/Toronto" });
      expect(winter.status === 201 && winter.json.due_at === Date.UTC(2030, 0, 8, 1) && !("owner_id" in winter.json), `EST → ${winter.text}`);
      expect(winter.json.alerts.length === 1 && winter.json.alerts[0].kind === "before", "default alert at the due time");
      const summer = await post({ title: "Summer", due_date: "2030-07-08", due_time: "20:00", timezone: "America/Toronto", alerts: [] });
      expect(summer.json.due_at === Date.UTC(2030, 6, 9, 0) && summer.json.alerts.length === 0, `EDT → ${summer.text}`);
      const undated = await post({ title: "Someday" });
      expect(undated.status === 201 && undated.json.due_date === null && undated.json.alerts.length === 0, "undated: no alerts");

      const weekly = await post({
        title: "Review notes", due_date: "2030-01-07", timezone: "America/Toronto",
        recurrence: { freq: "weekly", weekdays: [0, 2] }, priority: "high", flagged: true,
      });
      expect(weekly.status === 201 && weekly.json.recurrence.anchor === "2030-01-07", `weekly → ${weekly.text}`);
      const id = weekly.json.id;
      let r = await act(id, "complete");
      expect(r.status === 200 && r.json.due_date === "2030-01-09" && r.json.completed_at === null, `advance Mon → Wed → ${r.text}`);
      expect((await act(id, "complete", { occurrence: "2030-01-07" })).json.due_date === "2030-01-09", "completing it again is a no-op");
      r = await act(id, "uncomplete");
      expect(r.json.due_date === "2030-01-07", `uncomplete → ${r.text}`);
      r = await act(id, "snooze", { minutes: 60 });
      expect(r.status === 200 && Math.abs(r.json.snoozed_until - (Date.now() + 3_600_000)) < 120_000, `snooze 1h → ${r.text}`);
      expect((await act(id, "snooze", { minutes: 60, tomorrow: true })).status === 400, "one snooze option only");
      expect((await act(id, "snooze", { tomorrow: true, occurrence: "2029-12-31" })).status === 409, "stale occurrence → 409");
      const hist = await api.req("GET", `/api/v1/reminders/${id}/history`);
      expect(hist.json.map((h) => h.action).join() === "snoozed,uncompleted,completed", `history → ${hist.text}`);
      const agenda = await api.req("GET", "/api/v1/reminders/agenda?from=2030-01-07&to=2030-01-13");
      const mine = agenda.json.filter((a) => a.reminder_id === id).map((a) => a.date).join();
      expect(agenda.status === 200 && mine === "2030-01-07,2030-01-09", `agenda → ${agenda.text}`);
      expect((await api.req("GET", "/api/v1/reminders/agenda?from=2030-01-07&to=2031-01-07")).status === 400, "agenda span bounded");

      // Field-level merge: disjoint edits from an old base merge; overlapping ones conflict.
      const v = r.json.version;
      expect((await api.req("PATCH", `/api/v1/reminders/${id}`, { body: { base_version: v, title: "Review all notes" } })).status === 200, "edit");
      const merged = await api.req("PATCH", `/api/v1/reminders/${id}`, { body: { base_version: v, flagged: false } });
      expect(merged.status === 200 && merged.json.title === "Review all notes" && merged.json.flagged === false, `merge → ${merged.text}`);
      const clash = await api.req("PATCH", `/api/v1/reminders/${id}`, { body: { base_version: v, title: "Other" } });
      expect(clash.status === 409 && clash.json.fields.includes("title") && clash.json.reminder.title === "Review all notes", `conflict → ${clash.text}`);

      // Lists and categories.
      const list = await api.req("POST", "/api/v1/reminder-lists", { body: { name: "School", color: "#2C7" } });
      expect(list.status === 201 && (await api.req("POST", "/api/v1/reminder-lists", { body: { name: "school" } })).status === 400, `list → ${list.text}`);
      const cat = (await api.req("POST", "/api/v1/categories", { body: { name: "Important" } })).json;
      r = await api.req("PATCH", `/api/v1/reminders/${id}`, { body: { list_id: list.json.id, category_ids: [cat.id] } });
      expect(r.json.list_id === list.json.id && r.json.category_ids.join() === cat.id, `assign → ${r.text}`);
      expect((await api.req("PATCH", `/api/v1/reminders/${id}`, { body: { category_ids: ["b".repeat(32)] } })).status === 400, "unknown category refused");
      expect((await api.req("DELETE", `/api/v1/categories/${cat.id}`)).status === 204, "delete the category");
      expect((await api.req("GET", `/api/v1/reminders/${id}`)).json.category_ids.length === 0, "category delete drops only its assignments");
      expect((await api.req("DELETE", `/api/v1/reminder-lists/${list.json.id}`)).status === 204, "delete the list");
      expect((await api.req("GET", `/api/v1/reminders/${id}`)).json.list_id === null, "list delete keeps the reminder");

      // A task link with auto-complete; completing the task completes the reminder, not the reverse.
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Essay" } })).json;
      const linked = await post({ title: "Essay reminder", due_date: "2030-01-07", task_id: task.id, complete_with_task: true });
      const loose = await post({ title: "Loose", due_date: "2030-01-07", task_id: task.id });
      expect(linked.status === 201 && (await post({ title: "x", task_id: "c".repeat(32) })).status === 400, "unknown task refused");
      await act(loose.json.id, "complete");
      expect((await api.req("GET", `/api/v1/tasks/${task.id}`)).json.status !== "done", "a reminder never completes its task");
      await api.req("PATCH", `/api/v1/tasks/${task.id}`, { body: { status: "done" } });
      expect((await api.req("GET", `/api/v1/reminders/${linked.json.id}`)).json.completed_at > 0, "task done → linked reminder done");
      expect((await api.req("DELETE", `/api/v1/tasks/${task.id}`)).status === 204, "delete the task");
      expect((await api.req("GET", `/api/v1/reminders/${loose.json.id}`)).json.task_id === null, "task delete unlinks reminders");

      // Soft delete, restore, purge; export.
      expect((await api.req("DELETE", `/api/v1/reminders/${undated.json.id}`)).status === 204, "soft delete");
      expect((await api.req("GET", `/api/v1/reminders/${undated.json.id}`)).json.deleted_at > 0, "recoverable");
      expect((await act(undated.json.id, "restore")).json.deleted_at === null, "restore");
      const doc = (await api.req("GET", "/api/v1/export")).json;
      expect(doc.reminders.length === 6 && doc.reminder_history.length >= 3 && doc.reminder_occurrences.length >= 1, "in export");
      for (const x of (await api.req("GET", "/api/v1/reminders")).json) {
        await api.req("DELETE", `/api/v1/reminders/${x.id}`);
        expect((await api.req("DELETE", `/api/v1/reminders/${x.id}`)).status === 204, "second delete purges");
      }
      expect((await api.req("GET", "/api/v1/reminders")).json.length === 0, "all purged");
      for (const [m, p] of [["GET", "/api/v1/reminders"], ["POST", `/api/v1/reminders/${id}/complete`], ["GET", "/api/v1/reminder-lists"]]) {
        expect((await fetch(`${baseUrl}${p}`, { method: m })).status === 401, `anonymous ${m} ${p} → 401`);
      }
    });

    await check("notifications (D-049): devices, endpoint allowlist, payload-free VAPID push, claim once, ack, expiry, scheduled snooze alert", async () => {
      const cfg = await api.req("GET", "/api/v1/notifications/config");
      expect(cfg.status === 200 && cfg.json.enabled && cfg.json.public_key === push.publicKey, `config → ${cfg.text}`);
      const reg = (endpoint, label = "") => api.req("POST", "/api/v1/notifications/subscriptions", { body: { endpoint, label } });
      expect((await reg("https://evil.example/push/1")).status === 400, "unknown push host refused");
      expect((await reg("https://fcm.googleapis.com:8443/fcm/send/x")).status === 400, "non-default port refused");
      const a = await reg(`${push.origin}/ok/a`, "Smoke\u0007 phone");
      expect(a.status === 200 && a.json.label === "Smoke phone" && !("endpoint" in a.json) && !("owner_id" in a.json), `register → ${a.text}`);
      expect((await reg(`${push.origin}/ok/a`, "Smoke phone")).json.id === a.json.id, "renewing keeps the device");
      const gone = await reg(`${push.origin}/gone/b`, "Old laptop");
      expect((await api.req("GET", "/api/v1/notifications/subscriptions")).json.length === 2, "two devices");

      // A test notification goes out at once, with no payload.
      push.requests.length = 0;
      const t = await api.req("POST", "/api/v1/notifications/test", { body: {} });
      expect(t.status === 202 && t.json.notice_id, `test → ${t.text}`);
      expect((await api.req("POST", "/api/v1/notifications/test", { body: {} })).status === 429, "second test within 30 s → busy");
      const sent = await push.wait(2);
      for (const p of sent) {
        expect(p.method === "POST" && p.body.length === 0, "payload-free POST");
        const auth = p.headers.authorization ?? "";
        expect(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(auth) && auth.endsWith(push.publicKey), `VAPID header → ${auth}`);
        expect(p.headers.ttl === "43200" && p.headers.urgency === "high" && p.headers.topic === t.json.notice_id.slice(0, 32), "push headers");
      }
      const devices = (await api.req("GET", "/api/v1/notifications/subscriptions")).json;
      expect(devices.length === 1 && devices[0].id === a.json.id && devices[0].last_ok_at, "410 removed the expired device; the other was accepted");
      expect((await api.req("DELETE", `/api/v1/notifications/subscriptions/${gone.json.id}`)).status === 404, "already removed");

      // The service worker claims what to show; a claim is once only.
      const claim = (endpoint) => api.req("POST", "/api/v1/notifications/claim", { body: { endpoint } });
      const shown = await claim(`${push.origin}/ok/a`);
      expect(shown.status === 200 && shown.json.length === 1 && shown.json[0].reminder_id === null, `claim → ${shown.text}`);
      expect((await claim(`${push.origin}/ok/a`)).json.length === 0, "claimed once");
      const stranger = await claim(`${push.origin}/ok/unknown`);
      expect(stranger.status === 200 && stranger.json.length === 0, "unknown endpoint: nothing to show (and no hint whose it is)");
      const ack = (id, action) => api.req("POST", `/api/v1/notifications/deliveries/${id}/ack`, { body: { action } });
      expect((await ack(shown.json[0].delivery_id, "opened")).status === 204, "ack");
      expect((await ack("c".repeat(32), "opened")).status === 404, "unknown delivery");
      expect((await ack(shown.json[0].delivery_id, "explode")).status === 400, "unknown action");

      // The cron path: a snooze alert a few seconds out, then one scheduled run.
      const rem = await api.req("POST", "/api/v1/reminders", { body: { title: "Dentist", due_date: "2031-05-01", due_time: "10:00", timezone: "UTC" } });
      const until = Date.now() + 3000;
      const sn = await api.req("POST", `/api/v1/reminders/${rem.json.id}/snooze`, { body: { until } });
      expect(sn.status === 200 && sn.json.snoozed_until === until, `snooze → ${sn.text}`);
      await new Promise((r) => setTimeout(r, 3500));
      push.requests.length = 0;
      const run = await fetch(`${baseUrl}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*`);
      const ran = await run.text();
      expect(run.ok && !ran.includes("<html"), `scheduled → ${run.status} ${ran.slice(0, 80)}`);
      await push.wait(1);
      const due = (await claim(`${push.origin}/ok/a`)).json;
      expect(due.length === 1 && due[0].reminder_id === rem.json.id && due[0].occurrence === "2031-05-01", `scheduled claim → ${JSON.stringify(due)}`);
      expect(due[0].title === "Dentist" && !due[0].body.includes("Dentist") && due[0].url.includes(rem.json.id), "title, time-only body, deep link");
      // A second run finds nothing new: one logical alert, one push.
      push.requests.length = 0;
      await fetch(`${baseUrl}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*`);
      await new Promise((r) => setTimeout(r, 500));
      expect(push.requests.length === 0, "no duplicate push");
      // The notification's Complete button, as the service worker sends it.
      const done = await api.req("POST", `/api/v1/reminders/${rem.json.id}/complete`, { body: { occurrence: due[0].occurrence } });
      expect(done.status === 200 && done.json.completed_at, `complete → ${done.text}`);
      expect((await ack(due[0].delivery_id, "completed")).status === 204, "ack completed");
      const hist = (await api.req("GET", "/api/v1/notifications/history?limit=10")).json;
      const h = hist.find((x) => x.reminder_id === rem.json.id);
      expect(h && h.title === "Dentist" && !h.open && h.deliveries[0].state === "completed", `history → ${JSON.stringify(h)}`);
      const test = hist.find((x) => x.reminder_id === "");
      expect(test && test.deliveries.map((d) => d.state).sort().join() === "expired,opened", `test history → ${JSON.stringify(test)}`);
    });

    await check("projects: create, assign tasks (top-level only), archive, delete unassigns tasks", async () => {
      expect((await api.req("POST", "/api/v1/projects", { body: { name: "" } })).status === 400, "blank name");
      const proj = await api.req("POST", "/api/v1/projects", { body: { name: "Kitchen remodel", description: "Q1" } });
      expect(proj.status === 201 && proj.json.status === "active", `create → ${proj.status} ${proj.text}`);
      const task = await api.req("POST", "/api/v1/tasks", { body: { title: "Get quotes", project_id: proj.json.id } });
      expect(task.status === 201 && task.json.project_id === proj.json.id, `assigned → ${task.text}`);
      const unknown = await api.req("POST", "/api/v1/tasks", { body: { title: "x", project_id: "f".repeat(32) } });
      expect(unknown.status === 400 && /project_id/.test(unknown.json.message), `unknown project → ${unknown.status}`);
      const sub = await api.req("POST", "/api/v1/tasks", {
        body: { title: "Call contractor", parent_id: task.json.id, project_id: proj.json.id },
      });
      expect(sub.status === 400, `subtask with project → ${sub.status}`);

      const archived = await api.req("PATCH", `/api/v1/projects/${proj.json.id}`, { body: { status: "archived" } });
      expect(archived.json.status === "archived", "archive");
      const active = await api.req("GET", "/api/v1/projects");
      expect(!active.json.projects.some((p) => p.id === proj.json.id), "archived hidden by default");
      const all = await api.req("GET", "/api/v1/projects?include=archived");
      expect(all.json.projects.some((p) => p.id === proj.json.id), "include=archived");

      expect((await api.req("DELETE", `/api/v1/projects/${proj.json.id}`)).status === 204, "delete project");
      const kept = await api.req("GET", `/api/v1/tasks/${task.json.id}`);
      expect(kept.status === 200 && kept.json.project_id === null, `task kept, unassigned → ${kept.text}`);
      await api.req("DELETE", `/api/v1/tasks/${task.json.id}`);
    });

    await check("notes: summaries without bodies, optimistic concurrency (409 with current), pin, delete", async () => {
      const n = await api.req("POST", "/api/v1/notes", { body: { body: "# Packing list\n\npassport\ncharger" } });
      expect(n.status === 201 && n.json.title === "", `create → ${n.status} ${n.text}`);
      const list = await api.req("GET", "/api/v1/notes");
      const row = list.json.notes.find((x) => x.id === n.json.id);
      expect(row && row.title === "Packing list" && row.excerpt === "passport charger" && !("body" in row), `summary → ${JSON.stringify(row)}`);

      const v1 = n.json.updated_at;
      const saved = await api.req("PATCH", `/api/v1/notes/${n.json.id}`, { body: { body: "edited on laptop", expected_updated_at: v1 } });
      expect(saved.status === 200 && saved.json.updated_at > v1, `save → ${saved.status}`);
      const stale = await api.req("PATCH", `/api/v1/notes/${n.json.id}`, { body: { body: "edited on phone", expected_updated_at: v1 } });
      expect(stale.status === 409 && stale.json.error === "conflict" && stale.json.note.body === "edited on laptop", `stale → ${stale.status} ${stale.text}`);

      const pinned = await api.req("PATCH", `/api/v1/notes/${n.json.id}`, { body: { pinned: true } });
      expect(pinned.json.pinned === true && pinned.json.body === "edited on laptop", "pin keeps body");
      const big = await api.req("POST", "/api/v1/notes", { body: { body: "x".repeat(100_001) } });
      expect(big.status === 400 && /body/.test(big.json.message), `oversize body → ${big.status} ${big.text.slice(0, 80)}`);
      expect((await api.req("DELETE", `/api/v1/notes/${n.json.id}`)).status === 204, "delete");
      expect((await api.req("GET", `/api/v1/notes/${n.json.id}`)).status === 404, "gone");
    });

    await check("wiki: backlinks find notes that [[link]] to a note by title (aliases, case-insensitive)", async () => {
      const mk = async (body, title) => (await api.req("POST", "/api/v1/notes", { body: { body, title } })).json;
      const target = await mk("# Garden plan\nbeds and paths");
      const linking = await mk("Start with [[garden PLAN|the plan]] and [[Tomatoes]].", "Spring");
      const near = await mk("Not this: [[Garden plan B]], or 100% [[Garden_plan]].", "Near miss");
      const back = await api.req("GET", `/api/v1/notes/${target.id}/backlinks`);
      expect(back.status === 200 && back.json.notes.map((n) => n.id).join() === linking.id, `backlinks → ${back.text}`);
      expect(back.json.notes[0].title === "Spring" && back.json.notes[0].body === undefined, "summaries only");
      expect((await api.req("GET", `/api/v1/notes/${"0".repeat(32)}/backlinks`)).status === 404, "unknown note");
      for (const n of [target, linking, near]) await api.req("DELETE", `/api/v1/notes/${n.id}`);
    });

    await check("journal: upsert by date, mood, ranged list, conflicts, validation", async () => {
      expect((await api.req("GET", "/api/v1/journal/2026-10-21")).status === 404, "no entry yet");
      const created = await api.req("PUT", "/api/v1/journal/2026-10-21", { body: { body: "Shipped the journal.\nFelt good.", mood: 4 } });
      expect(created.status === 200 && created.json.mood === 4 && created.json.date === "2026-10-21", `create → ${created.text}`);
      // Second device creating the same day without a version: conflict carries the first entry.
      const race = await api.req("PUT", "/api/v1/journal/2026-10-21", { body: { body: "other device", expected_updated_at: 1 } });
      expect(race.status === 409 && race.json.entry.body.startsWith("Shipped"), `stale → ${race.status}`);
      const edited = await api.req("PUT", "/api/v1/journal/2026-10-21", {
        body: { body: "Shipped the journal. Long walk.", expected_updated_at: created.json.updated_at },
      });
      expect(edited.status === 200 && edited.json.mood === 4, `edit keeps mood → ${edited.text}`);
      await api.req("PUT", "/api/v1/journal/2026-10-02", { body: { body: "Earlier" } });
      await api.req("PUT", "/api/v1/journal/2026-11-01", { body: { body: "Next month" } });
      const oct = await api.req("GET", "/api/v1/journal?from=2026-10-01&to=2026-10-31");
      expect(oct.json.entries.map((e) => e.date).join() === "2026-10-21,2026-10-02", `range → ${oct.text}`);
      expect(!("body" in oct.json.entries[0]) && oct.json.entries[0].excerpt.startsWith("Shipped"), "summaries only");
      expect((await api.req("PUT", "/api/v1/journal/2026-02-30", { body: { body: "x" } })).status === 400, "bad date");
      expect((await api.req("PUT", "/api/v1/journal/2026-10-21", { body: { mood: 9 } })).status === 400, "bad mood");
      expect((await api.req("GET", "/api/v1/journal?from=2024-01-01&to=2026-01-01")).status === 400, "range too long");
      expect((await api.req("DELETE", "/api/v1/journal/2026-11-01")).status === 204, "delete");
    });

    await check("inbox: capture, triage into task / note / journal (item removed), validation", async () => {
      expect((await api.req("POST", "/api/v1/inbox", { body: { text: "   " } })).status === 400, "blank capture");
      const cap = async (text) => (await api.req("POST", "/api/v1/inbox", { body: { text } })).json;
      const a = await cap("Renew passport\nform is on the desk");
      const b = await cap("Idea: weekly review template");
      const c = await cap("Saw a heron by the river");
      const list = await api.req("GET", "/api/v1/inbox");
      expect(list.json.items.map((i) => i.id).join() === [a.id, b.id, c.id].join(), "oldest first");

      const t = await api.req("POST", `/api/v1/inbox/${a.id}/triage`, { body: { to: "task" } });
      expect(t.status === 200 && t.json.kind === "task" && t.json.task.title === "Renew passport" && t.json.task.notes === "form is on the desk", `task → ${t.text}`);
      const n = await api.req("POST", `/api/v1/inbox/${b.id}/triage`, { body: { to: "note" } });
      expect(n.json.kind === "note" && n.json.note.body.startsWith("Idea:"), `note → ${n.text}`);
      const noDate = await api.req("POST", `/api/v1/inbox/${c.id}/triage`, { body: { to: "journal" } });
      expect(noDate.status === 400, "journal needs a date");
      const j = await api.req("POST", `/api/v1/inbox/${c.id}/triage`, { body: { to: "journal", date: "2026-10-21" } });
      expect(j.json.kind === "journal" && j.json.entry.body.endsWith("\n\nSaw a heron by the river"), `journal append → ${j.text}`);

      expect((await api.req("GET", "/api/v1/inbox")).json.items.length === 0, "inbox empty");
      expect((await api.req("POST", `/api/v1/inbox/${a.id}/triage`, { body: { to: "task" } })).status === 404, "already triaged");
      await api.req("DELETE", `/api/v1/tasks/${t.json.task.id}`);
      await api.req("DELETE", `/api/v1/notes/${n.json.note.id}`);
    });

    await check("links: connect task, note, project, journal; symmetric, idempotent, titles resolved, cleaned on delete", async () => {
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Draft talk" } })).json;
      const note = (await api.req("POST", "/api/v1/notes", { body: { body: "# Talk outline\nintro" } })).json;
      const proj = (await api.req("POST", "/api/v1/projects", { body: { name: "Conference" } })).json;
      await api.req("PUT", "/api/v1/journal/2026-10-21", { body: { body: "worked on the talk" } });
      const link = (from, to) => api.req("POST", "/api/v1/links", { body: { from, to } });

      const l1 = await link({ kind: "task", id: task.id }, { kind: "note", id: note.id });
      expect(l1.status === 201 && l1.json.title === "Talk outline" && l1.json.kind === "note", `task→note → ${l1.text}`);
      const again = await link({ kind: "note", id: note.id }, { kind: "task", id: task.id });
      expect(again.json.link_id === l1.json.link_id, "reverse is the same link");
      await link({ kind: "task", id: task.id }, { kind: "project", id: proj.id });
      await link({ kind: "journal", id: "2026-10-21" }, { kind: "task", id: task.id });

      const fromTask = await api.req("GET", `/api/v1/links?kind=task&id=${task.id}`);
      expect(fromTask.json.links.map((l) => `${l.kind}:${l.title}`).join() === "journal:2026-10-21,note:Talk outline,project:Conference", `list → ${fromTask.text}`);
      const fromNote = await api.req("GET", `/api/v1/links?kind=note&id=${note.id}`);
      expect(fromNote.json.links[0].title === "Draft talk", "visible from the other end");

      expect((await link({ kind: "task", id: task.id }, { kind: "task", id: task.id })).status === 400, "self link");
      expect((await link({ kind: "task", id: task.id }, { kind: "note", id: "e".repeat(32) })).status === 400, "unknown target");
      expect((await api.req("GET", "/api/v1/links?kind=bogus&id=x")).status === 400, "bad kind");

      await api.req("DELETE", `/api/v1/notes/${note.id}`);
      const afterDelete = await api.req("GET", `/api/v1/links?kind=task&id=${task.id}`);
      expect(!afterDelete.json.links.some((l) => l.kind === "note"), "dangling link hidden");
      expect((await api.req("DELETE", `/api/v1/links/${l1.json.link_id}`)).status === 404, "and cleaned up");
      await api.req("DELETE", `/api/v1/tasks/${task.id}`);
      await api.req("DELETE", `/api/v1/projects/${proj.id}`);
    });

    await check("habits: create (validated), idempotent check-ins, streak, archive, export, delete", async () => {
      expect((await api.req("GET", "/api/v1/habits")).status === 400, "today is required");
      expect((await api.req("POST", "/api/v1/habits", { body: { name: "x", days: [] } })).status === 400, "no days");
      const hid = "1b".repeat(16);
      const made = await api.req("POST", "/api/v1/habits", { body: { id: hid, name: " Stretch ", days: [4, 0, 2] } });
      expect(made.status === 201 && made.json.name === "Stretch" && made.json.days.join() === "0,2,4", `create → ${made.text}`);
      expect((await api.req("POST", "/api/v1/habits", { body: { id: hid, name: "Stretch" } })).status === 409, "replayed create");

      const day = (date, method = "PUT") => api.req(method, `/api/v1/habits/${hid}/checkins/${date}`);
      expect((await day("2026-10-21")).status === 204 && (await day("2026-10-21")).status === 204, "check twice");
      expect((await day("2026-10-19")).status === 204 && (await day("2026-10-19", "DELETE")).status === 204, "check then clear");
      expect((await day("2026-10-19", "DELETE")).status === 204, "clear twice");
      expect((await day("2999-01-01")).status === 400 && (await day("2026-13-01")).status === 400, "future / invalid date");
      expect((await api.req("PUT", `/api/v1/habits/${"0".repeat(32)}/checkins/2026-10-21`)).status === 404, "unknown habit");

      // Mon/Wed/Fri: Wed 21st done, Thu 22nd unscheduled, Mon 19th missed → streak 1.
      const list = await api.req("GET", "/api/v1/habits?today=2026-10-22&days=7");
      const h = list.json.habits.find((x) => x.id === hid);
      expect(h && h.checkins.join() === "2026-10-21" && h.streak === 1, `list → ${list.text}`);

      expect((await api.req("PATCH", `/api/v1/habits/${hid}`, { body: { archived: true } })).json.archived === true, "archive");
      const doc = (await api.req("GET", "/api/v1/export")).json;
      const exported = doc.habits.find((x) => x.id === hid);
      expect(exported && exported.checkins.join() === "2026-10-21" && exported.owner_id === undefined, "in export");
      expect((await fetch(`${baseUrl}/api/v1/habits?today=2026-10-22`)).status === 401, "anonymous → 401");
      expect((await api.req("DELETE", `/api/v1/habits/${hid}`)).status === 204, "delete");
      expect((await api.req("GET", "/api/v1/habits?today=2026-10-22")).json.habits.length === 0, "gone");
    });

    await check("calendar: events (validated), repeats expanded in the agenda, move keeps length, export, delete", async () => {
      const post = (body) => api.req("POST", "/api/v1/events", { body });
      expect((await post({ title: "x", start_date: "2026-10-22", end_date: "2026-10-01" })).status === 400, "end before start");
      expect((await post({ title: "x", start_date: "2026-10-22", start_time: "9am" })).status === 400, "bad time");
      const eid = "2c".repeat(16);
      const standup = await post({ id: eid, title: "Standup", start_date: "2026-10-05", start_time: "09:30", end_time: "09:45", repeat: "weekly", repeat_until: "2026-10-26" });
      expect(standup.status === 201 && standup.json.end_date === "2026-10-05" && standup.json.repeat === "weekly", `create → ${standup.text}`);
      expect((await post({ id: eid, title: "Standup", start_date: "2026-10-05" })).status === 409, "replayed create");
      const trip = (await post({ title: "Trip", start_date: "2026-11-01", end_date: "2026-11-03" })).json;

      const agenda = await api.req("GET", "/api/v1/events/agenda?from=2026-10-01&to=2026-11-30");
      const starts = agenda.json.occurrences.map((o) => `${o.title}@${o.start_date}`);
      expect(starts.join() === "Standup@2026-10-05,Standup@2026-10-12,Standup@2026-10-19,Standup@2026-10-26,Trip@2026-11-01", `agenda → ${starts}`);
      expect((await api.req("GET", "/api/v1/events/agenda?from=2026-01-01&to=2028-01-01")).status === 400, "range too long");

      const moved = await api.req("PATCH", `/api/v1/events/${trip.id}`, { body: { start_date: "2026-11-10" } });
      expect(moved.json.end_date === "2026-11-12", `move → ${moved.text}`);
      const allDay = await api.req("PATCH", `/api/v1/events/${eid}`, { body: { start_time: null } });
      expect(allDay.json.start_time === null && allDay.json.end_time === null, "all day clears end time");

      const doc = (await api.req("GET", "/api/v1/export")).json;
      expect(doc.events.length === 2 && doc.events.every((e) => e.owner_id === undefined), "in export");
      expect((await fetch(`${baseUrl}/api/v1/events`)).status === 401, "anonymous → 401");
      for (const id of [eid, trip.id]) expect((await api.req("DELETE", `/api/v1/events/${id}`)).status === 204, "delete");
      expect((await api.req("DELETE", `/api/v1/events/${eid}`)).status === 404, "deleted twice → 404");
      expect((await api.req("GET", "/api/v1/events")).json.events.length === 0, "empty");
    });

    await check("planner (D-047): sessions per task, split a series, recurring task, working hours, export", async () => {
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Write report", estimate_minutes: 180, due_date: "2026-11-06" } })).json;
      const block = (body) => api.req("POST", "/api/v1/blocks", { body });
      const a = await block({ task_id: task.id, date: "2026-11-02", start_time: "09:00", end_time: "10:30", timezone: "Europe/London" });
      expect(a.status === 201 && a.json.fixed === false && a.json.status === "planned", `session 1 → ${a.text}`);
      const b = await block({ task_id: task.id, date: "2026-11-03", start_time: "14:00", end_time: "24:00" });
      expect(b.status === 201, `session 2 → ${b.text}`);
      expect((await block({ task_id: "0".repeat(32), date: "2026-11-02", start_time: "09:00", end_time: "10:00" })).status === 400, "unknown task");
      expect((await block({ title: "x", date: "2026-11-02", start_time: "10:00", end_time: "09:00" })).status === 400, "end before start");
      expect((await block({ date: "2026-11-02", start_time: "10:00", end_time: "11:00" })).status === 400, "focus block needs a title");
      const focus = await block({ title: "Deep work", date: "2026-11-02", start_time: "11:00", end_time: "12:00", fixed: true });
      expect(focus.status === 201 && focus.json.task_id === null && focus.json.fixed, `focus → ${focus.text}`);

      // Finishing a session records time; the task stays open.
      const done = await api.req("PATCH", `/api/v1/blocks/${a.json.id}`, { body: { status: "done", actual_minutes: 80 } });
      expect(done.json.status === "done" && done.json.actual_minutes === 80, `done → ${done.text}`);
      expect((await api.req("GET", `/api/v1/tasks/${task.id}`)).json.status === "todo", "task still open");
      const moved = await api.req("PATCH", `/api/v1/blocks/${b.json.id}`, { body: { date: "2026-11-04", start_time: "08:00", end_time: "09:30" } });
      expect(moved.json.date === "2026-11-04" && moved.json.task_id === task.id, `move → ${moved.text}`);
      expect((await api.req("GET", "/api/v1/blocks")).json.blocks.length === 3, "list");

      // Repeating events: skip one, move one (atomic), end the rest.
      const series = (await api.req("POST", "/api/v1/events", { body: { title: "Class", start_date: "2026-11-02", start_time: "10:00", end_time: "11:00", repeat: "weekly", repeat_count: 6, timezone: "America/Toronto" } })).json;
      expect(series.repeat_until === "2026-12-07" && series.fixed === true, `count → ${JSON.stringify(series)}`);
      const split = (body) => api.req("POST", `/api/v1/events/${series.id}/split`, { body });
      expect((await split({ date: "2026-11-09", scope: "one" })).json.series.skip_dates.join() === "2026-11-09", "skip one");
      const movedId = "5e".repeat(16);
      const detach = await split({ date: "2026-11-16", scope: "one", replacement: { id: movedId, title: "Class", start_date: "2026-11-17", start_time: "10:00", end_time: "11:00" } });
      expect(detach.status === 200 && detach.json.replacement.id === movedId, `move one → ${detach.text}`);
      expect((await split({ date: "2026-11-16", scope: "one", replacement: { id: movedId, title: "Class", start_date: "2026-11-17" } })).status === 409, "replayed move");
      expect((await split({ date: "2026-11-30", scope: "following" })).json.series.repeat_until === "2026-11-29", "end the rest");
      const agenda = (await api.req("GET", "/api/v1/events/agenda?from=2026-11-01&to=2026-12-31")).json.occurrences.map((o) => o.start_date);
      expect(agenda.join() === "2026-11-02,2026-11-17,2026-11-23", `agenda → ${agenda}`);

      // Recurring task: completing it creates the next one, once.
      const weekly = (await api.req("POST", "/api/v1/tasks", { body: { title: "Timesheet", due_date: "2026-11-06", repeat: "weekly" } })).json;
      expect((await api.req("POST", "/api/v1/tasks", { body: { title: "x", repeat: "daily" } })).status === 400, "repeat needs a due date");
      for (const status of ["done", "todo", "done"]) await api.req("PATCH", `/api/v1/tasks/${weekly.id}`, { body: { status } });
      const next = (await api.req("GET", "/api/v1/tasks?status=open")).json.tasks.filter((t) => t.title === "Timesheet");
      expect(next.length === 1 && next[0].due_date === "2026-11-13" && next[0].repeat === "weekly", `next → ${JSON.stringify(next)}`);

      const hours = await api.req("PATCH", "/api/v1/preferences", { body: { planner: { day_start: "08:00", day_end: "18:00", work_days: [0, 1, 2, 3, 4], session_minutes: 50 } } });
      expect(hours.status === 200 && hours.json.planner.session_minutes === 50, `hours → ${hours.text}`);
      expect((await api.req("PATCH", "/api/v1/preferences", { body: { planner: { day_start: "18:00", day_end: "08:00", work_days: [], session_minutes: 50 } } })).status === 400, "bad hours");

      const doc = (await api.req("GET", "/api/v1/export")).json;
      expect(doc.blocks.length === 3 && doc.blocks.every((x) => x.owner_id === undefined), "blocks in export");
      expect((await fetch(`${baseUrl}/api/v1/blocks`)).status === 401, "anonymous → 401");

      // Deleting a task deletes its sessions; the focus block stays.
      expect((await api.req("DELETE", `/api/v1/tasks/${task.id}`)).status === 204, "delete task");
      const left = (await api.req("GET", "/api/v1/blocks")).json.blocks;
      expect(left.length === 1 && left[0].id === focus.json.id, `left → ${JSON.stringify(left)}`);
      expect((await api.req("DELETE", `/api/v1/blocks/${focus.json.id}`)).status === 204, "delete block");
      expect((await api.req("DELETE", `/api/v1/blocks/${focus.json.id}`)).status === 404, "deleted twice");
      for (const id of [series.id, movedId]) await api.req("DELETE", `/api/v1/events/${id}`);
      for (const t of (await api.req("GET", "/api/v1/tasks?status=all")).json.tasks.filter((t) => t.title === "Timesheet")) await api.req("DELETE", `/api/v1/tasks/${t.id}`);
      await api.req("PATCH", "/api/v1/preferences", { body: { planner: null } });
    });

    await check("preferences: dashboard layout validated, patched, reset, exported", async () => {
      expect(JSON.stringify((await api.req("GET", "/api/v1/preferences")).json) === "{}", "default is empty");
      const set = await api.req("PATCH", "/api/v1/preferences", { body: { dashboard: { widgets: ["today", "capture"] } } });
      expect(set.status === 200 && set.json.dashboard.widgets.join() === "today,capture", `patch → ${set.text}`);
      expect((await api.req("PATCH", "/api/v1/preferences", { body: { dashboard: { widgets: ["weather"] } } })).status === 400, "unknown widget");
      const sized = await api.req("PATCH", "/api/v1/preferences", { body: { dashboard: { widgets: ["today", "capture"], wide: ["today", "music"] } } });
      expect(sized.status === 200 && sized.json.dashboard.wide.join() === "today", `sizes keep shown widgets only → ${sized.text}`);
      expect((await api.req("PATCH", "/api/v1/preferences", { body: {} })).json.dashboard.widgets.length === 2, "omitted = unchanged");
      expect((await api.req("GET", "/api/v1/export")).json.preferences.dashboard.widgets[0] === "today", "in export");
      expect((await api.req("PATCH", "/api/v1/preferences", { body: { dashboard: null } })).json.dashboard === undefined, "reset");
      expect((await fetch(`${baseUrl}/api/v1/preferences`)).status === 401, "anonymous → 401");
    });

    await check("music: audio files listed, playlists validated and ordered, deleted tracks skipped, exported", async () => {
      const up = (name, type) =>
        api.req("POST", `/api/v1/files?folder=Music&name=${encodeURIComponent(name)}`, { body: "audio", headers: { "Content-Type": type } });
      const a = (await up("b-side.mp3", "audio/mpeg")).json;
      const b = (await up("Anthem.flac", "application/octet-stream")).json;
      const txt = (await up("lyrics.txt", "text/plain")).json;
      const lib = (await api.req("GET", "/api/v1/music")).json;
      expect(lib.tracks.map((t) => t.name).join() === "Anthem.flac,b-side.mp3", `tracks → ${JSON.stringify(lib.tracks.map((t) => t.name))}`);

      const bad = await api.req("POST", "/api/v1/music/playlists", { body: { name: "x", tracks: [txt.id] } });
      expect(bad.status === 400, "non-audio track refused");
      const pl = (await api.req("POST", "/api/v1/music/playlists", { body: { name: "Road trip", tracks: [a.id, b.id] } })).json;
      const swapped = await api.req("PATCH", `/api/v1/music/playlists/${pl.id}`, { body: { tracks: [b.id, a.id] } });
      expect(swapped.json.tracks.join() === `${b.id},${a.id}`, "reordered");
      expect((await api.req("GET", "/api/v1/export")).json.playlists[0].name === "Road trip", "in export");

      await api.req("DELETE", `/api/v1/files/${a.id}`);
      expect((await api.req("GET", "/api/v1/music")).json.playlists[0].tracks.join() === b.id, "deleted file skipped");
      expect((await api.req("DELETE", `/api/v1/music/playlists/${pl.id}`)).status === 204, "delete playlist");
      for (const f of [b, txt]) await api.req("DELETE", `/api/v1/files/${f.id}`);
      expect((await fetch(`${baseUrl}/api/v1/music`)).status === 401, "anonymous → 401");
    });

    await check("restore: export → delete → import brings records back with ids and timestamps; a second import only skips", async () => {
      const post = async (path, body) => (await api.req("POST", path, { body })).json;
      const project = await post("/api/v1/projects", { name: "Restore me" });
      const top = await post("/api/v1/tasks", { title: "Parent", project_id: project.id });
      const sub = await post("/api/v1/tasks", { title: "Child", parent_id: top.id });
      const note = await post("/api/v1/notes", { body: "# Restored note\nbody" });
      await api.req("PUT", "/api/v1/journal/2026-10-20", { body: { body: "Restored day", mood: 3 } });
      const habit = await post("/api/v1/habits", { name: "Restore habit" });
      await api.req("PUT", `/api/v1/habits/${habit.id}/checkins/2026-10-20`);
      const event = await post("/api/v1/events", { title: "Restored event", start_date: "2026-10-25" });
      await post("/api/v1/links", { from: { kind: "task", id: top.id }, to: { kind: "note", id: note.id } });
      const doc = (await api.req("GET", "/api/v1/export")).json;

      await api.req("DELETE", `/api/v1/tasks/${top.id}`); // takes the subtask and the link with it
      await api.req("DELETE", `/api/v1/projects/${project.id}`);
      await api.req("DELETE", `/api/v1/notes/${note.id}`);
      await api.req("DELETE", "/api/v1/journal/2026-10-20");
      await api.req("DELETE", `/api/v1/habits/${habit.id}`);
      await api.req("DELETE", `/api/v1/events/${event.id}`);

      const kinds = { projects: doc.projects, tasks: [...doc.tasks].sort((a, b) => Boolean(a.parent_id) - Boolean(b.parent_id)), notes: doc.notes, journal: doc.journal, habits: doc.habits, events: doc.events, links: doc.links };
      const restore = async () => {
        const out = {};
        for (const [kind, records] of Object.entries(kinds)) {
          const r = await api.req("POST", `/api/v1/import/${kind}`, { body: { records } });
          expect(r.status === 200, `${kind} → ${r.status} ${r.text}`);
          out[kind] = r.json;
        }
        return out;
      };
      const first = await restore();
      for (const [kind, r] of Object.entries(first)) expect(r.rejected.length === 0, `${kind} rejected: ${JSON.stringify(r.rejected)}`);

      const tasks = (await api.req("GET", "/api/v1/tasks")).json.tasks;
      const child = tasks.find((t) => t.id === sub.id);
      expect(child && child.parent_id === top.id && child.created_at === sub.created_at, "subtask restored under its parent, same timestamps");
      expect(tasks.find((t) => t.id === top.id)?.project_id === project.id, "project assignment restored");
      expect((await api.req("GET", `/api/v1/notes/${note.id}`)).json.body === "# Restored note\nbody", "note body");
      expect((await api.req("GET", "/api/v1/journal/2026-10-20")).json.mood === 3, "journal day");
      const h = (await api.req("GET", "/api/v1/habits?today=2026-10-20")).json.habits.find((x) => x.id === habit.id);
      expect(h && h.checkins.includes("2026-10-20"), "habit check-ins");
      expect((await api.req("GET", `/api/v1/links?kind=task&id=${top.id}`)).json.links.length === 1, "link restored");

      const second = await restore();
      expect(Object.values(second).every((r) => r.inserted === 0 && r.rejected.length === 0), `second run inserted: ${JSON.stringify(second)}`);
      expect((await api.req("POST", "/api/v1/import/files", { body: { records: [] } })).status === 400, "files can't be imported");
      expect((await fetch(`${baseUrl}/api/v1/import/notes`, { method: "POST" })).status === 401, "anonymous → 401");

      await api.req("DELETE", `/api/v1/tasks/${top.id}`);
      await api.req("DELETE", `/api/v1/projects/${project.id}`);
      await api.req("DELETE", `/api/v1/notes/${note.id}`);
      await api.req("DELETE", "/api/v1/journal/2026-10-20");
      await api.req("DELETE", `/api/v1/habits/${habit.id}`);
      await api.req("DELETE", `/api/v1/events/${event.id}`);
    });

    await check("diagnostics: client error reports are validated, cleaned, listed newest first, and cleared", async () => {
      const report = (body) => api.req("POST", "/api/v1/diagnostics/errors", { body, headers: { "User-Agent": "smoke-agent" } });
      expect((await report({ message: "   " })).status === 400, "empty message");
      expect((await report({ message: "TypeError: first", module: "notes", stack: "at x" })).status === 201, "report");
      expect((await report({ message: "RangeError: second\u0000", module: "tasks" })).status === 201, "report 2");
      const list = (await api.req("GET", "/api/v1/diagnostics/errors")).json.errors;
      expect(list.length === 2 && list[0].message === "RangeError: second" && list[1].stack === "at x", `list → ${JSON.stringify(list)}`);
      expect(list[0].user_agent === "smoke-agent" && list[0].owner_id === undefined, "user agent kept, no owner id");
      expect((await api.req("DELETE", "/api/v1/diagnostics/errors")).status === 204, "clear");
      expect((await api.req("GET", "/api/v1/diagnostics/errors")).json.errors.length === 0, "cleared");
      expect((await fetch(`${baseUrl}/api/v1/diagnostics/errors`, { method: "POST" })).status === 401, "anonymous → 401");
    });

    await check("export: one JSON download with every record, no credential material", async () => {
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Export me" } })).json;
      const note = (await api.req("POST", "/api/v1/notes", { body: { body: "Exported note body" } })).json;
      await api.req("POST", "/api/v1/links", { body: { from: { kind: "task", id: task.id }, to: { kind: "note", id: note.id } } });
      await api.req("POST", "/api/v1/inbox", { body: { text: "still in the inbox" } });
      const file = (await api.req("POST", "/api/v1/files?folder=export&name=check.txt", { body: "file", headers: { "Content-Type": "text/plain" } })).json;

      const r = await api.req("GET", "/api/v1/export");
      expect(r.status === 200 && /attachment; filename="directory-export-\d{4}-\d{2}-\d{2}\.json"/.test(r.headers.get("content-disposition")), "download headers");
      const doc = r.json;
      expect(doc.format === "directory-export" && doc.format_version === 1 && doc.schema_version >= 9, "header fields");
      expect(doc.user.display_name === "Smoke Owner", "user");
      expect(doc.tasks.some((t) => t.id === task.id) && doc.notes.some((n) => n.body === "Exported note body"), "tasks + full note bodies");
      expect(doc.journal.some((e) => e.date === "2026-10-21" && e.body.length > 0), "journal with bodies");
      expect(doc.links.length >= 1 && doc.inbox.some((i) => i.text === "still in the inbox"), "links + inbox");
      expect(doc.files.some((f) => f.folder === "export" && f.name === "check.txt"), "file metadata");
      for (const secret of ["token_hash", "public_key", "sign_count", "owner_id", "dir_", "__Host-"]) {
        expect(!r.text.includes(secret), `leaked ${secret}`);
      }
      await api.req("DELETE", `/api/v1/files/${file.id}`);
    });

    await check("jarvis: read plans run now; write plans need approval, run once; cancel; history; parse errors", async () => {
      const plan = (input) => api.req("POST", "/api/v1/jarvis/plan", { body: { input, today: "2026-10-21" } });

      const read = await plan("list tasks");
      expect(read.status === 200 && read.json.status === "executed" && !read.json.requires_approval, `read → ${read.text}`);

      const write = await plan("add task Buy stamps due tomorrow; capture check postage rates");
      expect(write.json.status === "pending" && write.json.requires_approval && write.json.actions.length === 2, `write → ${write.text}`);
      expect(write.json.actions[0].summary === "Create task “Buy stamps” due 2026-10-22", write.json.actions[0].summary);
      const before = await api.req("GET", "/api/v1/tasks");
      expect(!before.json.tasks.some((t) => t.title === "Buy stamps"), "nothing written before approval");

      const ran = await api.req("POST", `/api/v1/jarvis/plans/${write.json.id}/execute`);
      expect(ran.status === 200 && ran.json.status === "executed" && ran.json.results.every((r) => r.ok), `execute → ${ran.text}`);
      const task = (await api.req("GET", "/api/v1/tasks")).json.tasks.find((t) => t.title === "Buy stamps");
      expect(task && task.due_date === "2026-10-22", "task created with due date");
      const twice = await api.req("POST", `/api/v1/jarvis/plans/${write.json.id}/execute`);
      expect(twice.status === 409 && twice.json.message === "executed", `second execute → ${twice.status}`);

      const complete = await plan("done stamps");
      expect(complete.json.actions[0].summary === "Complete task “Buy stamps”", complete.text);
      const cancelled = await api.req("POST", `/api/v1/jarvis/plans/${complete.json.id}/cancel`);
      expect(cancelled.json.status === "cancelled", "cancel");
      expect((await api.req("POST", `/api/v1/jarvis/plans/${complete.json.id}/execute`)).status === 409, "cancelled can't run");

      const unknown = await plan("dance wildly");
      expect(unknown.status === 400 && unknown.json.error === "not_understood" && unknown.json.examples.length > 0, `parse error → ${unknown.text}`);
      const unresolved = await plan("complete nonexistent thing");
      expect(unresolved.status === 422 && unresolved.json.error === "unresolved", `unresolved → ${unresolved.status}`);

      const history = await api.req("GET", "/api/v1/jarvis/history");
      expect(history.json.plans[0].id === complete.json.id && history.json.plans.length >= 3, "history newest first");
      expect((await fetch(`${baseUrl}/api/v1/jarvis/history`)).status === 401, "anonymous → 401");
      await api.req("DELETE", `/api/v1/tasks/${task.id}`);
    });

    await check("jarvis chat (D-048): conversation, typed yes, follow-up pronoun, skip steps, undo, honest fallback", async () => {
      expect((await fetch(`${baseUrl}/api/v1/jarvis/chat`, { method: "POST" })).status === 401, "anonymous → 401");
      let conversation;
      const say = async (text, extra = {}) => {
        const r = await api.req("POST", "/api/v1/jarvis/chat", { body: { text, today: "2026-10-21", time: "09:00", conversation_id: conversation, ...extra } });
        expect(r.status === 200, `chat ${text} → ${r.status} ${r.text}`);
        conversation = r.json.conversation_id;
        return r.json;
      };
      const add = await say("add task Chat smoke due tomorrow");
      expect(add.status === "plan" && add.plan.status === "pending" && add.via === "parser", `add → ${JSON.stringify(add)}`);
      expect(/^[0-9a-f]{32}$/.test(conversation), "conversation id");
      const yes = await say("yes");
      expect(yes.plan.status === "executed" && yes.plan.id === add.plan.id, `yes → ${JSON.stringify(yes)}`);
      const task = (await api.req("GET", "/api/v1/tasks")).json.tasks.find((t) => t.title === "Chat smoke");
      expect(task && task.due_date === "2026-10-22", "created once");
      const again = await say("yes");
      expect(again.status !== "plan", "a second yes approves nothing");

      const done = await say("complete it");
      expect(done.plan.actions[0].summary === "Complete task “Chat smoke”", `it → ${JSON.stringify(done)}`);
      const ran = await api.req("POST", `/api/v1/jarvis/plans/${done.plan.id}/execute`, { body: { conversation_id: conversation } });
      expect(ran.json.status === "executed", `execute → ${ran.text}`);
      const undo = await say("undo the last change");
      expect(undo.plan.status === "pending" && undo.plan.actions.length === 1, `undo → ${JSON.stringify(undo)}`);
      const undone = await say("yes");
      expect(undone.plan.status === "executed", `undo yes → ${JSON.stringify(undone)}`);
      const reopened = (await api.req("GET", `/api/v1/tasks/${task.id}`)).json;
      expect(reopened.status === "todo", `reopened → ${reopened.status}`);

      const two = await say("add task Chat keep; add task Chat skip");
      const skipped = await api.req("POST", `/api/v1/jarvis/plans/${two.plan.id}/execute`, { body: { skip: [1] } });
      expect(skipped.json.results[1].skipped && !skipped.json.results[0].skipped, `skip → ${skipped.text}`);
      const titles = (await api.req("GET", "/api/v1/tasks")).json.tasks.map((t) => t.title);
      expect(titles.includes("Chat keep") && !titles.includes("Chat skip"), "left-out step not run");
      const bad = await api.req("POST", `/api/v1/jarvis/plans/${two.plan.id}/execute`, { body: "{nope" });
      expect(bad.status === 400 || bad.status === 409, `malformed body → ${bad.status}`);

      const unknown = await say("could you reorganise my whole life");
      if (!unknown.ai) {
        expect(unknown.status === "not_understood" && unknown.examples.length > 0, `fallback → ${JSON.stringify(unknown)}`);
      }
      const forged = await say("list tasks", { conversation_id: "0".repeat(32) });
      expect(forged.conversation_id !== "0".repeat(32), "unknown conversation ids start a new one");
      const reset = await say("start over");
      expect(reset.status === "reset", "reset");
      for (const t of (await api.req("GET", "/api/v1/tasks")).json.tasks.filter((t) => t.title.startsWith("Chat "))) {
        await api.req("DELETE", `/api/v1/tasks/${t.id}`);
      }
    });

    await check("jarvis projects: create, add a task to one (also within the same plan), list with progress", async () => {
      const plan = (input) => api.req("POST", "/api/v1/jarvis/plan", { body: { input, today: "2026-10-21" } });
      const both = await plan("new project Smoke Garden; add task sow seeds in project smoke garden due friday");
      expect(both.status === 200 && both.json.actions[1].summary === "Create task “sow seeds” in project “Smoke Garden” due 2026-10-23", both.text);
      const ran = await api.req("POST", `/api/v1/jarvis/plans/${both.json.id}/execute`);
      expect(ran.json.status === "executed" && ran.json.results[1].message === "Created task “sow seeds” in “Smoke Garden”.", ran.text);
      const project = (await api.req("GET", "/api/v1/projects")).json.projects.find((p) => p.name === "Smoke Garden");
      const task = (await api.req("GET", "/api/v1/tasks")).json.tasks.find((t) => t.title === "sow seeds");
      expect(project && task && task.project_id === project.id && task.due_date === "2026-10-23", "task in the new project");

      const later = await plan("add task weed beds to project garden");
      expect(later.json.actions?.[0].command.project_id === project.id, `existing project resolved → ${later.text}`);
      await api.req("POST", `/api/v1/jarvis/plans/${later.json.id}/cancel`);
      const list = await plan("list projects");
      expect(list.json.status === "executed" && list.json.results[0].message.includes("Smoke Garden (0/1 done)"), list.text);
      const none = await plan("add task x in project nowhere");
      expect(none.status === 422 && none.json.message === "No active project matches “nowhere”.", `unresolved → ${none.text}`);

      await api.req("DELETE", `/api/v1/tasks/${task.id}`);
      await api.req("DELETE", `/api/v1/projects/${project.id}`);
    });

    await check("jarvis agenda and habit check-ins run through the calendar and habits modules", async () => {
      const plan = (input) => api.req("POST", "/api/v1/jarvis/plan", { body: { input, today: "2026-10-21" } });
      const habit = (await api.req("POST", "/api/v1/habits", { body: { name: "Smoke Read" } })).json;
      const event = (await api.req("POST", "/api/v1/events", { body: { title: "Smoke standup", start_date: "2026-10-21", start_time: "09:00" } })).json;

      const agenda = await plan("what's on today");
      expect(agenda.json.status === "executed", agenda.text);
      const message = agenda.json.results[0].message;
      expect(message.startsWith("Wednesday 2026-10-21 — Events: 09:00 Smoke standup") && message.includes("Habits left: Smoke Read"), message);

      const check = await plan("check in smoke read");
      expect(check.json.status === "pending" && check.json.actions[0].summary === "Check in “Smoke Read” for 2026-10-21", check.text);
      const ran = await api.req("POST", `/api/v1/jarvis/plans/${check.json.id}/execute`);
      expect(ran.json.results[0].message === "Checked in “Smoke Read” for 2026-10-21.", ran.text);
      const habits = (await api.req("GET", "/api/v1/habits?today=2026-10-21")).json.habits;
      expect(habits.find((h) => h.id === habit.id).checkins.includes("2026-10-21"), "checked in on the server");

      await api.req("DELETE", `/api/v1/habits/${habit.id}`);
      await api.req("DELETE", `/api/v1/events/${event.id}`);
    });

    await check("automations: validated rules fire on completions and check-ins (routes and JARVIS), once, without injection", async () => {
      const rule = (body) => api.req("POST", "/api/v1/automations", { body });
      const bad = await rule({ name: "x", trigger: { kind: "task_completed" }, command: "complete {title}" });
      expect(bad.status === 400 && /only add task/.test(bad.json.message), `not allowed → ${bad.text}`);
      expect((await rule({ name: "x", trigger: { kind: "task_completed" }, command: "capture {owner}" })).status === 400, "unknown placeholder");
      const log = (await rule({ name: "Log wins", trigger: { kind: "task_completed" }, command: "journal Finished {title}" })).json;
      const habitRule = (await rule({ name: "Habit note", trigger: { kind: "habit_checked" }, command: "capture did {title} on {date}" })).json;
      const day = "2026-10-21";
      const journal = async () => (await api.req("GET", `/api/v1/journal/${day}`)).json?.body ?? "";
      const inbox = async () => (await api.req("GET", "/api/v1/inbox")).json.items.map((i) => i.text);

      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Ship it" } })).json;
      const done = (id) => api.req("PATCH", `/api/v1/tasks/${id}?today=${day}`, { body: { status: "done" } });
      await done(task.id);
      expect((await journal()).endsWith("Finished Ship it"), `journal → ${await journal()}`);
      await done(task.id); // already done: no second run
      expect((await journal()).split("Finished Ship it").length === 2, "fired once");
      const listed = (await api.req("GET", "/api/v1/automations")).json.automations.find((r) => r.id === log.id);
      expect(listed.last_ok === true && listed.last_run_at > 0, `last run → ${JSON.stringify(listed)}`);

      const tricky = (await api.req("POST", "/api/v1/tasks", { body: { title: "x; capture injected" } })).json;
      await done(tricky.id);
      expect((await journal()).endsWith("Finished x; capture injected") && !(await inbox()).includes("injected"), "values never add steps");

      const habit = (await api.req("POST", "/api/v1/habits", { body: { name: "Floss" } })).json;
      const check = () => api.req("PUT", `/api/v1/habits/${habit.id}/checkins/${day}`);
      await check();
      await check(); // replayed: no second run
      expect((await inbox()).filter((t) => t === `did Floss on ${day}`).length === 1, `habit rule once → ${await inbox()}`);

      const viaJarvis = (await api.req("POST", "/api/v1/tasks", { body: { title: "Call the bank" } })).json;
      const plan = (await api.req("POST", "/api/v1/jarvis/plan", { body: { input: "complete call the bank", today: day } })).json;
      await api.req("POST", `/api/v1/jarvis/plans/${plan.id}/execute?today=${day}`);
      expect((await journal()).endsWith("Finished Call the bank"), "JARVIS completions fire too");

      await api.req("PATCH", `/api/v1/automations/${log.id}`, { body: { enabled: false } });
      const quiet = (await api.req("POST", "/api/v1/tasks", { body: { title: "Quiet one" } })).json;
      await done(quiet.id);
      expect(!(await journal()).includes("Quiet one"), "disabled rules don't run");

      for (const id of [log.id, habitRule.id]) expect((await api.req("DELETE", `/api/v1/automations/${id}`)).status === 204, "delete rule");
      for (const t of [task, tricky, viaJarvis, quiet]) await api.req("DELETE", `/api/v1/tasks/${t.id}`);
      await api.req("DELETE", `/api/v1/habits/${habit.id}`);
      await api.req("DELETE", `/api/v1/journal/${day}`);
      for (const i of (await api.req("GET", "/api/v1/inbox")).json.items) await api.req("DELETE", `/api/v1/inbox/${i.id}`);
      expect((await fetch(`${baseUrl}/api/v1/automations`)).status === 401, "anonymous → 401");
    });

    await check("jarvis link: names resolve on D1, the link is made through the links module", async () => {
      const plan = (input) => api.req("POST", "/api/v1/jarvis/plan", { body: { input, today: "2026-10-21" } });
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Book ferry" } })).json;
      const note = (await api.req("POST", "/api/v1/notes", { body: { body: "Island trip\nferry times" } })).json;
      const p = await plan("link note island trip to task book ferry");
      expect(p.status === 200 && p.json.actions[0].summary === "Link note “Island trip” with task “Book ferry”", p.text);
      const ran = await api.req("POST", `/api/v1/jarvis/plans/${p.json.id}/execute`);
      expect(ran.json.results[0].ok, ran.text);
      const links = (await api.req("GET", `/api/v1/links?kind=task&id=${task.id}`)).json.links;
      expect(links.length === 1 && links[0].id === note.id, `links → ${JSON.stringify(links)}`);
      expect((await plan("link note island trip to project nowhere")).status === 422, "unresolved");
      await api.req("DELETE", `/api/v1/tasks/${task.id}`);
      await api.req("DELETE", `/api/v1/notes/${note.id}`);
    });

    await check("planner (D-041): estimates validated; ranked proposal with reasons; time budget; jarvis priorities/suggest/update", async () => {
      const today = "2026-10-21";
      const bad = await api.req("POST", "/api/v1/tasks", { body: { title: "Too long", estimate_minutes: 2000 } });
      expect(bad.status === 400 && bad.json.message.startsWith("estimate_minutes"), `estimate 2000 → ${bad.status}`);
      const urgent = (await api.req("POST", "/api/v1/tasks", { body: { title: "Planner urgent", due_date: "2026-10-20", priority: "high", estimate_minutes: 20 } })).json;
      const quick = (await api.req("POST", "/api/v1/tasks", { body: { title: "Planner quick", estimate_minutes: 10 } })).json;
      const long = (await api.req("POST", "/api/v1/tasks", { body: { title: "Planner long", priority: "medium", estimate_minutes: 300 } })).json;
      expect(urgent.estimate_minutes === 20, `created with estimate → ${JSON.stringify(urgent)}`);
      const plan = await api.req("GET", `/api/v1/tasks/plan?date=${today}`);
      expect(plan.status === 200 && plan.json.picks[0].task_id === urgent.id, `top pick → ${plan.text}`);
      expect(plan.json.picks[0].factors.some((f) => f.reason === "overdue by 1 day"), "reason given");
      const fit = await api.req("GET", `/api/v1/tasks/plan?date=${today}&minutes=30`);
      const ids = fit.json.picks.map((p) => p.task_id);
      expect(ids.includes(urgent.id) && ids.includes(quick.id) && !ids.includes(long.id) && fit.json.total_minutes <= 30, `30 min → ${fit.text}`);
      expect((await api.req("GET", `/api/v1/tasks/plan?date=nope`)).status === 400, "bad date → 400");
      expect((await api.req("GET", `/api/v1/tasks/plan?date=${today}&minutes=0`)).status === 400, "0 minutes → 400");

      const say = (input) => api.req("POST", "/api/v1/jarvis/plan", { body: { input, today } });
      const top = await say("What should I do today?");
      expect(top.json.status === "executed" && top.json.results[0].message.includes("1. Planner urgent (overdue by 1 day, high priority)"), `priorities → ${top.text}`);
      const sug = await say("I have 15 minutes");
      expect(sug.json.results[0].message.startsWith("For 15 min on Wednesday 2026-10-21: 1. Planner quick (10 min)"), `suggest → ${sug.text}`);
      const up = await say("move planner long to friday; set priority of planner quick to high");
      expect(up.json.status === "pending" && up.json.requires_approval, "updates need approval");
      const ran = await api.req("POST", `/api/v1/jarvis/plans/${up.json.id}/execute`);
      expect(ran.json.status === "executed", `update ran → ${ran.text}`);
      const after = (await api.req("GET", `/api/v1/tasks/${long.id}`)).json;
      expect(after.due_date === "2026-10-23", `moved → ${after.due_date}`);
      expect((await api.req("GET", `/api/v1/tasks/${quick.id}`)).json.priority === "high", "re-prioritized");
      const cleared = await api.req("PATCH", `/api/v1/tasks/${long.id}`, { body: { estimate_minutes: null } });
      expect(cleared.json.estimate_minutes === null, "estimate cleared");
      // Constraint: one project (API and JARVIS).
      const proj = (await api.req("POST", "/api/v1/projects", { body: { name: "Planner garden" } })).json;
      const inProj = (await api.req("POST", "/api/v1/tasks", { body: { title: "Planner weed beds", project_id: proj.id } })).json;
      const scoped = await api.req("GET", `/api/v1/tasks/plan?date=${today}&project_id=${proj.id}`);
      expect(scoped.json.picks.length === 1 && scoped.json.picks[0].task_id === inProj.id, `project plan → ${scoped.text}`);
      const said = await say("what should I do for project planner garden?");
      expect(said.json.results[0].message === "Top 1 in “Planner garden” for Wednesday 2026-10-21: 1. Planner weed beds.", `jarvis project → ${said.text}`);
      await api.req("DELETE", `/api/v1/tasks/${inProj.id}`);
      await api.req("DELETE", `/api/v1/projects/${proj.id}`);
      for (const t of [urgent, quick, long]) await api.req("DELETE", `/api/v1/tasks/${t.id}`);
    });

    await check("jarvis presets: save (validated by parsing), list, delete", async () => {
      const bad = await api.req("POST", "/api/v1/jarvis/presets", { body: { name: "Bad", input: "dance" } });
      expect(bad.status === 400 && bad.json.error === "not_understood", `unparseable → ${bad.status}`);
      const p = await api.req("POST", "/api/v1/jarvis/presets", { body: { name: "Morning", input: "list tasks; journal started the day" } });
      expect(p.status === 201 && p.json.name === "Morning", `create → ${p.text}`);
      const list = await api.req("GET", "/api/v1/jarvis/presets");
      expect(list.json.presets.some((x) => x.id === p.json.id), "listed");
      expect((await api.req("DELETE", `/api/v1/jarvis/presets/${p.json.id}`)).status === 204, "delete");
      expect((await api.req("DELETE", `/api/v1/jarvis/presets/${p.json.id}`)).status === 404, "gone");
    });

    await check("search: calendar events (title, location, notes) and habits, with the event's date", async () => {
      const event = (await api.req("POST", "/api/v1/events", { body: { title: "Quokka meetup", start_date: "2026-11-05", location: "Rottnest" } })).json;
      const habit = (await api.req("POST", "/api/v1/habits", { body: { name: "Feed the quokka" } })).json;
      const hits = (await api.req("GET", "/api/v1/search?q=quokka")).json.hits;
      const e = hits.find((h) => h.kind === "event");
      expect(e && e.id === event.id && e.date === "2026-11-05", `event hit → ${JSON.stringify(hits)}`);
      expect(hits.some((h) => h.kind === "habit" && h.id === habit.id), "habit hit");
      expect((await api.req("GET", "/api/v1/search?q=rottnest")).json.hits.some((h) => h.id === event.id), "location searched");
      await api.req("DELETE", `/api/v1/events/${event.id}`);
      await api.req("DELETE", `/api/v1/habits/${habit.id}`);
    });

    await check("search: case-insensitive beyond ASCII (D-038)", async () => {
      const note = (await api.req("POST", "/api/v1/notes", { body: { body: "Über den Fluss\nΜάθημα ελληνικών" } })).json;
      const find = async (q) => (await api.req("GET", `/api/v1/search?q=${encodeURIComponent(q)}`)).json.hits.some((h) => h.id === note.id);
      expect(await find("über"), "über finds Über");
      expect(await find("ΜΆΘΗΜΑ"), "Greek, no ASCII to narrow by");
      expect(!(await find("überall")), "still a substring match");
      await api.req("DELETE", `/api/v1/notes/${note.id}`);
    });

    await check("search: across kinds, title matches first, LIKE wildcards escaped, jarvis find", async () => {
      const task = (await api.req("POST", "/api/v1/tasks", { body: { title: "Renew passport", notes: "form 100% done" } })).json;
      const note = (await api.req("POST", "/api/v1/notes", { body: { body: "Travel docs\nPassport is in the top drawer" } })).json;
      const proj = (await api.req("POST", "/api/v1/projects", { body: { name: "Japan trip", description: "need passport photos" } })).json;
      const r = await api.req("GET", "/api/v1/search?q=passport");
      expect(r.status === 200, `search → ${r.status}`);
      const kinds = r.json.hits.map((h) => h.kind);
      expect(kinds[0] === "task" && r.json.hits[0].title_match && kinds.includes("note") && kinds.includes("project"), `hits → ${r.text}`);
      const noteHit = r.json.hits.find((h) => h.kind === "note");
      expect(noteHit.title === "Travel docs" && /Passport is in the top drawer/.test(noteHit.snippet), "derived title + snippet");
      const pct = await api.req("GET", "/api/v1/search?q=100%25");
      expect(pct.json.hits.length === 1 && pct.json.hits[0].id === task.id, `literal % → ${pct.text}`);
      const underscore = await api.req("GET", "/api/v1/search?q=_a");
      expect(underscore.json.hits.length === 0, "literal _ is not a wildcard");
      expect((await api.req("GET", "/api/v1/search?q=a")).status === 400, "too short");
      const find = await api.req("POST", "/api/v1/jarvis/plan", { body: { input: "find passport", today: "2026-10-21" } });
      expect(find.json.status === "executed" && find.json.results[0].entity.id === task.id, `jarvis find → ${find.text}`);
      await api.req("DELETE", `/api/v1/tasks/${task.id}`);
      await api.req("DELETE", `/api/v1/notes/${note.id}`);
      await api.req("DELETE", `/api/v1/projects/${proj.id}`);
    });

    await check("library: PDF/ePub files with reading progress; non-documents rejected; exported", async () => {
      const up = async (name, type) =>
        (await api.req("POST", `/api/v1/files?folder=books&name=${encodeURIComponent(name)}`, { body: "%PDF-1.4 smoke", headers: { "Content-Type": type } })).json;
      const pdf = await up("Dune.pdf", "application/pdf");
      const epub = await up("Novel.epub", "application/octet-stream");
      const jpg = await up("cover.jpg", "image/jpeg");
      const lib = await api.req("GET", "/api/v1/library");
      const names = lib.json.items.map((i) => i.file.name);
      expect(names.includes("Dune.pdf") && names.includes("Novel.epub") && !names.includes("cover.jpg"), `library → ${names}`);

      const p1 = await api.req("PUT", `/api/v1/library/${pdf.id}/progress`, { body: { current_page: 50, total_pages: 200 } });
      expect(p1.status === 200 && p1.json.status === "reading" && p1.json.percent === 25, `progress → ${p1.text}`);
      const p2 = await api.req("PUT", `/api/v1/library/${pdf.id}/progress`, { body: { current_page: 200 } });
      expect(p2.json.status === "finished" && p2.json.percent === 100 && p2.json.finished_at > 0, "finished at last page");
      const bad = await api.req("PUT", `/api/v1/library/${pdf.id}/progress`, { body: { current_page: 201 } });
      expect(bad.status === 400, `beyond last page → ${bad.status}`);
      expect((await api.req("PUT", `/api/v1/library/${jpg.id}/progress`, { body: {} })).status === 400, "not a document");

      const ordered = (await api.req("GET", "/api/v1/library")).json.items;
      expect(ordered[ordered.length - 1].file.id === pdf.id && ordered[ordered.length - 1].progress.status === "finished", "finished sorts last");
      const doc = (await api.req("GET", "/api/v1/export")).json;
      expect(doc.reading_progress.some((r) => r.file_id === pdf.id), "progress exported");

      expect((await api.req("DELETE", `/api/v1/library/${pdf.id}/progress`)).status === 204, "clear");
      for (const f of [pdf, epub, jpg]) await api.req("DELETE", `/api/v1/files/${f.id}`);
      expect((await api.req("GET", "/api/v1/library")).json.items.length === 0, "library empties with files");
    });

    await check("offline sync support: client ids make replayed creates idempotent (tasks, inbox, projects, notes); journal create-only", async () => {
      const id = "ab".repeat(16);
      const first = await api.req("POST", "/api/v1/tasks", { body: { id, title: "From the outbox" } });
      expect(first.status === 201 && first.json.id === id, `create → ${first.text}`);
      const replayed = await api.req("POST", "/api/v1/tasks", { body: { id, title: "From the outbox" } });
      expect(replayed.status === 409 && replayed.json.error === "exists", `replay → ${replayed.status}`);
      expect((await api.req("POST", "/api/v1/tasks", { body: { id: "zz", title: "x" } })).status === 400, "malformed id");
      await api.req("DELETE", `/api/v1/tasks/${id}`);

      const iid = "cd".repeat(16);
      const cap = await api.req("POST", "/api/v1/inbox", { body: { id: iid, text: "Captured offline" } });
      expect(cap.status === 201 && cap.json.id === iid, `capture → ${cap.status} ${cap.text}`);
      const again = await api.req("POST", "/api/v1/inbox", { body: { id: iid, text: "Captured offline" } });
      expect(again.status === 409 && again.json.error === "exists", `capture replay → ${again.status}`);
      expect((await api.req("DELETE", `/api/v1/inbox/${iid}`)).status === 204, "discard");
      expect((await api.req("DELETE", `/api/v1/inbox/${iid}`)).status === 404, "discard replay → 404");

      const pid = "ef".repeat(16);
      expect((await api.req("POST", "/api/v1/projects", { body: { id: pid, name: "Offline plan" } })).status === 201, "project create");
      const pAgain = await api.req("POST", "/api/v1/projects", { body: { id: pid, name: "Offline plan" } });
      expect(pAgain.status === 409 && pAgain.json.error === "exists", `project replay → ${pAgain.status}`);
      await api.req("DELETE", `/api/v1/projects/${pid}`);

      const nid = "0a".repeat(16);
      expect((await api.req("POST", "/api/v1/notes", { body: { id: nid } })).status === 201, "note create");
      const nAgain = await api.req("POST", "/api/v1/notes", { body: { id: nid } });
      expect(nAgain.status === 409 && nAgain.json.error === "exists", `note replay → ${nAgain.status}`);
      await api.req("DELETE", `/api/v1/notes/${nid}`);

      // Journal: expected_updated_at 0 = create only (an offline write to a day that had no entry).
      const fresh = await api.req("PUT", "/api/v1/journal/2001-01-01", { body: { body: "offline", expected_updated_at: 0 } });
      expect(fresh.status === 200 || fresh.status === 201, `create-only → ${fresh.status}`);
      const clash = await api.req("PUT", "/api/v1/journal/2001-01-01", { body: { body: "other device", expected_updated_at: 0 } });
      expect(clash.status === 409 && clash.json.entry.body === "offline", `create-only on existing → ${clash.status}`);
      await api.req("DELETE", "/api/v1/journal/2001-01-01");
    });

    await check("device API token: create (shown once), use as bearer, cannot manage credentials", async () => {
      const r = await api.req("POST", "/api/v1/auth/tokens", { body: { name: "Smoke device" } });
      expect(r.status === 201 && r.json.secret.startsWith("dir_"), `${r.status} ${r.text}`);
      expect(!("token_hash" in r.json.token) && !("tokenHash" in r.json.token), "hash not exposed");
      deviceSecret = r.json.secret;
      deviceTokenId = r.json.token.id;
      const bearer = new Client(baseUrl);
      const list = await bearer.req("GET", "/api/v1/files", { headers: { Authorization: `Bearer ${deviceSecret}` } });
      expect(list.status === 200, `bearer list ${list.status}`);
      const mint = await bearer.req("POST", "/api/v1/auth/tokens", {
        body: {},
        headers: { Authorization: `Bearer ${deviceSecret}` },
      });
      expect(mint.status === 403 && mint.json.error === "session_required", `mint via bearer → ${mint.status}`);
      const wrong = await bearer.req("GET", "/api/v1/files", { headers: { Authorization: "Bearer dir_wrong" } });
      expect(wrong.status === 401, `wrong bearer → ${wrong.status}`);
    });

    await check("jarvis ask (D-042): JARVIS-only token, spoken preview, yes runs once, no cancels, other routes refused", async () => {
      const made = await api.req("POST", "/api/v1/auth/tokens", { body: { name: "Shortcut", scope: "jarvis" } });
      expect(made.status === 201 && made.json.token.scope === "jarvis", `create → ${made.text}`);
      const auth = { Authorization: `Bearer ${made.json.secret}` };
      const phone = new Client(baseUrl);
      const ask = (body) => phone.req("POST", "/api/v1/jarvis/ask", { body, headers: auth });
      // Default deny: every other route refuses this token.
      for (const [method, path] of [["GET", "/api/v1/tasks"], ["GET", "/api/v1/export"], ["GET", "/api/v1/files"], ["POST", "/api/v1/jarvis/plan"], ["POST", "/api/v1/jarvis/chat"], ["GET", "/api/v1/auth/tokens"]]) {
        const r = await phone.req(method, path, { body: method === "POST" ? { input: "list tasks", today: "2026-10-21" } : undefined, headers: auth });
        expect(r.status === 403 && r.json.error === "token_scope", `${method} ${path} → ${r.status}`);
      }
      const who = await phone.req("GET", "/api/v1/auth/session", { headers: auth });
      expect(who.json.authenticated === false, "session status doesn't reveal the owner");

      const preview = await ask({ text: "Add task smoke voice task high priority due Friday.", today: "2026-10-21" });
      expect(preview.status === 200 && preview.json.status === "pending" && preview.json.needs_confirmation, `preview → ${preview.text}`);
      expect(preview.json.speech === "Create task “smoke voice task” due 2026-10-23, high priority. Say yes to confirm.", preview.json.speech);
      const unclear = await ask({ text: "hmm", confirm: preview.json.plan_id });
      expect(unclear.json.speech === "Please say yes or no." && unclear.json.needs_confirmation, `unclear → ${unclear.text}`);
      const yes = await ask({ text: "Yes, do it.", confirm: preview.json.plan_id });
      expect(yes.json.status === "executed" && yes.json.speech === "Created task “smoke voice task”.", `yes → ${yes.text}`);
      const again = await ask({ text: "yes", confirm: preview.json.plan_id });
      expect(again.json.speech === "That was already done.", `repeat → ${again.text}`);
      const tasks = (await api.req("GET", "/api/v1/tasks?status=open")).json.tasks.filter((t) => t.title === "smoke voice task");
      expect(tasks.length === 1 && tasks[0].priority === "high" && tasks[0].due_date === "2026-10-23", `created once → ${JSON.stringify(tasks)}`);

      const top = await ask({ text: "What should I do today?", today: "2026-10-21" });
      expect(top.json.status === "executed" && top.json.speech.startsWith("Top ") && top.json.speech.includes("smoke voice task"), `priorities → ${top.text}`);
      const move = await ask({ text: "move smoke voice task to monday", today: "2026-10-21" });
      const no = await ask({ text: "No.", confirm: move.json.plan_id });
      expect(no.json.status === "cancelled", `no → ${no.text}`);
      expect((await api.req("GET", `/api/v1/tasks/${tasks[0].id}`)).json.due_date === "2026-10-23", "cancelled: unchanged");
      const huh = await ask({ text: "dance a jig", today: "2026-10-21" });
      expect(huh.status === 200 && huh.json.status === "not_understood" && huh.json.speech.includes("dance a jig"), `unknown → ${huh.text}`);
      // A paid model id leaves AI off (D-043): the parser's answer, and a warning in the log.
      expect(server.logs().includes("JARVIS_AI_MODEL is not a :free model"), "paid model refused");
      const bad = await ask({ text: "list tasks", today: "nope" });
      expect(bad.json.status === "invalid", `bad date → ${bad.text}`);
      const wrong = await phone.req("POST", "/api/v1/jarvis/ask", { body: { text: "list tasks" }, headers: { Authorization: "Bearer dir_wrong" } });
      expect(wrong.status === 401, `wrong token → ${wrong.status}`);

      // A voice completion fires automations with the phone's date, not the server's.
      const rule = (await api.req("POST", "/api/v1/automations", { body: { name: "Voice log", trigger: { kind: "task_completed" }, command: "capture voice done {title} on {date}" } })).json;
      const finish = await ask({ text: "done smoke voice task", today: "2026-10-21" });
      expect((await ask({ text: "yes", confirm: finish.json.plan_id, today: "2026-10-21" })).json.status === "executed", "voice completion");
      const inbox = (await api.req("GET", "/api/v1/inbox")).json.items;
      expect(inbox.some((i) => i.text === "voice done smoke voice task on 2026-10-21"), `automation date → ${JSON.stringify(inbox.map((i) => i.text))}`);
      await api.req("DELETE", `/api/v1/automations/${rule.id}`);
      for (const i of inbox) await api.req("DELETE", `/api/v1/inbox/${i.id}`);

      await api.req("DELETE", `/api/v1/tasks/${tasks[0].id}`);
      expect((await api.req("DELETE", `/api/v1/auth/tokens/${made.json.token.id}`)).status === 204, "revoke");
      expect((await ask({ text: "list tasks" })).status === 401, "revoked → 401");
    });

    const oldCookie = api.cookie;
    await check("logout clears the cookie and revokes the session server-side", async () => {
      const r = await api.req("POST", "/api/v1/auth/logout");
      expect(r.status === 204, `${r.status}`);
      expect(r.setCookie.some((c) => /Max-Age=0/.test(c)), "cookie cleared");
      const replay = await fetch(`${baseUrl}/api/v1/files`, { headers: { Cookie: oldCookie } });
      expect(replay.status === 401, `old cookie → ${replay.status}`);
    });

    await check("passkey login issues a new session", async () => {
      const opts = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      expect(opts.status === 200 && opts.json.publicKey.allowCredentials.length === 0, `${opts.status}`);
      const r = await api.req("POST", "/api/v1/auth/login/verify", { body: key.assert(opts.json) });
      expect(r.status === 200 && api.cookie && api.cookie !== oldCookie, `${r.status} ${r.text}`);
      const s = await api.req("GET", "/api/v1/auth/session");
      expect(s.json.authenticated, "authenticated");
    });

    await check("remember me: a one-year cookie that the session check keeps extending (D-051)", async () => {
      const maxAge = (r) => Number(/Max-Age=(\d+)/.exec(r.setCookie.find((c) => c.startsWith("__Host-dir_session=")) ?? "")?.[1]);
      const day = 86_400;
      const plainOpts = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      const plain = await api.req("POST", "/api/v1/auth/login/verify", { body: key.assert(plainOpts.json), cookie: false });
      expect(plain.status === 200 && Math.abs(maxAge(plain) - 30 * day) < 60, `plain Max-Age ${maxAge(plain)}`);
      const opts = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      const r = await api.req("POST", "/api/v1/auth/login/verify", { body: { ...key.assert(opts.json), remember: true } });
      expect(r.status === 200 && Math.abs(maxAge(r) - 365 * day) < 60, `remembered Max-Age ${maxAge(r)}`);
      const s = await api.req("GET", "/api/v1/auth/session");
      expect(s.json.authenticated && Math.abs(maxAge(s) - 365 * day) < 60, `session check Max-Age ${maxAge(s)}`);
    });

    await check("login rejects replayed challenges, bad signatures, and missing user verification", async () => {
      const opts = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      const good = key.assert(opts.json);
      expect((await api.req("POST", "/api/v1/auth/login/verify", { body: good, cookie: false })).status === 200, "first use");
      const replay = await api.req("POST", "/api/v1/auth/login/verify", { body: good, cookie: false });
      expect(replay.status === 400 && replay.json.error === "challenge_invalid", `replay → ${replay.status}`);

      const opts2 = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      const forged = { ...key.assert(opts2.json), signature: Buffer.alloc(70, 1).toString("base64url") };
      const bad = await api.req("POST", "/api/v1/auth/login/verify", { body: forged, cookie: false });
      expect(bad.status === 401 && bad.json.error === "authentication_failed", `forged → ${bad.status}`);

      const opts3 = await api.req("POST", "/api/v1/auth/login/options", { body: {} });
      const noUv = await api.req("POST", "/api/v1/auth/login/verify", { body: key.assert(opts3.json, { flags: 0x01 }), cookie: false });
      expect(noUv.status === 401, `no UV → ${noUv.status}`);
    });

    await check("partner invite (D-051): owner invites, partner joins once with their own passkey, sees none of the owner's data, removal ends access", async () => {
      const partner = new Client(baseUrl, origin);
      const partnerKey = new SoftAuthenticator({ rpId, origin });
      const ownerTask = await api.req("POST", "/api/v1/tasks", { body: { title: "Owner-only smoke task" } });
      expect(ownerTask.status === 201, `owner task ${ownerTask.status}`);

      const members0 = await api.req("GET", "/api/v1/auth/members");
      expect(members0.status === 200 && members0.json.members.length === 1 && members0.json.members[0].role === "owner", JSON.stringify(members0.json));
      const made = await api.req("POST", "/api/v1/auth/invites", { body: {} });
      expect(made.status === 201 && made.json.secret.startsWith("inv_") && made.json.invite.status === "active", `${made.status} ${made.text}`);
      expect(!JSON.stringify((await api.req("GET", "/api/v1/auth/invites")).json).includes(made.json.secret), "secret not listed");
      // Device tokens can't manage invites.
      const tokenTry = await api.req("POST", "/api/v1/auth/invites", { body: {}, cookie: false, headers: { Authorization: `Bearer ${deviceSecret}` } });
      expect(tokenTry.status === 403 && tokenTry.json.error === "session_required", `token → ${tokenTry.status}`);

      const bad = await partner.req("POST", "/api/v1/auth/join/options", { body: { invite: "inv_nope", displayName: "Sam" } });
      expect(bad.status === 410 && bad.json.error === "invite_invalid", `bad invite → ${bad.status}`);
      const opts = await partner.req("POST", "/api/v1/auth/join/options", { body: { invite: made.json.secret, displayName: "Smoke Partner" } });
      expect(opts.status === 200, `join options ${opts.status} ${opts.text}`);
      const joined = await partner.req("POST", "/api/v1/auth/join/verify", { body: { ...partnerKey.register(opts.json, "Partner key"), remember: true } });
      expect(joined.status === 201 && partner.cookie && partner.cookie !== api.cookie, `join ${joined.status} ${joined.text}`);
      const ps = await partner.req("GET", "/api/v1/auth/session");
      expect(ps.json.authenticated && ps.json.user.displayName === "Smoke Partner", JSON.stringify(ps.json));

      const theirTasks = await partner.req("GET", "/api/v1/tasks");
      expect(theirTasks.status === 200 && !theirTasks.text.includes("Owner-only smoke task"), "partner can't see the owner's tasks");
      expect((await partner.req("POST", "/api/v1/auth/invites", { body: {} })).json.error === "owner_only", "partner can't invite");

      const reuse = await new Client(baseUrl, origin).req("POST", "/api/v1/auth/join/options", { body: { invite: made.json.secret } });
      expect(reuse.status === 410, `reused invite → ${reuse.status}`);
      const again = await api.req("POST", "/api/v1/auth/invites", { body: {} });
      expect(again.status === 409 && again.json.error === "partner_exists", `second invite → ${again.status}`);

      // Together (D-052): sharing and changes to shared items are proposals.
      const t = "/api/v1/together";
      const secret = await api.req("POST", "/api/v1/tasks", { body: { title: "Shared smoke task", notes: "owner-only note" } });
      const tid = secret.json.id;
      const share = await api.req("POST", `${t}/proposals`, { body: { action: "share", kind: "task", item_id: tid, omit: ["notes"] } });
      expect(share.status === 201 && share.json.status === "pending" && !share.text.includes("owner-only note"), `share ${share.status} ${share.text}`);
      expect((await partner.req("GET", t)).json.shared.length === 0, "not shared until accepted");
      expect((await api.req("POST", `${t}/proposals/${share.json.id}/accept`)).json.error === "not_recipient", "proposer can't accept");
      const tokenAccept = await partner.req("POST", `${t}/proposals/${share.json.id}/accept`, { cookie: false, headers: { Authorization: `Bearer ${deviceSecret}` } });
      expect(tokenAccept.status === 403 || tokenAccept.status === 404, `token can't accept → ${tokenAccept.status}`);
      const ok = await partner.req("POST", `${t}/proposals/${share.json.id}/accept`);
      expect(ok.status === 200 && ok.json.status === "accepted", `accept ${ok.status} ${ok.text}`);
      expect((await partner.req("POST", `${t}/proposals/${share.json.id}/accept`)).json.status === "accepted", "accept is retry-safe");
      const seen = await partner.req("GET", t);
      const item = seen.json.shared.find((s) => s.item_id === tid);
      expect(item && item.item.title === "Shared smoke task" && !("notes" in item.item) && !seen.text.includes("Owner-only smoke task"), JSON.stringify(seen.json.shared));
      // The owner's edit becomes a proposal; the confirmed item stays.
      const edit = await api.req("PATCH", `/api/v1/tasks/${tid}`, { body: { title: "Renamed" } });
      expect(edit.status === 202 && edit.headers.get("Directory-Proposal") && edit.json.title === "Shared smoke task", `edit ${edit.status} ${edit.text}`);
      expect((await api.req("GET", `/api/v1/tasks/${tid}`)).json.title === "Shared smoke task", "unchanged while pending");
      const del = await partner.req("POST", `${t}/proposals`, { body: { action: "delete", kind: "task", item_id: tid } });
      expect((await partner.req("POST", `${t}/proposals/${edit.headers.get("Directory-Proposal")}/accept`)).json.status === "accepted", "rename accepted");
      expect((await api.req("POST", `${t}/proposals/${del.json.id}/accept`)).json.error === "stale", "stale delete refused");
      expect((await api.req("GET", `/api/v1/tasks/${tid}`)).json.title === "Renamed", "rename applied once");
      // Check-off is immediate, by either member.
      const done = await partner.req("POST", `${t}/tasks/${tid}/status`, { body: { status: "done" } });
      expect(done.status === 200 && done.json.item.status === "done", `check off ${done.status} ${done.text}`);
      expect((await partner.req("POST", `${t}/tasks/${ownerTask.json.id}/status`, { body: { status: "done" } })).status === 404, "private task not reachable");
      // A new shared event, created once on acceptance; busy time has no titles.
      await api.req("POST", "/api/v1/events", { body: { title: "Private dentist", start_date: "2031-03-04", start_time: "10:00", end_time: "11:00", timezone: "UTC" } });
      const ev = await partner.req("POST", `${t}/proposals`, { body: { action: "create", kind: "event", item: { title: "Dinner", start_date: "2031-03-04", start_time: "19:00", end_time: "21:00" } } });
      const counter = await api.req("POST", `${t}/proposals/${ev.json.id}/counter`, { body: { item: { start_time: "19:30" }, note: "later?" } });
      expect(counter.status === 201 && counter.json.recipient_id === ev.json.proposer_id, `counter ${counter.status} ${counter.text}`);
      expect((await partner.req("POST", `${t}/proposals/${counter.json.id}/accept`)).json.status === "accepted", "counter accepted");
      const shared = (await api.req("GET", t)).json.shared.filter((s) => s.kind === "event");
      expect(shared.length === 1 && shared[0].item.start_time === "19:30" && !shared[0].mine, JSON.stringify(shared));
      expect((await api.req("PUT", `${t}/timezone`, { body: { timezone: "Europe/Paris" } })).status === 200, "set zone");
      expect((await api.req("PUT", `${t}/timezone`, { body: { timezone: "Mars/Base" } })).status === 400, "bad zone");
      const busy = await partner.req("GET", `${t}/busy?from=2031-03-04&to=2031-03-04`);
      expect(busy.status === 200 && busy.json.busy.length >= 1 && !busy.text.includes("dentist"), `busy ${busy.text}`);
      const slots = await partner.req("GET", `${t}/slots?from=2031-03-04&to=2031-03-05&minutes=90`);
      expect(slots.status === 200 && slots.json.slots.length > 0 && slots.json.slots[0].local.length === 2, `slots ${slots.text}`);
      expect((await partner.req("GET", `${t}/slots?from=2031-03-04&to=2031-06-04`)).status === 400, "range capped");

      // Shared budget (D-053): only what was shared, in the detail chosen.
      const today = new Date().toISOString().slice(0, 10);
      const acct = await api.req("POST", "/api/v1/budget/accounts", { body: { name: "Private checking", opening_balance: 900000 } });
      const groceries = await api.req("POST", "/api/v1/budget/categories", { body: { name: "Groceries", monthly_budget: 40000 } });
      const spend = { kind: "expense", account_id: acct.json.id, category_id: groceries.json.id, amount: 6000, date: today, payee: "Market" };
      const shop = await api.req("POST", "/api/v1/budget/transactions", { body: { ...spend, split: 3000 } });
      await api.req("POST", "/api/v1/budget/transactions", { body: { ...spend, amount: 1234, payee: "Secret gift" } });
      expect(shop.status === 201 && shop.json.split === 3000, `split txn ${shop.status} ${shop.text}`);
      expect((await api.req("POST", "/api/v1/budget/transactions", { body: { ...spend, split: 7000 } })).status === 400, "split over amount refused");
      const goal = await api.req("POST", "/api/v1/budget/goals", { body: { name: "Trip", target: 200000 } });
      expect(goal.status === 201, `goal ${goal.status} ${goal.text}`);
      for (const [kind, item_id, detail] of [["budget_transaction", shop.json.id], ["budget_category", groceries.json.id, "summary"], ["budget_goal", goal.json.id]]) {
        const s = await api.req("POST", `${t}/proposals`, { body: { action: "share", kind, item_id, detail } });
        expect((await partner.req("POST", `${t}/proposals/${s.json.id}/accept`)).json.status === "accepted", `share ${kind} ${s.text}`);
      }
      const view = await partner.req("GET", t);
      const cat = view.json.shared.find((s) => s.kind === "budget_category");
      expect(cat && cat.item.spent === 7234 && !("transactions" in cat.item), `summary category ${JSON.stringify(cat)}`);
      expect(!view.text.includes(acct.json.id) && !view.text.includes("Private checking") && !view.text.includes("900000"), "no account in shared view");
      const goalEdit = await api.req("PUT", `/api/v1/budget/goals/${goal.json.id}`, { body: { name: "Trip", target: 250000 } });
      expect(goalEdit.status === 202, `shared goal edit → ${goalEdit.status}`);
      expect((await partner.req("POST", `${t}/proposals/${goalEdit.headers.get("Directory-Proposal")}/counter`, { body: { item: { target: 220000 } } })).status === 201, "counter goal");
      const owed = await partner.req("GET", `${t}/ledger`);
      expect(owed.status === 200 && owed.json.balance === -3000 && owed.json.splits.length === 1, `partner ledger ${owed.text}`);
      const paid = await api.req("POST", `${t}/settlements`, { body: { amount: 3000, date: today, note: "groceries" } });
      expect(paid.status === 201 && paid.json.to_id !== paid.json.from_id, `settle ${paid.status} ${paid.text}`);
      expect((await api.req("POST", `${t}/settlements`, { body: { id: paid.json.id, amount: 3000, date: today, note: "groceries" } })).status === 201, "settle retry-safe");
      expect((await api.req("GET", `${t}/ledger`)).json.balance === 0, "settled");

      const members = await api.req("GET", "/api/v1/auth/members");
      const p = members.json.members.find((m) => m.role === "partner");
      expect(members.json.members.length === 2 && p && !p.you, JSON.stringify(members.json));
      const pendingAtRemoval = await partner.req("POST", `${t}/proposals`, { body: { action: "unshare", kind: "task", item_id: tid } });
      expect((await api.req("DELETE", `/api/v1/auth/members/${p.id}`)).status === 204, "remove partner");
      const alone = await api.req("GET", t);
      expect(alone.json.shared.length === 0 && alone.json.proposals.find((x) => x.id === pendingAtRemoval.json.id).status === "withdrawn", "sharing ends with the partnership");
      expect((await partner.req("GET", "/api/v1/tasks")).status === 401, "removed partner → 401");
      const after = await api.req("GET", "/api/v1/auth/members");
      expect(after.json.members.length === 1, "one member left");
      await api.req("DELETE", `/api/v1/tasks/${ownerTask.json.id}`);
    });

    await check("assistants over MCP (D-055): discovery, registration, passkey consent, PKCE, scopes, no approving, refresh rotation, revoke", async () => {
      const meta = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
      expect(meta.resource === `${baseUrl}/mcp` && meta.authorization_servers[0] === baseUrl, JSON.stringify(meta));
      const as = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
      expect(as.code_challenge_methods_supported.includes("S256") && as.registration_endpoint === `${baseUrl}/oauth/register`, JSON.stringify(as));
      const anon = await fetch(`${baseUrl}/mcp`, { method: "POST", body: "{}" });
      expect(anon.status === 401 && /resource_metadata="[^"]+oauth-protected-resource"/.test(anon.headers.get("www-authenticate") ?? ""), `anonymous /mcp → ${anon.status}`);

      const post = (path, body) => fetch(`${baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const bad = await post("/oauth/register", { client_name: "Evil", redirect_uris: ["http://evil.example/cb"] });
      expect(bad.status === 400, `plain-http redirect → ${bad.status}`);
      const redirect = "https://claude.ai/api/mcp/auth_callback";
      const reg = await (await post("/oauth/register", { client_name: "Smoke Claude", redirect_uris: [redirect] })).json();
      expect(reg.client_id && reg.token_endpoint_auth_method === "none", JSON.stringify(reg));

      const { createHash, randomBytes } = await import("node:crypto");
      const form = (fields) => fetch(`${baseUrl}/oauth/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
      /** Run the browser half: /oauth/authorize → consent screen → approve with `scopes`. */
      const connect = async (scopes) => {
        const verifier = randomBytes(32).toString("base64url");
        const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", scope: "read write", state: "s1" });
        const az = await fetch(`${baseUrl}/oauth/authorize?${q}`, { redirect: "manual" });
        expect(az.status === 302 && az.headers.get("location") === `${baseUrl}/#/authorize?${q}`, `authorize → ${az.status} ${az.headers.get("location")}`);
        const consent = await api.req("GET", `/api/v1/oauth/authorize?${q}`);
        expect(consent.status === 200 && consent.json.client_name === "Smoke Claude", consent.text);
        const ok = await api.req("POST", "/api/v1/oauth/approve", { body: { ...Object.fromEntries(q), scopes } });
        expect(ok.status === 200, ok.text);
        const back = new URL(ok.json.redirect);
        expect(back.origin + back.pathname === redirect && back.searchParams.get("state") === "s1", ok.json.redirect);
        const code = back.searchParams.get("code");
        const wrong = await form({ grant_type: "authorization_code", code, code_verifier: "x".repeat(43), client_id: reg.client_id, redirect_uri: redirect });
        expect(wrong.status === 400, `wrong PKCE verifier → ${wrong.status}`);
        // The failed attempt used the code up; consent again for a fresh one.
        const again = await api.req("POST", "/api/v1/oauth/approve", { body: { ...Object.fromEntries(q), scopes } });
        const t = await form({ grant_type: "authorization_code", code: new URL(again.json.redirect).searchParams.get("code"), code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect });
        expect(t.status === 200, `token → ${t.status}`);
        return t.json();
      };
      const rpc = async (token, method, params = {}) => {
        const r = await fetch(`${baseUrl}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        return { status: r.status, body: r.status === 200 ? await r.json() : undefined };
      };

      const ro = await connect(["read"]);
      expect(ro.scope === "read" && ro.access_token.startsWith("dmcp_"), JSON.stringify(ro));
      const init = await rpc(ro.access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } });
      expect(init.body.result.protocolVersion === "2025-06-18" && init.body.result.serverInfo.name === "Directory", JSON.stringify(init.body));
      const roTools = (await rpc(ro.access_token, "tools/list")).body.result.tools.map((t) => t.name);
      expect(roTools.includes("list_tasks") && !roTools.includes("create_task"), roTools.join());
      const listed = await rpc(ro.access_token, "tools/call", { name: "list_tasks", arguments: { status: "all" } });
      expect(listed.body.result.isError === false && Array.isArray(JSON.parse(listed.body.result.content[0].text).tasks), JSON.stringify(listed.body));
      const denied = await rpc(ro.access_token, "tools/call", { name: "create_task", arguments: { title: "x" } });
      expect(denied.body.error?.code === -32602, JSON.stringify(denied.body));
      const restWrite = await fetch(`${baseUrl}/api/v1/tasks`, { method: "POST", headers: { Authorization: `Bearer ${ro.access_token}`, "Content-Type": "application/json" }, body: '{"title":"x"}' });
      expect(restWrite.status === 403, `read-only REST write → ${restWrite.status}`);

      const rw = await connect(["read", "write"]);
      const made = await rpc(rw.access_token, "tools/call", { name: "create_task", arguments: { title: "From Claude smoke" } });
      expect(made.body.result.isError === false, JSON.stringify(made.body));
      const madeId = JSON.parse(made.body.result.content[0].text).id;
      const bearer = { Authorization: `Bearer ${rw.access_token}` };
      for (const [method, path] of [["DELETE", `/api/v1/tasks/${madeId}`], ["POST", `/api/v1/together/proposals/${"0".repeat(32)}/accept`], ["GET", "/api/v1/auth/tokens"], ["GET", "/api/v1/oauth/grants"], ["GET", "/api/v1/files"]]) {
        const r = await fetch(`${baseUrl}${path}`, { method, headers: bearer });
        expect(r.status === 403, `assistant ${method} ${path} → ${r.status}`);
      }

      const next = await form({ grant_type: "refresh_token", refresh_token: rw.refresh_token, client_id: reg.client_id });
      expect(next.status === 200, `refresh → ${next.status}`);
      const reused = await form({ grant_type: "refresh_token", refresh_token: rw.refresh_token, client_id: reg.client_id });
      expect(reused.status === 400, `reused refresh token → ${reused.status}`);
      const fresh = await next.json();

      const grants = await api.req("GET", "/api/v1/oauth/grants");
      expect(grants.status === 200 && grants.json.length === 4 && grants.json.every((g) => g.client_name === "Smoke Claude" && !("user_id" in g)), grants.text);
      for (const g of grants.json) expect((await api.req("DELETE", `/api/v1/oauth/grants/${g.id}`)).status === 204, "disconnect");
      expect((await rpc(fresh.access_token, "tools/list")).status === 401, "a disconnected assistant is refused at once");
      expect((await api.req("GET", "/api/v1/oauth/grants")).json.length === 0, "no grants left");
      await api.req("DELETE", `/api/v1/tasks/${madeId}`);
    });

    await check("passkeys: list, add a second, cannot delete the last", async () => {
      const list = await api.req("GET", "/api/v1/auth/passkeys");
      expect(list.status === 200 && list.json.passkeys.length === 1, JSON.stringify(list.json));
      const opts = await api.req("POST", "/api/v1/auth/passkeys/options", { body: {} });
      expect(opts.json.publicKey.excludeCredentials.length === 1, "excludes existing");
      const second = new SoftAuthenticator({ rpId, origin });
      const add = await api.req("POST", "/api/v1/auth/passkeys/verify", { body: second.register(opts.json, "Phone") });
      expect(add.status === 201 && add.json.name === "Phone", `${add.status} ${add.text}`);
      const del = await api.req("DELETE", `/api/v1/auth/passkeys/${add.json.id}`);
      expect(del.status === 204, `delete second → ${del.status}`);
      const last = (await api.req("GET", "/api/v1/auth/passkeys")).json.passkeys[0];
      const lastDel = await api.req("DELETE", `/api/v1/auth/passkeys/${last.id}`);
      expect(lastDel.status === 409 && lastDel.json.error === "last_passkey", `delete last → ${lastDel.status}`);
    });

    await check("revoked device token stops working", async () => {
      const del = await api.req("DELETE", `/api/v1/auth/tokens/${deviceTokenId}`);
      expect(del.status === 204, `revoke ${del.status}`);
      const r = await fetch(`${baseUrl}/api/v1/files`, { headers: { Authorization: `Bearer ${deviceSecret}` } });
      expect(r.status === 401, `after revoke → ${r.status}`);
    });

    await check("security sweep: every data route (read from the router) refuses anonymous callers and cross-origin cookie writes", async () => {
      const routes = routeTable();
      expect(routes.length > 60, `found ${routes.length} routes`);
      const open = await anonymousLeaks(api);
      const forged = [];
      for (const [method, path] of routes) {
        if (isPublicRoute(path) || method === "GET") continue;
        const evil = await api.req(method, fillRoute(path), { body: bodyFor(method), origin: false, headers: { Origin: "https://evil.example" } });
        if (evil.status !== 403) forged.push(`${method} ${path} → ${evil.status}`);
      }
      expect(open.length === 0, `reachable without auth: ${open.join(", ")}`);
      expect(forged.length === 0, `cross-origin cookie writes not refused: ${forged.join(", ")}`);
    });

    await check("sign-in endpoints are rate limited per client (429 + Retry-After)", async () => {
      let limited;
      for (let i = 0; i < 40 && !limited; i++) {
        const r = await api.req("POST", "/api/v1/auth/login/options", { body: {}, cookie: false });
        if (r.status === 429) limited = r;
        else expect(r.status === 200, `unexpected ${r.status}`);
      }
      expect(limited, "never limited");
      expect(limited.json.error === "rate_limited" && Number(limited.headers.get("retry-after")) > 0, "Retry-After");
      const health = await api.req("GET", "/api/v1/health");
      expect(health.status === 200, "other routes unaffected");
    });

    await staticChecks(baseUrl);
  } finally {
    if (failures) console.log(`\n--- wrangler output (tail) ---\n${server.logs().split("\n").slice(-40).join("\n")}`);
    server.stop();
    push.close();
  }
}

async function remote(base) {
  const token = process.env.DIRECTORY_API_TOKEN;
  console.log(`smoke (remote): ${base}`);
  const api = new Client(base);
  await check("health ok", async () => {
    const r = await api.req("GET", "/api/v1/health");
    expect(r.status === 200 && r.json.status === "ok", `${r.status} ${r.text}`);
  });
  await check("every non-public route refuses anonymous callers (401)", async () => {
    const open = await anonymousLeaks(api);
    expect(open.length === 0, `reachable without auth: ${open.join(", ")}`);
  });
  if (token) {
    await check("device token file round trip", async () => {
      const auth = { Authorization: `Bearer ${token}` };
      const name = `remote-${Date.now()}.txt`;
      const put = await api.req("POST", `/api/v1/files?folder=smoke&name=${name}`, { body: "remote smoke", headers: { ...auth, "Content-Type": "text/plain" } });
      expect(put.status === 201, `upload ${put.status}`);
      const get = await api.req("GET", `/api/v1/files/${put.json.id}/content`, { headers: auth });
      expect(get.text === "remote smoke", "body");
      expect((await api.req("DELETE", `/api/v1/files/${put.json.id}`, { headers: auth })).status === 204, "delete");
    });
    await check("task persists in D1 (create, read back, delete)", async () => {
      const auth = { Authorization: `Bearer ${token}` };
      const title = `staging smoke ${Date.now()}`;
      const made = await api.req("POST", "/api/v1/tasks", { body: { title, estimate_minutes: 5 }, headers: auth });
      expect(made.status === 201, `create ${made.status} ${made.text}`);
      const back = await api.req("GET", `/api/v1/tasks/${made.json.id}`, { headers: auth });
      expect(back.status === 200 && back.json.title === title && back.json.estimate_minutes === 5, `read back ${back.status}`);
      expect((await api.req("DELETE", `/api/v1/tasks/${made.json.id}`, { headers: auth })).status === 204, "delete");
      expect((await api.req("GET", `/api/v1/tasks/${made.json.id}`, { headers: auth })).status === 404, "gone");
    });
    await check("private storage: file content needs auth", async () => {
      const auth = { Authorization: `Bearer ${token}` };
      const put = await api.req("POST", `/api/v1/files?folder=smoke&name=private-${Date.now()}.txt`, { body: "private", headers: { ...auth, "Content-Type": "text/plain" } });
      expect(put.status === 201, `upload ${put.status}`);
      const anon = await fetch(`${base}/api/v1/files/${put.json.id}/content`);
      expect(anon.status === 401, `anonymous content → ${anon.status}`);
      expect((await api.req("DELETE", `/api/v1/files/${put.json.id}`, { headers: auth })).status === 204, "delete");
    });
  } else {
    console.log("  skip file round trip and task persistence (set DIRECTORY_API_TOKEN to a full device token)");
  }
  const jarvisToken = process.env.DIRECTORY_JARVIS_TOKEN;
  if (jarvisToken) {
    await check("jarvis ask with a JARVIS-only token: reads run, writes wait for yes, other routes refused", async () => {
      const auth = { Authorization: `Bearer ${jarvisToken}` };
      const today = new Date().toISOString().slice(0, 10);
      const ask = (body) => api.req("POST", "/api/v1/jarvis/ask", { body: { today, ...body }, headers: auth });
      const read = await ask({ text: "what should I do today" });
      expect(read.status === 200 && read.json.status === "executed" && typeof read.json.speech === "string", `priorities → ${read.status} ${read.text}`);
      const write = await ask({ text: "add task staging smoke voice check" });
      expect(write.json.status === "pending" && write.json.needs_confirmation, `preview → ${write.text}`);
      const no = await ask({ text: "no", confirm: write.json.plan_id });
      expect(no.json.status === "cancelled", `cancel → ${no.text}`);
      const tasks = await api.req("GET", "/api/v1/tasks", { headers: auth });
      expect(tasks.status === 403 && tasks.json.error === "token_scope", `tasks with JARVIS token → ${tasks.status}`);
    });
  } else {
    console.log("  skip jarvis ask (set DIRECTORY_JARVIS_TOKEN to a JARVIS-only device token)");
  }
  await staticChecks(base);
}

if (process.env.BASE_URL) await remote(process.env.BASE_URL.replace(/\/$/, ""));
else await local();

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
