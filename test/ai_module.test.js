/* web/js/ai-module.js ka wiring test — bina browser, stub DOM ke saath.
 * (Playwright browser sandbox me nahi milta, isliye halka vm harness.)
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "web", "js", "ai-module.js"), "utf8");

function makeEl(id) {
  const listeners = {};
  return {
    id, textContent: "", value: "", disabled: false, innerText: "", className: "",
    _classes: new Set(id === "gpAiPanel" ? ["hidden"] : []),
    classList: {
      add(c) { this._owner._classes.add(c); },
      remove(c) { this._owner._classes.delete(c); },
      contains(c) { return this._owner._classes.has(c); },
    },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    fire(t, ev) { (listeners[t] || []).forEach(fn => fn(ev || { preventDefault() {} })); },
    scrollIntoView() {},
    getAttribute(name) { return name === "data-ai-task" ? (this._task || null) : null; },
  };
}

function makeHarness(opts) {
  const o = opts || {};
  const ids = ["gpAiBtn", "gpAiStatus", "gpAiCloseBtn", "gpAiPanel", "gpAiQuestionInp", "gpAiAskBtn",
    "gpAiAnswerBox", "gpAiAnswer", "gpAiMeta", "gpAiCopyBtn"];
  const els = {};
  ids.forEach(id => { const el = makeEl(id); el.classList._owner = el; els[id] = el; });
  const taskBtns = ["notices", "gstr2b", "clients", "followup"].map(t => {
    const el = makeEl("task-" + t); el.classList._owner = el; el._task = t;
    return el;
  });
  const store = Object.assign({}, o.storage || {});
  const calls = [];
  const toasts = [];
  const ctx = {
    console,
    setTimeout, clearTimeout, Promise, JSON, Number, String, Array, Object, Date, Math,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    },
    window: {},
    document: {
      readyState: "complete",
      getElementById: id => els[id] || null,
      querySelectorAll: sel => (sel === ".gpAiTaskBtn" ? taskBtns : []),
      addEventListener() {},
    },
    navigator: {},
    gpCallBridge: (endpoint, body, opts) => {
      calls.push({ endpoint, body, opts });
      const handler = o.bridge || (() => Promise.resolve({ ok: true, enabled: false }));
      return handler(endpoint, body, opts);
    },
    showToast: m => toasts.push(m),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, els, taskBtns, calls, toasts, store };
}

const CLIENTS_KEY = "gst_tracker_verified_clients_v5";
const seedClients = JSON.stringify([
  { client: "ZARA RUGS", firm: "ZARA", gstin: "09GGLPA9149F1Z2", dueMon: 2, filed: false, noticeStatus: "", status: "Active", category: "PAID CLINTS", reference: "R ANSARI" },
  { client: "CLEAN CO", firm: "CLEAN", gstin: "09EMJPB3234G1Z8", dueMon: 0, filed: true, noticeStatus: "Closed", status: "Active" },
  { client: "OLD CO", firm: "OLD", gstin: "09FGQPA2544N1ZW", dueMon: 3, filed: false, status: "Inactive" },
  { client: "NOTICE CO", firm: "NC", gstin: "09CUKPB9862K1ZY", dueMon: 0, filed: true, noticeStatus: "NOTICE AAYA", status: "Active" },
]);

test("ai-module: init listeners lagte hain aur panel khulta hai", async () => {
  const h = makeHarness({ storage: { [CLIENTS_KEY]: seedClients } });
  h.els.gpAiBtn.fire("click");
  assert.equal(h.els.gpAiPanel.classList.contains("hidden"), false);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(h.calls[0].endpoint, "/api/ai/status");
});

test("ai-module: status enabled par green message", async () => {
  const h = makeHarness({
    storage: { [CLIENTS_KEY]: seedClients },
    bridge: () => Promise.resolve({ ok: true, enabled: true, model: "claude-x" })
  });
  h.els.gpAiBtn.fire("click");
  await new Promise(r => setTimeout(r, 20));
  assert.match(h.els.gpAiStatus.textContent, /AI ready hai/);
  assert.match(h.els.gpAiStatus.textContent, /claude-x/);
});

test("ai-module: status disabled par key daalne ka hint (key kabhi print na ho)", async () => {
  const h = makeHarness({
    storage: { [CLIENTS_KEY]: seedClients },
    bridge: () => Promise.resolve({ ok: true, enabled: false, model: null })
  });
  h.els.gpAiBtn.fire("click");
  await new Promise(r => setTimeout(r, 20));
  assert.match(h.els.gpAiStatus.textContent, /ANTHROPIC_API_KEY/);
});

test("ai-module: followup task sirf pending clients bhejta hai", async () => {
  const h = makeHarness({
    storage: { [CLIENTS_KEY]: seedClients },
    bridge: (ep) => ep === "/api/ai/ask"
      ? Promise.resolve({ ok: true, text: "reminder ready", model: "m", usage: { input: 10, output: 5 } })
      : Promise.resolve({ ok: true, enabled: true, model: "m" })
  });
  h.taskBtns.find(b => b === h.taskBtns[3]).fire("click");
  await new Promise(r => setTimeout(r, 20));
  const ask = h.calls.find(c => c.endpoint === "/api/ai/ask");
  assert.ok(ask, "ask call hui");
  assert.equal(ask.body.task, "followup");
  const names = ask.body.payload.map(c => c.client);
  assert.deepEqual(names.sort(), ["NOTICE CO", "ZARA RUGS"]); // inactive aur clean client nahi
  assert.equal(h.els.gpAiAnswer.textContent, "reminder ready");
  assert.match(h.els.gpAiMeta.textContent, /tokens in\/out: 10\/5/);
});

test("ai-module: data na ho to AI call nahi hoti, toast aata hai", async () => {
  const h = makeHarness({ storage: {}, bridge: () => Promise.resolve({ ok: true }) });
  h.taskBtns[0].fire("click"); // notices — koi log/data nahi
  await new Promise(r => setTimeout(r, 10));
  assert.equal(h.calls.filter(c => c.endpoint === "/api/ai/ask").length, 0);
  assert.match(h.toasts.join(" "), /notice nahi mila/);
});

test("ai-module: ask khaali sawaal par kuch nahi bhejta", async () => {
  const h = makeHarness({ storage: { [CLIENTS_KEY]: seedClients }, bridge: () => Promise.resolve({ ok: true }) });
  h.els.gpAiAskBtn.fire("click");
  await new Promise(r => setTimeout(r, 10));
  assert.equal(h.calls.filter(c => c.endpoint === "/api/ai/ask").length, 0);
  assert.match(h.toasts.join(" "), /sawaal/);
});

test("ai-module: ask question ke saath jaata hai aur ai_disabled par fix batata hai", async () => {
  const h = makeHarness({
    storage: { [CLIENTS_KEY]: seedClients },
    bridge: (ep) => ep === "/api/ai/ask"
      ? Promise.reject(Object.assign(new Error("AI abhi band hai"), { data: { code: "ai_disabled" } }))
      : Promise.resolve({ ok: true, enabled: false })
  });
  h.els.gpAiQuestionInp.value = "late fee kaise nikle?";
  h.els.gpAiAskBtn.fire("click");
  await new Promise(r => setTimeout(r, 30));
  const ask = h.calls.find(c => c.endpoint === "/api/ai/ask");
  assert.equal(ask.body.task, "ask");
  assert.equal(ask.body.question, "late fee kaise nikle?");
  assert.equal(ask.body.payload, null);
  assert.match(h.els.gpAiAnswer.textContent, /ANTHROPIC_API_KEY/);
  assert.equal(h.els.gpAiAskBtn.disabled, false); // busy reset
});

test("ai-module: clients payload me password jaisi koi key nahi jaati", async () => {
  const withSecret = JSON.stringify([{
    client: "X", gstin: "09GGLPA9149F1Z2", dueMon: 1, filed: false, status: "Active",
    password: "super-secret", portalPassword: "another-secret", mobile: "9999999999"
  }]);
  const h = makeHarness({
    storage: { [CLIENTS_KEY]: withSecret },
    bridge: (ep) => ep === "/api/ai/ask" ? Promise.resolve({ ok: true, text: "ok", model: "m" }) : Promise.resolve({ ok: true, enabled: true })
  });
  h.taskBtns[2].fire("click"); // clients
  await new Promise(r => setTimeout(r, 20));
  const ask = h.calls.find(c => c.endpoint === "/api/ai/ask");
  const sent = JSON.stringify(ask.body.payload);
  assert.equal(sent.includes("super-secret"), false);
  assert.equal(sent.includes("another-secret"), false);
  assert.equal(sent.includes("9999999999"), false);
  assert.equal(sent.includes("09GGLPA9149F1Z2"), true); // GSTIN allowed
});
