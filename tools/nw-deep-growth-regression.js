#!/usr/bin/env node
/* Deep Net worth yearly growth rows. Synthetic figures only.
 * 401k $20,000 → $26,000 with $3,000 added and $1,000 employer match is +$2,000 and +10%.
 * Checking with no additions uses the balance change only.
 * Usage: node tools/nw-deep-growth-regression.js [--base URL]
 */
"use strict";
const http = require("http");
const { spawn } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const PORT = 12140 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const state = {
  tab: "stats", statsDoor: "worth", nwView: "deep", year: 2026, month: 11, worthYear: 2026, incomeYear: 2026,
  plan: "premium", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 72000, paychecksPerYear: 26, preTax: [], postTax: [], trueManual: true },
  foo: {}, matters: {},
  months: { "2026-11": { year: 2026, month: 11, incomes: [{ id: "p1", name: "Paycheck 1", amount: 2400, date: "2026-11-01" }], categories: [], transactions: [] } },
  worth: {
    years: [2022, 2023, 2024, 2025, 2026], notes: {}, income: {},
    lines: [
      { id: "cash", name: "Checking", kind: "asset", group: "cash", amounts: { 2022: 8000, 2023: 9000, 2024: 10000, 2025: 11000, 2026: 12000 }, additions: {} },
      { id: "k401", name: "401k", kind: "asset", group: "retirement", amounts: { 2022: 10000, 2023: 12000, 2024: 16000, 2025: 20000, 2026: 26000 }, additions: { 2023: 1700, 2024: 2700, 2025: 3200, 2026: 3000 }, employerMatch: { 2026: 1000 } }
    ]
  },
  annualStatement: {
    filingStatus: "single",
    years: {
      2025: { salary: 65000, match: 3200, dedRetire: 4000 },
      2026: { salary: 72000, match: 3600, dedRetire: 4500 }
    }
  }
};

