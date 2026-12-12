// Together tour (v2.1): two partners on an isolated wrangler dev, seeded with
// believable shared data through the API, then screenshots of the Together
// routes at laptop, desktop and phone sizes in Light and Night, plus a
// measurement of how far each page scrolls. Design review only; it asserts
// nothing except that the seed worked. Run after `npm run build`:
//
//   SCREENSHOT_DIR=/path/to/out node scripts/together-tour.mjs [route …]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, waitFor } from "./lib/cdp.mjs";
import { startDevServer } from "./lib/devserver.mjs";

const OUT = process.env.SCREENSHOT_DIR;
if (!OUT) throw new Error("set SCREENSHOT_DIR");
mkdirSync(OUT, { recursive: true });
const routes = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["together", "together/calendar", "together/activities", "together/finances", "together/datebook", "together/memories", "together/chat", "together/music", "together/settings", "calendar"];
const SIZES = {
  laptop: { width: 1366, height: 768 },
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};
const THEMES = (process.env.THEMES ?? "light,night").split(",");

const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const call = (page) => (method, path, body) =>
  page.evaluate(
    `fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}, headers: { "Content-Type": "application/json", Origin: location.origin }, ${body === undefined ? "" : `body: ${JSON.stringify(JSON.stringify(body))}`} }).then(async (r) => r.ok ? (r.status === 204 ? null : r.json()) : Promise.reject(new Error(${JSON.stringify(path)} + " " + r.status + " " + await r.text())))`,
  );

const server = await startDevServer({ port: 8794, name: "together-tour" });
const owner = await launch();
const partner = await launch();
const metrics = [];

