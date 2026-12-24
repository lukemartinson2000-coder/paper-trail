#!/usr/bin/env node
/* Friends & Trips preview. Synthetic sample data only.
 * Covers existing tabs plus cheering, privacy toggles, trip expenses,
 * per-person exclusions, and wrap-up settlement math.
 * Usage: node tools/friends-trips-regression.js [--base URL] [--shots dir]
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const ROOT = path.join(__dirname, "..");
const SHOTS = arg("--shots", "/opt/cursor/artifacts");
const PORT = 10920 + Math.floor(Math.random() * 40);
const SERVE = 8765;
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function book(theme) {
  return {
    tab: "budget", year: 2026, month: 12, theme: theme, statsDoor: "dash",
    plan: "premium", envelopeMode: "remaining",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: {
      "2026-12": {
        year: 2026, month: 12,
        incomes: [{ id: "pay", name: "Paycheck", amount: 40, date: "2026-12-01" }],
        categories: [
          { id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: 20, sortOrder: 0 }] },
          { id: "sav", name: "Savings", system: "savings", sortOrder: 1, lines: [{ id: "h", name: "House fund", assigned: 10, sortOrder: 0 }] }
        ],
        transactions: [{ id: "t1", type: "expense", payee: "Sample Market", amount: 8, lineId: "g", date: "2026-12-04" }]
      }
    },
    worth: { years: [2026], notes: {}, income: {}, lines: [] }
  };
}

function seed(theme) {
  return `(() => {
    window.PT_TEST_TODAY = "2026-12-13";
    const orig = window.fetch;
    window.fetch = function (url, opts) {
      const u = String(url);
      if (u.indexOf("supabase.co") < 0) return orig.apply(this, arguments);
      return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    };
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(book(theme)))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
    localStorage.setItem("PaperTrail.tourSeen.spend", "1");
    localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
      access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
      user: { id: "u", email: "p@example.com" }
    }));
  })();`;
}

function startServer() {
  return new Promise((resolve, reject) => {
    const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".ttf": "font/ttf" };
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent((req.url || "/").split("?")[0]);
      const file = path.join(ROOT, url === "/" ? "index.html" : url.replace(/^\//, ""));
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end("missing"); return; }
        res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.on("error", (err) => {
      if (err && err.code === "EADDRINUSE") resolve(null);
      else reject(err);
    });
    server.listen(SERVE, "127.0.0.1", () => resolve(server));
  });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const check = (ok, msg) => { if (!ok) fail.push(msg); };
  const server = await startServer();
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-ft-" + Date.now(), "about:blank"], { stdio: "ignore" });
  try {
    let ver;
    for (let i = 0; i < 40 && !ver; i++) { try { ver = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/version")); } catch (e) { await sleep(120); } }
    if (!ver) throw new Error("chrome did not start");
    const list = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/list"));
    const ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener("open", r));
    let id = 0; const pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    });
    function send(method, params) {
      const i = ++id;
      return new Promise((res, rej) => { pending.set(i, (m) => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
    }
    async function ev(expr) {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || "eval");
      return r.result.value;
    }
    async function shot(name, clip) {
      await ev(`(() => { const g = document.getElementById("auth-gate"); if (g) g.remove(); })()`);
      const r = await send("Page.captureScreenshot", Object.assign({ format: "png", captureBeyondViewport: false }, clip ? { clip: clip } : {}));
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    async function phoneClip() {
      return ev(`(() => {
        const p = document.getElementById("phone").getBoundingClientRect();
        return { x: Math.max(0, p.x), y: Math.max(0, p.y), width: p.width, height: p.height, scale: 3 };
      })()`);
    }
    async function boot(theme) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seed(theme) });
      await send("Page.navigate", { url: "http://127.0.0.1:" + SERVE + "/index.html?nosplash=1" });
      for (let i = 0; i < 50; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
      await sleep(400);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });

    await boot("light");
    const tabs = await ev(`([...document.querySelectorAll(".tab")].map((b) => b.getAttribute("data-tab") + ":" + b.textContent.trim()).join(","))`);
    console.log("tabs", tabs);
    check(/^budget:Budget,spend:Transactions/.test(tabs) && /stats:Dashboard,calc:Calculators$/.test(tabs), "existing tabs " + tabs);

    await ev(`document.querySelector('[data-tab="spend"]').click()`);
    await sleep(250);
    check(await ev(`!!document.querySelector("#screen") && /Transactions|Sample Market|Add/.test(document.getElementById("screen").innerText)`), "transactions tab");
    await ev(`document.querySelector('[data-tab="stats"]').click()`);
    await sleep(250);
    check(await ev(`!!document.querySelector('[data-act="open-friends"]')`), "dashboard friends entry");
    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(250);
    check(await ev(`!!document.getElementById("calc") || /Calculator/.test(document.getElementById("screen").innerText)`), "calculators tab");
    await ev(`document.querySelector('[data-tab="budget"]').click()`);
    await sleep(250);
    check(await ev(`!!document.querySelector(".month-jump")`), "budget tab");

    await ev(`document.querySelector('[data-tab="stats"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="open-friends"]').click()`);
    await sleep(250);
    const friends = await ev(`(() => {
      const root = document.getElementById("friends-trips");
      const text = root ? root.innerText : "";
      return {
        open: !!root,
        lead: /Friends see progress, not money/.test(text),
        goal: /Emergency Fund — 82%/.test(text),
        pace: /On pace/.test(text),
        streak: /4 months steady/.test(text),
        privacy: /what friends see/i.test(text),
        dollars: /\\$\\d/.test(text),
        locked: (text.match(/Always private/g) || []).length
      };
    })()`);
    console.log("friends", JSON.stringify(friends));
    check(friends.open && friends.lead && friends.goal && friends.pace && friends.streak && friends.privacy, "friends view " + JSON.stringify(friends));
    check(!friends.dollars, "friends view hid dollar amounts");
    check(friends.locked === 4, "locked private defaults");

    const cheersBefore = await ev(`document.querySelector('[data-friend="alex"] .ft-count').textContent`);
    await ev(`document.querySelector('[data-act="ft-cheer"][data-friend="alex"][data-phrase="Way to go"]').click()`);
    await sleep(200);
    const cheersAfter = await ev(`document.querySelector('[data-friend="alex"] .ft-count').textContent`);
    console.log("cheer", cheersBefore, "->", cheersAfter);
    check(/4 cheers/.test(cheersAfter) && /Way to go/.test(cheersAfter), "cheer updated " + cheersAfter);

    await ev(`document.querySelector('[data-act="ft-share"][data-key="goal"]').click()`);
    await sleep(200);
    const afterToggle = await ev(`(() => ({
      goalOn: !!document.querySelector('[data-act="ft-share"][data-key="goal"].on'),
      goalText: /Emergency Fund — 82%/.test(document.getElementById("friends-trips").innerText),
      dollars: /\\$\\d/.test(document.getElementById("friends-trips").innerText)
    }))()`);
    console.log("privacy", JSON.stringify(afterToggle));
    check(!afterToggle.goalOn && !afterToggle.goalText && !afterToggle.dollars, "privacy toggle hid goal %");
    await ev(`document.querySelector('[data-act="ft-share"][data-key="goal"]').click()`);
    await sleep(200);

    await ev(`document.getElementById("screen").scrollTop = 0`);
    await sleep(80);
    await shot("friends-light.png", await phoneClip());
    await ev(`document.getElementById("ft-privacy").scrollIntoView({ block: "end" })`);
    await sleep(120);
    await shot("friends-privacy-light.png", await phoneClip());

    await ev(`document.querySelector('[data-act="ft-pane"][data-pane="trips"]').click()`);
    await sleep(250);
    const during = await ev(`(() => {
      const text = document.getElementById("friends-trips").innerText;
      return {
        trip: /North Shore Cabin Weekend/.test(text),
        people: /Sam/.test(text) && /Riley/.test(text) && /Jordan/.test(text) && /Casey/.test(text),
        shares: /Sam 25%/.test(text) && /Casey skipped/.test(text),
        settle: /Final Settlement/.test(text),
        dollars: /\\$\\d/.test(text)
      };
    })()`);
    console.log("during", JSON.stringify(during));
    check(during.trip && during.people && during.shares && !during.settle && !during.dollars, "during trip percents " + JSON.stringify(during));

    await ev(`document.querySelector('[data-act="ft-add-open"]').click()`);
    await sleep(200);
    check(await ev(`!!document.getElementById("ft-expense-sheet")`), "add expense sheet");
    await ev(`document.querySelector('[data-act="ft-draft-in"][data-person="casey"]').click()`);
    await ev(`document.querySelector('[data-act="ft-add-save"]').click()`);
    await sleep(250);
    const added = await ev(`(() => {
      const text = document.getElementById("friends-trips").innerText;
      return { firewood: /Firewood/.test(text), caseyOut: /Firewood[\\s\\S]*Casey skipped/.test(text) };
    })()`);
    console.log("added", JSON.stringify(added));
    check(added.firewood, "sample expense added");

    await ev(`document.querySelector('[data-act="ft-exclude"][data-item="dinner"][data-person="riley"]').click()`);
    await sleep(200);
    const excluded = await ev(`document.querySelector('[data-item="dinner"]').innerText`);
    console.log("exclude", excluded.replace(/\\s+/g, " ").slice(0, 180));
    check(/Riley skipped/.test(excluded), "dinner exclusion chip");

    await ev(`document.querySelector('[data-act="ft-phase"][data-phase="wrap"]').click()`);
    await sleep(250);
    const settle1 = await ev(`document.getElementById("ft-settlement") && document.getElementById("ft-settlement").innerText`);
    console.log("settle1", settle1);
    check(!!settle1 && /final settlement/i.test(settle1) && /pays/.test(settle1), "settlement shown");

    await ev(`document.querySelector('[data-act="ft-exclude"][data-item="dinner"][data-person="riley"]').click()`);
    await sleep(200);
    const settle2 = await ev(`document.getElementById("ft-settlement") && document.getElementById("ft-settlement").innerText`);
    console.log("settle2", settle2);
    check(settle1 !== settle2, "settlement math updated after exclusion change");

    await ev(`document.querySelector('[data-item="kayak"]').scrollIntoView({ block: "start" })`);
    await sleep(120);
    await shot("trips-settlement-light.png", await phoneClip());

    await ev(`document.querySelector('[data-act="friends-back"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="bar-menu"]') && document.querySelector('[data-tab="budget"]').click()`);
    await sleep(150);

    await boot("dark");
    await ev(`document.querySelector('[data-tab="stats"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="open-friends"]').click()`);
    await sleep(250);
    check(await ev(`document.body.classList.contains("night")`), "dark mode on");
    check(await ev(`/Friends see progress, not money/.test(document.getElementById("friends-trips").innerText)`), "friends dark");
    await ev(`document.getElementById("screen").scrollTop = 0`);
    await sleep(80);
    await shot("friends-dark.png", await phoneClip());
    await ev(`document.getElementById("ft-privacy").scrollIntoView({ block: "end" })`);
    await sleep(120);
    await shot("friends-privacy-dark.png", await phoneClip());
    await ev(`document.querySelector('[data-act="ft-pane"][data-pane="trips"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="ft-phase"][data-phase="wrap"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-item="kayak"]').scrollIntoView({ block: "start" })`);
    await sleep(120);
    check(await ev(`!!document.getElementById("ft-settlement")`), "settlement dark");
    await shot("trips-settlement-dark.png", await phoneClip());

    const seasonalSafe = await ev(`(() => ({
      seasonalBits: document.querySelectorAll(".season-fx, .season-snowman, .season-lights, .season-santa").length,
      night: document.body.classList.contains("night")
    }))()`);
    console.log("seasonal-safe", JSON.stringify(seasonalSafe));
    check(seasonalSafe.seasonalBits === 0, "friends light/dark stayed free of seasonal decorations");

    if (fail.length) {
      console.log("FAIL", fail);
      process.exitCode = 1;
    } else console.log("friends-trips-regression: clean");
  } catch (err) {
    console.log(JSON.stringify({ error: String(err && err.stack || err), fail: fail }));
    process.exitCode = 1;
  } finally {
    chrome.kill("SIGKILL");
    if (server) server.close();
  }
})();
