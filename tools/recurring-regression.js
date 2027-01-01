#!/usr/bin/env node
/* Recurring occurrences and unused starter rows. Synthetic data only.
 * Usage: node tools/recurring-regression.js [--base URL] [--shots dir]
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
const PORT = 10820 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "budget", year: 2026, month: 4, worthYear: 2026, incomeYear: 2026,
  plan: "free", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "active" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: {
    "2026-4": {
      year: 2026, month: 4, leanStart: true, freshStart: true,
      incomes: [{ id: "pay", name: "Paycheck 1", amount: 0, date: "2026-04-01" }],
      categories: [{
        id: "food", name: "Food", sortOrder: 0,
        lines: [
          { id: "groc", name: "Groceries", assigned: 0, sortOrder: 0, starter: true },
          { id: "rest", name: "Restaurants", assigned: 0, sortOrder: 1, starter: true }
        ]
      }],
      transactions: []
    },
    "2026-3": {
      year: 2026, month: 3,
      incomes: [{ id: "pay3", name: "Paycheck 1", amount: 0, date: "2026-03-01" }],
      categories: [{ id: "food3", name: "Food", sortOrder: 0, lines: [{ id: "groc3", name: "Groceries", assigned: 0, sortOrder: 0 }] }],
      transactions: [
        { id: "g1", payee: "Gym", amount: 15, date: "2026-03-01", categoryId: "food3", lineId: "groc3", recurId: "gym", recurDue: "2026-03-01", autoAdded: true },
        { id: "g2", payee: "Gym", amount: 15, date: "2026-03-01", categoryId: "food3", lineId: "groc3", recurId: "gym", recurDue: "2026-03-01", autoAdded: true },
        { id: "mkt", payee: "Corner Market", amount: 18, date: "2026-03-08", categoryId: "food3", lineId: "groc3" }
      ]
    }
  },
  recurring: [
    { id: "rent", active: true, payee: "Rent", amount: 40, type: "expense", frequency: "monthly", nextDate: "2024-01-31", anchorDay: 31, anchorMonth: 1, categoryId: "food", lineId: "groc", categoryName: "Food", lineName: "Groceries", posted: {} },
    { id: "coffee", active: true, payee: "Coffee", amount: 5, type: "expense", frequency: "weekly", nextDate: "2026-03-20", anchorDay: 20, anchorMonth: 3, categoryId: "food", lineId: "groc", categoryName: "Food", lineName: "Groceries", posted: {} },
    { id: "spotify", active: true, payee: "Spotify", amount: 9, type: "expense", frequency: "monthly", nextDate: "2026-04-02", anchorDay: 2, anchorMonth: 4, categoryId: "food", lineId: "groc", categoryName: "Food", lineName: "Groceries", posted: {} },
    { id: "gym", active: true, payee: "Gym", amount: 15, type: "expense", frequency: "monthly", nextDate: "2026-05-01", anchorDay: 1, anchorMonth: 5, categoryId: "food", lineId: "groc", categoryName: "Food", lineName: "Groceries", posted: { "2026-03-01": "auto" } }
  ],
  recurringPending: [],
  worth: { years: [2026], notes: {}, lines: [], income: {} }
};
const SEED = `(() => {
  window.PT_TEST_TODAY = "2026-04-02";
  window.confirm = function () { return true; };
  if (!sessionStorage.getItem("pt-recur-seeded")) {
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
    sessionStorage.setItem("pt-recur-seeded", "1");
  }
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

function bookFrom(raw) {
  const book = JSON.parse(raw);
  const txs = [];
  Object.keys(book.months || {}).forEach((k) => (book.months[k].transactions || []).forEach((tx) => txs.push(tx)));
  return { book, txs };
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-recur-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function readBook() {
      const raw = await ev("localStorage.getItem('PaperTrail.preview.v6')");
      return bookFrom(raw);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 50; i++) { if (await ev("!!document.querySelector('.b-card')")) break; await sleep(150); }

    const first = await readBook();
    const rent = first.book.recurring.filter((r) => r.id === "rent")[0];
    const rentTx = first.txs.filter((t) => t.recurId === "rent");
    const dues = rentTx.map((t) => t.recurDue).sort();
    console.log("rent next", rent && rent.nextDate, "dues", dues.length, "pending", (first.book.recurringPending || []).map((p) => p.payee + " " + p.due).join(", "));
    if (!rent || rent.nextDate !== "2026-03-31") fail.push("rent next date " + (rent && rent.nextDate));
    ["2024-01-31", "2024-02-29", "2025-02-28", "2026-01-31", "2026-02-28"].forEach((due) => {
      const hits = rentTx.filter((t) => t.recurDue === due && t.autoAdded);
      if (hits.length !== 1) fail.push("rent " + due + " count " + hits.length);
    });
    if (rentTx.some((t) => t.recurDue === "2026-03-31")) fail.push("March rent posted before confirm");
    if (dues.length !== 26) fail.push("rent catch-up count " + dues.length);
    const pend = first.book.recurringPending || [];
    if (!pend.some((p) => p.recurId === "rent" && p.due === "2026-03-31")) fail.push("March rent not pending");
    if (!pend.some((p) => p.recurId === "spotify" && p.due === "2026-04-02")) fail.push("due-today Spotify not pending");
    if (first.txs.some((t) => t.recurId === "spotify")) fail.push("Spotify hit the budget before confirm");
    const coffee = first.txs.filter((t) => t.recurId === "coffee").map((t) => t.recurDue).sort();
    if (coffee.join(",") !== "2026-03-20,2026-03-27") fail.push("weekly catch-up " + coffee.join(","));
    if (first.txs.filter((t) => t.recurId === "gym").length !== 1) fail.push("gym duplicate survived");

    const deck0 = await ev(`(() => {
      const card = document.querySelector(".recur-deck-card");
      if (!card) return null;
      return {
        who: (card.querySelector(".recur-deck-who") || {}).textContent || "",
        amt: (card.querySelector(".recur-deck-amt") || {}).textContent || "",
        count: (card.querySelector(".recur-deck-count") || {}).textContent || "",
        k: (card.querySelector(".recur-deck-k") || {}).textContent || "",
        meta: [...card.querySelectorAll(".recur-deck-meta")].map((n) => n.textContent).join(" | "),
        pencil: !!card.querySelector("[data-act=recur-deck-edit]"),
        yes: !!card.querySelector(".recur-deck-round.is-yes"),
        inline: document.querySelectorAll(".recur-card").length
      };
    })()`);
    console.log("deck", JSON.stringify(deck0));
    if (!deck0 || deck0.who !== "Rent" || deck0.count !== "1 of 2" || deck0.k !== "Recurring") fail.push("deck stack " + JSON.stringify(deck0));
    if (!deck0.pencil || !deck0.yes || deck0.inline) fail.push("deck controls " + JSON.stringify(deck0));
    if (deck0.meta.indexOf("Groceries") < 0 || deck0.meta.indexOf("Monthly") < 0) fail.push("deck meta " + deck0.meta);
    await shot("recur-deck-stack.png");
    await ev(`document.querySelector("[data-act=recur-deck-edit]").click()`);
    await sleep(250);
    const editTitle = await ev(`(() => ({
      title: (document.querySelector("#modal h3") || {}).textContent || "",
      submit: (document.querySelector('#modal form.sheet button[type="submit"]') || {}).textContent || ""
    }))()`);
    if (editTitle.title !== "Edit before confirming" || editTitle.submit !== "Confirm") fail.push("pencil edit " + JSON.stringify(editTitle));
    await shot("recur-edit.png");
    await ev(`document.querySelector("[data-act=close-modal]").click()`);
    await sleep(200);
    if (!(await ev(`!!document.querySelector(".recur-deck")`))) fail.push("cancel closed the deck");
    await ev(`document.querySelector(".recur-deck-round.is-yes").click()`);
    await sleep(450);
    const one = await ev(`(() => {
      const card = document.querySelector(".recur-deck-card");
      if (!card) return null;
      return { who: (card.querySelector(".recur-deck-who") || {}).textContent || "", count: (card.querySelector(".recur-deck-count") || {}).textContent || "" };
    })()`);
    console.log("one", JSON.stringify(one));
    if (!one || one.who !== "Spotify" || one.count) fail.push("single card " + JSON.stringify(one));
    const rentPosted = (await readBook()).txs.filter((t) => t.recurId === "rent" && t.recurDue === "2026-03-31" && !t.autoAdded);
    if (rentPosted.length !== 1) fail.push("check did not confirm March rent " + rentPosted.length);
    await shot("recur-deck-one.png");
    await ev(`document.querySelector("[data-act=recur-deck-later]").click()`);
    await sleep(150);
    if (await ev(`!!document.querySelector(".recur-deck")`)) fail.push("later did not dismiss the deck");

    await ev(`document.getElementById('fab-add').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-act=fab-new-tx]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-ed-in=recur]').click()`);
    await sleep(250);
    await ev(`document.querySelector('.ed-recur').scrollIntoView({block:'center'})`);
    await sleep(100);
    const recurOn = await ev(`!!document.querySelector('[data-ed-in=recurFreq]') && (document.querySelector('[data-ed-in=recurFreq]').value === 'monthly')`);
    if (!recurOn) fail.push("recurring frequency did not open");
    await shot("recur-add-sheet.png");
    await ev(`document.querySelector('[data-ed=close]').click()`);
    await sleep(200);

    await ev(`document.querySelector('.tab[data-tab=spend]').click()`);
    await sleep(300);
    if (await ev(`!!document.querySelector(".recur-deck")`)) {
      await ev(`document.querySelector("[data-act=recur-deck-later]").click()`);
      await sleep(150);
    }
    const badge = await ev(`(document.querySelector('.tab-badge') || {}).textContent || ''`);
    const nudge = await ev(`(document.querySelector('.recur-open-row') || {}).textContent || ''`);
    const cards = await ev(`document.querySelectorAll('.recur-card').length`);
    console.log("badge", badge, "nudge", nudge, "cards", cards);
    if (badge !== "1") fail.push("pending badge " + badge);
    if (!/1 to confirm/.test(nudge)) fail.push("nudge row " + nudge);
    if (cards) fail.push("inline ready cards still present");
    await shot("recur-tab.png");

    await ev(`document.querySelector('[data-act=prev-month]').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-act=prev-month]').click()`);
    await sleep(250);
    const auto = await ev(`!![...document.querySelectorAll('.tx-row')].find((r) => /Rent/.test(r.textContent) && /Auto-added/.test(r.textContent))`);
    if (!auto) fail.push("February rent missing the auto-added tag");
    await ev(`([...document.querySelectorAll('.tx-row')].find((r) => /Rent/.test(r.textContent)) || document.body).scrollIntoView({block:'center'})`);
    await sleep(80);
    await shot("recur-auto.png");

    await ev(`document.querySelector('[data-act=next-month]').click()`);
    await sleep(250);
    if (await ev(`!!document.querySelector(".recur-deck")`)) {
      await ev(`document.querySelector("[data-act=recur-deck-later]").click()`);
      await sleep(120);
    }
    const gymLinked = await ev(`(() => {
      const row = [...document.querySelectorAll('.tx-row')].find((r) => /Gym/.test(r.textContent));
      if (row) row.click();
      return !!row;
    })()`);
    await sleep(250);
    const gymRepeat = await ev(`(document.querySelector('.ed-recur-linked') || {}).textContent || ''`);
    if (!gymLinked || !/Repeats monthly/.test(gymRepeat)) fail.push("linked recurring edit " + gymRepeat);
    await ev(`document.querySelector('[data-ed=close]').click()`);
    await sleep(200);
    await ev(`(() => {
      const row = [...document.querySelectorAll('.tx-row')].find((r) => /Corner Market/.test(r.textContent));
      if (row) row.click();
    })()`);
    await sleep(250);
    const makeLabel = await ev(`(document.querySelector('.ed-recur-check') || {}).textContent || ''`);
    if (!/Make recurring/.test(makeLabel)) fail.push("edit sheet missing Make recurring " + makeLabel);
    await ev(`document.querySelector('[data-ed-in=recur]').click()`);
    await sleep(200);
    const freqReady = await ev(`(() => {
      const sel = document.querySelector('[data-ed-in=recurFreq]');
      if (!sel) return null;
      sel.value = 'weekly';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return [...sel.options].map((o) => o.textContent);
    })()`);
    if (!freqReady || freqReady.join("|") !== "Monthly|Weekly|Every 2 weeks|Yearly") fail.push("frequency choices " + JSON.stringify(freqReady));
    await ev(`document.querySelector('form.sheet.ed-add button[type=submit]').click()`);
    await sleep(350);
    const made = await ev(`(() => {
      const book = JSON.parse(localStorage.getItem("PaperTrail.preview.v6") || "{}");
      const tx = ((book.months || {})["2026-3"] || {}).transactions || [];
      const hit = tx.filter((t) => t.id === "mkt")[0];
      const rule = (book.recurring || []).filter((r) => hit && r.id === hit.recurId)[0];
      return { recurId: hit && hit.recurId, payee: rule && rule.payee, amount: rule && rule.amount, frequency: rule && rule.frequency, lineId: rule && rule.lineId, nextDate: rule && rule.nextDate };
    })()`);
    console.log("made", JSON.stringify(made));
    if (!made || made.payee !== "Corner Market" || made.amount !== 18 || made.frequency !== "weekly" || made.lineId !== "groc3") fail.push("make recurring from edit " + JSON.stringify(made));
    await ev(`(() => {
      const row = [...document.querySelectorAll('.tx-row')].find((r) => /Corner Market/.test(r.textContent));
      if (row) row.click();
    })()`);
    await sleep(250);
    const marketRepeat = await ev(`(document.querySelector('.ed-recur-linked') || {}).textContent || ''`);
    if (!/Repeats weekly/.test(marketRepeat)) fail.push("saved recurring edit " + marketRepeat);
    await ev(`document.querySelector('.ed-recur-linked').click()`);
    await sleep(250);
    const ruleEdit = await ev(`(() => ({
      title: (document.querySelector("#modal h3") || {}).textContent || "",
      freq: (document.querySelector('#modal select[name=frequency]') || {}).value || ""
    }))()`);
    if (!ruleEdit || ruleEdit.freq !== "weekly") fail.push("repeats opens rule editor " + JSON.stringify(ruleEdit));
    await ev(`document.querySelector("[data-act=close-modal]").click()`);
    await sleep(200);

    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-act=bar-menu]').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-act=open-recurring]').click()`);
    await sleep(250);
    const rows = await ev(`[...document.querySelectorAll('.recur-row')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim())`);
    console.log("list", rows);
    if (!rows || !rows.some((t) => /Rent/.test(t) && /Monthly/.test(t) && /04\/30\/2026/.test(t))) fail.push("recurring list " + JSON.stringify(rows));
    await shot("recur-list.png");
    const beforeStop = (await readBook()).txs.filter((t) => t.recurId === "rent").length;
    await ev(`[...document.querySelectorAll('.recur-row')].find((r) => /Rent/.test(r.textContent)).querySelector('[data-act=recur-stop]').click()`);
    await sleep(250);
    const stopped = await readBook();
    const rentRule = stopped.book.recurring.filter((r) => r.id === "rent")[0];
    if (!rentRule || rentRule.active !== false) fail.push("rent did not stop");
    if (stopped.txs.filter((t) => t.recurId === "rent").length !== beforeStop) fail.push("stop deleted past rent transactions");
    if ((stopped.book.recurringPending || []).some((p) => p.recurId === "rent")) fail.push("stopped rule left a pending rent");

    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(200);
    for (let i = 0; i < 6; i++) {
      const label = await ev(`(document.querySelector('.month-jump') || {}).textContent || ''`);
      if (/April/.test(label)) break;
      await ev(`document.querySelector('[data-act=next-month]').click()`);
      await sleep(150);
    }
    if (await ev(`!!document.querySelector(".recur-deck")`)) {
      await ev(`document.querySelector("[data-act=recur-deck-later]").click()`);
      await sleep(120);
    }
    await ev(`([...document.querySelectorAll('.b-card-name')].find((n) => n.textContent.replace(/›/g, "").trim() === 'Income') || document.body).click()`);
    await sleep(200);
    const incomeRows = await ev(`(() => {
      const card = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Income');
      if (!card) return null;
      return { inputs: card.querySelectorAll('.line-inline').length, names: card.querySelectorAll('button.line-name').length, text: card.innerText.slice(0, 180) };
    })()`);
    console.log("income", JSON.stringify(incomeRows));
    if (!incomeRows || incomeRows.inputs || !incomeRows.names) fail.push("income rows " + JSON.stringify(incomeRows));
    const incomeCard = await ev(`(() => {
      const card = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Income');
      if (!card) return null;
      const add = card.querySelector('[data-act=add-income]');
      return {
        takeHome: !!card.querySelector('.take-home-line'),
        add: add ? add.textContent.trim() : '',
        quiet: add ? getComputedStyle(add).color : '',
        more: !!card.querySelector('[data-act=income-more]'),
        manual: !!card.querySelector('[data-act=it-true-manual]'),
        trend: card.querySelectorAll('.b-trend-btn').length,
        pay: (card.querySelector('.line-name-ink') || {}).textContent || ''
      };
    })()`);
    console.log("income card", JSON.stringify(incomeCard));
    if (!incomeCard || incomeCard.takeHome || incomeCard.add !== "+ Add a line" || !incomeCard.more || incomeCard.manual || incomeCard.trend || incomeCard.pay !== "Paycheck 1") fail.push("income card " + JSON.stringify(incomeCard));
    const planTrends = await ev(`document.querySelectorAll('.b-trend-btn').length`);
    if (planTrends) fail.push("plan view still has a trend button");
    await shot("plan-no-trend.png");
    await ev(`([...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Income') || document.body).scrollIntoView({block:'start'})`);
    await sleep(80);
    await shot("starter-income.png");
    await ev(`([...document.querySelectorAll('.b-card-name')].find((n) => n.textContent.replace(/›/g, "").trim() === 'Food') || document.body).click()`);
    await sleep(250);
    const starter = await ev(`(() => {
      const card = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Food');
      if (!card) return null;
      const add = card.querySelector('.add-line');
      return {
        inputs: card.querySelectorAll('.line-inline').length,
        names: card.querySelectorAll('button.line-name').length,
        amounts: card.querySelectorAll('button.line-assigned-btn').length,
        note: !!card.querySelector('.line-edit-note'),
        add: add ? add.textContent.trim() : '',
        quiet: add ? getComputedStyle(add).color : '',
        month: (document.querySelector('.month-jump') || {}).textContent || ''
      };
    })()`);
    console.log("starter", JSON.stringify(starter));
    if (!starter || starter.inputs || starter.note || starter.names < 2 || starter.amounts < 2) fail.push("starter rows should match other lines " + JSON.stringify(starter));
    if (!starter || !starter.add || starter.add.indexOf("Add a line") < 0) fail.push("add line missing");
    const colors = await ev(`(() => {
      const rgb = (el) => el ? getComputedStyle(el).color : "";
      const food = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Food');
      const inc = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Income');
      return {
        group: rgb(food && food.querySelector('.b-card-name')),
        total: rgb(food && food.querySelector('.b-card-head .mono')),
        edit: rgb(food && food.querySelector('.line-name-ink')),
        pencil: rgb(food && food.querySelector('.plan-pencil')),
        pay: rgb(inc && inc.querySelector('.line-name-ink')),
        payAmt: rgb(inc && inc.querySelector('.line-assigned-btn')),
        pencils: (inc && inc.querySelectorAll('.plan-pencil').length) || 0
      };
    })()`);
    console.log("colors", JSON.stringify(colors));
    if (!colors || !colors.edit) fail.push("starter line name missing " + JSON.stringify(colors));
    if (!colors.pencils) fail.push("income row missing a pencil");
    await ev(`([...document.querySelectorAll('.b-card-name')].find((n) => n.textContent.replace(/›/g, "").trim() === 'Food') || document.body).scrollIntoView({block:'center'})`);
    await sleep(80);
    await shot("starter-expense.png");
    await ev(`document.querySelector('[data-act=envelope-mode][data-mode=spent]').click()`);
    await sleep(250);
    await ev(`([...document.querySelectorAll('.b-card-name')].find((n) => n.textContent.replace(/›/g, "").trim() === 'Food') || document.body).click()`);
    await sleep(200);
    await ev(`(() => { const more = document.querySelector('[data-act="income-more"]'); if (more) more.click(); })()`);
    await sleep(120);
    const spentTrends = await ev(`document.querySelectorAll('[data-act="open-budget-trend"][data-kind="income"]').length`);
    if (!spentTrends) fail.push("spent view lost the trend button");
    await ev(`(document.querySelector('[data-act="open-budget-trend"]') || document.body).scrollIntoView({block:'center'})`);
    await sleep(80);
    await shot("spent-trend.png");
    await ev(`document.querySelector('[data-act=envelope-mode][data-mode=planned]').click()`);
    await sleep(200);
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(400);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=stats-door][data-door=paystubs]').click()`);
    await sleep(400);
    const payFree = await ev(`(() => ({
      title: (document.querySelector("h2") || {}).textContent || "",
      manual: !!document.querySelector("[data-act=it-true-manual]"),
      lock: !!document.querySelector("[data-act=set-plan]"),
      plan: (JSON.parse(localStorage.getItem("PaperTrail.preview.v6") || "{}").plan) || ""
    }))()`);
    console.log("pay", JSON.stringify(payFree));
    if (!payFree || payFree.plan !== "free" || !payFree.manual || payFree.lock || !/Pay/.test(payFree.title)) fail.push("free pay screen " + JSON.stringify(payFree));
    await shot("pay-free.png");
    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=bar-menu]').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-act=menu-display]').click()`);
    await sleep(100);
    await ev(`document.querySelector('[data-act=set-theme][data-theme=dark]').click()`);
    await sleep(300);
    const night = await ev(`(() => {
      const rgb = (el) => el ? getComputedStyle(el).color : "";
      const food = [...document.querySelectorAll('.b-card')].find((c) => ((c.querySelector('.b-card-name') || {}).textContent || '').replace(/›/g, "").trim() === 'Food');
      return {
        night: document.body.classList.contains("night"),
        group: rgb(food && food.querySelector('.b-card-name')),
        edit: rgb(food && food.querySelector('.line-name-ink')),
        inputs: food ? food.querySelectorAll('.line-inline').length : -1
      };
    })()`);
    console.log("night", JSON.stringify(night));
    if (!night || !night.night) fail.push("night theme did not apply");
    if (night.inputs) fail.push("night starter rows still inline " + JSON.stringify(night));
    if (!night.edit) fail.push("night starter line missing " + JSON.stringify(night));
    await ev(`([...document.querySelectorAll('.b-card-name')].find((n) => n.textContent.replace(/›/g, "").trim() === 'Food') || document.body).scrollIntoView({block:'center'})`);
    await sleep(80);
    await shot("starter-night.png");

    await ev(`document.querySelector('.tab[data-tab=spend]').click()`);
    await sleep(250);
    if (!(await ev(`!!document.querySelector(".recur-deck-card")`))) fail.push("transactions tab did not reopen the deck");
    await ev(`document.querySelector("[data-act=recur-deck-edit]").click()`);
    await sleep(200);
    await ev(`document.querySelector('#modal form.sheet button[type="submit"]').click()`);
    await sleep(300);
    const confirmed = await readBook();
    const spot = confirmed.txs.filter((t) => t.recurId === "spotify");
    const spotRule = confirmed.book.recurring.filter((r) => r.id === "spotify")[0];
    if (spot.length !== 1 || spot[0].autoAdded || spot[0].recurDue !== "2026-04-02") fail.push("spotify confirm " + JSON.stringify(spot));
    if (!spotRule || spotRule.nextDate !== "2026-05-02") fail.push("spotify next " + (spotRule && spotRule.nextDate));
    if ((confirmed.book.recurringPending || []).some((p) => p.recurId === "spotify")) fail.push("confirmed item still pending");
    const again = (await readBook()).txs.filter((t) => t.recurId === "spotify").length;
    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(200);
    await ev(`document.querySelector('.tab[data-tab=spend]').click()`);
    await sleep(250);
    if ((await readBook()).txs.filter((t) => t.recurId === "spotify").length !== again) fail.push("second pass duplicated spotify");

    await send("Page.reload", { ignoreCache: true });
    for (let i = 0; i < 50; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(400);
    const reloaded = await readBook();
    if (reloaded.txs.filter((t) => t.recurId === "rent").length !== beforeStop) fail.push("reload duplicated rent");
    if (reloaded.txs.filter((t) => t.recurId === "spotify").length !== 1) fail.push("reload duplicated spotify");
    if (reloaded.txs.filter((t) => t.recurId === "gym").length !== 1) fail.push("reload duplicated gym");
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("RECURRING FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("recurring-regression: ok");
})();
