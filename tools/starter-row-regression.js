#!/usr/bin/env node
/* Unused starter subcategories look and tap like other budget rows.
 * Entertainment at $0 assigned stays a normal row. Pencil rename still works.
 * Synthetic data only. Isolated Chrome profile; does not touch preview storage.
 * Usage: node tools/starter-row-regression.js [--base URL] [--shots dir]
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
const PORT = 11240 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const state = {
  tab: "budget", year: 2026, month: 12, worthYear: 2026, incomeYear: 2026,
  plan: "premium", theme: "light", envelopeMode: "remaining",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done" },
  profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
  compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
  foo: {}, matters: {},
  months: { "2026-12": {
    year: 2026, month: 12,
    incomes: [{ id: "pay1", name: "Paycheck 1", amount: 443.34, date: "2026-12-01" }],
    categories: [
      { id: "personal", name: "Personal", sortOrder: 0, lines: [
        { id: "cloth", name: "Clothing", assigned: 40, sortOrder: 0 },
        { id: "ent", name: "Entertainment", assigned: 0, sortOrder: 1, starter: true },
        { id: "misc", name: "Miscellaneous", assigned: 20, sortOrder: 2 },
        { id: "travel", name: "Travel", assigned: 383.34, sortOrder: 3 }
      ]}
    ],
    transactions: [
      { id: "in1", payee: "Employer", amount: 443.34, date: "2026-12-01", type: "income", incomeId: "pay1" },
      { id: "c1", payee: "Shop", amount: 40, date: "2026-12-04", categoryId: "personal", lineId: "cloth", type: "expense" },
      { id: "m1", payee: "Store", amount: 20, date: "2026-12-05", categoryId: "personal", lineId: "misc", type: "expense" }
    ]
  }},
  worth: { years: [2026], notes: {}, lines: [], income: {}, yearEndAsked: { 2026: true } }
};
const SEED = `(() => {
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.tourSeen.spend", "1");
  localStorage.setItem("PaperTrail.yearEndAsk.v1", JSON.stringify({ 2026: "dismissed" }));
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
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-starter-row-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function dismissChrome() {
      await ev(`(() => {
        const g = document.getElementById("auth-gate"); if (g) g.remove();
        const dismiss = document.querySelector('[data-act=year-end-dismiss], [data-act=close-modal]');
        if (dismiss && /year-end|Not now/i.test((document.getElementById("modal") || {}).textContent || "")) dismiss.click();
      })()`);
    }
    async function shot(name) {
      await dismissChrome();
      const r = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    async function crop(sel, name) {
      await dismissChrome();
      const box = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`);
      if (!box) { fail.push("crop missing " + sel); return; }
      const pad = 8;
      const r = await send("Page.captureScreenshot", {
        format: "png",
        clip: {
          x: Math.max(0, box.x - pad),
          y: Math.max(0, box.y - pad),
          width: box.width + pad * 2,
          height: box.height + pad * 2,
          scale: 3
        }
      });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.data, "base64"));
    }
    function inspectExpr() {
      return `(() => {
        const card = document.querySelector('[data-card=personal]');
        if (!card) return null;
        const rows = [...card.querySelectorAll('.b-line')].map((row) => {
          const nameBtn = row.querySelector('button.line-name');
          const amtBtn = row.querySelector('button.line-assigned-btn');
          const nameInput = row.querySelector('input[data-field=name], input.line-inline');
          return {
            name: ((nameBtn && (nameBtn.querySelector('.line-name-ink') || nameBtn).textContent) || (nameInput && nameInput.value) || "").trim(),
            nameTag: nameBtn ? "button" : (nameInput ? "input" : "none"),
            amtTag: amtBtn ? "button" : (row.querySelector("input") ? "input" : "none"),
            nameAct: nameBtn ? nameBtn.getAttribute("data-act") : "",
            amtAct: amtBtn ? amtBtn.getAttribute("data-act") : "",
            dashed: !!(row.querySelector(".line-edit") || row.classList.contains("is-starter")),
            amt: ((amtBtn && amtBtn.textContent) || "").trim()
          };
        });
        return {
          note: [...card.querySelectorAll(".line-edit-note")].map((n) => n.textContent.trim()),
          inputs: card.querySelectorAll("input.line-inline, input[data-act=line-inline]").length,
          rows
        };
      })()`;
    }
    function sameShape(info, label) {
      if (!info) { fail.push(label + " missing personal card"); return; }
      if (info.inputs) fail.push(label + " still has inline inputs " + JSON.stringify(info));
      if ((info.note || []).some((n) => /Tap a name or amount/.test(n))) fail.push(label + " still has starter note " + JSON.stringify(info.note));
      const names = (info.rows || []).map((r) => r.name).join(",");
      if (names !== "Clothing,Entertainment,Miscellaneous,Travel") fail.push(label + " names " + names);
      (info.rows || []).forEach((row) => {
        if (row.nameTag !== "button" || row.amtTag !== "button" || row.nameAct !== "edit-line-item" || row.amtAct !== "edit-line-item" || row.dashed) {
          fail.push(label + " row " + JSON.stringify(row));
        }
      });
    }
    async function openPersonal() {
      await ev(`(() => {
        const card = document.querySelector('[data-card=personal]');
        if (card && !card.classList.contains("open")) {
          const btn = card.querySelector(".b-card-head, .b-plan-name");
          if (btn) btn.click();
        }
      })()`);
      await sleep(220);
    }
    async function setMode(mode) {
      await ev(`document.querySelector('[data-act=envelope-mode][data-mode=${mode}]').click()`);
      await sleep(220);
      await openPersonal();
    }
    async function closeSheet() {
      await ev(`(() => {
        const close = document.querySelector('#modal [data-act=close-modal], #modal .sheet-close, #modal button[aria-label="Close"]');
        if (close) close.click();
        else if (document.getElementById("modal") && !document.getElementById("modal").hidden) {
          document.getElementById("modal").click();
        }
      })()`);
      await sleep(180);
    }

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await send("Page.navigate", { url: BASE });
    for (let i = 0; i < 50; i++) { if (await ev("!!document.querySelector('.b-card')")) break; await sleep(150); }
    await sleep(400);
    await dismissChrome();
    await openPersonal();

    const remaining = await ev(inspectExpr());
    console.log("remaining", JSON.stringify(remaining));
    sameShape(remaining, "remaining");
    const entRemain = ((remaining && remaining.rows) || []).filter((r) => r.name === "Entertainment")[0];
    if (!entRemain || entRemain.amt !== "$0.00") fail.push("entertainment remaining " + JSON.stringify(entRemain));
    await ev(`document.querySelector('[data-card=personal]').scrollIntoView({block:'start'})`);
    await sleep(80);
    await shot("remaining-personal-entertainment-zero-light.png");
    await crop('[data-card=personal]', "remaining-personal-entertainment-zero-light-crop.png");

    await ev(`document.querySelector('[data-card=personal] button.line-name[data-id=ent]').click()`);
    await sleep(250);
    const tapName = await ev(`(() => ({
      inline: !!document.querySelector('[data-card=personal] input'),
      focusedInline: document.activeElement && document.activeElement.matches && document.activeElement.matches("input.line-inline, input[data-field=name]"),
      modal: !!(document.getElementById("modal") && !document.getElementById("modal").hidden),
      title: ((document.querySelector("#modal h2, #modal .sheet h2, #modal .sheet-title") || {}).textContent || "").trim(),
      assigned: ((document.querySelector('#modal input[name=assigned]') || {}).value || "")
    }))()`);
    console.log("tap entertainment name", JSON.stringify(tapName));
    if (!tapName || tapName.inline || tapName.focusedInline || !tapName.modal) fail.push("tap entertainment name " + JSON.stringify(tapName));
    await closeSheet();

    await ev(`document.querySelector('[data-card=personal] button.line-assigned-btn[data-id=ent]').click()`);
    await sleep(250);
    const tapAmt = await ev(`(() => ({
      inline: !!document.querySelector('[data-card=personal] input'),
      modal: !!(document.getElementById("modal") && !document.getElementById("modal").hidden),
      assignedFocused: document.activeElement && document.activeElement.getAttribute("name") === "assigned"
    }))()`);
    console.log("tap entertainment amount", JSON.stringify(tapAmt));
    if (!tapAmt || tapAmt.inline || !tapAmt.modal) fail.push("tap entertainment amount " + JSON.stringify(tapAmt));
    await closeSheet();

    await ev(`document.querySelector('[data-card=personal] button.line-name[data-id=cloth]').click()`);
    await sleep(250);
    const tapCloth = await ev(`(() => ({
      modal: !!(document.getElementById("modal") && !document.getElementById("modal").hidden),
      title: ((document.querySelector("#modal h2, #modal .sheet h2, #modal .sheet-title") || {}).textContent || "").trim()
    }))()`);
    if (!tapCloth || !tapCloth.modal) fail.push("tap clothing " + JSON.stringify(tapCloth));
    await closeSheet();

    await ev(`document.querySelector('[data-act=budget-rename][data-id=personal]').click()`);
    await sleep(200);
    const pencil = await ev(`(() => {
      const card = document.querySelector('[data-card=personal]');
      return {
        on: !!(card && card.querySelector('.b-head-pencil.is-on')),
        note: ((card && card.querySelector('.line-edit-note')) || {}).textContent || "",
        entertainment: ((card && card.querySelector('button.line-name[data-id=ent] .line-name-ink')) || {}).textContent || ""
      };
    })()`);
    if (!pencil || !pencil.on || pencil.entertainment !== "Entertainment" || !/Tap a name to rename it/.test(pencil.note)) fail.push("pencil mode " + JSON.stringify(pencil));
    await ev(`document.querySelector('[data-card=personal] button.line-name[data-id=ent]').click()`);
    await sleep(180);
    const renameMid = await ev(`(() => {
      const input = document.querySelector('[data-act=budget-rename-input]');
      return input ? { value: input.value, focused: document.activeElement === input, kind: input.getAttribute("data-kind") } : null;
    })()`);
    if (!renameMid || renameMid.value !== "Entertainment" || !renameMid.focused || renameMid.kind !== "line") fail.push("pencil rename " + JSON.stringify(renameMid));
    await ev(`(() => {
      const input = document.querySelector('[data-act=budget-rename-input]');
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    })()`);
    await sleep(220);
    await ev(`document.querySelector('[data-act=budget-rename][data-id=personal]').click()`);
    await sleep(180);

    await setMode("planned");
    const planned = await ev(inspectExpr());
    console.log("planned", JSON.stringify(planned));
    sameShape(planned, "planned");
    await shot("planned-personal-entertainment-zero-light.png");

    await setMode("spent");
    const spent = await ev(inspectExpr());
    console.log("spent", JSON.stringify(spent));
    sameShape(spent, "spent");
    await shot("spent-personal-entertainment-zero-light.png");

    await setMode("remaining");
    await ev(`document.querySelector('[data-act=bar-menu]').click()`);
    await sleep(120);
    await ev(`document.querySelector('[data-act=menu-display]').click()`);
    await sleep(120);
    await ev(`document.querySelector('[data-act=set-theme][data-theme=dark]').click()`);
    await sleep(300);
    await ev(`document.querySelector('.tab[data-tab=budget]') && document.querySelector('.tab[data-tab=budget]').click()`);
    await sleep(250);
    await openPersonal();
    const dark = await ev(`(() => ({ night: document.body.classList.contains("night"), info: ${inspectExpr()} }))()`);
    console.log("dark", JSON.stringify(dark));
    if (!dark || !dark.night) fail.push("dark theme " + JSON.stringify(dark));
    sameShape(dark && dark.info, "remaining dark");
    await ev(`document.querySelector('[data-card=personal]').scrollIntoView({block:'start'})`);
    await sleep(80);
    await shot("remaining-personal-entertainment-zero-dark.png");
    await crop('[data-card=personal]', "remaining-personal-entertainment-zero-dark-crop.png");
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("STARTER ROW FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("starter-row-regression: ok");
})();
