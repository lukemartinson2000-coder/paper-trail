#!/usr/bin/env node
/* Stats breakdown percents and the calculator tile grid. Synthetic data only.
 * Usage: node tools/stats-calc-regression.js [--base URL] [--shots dir]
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
const PORT = 11240 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function line(id, name, assigned) { return { id: id, name: name, assigned: assigned, sortOrder: 0 }; }
function cat(id, name, order, lines) { return { id: id, name: name, sortOrder: order, lines: lines }; }
function book() {
  return {
    tab: "stats", year: 2026, month: 6, theme: "light", envelopeMode: "remaining", statsDoor: "dash",
    dashboard: { retire: { ageNow: 36, spend: 80000 } },
    plan: "premium",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "monthly", documents: [], birthday: "1990-06-01" },
    compensation: { baseSalary: 0, paychecksPerYear: 12, preTax: [], postTax: [] },
    foo: {}, matters: {},
    retire: { ageNow: 36, retireAge: 65, spend: 80000, infl: 2.5, ret: 7 },
    months: { "2026-6": {
      year: 2026, month: 6,
      incomes: [{ id: "pay", name: "Paycheck", amount: 10000, date: "2026-06-01" }],
      categories: [
        cat("home", "Housing", 0, [line("rent", "Rent", 1800)]),
        cat("food", "Food", 1, [line("groc", "Groceries", 500), line("eat", "Restaurants", 200)]),
        cat("per", "Personal", 2, [line("fun", "Fun", 334)]),
        cat("give", "Giving", 3, [line("gift", "Gifts", 237)]),
        cat("health", "Health", 4, [line("doc", "Doctor", 232)]),
        cat("ins", "Insurance", 5, [line("pol", "Policy", 136)]),
        cat("go", "Transportation", 6, [line("gas", "Gas", 49)]),
        cat("misc", "Subscriptions", 7, [line("sub", "Apps", 80)])
      ],
      transactions: []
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
    localStorage.setItem("PaperTrail.tourSeen.spend", "1");
  })();`;
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-stats-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function boot() {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seed(book()) });
      await send("Page.navigate", { url: BASE.split("?")[0] + "?nosplash=1" });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(120); }
      await sleep(300);
    }
    async function theme(name) {
      await ev(`document.querySelector('[data-tab="budget"]').click()`);
      await sleep(200);
      await ev(`document.querySelector('[data-act="bar-menu"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="menu-display"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="set-theme"][data-theme="${name}"]').click()`);
      await sleep(200);
    }
    async function crop(sel, name, extra) {
      const box = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.x), y: Math.max(0, r.y), w: r.width, h: r.height }; })()`);
      if (!box) { fail.push("crop missing " + sel); return; }
      const y = Math.max(0, box.y - 6);
      const h = Math.min(844 - y, box.h + (extra || 12));
      await shot(name, { x: 0, y: y, width: 390, height: Math.max(40, h), scale: 2 });
    }
    async function showStats() {
      await ev(`document.querySelector('[data-tab="stats"]').click()`);
      await sleep(250);
      await ev(`document.querySelector('[data-dash="spend-span"][data-span="month"]').click()`);
      await sleep(150);
      await ev(`(() => { const b = document.querySelector('[data-dash="spend-pick"][data-key="Other"]'); if (b && b.getAttribute("aria-pressed") !== "true") b.click(); })()`);
      await sleep(200);
    }
    async function breakdown() {
      return ev(`(() => {
        const rows = [...document.querySelectorAll(".spend-other .spend-sum li")].map((li) => ({
          name: (li.querySelector(".spend-sum-name") || {}).textContent || "",
          amt: (li.querySelector(".spend-sum-amt") || {}).textContent || "",
          pct: (li.querySelector(".spend-sum-pct") || {}).textContent || ""
        }));
        const cap = (document.querySelector(".spend-hero-pct") || {}).textContent || "";
        const bad = /NaN|Infinity/.test(document.querySelector("#dash-spendcat") ? document.querySelector("#dash-spendcat").innerText : "");
        return { rows, cap, bad, night: document.body.classList.contains("night") };
      })()`);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await boot();
    await showStats();
    const monthList = await breakdown();
    console.log("month", JSON.stringify(monthList));
    if (!monthList || !monthList.rows.length) fail.push("no other breakdown " + JSON.stringify(monthList));
    if (monthList && monthList.rows.some((r) => !/^\d+(\.\d)?%$|^<0\.1%$/.test(r.pct))) fail.push("month percents " + JSON.stringify(monthList));
    if (monthList && monthList.bad) fail.push("nan in stats");
    await ev(`document.getElementById("dash-spendcat").scrollIntoView({block:"start"})`);
    await sleep(80);
    await crop("#dash-spendcat", "stats-breakdown-light.png", 8);

    await ev(`document.querySelector('[data-dash="spend-span"][data-span="year"]').click()`);
    await sleep(250);
    await ev(`(() => { const b = document.querySelector('[data-dash="spend-pick"][data-key="Other"]'); if (b && b.getAttribute("aria-pressed") !== "true") b.click(); })()`);
    await sleep(200);
    const yearList = await breakdown();
    console.log("year", JSON.stringify(yearList));
    if (!yearList || !yearList.rows.length || yearList.rows.some((r) => !r.pct)) fail.push("year percents " + JSON.stringify(yearList));

    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(300);
    const tiles = await ev(`(() => [...document.querySelectorAll(".calc-tile")].map((b) => ({ id: b.getAttribute("data-id"), text: b.innerText.replace(/\\s+/g, " ").trim() })))()`);
    console.log("tiles", JSON.stringify(tiles));
    if (!tiles || tiles.length !== 4) fail.push("tile count " + JSON.stringify(tiles));
    if (tiles && tiles.some((t) => !t.text || t.text.length < 8)) fail.push("empty tile " + JSON.stringify(tiles));
    if (!(await ev(`!!document.querySelector(".est-footer")`))) fail.push("estimate note missing on the grid");
    await crop("#calc", "calc-grid-light.png", 8);
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-fi"]').click()`);
    await sleep(300);
    const opened = await ev(`(() => ({
      back: !!document.querySelector('[data-dash="calc-back"]'),
      fi: !!document.getElementById("dash-fi"),
      note: !!document.querySelector(".est-footer"),
      tiles: document.querySelectorAll(".calc-tile").length
    }))()`);
    console.log("opened", JSON.stringify(opened));
    if (!opened || !opened.back || !opened.fi || !opened.note || opened.tiles) fail.push("open calculator " + JSON.stringify(opened));
    await ev(`document.getElementById("screen").scrollTop = 0`);
    await sleep(80);
    const openClip = await ev(`(() => { const top = document.querySelector(".calc-back").getBoundingClientRect(); const end = document.querySelector("[data-fi=spend]").getBoundingClientRect(); return { y: Math.max(0, top.y - 8), h: Math.max(220, end.bottom - top.y + 18) }; })()`);
    await shot("calc-open-light.png", { x: 0, y: openClip.y, width: 390, height: openClip.h, scale: 2 });
    await ev(`document.querySelector('[data-dash="calc-back"]').click()`);
    await sleep(200);
    if ((await ev(`document.querySelectorAll(".calc-tile").length`)) !== 4) fail.push("back did not return to the grid");

    await theme("dark");
    await showStats();
    const darkList = await breakdown();
    if (!darkList || !darkList.night || !darkList.rows.length || darkList.rows.some((r) => !r.pct)) fail.push("dark stats " + JSON.stringify(darkList));
    await ev(`document.getElementById("dash-spendcat").scrollIntoView({block:"start"})`);
    await sleep(80);
    await crop("#dash-spendcat", "stats-breakdown-dark.png", 8);
    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(250);
    if ((await ev(`document.querySelectorAll(".calc-tile").length`)) !== 4) fail.push("dark grid missing");
    await crop("#calc", "calc-grid-dark.png", 8);
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-fi"]').click()`);
    await sleep(250);
    if (!(await ev(`!!document.querySelector('[data-dash="calc-back"]') && !!document.getElementById("dash-fi")`))) fail.push("dark calculator did not open");
    await ev(`document.getElementById("screen").scrollTop = 0`);
    await sleep(80);
    const openClipD = await ev(`(() => { const top = document.querySelector(".calc-back").getBoundingClientRect(); const end = document.querySelector("[data-fi=spend]").getBoundingClientRect(); return { y: Math.max(0, top.y - 8), h: Math.max(220, end.bottom - top.y + 18) }; })()`);
    await shot("calc-open-dark.png", { x: 0, y: openClipD.y, width: 390, height: openClipD.h, scale: 2 });
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("STATS CALC FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("stats-calc-regression: ok");
})();
