#!/usr/bin/env node
/* Calculators tab plus the December snowflake contrast. Synthetic data only.
 * Usage: node tools/calc-tab-regression.js [--base URL] [--shots dir]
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
const PORT = 10840 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function book(theme) {
  return {
    tab: "budget", year: 2027, month: 12, theme: theme, statsDoor: "dash",
    plan: "premium", envelopeMode: "remaining", wrapReady: { "2026": { card: true, viewed: true }, "2027": { card: true, viewed: true } },
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", filingStatus: "single", documents: [], birthday: "1990-04-02", retireAge: 65 },
    compensation: { baseSalary: 90000, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: { "2027-12": {
      year: 2027, month: 12,
      incomes: [{ id: "pay", name: "Paycheck", amount: 5000, date: "2026-12-01" }],
      categories: [
        { id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: 400, sortOrder: 0 }] },
        { id: "sav", name: "Savings", system: "savings", sortOrder: 1, lines: [{ id: "h", name: "House fund", assigned: 300, sortOrder: 0 }] }
      ],
      transactions: []
    }},
    worth: { years: [2026], notes: {}, income: {}, lines: [
      { id: "brok", name: "Brokerage", kind: "asset", group: "taxable", amounts: { 2026: 80000 } }
    ]},
    dashboard: { retire: { spend: 60000, ageNow: 36 } }
  };
}
function seed(theme) {
  return `(() => {
    window.PT_TEST_TODAY = "2027-12-13";
    const orig = window.fetch;
    window.fetch = function (url, opts) {
      const u = String(url);
      if (u.indexOf("supabase.co") < 0) return orig.apply(this, arguments);
      return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    };
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(book(theme)))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
    localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
      access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
      user: { id: "u", email: "p@example.com" }
    }));
  })();`;
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-calc-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function shot(name, clip) {
      await ev(`(() => { const g = document.getElementById("auth-gate"); if (g) g.remove(); })()`);
      const r = await send("Page.captureScreenshot", Object.assign({ format: "png" }, clip ? { clip: clip } : {}));
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    async function boot(theme) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seed(theme) });
      await send("Page.navigate", { url: BASE });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.tab')")) break; await sleep(150); }
      await sleep(500);
      await ev(`(() => { const later = document.querySelector('[data-act="wrap-ready-later"]'); if (later) later.click(); })()`);
      await sleep(150);
    }
    function rgb(c) {
      const m = String(c || "").match(/[\d.]+/g);
      return m ? m.slice(0, 3).map(Number) : [0, 0, 0];
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await boot("seasonal");
    const tabs = await ev(`(() => {
      const bar = document.getElementById("tab-bar").getBoundingClientRect();
      const items = [...document.querySelectorAll(".tab")].map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.getAttribute("data-tab"), text: b.textContent.trim(), w: Math.round(r.width), overflow: b.scrollWidth > b.clientWidth + 1, cut: r.right > bar.right + 1 };
      });
      return { n: items.length, items, bar: { x: bar.x, y: bar.y, w: bar.width, h: bar.height } };
    })()`);
    console.log("tabs", JSON.stringify(tabs));
    if (!tabs || tabs.n !== 4 || tabs.items.map((t) => t.text).join(",") !== "Budget,Transactions,Dashboard,Calculators") fail.push("tabs " + JSON.stringify(tabs));
    if (tabs && tabs.items.some((t) => t.overflow || t.cut)) fail.push("tab label clipped " + JSON.stringify(tabs.items));
    await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await sleep(200);
    const narrow = await ev(`(() => [...document.querySelectorAll(".tab")].map((b) => ({ text: b.textContent.trim(), overflow: b.scrollWidth > b.clientWidth + 1 })))()`);
    console.log("tabs-375", JSON.stringify(narrow));
    if (!narrow || narrow.some((t) => t.overflow)) fail.push("375 tab label clipped " + JSON.stringify(narrow));
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(150);
    await shot("calc-tabbar.png", { x: 0, y: Math.max(0, tabs.bar.y - 4), width: 390, height: Math.min(120, tabs.bar.h + 12), scale: 2 });

    const flake = await ev(`(() => {
      const el = document.querySelector(".s-flake path");
      const strip = document.querySelector(".season-strip");
      if (!el || !strip) return { missing: true, night: document.body.classList.contains("night") };
      const stroke = getComputedStyle(el).stroke;
      const bg = getComputedStyle(strip).backgroundColor;
      const box = strip.getBoundingClientRect();
      return { stroke, bg, night: document.body.classList.contains("night"), box: { x: box.x, y: box.y, w: box.width, h: box.height } };
    })()`);
    console.log("flake-light", JSON.stringify(flake));
    if (!flake || flake.missing) fail.push("light snowflake missing " + JSON.stringify(flake));
    else {
      const s = rgb(flake.stroke), b = rgb(flake.bg);
      const dist = Math.abs(s[0] - b[0]) + Math.abs(s[1] - b[1]) + Math.abs(s[2] - b[2]);
      if (dist < 80) fail.push("light snowflake too close to the bar " + JSON.stringify(flake) + " dist " + dist);
      if (flake.night) fail.push("December seasonal should stay light");
      await shot("topbar-snowflake-light.png", { x: Math.max(0, flake.box.x), y: Math.max(0, flake.box.y - 2), width: Math.min(390, flake.box.w), height: flake.box.h + 6, scale: 2 });
    }

    let sleighBudget = false;
    for (let i = 0; i < 25 && !sleighBudget; i++) {
      sleighBudget = await ev(`!!document.getElementById("season-santa") && document.getElementById("phone").classList.contains("season-dec")`);
      if (!sleighBudget) await sleep(150);
    }
    console.log("sleigh-budget", sleighBudget);
    if (!sleighBudget) fail.push("sleigh missing on Budget");
    const sleighHit = await ev(`(() => {
      const santa = document.getElementById("season-santa");
      const toggle = document.querySelector(".mode-toggle");
      if (!santa || !toggle) return { missing: true };
      const a = santa.getBoundingClientRect(), b = toggle.getBoundingClientRect();
      const overlap = a.bottom > b.top + 1 && a.top < b.bottom - 1 && a.right > b.left && a.left < b.right;
      return { overlap, santaTop: Math.round(a.top), santaBottom: Math.round(a.bottom), toggleTop: Math.round(b.top) };
    })()`);
    console.log("sleigh-hit", JSON.stringify(sleighHit));
    if (!sleighHit || sleighHit.missing || sleighHit.overlap) fail.push("sleigh covers the mode toggle " + JSON.stringify(sleighHit));
    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(400);
    const sleighOff = await ev(`(() => {
      const el = document.getElementById("season-santa");
      const fx = document.getElementById("season-fx");
      const shown = !!(el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0);
      return { present: !!el, shown, snow: fx && fx.getAttribute("data-kind"), phoneDec: document.getElementById("phone").classList.contains("season-dec") };
    })()`);
    console.log("sleigh-calc", JSON.stringify(sleighOff));
    if (!sleighOff || sleighOff.present || sleighOff.shown || sleighOff.phoneDec) fail.push("sleigh still on Calculators " + JSON.stringify(sleighOff));
    if (!sleighOff || sleighOff.snow !== "snow") fail.push("falling snow left Calculators");
    const calc = await ev(`(() => {
      const ids = [...document.querySelectorAll(".calc-tile")].map((s) => s.getAttribute("data-id"));
      const dash = document.getElementById("dash");
      return { ids, sections: document.querySelectorAll("#calc > section").length, dashHas: dash ? ["dash-ret", "dash-roth", "dash-fi", "dash-buy"].filter((id) => dash.querySelector("#" + id)).length : 0 };
    })()`);
    console.log("calc", JSON.stringify(calc));
    if (!calc || calc.ids.join(",") !== "dash-ret,dash-roth,dash-fi,dash-buy" || calc.sections) fail.push("calc tiles " + JSON.stringify(calc));
    const retFold = await ev(`(document.querySelector('[data-dash="calc-open"][data-id="dash-ret"]') || {}).innerText || ""`);
    if (!/MY NUMBER/.test(retFold) || !/\$[\d,]+/.test(retFold)) fail.push("folded retirement headline " + retFold.slice(0, 160).replace(/\s+/g, " "));
    const tileShape = await ev(`(() => [...document.querySelectorAll(".calc-tile")].map((b) => ({
      k: !!(b.querySelector(".calc-tile-k") && b.querySelector(".calc-tile-big") && b.querySelector(".calc-tile-chev")),
      status: !!(b.querySelector(".calc-tile-status"))
    })))()`);
    if (!tileShape || tileShape.length !== 4 || tileShape.some((t) => !t.k || !t.status)) fail.push("tile structure " + JSON.stringify(tileShape));
    await shot("calc-tab.png");

    await ev(`document.querySelector('[data-tab="stats"]').click()`);
    await sleep(250);
    const sleighDash = await ev(`!!document.getElementById("season-santa") || document.getElementById("phone").classList.contains("season-dec")`);
    if (sleighDash) fail.push("sleigh on Dashboard");
    const dashGone = await ev(`!!document.getElementById("dash-ret") || !!document.getElementById("dash-roth") || !!document.getElementById("dash-fi") || !!document.getElementById("dash-buy")`);
    if (dashGone) fail.push("calculators still on the dashboard");
    const dashKeep = await ev(`!!document.getElementById("dash-est") || !!document.querySelector(".debt-card") || !!document.getElementById("dash-ret")`);
    if (!dashKeep) fail.push("dashboard lost its other cards");
    await shot("dash-after.png");

    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-ret"]').click()`);
    await sleep(250);
    await ev(`(() => { const s = document.getElementById("screen"); const c = document.getElementById("dash-ret"); s.scrollTop = Math.max(0, c.offsetTop - 8); })()`);
    await shot("calc-tab-retirement-open.png");
    const retMoney = await ev(`(() => {
      const spend = document.querySelector("[data-dashmoney=spend]");
      const age = document.querySelector("[data-dashnum=retireAge]");
      const pct = document.querySelector("[data-dashpct]");
      const card = document.getElementById("dash-ret").innerText;
      return { spend: spend && spend.value, mode: spend && spend.getAttribute("inputmode"), age: age && age.value, pct: pct && pct.value, cents: /\\$[\\d,]+\\.\\d/.test(card) };
    })()`);
    console.log("ret-money", JSON.stringify(retMoney));
    if (!retMoney || !/^\$\d{1,3}(,\d{3})*$/.test(retMoney.spend)) fail.push("retirement spend format " + JSON.stringify(retMoney));
    if (!retMoney || retMoney.mode !== "numeric") fail.push("retirement spend keypad " + JSON.stringify(retMoney));
    if (retMoney && (/\$/.test(retMoney.age) || /\$/.test(retMoney.pct))) fail.push("age or percent formatted as money " + JSON.stringify(retMoney));
    if (retMoney && retMoney.cents) fail.push("cents on retirement card");
    await ev(`(() => { const s = document.getElementById("screen"); const el = document.querySelector("[data-dashmoney=spend]"); s.scrollTop += el.getBoundingClientRect().top - 230; })()`);
    await shot("calc-inputs-retirement.png");

    await ev(`document.querySelector('[data-dash="calc-back"]').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-roth"]').click()`);
    await sleep(200);
    const clear = await ev(`(() => {
      const s = document.getElementById("screen");
      const pair = document.querySelector(".roth-pair, .calc-vs");
      const bar = document.getElementById("tab-bar").getBoundingClientRect();
      s.scrollTop += pair.getBoundingClientRect().bottom - (bar.top - 28);
      const bottom = pair.getBoundingClientRect().bottom;
      const only = [...document.querySelectorAll("#calc > section")].map((s) => s.id);
      return { bottom: Math.round(bottom), bar: Math.round(bar.top), gap: Math.round(bar.top - bottom), only };
    })()`);
    console.log("roth-clear", JSON.stringify(clear));
    if (!clear || clear.gap < 12) fail.push("roth comparison under the tab bar " + JSON.stringify(clear));
    if (!clear || clear.only.join(",") !== "dash-roth") fail.push("more than one calculator open " + JSON.stringify(clear));
    await shot("calc-tab-roth-open.png");
    await ev(`document.querySelector('[data-dash="calc-more"][data-id="roth"]').click()`);
    await sleep(200);
    const rothMoney = await ev(`(() => {
      const spend = document.querySelector("[data-roth=spend]");
      const age = document.querySelector("[data-roth=ageNow]");
      const pct = document.querySelector("[data-roth=fed]");
      const card = document.getElementById("dash-roth").innerText;
      return { spend: spend && spend.value, mode: spend && spend.getAttribute("inputmode"), age: age && age.value, pct: pct && pct.value, cents: /\\$[\\d,]+\\.\\d/.test(card) };
    })()`);
    console.log("roth-money", JSON.stringify(rothMoney));
    if (!rothMoney || !/^\$\d{1,3}(,\d{3})*$/.test(rothMoney.spend)) fail.push("roth spend format " + JSON.stringify(rothMoney));
    if (rothMoney && (/\$/.test(String(rothMoney.age)) || /\$/.test(String(rothMoney.pct)))) fail.push("roth age or percent formatted as money " + JSON.stringify(rothMoney));
    if (rothMoney && rothMoney.cents) fail.push("cents on roth card");

    await ev(`document.querySelector('[data-dash="calc-back"]').click()`);
    await sleep(150);
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-buy"]').click()`);
    await sleep(250);
    await ev(`document.querySelector('[data-dash="calc-more"][data-id="buy"]').click()`);
    await sleep(200);
    const buyMoney = await ev(`(() => {
      const price = document.querySelector("[data-buy=price]");
      const rate = document.querySelector("[data-buy=ratePct]");
      const term = document.querySelector("[data-buy=term]");
      price.focus();
      price.value = "$450,000";
      price.dispatchEvent(new Event("input", { bubbles: true }));
      const pasted = price.value;
      price.value = "480000";
      price.dispatchEvent(new Event("input", { bubbles: true }));
      const typed = price.value;
      price.blur();
      return { pasted, typed, rate: rate && rate.value, term: term && term.value, mode: price.getAttribute("inputmode") };
    })()`);
    await sleep(350);
    const buyAfter = await ev(`(() => {
      const price = document.querySelector("[data-buy=price]");
      const card = document.getElementById("dash-buy").innerText;
      return { price: price && price.value, cents: /\\$[\\d,]+\\.\\d/.test(card), saved: (JSON.parse(localStorage.getItem("PaperTrail.preview.v6")).buyRent || {}).price };
    })()`);
    console.log("buy-money", JSON.stringify(buyMoney), JSON.stringify(buyAfter));
    if (!buyMoney || buyMoney.pasted !== "$450,000" || buyMoney.typed !== "$480,000") fail.push("buy price typing " + JSON.stringify(buyMoney));
    if (!buyMoney || buyMoney.mode !== "numeric") fail.push("buy price keypad");
    if (buyMoney && (/\$/.test(String(buyMoney.rate)) || /\$/.test(String(buyMoney.term)))) fail.push("buy rate or term formatted as money " + JSON.stringify(buyMoney));
    if (!buyAfter || buyAfter.price !== "$480,000" || buyAfter.saved !== 480000) fail.push("buy price did not save " + JSON.stringify(buyAfter));
    if (buyAfter && buyAfter.cents) fail.push("cents on buy card");
    await ev(`(() => { const s = document.getElementById("screen"); const el = document.querySelector("[data-buy=price]"); s.scrollTop += el.getBoundingClientRect().top - 220; })()`);
    await shot("calc-inputs-buy.png");

    await send("Page.navigate", { url: "about:blank" });
    await sleep(200);
    await send("Page.navigate", { url: BASE.split("#")[0].split("?")[0] + "?nosplash=1#dash-fi" });
    for (let i = 0; i < 40; i++) { if (await ev(`document.querySelector('.tab.active') && document.querySelector('.tab.active').getAttribute('data-tab') === 'calc'`)) break; await sleep(150); }
    await sleep(300);
    const link = await ev(`(() => {
      const tab = document.querySelector(".tab.active");
      const fi = document.getElementById("dash-fi");
      return { tab: tab && tab.getAttribute("data-tab"), open: !!(fi && !document.querySelector(".calc-tile")), hash: location.hash };
    })()`);
    console.log("link", JSON.stringify(link));
    if (!link || link.tab !== "calc" || !link.open || link.hash) fail.push("old card link " + JSON.stringify(link));
    const fiCopy = await ev(`(document.getElementById("dash-fi") || {}).innerText || ""`);
    if (!/financial independence/i.test(fiCopy) || !/investments can cover your spending/i.test(fiCopy)) fail.push("fi title " + fiCopy.slice(0, 220).replace(/\s+/g, " "));

    await boot("dark");
    await ev(`document.querySelector('[data-tab="calc"]').click()`);
    await sleep(250);
    const dark = await ev(`document.body.classList.contains("night") && document.querySelector(".tab.active").getAttribute("data-tab") === "calc" && document.querySelectorAll(".calc-tile").length === 4`);
    if (!dark) fail.push("dark calculators did not open");
    await shot("calc-tab-dark.png");
    await ev(`document.querySelector('[data-dash="calc-open"][data-id="dash-ret"]').click()`);
    await sleep(250);
    await ev(`(() => { const s = document.getElementById("screen"); const el = document.querySelector("[data-dashmoney=spend]"); s.scrollTop += el.getBoundingClientRect().top - 230; })()`);
    const darkSpend = await ev(`document.querySelector("[data-dashmoney=spend]").value`);
    if (!/^\$\d{1,3}(,\d{3})*$/.test(darkSpend || "")) fail.push("dark spend format " + darkSpend);
    await shot("calc-inputs-dark.png");
    await ev(`document.querySelector('[data-tab="budget"]').click()`);
    await sleep(300);
    const flakeDark = await ev(`(() => {
      const el = document.querySelector(".s-flake path");
      const strip = document.querySelector(".season-strip") || document.querySelector(".month-bar");
      const box = strip.getBoundingClientRect();
      return { missing: !el, stroke: el ? getComputedStyle(el).stroke : "", night: document.body.classList.contains("night"), box: { x: box.x, y: box.y, w: box.width, h: box.height } };
    })()`);
    console.log("flake-dark", JSON.stringify(flakeDark));
    if (!flakeDark || !flakeDark.missing || !flakeDark.night) fail.push("dark mode must stay free of seasonal decorations " + JSON.stringify(flakeDark));
    await shot("topbar-snowflake-dark.png", { x: Math.max(0, flakeDark.box.x), y: Math.max(0, flakeDark.box.y), width: Math.min(390, Math.max(40, flakeDark.box.w)), height: Math.max(36, flakeDark.box.h), scale: 2 });
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("CALC FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("calc-tab-regression: ok");
})();