try {
  // Owner signs up; the partner joins with an invite link.
  await owner.page.addVirtualAuthenticator();
  await owner.page.navigate(server.origin);
  await owner.page.waitForText("first-run setup");
  await owner.page.fill("your name", "Sam");
  await owner.page.fill("setup token", server.setupToken);
  await owner.page.click("create passkey");
  await waitFor("owner signed in", async () => (await owner.page.text()).includes("Edit layout"));
  const A = call(owner.page);
  const { secret } = await A("POST", "/api/v1/auth/invites", {});
  await partner.page.addVirtualAuthenticator();
  await partner.page.navigate(`${server.origin}/#/join?invite=${encodeURIComponent(secret)}`);
  await partner.page.waitForText("Join as a partner");
  await partner.page.fill("your name", "Alex");
  await partner.page.click("Create passkey and join");
  await waitFor("partner signed in", async () => (await partner.page.text()).includes("Edit layout"), 15_000);
  const B = call(partner.page);
  const zone = await owner.page.evaluate("Intl.DateTimeFormat().resolvedOptions().timeZone");
  await A("PUT", "/api/v1/together/timezone", { timezone: zone });
  await B("PUT", "/api/v1/together/timezone", { timezone: zone });

  // Make something joint: the owner asks, the partner accepts.
  const joint = async (kind, id) => {
    const r = await A("PUT", `/api/v1/together/visibility/${kind}/${id}`, { level: "together" });
    const p = r?.proposal ?? (r?.status === "proposed" ? r.proposal : undefined);
    if (p) await B("POST", `/api/v1/together/proposals/${p.id}/accept`);
  };
  const event = (who, title, offset, start, end) => who("POST", "/api/v1/events", { title, start_date: day(offset), start_time: start, end_time: end });

  // Owner's own week.
  for (const [t, o, s, e] of [["Design review", 0, "10:00", "11:00"], ["Dentist", 1, "08:30", "09:15"], ["Studio time", 2, "13:00", "16:00"], ["Run club", 3, "07:00", "08:00"]])
    await event(A, t, o, s, e);
  // Partner's week: some Visible, one kept Private (shows as anonymous busy).
  for (const [t, o, s, e, level] of [["Team standup", 0, "09:00", "09:30", "visible"], ["Climbing", 1, "18:00", "19:30", "visible"], ["Therapy", 2, "16:00", "17:00", "private"], ["Client lunch", 3, "12:00", "13:30", "visible"]]) {
    const ev = await event(B, t, o, s, e);
    if (level !== "private") await B("PUT", `/api/v1/together/visibility/event/${ev.id}`, { level });
  }
  // Joint plans.
  for (const [t, o, s, e] of [["Dinner at Lupa", 2, "19:30", "21:30"], ["Farmers market", 5, "09:30", "11:00"], ["Jazz at the Blue Room", -6, "20:00", "22:30"]]) {
    const ev = await event(A, t, o, s, e);
    await joint("event", ev.id);
  }
  for (const [title, due] of [["Book flights to Lisbon", day(4)], ["Deep-clean the kitchen", day(6)], ["Renew renters insurance", day(9)]]) {
    const t = await A("POST", "/api/v1/tasks", { title, due_date: due, priority: "medium" });
    await joint("task", t.id);
  }
  await A("POST", "/api/v1/tasks", { title: "Send the quarterly invoice", due_date: day(0), priority: "high" });
  const habit = await A("POST", "/api/v1/habits", { name: "Evening walk", days: [0, 1, 2, 3, 4, 5, 6] });
  await joint("habit", habit.id).catch((e) => console.log("habit:", e.message));
  // A proposal waiting for the owner.
  await B("POST", "/api/v1/together/proposals", { action: "create", kind: "event", item: { title: "Movie night", start_date: day(4), start_time: "20:00", end_time: "22:30" }, note: "The new one at the Rio?" });

  // Our rhythm, the jar, memories.
  await A("PUT", "/api/v1/together/rhythm", { slots: [{ day: 2, start: "19:00", end: "22:00", label: "Date night" }, { day: 6, start: "10:00", end: "12:00", label: "Slow breakfast" }], paused_until: null });
  const ideas = [];
  for (const title of ["Pottery class", "Picnic at the reservoir", "Cook a Sichuan feast", "Sunrise hike", "Board-game café"]) ideas.push(await A("POST", "/api/v1/together/jar", { kind: "idea", title }));
  await B("POST", `/api/v1/together/jar/${ideas[1].id}`, { action: "invite", date: day(6) });
  for (const [title, o] of [["First apartment keys", -320], ["Lisbon, rainy and perfect", -140], ["Hosted Friendsgiving", -20]]) await A("POST", "/api/v1/together/jar", { kind: "memory", title, date: day(o) });

  // A split expense shared without its note.
  const acct = (await A("GET", "/api/v1/budget")).accounts[0] ?? (await A("POST", "/api/v1/budget/accounts", { name: "Checking", opening_balance: 500000 }));
  if (acct) {
    for (const [payee, amount, split, o] of [["Groceries", 8640, 4320, -1], ["Dinner out", 6400, 3200, -4], ["Electric bill", 11200, 5600, -9]]) {
      const tx = await A("POST", "/api/v1/budget/transactions", { kind: "expense", account_id: acct.id, amount, split, date: day(o), payee, note: "" });
      const p = await A("POST", "/api/v1/together/proposals", { action: "share", kind: "budget_transaction", item_id: tx.id, omit: ["note"] });
      await B("POST", `/api/v1/together/proposals/${p.id}/accept`);
    }
  }

  // Chat.
  let n = 0;
  for (const [who, body] of [[A, "Lupa on Wednesday is booked for 7:30 🍝"], [B, "Perfect. Can we walk there?"], [A, "Yes, leave at 7."], [B, "Also, did you see the movie idea?"]])
    await who("POST", "/api/v1/messages", { thread: "chat", body, client_id: `tour-msg-${n++}` });

  const measure = () =>
    owner.page.evaluate(`(() => { const m = document.querySelector("main"); return { scroll: m.scrollHeight - m.clientHeight, wide: document.documentElement.scrollWidth - innerWidth }; })()`);
  for (const theme of THEMES) {
    await owner.page.evaluate(`localStorage.setItem("theme", ${JSON.stringify(theme)}); document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)})`);
    for (const [size, m] of Object.entries(SIZES)) {
      await owner.page.send("Emulation.setDeviceMetricsOverride", { width: m.width, height: m.height, deviceScaleFactor: 1, mobile: m.width < 600 });
      for (const route of routes) {
        await owner.page.hash(`/home`);
        await owner.page.hash(`/${route}`);
        await new Promise((r) => setTimeout(r, 1400));
        const name = `${route.replace(/[/?=&]/g, "-")}-${size}-${theme}`;
        if (theme === THEMES[0]) metrics.push({ route, size, ...(await measure()) });
        const { data } = await owner.page.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
      }
    }
  }
  await owner.page.send("Emulation.clearDeviceMetricsOverride", {});
  writeFileSync(join(OUT, "metrics.json"), JSON.stringify(metrics, null, 2));
  console.table(metrics);
  console.log(`screenshots in ${OUT}`);
} finally {
  await owner.close();
  await partner.close();
  server.stop();
}
