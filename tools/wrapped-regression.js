#!/usr/bin/env node
/* Annual Wrapped slide walk. Synthetic 2026 only. Screenshots are the end of the count-up.
 * Usage: node tools/wrapped-regression.js [--base URL] [--shots dir]
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, execFileSync } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765/index.html?nosplash=1");
const SHOTS = arg("--shots", "/opt/cursor/artifacts");
const PORT = 10940 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function iso(y, m, d) { return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }
function wednesday(y, m) {
  for (let d = 1; d <= 28; d++) if (new Date(y, m - 1, d).getDay() === 3) return iso(y, m, d);
  return iso(y, m, 7);
}
const months = {};
const foodAmt = [280, 320, 360, 500, 420, 380, 450, 400, 480, 350, 410, 450];
const saveAmt = [80, 100, 120, 140, 160, 200, 180, 140, 160, 120, 100, 200];
for (let m = 1; m <= 12; m++) {
  const date = wednesday(2026, m);
  const food = foodAmt[m - 1], fun = m === 12 ? 900 : 70, saved = saveAmt[m - 1];
  const giftAssigned = m === 6 ? 225 : 0;
  const txs = [
    { id: "f" + m, payee: "Market", amount: food, date: date, categoryId: "food", lineId: "groc", type: "expense" },
    { id: "h" + m, payee: "Landlord", amount: 150, date: date, categoryId: "home", lineId: "rent", type: "expense" },
    { id: "u" + m, payee: "Cinema", amount: fun, date: date, categoryId: "fun", lineId: "out", type: "expense" },
    { id: "c" + m, payee: "Station", amount: 40, date: date, categoryId: "car", lineId: "gas", type: "expense" },
    { id: "p" + m, payee: "Pharmacy", amount: 30, date: date, categoryId: "health", lineId: "rx", type: "expense" }
  ];
  if (m === 6) {
    txs.push(
      { id: "g1", payee: "Etsy", amount: 85, note: "Mom's birthday", date: date, categoryId: "fun", lineId: "gifts", type: "expense" },
      { id: "g2", payee: "Bookshop", amount: 60, note: "Dad", date: date, categoryId: "fun", lineId: "gifts", type: "expense" },
      { id: "g3", payee: "Target", amount: 40, note: "", date: date, categoryId: "fun", lineId: "gifts", type: "expense" },
      { id: "g4", payee: "Amazon", amount: 25, note: "", date: date, categoryId: "fun", lineId: "gifts", type: "expense" },
      { id: "g5", payee: "Store", amount: 15, note: "Neighbors", date: date, categoryId: "fun", lineId: "gifts", type: "expense" }
    );
  }
  /* Jan–Sep assign every dollar (Trail Set). Oct–Dec leave some unassigned. Savings stays the Checking line only. */
  const everyday = m <= 9 ? 3000 - (food + 150 + fun + 40 + 30 + saved + giftAssigned) : 0;
  months["2026-" + m] = {
    year: 2026, month: m,
    closedAt: m <= 9 || m === 12 ? iso(2026, m, 28) + "T12:00:00.000Z" : undefined,
    incomes: [{ id: "pay", name: "Paycheck 1", amount: 3000, date: iso(2026, m, 1) }],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, lines: [{ id: "groc", name: "Groceries", assigned: food, sortOrder: 0 }] },
      { id: "home", name: "Housing", sortOrder: 1, lines: [{ id: "rent", name: "Rent", assigned: 150, sortOrder: 0 }] },
      { id: "fun", name: "Fun", sortOrder: 2, lines: [{ id: "out", name: "Going out", assigned: fun, sortOrder: 0 }, { id: "gifts", name: "Gifts", assigned: giftAssigned, sortOrder: 1 }] },
      { id: "car", name: "Transport", sortOrder: 3, lines: [{ id: "gas", name: "Gas", assigned: 40, sortOrder: 0 }] },
      { id: "health", name: "Health", sortOrder: 4, lines: [{ id: "rx", name: "Pharmacy", assigned: 30, sortOrder: 0 }] },
      { id: "day", name: "Everyday", sortOrder: 5, lines: [{ id: "misc", name: "Misc", assigned: everyday, sortOrder: 0 }] },
      { id: "sav", name: "Savings", sortOrder: 9, system: "savings", lines: [{ id: "chk", name: "Checking", assigned: saved, sortOrder: 0 }] }
    ],
    transactions: txs
  };
}
const state = {
  tab: "stats", year: 2026, month: 12, worthYear: 2026, incomeYear: 2026, statsDoor: "review",
  plan: "free", theme: "light", envelopeMode: "planned",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: months,
  worth: {
    years: [2025, 2026], notes: {}, income: {},
    lines: [{ id: "brok", name: "Brokerage", kind: "asset", group: "taxable", amounts: { 2025: 20000, 2026: 25000 }, additions: { 2026: 3000 } }]
  },
  yearEndReview: { "2026": true }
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
  if (sessionStorage.getItem("pt-wrap-keep") === "1") {
    window.PT_TEST_TODAY = sessionStorage.getItem("pt-wrap-today") || "2026-12-24";
    return;
  }
  window.PT_TEST_TODAY = "2026-12-06";
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.tourSeen.spend", "1");
  localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
    access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
    user: { id: "u", email: "p@example.com" }
  }));
})();`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-wrap-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function shotFile(file) {
      await ev(`(() => { const gate = document.getElementById('auth-gate'); if (gate) gate.remove(); })()`);
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(1600);
    const dec6 = await ev(`(() => {
      let flags = null;
      try { flags = JSON.parse(localStorage.getItem("PaperTrail.preview.v6")).wrapReady || null; } catch (e) { flags = "err"; }
      return {
        today: window.PT_TEST_TODAY,
        card: !!document.querySelector(".wrap-ready"),
        banner: !!document.querySelector(".wrap-ready-banner"),
        tab: (document.querySelector(".tab.active") || {}).getAttribute ? document.querySelector(".tab.active").getAttribute("data-tab") : "",
        flags: flags
      };
    })()`);
    if (!dec6 || dec6.today !== "2026-12-06") fail.push("dec6 today " + (dec6 && dec6.today));
    if (dec6 && dec6.card) fail.push("ready card on Dec 6");
    if (dec6 && dec6.banner) fail.push("banner on Dec 6");
    if (dec6 && dec6.flags === "err") fail.push("wrapReady read failed on Dec 6");
    if (dec6 && dec6.flags && typeof dec6.flags === "object" && Object.keys(dec6.flags).length) fail.push("wrapReady flags on Dec 6 " + JSON.stringify(dec6.flags));
    if (dec6 && dec6.tab !== "budget") {
      await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
      await sleep(300);
    }
    if (await ev(`!!document.querySelector('.wrap-ready') || !!document.querySelector('.wrap-ready-banner')`)) fail.push("popup or banner on Dec 6 budget");
    const dec6Budget = await ev(`(document.body.innerText || "")`);
    if (/Your 2025|2025 Wrapped/.test(dec6Budget)) fail.push("2025 wrapped on Dec 6 budget");
    await shotFile(path.join(SHOTS, "wrap-v183-budget-dec6.png"));
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(300);
    const dec6Review = await ev(`(() => {
      const list = (document.querySelector(".ar-list") || {}).innerText || "";
      return {
        list: list.replace(/\\s+/g, " ").trim(),
        door: !!document.querySelector('[data-act=open-wrapped]'),
        deck: !!document.querySelector(".wrap-slide"),
        card: !!document.querySelector(".wrap-ready"),
        banner: !!document.querySelector(".wrap-ready-banner")
      };
    })()`);
    if (!dec6Review || dec6Review.door || dec6Review.deck || dec6Review.card || dec6Review.banner) fail.push("Dec 6 review still offers a deck " + JSON.stringify(dec6Review));
    if (!dec6Review || /2025/.test(dec6Review.list) || !/Your 2026 Wrapped unlocks when you wrap December and finish your year-end review/.test(dec6Review.list)) fail.push("Dec 6 review row " + (dec6Review && dec6Review.list));
    await shotFile(path.join(SHOTS, "wrap-v183-review-dec6.png"));
    await ev(`(() => {
      sessionStorage.setItem("pt-wrap-keep", "1");
      sessionStorage.setItem("pt-wrap-today", "2026-12-24");
      return true;
    })()`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    for (let i = 0; i < 30 && !(await ev(`!!document.querySelector('.wrap-ready')`)); i++) await sleep(150);
    if (!(await ev(`!!document.querySelector('.wrap-ready')`))) {
      const txt = await ev(`(document.body.innerText || '').slice(0, 300)`);
      throw new Error("ready card missing\n" + txt);
    }
    const readyTxt = await ev(`(document.querySelector(".wrap-ready") || {}).innerText || ""`);
    if (!/Your 2026 is ready/.test(readyTxt) || !/December 24/.test(readyTxt)) fail.push("ready card " + readyTxt.replace(/\s+/g, " "));
    await shotFile(path.join(SHOTS, "wrap-v183-ready.png"));
    await ev(`document.querySelector('[data-act=wrap-ready-later]').click()`);
    await sleep(250);
    if (!(await ev(`!!document.querySelector('.wrap-ready-banner')`))) fail.push("banner missing after Later");
    const bannerGap = await ev(`(() => {
      const banner = document.querySelector(".wrap-ready-banner");
      const toggle = document.querySelector(".mode-toggle");
      const bar = document.querySelector(".month-bar");
      if (!banner || !toggle || !bar) return null;
      const b = banner.getBoundingClientRect(), t = toggle.getBoundingClientRect(), m = bar.getBoundingClientRect();
      return { above: Math.round(b.top - m.bottom), below: Math.round(t.top - b.bottom), overlap: b.bottom > t.top - 1 };
    })()`);
    if (!bannerGap || bannerGap.overlap || bannerGap.below < 10 || bannerGap.above < 8) fail.push("banner spacing " + JSON.stringify(bannerGap));
    const zeroMoney = await ev(`(() => {
      const P = window.PaperTrailPreview;
      return {
        tiny: P.formatMoney(-0.001, 2),
        negZero: P.formatMoney(-0, 2),
        leftover: P.formatMoney(0.3 - 0.1 - 0.2, 2),
        whole: P.formatMoney(-0.001, 0)
      };
    })()`);
    if (!zeroMoney || zeroMoney.tiny !== "$0.00" || zeroMoney.negZero !== "$0.00" || zeroMoney.leftover !== "$0.00" || zeroMoney.whole !== "$0") fail.push("negative zero money " + JSON.stringify(zeroMoney));
    await shotFile(path.join(SHOTS, "wrap-v179-banner.png"));
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(300);
    await shotFile(path.join(SHOTS, "wrap-v179-review.png"));
    const review = await ev(`(document.querySelector('[data-act=open-wrapped]') || {}).innerText || ''`);
    if (!/Your 2026 recap/.test(review)) fail.push("review row " + review);
    if (!(await ev(`!!document.querySelector('[data-act=open-wrapped]')`))) {
      const txt = await ev(`(document.getElementById('screen') || {}).innerText || ''`);
      throw new Error("wrapped door missing\n" + String(txt).slice(0, 400));
    }
    await ev(`document.querySelector('[data-act=open-wrapped]').click()`);
    const frameDir = "/tmp/pt-wrap-frames-" + Date.now();
    fs.mkdirSync(frameDir, { recursive: true });
    for (let f = 0; f < 13; f++) {
      await shotFile(path.join(frameDir, "f" + String(f).padStart(2, "0") + ".png"));
      await sleep(100);
    }
    try {
      execFileSync("ffmpeg", ["-y", "-framerate", "10", "-i", path.join(frameDir, "f%02d.png"), "-loop", "0", path.join(SHOTS, "wrap-hook-count.gif")], { stdio: "ignore" });
    } catch (e) {
      fail.push("gif " + e.message);
    }
    const seen = [];
    const slideShots = [];
    const slideName = {
      hook: "hook", persona: "money-personality", "cat-5": "category-5", "cat-4": "category-4", "cat-3": "category-3",
      "cat-2": "category-2", "cat-1": "category-1", "spend-all": "full-picture", merchants: "top-5-merchants", gifts: "gifts", months: "biggest-month",
      "a-pastyou": "you-vs-past-you", "tx-count": "transactions-logged", "savings-rate": "savings-rate", stamps: "trail-set",
      "g-networth": "net-worth", "g-contrib": "money-making-money", "cmp-nw": "median-american", close: "share-card"
    };
    let giftsBefore = "";
    for (let n = 0; n < 26; n++) {
      await sleep(1300);
      const info = await ev(`(() => {
        const s = document.querySelector(".wrap-slide");
        if (!s) return null;
        const h = s.querySelector("h2");
        return { id: s.getAttribute("data-slide"), kicker: (s.querySelector(".wrap-kicker") || {}).innerText || "", title: h ? h.innerText : "", example: (s.querySelector(".wrap-example") || {}).innerText || "", help: (s.querySelector(".help-q") || {}).getAttribute ? (s.querySelector(".help-q").getAttribute("data-help") || "") : "" };
      })()`);
      if (!info) { fail.push("missing slide " + n); break; }
      seen.push(info.id + ":" + info.title.replace(/\s+/g, " "));
      if (info.id === "persona" && !/Food is the top spending group/.test(info.help)) fail.push("persona help " + info.help);
      if (info.id === "tx-count" && (info.example || /Example|TODO|Paper Trail users/.test(info.help))) fail.push("tx percentile still present " + info.example + " " + info.help);
      const label = slideName[info.id] || info.id;
      const slideFile = "wrap-181-" + String(n + 1).padStart(2, "0") + "-" + label + ".png";
      await shotFile(path.join(SHOTS, slideFile));
      slideShots.push(String(n + 1).padStart(2, "0") + " " + label + " — " + info.title.replace(/\s+/g, " ").trim());
      if (info.id === "cmp-nw") {
        const face = await ev(`(document.querySelector(".wrap-slide") || {}).innerText || ""`);
        if (/Source:|Federal Reserve|Survey of Consumer/i.test(face)) fail.push("median source still on the slide");
        if (!/Federal Reserve/.test(info.help)) fail.push("median source missing from help");
        await ev(`document.querySelector(".wrap-slide .help-q").click()`);
        await sleep(200);
        const pop = await ev(`(document.querySelector("#help-pop p") || {}).textContent || ""`);
        if (!/Federal Reserve/.test(pop)) fail.push("median popup missing source");
        await shotFile(path.join(SHOTS, "wrap-181-median-source.png"));
        await ev(`(() => { const ok = document.querySelector("[data-help-ok]"); if (ok) ok.click(); })()`);
        await sleep(100);
      }
      if (info.id === "gifts") {
        giftsBefore = info.title.replace(/\s+/g, " ").trim() + " || " + (await ev(`(document.querySelector(".wrap-gifts") || {}).innerText || ""`));
      }
      const bits = await ev(`(() => {
        const s = document.querySelector(".wrap-slide");
        return { bars: s.querySelectorAll(".wrap-mini-col").length, gauge: !!s.querySelector(".wrap-gauge-track"), mark: !!s.querySelector(".wrap-gauge-mark"), stamps: s.querySelectorAll(".wrap-stamp.on").length, miss: s.querySelectorAll(".wrap-stamp-miss").length, card: (s.querySelector(".wrap-share") || {}).innerText || "", rows: [...s.querySelectorAll(".wrap-merch li")].map((li) => li.innerText.replace(/\\s+/g, " ").trim()), gifts: [...s.querySelectorAll(".wrap-gifts li")].map((li) => li.innerText.replace(/\\s+/g, " ").trim()) };
      })()`);
      if (info.id === "merchants") {
        const order = ["Market", "Landlord", "Cinema", "Station", "Pharmacy"];
        if (info.title.replace(/\s/g, "") !== "$4,800") fail.push("merchant headline " + info.title);
        if (bits.rows.length !== 5 || order.some((name, i) => bits.rows[i].indexOf(name) < 0)) fail.push("merchant rows " + bits.rows.join(" | "));
      }
      if (info.id === "hook" && bits.bars !== 12) fail.push("hook bars " + bits.bars);
      if (info.id === "gifts") {
        const head = info.title.replace(/\s+/g, " ").trim();
        if (head !== "5 gifts · $225") fail.push("gift headline " + head);
        if (!bits.gifts.some((row) => /Mom's birthday/.test(row)) || !bits.gifts.some((row) => /Other gifts/.test(row))) fail.push("gift rows " + bits.gifts.join(" | "));
        if (/Dec 30 cocoa/.test(bits.gifts.join(" "))) fail.push("Dec 30 gift showed on Dec 24");
      }
      if (info.id === "persona" && !bits.mark) fail.push("persona gauge");
      if (info.id === "cat-1" && bits.bars !== 12) fail.push("cat bars " + bits.bars);
      if (String(info.id || "").indexOf("cat-") === 0) {
        const stats = await ev(`(() => {
          const box = document.querySelector(".wrap-cat-stats");
          const text = box ? box.innerText.replace(/\\s+/g, " ").trim() : "";
          const nav = document.querySelector(".wrap-nav");
          const boxR = box ? box.getBoundingClientRect() : null;
          const navR = nav ? nav.getBoundingClientRect() : null;
          const cols = box ? [...box.querySelectorAll(".wrap-cat-col")] : [];
          const left = cols[0] ? cols[0].innerText.replace(/\\s+/g, " ").trim() : "";
          const right = cols[1] ? cols[1].innerText.replace(/\\s+/g, " ").trim() : "";
          const freq = ((box && box.querySelector(".wrap-cat-freq")) || {}).innerText || "";
          const divider = cols[1] ? getComputedStyle(cols[1]).borderLeftWidth : "";
          return {
            text,
            left,
            right,
            freq: freq.replace(/\\s+/g, " ").trim(),
            cols: cols.length,
            divider,
            date: /\\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\b|\\b20\\d\\d-\\d\\d-\\d\\d\\b|\\b\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}\\b/.test(text),
            overflow: !!(box && box.scrollWidth > box.clientWidth + 1),
            clearNav: !boxR || !navR || boxR.bottom <= navR.top + 2
          };
        })()`);
        if (!stats.cols || stats.cols !== 2) fail.push("category two-column " + info.id + " " + JSON.stringify(stats));
        if (!/Top subcategories/i.test(stats.left) || !/Top purchases/i.test(stats.right)) fail.push("category column titles " + info.id + " " + stats.left + " | " + stats.right);
        if (stats.divider !== "1px") fail.push("category divider " + info.id + " " + stats.divider);
        if (/Biggest transaction|Most frequent merchant/i.test(stats.text)) fail.push("old stacked category stats " + info.id + " " + stats.text);
        if (info.id === "cat-1") {
          if (!/Groceries/.test(stats.left) || !/\$4,800/.test(stats.left) || !/100% of Food/.test(stats.left)) fail.push("cat-1 subcategories " + stats.left);
          if (!/Market/.test(stats.right) || !/\$500/.test(stats.right) || !/Groceries/.test(stats.right)) fail.push("cat-1 purchases " + stats.right);
          if (!/Most frequent/i.test(stats.freq) || !/Market · 12 visits/.test(stats.freq)) fail.push("cat-1 frequent " + stats.freq);
        }
        if (info.id === "cat-2") {
          if (!/Going out/.test(stats.left) || !/Gifts/.test(stats.left)) fail.push("cat-2 subcategories " + stats.left);
          if (!/Cinema/.test(stats.right) || !/\$900/.test(stats.right)) fail.push("cat-2 purchases " + stats.right);
        }
        if (stats.date) fail.push("category stats showed a date " + info.id + " " + stats.text);
        if (stats.overflow || !stats.clearNav) fail.push("category stats layout " + info.id + " " + JSON.stringify(stats));
      }
      if (info.id === "g-contrib") {
        await sleep(1300);
        const money = await ev(`(() => {
          const s = document.querySelector(".wrap-slide");
          const head = ((s.querySelector("h2") || {}).innerText || "").replace(/\\s+/g, " ").trim();
          const text = (s.innerText || "").replace(/\\s+/g, " ");
          const contrib = (text.match(/Contributions\\s+(\\$[\\d,]+)/) || [])[1] || "";
          const growthM = text.match(/Market (?:growth|loss)\\s+([+−\\-]?\\$[\\d,]+)/);
          const span = text.match(/(\\$[\\d,]+) start of year → (\\$[\\d,]+) end/);
          const n = (t) => Number(String(t || "").replace(/[^0-9.\\-−]/g, "").replace("−", "-")) || 0;
          const growth = growthM ? n(growthM[1]) * (/loss/.test(growthM[0]) || /−|-/.test(growthM[1]) ? -1 : 1) : 0;
          return { head, contrib, start: span ? n(span[1]) : 0, end: span ? n(span[2]) : 0, growth, text };
        })()`);
        const headN = Number(String(money.head || "").replace(/[^0-9]/g, ""));
        const contribN = Number(String(money.contrib || "").replace(/[^0-9]/g, ""));
        if (!headN || headN !== contribN) fail.push("money headline " + money.head + " vs contributions " + money.contrib);
        if (money.start + contribN + money.growth !== money.end) fail.push("start + contributions + growth " + JSON.stringify(money));
      }
      if (info.id === "spend-all") {
        const spend = await ev(`(() => {
          const s = document.querySelector(".wrap-slide");
          const cats = [...s.querySelectorAll(".wrap-spend-cat .wrap-spend-top .nm")].map((el) => el.textContent.trim());
          const pcts = [...s.querySelectorAll(".wrap-spend-cat > .wrap-spend-btn .pc")].map((el) => Number(String(el.textContent).replace("%", "")) || 0);
          const grand = ((s.querySelector(".wrap-spend-grand b") || {}).textContent || "").trim();
          return { cats, pctSum: pcts.reduce((n, x) => n + x, 0), grand, title: ((s.querySelector("h2") || {}).innerText || "").replace(/\\s+/g, " ").trim() };
        })()`);
        if (!spend || spend.title !== "Where your money went in 2026") fail.push("spend-all title " + JSON.stringify(spend));
        if (!spend.cats.length || spend.cats[0] !== "Food") fail.push("spend-all order " + JSON.stringify(spend));
        if (spend.pctSum !== 100) fail.push("spend-all percents " + spend.pctSum);
        if (spend.grand !== "$9,335") fail.push("spend-all total " + spend.grand);
      }
      if (info.id === "stamps" && (info.title.replace(/\s/g, "") !== "9" || bits.stamps !== 9 || bits.miss !== 3)) fail.push("stamps " + info.title + " " + bits.stamps + "/" + bits.miss);
      if (info.id === "close" && (!/Transactions/.test(bits.card) || /Logged/.test(bits.card))) fail.push("share wording " + bits.card.replace(/\s+/g, " "));
      const more = await ev(`!!document.querySelector('[data-act=wrap-next]')`);
      if (!more) break;
      await ev(`document.querySelector('[data-act=wrap-next]').click()`);
      await sleep(150);
    }
    console.log(seen.join("\n"));
    if (!seen.some((s) => s.indexOf("hook:") === 0)) fail.push("no hook");
    if (!seen.some((s) => /Foodie|Investor|Saver|Comeback|Weekend|Planner|Balanced/.test(s))) fail.push("no personality " + seen.join(" | "));
    if (!seen.some((s) => s.indexOf("cat-1:") === 0)) fail.push("no number one category");
    if (!seen.some((s) => s.indexOf("tx-count:") === 0)) fail.push("no transaction count");
    if (!seen.some((s) => s.indexOf("close:") === 0)) fail.push("no share card");
    if (seen.some((s) => /fridge/i.test(s))) fail.push("fridge wording");
    const ids = seen.map((s) => s.split(":")[0]);
    if (ids.indexOf("stamps") !== ids.indexOf("savings-rate") + 1) fail.push("stamp order " + ids.join(","));
    if (ids.indexOf("spend-all") !== ids.indexOf("cat-1") + 1) fail.push("full picture order " + ids.join(","));
    if (ids.indexOf("merchants") < 0 || ids.indexOf("merchant") >= 0) fail.push("merchant slide " + ids.join(","));
    if (ids.indexOf("gifts") !== ids.indexOf("merchants") + 1) fail.push("gift order " + ids.join(","));
    await ev(`document.querySelector('[data-act=wrap-hide-amounts]').click()`);
    await sleep(200);
    const masked = await ev(`(document.querySelector(".wrap-share") || {}).innerText || ""`);
    if (!/••••/.test(masked) || /\$/.test(masked)) fail.push("hide dollars " + masked.replace(/\s+/g, " "));
    await ev(`document.querySelector('[data-act=close-modal]').click()`);
    await sleep(300);
    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(300);
    const afterClose = await ev(`(() => ({
      banner: ((document.querySelector(".wrap-ready-banner") || {}).innerText || "").replace(/\\s+/g, " ").trim(),
      open: !!document.querySelector('.wrap-ready-banner [data-act="wrap-ready-open"]')
    }))()`);
    if (!afterClose || !/Your 2026 Wrapped is ready/.test(afterClose.banner) || !afterClose.open) fail.push("wrapped hidden after close " + JSON.stringify(afterClose));
    await ev(`(() => { sessionStorage.setItem("pt-wrap-keep", "1"); sessionStorage.setItem("pt-wrap-today", "2026-12-24"); return true; })()`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(800);
    if (await ev(`!!document.querySelector(".wrap-ready")`)) fail.push("ready card returned after viewing");
    await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(250);
    const afterReload = await ev(`((document.querySelector(".wrap-ready-banner") || {}).innerText || "").replace(/\\s+/g, " ").trim()`);
    if (!/Your 2026 Wrapped is ready/.test(afterReload)) fail.push("wrapped hidden after reload " + afterReload);
    await ev(`document.querySelector('.wrap-ready-banner [data-act="wrap-ready-open"]').click()`);
    await sleep(400);
    if (await ev(`!!document.querySelector(".wrap-nw-prompt")`)) await ev(`document.querySelector('[data-act="wrap-nw-skip"]').click()`);
    await sleep(400);
    const replay = await ev(`(document.querySelector(".wrap-slide") || {}).getAttribute && document.querySelector(".wrap-slide").getAttribute("data-slide")`);
    if (replay !== "hook") fail.push("wrapped did not reopen " + replay);
    await ev(`document.querySelector('[data-act=close-modal]').click()`);
    await sleep(250);
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(250);
    const reviewAgain = await ev(`((document.querySelector('[data-act=open-wrapped]') || {}).innerText || "").replace(/\\s+/g, " ").trim()`);
    if (!/Your 2026 recap/.test(reviewAgain)) fail.push("annual review wrapped missing after replay " + reviewAgain);
    await ev(`(() => {
      sessionStorage.setItem("pt-wrap-keep", "1");
      sessionStorage.setItem("pt-wrap-today", "2026-12-30");
      const key = "PaperTrail.preview.v6";
      const book = JSON.parse(localStorage.getItem(key));
      const dec = book.months["2026-12"];
      dec.transactions.push({ id: "g-dec30", payee: "Corner shop", amount: 48, note: "Dec 30 cocoa", date: "2026-12-30", categoryId: "fun", lineId: "gifts", type: "expense" });
      localStorage.setItem(key, JSON.stringify(book));
      localStorage.removeItem("PaperTrail.cloud.session");
      return true;
    })()`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=open-wrapped]').click()`);
    let giftsAfter = "";
    for (let n = 0; n < 26; n++) {
      await sleep(1400);
      const info = await ev(`(() => {
        const s = document.querySelector(".wrap-slide");
        if (!s) return null;
        const h = s.querySelector("h2");
        return { id: s.getAttribute("data-slide"), title: h ? h.innerText : "", list: (s.querySelector(".wrap-gifts") || {}).innerText || "" };
      })()`);
      if (info && info.id === "gifts") { giftsAfter = info.title.replace(/\s+/g, " ").trim() + " || " + info.list.replace(/\s+/g, " ").trim(); break; }
      if (!(await ev(`!!document.querySelector('[data-act=wrap-next]')`))) break;
      await ev(`document.querySelector('[data-act=wrap-next]').click()`);
    }
    const proofOk = /5 gifts · \$225/.test(giftsBefore) && !/Dec 30 cocoa/.test(giftsBefore) && /6 gifts · \$273/.test(giftsAfter) && /Dec 30 cocoa/.test(giftsAfter);
    console.log("dec30-proof: " + (proofOk ? "ok" : "FAIL") + " before=[" + giftsBefore.replace(/\s+/g, " ") + "] after=[" + giftsAfter.replace(/\s+/g, " ") + "]");
    if (!proofOk) fail.push("Dec 30 reopen " + giftsBefore + " -> " + giftsAfter);
    console.log("SLIDES\n" + slideShots.join("\n"));
    async function reopen(today) {
      await ev(`(() => { sessionStorage.setItem("pt-wrap-keep", "1"); sessionStorage.setItem("pt-wrap-today", "${today}"); return true; })()`);
      await send("Page.navigate", { url: BASE });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
      await sleep(1600);
    }
    await reopen("2027-06-01");
    if (await ev(`!!document.querySelector(".wrap-ready")`)) await ev(`document.querySelector("[data-act=wrap-ready-later]").click()`);
    await sleep(200);
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(300);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(300);
    const june = await ev(`(() => ({
      row: ((document.querySelector("[data-act=open-wrapped]") || document.querySelector(".ar-wrap-load") || {}).innerText || "").replace(/\\s+/g, " ").trim(),
      list: ((document.querySelector(".ar-list") || {}).innerText || "").replace(/\\s+/g, " ").trim(),
      card: ((document.querySelector(".wrap-ready") || {}).innerText || "").replace(/\\s+/g, " ").trim(),
      banner: ((document.querySelector(".wrap-ready-banner") || {}).innerText || "").replace(/\\s+/g, " ").trim()
    }))()`);
    if (!june || !/Your 2026 recap/.test(june.row) || /2025|2027/.test(june.list + june.card + june.banner)) fail.push("2027-06-01 " + JSON.stringify(june));
    await ev(`(() => {
      sessionStorage.setItem("pt-wrap-keep", "1");
      sessionStorage.setItem("pt-wrap-today", "2027-12-24");
      const key = "PaperTrail.preview.v6";
      const book = JSON.parse(localStorage.getItem(key));
      book.months["2027-12"] = { year: 2027, month: 12, closedAt: "2027-12-28T12:00:00.000Z", incomes: [{ id: "pay", name: "Paycheck 1", amount: 3000, date: "2027-12-01" }], categories: [], transactions: [] };
      book.yearEndReview = Object.assign({}, book.yearEndReview || {}, { "2027": true });
      localStorage.setItem(key, JSON.stringify(book));
      return true;
    })()`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
    await sleep(1600);
    const dec27 = await ev(`((document.querySelector(".wrap-ready") || {}).innerText || "").replace(/\\s+/g, " ").trim()`);
    if (!/Your 2027 is ready/.test(dec27) || /2025/.test(dec27)) fail.push("2027-12-24 card " + dec27);
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("WRAPPED FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("wrapped-regression: ok");
})();
