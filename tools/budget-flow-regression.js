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
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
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
      await shot("remaining-after-light.png");
      await openBudget("dark");
      const night = await ev(`document.body.classList.contains("night")`);
      if (!night) fail.push("dark mode did not apply");
      await shot("remaining-after-dark.png");
      for (const pair of [["grove", "A"], ["earth", "B"], ["slate", "C"]]) {
        await openBudget("light", pair[0]);
        const on = await ev(`document.body.classList.contains("palette-${pair[0]}")`);
        if (!on) fail.push("palette " + pair[0] + " not applied");
        await shot("palette-" + pair[1] + "-light.png");
        await openBudget("dark", pair[0]);
        await shot("palette-" + pair[1] + "-dark.png");
      }
      function contrast(stroke, bg) {
        const num = (c) => (String(c).match(/[\d.]+/g) || ["0", "0", "0"]).slice(0, 3).map(Number);
        const a = num(stroke), b = num(bg);
        return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      }
      for (const name of ["grove", "earth", "slate"]) {
        for (const theme of ["light", "dark"]) {
          await openBudget(theme, name);
          const row = await ev(`(() => { const path = document.querySelector(".s-flake path"); const strip = document.querySelector(".season-strip"); return { stroke: path ? getComputedStyle(path).stroke : "", bg: strip ? getComputedStyle(strip).backgroundColor : "", night: document.body.classList.contains("night") }; })()`);
          const dist = contrast(row.stroke, row.bg);
          console.log("flake", name, theme, dist, row.night, row.stroke);
          if (!row.stroke || dist < 70) fail.push("flake " + name + " " + theme + " " + JSON.stringify(row));
          if (theme === "dark" && !row.night) fail.push("flake night missing " + name);
        }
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
