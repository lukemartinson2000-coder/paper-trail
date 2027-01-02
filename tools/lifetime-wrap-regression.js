#!/usr/bin/env node
/* Lifetime Wrapped slide: absent in the first Wrapped year, and it ignores imported history.
 * Synthetic data only. Usage: node tools/lifetime-wrap-regression.js [--base URL] [--shots dir]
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
const PORT = 10620 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function month(year, mo, imported, income, saved) {
  return {
    year: year, month: mo, importedFrom: imported || undefined,
    incomes: [{ id: "pay", name: "Paycheck", amount: income, date: year + "-" + mo + "-01" }],
    categories: [{ id: "sav", name: "Savings", system: "savings", sortOrder: 0, lines: [{ id: "hf", name: "House fund", assigned: saved, sortOrder: 0 }] }],
    transactions: imported ? [{ id: "imp-" + year, payee: "Old store", amount: 40, date: year + "-" + mo + "-02", type: "expense", source: "ed-import", categoryId: "sav", lineId: "hf" }] : []
  };
}
const state = {
  tab: "budget", year: 2027, month: 12, worthYear: 2027, incomeYear: 2027,
  plan: "free", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: {
    "2024-6": month(2024, 6, "ed-import", 99999, 8000),
    "2025-6": month(2025, 6, "ed-import", 50000, 4000),
    "2026-6": month(2026, 6, "", 12000, 1000),
    "2026-12": { year: 2026, month: 12, closedAt: "2026-12-28T12:00:00.000Z", incomes: [], categories: [{ id: "food26", name: "Food", sortOrder: 0, lines: [{ id: "g26", name: "Groceries", assigned: 1, sortOrder: 0 }] }], transactions: [] },
    "2027-6": month(2027, 6, "", 6000, 2500),
    "2027-12": { year: 2027, month: 12, closedAt: "2027-12-28T12:00:00.000Z", incomes: [], categories: [{ id: "food27", name: "Food", sortOrder: 0, lines: [{ id: "g27", name: "Groceries", assigned: 1, sortOrder: 0 }] }], transactions: [] }
  },
  yearEndReview: { "2026": true, "2027": true },
  annualStatement: { years: { "2024": { salary: 200000 }, "2027": { salary: 50000 } } },
  worth: {
    years: [2024, 2025, 2026, 2027],
    notes: {}, income: {},
    lines: [{ id: "brok", name: "Brokerage", kind: "asset", group: "taxable", amounts: { 2024: 100000, 2025: 150000, 2026: 20000, 2027: 25000 } }]
  }
};
const SEED = `(() => {
  const orig = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url);
    if (u.indexOf("supabase.co") < 0) return orig.apply(this, arguments);
    const method = (opts && opts.method) || "GET";
    let body = "[]";
    if (u.indexOf("/auth/v1/user") >= 0) body = JSON.stringify({ id: "u", email: "p@example.com" });
    else if (method === "POST" && u.indexOf("book_versions") >= 0) body = JSON.stringify([{ id: 1 }]);
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
  };
  window.PT_TEST_TODAY = sessionStorage.getItem("pt-life-today") || "2026-12-24";
  if (sessionStorage.getItem("pt-life-keep") === "1") return;
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
    access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
    user: { id: "u", email: "p@example.com" }
  }));
})();`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-life-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function openDeck() {
      if (await ev(`!!document.querySelector('[data-act=wrap-ready-open]')`)) {
        await ev(`document.querySelector('[data-act=wrap-ready-open]').click()`);
      } else if (await ev(`!!document.querySelector('.tab[data-tab=stats]')`)) {
        await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
        await sleep(250);
        await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
        await sleep(250);
        await ev(`document.querySelector('[data-act=open-wrapped]').click()`);
      }
      await sleep(400);
    }
    async function ids() {
      const seen = [];
      for (let n = 0; n < 30; n++) {
        await sleep(200);
        const info = await ev(`(() => { const s = document.querySelector(".wrap-slide"); if (!s) return null; return s.getAttribute("data-slide"); })()`);
        if (!info) break;
        if (seen[seen.length - 1] !== info) seen.push(info);
        if (info === "lifetime" || info === "close") {
          if (info === "close") break;
        }
        const more = await ev(`!!document.querySelector('[data-act=wrap-next]')`);
        if (!more) break;
        if (info === "lifetime") break;
        await ev(`document.querySelector('[data-act=wrap-next]').click()`);
      }
      return seen;
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(800);
    await openDeck();
    const first = await ids();
    console.log("2026 slides", first.join(","));
    if (first.indexOf("lifetime") >= 0) fail.push("2026 deck included lifetime " + first.join(","));
    if (first[first.length - 1] !== "close") fail.push("2026 deck did not end on the share card " + first.join(","));
    await shot("lifetime-2026-end.png");

    await ev(`(() => { sessionStorage.setItem("pt-life-keep", "1"); sessionStorage.setItem("pt-life-today", "2027-12-24"); })()`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(800);
    await openDeck();
    const second = [];
    let life = null;
    for (let n = 0; n < 30; n++) {
      await sleep(1400);
      const info = await ev(`(() => {
        const s = document.querySelector(".wrap-slide");
        if (!s) return null;
        return { id: s.getAttribute("data-slide"), text: s.innerText, help: (s.querySelector(".help-q") || {}).getAttribute ? (s.querySelector(".help-q").getAttribute("data-help") || "") : "" };
      })()`);
      if (!info) break;
      second.push(info.id);
      if (info.id === "lifetime") { life = info; break; }
      if (!(await ev(`!!document.querySelector('[data-act=wrap-next]')`))) break;
      await ev(`document.querySelector('[data-act=wrap-next]').click()`);
    }
    console.log("2027 slides", second.join(","));
    if (!life) fail.push("2027 deck missing lifetime " + second.join(","));
    else {
      const text = life.text.replace(/\s+/g, " ");
      console.log("lifetime", text);
      if (!/paper trail so far/i.test(text) || !/Since you started in 2026/.test(text) || !/2026–2027|2026-2027/.test(text)) fail.push("caption " + text);
      if (!/gross and take-home/.test(text) || !/\$62,000/.test(text)) fail.push("earned " + text);
      if (!/\$3,500/.test(text)) fail.push("saved " + text);
      if (!/\+\$5,000/.test(text)) fail.push("net worth " + text);
      if (/\$200,000|\$100,000|\$150,000|\$99,999|\$8,000|\$4,000/.test(text)) fail.push("imported dollars leaked " + text);
      if (!/another app/.test(life.help) || /should/.test(life.help)) fail.push("help " + life.help);
      await shot("lifetime-2027.png");
      await ev(`document.querySelector(".wrap-slide .help-q").click()`);
      await sleep(200);
      const pop = await ev(`(document.querySelector("#help-pop p") || {}).textContent || ""`);
      if (!/another app/.test(pop) || !/take-home/.test(pop)) fail.push("popup " + pop);
      await shot("lifetime-2027-help.png");
    }
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("LIFETIME FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("lifetime-wrap-regression: ok");
})();
