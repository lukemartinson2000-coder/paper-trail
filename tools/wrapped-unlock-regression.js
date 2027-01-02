#!/usr/bin/env node
/* Annual Wrapped unlock timing. Synthetic 2026 only.
 * Usage: node tools/wrapped-unlock-regression.js [--base URL] [--shots dir]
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
const PORT = 11020 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function month(year, mo, closed) {
  return {
    year: year, month: mo,
    closedAt: closed ? year + "-" + String(mo).padStart(2, "0") + "-28T12:00:00.000Z" : undefined,
    incomes: [{ id: "pay", name: "Paycheck", amount: 3000, date: year + "-" + String(mo).padStart(2, "0") + "-01" }],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, lines: [{ id: "groc", name: "Groceries", assigned: 400, sortOrder: 0 }] },
      { id: "sav", name: "Savings", system: "savings", sortOrder: 1, lines: [{ id: "chk", name: "Checking", assigned: 200, sortOrder: 0, system: "checking" }] }
    ],
    transactions: [{ id: "f" + mo, payee: "Market", amount: 80, date: year + "-" + String(mo).padStart(2, "0") + "-04", categoryId: "food", lineId: "groc", type: "expense" }]
  };
}
function book(opts) {
  opts = opts || {};
  const months = {};
  for (let m = 1; m <= 12; m++) months["2026-" + m] = month(2026, m, m < 12 || !!opts.closeDec);
  months["2027-1"] = month(2027, 1, false);
  return {
    tab: "budget", year: 2027, month: 1, worthYear: 2026, incomeYear: 2026,
    plan: opts.plan || "premium", theme: opts.theme || "light", envelopeMode: "planned",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: months,
    yearEndReview: opts.review ? { "2026": true } : {},
    wrapReady: opts.seen ? { "2026": { card: true, viewed: true } } : {},
    worth: {
      years: [2025, 2026], notes: {}, income: {},
      lines: [{ id: "brok", name: "Brokerage", kind: "asset", group: "taxable", amounts: { 2025: 20000, 2026: 25000 }, additions: { 2026: 3000 } }]
    }
  };
}
function seedSource(today, state) {
  return `(() => {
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
    window.PT_TEST_TODAY = ${JSON.stringify(today)};
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
    localStorage.setItem("PaperTrail.tourSeen.spend", "1");
    localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
      access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
      user: { id: "u", email: "p@example.com" }
    }));
  })();`;
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-unlock-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function load(today, state, url) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seedSource(today, state) });
      await send("Page.navigate", { url: url || BASE });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
      await sleep(1400);
      await ev(`(() => { const later = document.querySelector('[data-act="wrap-ready-later"]'); if (later) later.click(); const gate = document.getElementById("auth-gate"); if (gate) gate.remove(); })()`);
      await sleep(200);
      if (await ev(`document.querySelector('.tab.active') && document.querySelector('.tab.active').getAttribute('data-tab') !== 'budget'`)) {
        await ev(`document.querySelector('.tab[data-tab=budget]').click()`);
        await sleep(250);
      }
    }
    async function cardInfo() {
      return ev(`(() => {
        const card = document.querySelector("#wrap-lock-card, .wrap-lock-card");
        const btn = card && card.querySelector(".wrap-lock-go");
        const unlock = window.PaperTrailPreview && PaperTrailPreview.wrapUnlockState ? PaperTrailPreview.wrapUnlockState(2026) : null;
        return {
          today: window.PT_TEST_TODAY,
          unlock: unlock,
          locked: !!card,
          copy: card ? (card.innerText || "").replace(/\\s+/g, " ").trim() : "",
          btn: btn ? (btn.innerText || "").replace(/\\s+/g, " ").trim() : "",
          act: btn ? btn.getAttribute("data-act") : "",
          ready: !!document.querySelector(".wrap-ready"),
          banner: ((document.querySelector(".wrap-ready-banner") || {}).innerText || "").replace(/\\s+/g, " ").trim(),
          night: document.body.classList.contains("night"),
          season: document.body.getAttribute("data-season") || document.documentElement.getAttribute("data-season") || "",
          theme: (JSON.parse(localStorage.getItem("PaperTrail.preview.v6") || "{}").theme) || ""
        };
      })()`);
    }
    async function cropCard(file) {
      await ev(`(() => { const gate = document.getElementById("auth-gate"); if (gate) gate.remove(); const card = document.querySelector("#wrap-lock-card, .wrap-lock-card, .wrap-slide"); if (card) card.scrollIntoView({ block: "center" }); })()`);
      await sleep(150);
      const box = await ev(`(() => {
        const card = document.querySelector("#wrap-lock-card, .wrap-lock-card");
        const slide = document.querySelector(".wrap-slide");
        const el = card || slide;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const pad = 10;
        let height = r.height + pad * 2;
        if (!card && slide) {
          const bits = [...slide.querySelectorAll("h2, .wrap-sub, .wrap-kicker, p")];
          const last = bits.length ? bits[bits.length - 1].getBoundingClientRect() : r;
          height = Math.max(80, last.bottom - r.top + pad * 2);
        }
        return { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(390, r.width + pad * 2), height: height, scale: 2 };
      })()`);
      const r = await send("Page.captureScreenshot", { format: "png", clip: box || undefined, captureBeyondViewport: true });
      fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    await load("2027-01-02", book({ closeDec: false, review: false, theme: "light" }));
    const jan2none = await cardInfo();
    if (!jan2none || !jan2none.locked) fail.push("Jan 2 nothing done missing locked card " + JSON.stringify(jan2none));
    if (!jan2none || !/Your 2026 Wrapped unlocks when you wrap December and finish your year-end review/.test(jan2none.copy)) fail.push("Jan 2 copy " + (jan2none && jan2none.copy));
    if (!jan2none || !/or on Jan 7, whichever comes first/.test(jan2none.copy)) fail.push("Jan 2 fallback line " + (jan2none && jan2none.copy));
    if (!jan2none || jan2none.act !== "wrap-lock-december" || !/Wrap December/.test(jan2none.btn)) fail.push("Jan 2 button " + JSON.stringify(jan2none));
    if (jan2none && jan2none.unlock && jan2none.unlock.unlocked) fail.push("Jan 2 nothing done unlocked " + JSON.stringify(jan2none.unlock));
    await cropCard(path.join(SHOTS, "wrap-unlock-locked-light.png"));
    await ev(`document.querySelector('[data-act="wrap-lock-december"]').click()`);
    await sleep(300);
    const decJump = await ev(`(() => ({
      tab: (document.querySelector(".tab.active") || {}).getAttribute && document.querySelector(".tab.active").getAttribute("data-tab"),
      month: ((document.querySelector(".month-jump") || document.querySelector(".month-title") || {}).innerText || ""),
      sheet: ((document.querySelector(".wrap-month-sheet") || {}).innerText || "").replace(/\\s+/g, " ").trim()
    }))()`);
    if (!decJump || !/December/.test(decJump.month + " " + decJump.sheet)) fail.push("Jan 2 wrap December jump " + JSON.stringify(decJump));

    await load("2027-01-02", book({ closeDec: true, review: false, theme: "light" }));
    const jan2review = await cardInfo();
    if (!jan2review || !jan2review.locked) fail.push("Jan 2 December wrapped missing locked card " + JSON.stringify(jan2review));
    if (!jan2review || jan2review.act !== "wrap-lock-review" || !/Start year-end review/.test(jan2review.btn)) fail.push("Jan 2 review button " + JSON.stringify(jan2review));
    if (jan2review && jan2review.unlock && jan2review.unlock.unlocked) fail.push("Jan 2 review missing still unlocked");
    await ev(`document.querySelector('[data-act="wrap-lock-review"]').click()`);
    await sleep(250);
    const reviewSheet = await ev(`((document.querySelector(".year-end-review-sheet") || {}).innerText || "").replace(/\\s+/g, " ").trim()`);
    if (!/year-end review/i.test(reviewSheet) || !/finished my year-end review/.test(reviewSheet)) fail.push("review sheet " + reviewSheet);

    await load("2027-01-03", book({ closeDec: true, review: true, theme: "light" }));
    const jan3 = await cardInfo();
    if (!jan3 || jan3.locked) fail.push("Jan 3 both done still locked " + JSON.stringify(jan3));
    if (!jan3 || !jan3.unlock || !jan3.unlock.unlocked) fail.push("Jan 3 unlock state " + JSON.stringify(jan3 && jan3.unlock));
    const jan3ready = await ev(`!!document.querySelector(".wrap-ready") || /Your 2026 Wrapped is ready/.test((document.querySelector(".wrap-ready-banner") || {}).innerText || "")`);
    if (!jan3ready) {
      await ev(`(() => { const later = document.querySelector('[data-act="wrap-ready-later"]'); if (later) later.click(); })()`);
    }
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(250);
    const recap = await ev(`((document.querySelector('[data-act=open-wrapped]') || {}).innerText || "").replace(/\\s+/g, " ").trim()`);
    if (!/Your 2026 recap/.test(recap)) fail.push("Jan 3 menu recap " + recap);

    await load("2027-01-07", book({ closeDec: false, review: false, theme: "light", seen: true }));
    const jan7 = await cardInfo();
    if (!jan7 || jan7.locked) fail.push("Jan 7 still locked " + JSON.stringify(jan7));
    if (!jan7 || !jan7.unlock || !jan7.unlock.unlocked || !jan7.unlock.jan7Fallback || !jan7.unlock.yearEndSlidesHeld) fail.push("Jan 7 fallback state " + JSON.stringify(jan7 && jan7.unlock));
    await ev(`document.querySelector('.tab[data-tab=stats]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=stats-door][data-door=review]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-act=open-wrapped]').click()`);
    await sleep(400);
    if (await ev(`!!document.querySelector(".wrap-nw-prompt")`)) fail.push("Jan 7 still asked to fill year-end numbers first");
    let nudge = "";
    for (let n = 0; n < 28; n++) {
      await sleep(200);
      const info = await ev(`(() => { const s = document.querySelector(".wrap-slide"); if (!s) return null; return { id: s.getAttribute("data-slide"), text: (s.innerText || "").replace(/\\s+/g, " ").trim() }; })()`);
      if (info && /Finish your year-end review to see this/.test(info.text)) { nudge = info.id + " " + info.text; break; }
      if (!(await ev(`!!document.querySelector('[data-act=wrap-next]')`))) break;
      await ev(`document.querySelector('[data-act=wrap-next]').click()`);
    }
    if (!nudge) fail.push("Jan 7 missing year-end nudge slide");
    await cropCard(path.join(SHOTS, "wrap-unlock-jan7-nudge-light.png"));

    await load("2027-01-02", book({ closeDec: false, review: false, theme: "dark" }));
    const dark = await cardInfo();
    if (!dark || !dark.locked || !dark.night) fail.push("dark locked card " + JSON.stringify(dark));
    await cropCard(path.join(SHOTS, "wrap-unlock-locked-dark.png"));

    await load("2027-01-02", book({ closeDec: false, review: false, theme: "seasonal", plan: "premium" }), BASE + (BASE.indexOf("?") >= 0 ? "&" : "?") + "season=january");
    await sleep(400);
    const seasonal = await ev(`(() => {
      const card = document.querySelector("#wrap-lock-card, .wrap-lock-card");
      return {
        locked: !!card,
        copy: card ? (card.innerText || "").replace(/\\s+/g, " ").trim() : "",
        seasonal: document.body.classList.contains("seasonal") || document.body.classList.contains("season-jan") || !!document.getElementById("season-fx") || !!document.getElementById("season-strip"),
        night: document.body.classList.contains("night"),
        theme: (JSON.parse(localStorage.getItem("PaperTrail.preview.v6") || "{}").theme) || ""
      };
    })()`);
    if (!seasonal || !seasonal.locked) fail.push("seasonal locked card " + JSON.stringify(seasonal));
    await cropCard(path.join(SHOTS, "wrap-unlock-locked-seasonal.png"));
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("WRAPPED UNLOCK FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("wrapped-unlock-regression: ok");
})();
