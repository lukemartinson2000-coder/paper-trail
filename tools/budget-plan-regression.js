#!/usr/bin/env node
/* Calmer Planned tab: left to plan, collapsed groups, Add a line. Synthetic data only.
 * Usage: node tools/budget-plan-regression.js [--base URL] [--shots dir]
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
const PORT = 11120 + Math.floor(Math.random() * 40);
const CHROME = process.env.CHROME || "/usr/local/bin/google-chrome";
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve(d)); }).on("error", reject);
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function month(id, income, cats) {
  return {
    year: 2026, month: 6,
    incomes: [{ id: "pay", name: "Paycheck", amount: income, date: "2026-06-01" }],
    categories: cats,
    transactions: []
  };
}
function cats(foodLines, extra) {
  const list = [
    { id: "give", name: "Giving", sortOrder: 0, lines: [{ id: "tithe", name: "Giving", assigned: 200, sortOrder: 0 }] },
    { id: "sav", name: "Savings", system: "savings", sortOrder: 1, lines: [{ id: "house", name: "House fund", assigned: 400, sortOrder: 0 }] },
    { id: "home", name: "Housing", sortOrder: 2, lines: [{ id: "rent", name: "Rent", assigned: 1800, sortOrder: 0 }] },
    { id: "go", name: "Transportation", sortOrder: 3, lines: [{ id: "gas", name: "Gas", assigned: 140, sortOrder: 0 }] },
    { id: "food", name: "Food", sortOrder: 4, lines: foodLines },
    { id: "per", name: "Personal", sortOrder: 5, lines: [{ id: "fun", name: "Fun", assigned: 120, sortOrder: 0 }] },
    { id: "buf", name: "Buffer", sortOrder: 6, lines: [] }
  ];
  return extra ? list.concat(extra) : list;
}
function shell(income, categories) {
  return {
    tab: "budget", year: 2026, month: 6, theme: "light", envelopeMode: "planned",
    plan: "premium",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: { "2026-6": month("june", income, categories) },
    worth: { years: [2026], notes: {}, lines: [] }
  };
}
function book(income, foodLines) {
  return {
    tab: "budget", year: 2026, month: 6, theme: "light", envelopeMode: "planned",
    plan: "premium",
    policyConsent: { version: "1.2", acceptedAt: "2026-01-01T00:00:00.000Z", via: "app" },
    onboarding: { status: "done" },
    profile: { name: "Preview", payFrequency: "biweekly", documents: [] },
    compensation: { baseSalary: 0, paychecksPerYear: 26, preTax: [], postTax: [] },
    foo: {}, matters: {},
    months: { "2026-6": month("june", income, cats(foodLines)) },
    worth: { years: [2026], notes: {}, lines: [] }
  };
}
function oneGroup(income, assigned) {
  return shell(income, [{ id: "food", name: "Food", sortOrder: 0, lines: [{ id: "g", name: "Groceries", assigned: assigned, sortOrder: 0 }] }]);
}
function seed(data) {
  return `(() => {
    window.PT_TEST_TODAY = "2026-06-15";
    const orig = window.fetch;
    window.fetch = function (url) {
      if (String(url).indexOf("supabase.co") < 0) return orig.apply(this, arguments);
      return Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    };
    localStorage.setItem("PaperTrail.preview.v6", ${JSON.stringify(JSON.stringify(data))});
    localStorage.setItem("PaperTrail.tourSeen.stats", "1");
  })();`;
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fail = [];
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=/tmp/pt-plan-" + Date.now(), "about:blank"], { stdio: "ignore" });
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
    async function boot(data) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source: seed(data) });
      await send("Page.navigate", { url: BASE.split("?")[0] + "?nosplash=1" });
      for (let i = 0; i < 40; i++) { if (await ev("!!document.querySelector('.mode-toggle')")) break; await sleep(120); }
      await sleep(280);
    }
    async function theme(name) {
      await ev(`document.querySelector('[data-act="bar-menu"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="menu-display"]').click()`);
      await sleep(80);
      await ev(`document.querySelector('[data-act="set-theme"][data-theme="${name}"]').click()`);
      await sleep(250);
    }
    async function crop(sel, name, extra) {
      const box = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      if (!box) { fail.push("crop missing " + sel); return; }
      const y = Math.max(0, box.y - 6);
      const h = Math.min(844 - y, box.h + (extra || 24));
      await shot(name, { x: 0, y: y, width: 390, height: h, scale: 2 });
    }
    async function gap() {
      return ev(`(() => {
        const row = document.getElementById("budget-plan-gap");
        const open = [...document.querySelectorAll(".b-card.open")].map((c) => c.getAttribute("data-card"));
        const bars = [...document.querySelectorAll(".b-card .b-prog")].filter((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 1).length;
        const text = row ? row.textContent.replace(/\\s+/g, " ").trim() : "";
        const color = row ? getComputedStyle(row).color : "";
        return { text, color, open, bars, mode: ((document.querySelector(".mode-toggle .active") || {}).textContent || "").trim(), monthTotal: !!document.getElementById("budget-month-total") };
      })()`);
    }
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    const food = [
      { id: "g", name: "Groceries", assigned: 300, sortOrder: 0 },
      { id: "r", name: "Restaurants", assigned: 200, sortOrder: 1 }
    ];
    await boot(book(6200, food));
    const collapsed = await gap();
    console.log("collapsed", JSON.stringify(collapsed));
    if (!collapsed || collapsed.mode !== "Planned" || collapsed.monthTotal || collapsed.open.length || collapsed.bars) fail.push("collapsed chrome " + JSON.stringify(collapsed));
    if (!collapsed || collapsed.text !== "$3,040.00 left to plan") fail.push("left to plan " + JSON.stringify(collapsed));
    const buf = await ev(`(() => { const card = document.querySelector('[data-card="buf"]'); const amt = card && card.querySelector(".b-card-head .mono"); return amt ? amt.textContent.trim() : ""; })()`);
    if (buf !== "$0.00") fail.push("empty group amount " + buf);
    await crop(".mode-toggle", "plan-collapsed-light.png", 220);
    await theme("dark");
    const collapsedD = await gap();
    if (!collapsedD || collapsedD.text !== "$3,040.00 left to plan") fail.push("dark left to plan " + JSON.stringify(collapsedD));
    await crop(".mode-toggle", "plan-collapsed-dark.png", 220);
    await theme("light");

    await ev(`document.querySelector('[data-card="food"] .b-card-head').click()`);
    await sleep(280);
    const opened = await ev(`(() => {
      const card = document.querySelector('[data-card="food"]');
      const lines = [...card.querySelectorAll(".line-name-ink")].map((n) => n.textContent.trim());
      const amts = [...card.querySelectorAll(".line-assigned-btn")].map((n) => n.textContent.trim());
      const add = card.querySelector("[data-act=add-line]");
      const chev = card.querySelector(".b-chev");
      const rot = chev ? getComputedStyle(chev).transform : "";
      const addLast = add && add.parentElement && add.parentElement.lastElementChild === add;
      return { open: card.classList.contains("open"), lines, amts, add: add ? add.textContent.trim() : "", addLast, rot, bars: card.querySelectorAll(".b-prog").length };
    })()`);
    console.log("opened", JSON.stringify(opened));
    if (!opened || !opened.open || opened.lines.join(",") !== "Groceries,Restaurants" || opened.amts.join(",") !== "$300.00,$200.00") fail.push("food lines " + JSON.stringify(opened));
    if (!opened || opened.add !== "+ Add a line" || !opened.addLast || opened.bars) fail.push("add a line " + JSON.stringify(opened));
    const align = await ev(`(() => {
      const right = (el) => el ? Math.round(el.getBoundingClientRect().right) : null;
      const left = (el) => el ? Math.round(el.getBoundingClientRect().left) : null;
      const food = document.querySelector('[data-card="food"]');
      const give = document.querySelector('[data-card="give"]');
      const inc = document.querySelector('[data-card="income"]');
      const amounts = [inc, give, food].map((card) => right(card && card.querySelector(".b-plan-amt .mono"))).concat([...food.querySelectorAll(".line-assigned-btn")].map(right));
      const chevs = [...document.querySelectorAll(".b-chev")].map(left);
      const linePens = [...food.querySelectorAll(".plan-pencil")].map(left);
      const name = food.querySelector(".b-card-name");
      const pen = food.querySelector(".b-head-pencil");
      const lineName = food.querySelector(".line-name-ink");
      const add = food.querySelector("[data-act=add-line]");
      const font = (el) => el ? getComputedStyle(el).fontFamily : "";
      return {
        amounts, chevs, linePens,
        penAfterName: pen && name ? pen.getBoundingClientRect().left > name.getBoundingClientRect().left + 8 : false,
        nameFont: font(lineName),
        addFont: font(add),
        nameColor: lineName ? getComputedStyle(lineName).color : ""
      };
    })()`);
    console.log("align", JSON.stringify(align));
    if (!align || Math.max.apply(null, align.amounts) - Math.min.apply(null, align.amounts) > 1) fail.push("amount edges " + JSON.stringify(align && align.amounts));
    if (!align || Math.max.apply(null, align.chevs) - Math.min.apply(null, align.chevs) > 1) fail.push("chevrons shifted " + JSON.stringify(align && align.chevs));
    if (!align || align.linePens.length < 2 || Math.max.apply(null, align.linePens) - Math.min.apply(null, align.linePens) > 1) fail.push("line pencils " + JSON.stringify(align && align.linePens));
    if (!align || !align.penAfterName) fail.push("group pencil still in front of the name");
    if (!align || !/serif|Iowan|Palatino|Georgia/i.test(align.nameFont + " " + align.addFont)) fail.push("line font " + JSON.stringify(align));
    if (align && align.nameColor === "rgb(46, 108, 106)") fail.push("line name still teal");
    if (!opened || opened.rot === "none") fail.push("chevron did not turn " + JSON.stringify(opened));
    await crop('[data-card="food"]', "plan-expanded-light.png", 8);
    await theme("dark");
    await crop('[data-card="food"]', "plan-expanded-dark.png", 8);
    await ev(`document.querySelector('[data-mode="spent"]').click()`);
    await sleep(200);
    await ev(`document.querySelector('[data-mode="planned"]').click()`);
    await sleep(250);
    const remembered = await ev(`document.querySelector('[data-card="food"]').classList.contains("open")`);
    if (!remembered) fail.push("expanded food was forgotten this session");
    const spentOk = await ev(`(() => {
      document.querySelector('[data-mode="remaining"]').click();
      return true;
    })()`);
    await sleep(250);
    const rem = await ev(`(() => ({
      mode: ((document.querySelector(".mode-toggle .active") || {}).textContent || "").trim(),
      gap: !!document.getElementById("budget-plan-gap"),
      total: (document.getElementById("budget-month-total") || {}).textContent || "",
      bars: document.querySelectorAll(".b-card .b-prog").length,
      add: (document.querySelector("[data-act=add-line]") || {}).textContent || ""
    }))()`);
    console.log("remaining", JSON.stringify(rem), spentOk);
    if (!rem || rem.mode !== "Remaining" || rem.gap || !/left this month/.test(rem.total) || !rem.bars) fail.push("remaining changed " + JSON.stringify(rem));
    if (rem && rem.add.trim() !== "+ Add item") fail.push("remaining add label " + rem.add);

    await boot(oneGroup(1000, 1800));
    const over = await gap();
    console.log("over", JSON.stringify(over));
    if (!over || over.text !== "$800.00 over planned") fail.push("over planned " + JSON.stringify(over));
    if (!over || over.color === "rgb(196, 92, 92)" || /left to plan/.test(over.text)) fail.push("over tone " + JSON.stringify(over));
    await crop("#budget-plan-gap", "plan-over-light.png", 36);
    await theme("dark");
    const overD = await gap();
    if (!overD || overD.text !== "$800.00 over planned" || overD.color === over.color) fail.push("dark over " + JSON.stringify(overD));
    await crop("#budget-plan-gap", "plan-over-dark.png", 36);

    await boot(oneGroup(500, 500));
    const full = await gap();
    console.log("full", JSON.stringify(full));
    if (!full || full.text || full.mode !== "Planned") fail.push("full plan still shows a line " + JSON.stringify(full));
    const tight = await ev(`(() => {
      const bar = document.querySelector(".mode-toggle").getBoundingClientRect();
      const card = document.querySelector(".b-card").getBoundingClientRect();
      return { gap: Math.round(card.top - bar.bottom), text: document.body.innerText.indexOf("left to plan") >= 0 || document.body.innerText.indexOf("over planned") >= 0 };
    })()`);
    if (!tight || tight.text || tight.gap > 80) fail.push("full plan gap " + JSON.stringify(tight));
    await crop(".mode-toggle", "plan-full-light.png", 160);
    await theme("dark");
    const fullD = await gap();
    if (!fullD || fullD.text) fail.push("dark full plan line " + JSON.stringify(fullD));
    await crop(".mode-toggle", "plan-full-dark.png", 160);
  } catch (e) {
    fail.push(String(e && e.stack || e));
  } finally {
    try { chrome.kill("SIGKILL"); } catch (e) {}
  }
  if (fail.length) {
    console.error("PLAN FAIL\n" + fail.join("\n"));
    process.exit(1);
  }
  console.log("budget-plan-regression: ok");
})();
