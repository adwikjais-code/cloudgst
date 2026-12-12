/* Claude AI layer tests: pure helpers + HTTP endpoints (fake Anthropic server ke saath).
 * Asli Claude API call nahi hota — test khud ek local fake server chala kar verify karta hai.
 * Run: npm test
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { buildAiUserMessage, extractClaudeText, CLAUDE_SYSTEM_PROMPT } = require("../server.js");

const ROOT = path.join(__dirname, "..");
const SECRET = "test-secret-ai";

function waitForHealth(base, child, getLog, tries = 100) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const onExit = (code) => { if (!settled) { settled = true; reject(new Error("server exited early (" + code + "): " + getLog().slice(-400))); } };
    child.once("exit", onExit);
    const tick = async (n) => {
      if (settled) return;
      try { const r = await fetch(base + "/health"); if (r.ok) { settled = true; child.off("exit", onExit); return resolve(); } } catch (_) {}
      if (n <= 0) { settled = true; child.off("exit", onExit); return reject(new Error("server start nahi hua: " + getLog().slice(-400))); }
      setTimeout(() => tick(n - 1), 100);
    };
    tick(tries);
  });
}

let nextPort = 21000 + Math.floor(Math.random() * 20000);
async function withBridge(env, fn) {
  const port = nextPort++;
  const child = spawn(process.execPath, ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(port), API_SECRET: SECRET, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", d => { log += d; });
  child.stderr.on("data", d => { log += d; });
  const base = "http://127.0.0.1:" + port;
  try {
    await waitForHealth(base, child, () => log);
    await fn(base);
  } finally {
    child.kill("SIGKILL");
  }
}

// Fake Anthropic API — bridge ka endpoint yahan pahunche to hi asli integration maana jayega
function startFakeClaude(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", d => { body += d; });
      req.on("end", () => {
        let json = {};
        try { json = JSON.parse(body || "{}"); } catch (_) {}
        const out = handler({ url: req.url, headers: req.headers, body: json });
        res.writeHead(out.status || 200, { "content-type": "application/json" });
        res.end(JSON.stringify(out.json || {}));
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}

/* --------------------------- pure helpers --------------------------- */

test("buildAiUserMessage: ask task", () => {
  const r = buildAiUserMessage("ask", null, "GSTR-3B late fee kaise nikle?");
  assert.equal(r.ok, true);
  assert.equal(r.task, "ask");
  assert.match(r.text, /late fee/);
});

test("buildAiUserMessage: ask khaali sawaal reject", () => {
  assert.equal(buildAiUserMessage("ask", null, "   ").ok, false);
  assert.equal(buildAiUserMessage("ask", null, "").error.includes("Sawaal"), true);
});

test("buildAiUserMessage: unknown task reject", () => {
  assert.equal(buildAiUserMessage("hack", {}, "").ok, false);
});

test("buildAiUserMessage: notices data ke bina reject (khaali fetch par AI call na ho)", () => {
  const r = buildAiUserMessage("notices", [], "");
  assert.equal(r.ok, false);
  assert.match(r.error, /data khaali/);
  assert.equal(buildAiUserMessage("notice", null, "").ok, false);
});

test("buildAiUserMessage: followup payload JSON ban kar message me aata hai", () => {
  const r = buildAiUserMessage("followup", [{ client: "ZARA RUGS", due: 2 }], "short rakhna");
  assert.equal(r.ok, true);
  assert.match(r.text, /WhatsApp/);
  assert.match(r.text, /"ZARA RUGS"/);
  assert.match(r.text, /short rakhna/);
});

test("buildAiUserMessage: bahut bada data truncate hota hai", () => {
  const big = [{ x: "y".repeat(60000) }];
  const r = buildAiUserMessage("gstr2b", big, "");
  assert.equal(r.ok, true);
  assert.match(r.text, /truncate/);
  assert.equal(r.text.length < 40000, true);
});

test("extractClaudeText: normal response", () => {
  const out = extractClaudeText({ content: [{ type: "text", text: "Namaste" }, { type: "text", text: "Duniya" }], model: "m1", stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 2 } });
  assert.equal(out.ok, true);
  assert.equal(out.text, "Namaste\nDuniya");
  assert.equal(out.usage.input, 5);
  assert.equal(out.usage.output, 2);
});

test("extractClaudeText: API error aur khaali content", () => {
  assert.equal(extractClaudeText({ error: { message: "bad key" } }).ok, false);
  assert.match(extractClaudeText({ error: { message: "bad key" } }).error, /bad key/);
  assert.equal(extractClaudeText({ content: [] }).ok, false);
  assert.equal(extractClaudeText(null).ok, false);
});

test("CLAUDE_SYSTEM_PROMPT: scope + secret safety", () => {
  assert.match(CLAUDE_SYSTEM_PROMPT, /GST/);
  assert.match(CLAUDE_SYSTEM_PROMPT, /password|OTP/);
});

/* ---------------------------- HTTP layer ---------------------------- */

test("GET /api/ai/status: key nahi hai to disabled (key kabhi leak na ho)", async () => {
  await withBridge({ ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: "" }, async (base) => {
    const r = await fetch(base + "/api/ai/status", { headers: { "x-api-secret": SECRET } });
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.enabled, false);
    assert.equal(j.model, null);
    assert.equal(JSON.stringify(j).includes(SECRET), false);
  });
});

test("POST /api/ai/ask: key nahi hai to 503 with hint", async () => {
  await withBridge({ ANTHROPIC_API_KEY: "" }, async (base) => {
    const r = await fetch(base + "/api/ai/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-secret": SECRET },
      body: JSON.stringify({ task: "ask", question: "hi" })
    });
    assert.equal(r.status, 503);
    const j = await r.json();
    assert.equal(j.code, "ai_disabled");
    assert.match(j.error, /ANTHROPIC_API_KEY/);
  });
});

test("POST /api/ai/ask: bad task 400", async () => {
  await withBridge({ ANTHROPIC_API_KEY: "sk-test-fake" }, async (base) => {
    const r = await fetch(base + "/api/ai/ask", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-secret": SECRET },
      body: JSON.stringify({ task: "hack", question: "hi" })
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).ok, false);
  });
});

test("POST /api/ai/ask: x-api-secret ke bina 401 (AI endpoint bhi protected)", async () => {
  await withBridge({ ANTHROPIC_API_KEY: "sk-test-fake" }, async (base) => {
    const r = await fetch(base + "/api/ai/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "ask", question: "hi" })
    });
    assert.equal(r.status, 401);
  });
});

test("POST /api/ai/ask: Claude 401 par saaf hint aata hai", async () => {
  const fake = await startFakeClaude(() => ({ status: 401, json: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } }));
  try {
    const fakeUrl = "http://127.0.0.1:" + fake.port;
    await withBridge({ ANTHROPIC_API_KEY: "sk-wrong", ANTHROPIC_BASE_URL: fakeUrl }, async (base) => {
      const r = await fetch(base + "/api/ai/ask", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-secret": SECRET },
        body: JSON.stringify({ task: "ask", question: "hi" })
      });
      assert.equal(r.status, 502);
      const j = await r.json();
      assert.equal(j.code, "claude_401");
      assert.match(j.error, /api|key/i);
    });
  } finally { fake.srv.close(); }
});
