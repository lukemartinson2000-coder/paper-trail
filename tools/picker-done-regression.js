#!/usr/bin/env node
/* Budget-item picker: Done stays on screen after scrolling a long list, checking
 * does not jump the list, and Save records one item, a split, and an income line.
 * Synthetic data only. Usage: node tools/picker-done-regression.js [--base URL]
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
const PORT = 10240 + Math.floor(Math.random() * 200);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const cats = [];
for (let i = 0; i < 14; i++) {
  const lines = [];
  for (let j = 0; j < 4; j++) lines.push({ id: "l" + i + "_" + j, name: "Line " + i + "-" + j, assigned: 5, sortOrder: j });
  cats.push({ id: "c" + i, name: "Envelope " + i, sortOrder: i, flat: false, lines: lines });
}
const state = {
  tab: "budget", year: 2026, month: 12, worthYear: 2026, incomeYear: 2026,
  plan: "free", theme: "light", envelopeMode: "planned", leanDefaults: true,
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "active" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": {
    year: 2026, month: 12, leanStart: true,
    incomes: [{ id: "pay1", name: "Paycheck 1", amount: 4000, date: "2026-12-01" }],
    categories: cats, transactions: []
  } },
  worth: { years: [2026], notes: {}, lines: [], income: {} }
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-picker-done-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    for (let i = 0; i < 40; i++) { if (await ev("(() => { const f = document.getElementById('fab-add'); return !!(f && !f.hidden); })()")) break; await sleep(150); }

    const openAdd = `(() => { document.getElementById("fab-add").click(); const n = document.querySelector('[data-act="fab-new-tx"]'); if (n) n.click(); })()`;
    const keys = (digits) => "[" + digits.split("").map((d) => JSON.stringify(d)).join(",") + "].forEach(function (k) { document.querySelector('[data-ed=\"key\"][data-k=\"' + k + '\"]').click(); })";
    await ev(openAdd);
    await sleep(300);
    await ev(keys("1200"));
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(250);
    const emptyDone = await ev(`(() => {
      const d = document.querySelector("[data-ed='picker-done']");
      const cs = getComputedStyle(d);
      return { cls: d.className, bg: cs.backgroundColor, color: cs.color };
    })()`);
    console.log("emptyDone", JSON.stringify(emptyDone));
    if (!emptyDone || emptyDone.cls.indexOf("is-muted") < 0 || emptyDone.cls.indexOf("is-ready") >= 0) fail.push("Done should be quiet with nothing checked " + JSON.stringify(emptyDone));
    await shot("picker-done-empty.png");
    const scrolled = await ev(`(() => {
      const list = document.querySelector(".ed-picker-list");
      const done = document.querySelector("[data-ed='picker-done']");
      list.scrollTop = Math.max(0, list.scrollHeight - list.clientHeight - 40);
      const held = list.scrollTop;
      const r = done.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ticks = [...document.querySelectorAll(".ed-picker [data-ed='tick']")];
      const lr = list.getBoundingClientRect();
      const vis = ticks.filter((t) => { const b = t.getBoundingClientRect(); return b.top >= lr.top + 4 && b.bottom <= lr.bottom - 4; });
      const pick = vis[vis.length - 1] || ticks[ticks.length - 1];
      const name = pick.getAttribute("aria-label");
      const key = pick.getAttribute("data-key");
      pick.click();
      const again = document.querySelector('.ed-picker [data-ed="tick"][data-key="' + key + '"]');
      return { held: held, after: document.querySelector(".ed-picker-list").scrollTop, name: name,
        doneHits: !!(hit && (hit === done || done.contains(hit))),
        doneTop: Math.round(r.top), doneBottom: Math.round(r.bottom),
        listCanScroll: list.scrollHeight > list.clientHeight + 20,
        checked: again && again.getAttribute("aria-checked"),
        doneCls: document.querySelector("[data-ed='picker-done']").className,
        doneBg: getComputedStyle(document.querySelector("[data-ed='picker-done']")).backgroundColor };
    })()`);
    console.log("scrolled", JSON.stringify(scrolled));
    if (!scrolled.listCanScroll) fail.push("picker list did not scroll");
    if (!scrolled.doneHits || scrolled.doneBottom > 844 || scrolled.doneTop < 0) fail.push("Done not visible after scroll " + JSON.stringify(scrolled));
    if (Math.abs(scrolled.after - scrolled.held) > 48) fail.push("checking jumped the list " + JSON.stringify(scrolled));
    if (scrolled.checked !== "true") fail.push("tick did not stick " + JSON.stringify(scrolled));
    if (!scrolled.doneCls || scrolled.doneCls.indexOf("is-ready") < 0 || scrolled.doneBg === emptyDone.bg) fail.push("Done should be green once an item is checked " + JSON.stringify(scrolled));
    await shot("picker-done-checked.png");
    await ev(`document.querySelector("[data-ed='picker-done']").click()`);
    await sleep(280);
    const back = await ev(`(() => {
      const save = document.querySelector(".ed-save");
      const r = save.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.min(370, r.left + r.width / 2), r.top + r.height / 2);
      return { picker: !!document.querySelector(".ed-picker"), saveText: save.textContent,
        saveTop: Math.round(r.top), saveBottom: Math.round(r.bottom),
        saveHits: !!(hit && (hit === save || save.contains(hit))) };
    })()`);
    console.log("back", JSON.stringify(back));
    if (back.picker) fail.push("picker still open");
    if (!back.saveHits || back.saveBottom > 844) fail.push("Save not reachable " + JSON.stringify(back));
    await shot("picker-back-save.png");
    await ev(`(() => { const p = document.querySelector('[data-ed-in="payee"]'); p.focus(); p.value = "Corner market"; p.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector(".ed-save").click(); })()`);
    await sleep(400);
    const saved = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      const tx = (raw.months["2026-12"].transactions || []).filter((t) => t.payee === "Corner market");
      const row = [...document.querySelectorAll(".tx-row, .name")].some((n) => (n.textContent || "").indexOf("Corner market") >= 0);
      return { n: tx.length, amount: tx[0] && tx[0].amount, line: tx[0] && tx[0].lineId, onScreen: row, sheet: !!document.querySelector(".sheet.ed-add") };
    })()`);
    console.log("saved", JSON.stringify(saved));
    if (!saved.n || saved.sheet) fail.push("expense did not save " + JSON.stringify(saved));
    await ev(`document.querySelector('[data-tab="spend"]').click()`);
    await sleep(250);
    await shot("picker-saved-tx.png");

    await ev(`document.querySelector('[data-tab="budget"]').click()`);
    await sleep(200);
    await ev(openAdd);
    await sleep(250);
    await ev(keys("2000"));
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(200);
    const split = await ev(`(() => {
      const first = document.querySelectorAll(".ed-picker [data-ed='tick']")[0];
      const k0 = first.getAttribute("data-key");
      first.click();
      const second = [...document.querySelectorAll(".ed-picker [data-ed='tick']")].find((t) => t.getAttribute("data-key") !== k0);
      second.click();
      const done = document.querySelector("[data-ed='picker-done']");
      const r = done.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
      return { text: done.textContent, hits: !!(hit && (hit === done || done.contains(hit))), n: document.querySelectorAll(".ed-tick.on").length };
    })()`);
    console.log("split", JSON.stringify(split));
    if (!/2 items/.test(split.text || "") || split.n < 2 || !split.hits) fail.push("split Done " + JSON.stringify(split));
    await ev(`document.querySelector("[data-ed='picker-done']").click()`);
    await sleep(200);
    await ev(`(() => {
      const inputs = [...document.querySelectorAll("[data-ed-leg]")];
      inputs.forEach((el) => { el.value = "1000"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      const p = document.querySelector('[data-ed-in="payee"]'); p.value = "Split shop"; p.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector(".ed-save").click();
    })()`);
    await sleep(400);
    const splitSaved = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      const tx = (raw.months["2026-12"].transactions || []).filter((t) => t.payee === "Split shop")[0];
      return { legs: tx && (tx.legs || []).length, amount: tx && tx.amount };
    })()`);
    console.log("splitSaved", JSON.stringify(splitSaved));
    if (!splitSaved || splitSaved.legs < 2) fail.push("split did not save " + JSON.stringify(splitSaved));

    await ev(openAdd);
    await sleep(250);
    await ev(`document.querySelector('[data-ed="type"][data-type="income"]').click()`);
    await sleep(200);
    await ev(keys("500"));
    await ev(`document.querySelector('[data-ed="picker"]').click()`);
    await sleep(200);
    const inc = await ev(`(() => {
      const hint = document.querySelector(".ed-picker-hint").textContent;
      const tick = document.querySelector(".ed-picker [data-ed='tick']");
      const key = tick.getAttribute("data-key");
      tick.click();
      const again = document.querySelector('.ed-picker [data-ed="tick"][data-key="' + key + '"]');
      const done = document.querySelector("[data-ed='picker-done']");
      const r = done.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
      return { hint: hint, hits: !!(hit && (hit === done || done.contains(hit))), checked: again && again.getAttribute("aria-checked") };
    })()`);
    console.log("income", JSON.stringify(inc));
    if (!/paycheck/i.test(inc.hint || "") || !inc.hits || inc.checked !== "true") fail.push("income picker " + JSON.stringify(inc));
    await ev(`document.querySelector("[data-ed='picker-done']").click()`);
    await sleep(200);
    await ev(`(() => { const p = document.querySelector('[data-ed-in="payee"]'); p.value = "Side gig"; p.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector(".ed-save").click(); })()`);
    await sleep(400);
    const incSaved = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      const tx = (raw.months["2026-12"].transactions || []).filter((t) => t.payee === "Side gig")[0];
      return { type: tx && tx.type, incomeId: tx && tx.incomeId, amount: tx && tx.amount };
    })()`);
    console.log("incSaved", JSON.stringify(incSaved));
    if (!incSaved || incSaved.type !== "income" || !incSaved.incomeId) fail.push("income did not save " + JSON.stringify(incSaved));
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("PICKER FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("picker-done-regression: ok");
})();
