#!/usr/bin/env node
/* Yearly contribution calculation. Synthetic figures only.
 * Usage: node tools/contrib-year-test.js [--base URL]
 */
"use strict";
const http = require("http");
const { spawn } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const PORT = 12240 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const STUB = {
  payDate: "2026-11-06", gross: 6000, net: 4000, employee401k: 300, employer401k: 120, employer401kBase: 60,
  hsa: 50, employerHsa: 25, federalTax: 400, stateTax: 100, socialSecurity: 200, medicare: 50,
  otherDeductions: [],
  ytd: { gross: 6000, earnings: 6000, employee401k: 300, employer401k: 120, employer401kBase: 60, hsa: 50, employerHsa: 25 }
};

function book(extra) {
  const state = {
    tab: "stats", year: 2026, month: 11, worthYear: 2026, incomeYear: 2026, statsDoor: "worth",
    plan: "premium", theme: "light", envelopeMode: "planned",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: {
      baseSalary: 72000, paychecksPerYear: 26, trueManual: true, paycheckSetupDone: true,
      employer401kMatch: 4, employer401kMatchIsPercent: true, employerMatchKnown: true,
      employer401kBase: 2, employer401kBaseIsPercent: true,
      preTax: [
        { id: "401k", name: "401k", method: "percentGross", value: 6, on: true },
        { id: "hsa", name: "HSA", method: "fixed", value: 1200, on: true }
      ],
      postTax: [{ id: "roth401", name: "Roth 401k", method: "percentGross", value: 2, on: true }],
      trueLines: []
    },
    foo: {}, matters: {},
    months: {
      "2026-11": {
        year: 2026, month: 11,
        incomes: [{ id: "p1", name: "Paycheck", amount: 2400, date: "2026-11-01" }],
        categories: [{ id: "sav", name: "Savings", system: "savings", lines: [
          { id: "roth", name: "Roth IRA", assigned: 100, sortOrder: 0 },
          { id: "kdup", name: "401k extra", assigned: 50, sortOrder: 1 }
        ] }],
        transactions: []
      }
    },
    lineFeeds: { "roth ira": "ira1", "401k extra": "k401" },
    worth: {
      years: [2025, 2026], notes: {}, income: {},
      lines: [
        { id: "k401", name: "Work 401k", kind: "asset", group: "retirement", acctType: "401k", amounts: { 2025: 20000, 2026: 28000 }, additions: {} },
        { id: "rk", name: "Roth work", kind: "asset", group: "retirementAfterTax", acctType: "roth401k", amounts: { 2025: 4000, 2026: 6000 }, additions: {} },
        { id: "hsa1", name: "Health stash", kind: "asset", group: "cash", acctType: "hsa", amounts: { 2025: 1000, 2026: 2500 }, additions: {} },
        { id: "ira1", name: "Roth IRA", kind: "asset", group: "retirementAfterTax", acctType: "rothIra", amounts: { 2025: 8000, 2026: 9500 }, additions: {} },
        { id: "brk", name: "Brokerage", kind: "asset", group: "taxable", acctType: "brokerage", amounts: { 2025: 5000, 2026: 5600 }, additions: { 2026: 200 } }
      ]
    },
    annualStatement: { filingStatus: "single", years: { "2026": { salary: 72000 } } }
  };
  if (extra) extra(state);
  return state;
}

