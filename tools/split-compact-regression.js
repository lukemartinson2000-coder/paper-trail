#!/usr/bin/env node
/* Compact split rows and the pinned remaining/Save bar. Synthetic data only.
 * Usage: node tools/split-compact-regression.js [--base URL] [--shots dir]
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
const PORT = 10720 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "budget", year: 2026, month: 11, worthYear: 2026, incomeYear: 2026,
  plan: "free", theme: "light", envelopeMode: "remaining",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-11": {
    year: 2026, month: 11,
    incomes: [{ id: "pay", name: "Paycheck", amount: 4000, date: "2026-11-01" }],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, lines: [
        { id: "groceries", name: "Groceries", assigned: 400, sortOrder: 0 },
        { id: "restaurants", name: "Restaurants", assigned: 150, sortOrder: 1 }
      ]},
      { id: "go", name: "Transport", sortOrder: 1, lines: [
        { id: "gas", name: "Gas", assigned: 120, sortOrder: 0 }
      ]}
    ],
    transactions: []
  }},
  worth: { years: [2026], notes: {}, lines: [
    { id: "w1", name: "Checking", kind: "asset", group: "cash", sortOrder: 0, amounts: { "2026": 1000 } }
  ], income: {} }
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
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
    access_token: "t", refresh_token: "t", expires_at: Math.floor(Date.now()/1000)+86400,
    user: { id: "u", email: "p@example.com" }
  }));
})();`;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-split-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function openSplits() {
      await ev(`(() => { document.getElementById("fab-add").click(); const n = document.querySelector('[data-act="fab-new-tx"]'); if (n) n.click(); })()`);
      await sleep(300);
      await ev(`["1","0","0","0","0"].forEach((k) => document.querySelector('[data-ed="key"][data-k="' + k + '"]').click())`);
      await sleep(80);
      await ev(`document.querySelector('[data-ed="picker"]').click()`);
      await sleep(200);
      for (const name of ["Groceries", "Restaurants", "Gas"]) {
        const hit = await ev(`(() => {
          const row = [...document.querySelectorAll(".ed-item-row")].find((r) => ((r.querySelector(".ed-item-label") || {}).textContent || "") === ${JSON.stringify(name)});
          const tick = row && row.querySelector("[data-ed='tick']");
          if (!tick) return { ok: false, names: [...document.querySelectorAll(".ed-item-label")].map((n) => n.textContent) };
          if (tick.getAttribute("aria-checked") !== "true") tick.click();
          return { ok: true };
        })()`);
        if (!hit || !hit.ok) throw new Error("missing picker row " + name + " " + JSON.stringify(hit));
        await sleep(80);
      }
      await ev(`document.querySelector("[data-ed='picker-done']").click()`);
      await sleep(250);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("(() => { const f = document.getElementById('fab-add'); return !!(f && !f.hidden); })()")) break; await sleep(150); }
    await sleep(400);
    await openSplits();
    const laid = await ev(`(() => {
      const lines = [...document.querySelectorAll(".ed-split-line")];
      const save = document.querySelector(".ed-save");
      return {
        n: lines.length,
        save: save ? save.textContent.trim() : "",
        disabled: !!(save && save.disabled),
        values: lines.map((l) => l.querySelector(".ed-row-amt").value)
      };
    })()`);
    console.log("open", JSON.stringify(laid));
    if (!laid || laid.n < 3) fail.push("expected 3 splits " + JSON.stringify(laid));
    if (!laid || laid.save !== "$100.00 remaining" || !laid.disabled) fail.push("unbalanced bar " + JSON.stringify(laid));
    await ev(`(() => { const sc = document.querySelector(".ed-scroll"); if (sc) sc.scrollTop = 0; })()`);
    await sleep(80);
    await shot("split-mobile-full.png");

    await ev(`(() => {
      const fake = { height: 480, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1, pageTop: 0, pageLeft: 0, addEventListener() {}, removeEventListener() {} };
      Object.defineProperty(window, "visualViewport", { configurable: true, get() { return fake; } });
      const field = document.querySelectorAll(".ed-row-amt")[1];
      field.focus();
      field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      const sc = document.querySelector(".ed-scroll");
      const card = document.querySelector(".ed-budget-card");
      if (sc && card) sc.scrollTop = card.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    })()`);
    await sleep(250);
    const kb = await ev(`(() => {
      const phone = document.querySelector(".phone").getBoundingClientRect();
      const save = document.querySelector(".ed-save").getBoundingClientRect();
      const lines = [...document.querySelectorAll(".ed-split-line")].map((l) => l.getBoundingClientRect());
      const add = document.querySelector(".ed-add-split").getBoundingClientRect();
      const visible = lines.filter((r) => r.top >= phone.top - 1 && r.bottom <= save.top + 1 && r.height > 20);
      return {
        phone: { t: Math.round(phone.top), b: Math.round(phone.bottom), h: Math.round(phone.height), l: Math.round(phone.left), w: Math.round(phone.width) },
        saveTop: Math.round(save.top), saveBottom: Math.round(save.bottom),
        saveH: Math.round(save.height),
        lineH: lines.map((r) => Math.round(r.height)),
        visible: visible.length,
        addAbove: add.bottom <= save.top + 2,
        kb: document.body.classList.contains("ed-kb"),
        text: document.querySelector(".ed-save").textContent.trim()
      };
    })()`);
    console.log("keyboard", JSON.stringify(kb));
    if (!kb || !kb.kb || kb.visible < 3 || !kb.addAbove || kb.saveBottom > kb.phone.b + 2 || kb.phone.b - kb.saveBottom > 16) fail.push("keyboard layout " + JSON.stringify(kb));
    if (kb && kb.lineH.some((h) => h > 56)) fail.push("split row too tall " + JSON.stringify(kb.lineH));
    if (kb && kb.saveH > 48) fail.push("bar too tall " + kb.saveH);
    const clip = { x: kb.phone.l, y: kb.phone.t, width: kb.phone.w, height: kb.phone.h, scale: 2 };
    await shot("split-mobile-keyboard-open.png", clip);

    await ev(`(() => {
      const digits = ["4000", "3500", "2500"];
      [...document.querySelectorAll(".ed-row-amt")].forEach((el, i) => {
        el.focus();
        el.value = digits[i];
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const sc = document.querySelector(".ed-scroll");
      const card = document.querySelector(".ed-budget-card");
      if (sc && card) sc.scrollTop = card.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    })()`);
    await sleep(150);
    const ready = await ev(`(() => {
      const save = document.querySelector(".ed-save");
      const phone = document.querySelector(".phone").getBoundingClientRect();
      const bar = save.getBoundingClientRect();
      return {
        text: save.textContent.trim(), disabled: save.disabled,
        phone: { t: Math.round(phone.top), l: Math.round(phone.left), w: Math.round(phone.width), h: Math.round(phone.height) },
        barBottom: Math.round(bar.bottom), phoneBottom: Math.round(phone.bottom)
      };
    })()`);
    console.log("ready", JSON.stringify(ready));
    if (!ready || ready.text !== "Save" || ready.disabled) fail.push("save bar " + JSON.stringify(ready));
    await shot("split-mobile-ready-to-save.png", { x: ready.phone.l, y: ready.phone.t, width: ready.phone.w, height: ready.phone.h, scale: 2 });
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("SPLIT FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("split-compact-regression: ok");
})();
