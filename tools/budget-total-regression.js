#!/usr/bin/env node
/* Month total under the mode toggle, and the Add a spend nudge. Synthetic data only.
 * Usage: node tools/budget-total-regression.js [--base URL] [--shots dir]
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
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const SHOTS = arg("--shots", "/opt/cursor/artifacts");
const PORT = 10980 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function book(extra) {
  const base = {
    tab: "budget", year: 2026, month: 6, theme: "light", envelopeMode: "remaining",
    plan: "premium",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: { "2026-6": {
      year: 2026, month: 6,
      incomes: [{ id: "pay", name: "Paycheck", amount: 6200, date: "2026-06-01" }],
      categories: [
        { id: "give", name: "Giving", sortOrder: 0, lines: [{ id: "tithe", name: "Giving", assigned: 200, sortOrder: 0 }] },
        { id: "sav", name: "Savings", system: "savings", sortOrder: 1, lines: [{ id: "house", name: "House fund", assigned: 400, sortOrder: 0 }] },
        { id: "home", name: "Housing", sortOrder: 2, lines: [{ id: "rent", name: "Rent", assigned: 1800, sortOrder: 0 }] },
        { id: "go", name: "Transportation", sortOrder: 3, lines: [{ id: "gas", name: "Gas", assigned: 140, sortOrder: 0 }] },
        { id: "food", name: "Food", sortOrder: 4, lines: [{ id: "g", name: "Groceries", assigned: 500, sortOrder: 0 }] },
        { id: "per", name: "Personal", sortOrder: 5, lines: [{ id: "fun", name: "Fun", assigned: 120, sortOrder: 0 }] }
      ],
      transactions: [
        { id: "t1", payee: "Market", date: "2026-06-03", amount: 86.18, categoryId: "food", lineId: "g" },
        { id: "t2", payee: "Landlord", date: "2026-06-01", amount: 1800, categoryId: "home", lineId: "rent" }
      ]
    }, "2026-7": {
      year: 2026, month: 7,
      incomes: [{ id: "pay2", name: "Paycheck", amount: 1000, date: "2026-07-01" }],
      categories: [
        { id: "food7", name: "Food", sortOrder: 0, lines: [{ id: "g7", name: "Groceries", assigned: 80, sortOrder: 0 }] }
      ],
      transactions: [
        { id: "t7", payee: "Cafe", date: "2026-07-02", amount: 100, categoryId: "food7", lineId: "g7" }
      ]
    }},
    worth: { years: [2026], notes: {}, lines: [] }
  };
  return Object.assign(base, extra || {});
}
function freshBook(n) {
  const txs = [];
  for (let i = 0; i < n; i++) txs.push({ id: "s" + i, payee: "Shop " + i, date: "2026-06-0" + (i + 1), amount: 10, categoryId: "food", lineId: "g" });
  const b = book();
  delete b.months["2026-7"];
  b.months["2026-6"].categories = [{ id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: 100, sortOrder: 0 }] }];
  b.months["2026-6"].incomes = [];
  b.months["2026-6"].transactions = txs;
  return b;
}
function seed(data) {
  return `(() => {
    window.PT_TEST_TODAY = "2026-06-15";
    const orig = window.fetch;
    window.fetch = function (url) {
      if (String(url).indexOf("supabase.co") < 0) return orig.apply(this, arguments);
      return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    };
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(data))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  })();`;
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-total-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
      const r = await send("Page.captureScreenshot", Object.assign({ format: "png" }, clip ? { clip: clip } : {}));
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    async function boot(data) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seed(data) });
      await send("Page.navigate", { url: BASE.split("?")[0] + "?nosplash=1" });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.mode-toggle')")) break; await sleep(120); }
      await sleep(250);
    }
    async function theme(name) {
      await ev(`document.querySelector('[data-act="bar-menu"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="menu-display"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="set-theme"][data-theme="${name}"]').click()`);
      await sleep(250);
    }
    async function totals() {
      return ev(`(() => {
        const money = (t) => Number(String(t || "").replace(/[^0-9.-]/g, "")) || 0;
        const groups = [...document.querySelectorAll(".b-card.envelope .b-card-head .mono")].map((el) => el.textContent.trim());
        const sum = Math.round(groups.reduce((n, t) => n + money(t), 0) * 100) / 100;
        const row = document.getElementById("budget-left-spend");
        const text = row ? row.textContent.replace(/\\s+/g, " ").trim() : "";
        const body = document.body.innerText;
        return {
          groups, sum, text,
          stamp: /TRAIL SET/.test(body),
          week: /tap \\+ each time you spend/.test(body),
          mode: ((document.querySelector(".mode-toggle .active") || {}).textContent || "").trim()
        };
      })()`);
    }
    async function crop(sel, name, extra) {
      const box = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      if (!box) { fail.push("crop missing " + sel); return; }
      const y = Math.max(0, box.y - 8);
      const h = Math.min(844 - y, box.h + (extra || 28));
      await shot(name, { x: 0, y: y, width: 390, height: h, scale: 2 });
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await boot(book());
    const rem = await totals();
    console.log("remaining", JSON.stringify(rem));
    if (!rem || rem.stamp || rem.week || rem.mode !== "Remaining") fail.push("remaining chrome " + JSON.stringify(rem));
    if (!rem || Math.abs(rem.sum - Number(String(rem.text).replace(/[^0-9.-]/g, ""))) > 0.001) fail.push("remaining sum " + JSON.stringify(rem));
    if (!/left this month/.test(rem.text)) fail.push("remaining words " + rem.text);
    await crop(".budget-assign-head", "month-total-remaining-light.png", 80);
    await ev(`document.querySelector('[data-mode="spent"]').click()`);
    await sleep(250);
    const spent = await totals();
    console.log("spent", JSON.stringify(spent));
    if (!spent || spent.mode !== "Spent" || !/left this month/.test(spent.text)) fail.push("spent words " + JSON.stringify(spent));
    if (Math.abs(rem.sum - Number(String(spent.text).replace(/[^0-9.-]/g, ""))) > 0.001) fail.push("spent kept the left-to-spend total " + JSON.stringify(spent));
    await crop(".budget-assign-head", "month-total-spent-light.png", 80);
    await ev(`document.querySelector('[data-mode="planned"]').click()`);
    await sleep(250);
    const planned = await ev(`({ row: !!document.getElementById("budget-month-total"), stamp: /TRAIL SET/.test(document.body.innerText), mode: document.querySelector(".mode-toggle .active").textContent.trim() })`);
    console.log("planned", JSON.stringify(planned));
    if (!planned || planned.row || planned.stamp || planned.mode !== "Planned") fail.push("planned " + JSON.stringify(planned));
    await crop(".mode-toggle", "month-total-planned-light.png", 120);
    await ev(`document.querySelector('[data-mode="remaining"]').click()`);
    await sleep(200);
    await theme("dark");
    const remD = await totals();
    if (!remD || !/left this month/.test(remD.text)) fail.push("dark remaining " + JSON.stringify(remD));
    if (Math.abs(remD.sum - Number(String(remD.text).replace(/[^0-9.-]/g, ""))) > 0.001) fail.push("dark remaining sum " + JSON.stringify(remD));
    await crop(".budget-assign-head", "month-total-remaining-dark.png", 80);
    await ev(`document.querySelector('[data-mode="spent"]').click()`); await sleep(200);
    await crop(".budget-assign-head", "month-total-spent-dark.png", 80);
    await ev(`document.querySelector('[data-mode="planned"]').click()`); await sleep(200);
    const planD = await ev(`!!document.getElementById("budget-month-total")`);
    if (planD) fail.push("dark planned still has a total");
    await crop(".mode-toggle", "month-total-planned-dark.png", 120);

    await ev(`document.querySelector('[data-mode="remaining"]').click()`);
    await sleep(150);
    await theme("light");
    const juneBack = await totals();
    if (!juneBack || Math.abs(juneBack.sum - rem.sum) > 0.001) fail.push("june total drifted " + JSON.stringify(juneBack));
    await ev(`document.querySelector('[data-act="next-month"]').click()`);
    await sleep(300);
    const july = await totals();
    console.log("july-over", JSON.stringify(july));
    if (!july || july.mode !== "Remaining" || !/over this month/.test(july.text)) fail.push("over words " + JSON.stringify(july));
    if (!july || Math.abs(Math.abs(july.sum) - Number(String(july.text).replace(/[^0-9.-]/g, ""))) > 0.001) fail.push("over sum " + JSON.stringify(july));
    if (!july || Math.abs(july.sum - (-20)) > 0.001) fail.push("july expected -20 " + JSON.stringify(july));
    await crop(".budget-assign-head", "month-total-over-light.png", 40);
    await ev(`document.querySelector('[data-act="prev-month"]').click()`);
    await sleep(250);
    const juneAgain = await totals();
    if (!juneAgain || Math.abs(juneAgain.sum - rem.sum) > 0.001 || !/left this month/.test(juneAgain.text)) fail.push("month switch did not restore june " + JSON.stringify(juneAgain));

    await boot(freshBook(0));
    const nudge0 = await ev(`(() => {
      const n = document.querySelector(".add-nudge");
      const plus = document.querySelector('[data-act="add-spend"]');
      const title = document.querySelector(".month-jump");
      const menu = document.querySelector('[data-act="bar-menu"]');
      const toggle = document.querySelector(".mode-toggle");
      if (!n || !plus) return { missing: true };
      const a = n.getBoundingClientRect(), p = plus.getBoundingClientRect(), t = title.getBoundingClientRect(), m = menu.getBoundingClientRect(), g = toggle.getBoundingClientRect();
      const hit = (r) => a.bottom > r.top + 1 && a.top < r.bottom - 1 && a.right > r.left + 1 && a.left < r.right - 1;
      return { text: n.textContent.trim(), coversTitle: hit(t), coversMenu: hit(m), coversToggle: hit(g), belowPlus: a.top >= p.top };
    })()`);
    console.log("nudge0", JSON.stringify(nudge0));
    if (!nudge0 || nudge0.missing || nudge0.text !== "Add a spend" || nudge0.coversTitle || nudge0.coversMenu || nudge0.coversToggle) fail.push("nudge " + JSON.stringify(nudge0));
    await ev(`document.querySelector('[data-act="add-spend"]').click()`);
    await sleep(250);
    const opened = await ev(`(() => { const s = document.querySelector(".sheet.ed-add"); return { open: !!(s && /Add Transaction/.test(s.textContent || "")), nudge: !!document.querySelector(".add-nudge") }; })()`);
    console.log("plus", JSON.stringify(opened));
    if (!opened || !opened.open) fail.push("plus did not open add " + JSON.stringify(opened));
    await ev(`(document.querySelector(".ed-close") || { click() {} }).click()`);
    await sleep(200);
    await crop(".month-bar", "add-nudge-light.png", 8);
    await theme("dark");
    const nudgeD = await ev(`!!document.querySelector(".add-nudge") && document.body.classList.contains("night")`);
    if (!nudgeD) fail.push("dark nudge missing");
    await crop(".month-bar", "add-nudge-dark.png", 8);

    await boot(freshBook(2));
    const nudge2 = await ev(`!!document.querySelector(".add-nudge")`);
    if (!nudge2) fail.push("nudge hidden before 3 transactions");
    await boot(freshBook(3));
    const gone = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      return { nudge: !!document.querySelector(".add-nudge"), off: !!raw.addSpendNudgeOff, n: (raw.months["2026-6"].transactions || []).length };
    })()`);
    console.log("nudge-gone", JSON.stringify(gone));
    if (!gone || gone.nudge || !gone.off || gone.n !== 3) fail.push("nudge still showing after 3 " + JSON.stringify(gone));
    await crop(".month-bar", "add-nudge-gone-light.png", 8);
    await theme("dark");
    const goneD = await ev(`!!document.querySelector(".add-nudge")`);
    if (goneD) fail.push("dark nudge came back");
    await crop(".month-bar", "add-nudge-gone-dark.png", 8);

    const stayed = await ev(`(() => { const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6")); raw.months["2026-6"].transactions = []; return JSON.stringify(raw); })()`);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(stayed)});` });
    await send("Page.navigate", { url: BASE.split("?")[0] + "?nosplash=1" });
    for (let i = 0; i < 30; i++) { if (await ev("!!document.querySelector('.mode-toggle')")) break; await sleep(120); }
    await sleep(200);
    const stay = await ev(`(() => { const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6")); return { nudge: !!document.querySelector(".add-nudge"), off: !!raw.addSpendNudgeOff, n: (raw.months["2026-6"].transactions || []).length }; })()`);
    console.log("nudge-stay", JSON.stringify(stay));
    if (!stay || stay.nudge || !stay.off || stay.n !== 0) fail.push("nudge returned after delete " + JSON.stringify(stay));
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("TOTAL FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("budget-total-regression: ok");
})();
