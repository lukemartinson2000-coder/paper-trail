#!/usr/bin/env node
/* Group pencil, then tap a line name to rename it in place.
 * Paycheck 1 and an expense line keep their ids. Synthetic data only.
 * Usage: node tools/budget-rename-regression.js [--base URL] [--shots dir]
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
const PORT = 10510 + Math.floor(Math.random() * 40);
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
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": {
    year: 2026, month: 12,
    incomes: [{ id: "pay1", name: "Paycheck 1", amount: 3000, date: "2026-12-01" }],
    categories: [
      { id: "food", name: "Food", sortOrder: 0, flat: false, lines: [{ id: "groc", name: "Groceries", assigned: 400, sortOrder: 0 }] },
      { id: "home", name: "Housing", sortOrder: 1, flat: false, lines: [{ id: "rent", name: "Rent", assigned: 1500, sortOrder: 0 }] }
    ],
    transactions: [
      { id: "in1", payee: "Employer", amount: 3000, date: "2026-12-01", type: "income", incomeId: "pay1" },
      { id: "g1", payee: "Costco", amount: 80, date: "2026-12-02", categoryId: "food", lineId: "groc", type: "expense" }
    ]
  } },
  worth: { years: [2026], notes: {}, lines: [{ id: "chk", name: "Checking", kind: "asset", group: "cash", amounts: { 2026: 1000 } }], income: {} }
};
const SEED = `(() => {
  if (sessionStorage.getItem("pt-rename-keep") === "1") return;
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-rename-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function crop(sel, name) {
      await ev(`(() => { const g = document.getElementById("auth-gate"); if (g) g.remove(); })()`);
      const box = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`);
      if (!box) { fail.push("crop missing " + sel); return; }
      const pad = 6;
      const r = await send("Page.captureScreenshot", {
        format: "png",
        clip: {
          x: Math.max(0, box.x - pad),
          y: Math.max(0, box.y - pad),
          width: box.width + pad * 2,
          height: Math.min(box.height + pad * 2, 520),
          scale: 2
        }
      });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('[data-card=income] .b-card-head')")) break; await sleep(150); }
    const listPencils = await ev(`(() => {
      const visible = (el) => el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0;
      return [...document.querySelectorAll(".b-head-pencil, .plan-pencil")].filter(visible).length;
    })()`);
    if (listPencils) fail.push("planned list shows pencils " + listPencils);
    await ev(`document.querySelector('[data-card=income] .b-card-head').click()`);
    await sleep(150);

    await ev(`document.querySelector('[data-act=budget-rename][data-id=income]').click()`);
    await sleep(200);
    const pencil = await ev(`(() => {
      const card = document.querySelector('[data-card=income]');
      const btn = card.querySelector(".b-head-pencil");
      return { on: btn.classList.contains("is-on"), note: (card.querySelector(".line-edit-note") || {}).textContent || "", name: (card.querySelector(".line-name-ink") || {}).textContent || "" };
    })()`);
    if (!pencil || !pencil.on || pencil.name !== "Paycheck 1" || !/Tap a name/.test(pencil.note)) fail.push("income pencil mode " + JSON.stringify(pencil));
    await crop('[data-card=income]', "rename-income-pencil.png");

    await ev(`document.querySelector('[data-card=income] .line-name').click()`);
    await sleep(150);
    const mid = await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      if (!input) return null;
      return { value: input.value, focused: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd };
    })()`);
    if (!mid || mid.value !== "Paycheck 1" || !mid.focused || mid.start !== mid.value.length) fail.push("mid rename " + JSON.stringify(mid));
    await crop('[data-card=income]', "rename-paycheck-field.png");

    await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      input.value = "";
      input.dispatchEvent(new Event("focusout", { bubbles: true }));
    })()`);
    await sleep(200);
    const empty = await ev(`(document.querySelector('[data-card=income] .line-name-ink') || {}).textContent || ""`);
    if (empty !== "Paycheck 1") fail.push("empty name should revert, got " + empty);

    await ev(`document.querySelector('[data-card=income] .line-name').click()`);
    await sleep(100);
    const escDbg = await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      input.value = "Nope";
      const before = document.activeElement === input;
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      const after = document.activeElement === input;
      return { before: before, after: after, revert: input.dataset.revert || "", done: input.dataset.renameDone || "" };
    })()`);
    await sleep(200);
    const escaped = await ev(`(document.querySelector('[data-card=income] .line-name-ink') || {}).textContent || ""`);
    if (escaped !== "Paycheck 1") fail.push("escape should revert, got " + escaped + " dbg " + JSON.stringify(escDbg));

    await ev(`document.querySelector('[data-card=income] .line-name').click()`);
    await sleep(100);
    await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      input.value = "Base pay";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    })()`);
    await sleep(250);
    const named = await ev(`(document.querySelector('[data-card=income] .line-name-ink') || {}).textContent || ""`);
    if (named !== "Base pay") fail.push("saved name " + named);
    await crop('[data-card=income]', "rename-paycheck-done.png");

    await ev(`document.querySelector('[data-card=food] .b-card-head').click()`);
    await sleep(120);
    await ev(`document.querySelector('[data-act=budget-rename][data-id=food]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-card=food] .line-name').click()`);
    await sleep(150);
    const foodMid = await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      return input ? { value: input.value, kind: input.getAttribute("data-kind"), focused: document.activeElement === input } : null;
    })()`);
    if (!foodMid || foodMid.value !== "Groceries" || foodMid.kind !== "line" || !foodMid.focused) fail.push("food rename " + JSON.stringify(foodMid));
    await crop('[data-card=food]', "rename-groceries-field.png");
    await ev(`(() => {
      const input = document.querySelector("[data-act=budget-rename-input]");
      input.value = "Market run";
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    })()`);
    await sleep(250);
    const foodName = await ev(`(document.querySelector('[data-card=food] .line-name-ink') || {}).textContent || ""`);
    if (foodName !== "Market run") fail.push("food saved " + foodName);

    const book = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      const m = raw.months["2026-12"];
      const txIn = (m.transactions || []).filter((t) => t.id === "in1")[0];
      const txG = (m.transactions || []).filter((t) => t.id === "g1")[0];
      const food = (m.categories || []).filter((c) => c.id === "food")[0];
      return {
        pay: (m.incomes || []).filter((i) => i.id === "pay1")[0],
        line: ((food && food.lines) || []).filter((l) => l.id === "groc")[0],
        txIn: txIn && { incomeId: txIn.incomeId, payee: txIn.payee, amount: txIn.amount },
        txG: txG && { lineId: txG.lineId, categoryId: txG.categoryId, payee: txG.payee, amount: txG.amount }
      };
    })()`);
    if (!book || !book.pay || book.pay.name !== "Base pay" || book.txIn.incomeId !== "pay1" || book.txIn.payee !== "Employer") fail.push("income id " + JSON.stringify(book));
    if (!book.line || book.line.name !== "Market run" || book.txG.lineId !== "groc" || book.txG.payee !== "Costco") fail.push("line id " + JSON.stringify(book));

    await ev(`sessionStorage.setItem("pt-rename-keep", "1")`);
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.b-card')")) break; await sleep(150); }
    await sleep(300);
    const reloaded = await ev(`(() => ({
      pay: [...document.querySelectorAll(".line-name-ink")].map((n) => n.textContent.trim()).filter((n) => n === "Base pay" || n === "Paycheck 1"),
      food: [...document.querySelectorAll(".line-name-ink")].map((n) => n.textContent.trim()).filter((n) => n === "Market run" || n === "Groceries")
    }))()`);
    if (!reloaded || reloaded.pay.join(",") !== "Base pay" || reloaded.food.join(",") !== "Market run") fail.push("reload " + JSON.stringify(reloaded));

    await ev(`document.querySelector('[data-act=next-month]').click()`);
    await sleep(400);
    const copied = await ev(`(() => {
      const raw = JSON.parse(localStorage.getItem("PaperTrail.preview.v6"));
      const jan = raw.months["2027-1"];
      const dec = raw.months["2026-12"];
      const names = [];
      (jan && jan.incomes || []).forEach((i) => names.push(i.name));
      (jan && jan.categories || []).forEach((c) => (c.lines || []).forEach((l) => names.push(l.name)));
      return {
        names: names,
        janTx: (jan && jan.transactions || []).length,
        decTx: (dec.transactions || []).map((t) => t.id + ":" + (t.incomeId || t.lineId)).join(",")
      };
    })()`);
    if (!copied || copied.names.indexOf("Base pay") < 0 || copied.names.indexOf("Market run") < 0 || copied.janTx !== 0 || copied.decTx !== "in1:pay1,g1:groc") fail.push("copy " + JSON.stringify(copied));
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("RENAME FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("budget-rename-regression: ok");
})();
