/* Claude AI panel — bridge ke /api/ai/* endpoints se baat karta hai.
 * API key SIRF server ke env (ANTHROPIC_API_KEY) me rehti hai; app me kabhi nahi aati.
 * AI band ho to panel saaf batata hai aur "Ask AI" 503 par friendly message dikhata hai.
 */
(function () {
  "use strict";

  var CLIENTS_STORAGE_KEY = "gst_tracker_verified_clients_v5";
  var NOTICE_LOG_STORAGE_KEY = "gst_notice_log_v1";

  function $(id) { return document.getElementById(id); }
  function toast(msg) { try { if (typeof showToast === "function") showToast(msg); } catch (_) {} }

  function safeParse(raw) {
    try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
  }

  // localStorage se clients — tracker-and-sync ka private array global nahi hai,
  // isliye wahi STORAGE_KEY padhte hain jo app har save par likhta hai.
  function getClients() {
    var arr = safeParse(localStorage.getItem(CLIENTS_STORAGE_KEY));
    return Array.isArray(arr) ? arr : [];
  }
  function getNoticeLog() {
    var arr = safeParse(localStorage.getItem(NOTICE_LOG_STORAGE_KEY));
    return Array.isArray(arr) ? arr : [];
  }

  // AI ko sirf zaroori fields bhejte hain (pure PII/passwords nahi) — payload chhota bhi rehta hai
  function slimClient(c) {
    return {
      category: c.category || "",
      client: c.client || "",
      firm: c.firm || "",
      gstin: c.gstin || "",
      type: c.clientType || "",
      filed: !!c.filed,
      dueMon: Number(c.dueMon || 0),
      ptDate: c.ptDate || "",
      noticeStatus: c.noticeStatus || "",
      reference: c.reference || "",
      status: c.status || "Active"
    };
  }
  function slimNotice(n) {
    return {
      date: n.noticeDate || n.date || "",
      type: n.noticeType || n.type || "",
      gstin: n.gstin || "",
      client: n.client || "",
      subject: n.subject || ""
    };
  }

  function pendingClients() {
    return getClients()
      .filter(function (c) {
        var inactive = String(c.status || "").toLowerCase() === "inactive";
        var due = Number(c.dueMon || 0);
        var notice = String(c.noticeStatus || "").trim();
        return !inactive && (due > 0 || !c.filed || (notice && notice.toLowerCase() !== "closed"));
      })
      .map(slimClient)
      .slice(0, 80); // AI input ko chhota rakho
  }

  function buildPayload(task) {
    if (task === "notices") {
      var log = getNoticeLog().slice(0, 60).map(slimNotice);
      if (log.length) return log;
      // Notice log khaali ho to clients ke noticeStatus se bana lo
      return getClients()
        .filter(function (c) { return String(c.noticeStatus || "").trim(); })
        .map(slimClient)
        .slice(0, 60);
    }
    if (task === "clients") return getClients().map(slimClient).slice(0, 120);
    if (task === "followup") return pendingClients();
    if (task === "gstr2b") {
      // 2B data portal fetch ke baad client.portalData me save hota hai (period-wise history ke saath)
      var out = [];
      getClients().forEach(function (c) {
        var pd = c.portalData;
        if (!pd) return;
        out.push({
          client: c.client || "",
          gstin: c.gstin || "",
          period: pd.period || pd.updatedAt || "",
          itc: {
            igst: Number(pd.igst || 0),
            cgst: Number(pd.cgst || 0),
            sgst: Number(pd.sgst || 0),
            cess: Number(pd.cess || 0),
            ineligible: Number(pd.ineligible || 0)
          },
          ecom: { gross: Number(pd.ecomGross || 0), tcs: Number(pd.ecomTcs || 0) },
          suppliers: Number(pd.suppliers || 0),
          gstr2bStatus: pd.gstr2bStatus || ""
        });
      });
      return out.slice(0, 40);
    }
    return null;
  }

  var busy = false;
  function setBusy(on) {
    busy = !!on;
    var btn = $("gpAiAskBtn");
    if (btn) {
      btn.disabled = busy;
      btn.textContent = busy ? "Soch raha hai…" : "Ask AI";
      btn.className = busy
        ? "px-3 py-2 rounded-xl bg-violet-300 text-white text-xs font-semibold cursor-wait"
        : "px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold transition";
    }
    document.querySelectorAll(".gpAiTaskBtn").forEach(function (b) { b.disabled = busy; });
  }

  function showAnswer(text, meta) {
    var box = $("gpAiAnswerBox");
    var pre = $("gpAiAnswer");
    var m = $("gpAiMeta");
    if (!box || !pre) return;
    pre.textContent = text || "—";
    if (m) m.textContent = meta || "—";
    box.classList.remove("hidden");
  }
  function hideAnswer() {
    var box = $("gpAiAnswerBox");
    if (box) box.classList.add("hidden");
  }

  // Panel khulne par status: server par key hai ya nahi
  function refreshStatus() {
    var el = $("gpAiStatus");
    if (el) el.textContent = "Status check ho raha hai…";
    if (typeof gpCallBridge !== "function") {
      if (el) el.textContent = "Bridge module load nahi hua — page refresh karein.";
      return;
    }
    gpCallBridge("/api/ai/status", null, { retry: false, timeoutMs: 10000 })
      .then(function (r) {
        if (!el) return;
        if (r && r.enabled) {
          el.textContent = "✅ AI ready hai (model: " + (r.model || "claude") + ") — key server par safe hai.";
          el.className = "text-[11px] text-emerald-700";
        } else {
          el.textContent = "⚠️ AI server par band hai — Railway/Render ke Environment variables me ANTHROPIC_API_KEY daal kar server restart karein.";
          el.className = "text-[11px] text-amber-700";
        }
      })
      .catch(function (e) {
        if (!el) return;
        el.textContent = "⚠️ Server se baat nahi hui: " + (e && e.message ? e.message : e);
        el.className = "text-[11px] text-rose-700";
      });
  }

  function askAi(task) {
    if (busy) return;
    var q = ($("gpAiQuestionInp") && $("gpAiQuestionInp").value || "").trim();
    var isChat = task === "ask" || (!task && q);
    if (!task) task = "ask";
    if (task === "ask" && !q) { toast("Pehle sawaal likhein."); return; }

    var payload = null;
    if (!isChat) {
      payload = buildPayload(task);
      if (!payload || !payload.length) {
        var what = { notices: "koi notice", gstr2b: "GSTR-2B data", clients: "koi client", followup: "koi pending client" }[task] || "data";
        toast("AI ke liye " + what + " nahi mila — pehle portal se fetch/sync karein.");
        return;
      }
    }

    setBusy(true);
    hideAnswer();
    showAnswer("⏳ Claude se jawab aa raha hai…", "—");
    gpCallBridge("/api/ai/ask", { task: task, payload: payload, question: q }, { retry: false, timeoutMs: 90000 })
      .then(function (r) {
        var meta = (r.model || "claude") + (r.usage ? (" · tokens in/out: " + r.usage.input + "/" + r.usage.output) : "");
        showAnswer(r.text || "—", meta);
      })
      .catch(function (e) {
        var d = (e && e.data) || {};
        var msg;
        if (d.code === "ai_disabled") {
          msg = "⚠️ AI server par on nahi hai.\n\nFix: Railway/Render → Variables me ANTHROPIC_API_KEY daalein → server restart → is panel ko band karke dobara 🤖 AI dabayein.";
        } else if (d.code === "claude_401") {
          msg = "🔑 Claude API key galat hai — ANTHROPIC_API_KEY dobara check karein aur server restart karein.";
        } else if (d.code === "claude_timeout") {
          msg = "⌛ Claude ne time liya zyada — thodi der baad dobara koshish karein.";
        } else {
          msg = "⚠️ " + (e && e.message ? e.message : "AI call fail hui.");
        }
        showAnswer(msg, "error");
        toast("AI: " + (d.code || "error"));
      })
      .finally(function () { setBusy(false); });
  }

  function openPanel() {
    var p = $("gpAiPanel");
    if (!p) return;
    p.classList.remove("hidden");
    refreshStatus();
    try { p.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
  }

  function init() {
    var openBtn = $("gpAiBtn");
    var closeBtn = $("gpAiCloseBtn");
    var askBtn = $("gpAiAskBtn");
    var copyBtn = $("gpAiCopyBtn");
    if (openBtn) openBtn.addEventListener("click", openPanel);
    if (closeBtn) closeBtn.addEventListener("click", function () { $("gpAiPanel").classList.add("hidden"); });
    document.querySelectorAll(".gpAiTaskBtn").forEach(function (b) {
      b.addEventListener("click", function () { askAi(b.getAttribute("data-ai-task")); });
    });
    if (askBtn) askBtn.addEventListener("click", function () { askAi("ask"); });
    var qInp = $("gpAiQuestionInp");
    if (qInp) qInp.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); askAi("ask"); } });
    if (copyBtn) copyBtn.addEventListener("click", function () {
      var t = ($("gpAiAnswer") && $("gpAiAnswer").textContent) || "";
      var done = function () { toast("📋 Copy ho gaya"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { toast("Copy fail — manually select karein."); });
      else toast("Copy support nahi hai — manually select karein.");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.gpAiPanel = { open: openPanel, ask: askAi, refreshStatus: refreshStatus };
})();
