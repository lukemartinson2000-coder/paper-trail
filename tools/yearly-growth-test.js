#!/usr/bin/env node
/* Yearly growth math. Synthetic figures only.
 * $20,000 → $26,000 with $4,000 added is about 10%, not 550%.
 * Usage: node tools/yearly-growth-test.js [--base URL]
 */
"use strict";
const http = require("http");
const { spawn } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const PORT = 11840 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-yg-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify({
        tab: "budget", year: 2026, month: 12, worthYear: 2026, incomeYear: 2026,
        plan: "free", theme: "light", envelopeMode: "planned",
        policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
        onboarding: { status: "done" },
        profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
        compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
        foo: {}, matters: {},
        months: { "2026-12": { year: 2026, month: 12, incomes: [{ id: "pay1", name: "Paycheck 1", amount: 2000, date: "2026-12-01" }], categories: [], transactions: [] } },
        worth: { years: [2025, 2026], notes: {}, lines: [], income: {} },
        annualStatement: { filingStatus: "single", years: { "2026": { salary: 1000 } } }
      }))});
      localStorage.setItem("PaperTrail.tourSeen.stats", "1");
      localStorage.removeItem("PaperTrail.lastView.v1");
    })();` });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!(window.PaperTrailPreview && window.PaperTrailPreview.yearlyGrowthFromPoints)")) break; await sleep(150); }
    const hooks = await ev("!!(window.PaperTrailPreview && window.PaperTrailPreview.yearlyGrowthFromPoints)");
    if (!hooks) throw new Error("yearly growth hooks missing");

    const oneYear = await ev(`window.PaperTrailPreview.yearlyGrowthFromPoints([{year:2025,balance:20000,added:0}])`);
    if (oneYear != null) fail.push("one year should be blank, got " + oneYear);

    const cash = await ev(`window.PaperTrailPreview.yearlyGrowthCashflows([
      {year:2025,balance:20000,added:0},
      {year:2026,balance:26000,added:4000}
    ])`);
    if (!cash || cash[0] !== -20000 || cash[1] !== 22000) fail.push("cash flows " + JSON.stringify(cash));

    const rate = await ev(`window.PaperTrailPreview.yearlyGrowthFromPoints([
      {year:2025,balance:20000,added:0},
      {year:2026,balance:26000,added:4000}
    ])`);
    if (rate == null || Math.abs(rate - 0.10) > 0.005) fail.push("20k/4k/26k should be ~10%, got " + rate);
    if (rate != null && rate > 1) fail.push("rate looks like the old 550% bug: " + rate);

    const noAdd = await ev(`window.PaperTrailPreview.yearlyGrowthFromPoints([
      {year:2025,balance:20000,added:0},
      {year:2026,balance:22000,added:0}
    ])`);
    if (noAdd == null || Math.abs(noAdd - 0.10) > 0.005) fail.push("balances only 20k→22k should be ~10%, got " + noAdd);

    const employer = await ev(`window.PaperTrailPreview.yearlyGrowthFromPoints([
      {year:2024,balance:10000,added:0},
      {year:2025,balance:16000,added:5000}
    ])`);
    if (employer == null || Math.abs(employer - 0.10) > 0.005) fail.push("employer-as-added 10k+5k→16k should be ~10%, got " + employer);

    const since = await ev(`window.PaperTrailPreview.growthSinceStartFromPoints([
      {year:2022,balance:10000,added:0},
      {year:2023,balance:12000,added:1700},
      {year:2024,balance:15500,added:2700},
      {year:2025,balance:19800,added:3200},
      {year:2026,balance:26000,added:4000}
    ])`);
    if (since == null || Math.abs(since - 0.075) > 0.008) fail.push("growth since start should be ~7.5%, got " + since);

    if (fail.length) {
      console.error("yearly-growth-test FAILED");
      fail.forEach((f) => console.error(" - " + f));
      process.exit(1);
    }
    console.log("yearly-growth-test passed (~10% for $20k / $4k / $26k)");
  } finally {
    try { chrome.kill(); } catch (e) {}
  }
})().catch((err) => { console.error(err); process.exit(1); });