(async () => {
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-nw-deep-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      window.PT_TEST_TODAY = "2026-12-28";
      localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
      localStorage.setItem("PaperTrail.tourSeen.stats", "1");
      localStorage.removeItem("PaperTrail.lastView.v1");
    })();` });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(120); }
    await sleep(700);
    await ev(`document.querySelector('.tab[data-tab="stats"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="stats-door"][data-door="review"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act="stats-door"][data-door="worth"]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act="stmt-view"][data-view="deep"]').click()`);
    await sleep(300);
    const collapsed = await ev(`document.querySelectorAll(".sg-grid tr.sg-subline").length`);
    if (collapsed) fail.push("deep starts collapsed, saw " + collapsed + " detail rows");
    await ev(`document.querySelector('[data-act="nw-deep-expand"]').click()`);
    await sleep(250);

    const rows = await ev(`(() => {
      function block(name) {
        const trs = [...document.querySelectorAll(".sg-grid tbody tr")];
        const start = trs.findIndex((tr) => ((tr.querySelector(".sg-name") || {}).textContent || "").replace(/\\s+/g, " ").trim().replace(/^[^A-Za-z0-9]+/, "") === name);
        if (start < 0) return null;
        const out = {};
        for (let i = start; i < trs.length; i++) {
          const label = ((trs[i].querySelector(".sg-name") || {}).textContent || "").replace(/\\s+/g, " ").trim();
          const plain = label.replace(/^[^A-Za-z0-9]+/, "");
          if (i > start && /^(Checking|401k|Home|Mortgage|Total |Net worth|ASSETS|CASH|INVESTMENTS|Investments)/.test(plain)) break;
          const cells = [...trs[i].querySelectorAll("td.sg-amt")].map((td) => (td.textContent || "").replace(/\\s+/g, " ").trim());
          out[label] = cells;
        }
        return out;
      }
      return { checking: block("Checking"), k401: block("401k") };
    })()`);

    const k = rows && rows.k401;
    const c = rows && rows.checking;
    if (!k) fail.push("401k block missing " + JSON.stringify(rows));
    if (!c) fail.push("Checking block missing " + JSON.stringify(rows));
    if (k && (k["Yearly growth"] || [])[4] !== "+10%") fail.push("401k 2026 yearly growth " + JSON.stringify(k["Yearly growth"]));
    if (k && (k["Dollar gain"] || [])[4] !== "+$2,000") fail.push("401k 2026 dollar gain " + JSON.stringify(k["Dollar gain"]));
    if (k && (k["Yearly growth"] || [])[3] !== "+5%") fail.push("401k 2025 yearly growth " + JSON.stringify(k["Yearly growth"]));
    if (k && (k["Dollar gain"] || [])[3] !== "+$800") fail.push("401k 2025 dollar gain " + JSON.stringify(k["Dollar gain"]));
    if (c && (c["Yearly growth"] || [])[4] !== "+9%") fail.push("Checking 2026 yearly growth " + JSON.stringify(c["Yearly growth"]));
    if (c && (c["Dollar gain"] || [])[4] !== "+$1,000") fail.push("Checking 2026 dollar gain " + JSON.stringify(c["Dollar gain"]));

    const cashRate = await ev(`window.PaperTrailPreview.growthSinceStartFromPoints([
      {year:2022,balance:8000,added:0},
      {year:2023,balance:9000,added:0},
      {year:2024,balance:10000,added:0},
      {year:2025,balance:11000,added:0},
      {year:2026,balance:12000,added:0}
    ])`);
    const shown = await ev(`(() => {
      function sinceOf(name) {
        const trs = [...document.querySelectorAll(".sg-grid tbody tr")];
        const start = trs.findIndex((tr) => ((tr.querySelector(".sg-name") || {}).textContent || "").replace(/\\s+/g, " ").trim().replace(/^[^A-Za-z0-9]+/, "") === name);
        for (let i = start + 1; i < trs.length; i++) {
          const label = ((trs[i].querySelector(".sg-name") || {}).textContent || "").replace(/\\s+/g, " ").trim();
          if (label === "Growth since start") {
            const cells = [...trs[i].querySelectorAll("td.sg-amt")].map((td) => (td.textContent || "").replace(/\\s+/g, " ").trim()).filter(Boolean);
            return cells[cells.length - 1] || "";
          }
          if (/^(Checking|401k|Total |Net worth)/.test(label.replace(/^[^A-Za-z0-9]+/, ""))) break;
        }
        return "";
      }
      return { k: sinceOf("401k"), c: sinceOf("Checking") };
    })()`);
    const expectK = await ev(`(() => {
      const r = window.PaperTrailPreview.growthSinceStartFromPoints([
        {year:2022,balance:10000,added:0},
        {year:2023,balance:12000,added:1700},
        {year:2024,balance:16000,added:2700},
        {year:2025,balance:20000,added:3200},
        {year:2026,balance:26000,added:4000}
      ]);
      return r;
    })()`);
    if (expectK == null || Math.abs(expectK - 0.075) > 0.008) fail.push("401k money-weighted rate " + expectK);
    if (!shown || !shown.k || shown.k.indexOf("%") < 0) fail.push("401k growth since start missing " + JSON.stringify(shown));
    if (shown && shown.k && expectK != null) {
      const n = parseFloat(String(shown.k).replace("%", ""));
      if (!(Math.abs(n / 100 - expectK) < 0.002)) fail.push("401k growth since start " + shown.k + " vs rate " + expectK);
    }
    if (cashRate != null && shown && shown.c) {
      const n = parseFloat(String(shown.c).replace("%", ""));
      if (!(Math.abs(n / 100 - cashRate) < 0.002)) fail.push("Checking growth since start " + shown.c + " vs rate " + cashRate);
    } else fail.push("Checking growth since start " + JSON.stringify({ cashRate, shown }));

    if (fail.length) {
      console.error("nw-deep-growth-regression FAILED");
      fail.forEach((f) => console.error(" - " + f));
      process.exit(1);
    }
    console.log("nw-deep-growth-regression: ok", JSON.stringify({ k401: shown && shown.k, checking: shown && shown.c, rate: expectK }));
  } finally {
    try { chrome.kill(); } catch (e) {}
  }
})().catch((err) => { console.error(err); process.exit(1); });
