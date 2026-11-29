#!/usr/bin/env node
/* Debt tile uses the latest net-worth year. Synthetic books only.
 * A paid-off student loan (later year $0, plus a card with no later-year entry)
 * must not come back from an older balance, a stale loanBalance, or a Debt-envelope copy.
 * An active car loan still counts. A book with only paid-off debt says Debt free.
 * Usage: node tools/debt-tile-regression.js [--base URL] [--shots dir]
 */
"use strict";
const http = require("http");
const fs = require("fs");
const { spawn } = require("child_process");
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const BASE = arg("--base", "http://127.0.0.1:8765");
const SHOTS = arg("--shots", "");
const PORT = 9800 + Math.floor(Math.random() * 150);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ready = new Promise((resolve, reject) => { this.ws.addEventListener("open", resolve); this.ws.addEventListener("error", reject); });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
      }
    });
  }
  async send(method, params) {
    await this.ready; const id = ++this.id;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params: params || {} })); return p;
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || "eval failed");
    return r.result.value;
  }
  async shot(name) {
    if (!SHOTS) return;
    const box = await this.eval(`(() => { const r = document.getElementById("phone").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    const r = await this.send("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
    fs.writeFileSync(SHOTS + "/" + name, Buffer.from(r.data, "base64"));
  }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function book(mode) {
  const paidOnly = mode === "free";
  const lines = [
    { id: "chk", name: "Checking", kind: "asset", group: "cash", sortOrder: 0, amounts: { "2022": 4000, "2023": 8000, "2024": 15000 }, additions: {} },
    { id: "stu", name: "Student loan", kind: "liability", group: "debt", sortOrder: 1, amounts: { "2022": 32000, "2023": 0, "2024": 0 }, additions: {}, loanBalance: 32000, loanApr: 4.5, loanMinPayment: 280, loanOriginalBalance: 40000, loanDebtType: "student" },
    { id: "card", name: "Store card", kind: "liability", group: "debt", sortOrder: 2, amounts: { "2022": 500 }, additions: {}, loanBalance: 500, loanApr: 20, loanMinPayment: 25, loanOriginalBalance: 500, loanDebtType: "creditCard" }
  ];
  if (!paidOnly) {
    lines.push({ id: "car", name: "Car", kind: "liability", group: "debt", sortOrder: 3, amounts: { "2022": 9000, "2023": 6000, "2024": 4000 }, additions: {}, loanBalance: 0, loanApr: 5, loanMinPayment: 180, loanOriginalBalance: 9000, loanDebtType: "auto" });
  }
  return {
    tab: "stats", statsDoor: "dash", year: 2026, month: 11, worthYear: 2024, incomeYear: 2026,
    plan: "premium", theme: "light", envelopeMode: "remaining",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done", answers: { name: "Preview", payFrequency: "monthly", birthday: "1990-01-01" } },
    profile: { name: "Preview", payFrequency: "monthly", filingStatus: "single", documents: [], dependents: 0, birthday: "1990-01-01", retireAge: 65 },
    compensation: { baseSalary: 60000, paychecksPerYear: 12, zipCode: "80202", filingStatus: "single", trueManual: false, preTax: [], postTax: [] },
    foo: { emergencyAmount: 12000 }, matters: {},
    months: { "2026-11": {
      year: 2026, month: 11,
      incomes: [{ id: "pay", name: "Paycheck", amount: 5000, date: "2026-11-01" }],
      categories: [
        { id: "house", name: "Housing", sortOrder: 0, flat: true, lines: [{ id: "h", name: "Housing", assigned: 1800, sortOrder: 0 }] },
        { id: "food", name: "Food", sortOrder: 1, flat: true, lines: [{ id: "f", name: "Food", assigned: 600, sortOrder: 0 }] },
        { id: "debt", name: "Debt", sortOrder: 2, flat: false, lines: [
          { id: "stu-env", name: "Student loan", assigned: 0, sortOrder: 0, loanBalance: 32000, loanApr: 4.5, loanMinPayment: 280, loanOriginalBalance: 40000, loanDebtType: "student" },
          { id: "car-env", name: "Car", assigned: 180, sortOrder: 1, loanBalance: 0, loanApr: 5, loanMinPayment: 180, loanOriginalBalance: 9000, loanDebtType: "auto" }
        ] }
      ],
      transactions: []
    } },
    worth: { years: [2022, 2023, 2024], notes: {}, income: {}, lines: lines }
  };
}
const FETCH_STUB = `(() => {
  const orig = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url);
    if (u.indexOf("supabase.co") >= 0) {
      const body = u.indexOf("/auth/v1/user") >= 0 ? { id: "preview-user", email: "preview@example.com" } : [];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    }
    return orig.apply(this, arguments);
  };
})();`;
function seed(mode) {
  const state = book(mode);
  return `(() => {
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
    localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
      access_token: "preview-token", refresh_token: "preview-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      user: { id: "preview-user", email: "preview@example.com" }
    }));
  })();`;
}
const TILE = `(() => {
  const tile = [...document.querySelectorAll(".sofi-tile")].find((el) => ((el.querySelector(".sofi-k") || {}).textContent || "") === "Debt");
  const btn = document.querySelector(".spend-break-btn");
  return {
    text: tile ? tile.innerText.replace(/\\s+/g, " ").trim() : "",
    breakLabel: btn ? btn.textContent.replace(/\\s+/g, " ").trim() : "",
    breakOpen: btn ? btn.getAttribute("aria-expanded") : ""
  };
})()`;

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-debt-" + PORT, "about:blank"], { stdio: "ignore" });
  const fail = [];
  const out = {};
  function check(cond, msg) { if (!cond) fail.push(msg); }
  try {
    let ver;
    for (let i = 0; i < 40 && !ver; i++) { try { ver = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/version")); } catch (e) { await sleep(150); } }
    if (!ver) throw new Error("Chrome debug port did not open");
    const list = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/list"));
    const page = list.find((t) => t.type === "page");
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 420, height: 980, deviceScaleFactor: 2, mobile: true });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FETCH_STUB });
    const mixedId = (await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: seed("mixed") })).identifier;
    async function openDash() {
      await cdp.send("Page.navigate", { url: BASE.replace(/\/$/, "") + "/index.html?nosplash=1" });
      await sleep(1800);
      await cdp.eval(`(() => { const d = document.querySelector('[data-tab="stats"]'); if (d) d.click(); })()`);
      await sleep(250);
      await cdp.eval(`(() => { const d = document.querySelector('[data-door="dash"]'); if (d) d.click(); })()`);
      await sleep(400);
    }
    await openDash();
    await cdp.eval(`document.getElementById("screen").scrollTop = 0`);
    out.hero = await cdp.eval(TILE);
    check(out.hero.breakLabel === "Breakdown" && out.hero.breakOpen === "false", "spending breakdown still starts collapsed: " + JSON.stringify(out.hero));
    await cdp.shot("breakdown_still_present.png");
    await cdp.eval(`document.querySelector('.sofi-tile[data-act="debt-open"]').scrollIntoView({ block: "center" })`);
    await sleep(100);
    out.tile = await cdp.eval(TILE);
    check(out.tile.text.indexOf("$4,000") >= 0, "active car loan is the tile total: " + out.tile.text);
    check(out.tile.text.indexOf("Minimums $180/mo") >= 0, "minimum is only the active loan: " + out.tile.text);
    check(out.tile.text.indexOf("32,000") < 0 && out.tile.text.indexOf("36,000") < 0 && out.tile.text.indexOf("$500") < 0, "paid-off balances stay off the tile: " + out.tile.text);
    check(out.tile.text.indexOf("Student") < 0 && out.tile.text.indexOf("Store") < 0, "paid-off names stay off the tile: " + out.tile.text);
    check(/20(2[7-9]|30)/.test(out.tile.text), "debt-free date follows the active loan only: " + out.tile.text);
    await cdp.shot("debt_tile_paid_off_light.png");
    await cdp.eval(`document.querySelector('.sofi-tile[data-act="debt-open"]').click()`);
    await sleep(300);
    out.calc = await cdp.eval(`(() => { const s = document.querySelector(".debt-sheet"); return s ? s.innerText.replace(/\\s+/g, " ").trim() : ""; })()`);
    check(out.calc.indexOf("Car") >= 0, "calculator still lists the active loan");
    check(out.calc.indexOf("Student") < 0 && out.calc.indexOf("Store") < 0, "calculator does not bring paid-off loans back: " + out.calc.slice(0, 240));
    check(out.calc.indexOf("$180") >= 0 && out.calc.indexOf("$280") < 0 && out.calc.indexOf("$25") < 0, "calculator minimum ignores paid-off loans: " + out.calc.slice(0, 240));
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: mixedId });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: seed("free") });
    await openDash();
    await cdp.eval(`document.querySelector('.sofi-tile[data-act="debt-open"]').scrollIntoView({ block: "center" })`);
    await sleep(100);
    out.free = await cdp.eval(TILE);
    check(out.free.text.indexOf("Debt free") >= 0, "paid-off book says Debt free: " + out.free.text);
    check(out.free.text.indexOf("$") < 0 && out.free.text.indexOf("Debt-free") < 0 && out.free.text.indexOf("Minimums") < 0, "no $0 and no date when nothing is still owed: " + out.free.text);
    await cdp.shot("debt_tile_debt_free_light.png");
    out.fail = fail;
    console.log(JSON.stringify(out, null, 2));
    if (fail.length) process.exitCode = 1;
  } catch (err) {
    console.log(JSON.stringify({ error: String(err && err.stack || err), fail: fail }));
    process.exitCode = 1;
  } finally { chrome.kill("SIGKILL"); }
})();
