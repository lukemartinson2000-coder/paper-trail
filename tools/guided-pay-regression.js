#!/usr/bin/env node
/* Paycheck setup. Synthetic demo numbers only.
 * Usage: node tools/guided-pay-regression.js [--base URL] [--shots dir]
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
const PORT = 9600 + Math.floor(Math.random() * 200);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = "";
      res.on("data", (c) => (d += c));
      res.on("end", () => resolve(d));
    }).on("error", reject);
  });
}
class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });
  }
  async send(method, params) {
    await this.ready;
    const id = ++this.id;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    return p;
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text || "eval failed");
    }
    return r.result.value;
  }
  async shot(name) {
    if (!SHOTS) return;
    await this.eval(`(() => { const s = document.querySelector(".gp-sheet .sheet-scroll, .gp-sheet"); if (s) s.scrollTop = 0; return true; })()`);
    await sleep(280);
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(SHOTS + "/" + name, Buffer.from(r.data, "base64"));
  }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function near(a, b) { return typeof a === "number" && Math.abs(a - b) <= 0.02; }

const STUB = {
  payDate: "2026-11-06", gross: 9000, net: 4000, employee401k: 5000, employer401k: 800,
  federalTax: 400, stateTax: 100, socialSecurity: 200, medicare: 50,
  otherDeductions: [],
  ytd: { gross: 9000, earnings: 9000, federalTax: 400, stateTax: 100, employee401k: 5000, employer401k: 800 }
};
const state = {
  tab: "budget", year: 2026, month: 11, worthYear: 2026, incomeYear: 2026,
  plan: "premium", theme: "light", envelopeMode: "remaining",
  policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
  onboarding: { status: "done", answers: { name: "Preview", payFrequency: "monthly", birthday: "1990-01-01" } },
  profile: {
    name: "Preview", payFrequency: "monthly", filingStatus: "single", dependents: 0, birthday: "1990-01-01",
    documents: [{ id: "doc1", slot: "payStubs", payStubConfirmed: true, payStubPending: STUB }]
  },
  compensation: { baseSalary: 0, paychecksPerYear: 12, zipCode: "80202", filingStatus: "single", trueManual: false, preTax: [], postTax: [], trueLines: [] },
  foo: { emergencyAmount: 12000 }, matters: {},
  months: { "2026-11": {
    year: 2026, month: 11,
    incomes: [{ id: "pay", name: "Paycheck", amount: 4000, date: "2026-11-01" }],
    categories: [
      { id: "sav", name: "Savings", system: "savings", flat: false, sortOrder: 0, lines: [{ id: "chk", name: "Checking", system: "checking", assigned: 400, sortOrder: 0 }] },
      { id: "food", name: "Food", sortOrder: 1, flat: true, lines: [{ id: "food", name: "Food", assigned: 3600, sortOrder: 0 }] }
    ],
    transactions: []
  } },
  worth: { years: [2026], notes: {}, lines: [], income: {} }
};
const SEED = `(() => {
  localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(state))});
  localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  localStorage.setItem("PaperTrail.tourSeen.spend", "1");
  localStorage.setItem("PaperTrail.cloud.session", JSON.stringify({
    access_token: "preview-token", refresh_token: "preview-refresh",
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    user: { id: "preview-user", email: "preview@example.com" }
  }));
})();`;
const FETCH_STUB = `(() => {
  const orig = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url);
    if (u.indexOf("supabase.co") >= 0) {
      let body = {};
      if (u.indexOf("/auth/v1/user") >= 0) body = { id: "preview-user", email: "preview@example.com" };
      else if (u.indexOf("book_versions") >= 0 && (!opts || !opts.method || opts.method === "GET")) body = [];
      else body = [{ id: 1 }];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    }
    return orig.apply(this, arguments);
  };
})();`;

(async () => {
  const chrome = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-gp-" + PORT, "about:blank"
  ], { stdio: "ignore" });
  const fail = [];
  const out = {};
  function check(cond, msg) { if (!cond) fail.push(msg); }
  try {
    let ver;
    for (let i = 0; i < 40 && !ver; i++) {
      try { ver = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/version")); } catch (e) { await sleep(150); }
    }
    if (!ver) throw new Error("Chrome debug port did not open");
    const list = JSON.parse(await get("http://127.0.0.1:" + PORT + "/json/list"));
    const page = list.find((t) => t.type === "page");
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FETCH_STUB });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: SEED });
    await cdp.send("Page.navigate", { url: BASE.replace(/\/$/, "") + "/index.html?nosplash=1" });
    await sleep(1600);

    async function click(sel) {
      const ok = await cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
      if (!ok) throw new Error("missing " + sel);
      await sleep(80);
    }
    async function rate() { return cdp.eval("PaperTrailPreview.canonicalSavings(2026, 11, 11)"); }
    async function text() { return cdp.eval(`document.querySelector(".gp-sheet") ? document.querySelector(".gp-sheet").innerText : ""`); }

    await click(".sav-pay-link");
    check(await cdp.eval(`!!document.querySelector('[data-act="vault-add-paystub"]') && !!document.querySelector('[data-act="it-true-flat"]')`), "upload and one-page edit stay available");
    await click('[data-act="it-true-manual"]');
    out.step1 = await text();
    check(/Step 1 of 5/.test(out.step1) && /How often are you paid/.test(out.step1) && /Every 2 weeks/.test(out.step1), "step 1 is how often you are paid");
    check(await cdp.eval(`!!document.querySelector('.ps-choice.on[data-checks="26"]')`), "every 2 weeks starts selected");
    await cdp.shot("sav-guided-income.png");
    await click('[data-act="gp-next"]');
    out.step2 = await text();
    check(/What's your yearly salary/.test(out.step2) && /Salary for the year/.test(out.step2), "step 2 is yearly salary");
    await click('[data-act="gp-next"]');
    check(/Enter your salary for the year/.test(await text()), "salary is required");
    await cdp.eval(`(() => { document.querySelector('[name=salary]').value = '48000'; document.querySelector('[name=salary]').dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await click('[data-act="gp-next"]');
    await click('[data-act="gp-back"]');
    out.salaryKept = await cdp.eval(`document.querySelector('[name=salary]').value`);
    check(/48,?000/.test(out.salaryKept || ""), "back keeps the salary " + out.salaryKept);
    await click('[data-act="gp-next"]');
    out.step3 = await text();
    check(/What comes out of your paycheck/.test(out.step3) && /\+ Dental/.test(out.step3), "step 3 is what comes out");
    await click('[data-act="ps-add-ded"][data-id="ltd"]');
    out.ltdBlank = await cdp.eval(`(() => { const el = document.querySelector('[name=dedAmt0]'); return el ? { value: el.value, ph: el.getAttribute("placeholder") || "" } : null; })()`);
    check(out.ltdBlank && out.ltdBlank.value === "" && !/\$0/.test(out.ltdBlank.ph), "LTD starts blank " + JSON.stringify(out.ltdBlank));
    await cdp.eval(`document.querySelector('[name=dedAmt0]').value = '40'`);
    await click('[data-act="ps-add-ded"][data-id="medical"]');
    await cdp.eval(`document.querySelector('[name=dedAmt1]').value = '85'`);
    await cdp.shot("sav-guided-other.png");
    await click('[data-act="gp-next"]');
    out.step4 = await text();
    check(/How much do you save from your pay/.test(out.step4) && /% of income/.test(out.step4) && /\$ a year/.test(out.step4), "step 4 defaults savings to percent of income");
    await cdp.eval(`(() => { document.querySelector('[name=k401]').value = '6'; document.querySelector('[name=roth]').value = '2'; document.querySelector('[name=hsa]').value = '1200'; document.querySelector('[name=erMatch]').value = '4'; })()`);
    await click('[data-act="gp-next"]');
    out.review = await text();
    check(/Does this look right/.test(out.review) && /Nothing is saved until you tap Save/.test(out.review) && /\$48,000/.test(out.review), "review states salary and that nothing is saved yet");
    check(/401k/.test(out.review) && /Roth 401k/.test(out.review) && /Employer match/.test(out.review), "review lists savings and match");
    await cdp.shot("sav-guided-review.png");
    await click('[data-act="gp-save"]');
    await sleep(300);
    out.saved = await rate();
    const s = out.saved;
    out.plan = await cdp.eval(`(() => { const c = JSON.parse(localStorage.getItem("PaperTrail.preview.v6")).compensation; return { salary: c.baseSalary, done: !!c.paycheckSetupDone, k: (c.preTax||[]).filter(r => r.id==="401k")[0] }; })()`);
    check(out.plan && out.plan.salary === 48000 && out.plan.done && out.plan.k && Number(out.plan.k.value) === 6, "save writes salary and 401k into the existing pay plan " + JSON.stringify(out.plan));
    check(s && s.paycheck > 0, "saved paycheck setup counts toward the savings rate " + JSON.stringify(s && { g: s.gross, p: s.paycheck, e: s.employer, src: s.source }));

    await cdp.eval(`document.querySelector('[data-tab="stats"]').click()`);
    await sleep(250);
    await click('[data-door="review"]');
    await click('[data-door="paystubs"]');
    await click('[data-act="it-true-manual"]');
    await click('[data-act="gp-next"]');
    out.round = await cdp.eval(`document.querySelector('[name=salary]').value`);
    check(/48,?000/.test(out.round || ""), "edit round trip keeps the salary " + out.round);
    await click('[data-act="close-modal"]');
    await sleep(150);
    out.afterCancel = await rate();
    check(out.afterCancel && out.afterCancel.paycheck > 0, "closing without save leaves the plan");

    await click('[data-act="it-true-manual"]');
    await click('[data-act="gp-next"]');
    await cdp.eval(`document.querySelector('[name=salary]').value = '1000'`);
    await click('[data-act="close-modal"]');
    await sleep(100);
    out.still = await rate();
    out.stillPlan = await cdp.eval(`JSON.parse(localStorage.getItem("PaperTrail.preview.v6")).compensation.baseSalary`);
    check(out.stillPlan === 48000, "cancel does not overwrite salary " + out.stillPlan);

    out.smoke = await cdp.eval(`(async () => {
      document.querySelector('[data-tab="budget"]').click();
      await new Promise((r) => setTimeout(r, 250));
      const row = document.getElementById('budget-left-spend');
      const hero = document.querySelector('.budget-hero');
      const screen = document.getElementById('screen');
      const b0 = row.getBoundingClientRect().top, h0 = hero.getBoundingClientRect().top;
      screen.scrollTop = 200;
      const lineDelta = Math.round(row.getBoundingClientRect().top - b0);
      const heroDelta = Math.round(hero.getBoundingClientRect().top - h0);
      document.querySelector('[data-tab="stats"]').click();
      await new Promise((r) => setTimeout(r, 250));
      const door = document.querySelector('[data-door="dash"]');
      if (door) door.click();
      await new Promise((r) => setTimeout(r, 250));
      const folds = () => [...document.querySelectorAll('.dash-fold')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.getAttribute('data-id'));
      const buttons = [...document.querySelectorAll('.dash-fold')];
      if (buttons[0]) buttons[0].click();
      await new Promise((r) => setTimeout(r, 30));
      const one = folds();
      if (buttons[1]) buttons[1].click();
      await new Promise((r) => setTimeout(r, 30));
      const two = folds();
      return { slogan: row.innerText.replace(/\\s+/g, " ").trim(), sticky: getComputedStyle(row).position, lineDelta, heroDelta, one, two };
    })()`);
    check(out.smoke && !/tap \+ each time/.test(out.smoke.slogan) && /left to spend|over budget/.test(out.smoke.slogan) && out.smoke.sticky !== "sticky" && Math.abs(out.smoke.lineDelta - out.smoke.heroDelta) <= 2, "left to spend still scrolls with the balance");
    check(out.smoke.one.length === 1 && out.smoke.two.length === 1 && out.smoke.one[0] !== out.smoke.two[0], "one dashboard section at a time");

    out.fail = fail;
    console.log(JSON.stringify(out));
    if (fail.length) process.exitCode = 1;
  } catch (err) {
    console.log(JSON.stringify({ error: String(err && err.stack || err), fail: fail, out: out }));
    process.exitCode = 1;
  } finally {
    chrome.kill("SIGKILL");
  }
})();
