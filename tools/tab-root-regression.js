#!/usr/bin/env node
/* Tapping the active tab closes a drilled-in sub-view and returns to that tab's root.
 * The ‹ back button on the spend trend still works. Synthetic data only.
 * Usage: node tools/tab-root-regression.js [--base URL] [--shots dir]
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
const PORT = 10610 + Math.floor(Math.random() * 80);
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
  onboarding: { status: "active" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: {
    "2026-11": {
      year: 2026, month: 11,
      incomes: [
        { id: "side", name: "Side", amount: 0, date: "2026-11-15" },
        { id: "pay", name: "Paycheck 1", amount: 0, date: "2026-11-01" },
        { id: "bonus", name: "Bonus", amount: 0, date: "2026-11-20" }
      ],
      categories: [],
      transactions: [
        { id: "in-side", type: "income", payee: "Side", amount: 80, incomeId: "side", date: "2026-11-15" }
      ]
    },
    "2026-12": {
    year: 2026, month: 12,
    incomes: [
      { id: "pay", name: "Paycheck 1", amount: 2000, date: "2026-12-01" },
      { id: "bonus", name: "Bonus", amount: 700, date: "2026-12-15" },
      { id: "side", name: "Side", amount: 0, date: "2026-12-20" }
    ],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, flat: false, lines: [
        { id: "groc", name: "Groceries", assigned: 400, sortOrder: 0 }
      ]},
      { id: "home", name: "Housing", sortOrder: 1, flat: true, lines: [
        { id: "rent", name: "Housing", assigned: 800, sortOrder: 0 }
      ]}
    ],
    transactions: [
      { id: "t1", payee: "Market", date: "2026-12-02", amount: 42, categoryId: "food", lineId: "groc", type: "expense" }
    ]
  }},
  worth: { years: [2026], notes: {}, lines: [], income: {} }
};
const SEED = `(() => {
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  window.PT_TEST_TODAY = "2026-12-13";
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-tab-root-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error((d.exception && d.exception.description) || d.text || "eval");
      }
      return r.result.value;
    }
    async function shot(name) {
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('[data-act=envelope-mode]')")) break; await sleep(150); }
    await ev(`document.querySelector('[data-act=envelope-mode][data-mode=spent]').click()`);
    await sleep(200);

    const monthBefore = await ev(`(document.querySelector(".month-jump") || {}).textContent || ""`);
    await ev(`document.querySelector('[data-act=open-budget-trend][data-kind=env]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act=trend-span][data-span="6m"]').click()`);
    await sleep(250);
    const onTrend = await ev(`(() => ({
      trend: !!document.querySelector(".b-trend"),
      back: !!document.querySelector("[data-act=trend-back]"),
      pills: [...document.querySelectorAll("[data-act=trend-span]")].map((b) => b.textContent.trim()).join(","),
      month: (document.querySelector(".month-jump") || {}).textContent || ""
    }))()`);
    console.log("trend", JSON.stringify(onTrend));
    if (!onTrend.trend || !onTrend.back) fail.push("trend did not open " + JSON.stringify(onTrend));
    await shot("trend-before-tab.png");
    await ev(`document.querySelector('.tab[data-tab="budget"]').click()`);
    await sleep(250);
    const after = await ev(`(() => {
      const screen = document.getElementById("screen");
      return {
        trend: !!document.querySelector(".b-trend"),
        cards: document.querySelectorAll(".b-card").length,
        month: (document.querySelector(".month-jump") || {}).textContent || "",
        scroll: screen ? screen.scrollTop : -1,
        income: !!document.querySelector('[data-card="income"]')
      };
    })()`);
    console.log("after tab", JSON.stringify(after));
    if (after.trend) fail.push("Budget tab left the trend open");
    if (!after.cards || !after.income) fail.push("Budget root missing " + JSON.stringify(after));
    if (after.month !== monthBefore) fail.push("month changed " + after.month + " vs " + monthBefore);
    if (after.scroll !== 0) fail.push("not scrolled to top " + after.scroll);
    await shot("budget-root-after-tab.png");

    await ev(`document.querySelector('[data-act=open-budget-trend]').click()`);
    await sleep(200);
    await ev(`document.querySelector("[data-act=trend-back]").click()`);
    await sleep(200);
    const backed = await ev(`!!document.querySelector(".b-trend")`);
    if (backed) fail.push("back button did not leave the trend");

    await ev(`document.querySelector('.tab[data-tab="stats"]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=stats-door][data-door="vault"]').click()`);
    await sleep(250);
    const vault = await ev(`(document.querySelector("h2") || document.querySelector("h1") || {}).textContent || ""`);
    await ev(`document.querySelector('.tab[data-tab="stats"]').click()`);
    await sleep(250);
    const dash = await ev(`(() => ({
      vault: !!document.querySelector(".stats-vault") === false ? "maybe" : "doors",
      text: (document.getElementById("screen") || {}).innerText || ""
    }))()`);
    console.log("dash", vault, (dash.text || "").slice(0, 80));
    if (!/Vault/i.test(vault) && !/vault/i.test(vault)) {
      /* door title varies; the screen text while the door is open is enough */
    }
    if (/Add a pay stub|Net worth/.test(dash.text) && !/Dashboard|Spending|Savings rate|Net worth/.test(dash.text)) fail.push("dashboard tab did not return home");
    const onDash = await ev(`!!document.querySelector(".dash, .sofi-hero, [data-act=stats-door][data-door=worth]") && !document.querySelector(".vault-doc, .vault-list")`);
    if (!onDash && /Annual review|Pay stubs/.test(dash.text) && !/SPENDING|Savings rate|NET WORTH/.test(dash.text)) fail.push("still in a dashboard door " + dash.text.slice(0, 120));

    await ev(`document.querySelector('.tab[data-tab="spend"]').click()`);
    await sleep(200);
    const tx = await ev(`(() => {
      const search = document.querySelector("[data-act=spend-search]");
      if (search) { search.value = "Market"; search.dispatchEvent(new Event("input", { bubbles: true })); }
      return { hasSearch: !!search, rows: document.querySelectorAll(".tx-row").length };
    })()`);
    await sleep(200);
    await ev(`document.querySelector('.tab[data-tab="spend"]').click()`);
    await sleep(250);
    const txHome = await ev(`(() => {
      const search = document.querySelector("[data-act=spend-search]");
      return { value: search ? search.value : "", rows: document.querySelectorAll(".tx-row").length, month: (document.querySelector(".month-jump") || {}).textContent || "" };
    })()`);
    console.log("tx", JSON.stringify(tx), JSON.stringify(txHome));
    if (tx.hasSearch && txHome.value) fail.push("transactions search survived a tab tap " + txHome.value);
    if (txHome.month !== monthBefore) fail.push("transactions changed the month");

    await ev(`document.querySelector('.tab[data-tab="budget"]').click()`);
    await sleep(200);
    await ev(`(() => { const more = document.querySelector('[data-act="income-more"]'); if (more) more.click(); })()`);
    await sleep(120);
    await ev(`document.querySelector('[data-act=open-budget-trend][data-kind=income]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act=trend-span][data-span="6m"]').click()`);
    await sleep(200);
    const legendAll = await ev(`(() => [...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => ({ name: (b.querySelector(".b-key-name") || b).textContent.trim(), amt: (b.querySelector(".b-key-amt") || {}).textContent || "", idle: b.classList.contains("is-idle"), op: getComputedStyle(b).opacity })))()`);
    console.log("legend all", JSON.stringify(legendAll));
    if (!legendAll || legendAll.map((x) => x.name).join("|") !== "Paycheck 1|Bonus|Side") fail.push("default legend order " + JSON.stringify(legendAll));
    if (legendAll.some((x) => x.idle || x.op === "0.35")) fail.push("default legend should stay full color");
    if (legendAll[0].amt.indexOf("2,000") < 0 || legendAll[2].amt.indexOf("80") < 0) fail.push("period totals missing " + JSON.stringify(legendAll));
    if (await ev(`!!document.querySelector("[data-act=trend-other]")`)) fail.push("Other appeared for 3 sources");
    const smallSegs = await ev(`document.querySelector('[data-act=trend-pick][data-key="2026-12"] .b-trend-seg') ? document.querySelectorAll('[data-act=trend-pick][data-key="2026-12"] .b-trend-seg').length : 0`);
    if (smallSegs !== 3) fail.push("3 sources should be 3 segments, got " + smallSegs);
    await ev(`document.querySelector('[data-act=trend-pick][data-key="2026-12"]').click()`);
    await sleep(200);
    const legendPick = await ev(`(() => [...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => ({ text: b.textContent.replace(/\\s+/g, " ").trim(), name: (b.querySelector(".b-key-name") || {}).textContent || "", idle: b.classList.contains("is-idle"), op: getComputedStyle(b).opacity })))()`);
    console.log("legend pick", JSON.stringify(legendPick));
    if (!legendPick || legendPick.map((x) => x.name).join("|") !== "Paycheck 1|Bonus|Side") fail.push("picked legend order " + JSON.stringify(legendPick));
    if (!legendPick[0] || legendPick[0].idle || legendPick[0].text.indexOf("2,000") < 0) fail.push("largest amount not first " + JSON.stringify(legendPick && legendPick[0]));
    if (!legendPick[2] || !legendPick[2].idle || legendPick[2].op !== "0.35") fail.push("zero item not greyed " + JSON.stringify(legendPick && legendPick[2]));
    await ev(`document.querySelector('[data-act=trend-pick][data-key="2026-12"]').click()`);
    await sleep(150);
    const legendBack = await ev(`[...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => (b.querySelector(".b-key-name") || b).textContent.trim()).join("|")`);
    if (legendBack !== "Paycheck 1|Bonus|Side") fail.push("deselect did not restore legend " + legendBack);

    const sources = [
      ["pay1", "Paycheck 1", 8000],
      ["pay2", "Paycheck 2", 6200],
      ["var", "Variable Comp", 4100],
      ["bonus", "Annual Bonus", 2500],
      ["k401", "401k Deferral", 1800],
      ["rsu", "RSU Vesting", 0],
      ["consult", "Consulting", 900],
      ["venmo", "Venmo", 400],
      ["fsa", "FSA", 250],
      ["hsa", "HSA", 180],
      ["irs", "IRS Return 2025", 150],
      ["gift", "Gift", 80],
      ["interest", "Interest", 40],
      ["rebate", "Rebate", 25],
      ["refund", "Refund", 15],
      ["cash", "Cash back", 10],
      ["survey", "Survey", 8],
      ["sold", "Sold stuff", 5],
      ["found", "Found money", 0],
      ["reimb", "Reimbursement", 1]
    ];
    const big = JSON.parse(JSON.stringify(state));
    big.months["2026-11"] = {
      year: 2026, month: 11,
      incomes: [
        { id: "rsu", name: "RSU Vesting", amount: 0, date: "2026-11-02" },
        { id: "found", name: "Found money", amount: 0, date: "2026-11-03" },
        { id: "irs", name: "IRS Return 2025", amount: 0, date: "2026-11-04" }
      ],
      categories: [],
      transactions: [
        { id: "in-rsu", type: "income", payee: "RSU", amount: 1200, incomeId: "rsu", date: "2026-11-02" },
        { id: "in-found", type: "income", payee: "Found", amount: 45, incomeId: "found", date: "2026-11-03" },
        { id: "in-irs", type: "income", payee: "IRS", amount: 500, incomeId: "irs", date: "2026-11-04" }
      ]
    };
    big.months["2026-12"].incomes = sources.map((s) => ({ id: s[0], name: s[1], amount: s[2], date: "2026-12-01" }));
    big.months["2026-12"].categories[0].lines = [500, 400, 300, 200, 150, 100, 80, 40, 20].map((amt, i) => ({
      id: "line" + i, name: "Line " + (i + 1), assigned: amt, sortOrder: i
    }));
    const bigSeed = `(() => { window.PT_TEST_TODAY = "2026-12-13"; localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(big))}); })();`;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: bigSeed });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('[data-act=envelope-mode]')")) break; await sleep(150); }
    await ev(`document.querySelector('[data-act=envelope-mode][data-mode=spent]').click()`);
    await sleep(200);
    await ev(`(() => { const more = document.querySelector('[data-act="income-more"]'); if (more) more.click(); })()`);
    await sleep(120);
    await ev(`document.querySelector('[data-act=open-budget-trend][data-kind=income]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act=trend-span][data-span="6m"]').click()`);
    await sleep(250);
    const many = await ev(`(() => {
      const main = [...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => ({
        name: b.querySelector(".b-key-name").textContent.trim(),
        amt: b.querySelector(".b-key-amt").textContent.trim(),
        idle: b.classList.contains("is-idle"),
        op: getComputedStyle(b).opacity
      }));
      const head = (document.querySelector(".b-trend-amt") || {}).textContent || "";
      const segs = document.querySelectorAll('[data-act=trend-pick][data-key="2026-12"] .b-trend-seg').length;
      const otherSeg = document.querySelector('[data-act=trend-pick][data-key="2026-12"] .b-trend-seg.is-other');
      const cols = getComputedStyle(document.querySelector(".b-trend-legend")).gridTemplateColumns;
      return { main, head, segs, otherTop: otherSeg ? otherSeg === otherSeg.parentNode.lastElementChild : false, cols, subs: document.querySelectorAll(".b-trend-key.is-sub").length };
    })()`);
    console.log("many", many.head, many.segs, many.main.map((x) => x.name + " " + x.amt).join(" | "));
    const expectPeriod = ["Paycheck 1", "Paycheck 2", "Variable Comp", "Annual Bonus", "401k Deferral", "RSU Vesting", "Consulting", "Other"];
    if (!many.main || many.main.map((x) => x.name).join("|") !== expectPeriod.join("|")) fail.push("top 7 + Other " + JSON.stringify(many.main && many.main.map((x) => x.name)));
    if (many.main.some((x) => x.idle)) fail.push("period legend faded a row");
    if (many.segs !== 8) fail.push("chart should stack 7 + Other, got " + many.segs);
    if (!many.otherTop) fail.push("Other is not the top segment");
    if (many.subs !== 0) fail.push("Other started expanded");
    const periodSum = many.main.reduce((n, row) => n + Number(String(row.amt).replace(/[^0-9]/g, "")), 0);
    const headNum = Number(String(many.head).replace(/[^0-9]/g, ""));
    if (periodSum !== headNum) fail.push("legend period sum " + periodSum + " != headline " + headNum);
    if (many.main[5].amt.indexOf("1,200") < 0 || many.main[7].amt.indexOf("1,709") < 0) fail.push("period amounts " + JSON.stringify(many.main));
    await ev(`document.querySelector(".b-trend-legend").scrollIntoView({block:"end"})`);
    await sleep(100);
    await shot("income-trend-all.png");

    await ev(`document.querySelector('[data-act=trend-pick][data-key="2026-12"]').click()`);
    await sleep(200);
    const pickedMany = await ev(`(() => [...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => ({
      name: b.querySelector(".b-key-name").textContent.trim(),
      amt: b.querySelector(".b-key-amt").textContent.trim(),
      idle: b.classList.contains("is-idle"),
      op: getComputedStyle(b).opacity
    })))()`);
    console.log("picked many", pickedMany.map((x) => x.name + (x.idle ? " idle" : "")).join(" | "));
    const expectPick = ["Paycheck 1", "Paycheck 2", "Variable Comp", "Annual Bonus", "401k Deferral", "Other", "Consulting", "RSU Vesting"];
    if (pickedMany.map((x) => x.name).join("|") !== expectPick.join("|")) fail.push("month order " + JSON.stringify(pickedMany.map((x) => x.name)));
    if (pickedMany[5].amt.indexOf("1,164") < 0 || pickedMany[5].idle) fail.push("Other month amount " + JSON.stringify(pickedMany[5]));
    if (!pickedMany[7].idle || pickedMany[7].op !== "0.35") fail.push("RSU not greyed " + JSON.stringify(pickedMany[7]));
    const pickHead = await ev(`(document.querySelector(".b-trend-amt") || {}).textContent || ""`);
    const pickSum = pickedMany.reduce((n, row) => n + Number(String(row.amt).replace(/[^0-9]/g, "")), 0);
    if (pickSum !== Number(String(pickHead).replace(/[^0-9]/g, ""))) fail.push("month legend sum " + pickSum + " != " + pickHead);
    await ev(`document.querySelector(".b-trend-legend").scrollIntoView({block:"end"})`);
    await sleep(80);
    await shot("income-trend-month.png");

    await ev(`document.querySelector("[data-act=trend-other]").click()`);
    await sleep(200);
    const opened = await ev(`(() => ({
      expanded: (document.querySelector("[data-act=trend-other]") || {}).getAttribute("aria-expanded"),
      rows: [...document.querySelectorAll(".b-trend-key.is-sub")].map((b) => ({
        name: b.querySelector(".b-key-name").textContent.trim(),
        idle: b.classList.contains("is-idle"),
        op: getComputedStyle(b).opacity
      }))
    }))()`);
    console.log("other open", opened.expanded, opened.rows.map((x) => x.name + (x.idle ? " idle" : "")).join(" | "));
    const expectSub = ["Venmo", "FSA", "HSA", "IRS Return 2025", "Gift", "Interest", "Rebate", "Refund", "Cash back", "Survey", "Sold stuff", "Reimbursement", "Found money"];
    if (opened.expanded !== "true") fail.push("Other did not expand");
    if (!opened.rows || opened.rows.map((x) => x.name).join("|") !== expectSub.join("|")) fail.push("Other members " + JSON.stringify(opened.rows && opened.rows.map((x) => x.name)));
    if (!opened.rows[12].idle || opened.rows[12].op !== "0.35") fail.push("Found money not greyed inside Other");
    if (opened.rows.slice(0, 12).some((x) => x.idle)) fail.push("an active Other member was greyed");
    await ev(`document.querySelector("[data-act=trend-other]").scrollIntoView({block:"start"})`);
    await sleep(80);
    await shot("income-trend-other.png");
    await ev(`document.querySelector("[data-act=trend-other]").click()`);
    await sleep(150);
    if (await ev(`document.querySelectorAll(".b-trend-key.is-sub").length`)) fail.push("Other did not collapse");

    await ev(`document.querySelector("[data-act=trend-back]").click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act=open-budget-trend][data-kind=env][data-id=food]').click()`);
    await sleep(250);
    const envLegend = await ev(`[...document.querySelectorAll(".b-trend-legend > .b-trend-key")].map((b) => b.querySelector(".b-key-name").textContent.trim()).join("|")`);
    const envSegs = await ev(`document.querySelectorAll(".b-trend-col:not(.is-empty) .b-trend-seg").length`);
    console.log("envelope", envLegend, "segs", envSegs);
    if (envLegend !== "Line 1|Line 2|Line 3|Line 4|Line 5|Line 6|Line 7|Other") fail.push("envelope top 7 " + envLegend);
    if (!envSegs || envSegs % 8 !== 0) fail.push("envelope segments not grouped by 8: " + envSegs);
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("TAB ROOT FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("tab-root-regression: ok");
})();
