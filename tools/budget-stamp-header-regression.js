#!/usr/bin/env node
/* TRAIL SET stamp plus the smaller left-to-spend line on every Budget tab.
 * Usage: node tools/budget-stamp-header-regression.js [--base URL] [--shots dir]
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
const PORT = 11320 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function book(income, assigned, spent, mode, closed) {
  return {
    tab: "budget", year: 2026, month: 6, theme: "light", envelopeMode: mode || "remaining",
    plan: "premium",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "monthly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 12, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: { "2026-6": {
      year: 2026, month: 6,
      closedAt: closed ? "2026-06-30T12:00:00.000Z" : undefined,
      incomes: [{ id: "pay", name: "Paycheck", amount: income, date: "2026-06-01" }],
      categories: [{ id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: assigned, sortOrder: 0 }] }],
      transactions: spent ? [{ id: "t1", payee: "Market", date: "2026-06-03", amount: spent, categoryId: "food", lineId: "g" }] : []
    }},
    worth: { years: [2026], notes: {}, lines: [] }
  };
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-stamp-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
      await sleep(280);
    }
    async function theme(name) {
      await ev(`document.querySelector('[data-act="bar-menu"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="menu-display"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="set-theme"][data-theme="${name}"]').click()`);
      await sleep(220);
    }
    async function head() {
      return ev(`(() => {
        const row = document.getElementById("budget-left-spend");
        const stamp = document.querySelector(".budget-assign-head .stamp");
        return {
          text: row ? row.textContent.replace(/\\s+/g, " ").trim() : "",
          over: !!(row && row.classList.contains("over")),
          color: row ? getComputedStyle(row).color : "",
          ink: getComputedStyle(document.body).color,
          stamp: !!(stamp && getComputedStyle(stamp).display !== "none"),
          week: /tap \\+ each time/.test(document.body.innerText),
          mode: ((document.querySelector(".mode-toggle .active") || {}).textContent || "").trim(),
          big: !!document.getElementById("budget-month-total") || !!document.getElementById("budget-plan-gap")
        };
      })()`);
    }
    async function headShot(name) {
      const box = await ev(`(() => {
        const a = document.querySelector(".mode-toggle").getBoundingClientRect();
        const b = document.querySelector(".budget-assign-head").getBoundingClientRect();
        const y = Math.max(0, Math.min(a.top, b.top) - 8);
        return { y: y, h: Math.min(520, Math.max(120, b.bottom - y + 20)) };
      })()`);
      if (!box) { fail.push("crop missing header"); return; }
      await shot(name, { x: 0, y: box.y, width: 390, height: box.h, scale: 2 });
    }
    async function mode(name) {
      await ev(`document.querySelector('[data-mode="${name}"]').click()`);
      await sleep(220);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    await boot(book(1000, 1000, 200, "remaining"));
    const waiting = await head();
    console.log("unwrapped-zero", JSON.stringify(waiting));
    if (!waiting || waiting.stamp) fail.push("stamp showed before wrap " + JSON.stringify(waiting));
    if (!(await ev(`!!document.querySelector(".budget-assign-head .stamp-locked")`))) fail.push("locked stamp missing before wrap");

    await boot(book(1000, 1000, 200, "remaining", true));
    const rem = await head();
    console.log("assigned-remaining", JSON.stringify(rem));
    if (!rem || !rem.stamp || rem.week || rem.big || rem.mode !== "Remaining" || rem.text !== "$800.00 left to spend" || rem.over) fail.push("remaining stamp " + JSON.stringify(rem));
    await headShot("budget-stamp-remaining-light.png");
    await mode("spent");
    const spent = await head();
    console.log("assigned-spent", JSON.stringify(spent));
    if (!spent || !spent.stamp || spent.mode !== "Spent" || spent.text !== "$200.00 spent of $1,000.00 planned") fail.push("spent stamp " + JSON.stringify(spent));
    await headShot("budget-stamp-spent-light.png");
    await mode("planned");
    const planned = await head();
    console.log("assigned-planned", JSON.stringify(planned));
    if (!planned || !planned.stamp || planned.mode !== "Planned" || planned.text !== "$0.00 left to budget") fail.push("planned stamp " + JSON.stringify(planned));
    if (await ev(`/left to plan|over planned|spent this month/.test(document.body.innerText)`)) fail.push("old month total copy came back");
    await headShot("budget-stamp-planned-light.png");
    await ev(`document.querySelector(".budget-assign-head .stamp").click()`);
    await sleep(200);
    const sheet = await ev(`((document.querySelector(".stamp-sheet") || {}).innerText || "").replace(/\\s+/g, " ")`);
    console.log("sheet", sheet);
    if (!/Every dollar is assigned/.test(sheet) || !/View my collection/.test(sheet)) fail.push("stamp sheet " + sheet);
    await ev(`document.querySelector('[data-act="close-modal"]').click()`);
    await sleep(150);
    await theme("dark");
    const planD = await head();
    if (!planD || !planD.stamp || planD.text !== "$0.00 left to budget") fail.push("dark planned " + JSON.stringify(planD));
    await headShot("budget-stamp-planned-dark.png");
    await mode("spent");
    await headShot("budget-stamp-spent-dark.png");
    await mode("remaining");
    const remD = await head();
    if (!remD || !remD.stamp || remD.text !== "$800.00 left to spend") fail.push("dark remaining " + JSON.stringify(remD));
    await headShot("budget-stamp-remaining-dark.png");

    await boot(book(1000, 1000, 1400, "remaining", true));
    const over = await head();
    console.log("over", JSON.stringify(over));
    if (!over || !over.stamp || !over.over || over.text !== "$400.00 over budget" || over.color === over.ink) fail.push("assigned over " + JSON.stringify(over));
    await headShot("budget-stamp-over-light.png");
    await theme("dark");
    const overD = await head();
    if (!overD || !overD.stamp || overD.text !== "$400.00 over budget" || !overD.over) fail.push("dark over " + JSON.stringify(overD));
    await headShot("budget-stamp-over-dark.png");

    await boot(book(1000, 400, 0, "remaining"));
    const hidden = await head();
    console.log("hidden", JSON.stringify(hidden));
    if (!hidden || hidden.stamp || hidden.text !== "$400.00 left to spend" || /TRAIL SET/.test(await ev(`document.body.innerText`))) fail.push("stamp showed early " + JSON.stringify(hidden));
    await headShot("budget-stamp-hidden-light.png");
    await theme("dark");
    const hiddenD = await head();
    if (!hiddenD || hiddenD.stamp || hiddenD.text !== "$400.00 left to spend") fail.push("dark hidden " + JSON.stringify(hiddenD));
    await headShot("budget-stamp-hidden-dark.png");
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("STAMP HEADER FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("budget-stamp-header-regression: ok");
})();
