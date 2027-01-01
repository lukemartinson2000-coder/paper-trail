#!/usr/bin/env node
/* Costco expense opens expense envelopes. The income picker has a Back control
 * that returns to the add form without clearing what was typed.
 * Synthetic data only. Usage: node tools/costco-picker-regression.js [--base URL] [--shots dir]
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
const PORT = 10420 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "budget", year: 2026, month: 12, worthYear: 2026, incomeYear: 2026,
  plan: "free", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": {
    year: 2026, month: 12,
    incomes: [
      { id: "pay1", name: "Paycheck 1", amount: 2637.87, date: "2026-12-01" },
      { id: "pay2", name: "Paycheck 2", amount: 2637.89, date: "2026-12-15" }
    ],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, lines: [{ id: "groc", name: "Groceries", assigned: 400, sortOrder: 0 }] },
      { id: "home", name: "Housing", sortOrder: 1, lines: [{ id: "rent", name: "Rent", assigned: 1500, sortOrder: 0 }] }
    ],
    transactions: []
  } },
  worth: { years: [2026], notes: {}, lines: [{ id: "chk", name: "Checking", kind: "asset", group: "cash", amounts: { 2026: 1000 } }], income: {} }
};
const SEED = `(() => {
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.tourSeen.spend", "1");
  localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
    access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
    user: { id: "u", email: "p@example.com" }
  }));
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
})();`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-costco-picker-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("(() => { const f = document.getElementById('fab-add'); return !!(f && !f.hidden); })()")) break; await sleep(150); }
    await ev(`(() => { document.getElementById("fab-add").click(); const n = document.querySelector('[data-act="fab-new-tx"]'); if (n) n.click(); })()`);
    await sleep(300);
    await ev(`["4","2","0","0"].forEach(function (k) { document.querySelector('[data-ed="key"][data-k="'+k+'"]').click(); })`);
    await ev(`(() => { const p = document.querySelector('[data-ed-in="payee"]'); p.focus(); p.value = "Costco"; p.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await sleep(150);
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(200);
    const expense = await ev(`(() => {
      const back = document.querySelector("[data-ed='picker-back']");
      const br = back ? back.getBoundingClientRect() : null;
      return {
        hint: (document.querySelector(".ed-picker-hint") || {}).textContent || "",
        names: [...document.querySelectorAll(".ed-item-label")].map((n) => n.textContent),
        back: !!back,
        backLeft: br ? Math.round(br.left) : -1,
        titleLeft: Math.round((document.querySelector(".ed-picker h3") || { getBoundingClientRect: () => ({ left: 0 }) }).getBoundingClientRect().left)
      };
    })()`);
    console.log("expense", JSON.stringify(expense));
    if (!expense || /paycheck/i.test(expense.hint) || expense.names.indexOf("Groceries") < 0 || expense.names.indexOf("Paycheck 1") >= 0) fail.push("Costco expense picker " + JSON.stringify(expense));
    if (!expense || !expense.back || !(expense.backLeft >= 0 && expense.backLeft < expense.titleLeft)) fail.push("back control " + JSON.stringify(expense));
    await shot("picker-costco-envelopes.png");
    await ev(`document.querySelector("[data-ed='picker-back']").click()`);
    await sleep(200);
    const backExpense = await ev(`(() => ({
      picker: !!document.querySelector(".ed-picker"),
      payee: (document.querySelector('[data-ed-in="payee"]') || {}).value || "",
      amt: (document.querySelector(".ed-amt-v") || {}).textContent || ""
    }))()`);
    if (!backExpense || backExpense.picker || backExpense.payee !== "Costco" || !/\$42\.00/.test(backExpense.amt)) fail.push("back from expense " + JSON.stringify(backExpense));

    await ev(`document.querySelector('[data-ed="type"][data-type="income"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(200);
    const income = await ev(`(() => ({
      hint: (document.querySelector(".ed-picker-hint") || {}).textContent || "",
      names: [...document.querySelectorAll(".ed-item-label")].map((n) => n.textContent),
      back: !!document.querySelector("[data-ed='picker-back']")
    }))()`);
    console.log("income", JSON.stringify(income));
    if (!income || !/paycheck/i.test(income.hint) || income.names.join("|") !== "Paycheck 1|Paycheck 2" || !income.back) fail.push("income picker " + JSON.stringify(income));
    await shot("picker-back-control.png");
    await ev(`(() => { const s = document.querySelector(".ed-search"); s.value = "zzzz"; s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await sleep(100);
    await ev(`document.querySelector("[data-ed='picker-back']").click()`);
    await sleep(250);
    const restored = await ev(`(() => ({
      picker: !!document.querySelector(".ed-picker"),
      payee: (document.querySelector('[data-ed-in="payee"]') || {}).value || "",
      amt: (document.querySelector(".ed-amt-v") || {}).textContent || "",
      typeOn: (document.querySelector(".ed-switch .on") || {}).textContent || ""
    }))()`);
    if (!restored || restored.picker || restored.payee !== "Costco" || !/\$42\.00/.test(restored.amt) || restored.typeOn !== "Income") fail.push("back keeps typed fields " + JSON.stringify(restored));
    await ev(`document.querySelector('[data-ed="type"][data-type="expense"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(200);
    const again = await ev(`(() => ({
      hint: (document.querySelector(".ed-picker-hint") || {}).textContent || "",
      names: [...document.querySelectorAll(".ed-item-label")].map((n) => n.textContent),
      q: (document.querySelector(".ed-search") || {}).value || ""
    }))()`);
    if (!again || /paycheck/i.test(again.hint) || again.names.indexOf("Groceries") < 0 || again.q) fail.push("expense after leaving income " + JSON.stringify(again));
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("COSTCO PICKER FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("costco-picker-regression: ok");
})();
