// Browser end-to-end test against an isolated `wrangler dev` (fresh D1/R2),
// in headless Chrome/Edge with a virtual passkey authenticator:
//   setup → app shell → upload a file → settings → sign out → passkey sign-in
//   → service worker → server stopped → offline reload with cached session.
//
//   npm run build && npm run test:browser
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./lib/a11y.mjs";
import { launch, waitFor } from "./lib/cdp.mjs";
import { startDevServer } from "./lib/devserver.mjs";

const SHOTS = process.env.SCREENSHOT_DIR; // optional: save screenshots for design review
const shot = async (name, opts) => SHOTS && page.screenshot(join(SHOTS, `${name}.png`), opts);

/** The browser's local date (YYYY-MM-DD), as the journal uses it. */
const localToday = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** A zip with stored (uncompressed) entries, e.g. a test ePub. CRCs are 0; readers here don't check them. */
function storedZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = Buffer.from(name);
    const data = Buffer.from(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

/** A quiet 8 kHz mono 16-bit WAV of `seconds`, enough for the browser to play. */
function wav(seconds) {
  const rate = 8000;
  const samples = rate * seconds;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(800 * Math.sin((i * 2 * Math.PI * 440) / rate)), 44 + i * 2);
  return buf;
}

let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures++;
    const text = await page.text().catch(() => "(page unavailable)");
    const flat = text.replace(/\s+/g, " ");
    // The start shows the screen; the end is often the part that failed.
    const end = flat.length > 300 ? `\n       page end: ${flat.slice(-500)}` : "";
    console.log(`  FAIL ${name}\n       ${e.message}\n       page: ${flat.slice(0, 300)}${end}`);
    throw e; // later steps depend on earlier ones
  }
}

console.log("starting isolated wrangler dev…");
const server = await startDevServer({ port: 8791, name: "browser" });
const { page, close } = await launch();
console.log(`browser e2e: ${server.origin} in ${page.name}`);

