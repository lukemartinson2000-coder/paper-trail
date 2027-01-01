#!/usr/bin/env node
/* Fill expenses from a full year of Budget months. Synthetic figures only.
 * Usage: node tools/fill-expenses-test.js [--base URL]
 */
"use strict";
const http = require("http");
const { spawn } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const PORT = 11920 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function monthRec(m, spent) {
  return {
    year: 2026, month: m,
    incomes: [{ id: "pay" + m, name: "Paycheck", amount: 4000, date: "2026-" + String(m).padStart(2, "0") + "-01" }],
    categories: [{ id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: 500, sortOrder: 0 }] }],
    transactions: spent ? [{ id: "t" + m, payee: "Market", date: "2026-" + String(m).padStart(2, "0") + "-04", amount: spent, categoryId: "food", lineId: "g" }] : []
  };
}

(async () => {
  const fail = [];
  const months = {};
  for (let m = 1; m <= 12; m++) months["2026-" + m] = monthRec(m, 100);
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-fill-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
        tab: "stats", statsDoor: "statement", year: 2026, month: 12, incomeYear: 2026, isView: "simple",
        plan: "free", theme: "light",
        policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
        onboarding: { status: "done" },
        profile: { name: "Preview", documents: [] },
        compensation: { baseSalary: 0, paychecksPerYear: 12, preTax: [], postTax: [] },
        foo: {}, matters: {},
        months: months,
        worth: { years: [2026], notes: {}, lines: [], income: {} },
        annualStatement: { filingStatus: "single", years: { "2026": { salary: 48000 } } }
      }))});
      localStorage.setItem("PaperTrail.tourSeen.stats", "1");
    })();` });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!(window.PaperTrailPreview && window.PaperTrailPreview.yearBudgetSpending)")) break; await sleep(150); }
    const monthsN = await ev("window.PaperTrailPreview.budgetMonthsInYear(2026)");
    const spent = await ev("window.PaperTrailPreview.yearBudgetSpending(2026)");
    if (monthsN !== 12) fail.push("expected 12 budget months, got " + monthsN);
    if (Math.abs(spent - 1200) > 0.02) fail.push("year spending should be 1200, got " + spent);
    const short = await ev("window.PaperTrailPreview.budgetMonthsInYear(2025)");
    if (short !== 0) fail.push("a year with no budget months should be 0, got " + short);
    if (fail.length) {
      console.error("fill-expenses-test FAILED");
      fail.forEach((f) => console.error(" - " + f));
      process.exit(1);
    }
    console.log("fill-expenses-test passed (12 months, $1,200 spending)");
  } finally {
    try { chrome.kill(); } catch (e) {}
  }
})().catch((err) => { console.error(err); process.exit(1); });