(async () => {
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-contrib-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function boot(state) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
        localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
        localStorage.setItem("PaperTrail.tourSeen.stats", "1");
        localStorage.removeItem("PaperTrail.lastView.v1");
      })();` });
      await send("Page.navigate", { url: BASE });
      for (let i = 0; i < 40; i++) { if (await ev("!!(window.PaperTrailPreview && window.PaperTrailPreview.accountYearContrib)")) break; await sleep(120); }
    }
    await send("Page.enable");
    await send("Runtime.enable");

    await boot(book());
    const setup = await ev(`({
      k: PaperTrailPreview.accountYearContrib("k401", 2026),
      r: PaperTrailPreview.accountYearContrib("rk", 2026),
      h: PaperTrailPreview.accountYearContrib("hsa1", 2026),
      i: PaperTrailPreview.accountYearContrib("ira1", 2026),
      b: PaperTrailPreview.accountYearContrib("brk", 2026),
      w: PaperTrailPreview.wrapYearContrib(2026),
      p: PaperTrailPreview.yearPayrollParts(2026)
    })`);
    if (!setup.p || setup.p.trad.from !== "setup") fail.push("setup is the 401k source " + JSON.stringify(setup.p && setup.p.trad));
    if (!setup.k || Math.abs(setup.k.trad - 4320) > 1) fail.push("6% of 72000 should be 4320, got " + (setup.k && setup.k.trad));
    if (!setup.r || Math.abs(setup.r.roth - 1440) > 1) fail.push("Roth 2% should be 1440, got " + (setup.r && setup.r.roth));
    if (!setup.h || Math.abs(setup.h.hsaYou - 1200) > 1) fail.push("HSA setup 1200, got " + (setup.h && setup.h.hsaYou));
    if (!setup.k || Math.abs(setup.k.erMatch - 2880) > 1) fail.push("match 4% should be 2880, got " + (setup.k && setup.k.erMatch));
    if (!setup.k || Math.abs(setup.k.erBase - 1440) > 1) fail.push("base 2% should be 1440, got " + (setup.k && setup.k.erBase));
    if (!setup.i || !(setup.i.budget >= 100) || setup.i.budget % 100 !== 0) fail.push("linked Roth IRA budget line " + (setup.i && setup.i.budget));
    if (!setup.k || !(setup.k.dups || []).length) fail.push("401k budget line should be flagged as a duplicate");
    if (!setup.k || setup.k.budget) fail.push("duplicate 401k budget line must not be added");
    if (!setup.b || Math.abs(setup.b.extra - 200) > 0.1) fail.push("typed extra on brokerage " + (setup.b && setup.b.extra));
    if (!setup.w || !(setup.w.adds > 0)) fail.push("wrapped split missing " + JSON.stringify(setup.w));
    const deep = setup.k.forGrowth;
    const wrapAdds = setup.w.adds;
    if (!(wrapAdds >= deep)) fail.push("wrapped contributions should include the 401k growth total");

    await boot(book((s) => {
      s.annualStatement.years["2026"].dedRetire = 5000;
      s.annualStatement.years["2026"].dedRoth401 = 800;
      s.annualStatement.years["2026"].match = 900;
      s.annualStatement.years["2026"]._typed = { match: true };
    }));
    const typed = await ev(`PaperTrailPreview.yearPayrollParts(2026)`);
    if (!typed || typed.trad.from !== "typed" || typed.trad.amount !== 5000) fail.push("statement traditional wins " + JSON.stringify(typed && typed.trad));
    if (!typed || typed.roth.amount !== 800) fail.push("statement Roth wins " + JSON.stringify(typed && typed.roth));
    if (!typed || typed.erMatch.amount !== 900) fail.push("statement employer wins " + JSON.stringify(typed && typed.erMatch));

    await boot(book((s) => {
      s.profile.documents = [{ id: "doc1", slot: "payStubs", payStubConfirmed: true, payStubPending: STUB }];
    }));
    const stubs = await ev(`PaperTrailPreview.yearPayrollParts(2026)`);
    if (!stubs || stubs.trad.from !== "stubs") fail.push("stubs beat setup " + JSON.stringify(stubs && stubs.trad));
    if (!stubs || !(stubs.hsaYou.amount > 0) || !(stubs.hsaEr.amount > 0)) fail.push("HSA employee and employer from stubs " + JSON.stringify(stubs));

    await boot(book((s) => {
      s.worth.lines[0].employerMatch = { 2026: 1000 };
      s.worth.lines[0].employerBase = { 2026: 400 };
    }));
    const acctEr = await ev(`PaperTrailPreview.accountYearContrib("k401", 2026)`);
    if (!acctEr || acctEr.erMatch !== 1000 || acctEr.erBase !== 400) fail.push("account match and base stay separate " + JSON.stringify(acctEr && { m: acctEr.erMatch, b: acctEr.erBase }));

    await boot(book((s) => {
      s.worth.lines[4].additions = { 2026: 300 };
      s.worth.lines[4].addedFull = { 2026: true };
    }));
    const full = await ev(`PaperTrailPreview.accountYearContrib("brk", 2026)`);
    if (!full || !full.fullTotal || full.added !== 300) fail.push("full total replaces automatic " + JSON.stringify(full));

    await boot(book((s) => {
      s._addedSplit106 = true;
      s.worth.lines[4].additions = { 2026: 3000 };
      s.worth.lines[4].addedLegacy = { 2026: true };
    }));
    const legacy = await ev(`PaperTrailPreview.accountYearContrib("brk", 2026)`);
    if (!legacy || !legacy.legacy || legacy.added !== 3000) fail.push("legacy typed total stays " + JSON.stringify(legacy));

    await boot(book((s) => {
      s.worth.lines[3].additions = { 2026: 250 };
      s.worth.lines[4].additions = { 2026: -250 };
    }));
    const xfer = await ev(`({ i: PaperTrailPreview.accountYearContrib("ira1", 2026), b: PaperTrailPreview.accountYearContrib("brk", 2026) })`);
    if (!xfer.i || xfer.i.transfer !== 250) fail.push("transfer in is not a new contribution " + JSON.stringify(xfer.i));

    await boot(book((s) => {
      s.worth.lines[2].employerMatch = { 2026: 25 };
      s.profile.documents = [{ id: "doc1", slot: "payStubs", payStubConfirmed: true, payStubPending: STUB }];
    }));
    const hsa = await ev(`PaperTrailPreview.accountYearContrib("hsa1", 2026)`);
    if (!hsa || hsa.hsaEr !== 25) fail.push("HSA employer counted once " + JSON.stringify(hsa && { you: hsa.hsaYou, er: hsa.hsaEr, added: hsa.added }));
    if (hsa && hsa.added !== hsa.forGrowth) fail.push("HSA growth uses the same added total");

    const growth = await ev(`(() => {
      const line = { id: "k401" };
      return PaperTrailPreview.accountYearContrib("k401", 2026);
    })()`);
    if (!growth || !(growth.forGrowth > 0)) fail.push("401k yearly growth total missing");

    if (fail.length) {
      console.error("contrib-year-test FAILED");
      fail.forEach((f) => console.error(" - " + f));
      process.exit(1);
    }
    console.log("contrib-year-test passed");
  } finally {
    try { chrome.kill(); } catch (e) {}
  }
})().catch((err) => { console.error(err); process.exit(1); });
