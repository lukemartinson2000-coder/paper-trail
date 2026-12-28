#!/usr/bin/env node
/* Roth vs Traditional preview. Synthetic data in an isolated Chrome profile.
 * Does not clear any existing PaperTrail.preview.v6 outside this profile.
 * Usage: node tools/roth-401k-regression.js [--base URL] [--shots dir]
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
const PORT = 11120 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "stats", year: 2026, month: 12, statsDoor: "dash",
  plan: "free", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", filingStatus: "single", documents: [], birthday: "2000-06-15", retireAge: 65 },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": { year: 2026, month: 12, incomes: [{ id: "pay", name: "Paycheck 1", amount: 8000 }], categories: [
    { id: "home", name: "Housing", lines: [{ id: "rent", name: "Rent", assigned: 2000 }] },
    { id: "sav", name: "Savings", system: "savings", lines: [{ id: "chk", name: "Checking", assigned: 1600 }] }
  ], transactions: [] } },
  worth: { years: [2026], notes: {}, income: {}, lines: [
    { id: "brok", name: "Brokerage", kind: "asset", group: "taxable", amounts: { 2026: 180000 } },
    { id: "housecash", name: "House fund", kind: "asset", group: "cash", amounts: { 2026: 40000 } }
  ] },
  dashboard: { retire: { spend: 100000 }, purchases: [{ id: "house", name: "House down payment", cost: 80000, source: "nw", nwLineId: "housecash" }] }
};
const SEED = `(() => {
  window.PT_TEST_TODAY = "2026-12-05";
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  const orig = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url);
    if (u.indexOf("supabase.co") < 0) return orig.apply(this, arguments);
    return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
  };
})();`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-roth-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
      await ev(`(() => { const gate = document.getElementById('auth-gate'); if (gate) gate.remove(); })()`);
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await ev(`document.querySelector('.tab[data-tab=calc]').click()`);
    for (let i = 0; i < 30 && !(await ev(`document.querySelectorAll(".calc-tile").length === 4`)); i++) await sleep(150);
    if (!(await ev(`document.querySelectorAll(".calc-tile").length === 4`))) {
      const txt = await ev(`(document.getElementById('screen') || {}).innerText || ''`);
      throw new Error("calculators missing\n" + String(txt).slice(0, 500));
    }
    async function openCard(id) {
      let there = await ev(`!!document.getElementById(${JSON.stringify(id)})`);
      if (!there) {
        if (!(await ev(`!!document.querySelector(".calc-tile")`))) {
          await ev(`document.querySelector('[data-dash="calc-back"]').click()`);
          await sleep(150);
        }
        await ev(`document.querySelector('[data-dash="calc-open"][data-id="${id}"]').click()`);
        await sleep(200);
      } else {
        const folded = await ev(`document.getElementById(${JSON.stringify(id)}).classList.contains('dash-folded')`);
        if (folded) await ev(`document.querySelector(${JSON.stringify("#" + id + " [data-dash=fold]")}).click()`);
      }
      await sleep(150);
      await ev(`(() => { const s = document.getElementById('screen'); const c = document.getElementById(${JSON.stringify(id)}); s.scrollTop = c.offsetTop - 8; })()`);
    }
    await openCard("dash-roth");
    const head = await ev(`document.getElementById('roth-headline').innerText`);
    if (!/Roth \+|Trad \+|Even/.test(head)) fail.push("roth headline " + head);
    if (/you should/i.test(await ev(`document.getElementById('calc').innerText`))) fail.push("advice wording");
    await shot("roth-default.png");
    await ev(`document.querySelector('#dash-roth .help-q').click()`);
    await sleep(200);
    const help = await ev(`(document.getElementById('help-pop') || {}).innerText || ''`);
    if (!/What this calculates/i.test(help) || !/How it's calculated/i.test(help) || !/same place|not a recommendation|required minimum/i.test(help) || !/Estimate, not advice/i.test(help)) fail.push("roth help " + help.slice(0, 220));
    await shot("roth-help.png");
    await ev(`document.querySelector('#help-pop [data-help-ok]').click()`);
    await sleep(100);
    await ev(`(() => { const s = document.getElementById('screen'); const c = document.getElementById('roth-chart'); s.scrollTop += c.getBoundingClientRect().top - 70; })()`);
    await sleep(80);
    if (!(await ev(`!!document.querySelector('#roth-chart svg')`))) fail.push("no rmd chart");
    await shot("roth-chart.png");
    await ev(`document.querySelector('[data-dash="calc-more"][data-id="roth"]').click()`);
    await sleep(150);
    await ev(`(() => { const el = document.querySelector('[data-roth=spend]'); el.value = '150000'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(400);
    await openCard("dash-roth");
    const head2 = await ev(`(document.getElementById('roth-headline') || {}).innerText || ''`);
    if (!head2 || head2 === head) fail.push("roth headline did not move: " + head2);
    const spendShown = await ev(`(document.querySelector('[data-roth=spend]') || {}).value || ''`);
    if (spendShown !== "$150,000") fail.push("roth spend did not format " + spendShown);
    if (/\$[\d,]+\.\d/.test(head2)) fail.push("cents in roth headline " + head2);
    await shot("roth-spend-150.png");
    await openCard("dash-fi");
    const fiHead = await ev(`document.getElementById('fi-headline').innerText`);
    if (!/Age \d+|FI now|Not reached/i.test(fiHead)) fail.push("fi headline " + fiHead);
    await ev(`document.querySelector('[data-dash="calc-more"][data-id="fi"]').click()`);
    await sleep(150);
    const fiFields = await ev(`(() => {
      const nw = document.querySelector("[data-fi-num=investable]");
      const income = document.querySelector("[data-fi-num=income]");
      const age = document.querySelector("[data-fi-num=ageNow]");
      const swr = document.querySelector("[data-fi-num=swrPct]");
      return { nw: nw && nw.value, income: income && income.value, age: age && age.value, swr: swr && swr.value, mode: nw && nw.getAttribute("inputmode") };
    })()`);
    console.log("fi-fields", JSON.stringify(fiFields));
    if (!fiFields || !/^\$\d{1,3}(,\d{3})*$/.test(fiFields.nw) || !/^\$\d{1,3}(,\d{3})*$/.test(fiFields.income)) fail.push("fi money fields " + JSON.stringify(fiFields));
    if (fiFields && fiFields.mode !== "numeric") fail.push("fi keypad");
    if (fiFields && (/\$/.test(String(fiFields.age)) || /\$/.test(String(fiFields.swr)))) fail.push("fi age or percent formatted as money");
    await shot("fi-default.png");
    await ev(`(() => { const el = document.querySelector('[data-fi=rate]'); el.value = String(Math.min(60, Number(el.value) + 10)); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(200);
    const fiHead2 = await ev(`document.getElementById('fi-headline').innerText`);
    if (fiHead2 === fiHead) fail.push("fi slider did not move headline: " + fiHead2);
    await shot("fi-slider.png");
    await openCard("dash-buy");
    const buyHead = await ev(`document.getElementById('buy-headline').innerText`);
    const buyText = await ev(`document.getElementById('dash-buy').innerText`);
    if (!/Buying pulls ahead|Renting stays ahead/.test(buyHead)) fail.push("buy headline " + buyHead);
    if (!/10-yr net worth/i.test(buyText) || !/Rent/i.test(buyText)) fail.push("buy sections missing :: " + buyText.slice(0, 400).replace(/\s+/g, " "));
    await ev(`document.querySelector('[data-dash="calc-more"][data-id="buy"]').click()`);
    await sleep(150);
    const buyMore = await ev(`document.getElementById('dash-buy').innerText`);
    if (!/monthly cost to own/i.test(buyMore) || !/10-year net worth/i.test(buyMore)) fail.push("buy breakdown missing :: " + String(buyMore).slice(0, 400).replace(/\s+/g, " "));
    if (/\$[\d,]+\.\d/.test(buyText)) fail.push("cents on buy card");
    const buyFields = await ev(`(() => {
      const price = document.querySelector("[data-buy=price]");
      const down = document.querySelector("[data-buy=down]");
      const rent = document.querySelector("[data-buy=rent]");
      const rate = document.querySelector("[data-buy=ratePct]");
      return { price: price && price.value, down: down && down.value, rent: rent && rent.value, rate: rate && rate.value, mode: price && price.getAttribute("inputmode") };
    })()`);
    console.log("buy-fields", JSON.stringify(buyFields));
    if (!buyFields || !/^\$\d{1,3}(,\d{3})*$/.test(buyFields.price) || !/^\$\d{1,3}(,\d{3})*$/.test(buyFields.down) || !/^\$\d{1,3}(,\d{3})*$/.test(buyFields.rent)) fail.push("buy money fields " + JSON.stringify(buyFields));
    if (buyFields && buyFields.mode !== "numeric") fail.push("buy keypad " + JSON.stringify(buyFields));
    if (buyFields && /\$/.test(String(buyFields.rate))) fail.push("buy rate formatted as money");
    await shot("buy-default.png");
    await ev(`document.querySelector('#dash-buy .help-q').click()`);
    await sleep(200);
    const buyHelp = await ev(`(document.getElementById('help-pop') || {}).innerText || ''`);
    if (!/What this calculates/i.test(buyHelp) || !/How it's calculated/i.test(buyHelp) || !/not a recommendation|down payment|rent/i.test(buyHelp) || !/Estimate, not advice/i.test(buyHelp)) fail.push("buy help " + buyHelp.slice(0, 220));
    await shot("buy-help.png");
    console.log("roth:", head, "->", head2);
    console.log("fi:", fiHead, "->", fiHead2);
    console.log("buy:", buyHead);
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("ROTH FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("roth-401k-regression: ok");
})();
