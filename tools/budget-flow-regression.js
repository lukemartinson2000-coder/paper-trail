#!/usr/bin/env node
/* Remaining-view flow and palette mockups. Synthetic data only.
 * Usage: node tools/budget-flow-regression.js [--base URL] [--shots dir] [--before]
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
const BEFORE = process.argv.indexOf("--before") >= 0;
const PORT = 10910 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "budget", year: 2026, month: 12, theme: "light", envelopeMode: "remaining",
  plan: "premium",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [], birthday: "1990-04-02", retireAge: 65 },
  dashboard: { retire: { spend: 60000, ageNow: 36 } },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": {
    year: 2026, month: 12,
    incomes: [{ id: "pay", name: "Paycheck", amount: 6200, date: "2026-12-01" }],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, lines: [
        { id: "g", name: "Groceries", assigned: 500, sortOrder: 0 },
        { id: "r", name: "Restaurants", assigned: 180, sortOrder: 1 }
      ]},
      { id: "home", name: "Housing", sortOrder: 1, lines: [
        { id: "rent", name: "Rent", assigned: 1800, sortOrder: 0 },
        { id: "util", name: "Utilities", assigned: 160, sortOrder: 1 }
      ]},
      { id: "go", name: "Transport", sortOrder: 2, lines: [
        { id: "gas", name: "Gas", assigned: 140, sortOrder: 0 }
      ]},
      { id: "sav", name: "Savings", system: "savings", sortOrder: 3, lines: [
        { id: "house", name: "House fund", assigned: 400, sortOrder: 0 }
      ]},
      { id: "life", name: "Lifestyle", sortOrder: 4, lines: [
        { id: "fun", name: "Fun", assigned: 120, sortOrder: 0 }
      ]}
    ],
    transactions: [
      { id: "t1", payee: "Market", date: "2026-12-03", amount: 86, categoryId: "food", lineId: "g" },
      { id: "t2", payee: "Landlord", date: "2026-12-01", amount: 1800, categoryId: "home", lineId: "rent" }
    ]
  }},
  worth: { years: [2026], notes: {}, lines: [] }
};
function seedSrc() {
  return `(() => {
    window.PT_TEST_TODAY = "2026-12-13";
    const orig = window.fetch;
    window.fetch = function (url) {
      if (String(url).indexOf("supabase.co") < 0) return orig.apply(this, arguments);
      return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    };
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  })();`;
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-flow-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function shot(name) {
      await ev(`(() => { const g = document.getElementById("auth-gate"); if (g) g.remove(); })()`);
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    async function openBudget(theme, palette) {
      const url = BASE.split("?")[0] + "?nosplash=1" + (palette ? "&palette=" + palette : "");
      await send("Page.navigate", { url: url });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.b-card')")) break; await sleep(150); }
      await sleep(400);
      if (theme === "dark") {
        await ev(`document.querySelector('[data-act="bar-menu"]').click()`);
        await sleep(80);
        await ev(`document.querySelector('[data-act="menu-display"]').click()`);
        await sleep(80);
        await ev(`document.querySelector('[data-act="set-theme"][data-theme="dark"]').click()`);
        await sleep(300);
      }
      await ev(`(() => { const b = document.querySelector('[data-mode="remaining"]'); if (b && b.getAttribute("aria-pressed") !== "true") b.click(); })()`);
      await sleep(200);
      await ev(`document.getElementById("screen").scrollTop = 80`);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: seedSrc() });
    if (BEFORE) {
      await openBudget("light");
      const n = await ev(`document.querySelectorAll(".b-card").length`);
      if (!(n >= 4)) fail.push("before groups " + n);
      await shot("remaining-before-light.png");
    } else {
      await openBudget("light");
      const look = await ev(`(() => {
        const card = document.querySelector(".b-card.envelope") || document.querySelector(".b-card");
        const cs = getComputedStyle(card);
        const names = [...document.querySelectorAll(".b-card-name")].map((n) => n.textContent.trim());
        return { border: cs.borderTopWidth + " " + cs.borderTopStyle, radius: cs.borderRadius, names: names.slice(0, 8), mode: document.querySelector(".mode-toggle .active").textContent.trim() };
      })()`);
      console.log("look", JSON.stringify(look));
      if (!look || look.mode !== "Remaining") fail.push("mode " + JSON.stringify(look));
      if (look && parseFloat(look.radius) > 8) fail.push("cards still boxed " + look.radius);
      async function visiblePencils() {
        return ev(`(() => {
          const visible = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== "none" && r.width > 1 && r.height > 1; };
          return { n: [...document.querySelectorAll(".b-head-pencil, .plan-pencil")].filter(visible).length, mode: ((document.querySelector(".mode-toggle .active") || {}).textContent || "").trim() };
        })()`);
      }
      async function pencilShots(theme) {
        await ev(`document.getElementById("screen").scrollTop = 0`);
        const rem = await visiblePencils();
        console.log("pencils-remaining", theme, JSON.stringify(rem));
        if (!rem || rem.n || rem.mode !== "Remaining") fail.push(theme + " remaining pencils " + JSON.stringify(rem));
        await shot("pencil-remaining-" + theme + ".png");
        await ev(`document.querySelector('[data-mode="planned"]').click()`);
        await sleep(280);
        await ev(`document.getElementById("screen").scrollTop = 0`);
        const plan = await visiblePencils();
        console.log("pencils-planned", theme, JSON.stringify(plan));
        if (!plan || plan.n || plan.mode !== "Planned") fail.push(theme + " planned pencils " + JSON.stringify(plan));
        await shot("pencil-planned-" + theme + ".png");
        await ev(`document.querySelector('[data-card="food"] .b-card-head').click()`);
        await sleep(220);
        await ev(`(() => { const s = document.getElementById("screen"); const c = document.querySelector('[data-card="food"]'); s.scrollTop = Math.max(0, c.offsetTop - 70); })()`);
        const opened = await ev(`(() => {
          const card = document.querySelector('[data-card="food"]');
          const pen = card && card.querySelector(".plan-pencil, .b-head-pencil");
          const cs = pen ? getComputedStyle(pen) : null;
          return { on: !!(card && card.classList.contains("pencil-on")), shown: !!(cs && cs.display !== "none" && pen.getBoundingClientRect().height > 1) };
        })()`);
        console.log("pencils-open", theme, JSON.stringify(opened));
        if (!opened || !opened.on || !opened.shown) fail.push(theme + " open pencil " + JSON.stringify(opened));
        await shot("pencil-open-" + theme + ".png");
        await ev(`document.querySelector('[data-mode="remaining"]').click()`);
        await sleep(220);
      }
      await pencilShots("light");
      const pal = await ev(`document.body.className`);
      if (/palette-/.test(pal || "")) fail.push("palette switcher still on " + pal);
      async function waitSanta() {
        for (let i = 0; i < 20; i++) {
          if (await ev(`!!document.getElementById("season-santa")`)) return true;
          await sleep(150);
        }
        return false;
      }
      const lightDecor = await ev(`({ santa: !!document.getElementById("season-santa"), snow: (document.getElementById("season-fx") || {}).getAttribute && document.getElementById("season-fx").getAttribute("data-kind"), strip: !!document.getElementById("season-strip"), lights: !!document.getElementById("season-lights") })`);
      if (!lightDecor || lightDecor.santa || lightDecor.snow || lightDecor.strip || lightDecor.lights) fail.push("light mode must stay free of seasonal decorations " + JSON.stringify(lightDecor));
      const budgetLight = await ev(`(() => {
        const moss = getComputedStyle(document.body).getPropertyValue("--moss").replace(/\\s/g, "");
        return { santa: !!document.getElementById("season-santa"), moss, night: document.body.classList.contains("night") };
      })()`);
      console.log("budget-light", JSON.stringify(budgetLight));
      if (!budgetLight || budgetLight.moss.indexOf("46,108,106") < 0) fail.push("light moss " + JSON.stringify(budgetLight));
      await shot("slate-budget-remaining-light.png");
      await openBudget("dark");
      await pencilShots("dark");
      const budgetDark = await ev(`(() => {
        const moss = getComputedStyle(document.body).getPropertyValue("--moss").replace(/\\s/g, "");
        return { santa: !!document.getElementById("season-santa"), snow: (document.getElementById("season-fx") || {}).getAttribute && document.getElementById("season-fx").getAttribute("data-kind"), strip: !!document.getElementById("season-strip"), moss, night: document.body.classList.contains("night") };
      })()`);
      console.log("budget-dark", JSON.stringify(budgetDark));
      if (!budgetDark || !budgetDark.night || budgetDark.santa || budgetDark.snow || budgetDark.strip) fail.push("dark budget " + JSON.stringify(budgetDark));
      if (!budgetDark || budgetDark.moss.indexOf("130,190,180") < 0) fail.push("dark moss " + JSON.stringify(budgetDark));
      await shot("slate-budget-remaining-dark.png");
      async function other(tab, name) {
        await ev(`document.querySelector('[data-tab="${tab}"]').click()`);
        await sleep(350);
        const row = await ev(`({ santa: !!document.getElementById("season-santa"), phoneDec: document.getElementById("phone").classList.contains("season-dec"), snow: (document.getElementById("season-fx") || {}).getAttribute && document.getElementById("season-fx").getAttribute("data-kind") })`);
        console.log(name, JSON.stringify(row));
        if (!row || row.santa || row.phoneDec) fail.push("sleigh on " + name + " " + JSON.stringify(row));
        if (!row || row.snow) fail.push("snow on " + name + " in dark mode " + JSON.stringify(row));
        await shot(name);
      }
      await other("calc", "slate-calculators-dark.png");
      await other("stats", "slate-dashboard-dark.png");
      await other("spend", "slate-transactions-dark.png");
      async function openSplit() {
        const opened = await ev(`(() => { const b = document.querySelector(".fab-add") || document.querySelector('[data-act="add-spend"]'); if (b) b.click(); const n = document.querySelector('[data-act="fab-new-tx"]'); if (n) n.click(); return !!b; })()`);
        await sleep(400);
        await ev(`(() => { const b = document.querySelector('[data-ed="picker"]'); if (b) b.click(); })()`);
        await sleep(300);
        await ev(`(() => { const b = document.querySelector('[data-ed="item"]:not(.on)'); if (b) b.click(); })()`);
        await sleep(200);
        await ev(`(() => { const b = document.querySelector('[data-ed="item"]:not(.on)'); if (b) b.click(); })()`);
        await sleep(200);
        const picked = await ev(`(() => {
          const done = document.querySelector('[data-ed="picker-done"]');
          if (done) done.click();
          return { on: document.querySelectorAll('[data-ed="item"].on').length, lines: document.querySelectorAll(".ed-split-line").length, add: !!document.querySelector('[data-ed="add-split"]') };
        })()`);
        await sleep(200);
        return { opened, picked };
      }
      const sheet = await openSplit();
      console.log("sheet-dark", JSON.stringify(sheet));
      if (!sheet || !sheet.picked || sheet.picked.lines < 2) fail.push("add transaction split did not open " + JSON.stringify(sheet));
      const sheetSleigh = await ev(`(() => { const el = document.getElementById("season-santa"); return !el || getComputedStyle(el).display === "none"; })()`);
      if (!sheetSleigh) fail.push("sleigh over the add sheet");
      await shot("slate-add-transaction-dark.png");
      await ev(`(() => { const b = document.querySelector('#modal [data-act="close-modal"]'); if (b) b.click(); })()`);
      await openBudget("light");
      await other("calc", "slate-calculators-light.png");
      const foldedHead = await ev(`(document.querySelector('[data-dash="calc-open"][data-id="dash-ret"]') || {}).innerText || ""`);
      if (!/MY NUMBER/.test(foldedHead) || !/\$[\d,]+/.test(foldedHead)) fail.push("folded retirement headline " + foldedHead.slice(0, 160).replace(/\s+/g, " "));
      await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-ret"]').click()`);
      await sleep(200);
      const detailsColor = await ev(`getComputedStyle(document.querySelector("#dash-ret .calc-more") || document.body).color`);
      if (/122,\s*79,\s*208|165,\s*133,\s*240|123,\s*79/.test(detailsColor || "")) fail.push("details link still purple " + detailsColor);
      await sleep(250);
      await ev(`(() => { const s = document.getElementById("screen"); const el = document.querySelector("[data-dashmoney=spend]") || document.getElementById("dash-ret"); s.scrollTop += el.getBoundingClientRect().top - 160; })()`);
      await shot("slate-calc-retirement-open-light.png");
      await ev(`document.querySelector('[data-dash="calc-back"]').click()`);
      await sleep(150);
      await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-fi"]').click()`);
      await sleep(250);
      const fiText = await ev(`(document.getElementById("dash-fi") || {}).innerText || ""`);
      if (!/financial independence/i.test(fiText) || !/investments can cover your spending/i.test(fiText)) fail.push("fi copy " + fiText.slice(0, 180).replace(/\s+/g, " "));
      await ev(`(() => { const s = document.getElementById("screen"); const el = document.getElementById("dash-fi"); s.scrollTop = Math.max(0, el.offsetTop - 8); })()`);
      await shot("slate-calc-fi-open-light.png");
      await other("stats", "slate-dashboard-light.png");
      await other("spend", "slate-transactions-light.png");
      const sheetLight = await openSplit();
      console.log("sheet-light", JSON.stringify(sheetLight));
      if (!sheetLight || !sheetLight.picked || sheetLight.picked.lines < 2) fail.push("light add sheet missing split " + JSON.stringify(sheetLight));
      await shot("slate-add-transaction-light.png");
      function contrast(stroke, bg) {
        const num = (c) => (String(c).match(/[\d.]+/g) || ["0", "0", "0"]).slice(0, 3).map(Number);
        const a = num(stroke), b = num(bg);
        return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      }
      for (const theme of ["light", "dark"]) {
        await openBudget(theme);
        const row = await ev(`(() => { const path = document.querySelector(".s-flake path"); const strip = document.querySelector(".season-strip"); return { stroke: path ? getComputedStyle(path).stroke : "", bg: strip ? getComputedStyle(strip).backgroundColor : "", night: document.body.classList.contains("night") }; })()`);
        const dist = contrast(row.stroke, row.bg);
        console.log("flake", theme, dist, row.night, row.stroke);
        if (row.stroke) fail.push("flake " + theme + " should stay off in Light and Dark " + JSON.stringify(row));
        if (theme === "dark" && !row.night) fail.push("flake night missing");
      }
    }
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("FLOW FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("budget-flow-regression: ok");
})();