try {
  await page.addVirtualAuthenticator();
  await page.navigate(server.origin);

  await step("first run shows setup; passkey setup signs the owner in", async () => {
    await page.waitForText("first-run setup".toUpperCase());
    await shot("setup", { width: 390, height: 760 });
    await page.fill("your name", "Browser Owner");
    await page.fill("setup token", server.setupToken);
    await page.click("create passkey");
    await waitFor("greeting", async () => /Good (morning|afternoon|evening), Browser\./.test(await page.text()));
  });

  await step("health shows database and storage ok", async () => {
    await page.waitForText("[ ok ] schema v");
  });

  await step("Notes: legacy device notes migrate; new note autosaves to the server", async () => {
    // A Sprint 00 Scratchpad note that only exists in this browser's IndexedDB.
    await page.evaluate(`new Promise((res, rej) => {
      const r = indexedDB.open("directory");
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const tx = r.result.transaction("notes", "readwrite");
        tx.objectStore("notes").put({ id: "legacy", body: "Legacy scratch\\nfrom sprint 00", createdAt: 1, updatedAt: 1 });
        tx.oncomplete = () => { r.result.close(); res(true); }; // a stray open connection would block deletes
      };
    })`);
    await page.hash("/notes");
    await page.waitForText("Moved 1 note from this device");
    await page.waitForText("Legacy scratch");
    await page.click("+ new");
    await page.waitForText("Untitled");
    await page.fill("Note body", "Meeting notes\nAgenda: launch plan");
    await page.waitForText("SAVED".toLowerCase());
    await page.waitForText("Agenda: launch plan");
    const notes = await page.evaluate(`fetch("/api/v1/notes").then((r) => r.json())`);
    const titles = notes.notes.map((n) => n.title);
    if (!titles.includes("Meeting notes") || !titles.includes("Legacy scratch")) throw new Error(`server notes: ${titles}`);
    await shot("notes");
  });

  await step("Wiki: a [[link]] to a missing note creates it; backlinks lead back", async () => {
    await page.fill("Note body", "Meeting notes\nAgenda: launch plan\nSee [[Launch checklist]]");
    await page.waitForText("+ create");
    await waitFor("note saved", () => page.evaluate(`[...document.querySelectorAll('[role=status]')].some((s) => s.textContent === "saved")`));
    await page.click("Create note “Launch checklist”");
    await waitFor("new note open", () => page.evaluate(`document.querySelector('input[aria-label="Note title"]')?.value === "Launch checklist"`));
    await page.waitForText("← Meeting notes");
    await page.click("Open backlink “Meeting notes”");
    await waitFor("back on the linking note", () => page.evaluate(`document.querySelector('textarea[aria-label="Note body"]')?.value.includes("[[Launch checklist]]")`));
    await waitFor("link resolved", async () => !(await page.text()).includes("+ create"));
    await shot("wiki");
  });

  await step("Journal: today's entry with mood autosaves; day navigation", async () => {
    await page.hash("/journal");
    await page.waitForText("No entries this month");
    await page.click("good");
    await page.fill("Journal entry", "Walked by the river.");
    await page.waitForText("Walked by the river.");
    await waitFor("journal saved", async () => (await page.text()).toLowerCase().includes("saved") && !(await page.text()).includes("unsaved"));
    const today = await page.evaluate(`(() => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); })()`);
    const entry = await page.evaluate(`fetch("/api/v1/journal/${today}").then((r) => r.json())`);
    if (entry.mood !== 4 || entry.body !== "Walked by the river.") throw new Error(`server entry: ${JSON.stringify(entry)}`);
    await page.click("Previous day");
    await page.waitForText("NEW".toLowerCase());
    await shot("journal");
  });

  await step("Inbox: capture from Home, triage into a note", async () => {
    await page.hash("/home");
    await page.fill("Capture to inbox", "Gift ideas for Mum");
    await page.click("capture");
    await page.waitForText("1 in inbox");
    await page.click("1 in inbox");
    await page.waitForText("Gift ideas for Mum");
    await shot("inbox");
    await page.click("→ note");
    await page.waitForText("Saved as a note.");
    await page.waitForText("Inbox zero");
    const notes = await page.evaluate(`fetch("/api/v1/notes").then((r) => r.json())`);
    if (!notes.notes.some((n) => n.title === "Gift ideas for Mum")) throw new Error("note not created");
  });

  await step("Files: upload lists the file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "directory-upload-"));
    const file = join(dir, "hello e2e.txt");
    writeFileSync(file, "uploaded from the browser e2e test");
    await page.hash("/files");
    await page.waitForText("No files yet");
    await page.click("new folder");
    await page.fill("Folder name", "uploads");
    await page.click("create");
    await page.waitForText("This folder is empty");
    await page.setFile('input[type="file"]', file);
    await page.waitForText("Uploaded 1 file.");
    await page.waitForText("hello e2e.txt");
    const text = await page.evaluate(`fetch(document.querySelector('a[download="hello e2e.txt"]').href).then((r) => r.text())`);
    if (text !== "uploaded from the browser e2e test") throw new Error(`download: ${text}`);
  });

  await step("Library: a PDF from Files appears; reading progress is saved", async () => {
    await page.evaluate(`fetch("/api/v1/files?folder=books&name=Dune.pdf", {
      method: "POST", headers: { "Content-Type": "application/pdf" }, body: "%PDF-1.4 e2e",
    }).then((r) => { if (!r.ok) throw new Error("upload " + r.status); })`);
    await page.hash("/library");
    await page.waitForText("Dune");
    await page.click("progress");
    await page.fill("Current page", "50");
    await page.fill("Total pages", "200");
    await page.click("save");
    await page.waitForText("p. 50 of 200");
    await page.waitForText("CURRENTLY READING");
    const lib = await page.evaluate(`fetch("/api/v1/library").then((r) => r.json())`);
    const item = lib.items.find((i) => i.file.name === "Dune.pdf");
    if (item?.progress?.percent !== 25 || item.progress.status !== "reading") throw new Error(`progress: ${JSON.stringify(item)}`);
    await shot("library");
  });

  await step("Library: an ePub opens in the reader, chapters turn, and progress is saved", async () => {
    const epub = storedZip({
      mimetype: "application/epub+zip",
      "META-INF/container.xml": `<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>`,
      "book.opf": `<package><metadata><dc:title>Tiny Tale</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
      "a.xhtml": `<html><body><h1>Chapter one text</h1><script>window.parent.pwned = true</script></body></html>`,
      "b.xhtml": `<html><body><p>Chapter two text</p></body></html>`,
    });
    const id = await page.evaluate(`fetch("/api/v1/files?folder=books&name=Tiny.epub", { method: "POST", headers: { "Content-Type": "application/epub+zip", Origin: location.origin }, body: Uint8Array.from(atob("${epub.toString("base64")}"), (c) => c.charCodeAt(0)) }).then((r) => r.json()).then((f) => f.id)`);
    if (!id) throw new Error("ePub upload failed");
    await page.hash("/home"); // remount Library so it loads the new file
    await page.hash("/library");
    await page.waitForText("Tiny");
    await page.click("read");
    await page.waitForText("Chapter 1 of 2");
    const srcdoc = () => page.evaluate(`document.querySelector("iframe")?.getAttribute("srcdoc") ?? ""`);
    const first = await srcdoc();
    if (!first.includes("Chapter one text") || /<script/i.test(first)) throw new Error(`chapter 1: ${first.slice(0, 200)}`);
    if (await page.evaluate(`document.querySelector("iframe").getAttribute("sandbox")`) !== "") throw new Error("reader iframe must be fully sandboxed");
    await page.click("Next chapter");
    await page.waitForText("Chapter 2 of 2");
    if (!(await srcdoc()).includes("Chapter two text")) throw new Error("chapter 2 not shown");
    await waitFor("progress saved", async () => {
      const lib = await page.evaluate(`fetch("/api/v1/library").then((r) => r.json())`);
      const p = lib.items.find((i) => i.file.id === id)?.progress;
      return p && p.current_page === 2 && p.total_pages === 2 && p.percent === 100;
    });
    if (await page.evaluate(`window.pwned === true`)) throw new Error("ePub script ran");
    await page.click("Close the reader");

    // Offline: a saved book opens from the device; progress queues and syncs.
    await page.click("Save “Tiny” for offline");
    await page.waitForText("saved offline");
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.waitForText("books saved on this device can be read");
    await page.click("read");
    await page.waitForText("Chapter 2 of 2"); // resumes where it was left
    await page.click("Previous chapter");
    await page.waitForText("Chapter 1 of 2");
    await page.waitForText("1 pending");
    await net(false);
    await waitFor("offline progress synced", async () => {
      const lib = await page.evaluate(`fetch("/api/v1/library").then((r) => r.json())`);
      // Finished books stay on their last page server-side; the position moves.
      return lib.items.find((i) => i.file.id === id)?.progress?.position === "epub:a.xhtml";
    }, 30_000);
    await page.click("Close the reader");
    await page.click("Remove “Tiny” from this device");
    await page.evaluate(`fetch("/api/v1/files/${id}", { method: "DELETE", headers: { Origin: location.origin } })`);
  });

  await step("Tasks: quick add, subtask, complete, filters", async () => {
    await page.hash("/tasks");
    await page.waitForText("Add a task");
    await page.fill("New task", "Write the quarterly report");
    await page.click("add");
    await page.waitForText("Write the quarterly report");
    await page.click("Write the quarterly report");
    await page.fill("New subtask", "Gather numbers");
    await page.evaluate(`document.querySelector('input[aria-label="New subtask"]').form.requestSubmit()`);
    await page.waitForText("0/1 subtasks");
    await page.click("Complete “Gather numbers”");
    await page.waitForText("1/1 subtasks");
    await shot("tasks-desktop");
    await shot("tasks-phone", { width: 390, height: 844 });
    await page.click("Complete “Write the quarterly report”");
    await page.waitForText("Nothing open");
    await page.click("Done");
    await page.waitForText("Write the quarterly report");
    // Persisted server-side, not just in UI state.
    const tasks = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
    const parent = tasks.tasks.find((t) => t.title === "Write the quarterly report");
    if (!parent || parent.status !== "done" || !tasks.tasks.some((t) => t.parent_id === parent.id && t.status === "done")) {
      throw new Error(`server state: ${JSON.stringify(tasks)}`);
    }
  });

  await step("Tasks plan: an estimate saves; 'suggest' fills the free minutes with reasons (D-041)", async () => {
    await page.hash("/tasks");
    // The previous step left the "Done" filter and a task open.
    await page.click("Close task details");
    await page.evaluate(`[...document.querySelectorAll("[role=tab]")].find((t) => t.innerText.trim().toLowerCase() === "open").click()`);
    await page.waitForText("Nothing open");
    await page.fill("New task", "Plan e2e quick");
    await page.click("add");
    await page.waitForText("Plan e2e quick");
    await page.click("Plan e2e quick");
    await page.fill("estimate (minutes)", "15");
    await page.evaluate(`document.querySelector('input[placeholder="e.g. 30"]').dispatchEvent(new FocusEvent("focusout", { bubbles: true }))`);
    for (let i = 0; ; i++) {
      const all = await page.evaluate(`fetch("/api/v1/tasks?status=open").then((r) => r.json())`);
      if (all.tasks.some((t) => t.title === "Plan e2e quick" && t.estimate_minutes === 15)) break;
      if (i > 50) throw new Error(`estimate not saved: ${JSON.stringify(all)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    await page.click("Close task details");
    await page.fill("minutes free", "20");
    await page.click("suggest");
    await page.waitForText("1. Plan e2e quick");
    await page.waitForText("15 min of 20 min planned");
    await shot("tasks-plan");
    await page.click("Complete “Plan e2e quick”");
  });

  await step("Categories (D-049): manage, assign in task details, create inline, filter, group, delete keeps the task", async () => {
    const listing = () => page.evaluate(`fetch("/api/v1/categories").then((r) => r.json())`);
    const until = async (what, ok) => {
      for (let i = 0; ; i++) {
        const l = await listing();
        if (ok(l)) return l;
        if (i > 50) throw new Error(`${what}: ${JSON.stringify(l)}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    const selectCategory = (value) =>
      page.evaluate(`(() => {
        const el = document.querySelector('select[aria-label="Category filter"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    await page.hash("/tasks");
    await page.fill("New task", "Essay draft");
    await page.click("add");
    await page.waitForText("Essay draft");
    await page.click("categories");
    await page.waitForText("No categories yet");
    await page.fill("New category name", "School");
    await page.evaluate(`document.querySelector('input[aria-label="New category name"]').form.requestSubmit()`);
    await until("created", (l) => l.categories.some((c) => c.name === "School"));
    await shot("categories-manage");
    await page.click("Close categories");

    await page.click("Essay draft");
    await page.click("School");
    await until("assigned", (l) => l.tasks.length === 1);
    await page.fill("New category", "Important");
    await page.evaluate(`document.querySelector('input[aria-label="New category"]').form.requestSubmit()`);
    const both = await until("created inline and assigned", (l) => l.tasks.length === 2 && l.categories.length === 2);
    const essay = both.tasks[0].task_id;
    await shot("categories-task");
    await page.click("Close task details");

    await selectCategory("none");
    await page.waitForText("Nothing open");
    await selectCategory(both.categories.find((c) => c.name === "School").id);
    await page.waitForText("Essay draft");
    await selectCategory("");
    await page.click("group");
    await waitFor("grouped", () => page.evaluate(`document.body.innerText.split("Essay draft").length === 3`));
    await page.click("ungroup");

    await page.click("categories");
    await page.click("Delete School");
    await page.click("Confirm delete School");
    await until("deleted", (l) => l.categories.length === 1 && l.tasks.length === 1);
    const task = await page.evaluate(`fetch("/api/v1/tasks/${essay}").then((r) => r.status)`);
    if (task !== 200) throw new Error(`task gone after deleting its category: ${task}`);
    await page.click("Close categories");
    const left = await listing();
    await page.evaluate(`fetch("/api/v1/categories/${left.categories[0].id}", { method: "DELETE", headers: { Origin: location.origin } })`);
    await page.evaluate(`fetch("/api/v1/tasks/${essay}", { method: "DELETE", headers: { Origin: location.origin } })`);
  });

  await step("Links: link a note to a task via the picker, follow the deep link, see the back-link", async () => {
    await page.hash("/notes");
    await page.click("Meeting notes");
    await page.waitForText("Nothing linked yet");
    await page.click("+ link");
    await page.fill("Link to", "quarterly");
    await page.click("Write the quarterly report");
    await waitFor("link saved", () =>
      page.evaluate(`[...document.querySelectorAll("a")].some((a) => a.innerText === "Write the quarterly report")`),
    );
    await page.evaluate(`[...document.querySelectorAll("a")].find((a) => a.innerText === "Write the quarterly report").click()`);
    await waitFor("task detail via deep link", () =>
      page.evaluate(`[...document.querySelectorAll("input")].some((i) => i.value === "Write the quarterly report")`),
    );
    await page.waitForText("Meeting notes");
  });

  await step("Offline edits: a task, an inbox capture, and a project made offline are queued, then synced", async () => {
    await page.hash("/tasks");
    await waitFor("tasks loaded", () => page.evaluate(`!!document.querySelector('input[aria-label="New task"]')`));
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.waitForText("changes are saved on this device");
    await page.fill("New task", "Written offline");
    await page.click("add");
    await page.waitForText("Written offline");
    await page.waitForText("1 pending");
    await page.hash("/inbox");
    await page.waitForText("captures and sorting are saved on this device");
    await page.fill("Capture to inbox", "Idea from the train");
    await page.click("capture");
    await page.waitForText("Idea from the train");
    await page.waitForText("2 pending");
    await page.hash("/projects");
    await page.waitForText("changes are saved on this device");
    await page.fill("New project", "Planned offline");
    await page.click("create");
    await page.waitForText("Planned offline");
    await page.waitForText("3 pending");
    // Notes and journal: edits stay on the device as one coalesced save per document.
    await page.hash("/notes");
    await page.click("Meeting notes");
    await page.fill("Note body", "Meeting notes\nAgenda: launch plan\nAdded offline");
    await page.waitForText("saved on this device");
    await page.hash("/journal");
    await page.fill("Journal entry", "Walked by the river. Rain on the way back.");
    await page.waitForText("saved on this device");
    await page.fill("Journal entry", "Walked by the river. Rain on the way back, then sun.");
    await waitFor("journal edit queued", async () => (await page.text()).includes("5 pending") && (await page.text()).includes("saved on this device"));
    // Meanwhile another device changes today's entry.
    const { cookies } = await page.send("Network.getCookies", { urls: [server.origin] });
    const elsewhere = await fetch(`${server.origin}/api/v1/journal/${localToday()}`, {
      method: "PUT",
      headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "), origin: server.origin, "content-type": "application/json" },
      body: JSON.stringify({ body: "Written on my phone" }),
    });
    if (!elsewhere.ok) throw new Error(`edit from elsewhere → ${elsewhere.status}`);
    await net(false);
    // The sync chip reads "N pending" while queued and "syncing…" while replaying.
    await waitFor("synced", async () => !/pending|syncing…/i.test(await page.text()), 30_000);
    const tasks = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
    if (!tasks.tasks.some((t) => t.title === "Written offline")) throw new Error("offline task not on server");
    const inbox = await page.evaluate(`fetch("/api/v1/inbox").then((r) => r.json())`);
    if (!inbox.items.some((i) => i.text === "Idea from the train")) throw new Error("offline capture not on server");
    const projects = await page.evaluate(`fetch("/api/v1/projects").then((r) => r.json())`);
    const planned = projects.projects.find((p) => p.name === "Planned offline");
    if (!planned) throw new Error("offline project not on server");
    const notes = await page.evaluate(`fetch("/api/v1/notes").then((r) => r.json())`);
    if (!notes.notes.some((n) => n.excerpt.includes("Added offline"))) throw new Error("offline note edit not on server");

    // The journal edit conflicted: the open editor offers both versions; keep mine.
    await page.waitForText("conflicts with a change made elsewhere");
    await page.waitForText("changed on another device");
    await page.click("keep mine");
    await waitFor("conflict resolved", async () => !(await page.text()).includes("changed on another device"));
    const day = await page.evaluate(`fetch("/api/v1/journal/${localToday()}").then((r) => r.json())`);
    if (day.body !== "Walked by the river. Rain on the way back, then sun.") throw new Error(`journal after keep mine: ${day.body}`);
    await page.click("dismiss");

    // Leave the inbox and projects empty for later steps.
    await page.hash("/projects");
    await page.click("Planned offline");
    await page.click("delete");
    await page.click("confirm delete");
    await waitFor("project deleted", async () => !(await page.text()).includes("Planned offline"));
    await page.evaluate(`fetch("/api/v1/inbox").then((r) => r.json()).then((b) => Promise.all(b.items.map((i) => fetch("/api/v1/inbox/" + i.id, { method: "DELETE", headers: { Origin: location.origin } }))))`);
  });

  await step("Journal offline: delete a day, write it again, and both sync in order (D-035)", async () => {
    const yesterday = await page.evaluate(`(() => { const d = new Date(); d.setDate(d.getDate() - 1); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); })()`);
    const serverDay = () => page.evaluate(`fetch("/api/v1/journal/${yesterday}").then((r) => (r.ok ? r.json() : null))`);
    await page.hash("/journal");
    await page.click("Previous day");
    await page.fill("Journal entry", "Yesterday, first version");
    await waitFor("first version saved", async () => (await serverDay())?.body === "Yesterday, first version");
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.click("delete entry");
    await page.click("confirm delete");
    await page.waitForText("1 pending");
    await waitFor("day emptied", () => page.evaluate(`document.querySelector('textarea[aria-label="Journal entry"]')?.value === ""`));
    await page.fill("Journal entry", "Yesterday, rewritten");
    await page.waitForText("2 pending");
    await net(false);
    await waitFor("synced", async () => !/pending|syncing…/i.test(await page.text()), 30_000);
    const day = await serverDay();
    if (day?.body !== "Yesterday, rewritten") throw new Error(`after sync: ${JSON.stringify(day)}`);
    await page.evaluate(`fetch("/api/v1/journal/${yesterday}", { method: "DELETE", headers: { Origin: location.origin } })`);
  });

  await step("Inbox offline: capture and sort into a task without a connection, then it syncs in order (D-036)", async () => {
    await page.hash("/inbox");
    // Wait for the server's (empty) inbox: the cached copy can still list items deleted by API calls above.
    await page.waitForText("Inbox zero");
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.waitForText("captures and sorting are saved on this device");
    await page.fill("Capture to inbox", "Buy stamps offline");
    await page.click("capture");
    await page.waitForText("Buy stamps offline");
    await page.click("→ task");
    await page.waitForText("It becomes a task when you reconnect.");
    await page.waitForText("2 pending");
    await net(false);
    await waitFor("synced", async () => !/pending|syncing…/i.test(await page.text()), 30_000);
    const tasks = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
    const made = tasks.tasks.find((t) => t.title === "Buy stamps offline");
    if (!made) throw new Error("triaged task not on server");
    const inbox = await page.evaluate(`fetch("/api/v1/inbox").then((r) => r.json())`);
    if (inbox.items.some((i) => i.text === "Buy stamps offline")) throw new Error("item still in the inbox");
    await page.evaluate(`fetch("/api/v1/tasks/${made.id}", { method: "DELETE", headers: { Origin: location.origin } })`);
  });

  await step("Links offline: unlink and relink without a connection; both replay in order (D-037)", async () => {
    const notes = await page.evaluate(`fetch("/api/v1/notes").then((r) => r.json())`);
    const meeting = notes.notes.find((n) => n.title === "Meeting notes");
    const serverLinks = () => page.evaluate(`fetch("/api/v1/links?kind=note&id=${meeting.id}").then((r) => r.json()).then((b) => b.links)`);
    if (!(await serverLinks()).some((l) => l.title === "Write the quarterly report")) throw new Error("expected the link from the Links step");
    await page.hash("/notes");
    await page.click("Meeting notes");
    await waitFor("links listed", () => page.evaluate(`[...document.querySelectorAll("a")].some((a) => a.innerText === "Write the quarterly report")`));
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.click("Unlink “Write the quarterly report”");
    await page.waitForText("1 pending");
    await page.click("+ link");
    await page.fill("Link to", "quarterly");
    await page.click("Write the quarterly report"); // offered from the copy on this device
    await page.waitForText("2 pending");
    await waitFor("relinked locally", () => page.evaluate(`[...document.querySelectorAll("a")].some((a) => a.innerText === "Write the quarterly report")`));
    await net(false);
    await waitFor("synced", async () => !/pending|syncing…/i.test(await page.text()), 30_000);
    const after = await serverLinks();
    if (after.filter((l) => l.title === "Write the quarterly report").length !== 1) throw new Error(`links after sync: ${JSON.stringify(after)}`);
  });

  await step("Reminders (D-049): quick add, repeat, checklist, snooze, complete a series, list, delete and restore, Home widget, offline add", async () => {
    const reminders = () => page.evaluate(`fetch("/api/v1/reminders").then((r) => r.json())`);
    const until = async (what, ok) => {
      for (let i = 0; ; i++) {
        const l = await reminders();
        const found = ok(l);
        if (found) return found;
        if (i > 50) throw new Error(`${what}: ${JSON.stringify(l)}`);
        await new Promise((r) => setTimeout(r, 200));
      }
    };
    const choose = (label, value) =>
      waitFor(`select "${label}"`, () => page.evaluate(`(() => {
        const el = document.querySelector('select[aria-label="${label}"]');
        if (!el || el.disabled) return false;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`));
    const submit = (label) => page.evaluate(`document.querySelector('input[aria-label="${label}"]').form.requestSubmit()`);
    const button = (text) =>
      page.evaluate(`[...document.querySelectorAll("button")].find((b) => !b.disabled && b.innerText.trim().toLowerCase() === ${JSON.stringify(text)}).click()`);
    const today = localToday();
    const tomorrow = new Date(`${today}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const next = tomorrow.toISOString().slice(0, 10);

    await page.hash("/reminders");
    await page.waitForText("Nothing due today.");
    await page.fill("New reminder", "Submit assignment");
    await page.fill("New reminder time", "20:00");
    await submit("New reminder");
    let r = await until("created", (l) => l.find((x) => x.title === "Submit assignment"));
    if (r.due_date !== today || r.due_time !== "20:00" || r.alerts.length !== 1) throw new Error(`created: ${JSON.stringify(r)}`);
    await page.waitForText("Submit assignment");

    await page.click("Submit assignment");
    await choose("Repeat", "daily");
    await until("repeats", (l) => l.find((x) => x.id === r.id && x.recurrence?.freq === "daily"));
    await page.fill("New checklist item", "Proofread");
    await submit("New checklist item");
    await until("checklist", (l) => l.find((x) => x.id === r.id && x.checklist.length === 1));
    await shot("reminders-detail");

    await page.click("Snooze “Submit assignment”");
    await page.click("1 hour");
    await until("snoozed", (l) => l.find((x) => x.id === r.id && x.snoozed_until > Date.now()));
    await page.waitForText("snoozed until");

    // Completing a daily series moves it on to tomorrow (out of Today).
    await page.click("Complete “Submit assignment”");
    r = await until("advanced", (l) => l.find((x) => x.id === r.id && x.due_date === next && x.completed_at === null && x.snoozed_until === null));
    await page.waitForText("Nothing due today.");
    await shot("reminders-phone", { width: 390, height: 844 });

    await page.click("lists");
    await page.fill("New list", "School");
    await submit("New list");
    const listing = () => page.evaluate(`fetch("/api/v1/reminder-lists").then((r) => r.json())`);
    await waitFor("list created", async () => (await listing()).length === 1);
    const lists = await listing();
    await page.click("lists");

    // The details stay open across views.
    await page.click("scheduled");
    await page.waitForText("Tomorrow 20:00");
    await choose("List", lists[0].id);
    await until("in list", (l) => l.find((x) => x.id === r.id && x.list_id === lists[0].id));
    await button("delete");
    await until("soft deleted", (l) => l.find((x) => x.id === r.id && x.deleted_at !== null));
    await page.click("deleted");
    await page.click("Restore “Submit assignment”");
    await until("restored", (l) => l.find((x) => x.id === r.id && x.deleted_at === null));

    await page.hash("/");
    await page.waitForText("reminders →");
    await page.waitForText("Submit assignment");

    // Offline: made on this device, then synced.
    await page.hash("/reminders");
    await waitFor("reminders loaded", () => page.evaluate(`!!document.querySelector('input[aria-label="New reminder"]:not([disabled])')`));
    await page.send("Network.enable", {});
    const net = (offline) => page.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await net(true);
    await waitFor("browser offline", () => page.evaluate("!navigator.onLine"));
    await page.waitForText("Notifications need the server");
    await page.fill("New reminder", "Call the dentist");
    await submit("New reminder");
    await page.waitForText("Call the dentist");
    await page.waitForText("1 pending");
    await net(false);
    await waitFor("synced", async () => !/pending|syncing…/i.test(await page.text()), 30_000);
    const dentist = await until("offline reminder on server", (l) => l.find((x) => x.title === "Call the dentist"));

    // Leave nothing behind: a second DELETE purges.
    for (const id of [r.id, r.id, dentist.id, dentist.id]) await page.evaluate(`fetch("/api/v1/reminders/${id}", { method: "DELETE", headers: { Origin: location.origin } })`);
    await page.evaluate(`fetch("/api/v1/reminder-lists/${lists[0].id}", { method: "DELETE", headers: { Origin: location.origin } })`);
    const left = await reminders();
    if (left.length !== 0) throw new Error(`left behind: ${JSON.stringify(left)}`);
  });

  await step("Habits: add one, check off today, streak shows and reaches the server", async () => {
    await page.hash("/habits");
    await page.waitForText("No habits yet");
    await page.fill("New habit", "Stretch");
    await page.click("add");
    await page.waitForText("Every day · no streak yet");
    await page.click("(today)");
    await page.waitForText("1-day streak");
    await page.waitForText("1/1 TODAY"); // panel titles are uppercased by CSS
    await page.waitForText("All done for today.");
    // The grid counts only days since the habit began: today, done.
    await waitFor("grid summary", () => page.evaluate(`!!document.querySelector('[role="img"][aria-label="Stretch, last 20 weeks: 1 of 1 scheduled days done"]')`));
    const today = localToday();
    const list = await page.evaluate(`fetch("/api/v1/habits?today=${today}").then((r) => r.json())`);
    if (!list.habits.some((h) => h.name === "Stretch" && h.checkins.includes(today) && h.streak === 1)) throw new Error(`server habits: ${JSON.stringify(list)}`);
    await shot("habits");
  });

  await step("Planner (D-047): suggest and schedule a session, drag it, undo, add an event, cancel one occurrence, quick-add a task, switch views", async () => {
    const today = localToday();
    const api = (method, path, body) =>
      page.evaluate(`fetch(${JSON.stringify(path)}, { method: "${method}", headers: { "Content-Type": "application/json", Origin: location.origin }${body ? `, body: ${JSON.stringify(JSON.stringify(body))}` : ""} }).then((r) => r.status === 204 ? null : r.json())`);
    const plus = (n) => {
      const [y, m, d] = today.split("-").map(Number);
      const t = new Date(y, m - 1, d + n);
      return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    };
    const task = await api("POST", "/api/v1/tasks", { title: "Write the report", estimate_minutes: 120, due_date: plus(7) });
    const series = await api("POST", "/api/v1/events", { title: "Weekly sync", start_date: today, start_time: "07:00", end_time: "07:30", repeat: "weekly" });

    // The Unscheduled panel starts closed on narrow screens.
    const openInbox = async () => {
      await waitFor("calendar toolbar", () => page.evaluate(`!!document.querySelector('[aria-label="Calendar view"]')`));
      // Return a boolean: an open panel is a DOM node, which CDP can't return by value.
      await page.evaluate(`!!document.querySelector('aside[aria-label^="unscheduled"]') || ([...document.querySelectorAll("button")].find((b) => /^unscheduled/i.test(b.innerText.trim()))?.click(), true)`);
    };
    await page.hash("/calendar?view=week");
    await page.reload();
    console.log(`       (viewport ${await page.evaluate("innerWidth")} px)`);
    await openInbox();
    await page.waitForText("Write the report");
    await page.waitForText("not enough time before it's due"); // 0 of 2 h scheduled
    // Suggestions: deterministic free slots, nothing scheduled until one is chosen.
    await page.click("Suggest times");
    await page.waitForText("Nothing is scheduled until you choose");
    await waitFor("a suggestion", () => page.evaluate(`!!document.querySelector('[aria-label^="Schedule "]')`));
    if ((await api("GET", "/api/v1/blocks")).blocks.length !== 0) throw new Error("a suggestion scheduled itself");
    await page.evaluate(`document.querySelector('[aria-label^="Schedule "]').click()`);
    await page.waitForText("Scheduled a session");
    let placed;
    await waitFor("session saved", async () => {
      const b = (await api("GET", "/api/v1/blocks")).blocks;
      placed = b.length === 1 && b[0].task_id === task.id ? b[0] : undefined;
      return placed;
    });
    if (placed.timezone === null) throw new Error("session saved without a time zone");

    // Drag it an hour later on the week grid (48 px per hour), then undo.
    await page.hash(`/calendar?view=week&date=${placed.date}`);
    let box;
    await waitFor("session on the grid", async () =>
      (box = await page.evaluate(`(() => {
        const el = document.querySelector('[role=button][aria-label^="Write the report"]');
        if (!el) return false;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        const at = { x: r.left + r.width / 2, y: r.top + Math.min(8, r.height / 2) };
        // Below 1024 px the Unscheduled panel is a sheet over the grid: close
        // it rather than press on the panel (it covers later weekdays).
        if (!el.contains(document.elementFromPoint(at.x, at.y))) {
          document.querySelector('button[aria-label="Close panel"]')?.click();
          return false;
        }
        return at;
      })()`)),
    ).catch(async (e) => {
      const seen = await page.evaluate(`(() => {
        const el = document.querySelector('[role=button][aria-label^="Write the report"]');
        if (!el) return "no session element";
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(8, r.height / 2));
        return JSON.stringify({ rect: [r.left, r.top, r.width, r.height], hit: hit ? hit.tagName + " " + (hit.getAttribute("aria-label") ?? hit.className).slice(0, 80) : null, panels: document.querySelectorAll('button[aria-label="Close panel"]').length });
      })()`);
      throw new Error(`${e.message}: ${seen}`);
    });
    const mouse = (type, y) => page.send("Input.dispatchMouseEvent", { type, x: box.x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    await mouse("mousePressed", box.y);
    for (let i = 1; i <= 6; i++) await mouse("mouseMoved", box.y + i * 8);
    await mouse("mouseReleased", box.y + 48);
    const later = (t) => `${String(Number(t.slice(0, 2)) + 1).padStart(2, "0")}${t.slice(2)}`;
    await waitFor("moved an hour later", async () => (await api("GET", "/api/v1/blocks")).blocks[0].start_time === later(placed.start_time)).catch(async (e) => {
      throw new Error(`${e.message}: placed ${JSON.stringify(placed)}, grabbed at ${JSON.stringify(box)}, now ${JSON.stringify((await api("GET", "/api/v1/blocks")).blocks)}`);
    });
    await page.waitForText("Moved “Write the report”");
    await page.click("Undo");
    await waitFor("undone", async () => (await api("GET", "/api/v1/blocks")).blocks[0].start_time === placed.start_time);

    // A new event from the toolbar: a fixed commitment in this device's zone.
    await page.click("+ new");
    await page.fill("Event title", "Dentist");
    await page.click("add event");
    await page.waitForText("Added “Dentist”");
    let dentist;
    await waitFor("event saved", async () => (dentist = (await api("GET", "/api/v1/events")).events.find((e) => e.title === "Dentist")));
    if (!dentist.fixed || !dentist.timezone) throw new Error(`event: ${JSON.stringify(dentist)}`);

    // Month view: cancel just today's occurrence of the repeating event.
    await page.hash(`/calendar?view=month&date=${today}`);
    await waitFor("month grid", () => page.evaluate(`!!document.querySelector('[aria-label="Month"]')`));
    await page.click("Weekly sync");
    await page.click("cancel this one");
    await page.click("confirm delete");
    await waitFor("occurrence skipped", async () => (await api("GET", "/api/v1/events")).events.find((e) => e.id === series.id)?.skip_dates?.includes(today));

    // Day view: the summary, and the grid at phone width.
    await page.hash(`/calendar?view=day&date=${placed.date}`);
    await page.waitForText("PLANNED WORK");
    await shot("planner-day");
    await shot("planner-day-phone", { width: 390, height: 844 });

    // Quick capture from the header: it shows up in Unscheduled at once.
    await page.click("Quick add task");
    await page.fill("Task title", "Captured fast");
    await page.click("add task");
    await page.hash("/calendar?view=week");
    await openInbox();
    await page.waitForText("Captured fast");
    await shot("planner-week");

    // Clean up (deleting a task deletes its sessions).
    const all = (await api("GET", "/api/v1/tasks?status=all")).tasks.filter((t) => ["Write the report", "Captured fast"].includes(t.title));
    for (const t of all) await api("DELETE", `/api/v1/tasks/${t.id}`);
    for (const e of (await api("GET", "/api/v1/events")).events) await api("DELETE", `/api/v1/events/${e.id}`);
    if ((await api("GET", "/api/v1/blocks")).blocks.length) throw new Error("sessions left after deleting their task");
  });

  await step("Calendar split view (D-050): tasks by due date beside the calendar, remembered on this device, complete from the pane", async () => {
    const today = localToday();
    const created = await page.evaluate(
      `fetch("/api/v1/tasks", { method: "POST", headers: { "Content-Type": "application/json", Origin: location.origin }, body: JSON.stringify({ title: "Split pane task", due_date: "${today}" }) }).then((r) => r.json())`,
    );
    // The split view is for wide screens (lg and up).
    const desktop = () => page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await desktop();
    try {
      await page.hash("/calendar");
      await page.reload(); // load the task created above
      await page.click("Split with tasks");
      await page.waitForText("Split pane task");
      await page.waitForText("Due today");
      await page.waitForText("No time planned");
      await page.reload();
      await waitFor("split kept after reload", () => page.evaluate(`!!document.querySelector('section[aria-label="Tasks beside the calendar"]')`));
      await shot("calendar-split", { width: 1440, height: 900 });
      await desktop(); // shot() clears the override
      await page.click("Complete “Split pane task”");
      await waitFor("task left the pane", () => page.evaluate(`!document.querySelector('section[aria-label="Tasks beside the calendar"]').textContent.includes("Split pane task")`));
      const id = created.task?.id ?? created.id;
      const t = (await page.evaluate(`fetch("/api/v1/tasks?status=all").then((r) => r.json())`)).tasks.find((x) => x.id === id);
      if (t?.status !== "done") throw new Error(`split pane completion: ${JSON.stringify(t)}`);
      await page.click("Split with tasks");
      await waitFor("split off", () => page.evaluate(`!document.querySelector('section[aria-label="Tasks beside the calendar"]')`));
      await page.evaluate(`fetch("/api/v1/tasks/${id}", { method: "DELETE", headers: { Origin: location.origin } })`);
    } finally {
      await page.send("Emulation.clearDeviceMetricsOverride", {});
    }
  });

  await step("Dashboard: widgets show today's habit, layout changes persist across reloads", async () => {
    await page.hash("/home");
    await page.waitForText("Stretch"); // habits widget, from the Habits step
    await page.waitForText("Nothing scheduled or due today.");
    // At a glance: one line under the greeting, never empty.
    await waitFor("at-a-glance line", () => page.evaluate(`/^(Now|Next): |due today|overdue|Nothing else scheduled/.test(document.querySelector("main h2")?.nextElementSibling?.textContent ?? "")`));
    await page.click("Customize");
    await page.click("Hide Recent notes");
    await page.click("Move Habits up");
    // Sizes only matter with two columns (md and up).
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    try {
      await page.click("Habits full width");
    } finally {
      await page.send("Emulation.clearDeviceMetricsOverride", {});
    }
    await page.click("Done");
    await waitFor("notes widget hidden", async () => !(await page.text()).toLowerCase().includes("recent notes"));
    // Both edits reach the server, in order (they are sent one at a time).
    await waitFor("server layout", async () => (await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`)).dashboard?.widgets.join() === "capture,today,habits,reminders,budget,music,status,modules");
    await waitFor("server sizes", async () => (await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`)).dashboard?.wide?.join() === "capture,modules,habits");
    await page.reload();
    await page.waitForText("Stretch");
    // The default layout can show until the saved one loads.
    await waitFor("layout kept after reload", async () => {
      const heads = await page.evaluate(`[...document.querySelectorAll("main h2")].map((h) => h.textContent.trim().toLowerCase())`);
      const at = (name) => heads.findIndex((h) => h.startsWith(name));
      return at("recent notes") < 0 && at("habits") >= 0 && at("habits") < at("reminders");
    });
    await shot("dashboard");
    await page.click("Customize");
    await page.click("Reset to default");
    await page.click("Done");
    await page.waitForText("RECENT NOTES");
  });

  await step("Automations: add a rule in JARVIS, it runs when a task is completed, then delete it", async () => {
    await page.hash("/jarvis");
    await page.waitForText("No automations yet.");
    await page.fill("Automation name", "Log wins");
    await page.fill("Automation command", "capture finished {title}");
    await page.click("add automation");
    await page.waitForText("When any task is completed:");
    // Complete a task the way the Tasks screen does (with today's local date).
    const today = localToday();
    await page.evaluate(`(async () => {
      const h = { "content-type": "application/json", Origin: location.origin };
      const t = await (await fetch("/api/v1/tasks", { method: "POST", headers: h, body: JSON.stringify({ title: "Water ferns" }) })).json();
      await fetch("/api/v1/tasks/" + t.id + "?today=${today}", { method: "PATCH", headers: h, body: JSON.stringify({ status: "done" }) });
    })()`);
    const inbox = await page.evaluate(`fetch("/api/v1/inbox").then((r) => r.json())`);
    if (!inbox.items.some((i) => i.text === "finished Water ferns")) throw new Error(`inbox: ${JSON.stringify(inbox)}`);
    await page.reload();
    await page.waitForText("· ok · Captured to your inbox.");
    await shot("automations");
    await page.click("Delete “Log wins”");
    await page.click("confirm delete");
    await page.waitForText("No automations yet.");
    await page.evaluate(`fetch("/api/v1/inbox").then((r) => r.json()).then((b) => Promise.all(b.items.map((i) => fetch("/api/v1/inbox/" + i.id, { method: "DELETE", headers: { Origin: location.origin } }))))`);
  });

  await step("Music: upload a track, play it, save it offline, add it to a playlist", async () => {
    const dir = mkdtempSync(join(tmpdir(), "directory-music-"));
    const file = join(dir, "Tone.wav");
    writeFileSync(file, wav(2));
    await page.hash("/music");
    await page.waitForText("No music yet.");
    await page.setFile('input[aria-label="Upload audio"]', file);
    await page.click("Play “Tone”");
    await waitFor("audio playing", () => page.evaluate(`(() => { const a = document.querySelector("audio"); return !!a && a.currentTime > 0 && !a.paused; })()`), 20_000);
    await page.waitForText("1/1");
    await page.click("Pause");
    await page.click("Save “Tone” for offline");
    await page.waitForText("saved offline");
    // Saved tracks play from the device (a blob: URL the page CSP must allow).
    await page.click("Close player");
    await page.click("Play “Tone”");
    await waitFor("saved copy playing", () => page.evaluate(`(() => { const a = document.querySelector("audio"); return !!a && a.currentSrc.startsWith("blob:") && a.currentTime > 0 && !a.paused; })()`), 20_000);
    await page.click("Pause");
    await page.fill("New playlist", "Focus");
    await page.click("create");
    await page.waitForText("Empty. Add tracks");
    await page.evaluate(`(() => {
      const s = document.querySelector('select[aria-label="Add “Tone” to a playlist"]');
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      set.call(s, s.options[1].value);
      s.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor("track in playlist", () => page.evaluate(`!!document.querySelector('button[aria-label="Remove “Tone” from the playlist"]')`));
    const lib = await page.evaluate(`fetch("/api/v1/music").then((r) => r.json())`);
    const focus = lib.playlists.find((p) => p.name === "Focus");
    if (!focus || focus.tracks.length !== 1 || lib.tracks[0].name !== "Tone.wav") throw new Error(`music: ${JSON.stringify(lib)}`);
    await shot("music");
    // Crackle is off by default; switching it on enables its intensity and is remembered on this device.
    if (!(await page.evaluate(`document.querySelector('input[aria-label="Crackle intensity"]').disabled`))) throw new Error("crackle intensity enabled while crackle is off");
    await page.evaluate(`[...document.querySelectorAll("label")].find((l) => l.textContent.includes("Record crackle")).querySelector("input").click()`);
    await waitFor("crackle on", () => page.evaluate(`!document.querySelector('input[aria-label="Crackle intensity"]').disabled`));
    await page.reload();
    await waitFor("crackle kept after reload", () => page.evaluate(`!!document.querySelector('input[aria-label="Crackle intensity"]') && !document.querySelector('input[aria-label="Crackle intensity"]').disabled`));
    // The Home mini-player drives the same audio.
    await page.click("Play “Tone”");
    await page.hash("/home");
    await waitFor("mini-player", () => page.evaluate(`!!document.querySelector('main button[aria-label="Previous track"]')`));
    await page.evaluate(`document.querySelector('main button[aria-label="Pause"], main button[aria-label="Play"]').click()`);
    await page.click("Close player");
  });

  await step("Budget (D-050): first account, quick-add an expense, overview totals, CSV import skips the duplicate", async () => {
    await page.hash("/budget");
    await page.waitForText("Nothing connects to a bank");
    await page.fill("Name", "Chequing");
    await page.fill("Opening balance", "1000");
    await page.click("Add account");
    await page.waitForText("Add transaction");
    // Alt+M navigates here; the param opens the form.
    await page.hash("/budget?add=expense");
    await page.fill("Amount", "12.50");
    await page.fill("Payee", "Bakery");
    await page.evaluate(`document.querySelector('form[aria-label="Transaction"] button[type="submit"]').click()`);
    await waitFor("form closed", () => page.evaluate(`!document.querySelector('form[aria-label="Transaction"]')`));
    await page.waitForText("$12.50");
    const today = localToday();
    const dir = mkdtempSync(join(tmpdir(), "directory-budget-"));
    const csv = join(dir, "bank.csv");
    writeFileSync(csv, `Date,Description,Amount
${today},Bakery,-12.50
${today},Cafe,-4.00
`);
    await page.click("Import and export");
    await page.setFile('input[type="file"][accept=".csv,text/csv"]', csv);
    await page.waitForText("duplicate, skipped");
    await page.click("Import 1 row");
    await page.waitForText("1 imported.");
    const b = await page.evaluate(`fetch("/api/v1/budget").then((r) => r.json())`);
    const amounts = b.transactions.map((t) => t.amount).sort((x, y) => x - y);
    if (b.accounts.length !== 1 || b.accounts[0].opening_balance !== 100000 || JSON.stringify(amounts) !== "[400,1250]") throw new Error(`budget: ${JSON.stringify(b)}`);
    await page.click("Overview");
    await page.waitForText("$16.50");
    await shot("budget");
  });

  await step("Restore: an export file adds missing records and reports what it did", async () => {
    const dir = mkdtempSync(join(tmpdir(), "directory-restore-"));
    const file = join(dir, "export.json");
    const note = { id: "5e".repeat(16), title: "", body: "Restored from a file", pinned: false, created_at: 1_700_000_000_000, updated_at: 1_700_000_000_000 };
    writeFileSync(file, JSON.stringify({ format: "directory-export", format_version: 1, notes: [note], files: [{}] }));
    await page.hash("/settings");
    await page.setFile('input[aria-label="Export file to restore"]', file);
    await page.waitForText("This file has 1 notes.");
    await page.waitForText("upload those again in Files");
    await page.click("restore");
    await page.waitForText("Restore finished.");
    await page.waitForText("Notes: 1 added, 0 already here");
    const n = await page.evaluate(`fetch("/api/v1/notes/${note.id}").then((r) => r.json())`);
    if (n.body !== note.body || n.created_at !== note.created_at) throw new Error(`restored note: ${JSON.stringify(n)}`);
    await page.evaluate(`fetch("/api/v1/notes/${note.id}", { method: "DELETE", headers: { Origin: location.origin } })`);
  });

  await step("Notifications (D-049): Settings says honestly that push isn't set up; the service worker has the push handlers", async () => {
    await page.hash("/settings");
    await page.waitForText("Push isn't set up on this server yet");
    await page.waitForText("No device has notifications on.");
    await page.waitForText("Push is best-effort");
    const sw = await page.evaluate(`fetch("/sw.js").then((r) => r.text())`);
    for (const s of ['addEventListener("push"', "notificationclick", "function notificationFor", "/api/v1/notifications/claim"]) {
      if (!sw.includes(s)) throw new Error(`sw.js lacks ${s}`);
    }
    await shot("settings-notifications");
  });

  await step("Accessibility: on every module, controls have accessible names and the page has a heading", async () => {
    const problems = [];
    for (const m of ["home", "ask", "search", "inbox", "tasks", "projects", "calendar", "habits", "notes", "journal", "library", "music", "files", "jarvis", "settings"]) {
      await page.hash(`/${m}`);
      await waitFor(`${m} loaded`, async () => !/Loading/.test(await page.text()), 10_000).catch(() => {});
      for (const p of await audit(page)) problems.push(`${m}: ${p}`);
    }
    if (problems.length) throw new Error(`\n${[...new Set(problems)].join("\n")}`);
    // The audit itself must catch an unnamed control and a missing heading.
    await page.evaluate(`(() => { const b = document.createElement("button"); b.id = "a11y-probe"; document.body.append(b); })()`);
    const caught = await audit(page);
    await page.evaluate(`document.getElementById("a11y-probe").remove()`);
    if (!caught.some((p) => p.includes("a11y-probe"))) throw new Error(`audit missed an unnamed button: ${JSON.stringify(caught)}`);
    // Keyboard: the first Tab reaches "Skip to content", which moves focus to the main region.
    // (Reload so focus navigation starts at the top of the document.)
    await page.reload();
    await page.waitForText("Skip to content");
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const first = await page.evaluate(`document.activeElement?.textContent ?? ""`);
    if (first.trim() !== "Skip to content") throw new Error(`first Tab focused: ${first}`);
    // `text` makes it a real key press, which activates the focused button.
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await waitFor("main focused", () => page.evaluate(`document.activeElement?.tagName === "MAIN"`));
  });

  await step("Errors: a crashing module is contained and recoverable; errors reach Settings › diagnostics", async () => {
    // Make date formatting throw so the Notes list crashes while rendering.
    await page.evaluate(`(() => { window.__fmt = Date.prototype.toLocaleDateString; Date.prototype.toLocaleDateString = () => { throw new Error("e2e boundary probe"); }; })()`);
    await page.hash("/notes");
    await page.waitForText("This screen hit a problem");
    await page.waitForText("e2e boundary probe");
    if (!(await page.text()).includes("Settings")) throw new Error("the shell went down with the module");
    await page.evaluate(`Date.prototype.toLocaleDateString = window.__fmt`);
    await page.click("try again");
    await page.waitForText("Meeting notes"); // the list renders again
    // An unhandled promise rejection is reported too.
    await page.evaluate(`setTimeout(() => Promise.reject(new Error("e2e unhandled probe")), 0)`);
    await page.hash("/settings");
    await waitFor("reports listed", async () => {
      await page.click("refresh");
      const t = await page.text();
      return t.includes("e2e boundary probe") && t.includes("e2e unhandled probe");
    }, 15_000);
    await page.click("clear");
    await page.waitForText("No errors reported.");
  });

  await step("Projects: create, add a task from the project, progress updates", async () => {
    await page.hash("/projects");
    await page.waitForText("No active projects");
    await page.fill("New project", "Garden");
    await page.click("create");
    await page.waitForText("0/0 done");
    await page.click("Garden");
    await page.click("view tasks");
    await page.waitForText("Add a task");
    await page.fill("New task", "Plant tomatoes");
    await page.click("add");
    await page.waitForText("Plant tomatoes");
    await page.click("Complete “Plant tomatoes”");
    await page.hash("/projects");
    await page.waitForText("1/1 done");
    await shot("projects");
  });

  await step("Search: '/' opens search, results are highlighted and open the item", async () => {
    await page.hash("/home");
    await page.evaluate(`document.activeElement?.blur(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "/" }))`);
    await waitFor("search module", () => page.evaluate(`location.hash.startsWith("#/search")`));
    await page.fill("Search", "quarterly");
    await page.waitForText("Write the quarterly report");
    const marked = await page.evaluate(`[...document.querySelectorAll("mark")].map((m) => m.innerText.toLowerCase())`);
    if (!marked.includes("quarterly")) throw new Error(`highlight: ${marked}`);
    await shot("search");
    await page.evaluate(`[...document.querySelectorAll("a")].find((a) => a.innerText.includes("Write the quarterly report")).click()`);
    await waitFor("task opened", () =>
      page.evaluate(`[...document.querySelectorAll("input")].some((i) => i.value === "Write the quarterly report")`),
    );
  });

  await step("JARVIS: command preview, approve, results link to items", async () => {
    await page.hash("/jarvis");
    await page.waitForText("No commands yet");
    await page.fill("Command", "dance wildly");
    await page.click("run");
    await page.waitForText("I don't know how to");
    await page.fill("Command", "add task Plan the offsite due tomorrow; journal started planning the offsite");
    await page.click("run");
    await page.waitForText("Create task “Plan the offsite” due");
    const before = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
    if (before.tasks.some((t) => t.title === "Plan the offsite")) throw new Error("created before approval");
    await shot("jarvis-preview");
    await page.click("approve");
    await page.waitForText("Created task “Plan the offsite”.");
    await page.waitForText("EXECUTED"); // innerText reflects CSS text-transform
    const after = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
    if (!after.tasks.some((t) => t.title === "Plan the offsite" && t.due_date)) throw new Error("task missing after approval");

    // Save it as a preset, then run the preset: it previews again and needs approval.
    await page.click("save as preset");
    await page.fill("Preset name", "Offsite kickoff");
    await page.click("save");
    await page.waitForText("▸ Offsite kickoff");
    await page.click("▸ Offsite kickoff");
    await page.waitForText("PENDING");
    await page.click("cancel");
    await page.waitForText("CANCELLED");
  });

  await step("Reminders × JARVIS, Calendar, Projects (D-049): JARVIS sets a reminder after approval; it shows on the calendar and opens in Reminders; the project lists its reminder", async () => {
    const json = (path, init) => page.evaluate(`fetch(${JSON.stringify(path)}, ${JSON.stringify(init ?? {})}).then((r) => r.json())`);
    await page.hash("/jarvis");
    await page.fill("Command", "remind me to water the garden tomorrow at 9 am");
    await page.click("run");
    await page.waitForText("Remind you: “water the garden”");
    if ((await json("/api/v1/reminders")).some((r) => r.title === "water the garden")) throw new Error("reminder created before approval");
    await page.click("approve");
    await page.waitForText("Reminder “water the garden” set");
    const r = (await json("/api/v1/reminders")).find((x) => x.title === "water the garden");
    if (!r || r.due_time !== "09:00") throw new Error(`jarvis reminder: ${JSON.stringify(r)}`);

    await page.hash(`/calendar?date=${r.due_date}&view=day`);
    await page.waitForText("water the garden");
    await shot("calendar-reminder");
    await page.evaluate(`[...document.querySelectorAll("button, a, [role=button]")].find((b) => b.innerText.includes("water the garden")).click()`);
    await waitFor("reminder opened", () => page.evaluate(`location.hash.startsWith("#/reminders") && location.hash.includes(${JSON.stringify(r.id)})`));

    // M7: another device renames it; this device's rename then clashes. Both
    // versions are kept until the owner picks one.
    await waitFor("details open", () => page.evaluate(`[...document.querySelectorAll("input")].some((i) => i.value === "water the garden")`));
    await page.evaluate(`fetch("/api/v1/reminders/${r.id}", { method: "PATCH", headers: { "Content-Type": "application/json", Origin: location.origin }, body: JSON.stringify({ title: "water the lawn" }) })`);
    await page.evaluate(`[...document.querySelectorAll("input")].find((i) => i.value === "water the garden").focus()`);
    await page.fill("title", "water the roses");
    await page.evaluate("document.activeElement.blur()");
    // The heading is styled uppercase, and innerText follows the style.
    await waitFor("conflict shown", async () => (await page.text()).toLowerCase().includes("sync conflicts · 1"));
    await page.waitForText("water the roses");
    await shot("reminder-conflict");
    if ((await json(`/api/v1/reminders/${r.id}`)).title !== "water the lawn") throw new Error("the other device's title should be kept until the owner chooses");
    await page.click("use this device's");
    await waitFor("mine applied", async () => (await json(`/api/v1/reminders/${r.id}`)).title === "water the roses");
    await waitFor("conflict resolved", async () => !(await page.text()).toLowerCase().includes("sync conflicts"));

    const garden = (await json("/api/v1/projects")).projects?.find?.((p) => p.name === "Garden") ?? (await json("/api/v1/projects")).find?.((p) => p.name === "Garden");
    if (!garden) throw new Error("Garden project missing");
    await page.evaluate(`fetch("/api/v1/reminders", { method: "POST", headers: { "Content-Type": "application/json", Origin: location.origin }, body: JSON.stringify({ title: "Buy seeds", project_id: ${JSON.stringify(garden.id)} }) })`);
    await page.hash("/projects");
    await page.click("Garden");
    await page.waitForText("Buy seeds");
    await shot("project-reminders");
  });

  await step("Ask (phone): full screen, keyboard-dictation fallback, ask, confirm, undo, screen context, cancel over /jarvis/chat (D-044, D-048)", async () => {
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    try {
      await page.hash("/ask");
      await page.waitForText("Changes wait for your confirm");
      // Full screen on a phone: the composer, not the tab bar, sits at the bottom.
      const bottom = await page.evaluate(`(() => { const el = document.elementFromPoint(195, 830); return el?.closest("nav") ? "nav" : el?.closest("form") ? "form" : String(el?.tagName); })()`);
      if (bottom !== "form") throw new Error(`bottom of the screen is ${bottom}, expected the composer`);
      const wide = await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
      if (wide) throw new Error("horizontal scroll at phone width");
      // The site's Permissions-Policy denies the microphone, so recognition is
      // off; the mic opens the keyboard (whose dictation key still works).
      await page.click("Dictate with the keyboard");
      await page.waitForText("Type instead");
      const focused = await page.evaluate(`document.activeElement?.getAttribute("aria-label")`);
      if (focused !== "Message to JARVIS") throw new Error(`focus on ${focused}`);
      await shot("ask-phone", { width: 390, height: 844 });

      await page.fill("Message to JARVIS", "what should I do today");
      await page.click("send");
      await page.waitForText("Top ");

      await page.fill("Message to JARVIS", "add task Ask from the phone due tomorrow");
      await page.click("send");
      await page.waitForText("Create task “Ask from the phone” due");
      await page.waitForText("needs confirm");
      const before = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
      if (before.tasks.some((t) => t.title === "Ask from the phone")) throw new Error("created before confirm");
      // A double tap sends one confirmation (the buttons disable while it runs).
      await page.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.toLowerCase() === "confirm"); b.click(); b.click(); })()`);
      await page.waitForText("Created task “Ask from the phone”");
      await page.waitForText("confirmed");
      const after = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
      const made = after.tasks.filter((t) => t.title === "Ask from the phone");
      if (made.length !== 1 || !made[0].due_date) throw new Error(`expected one dated task, got ${JSON.stringify(made)}`);
      if ((await page.text()).includes("That was already done")) throw new Error("confirm was sent twice");

      // Undo that change from its card: a previewed plan, then a confirm.
      await page.click("undo");
      await page.waitForText("Undo “add task Ask from the phone due tomorrow”");
      await page.click("confirm");
      await waitFor("undone", async () => !(await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`)).tasks.some((t) => t.title === "Ask from the phone"));
      await page.waitForText("undone");

      // "This task" means the task selected on the screen Ask was opened from.
      const focus = await page.evaluate(`fetch("/api/v1/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Focus from Tasks" }) }).then((r) => r.json())`);
      await page.hash(`/tasks?task=${focus.id}`);
      await page.waitForText("Focus from Tasks");
      await page.hash("/ask");
      await page.waitForText("Changes wait for your confirm");
      await page.fill("Message to JARVIS", "complete this task");
      await page.click("send");
      await page.waitForText("Complete task “Focus from Tasks”");
      await page.click("cancel");
      await page.waitForText("Okay, I won't do that.");

      await page.fill("Message to JARVIS", "add task Should not exist");
      await page.click("send");
      await page.waitForText("Create task “Should not exist”");
      await page.click("cancel");
      await page.waitForText("Okay, I won't do that.");
      const final = await page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
      if (final.tasks.some((t) => t.title === "Should not exist")) throw new Error("cancelled task was created");
      await shot("ask-phone-conversation", { width: 390, height: 844 });

      // Without the session cookie, the same request is refused.
      const anon = await page.evaluate(`fetch("/api/v1/jarvis/ask", { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "list tasks" }) }).then((r) => r.status)`);
      if (anon !== 401) throw new Error(`anonymous ask → ${anon}`);
      const anonChat = await page.evaluate(`fetch("/api/v1/jarvis/chat", { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "list tasks", today: "2026-01-01" }) }).then((r) => r.status)`);
      if (anonChat !== 401) throw new Error(`anonymous chat → ${anonChat}`);
    } finally {
      await page.send("Emulation.clearDeviceMetricsOverride", {});
    }
    await page.hash("/settings");
  });

  await step("Paper shell (D-046): phone tab bar with the JARVIS button, Modules launcher, Ctrl+J, Night theme, JARVIS suggests", async () => {
    // Desktop: the hero card is fed by the planner (a real task, not demo text).
    await page.hash("/home");
    await page.waitForText("JARVIS SUGGESTS");
    await waitFor("a suggestion or an empty state", async () => /Start with “|Nothing open\. Nice\./.test(await page.text()));
    await shot("home-desktop");
    // Ctrl+J opens Ask from anywhere.
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true }))`);
    await page.waitForText("Changes wait for your confirm");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    try {
      await page.hash("/home");
      await page.waitForText("JARVIS SUGGESTS");
      const tabs = await page.evaluate(`[...document.querySelectorAll('nav[aria-label="Tabs"] li a')].filter((a) => a.offsetParent).map((a) => a.getAttribute("aria-label") ?? a.innerText.trim().split("\\n").pop())`);
      if (JSON.stringify(tabs) !== JSON.stringify(["Home", "Tasks", "Ask JARVIS", "Calendar", "Modules"])) throw new Error(`tab bar: ${JSON.stringify(tabs)}`);
      const wide = await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
      if (wide) throw new Error("horizontal scroll at phone width");
      await shot("home-phone", { width: 390, height: 844 });
      await page.click("Ask JARVIS");
      await page.waitForText("Changes wait for your confirm");
      await page.hash("/modules");
      await page.waitForText("NEEDS CONNECTION");
      await page.click("Projects");
      await waitFor("Projects from Modules", async () => (await page.evaluate("location.hash")) === "#/projects");
      // The Modules tab stays highlighted for screens that aren't tabs.
      const current = await page.evaluate(`document.querySelector('nav[aria-label="Tabs"] a[aria-current="page"]')?.innerText.trim().split("\\n").pop()`);
      if (current !== "Modules") throw new Error(`current tab: ${current}`);
      await page.hash("/modules");
      await shot("modules-phone", { width: 390, height: 844 });
    } finally {
      await page.send("Emulation.clearDeviceMetricsOverride", {});
    }
    // Night theme: chosen per device in Settings, applied to <html>.
    await page.hash("/settings");
    await page.waitForText("Theme");
    const pick = (v) => page.evaluate(`(() => { const s = document.querySelector('select[aria-label="Theme"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(v)}); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await pick("night");
    if ((await page.evaluate(`document.documentElement.dataset.theme`)) !== "night") throw new Error("night not applied");
    const ground = await page.evaluate(`getComputedStyle(document.body).backgroundColor`);
    if (ground !== "rgb(18, 19, 31)") throw new Error(`night ground ${ground}`);
    await page.hash("/home");
    await page.waitForText("JARVIS SUGGESTS");
    await shot("home-desktop-night");
    await page.evaluate(`localStorage.removeItem("theme"); document.documentElement.removeAttribute("data-theme")`);
    await page.hash("/settings");
  });

  await step("Home Screen launch: the installed iPhone app opens on Ask; tabs, reloads, and chosen routes are kept", async () => {
    const heading = () => page.evaluate(`document.querySelector("h1")?.innerText ?? ""`);
    const fresh = async (path) => {
      await page.evaluate(`sessionStorage.clear()`); // a new launch is a new app session
      await page.navigate("about:blank"); // a full load, even when only the hash differs
      await page.navigate(`${server.origin}${path}`);
    };
    // A browser tab keeps the dashboard.
    await fresh("/");
    await waitFor("Home in a tab", async () => (await heading()).includes("Home"));
    // iOS Home Screen app: navigator.standalone === true.
    const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `Object.defineProperty(Navigator.prototype, "standalone", { get: () => true, configurable: true });`,
    });
    try {
      await fresh("/");
      await page.waitForText("Changes wait for your confirm");
      if ((await page.evaluate("location.hash")) !== "#/ask") throw new Error("launch did not open #/ask");
      // Moving on, then reloading, stays where the user is.
      await page.hash("/tasks");
      await waitFor("Tasks", async () => (await heading()).includes("Tasks"));
      await page.reload();
      await waitFor("Tasks after reload", async () => (await heading()).includes("Tasks"));
      // A launch with a route keeps it.
      await fresh("/#/settings");
      await page.waitForText("Home Screen app opens on");
      const shown = await page.evaluate(`document.querySelector('select[aria-label="Home Screen app opens on"]').value`);
      if (shown !== "ask") throw new Error(`setting shows ${shown}`);
      // Choosing Home on this device turns the redirect off.
      await page.evaluate(`(() => { const s = document.querySelector('select[aria-label="Home Screen app opens on"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "home"); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      if ((await page.evaluate(`localStorage.getItem("launch:module")`)) !== "home") throw new Error("choice not saved");
      await fresh("/");
      await waitFor("Home after choosing Home", async () => (await heading()).includes("Home"));
      if ((await page.evaluate("location.hash")) !== "") throw new Error("redirected despite Home");
    } finally {
      await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      await page.evaluate(`localStorage.removeItem("launch:module")`);
    }
    await page.hash("/settings");
  });

  await step("Settings lists one passkey; device token is shown once", async () => {
    await page.hash("/settings");
    await waitFor("one passkey", async () => (await page.text()).replace(/\s+/g, " ").includes("Passkeys 1"));
    await page.fill("Token name", "E2E device");
    await page.click("create");
    await page.waitForText("won't be shown again");
    await shot("settings");
    await page.click("export my data");
    await new Promise((r) => setTimeout(r, 1000));
    const alert = await page.evaluate(`document.querySelector('[role="alert"]')?.innerText ?? ""`);
    if (alert) throw new Error(`export error: ${alert}`);
    const exported = await page.evaluate(`fetch("/api/v1/export").then((r) => r.json())`);
    if (exported.format !== "directory-export" || !exported.notes.some((n) => n.body.includes("Agenda: launch plan"))) {
      throw new Error("export content");
    }
    const secret = await page.evaluate(`document.querySelector("code.select-all")?.innerText`);
    if (!secret?.startsWith("dir_")) throw new Error(`secret: ${secret}`);
    const r = await fetch(`${server.origin}/api/v1/files?folder=uploads`, { headers: { Authorization: `Bearer ${secret}` } });
    const body = await r.json();
    if (!body.files?.some((f) => f.name === "hello e2e.txt")) throw new Error(`token list: ${JSON.stringify(body)}`);

    // A JARVIS-only token (D-042): Settings shows the Shortcut URL; the token
    // works for /jarvis/ask and nothing else.
    await page.click("done");
    await page.fill("Token name", "E2E Shortcut");
    await page.evaluate(`(() => {
      const el = document.querySelector('select[aria-label="Token access"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, "jarvis");
      el.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await page.click("create");
    await page.waitForText("/api/v1/jarvis/ask");
    const jarvisSecret = await page.evaluate(`document.querySelector("code.select-all")?.innerText`);
    const asked = await fetch(`${server.origin}/api/v1/jarvis/ask`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jarvisSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "list tasks", today: "2026-10-21" }),
    });
    const spoken = await asked.json();
    if (spoken.status !== "executed" || typeof spoken.speech !== "string") throw new Error(`ask: ${JSON.stringify(spoken)}`);
    const refused = await fetch(`${server.origin}/api/v1/files?folder=uploads`, { headers: { Authorization: `Bearer ${jarvisSecret}` } });
    if (refused.status !== 403) throw new Error(`JARVIS-only token on files → ${refused.status}`);
    await page.waitForText("JARVIS only · created");
  });

  await step("Connect an assistant (D-055): /oauth/authorize → consent screen → Allow (read only) → token → Settings lists it → Disconnect", async () => {
    const { createHash, randomBytes } = await import("node:crypto");
    const redirect = `${server.origin}/assistant-callback`;
    const reg = await (
      await fetch(`${server.origin}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "E2E Claude", redirect_uris: [redirect] }) })
    ).json();
    const verifier = randomBytes(32).toString("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", scope: "read write", state: "e2e" });
    await page.navigate(`${server.origin}/oauth/authorize?${q}`);
    await page.waitForText("E2E Claude wants to use Directory");
    await shot("assistant-consent");
    await page.evaluate(`document.querySelector('input[type="checkbox"]').click()`);
    await page.waitForText("leave off for read-only");
    if ((await page.text()).includes("Add and change your tasks")) throw new Error("unticking changes kept the write line");
    await page.click("Allow");
    await waitFor("back at the assistant", async () => (await page.evaluate("location.pathname")) === "/assistant-callback");
    const back = new URL(await page.evaluate("location.href"));
    if (back.searchParams.get("state") !== "e2e") throw new Error(`state: ${back}`);
    const tok = await fetch(`${server.origin}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code"), code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect }).toString(),
    });
    const t = await tok.json();
    if (tok.status !== 200 || t.scope !== "read") throw new Error(`token ${tok.status} ${JSON.stringify(t)}`);
    const mcp = await fetch(`${server.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    if (mcp.status !== 200) throw new Error(`mcp ${mcp.status}`);

    await page.navigate(`${server.origin}/#/settings`);
    await page.waitForText("E2E Claude");
    await page.waitForText("read only · connected");
    await shot("settings-assistants");
    await page.click("Disconnect");
    await page.waitForText("No assistants connected");
    const after = await fetch(`${server.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" }, body: "{}" });
    if (after.status !== 401) throw new Error(`after disconnect → ${after.status}`);
  });

  await step("Settings: JARVIS scheduling preferences save, persist, and reset (D-048)", async () => {
    await page.hash("/settings");
    await page.waitForText("JARVIS SCHEDULING");
    await page.fill("Most session minutes per day", "10");
    await page.waitForText("Daily maximum must be 30 to 960 minutes.");
    await page.fill("Most session minutes per day", "180");
    await page.fill("Break around sessions in minutes", "15");
    await page.click("save jarvis settings");
    await page.waitForText("Saved.");
    const saved = await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`);
    if (saved.jarvis?.max_daily_minutes !== 180 || saved.jarvis?.break_minutes !== 15) throw new Error(`saved: ${JSON.stringify(saved)}`);
    await page.click("use defaults");
    await page.waitForText("JARVIS uses its defaults again.");
    const reset = await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`);
    if (reset.jarvis !== undefined && reset.jarvis !== null) throw new Error(`reset: ${JSON.stringify(reset)}`);
  });

  await step("Partner invite (D-051): the owner makes a link in Settings, a second browser joins with its own passkey, the owner removes them", async () => {
    await page.hash("/settings");
    await page.click("Invite your partner");
    await page.waitForText("Send this link to your partner");
    const link = await page.evaluate(`[...document.querySelectorAll("code")].map((c) => c.innerText).find((t) => t.includes("/#/join?invite=")) ?? ""`);
    if (!link.includes("invite=inv_")) throw new Error(`no invite link shown: ${link}`);
    const second = await launch();
    try {
      await second.page.addVirtualAuthenticator();
      await second.page.navigate(link);
      await second.page.waitForText("Join as a partner");
      await second.page.fill("your name", "Browser Partner");
      await second.page.click("Create passkey and join");
      await waitFor("partner signed in", async () => /Good (morning|afternoon|evening)/.test(await second.page.text()), 15_000);
      await second.page.hash("/settings");
      await second.page.waitForText("Browser Owner manages invites and members");
      const tasks = await second.page.evaluate(`fetch("/api/v1/tasks").then((r) => r.json())`);
      if ((tasks.tasks ?? tasks).length !== 0) throw new Error(`partner sees tasks: ${JSON.stringify(tasks).slice(0, 200)}`);

      // Together (D-052): the owner proposes sharing a task without its notes;
      // the partner accepts and checks it off; the owner's copy is done.
      const made = await page.evaluate(
        `fetch("/api/v1/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Plan the trip", notes: "secret budget" }) }).then((r) => r.json())`,
      );
      await page.hash(`/together?share=task:${made.id}`);
      await page.waitForText("Waiting for you");
      await page.click("Propose sharing");
      await page.waitForText("Sent to Browser Partner to accept");
      await second.page.hash("/together");
      await second.page.waitForText("Share task “Plan the trip”");
      await second.page.click("Accept");
      await second.page.waitForText("Accepted.");
      if ((await second.page.text()).includes("secret budget")) throw new Error("partner sees omitted notes");
      await second.page.evaluate(`document.querySelector('input[aria-label="Check off Plan the trip"]').click()`);
      await second.page.waitForText("Checked off.");
      const mine = await page.evaluate(`fetch("/api/v1/tasks/${made.id}").then((r) => r.json())`);
      if (mine.status !== "done") throw new Error(`owner's task not done: ${JSON.stringify(mine)}`);

      // Shared budget (D-053): a split expense shared without its note; the
      // partner sees what they owe; the owner records the payment.
      const acct = (await page.evaluate(`fetch("/api/v1/budget").then((r) => r.json())`)).accounts[0];
      const spent = await page.evaluate(
        `fetch("/api/v1/budget/transactions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "expense", account_id: "${acct.id}", amount: 2000, split: 1000, date: "${new Date().toISOString().slice(0, 10)}", payee: "Dinner out", note: "private note" }) }).then((r) => r.json())`,
      );
      await page.hash(`/together?share=budget_transaction:${spent.id}`);
      await page.waitForText("Include the note");
      await page.click("Propose sharing");
      await page.waitForText("Sent to Browser Partner to accept");
      await second.page.hash("/home");
      await second.page.hash("/together");
      await second.page.waitForText("Share expense “Dinner out”");
      await second.page.click("Accept");
      await second.page.waitForText("You owe Browser Owner");
      if ((await second.page.text()).includes("private note")) throw new Error("partner sees the omitted note");
      await page.hash("/home");
      await page.hash("/together");
      await page.click("Browser Partner paid me back");
      await page.waitForText("You're even");
      // Together dashboard on Home (D-054): its own layout, saved per partner.
      await page.hash("/home?view=together");
      await page.waitForText("Browser Partner today");
      await page.waitForText("You're even");
      await shot("home-together");
      await page.click("Customize");
      await page.click("Hide Find a time");
      await page.click("Done");
      await waitFor("together layout saved", async () => (await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`)).together?.widgets.join() === "approvals,partner,shared,costs");
      await waitFor("mine untouched", async () => (await page.evaluate(`fetch("/api/v1/preferences").then((r) => r.json())`)).dashboard === undefined);
      await page.hash("/home");
      await page.waitForText("RECENT NOTES");
    } finally {
      await second.close();
    }
    // The owner sees the partner (the panel reloads when Settings mounts), then removes them.
    await page.hash("/home");
    await page.hash("/settings");
    await page.waitForText("Browser Partner");
    await page.click("Remove partner…");
    await page.waitForText("Remove Browser Partner?");
    await page.click("Remove partner");
    await page.waitForText("Browser Partner was removed");
    await page.waitForText("Invite your partner");
  });

  // Design review (D-050): key screens on a phone, a tablet, and a desktop, in
  // light and dark. Only when SCREENSHOT_DIR is set; it checks nothing else.
  if (SHOTS) {
    await step("Design review captures: key screens at 390, 820, and 1440 px in light and dark", async () => {
      const routes = ["home", "tasks", "calendar", "reminders", "habits", "budget", "music", "jarvis", "notes", "settings"];
      const sizes = [
        ["phone", 390, 844, true],
        ["tablet", 820, 1180, true],
        ["desktop", 1440, 900, false],
      ];
      try {
        for (const scheme of ["light", "dark"]) {
          await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
          for (const [size, width, height, mobile] of sizes) {
            await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
            for (const r of routes) {
              await page.hash(`/${r}`);
              await page.reload();
              await waitFor(`${r} rendered`, () => page.evaluate(`!!document.querySelector("main h2, main h1")`));
              await new Promise((res) => setTimeout(res, 400)); // let cached lists settle
              const { data } = await page.send("Page.captureScreenshot", { format: "png" });
              writeFileSync(join(SHOTS, `review-${r}-${size}-${scheme}.png`), Buffer.from(data, "base64"));
            }
          }
        }
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.send("Emulation.setEmulatedMedia", { features: [] });
      }
    });
  }

  await step("sign out and forget this device: asks first, then deletes the browser's copy", async () => {
    const cached = `indexedDB.databases().then((dbs) => dbs.some((d) => d.name === "directory") && new Promise((res) => { const r = indexedDB.open("directory"); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains("kv")) { db.close(); return res(false); } const g = db.transaction("kv").objectStore("kv").get("tasks:last"); g.onsuccess = () => { db.close(); res(g.result !== undefined); }; }; }))`;
    if (!(await page.evaluate(cached))) throw new Error("expected cached tasks before forgetting");
    await page.click("sign out and forget this device");
    await page.waitForText("Delete everything saved in this browser?");
    await page.click("sign out and forget");
    await page.waitForText("Sign in with passkey");
    if (await page.evaluate(cached)) throw new Error("cached tasks survived 'forget this device'");
  });

  await step("passkey sign-in restores the session", async () => {
    await page.click("sign in with passkey");
    // The route is preserved across sign-in: back on Settings.
    await page.waitForText("Signed in as Browser Owner");
    // The session is saved on the device again (the offline relaunch needs it).
    const kv = `indexedDB.databases().then((dbs) => !dbs.some((d) => d.name === "directory") ? {} : new Promise((res) => { const r = indexedDB.open("directory"); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains("kv")) { db.close(); return res({}); } const tx = db.transaction("kv"); const k = tx.objectStore("kv").getAllKeys(); const s = tx.objectStore("kv").get("session:last"); tx.oncomplete = () => { db.close(); res({ keys: k.result, session: s.result }); }; }; }))`;
    await waitFor("session saved on the device", async () => !!(await page.evaluate(kv)).session?.user, 10_000).catch(async () => {
      throw new Error(`kv after sign-in: ${JSON.stringify(await page.evaluate(kv))}`);
    });
    // Rebuild the offline copies the last step relies on.
    await page.hash("/notes");
    await page.click("Meeting notes");
    await waitFor("note body cached", async () => (await page.evaluate(`document.querySelector('textarea[aria-label="Note body"]')?.value ?? ""`)).includes("Agenda: launch plan"));
    await page.hash("/tasks");
    await waitFor("tasks loaded", () => page.evaluate(`!!document.querySelector('input[aria-label="New task"]:not([disabled])')`));
    await page.hash("/files?folder=uploads");
    await page.waitForText("hello e2e.txt");
    await page.hash("/settings"); // the offline step expects to reopen on Settings
  });

  await step("service worker controls the page", async () => {
    await waitFor("service worker", () => page.evaluate("!!navigator.serviceWorker.controller"), 30_000);
  });

  await step("offline: with the server stopped, the app opens from cache with the saved session and cached data", async () => {
    server.stop();
    await waitFor("server down", async () => {
      try {
        await fetch(server.origin);
        return false;
      } catch {
        return true;
      }
    });
    await page.reload();
    await page.waitForText("session saved on this device");
    await page.hash("/notes");
    await page.waitForText("Links need a connection");
    await page.click("Meeting notes");
    await waitFor("cached note body", async () =>
      ((await page.evaluate(`document.querySelector('textarea[aria-label="Note body"]')?.value ?? ""`))).includes("Agenda: launch plan"),
    );
    await page.fill("Note title", "Edited with the server down");
    await page.waitForText("saved on this device");
    // Pinning is saved with the text, so it works offline too (D-034).
    await page.click("pin");
    await waitFor("pinned offline", () => page.evaluate(`[...document.querySelectorAll("button")].some((b) => b.innerText.toLowerCase() === "unpin" && b.getAttribute("aria-pressed") === "true")`));
    await page.waitForText("saved on this device");
    await page.hash("/tasks");
    await page.waitForText("Offline: changes are saved on this device");
    await page.click("All");
    await page.waitForText("Write the quarterly report");
    // Search falls back to what this device has cached.
    await page.hash("/search");
    await page.fill("Search", "quarterly");
    await page.waitForText("showing matches from what this device has saved");
    await page.waitForText("Write the quarterly report");
    await page.fill("Search", "launch plan"); // a note body, cached when the note was opened
    await page.waitForText("Agenda: launch plan");
    // Files: the last listing seen on this device, read-only.
    await page.hash("/files?folder=uploads");
    await page.waitForText("last copy of this folder seen on this device");
    await page.waitForText("hello e2e.txt");
    await page.waitForText("not on this device");
    if (!(await page.evaluate(`[...document.querySelectorAll("button")].find((b) => b.innerText.toLowerCase() === "upload")?.disabled`)))
      throw new Error("upload should be disabled offline");
    await page.hash("/files?folder=never-opened");
    await page.waitForText("hasn't been opened on this device yet");
  });
} catch {
  // reported by step()
} finally {
  await close();
  server.stop();
  if (failures) console.log(`\n--- wrangler output (tail) ---\n${server.logs().split("\n").slice(-30).join("\n")}`);
}

console.log(failures ? `\n${failures} step(s) failed` : "\nall steps passed");
process.exit(failures ? 1 : 0);
