// =====================================================================================
// WHATSAPP QUEUE MODE ("Send & Next ->") — 100% Free Official wa.me Queue (v6.3.33)
// Zero paid API / zero subscription: personalized bulk follow-ups in 3-4 minutes!
// =====================================================================================
(function initWaQueueModule() {
  const WA_QUEUE_SENT_KEY = "cg_wa_queue_sent_v1";
  const WA_QUEUE_CUSTOM_TPL_KEY = "cg_wa_queue_custom_tpl_v1";

  const PRESETS = [
    { id: "fee_due",     icon: "💰", label: "Fee Due Reminder",   short: "Fee Due" },
    { id: "etsy_stmt",   icon: "🛍️", label: "Etsy Statement",     short: "Etsy Stmt" },
    { id: "ret_pending", icon: "⏳", label: "Return Pending",      short: "Pending" },
    { id: "ret_filed",   icon: "✅", label: "Return Filed ✓",      short: "Filed ✓" },
    { id: "custom",      icon: "✍️", label: "Custom Message",      short: "Custom" }
  ];

  let activePreset = "fee_due";
  let feeSubFilter = "ALL_DUE"; // ALL_DUE | CRITICAL_2M
  let customAudience = "ALL_ACTIVE"; // ALL_ACTIVE | ETSY | REGULAR | FEE_DUE | PENDING | TABLE_FILTERED
  let queueItems = [];
  let cursor = 0;
  let skippedKeys = new Set();
  let customTemplate = (function () {
    try {
      return localStorage.getItem(WA_QUEUE_CUSTOM_TPL_KEY) ||
        "नमस्ते {client} जी ({firm}) 🙏\n\nआपके {month} माह के GST कार्य के संबंध में यह संदेश है।\nकृपया समय पर आवश्यक जानकारी भेज दें।\n\nधन्यवाद 🙏\n- Jaiswal & Associates";
    } catch (_) {
      return "नमस्ते {client} जी ({firm}) 🙏\n\nधन्यवाद 🙏";
    }
  })();

  function escHtml(v) {
    return typeof window.cgEsc === "function"
      ? window.cgEsc(v)
      : String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function todayStamp() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function loadSentMap() {
    try {
      const raw = localStorage.getItem(WA_QUEUE_SENT_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (parsed && parsed.day === todayStamp() && parsed.byPreset && typeof parsed.byPreset === "object") {
        return parsed;
      }
    } catch (_) {}
    return { day: todayStamp(), byPreset: {} };
  }

  function saveSentMap(mapObj) {
    try { localStorage.setItem(WA_QUEUE_SENT_KEY, JSON.stringify(mapObj)); } catch (_) {}
  }

  function getSentSet(presetId) {
    const m = loadSentMap();
    const arr = Array.isArray(m.byPreset[presetId]) ? m.byPreset[presetId] : [];
    return new Set(arr);
  }

  function markClientSent(presetId, key) {
    const m = loadSentMap();
    const cur = new Set(Array.isArray(m.byPreset[presetId]) ? m.byPreset[presetId] : []);
    cur.add(key);
    m.byPreset[presetId] = Array.from(cur);
    saveSentMap(m);
  }

  function clearSentForPreset(presetId) {
    const m = loadSentMap();
    m.byPreset[presetId] = [];
    saveSentMap(m);
    skippedKeys.clear();
  }

  function clientKeyOf(c) {
    if (typeof getClientKey === "function") return getClientKey(c) || String(c.sr);
    return String(c.sr || c.client || "");
  }

  function normalizeWaPhone(mobile) {
    const raw = String(mobile || "").replace(/\D/g, "");
    if (!raw || raw.length < 10) return "";
    return raw.length === 10 ? "91" + raw : raw;
  }

  function getPrevMonthLabel() {
    if (typeof prevMonthHindi === "function") return prevMonthHindi();
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const d = new Date();
    const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
    return names[prev.getMonth()] + " " + prev.getFullYear();
  }

  function buildMessageForClient(c, presetId) {
    const nm = String(c.client || "").replace(/\*/g, "").trim();
    const firm = (c.firm && c.firm !== "-") ? c.firm : "";
    const firmParen = firm ? ` (${firm})` : "";
    const mon = getPrevMonthLabel();
    const fb = typeof getClientFeeBreakdown === "function" ? getClientFeeBreakdown(c) : { totalPending: 0, delayMon: Number(c.dueMon || 0), sixMonthPaid: false, formulaShort: "" };
    const upi = typeof getUpiConfig === "function" ? getUpiConfig() : { upiId: "", upiName: "JAISWAL & ASSOCIATES" };
    const dueAmt = Number(fb.totalPending || 0);
    const upiText = upi.upiId
      ? `\n📲 *UPI ID:* \`${upi.upiId}\` (${upi.upiName})${dueAmt > 0 ? ` — Amount: *₹${dueAmt.toLocaleString("en-IN")}*` : ""}\n`
      : "";

    if (presetId === "etsy_stmt") {
      return `नमस्ते ${nm} जी${firmParen} 🙏\n\n` +
        `*${mon}* माह की GST रिटर्न (GSTR-1 / 3B) फाइलिंग के लिए कृपया अपना *Etsy Monthly Statement (CSV)* और इस माह के *Export Shipping Bills / Purchase Bills* भेज दें।\n\n` +
        `समय पर स्टेटमेंट मिलने से आपकी रिटर्न बिना किसी लेट फीस के फाइल हो जाएगी।\n\n` +
        `धन्यवाद 🙏\n- Jaiswal & Associates`;
    }

    if (presetId === "fee_due") {
      let detail = "";
      if (fb.sixMonthPaid) {
        const actCount = Math.max(1, Number(fb.activeDueMon || 0));
        const actTot = actCount * Number(fb.activeRate || 300);
        detail =
          `• 6-Month Nil Package: *Paid (PT: ${c.ptDate || "-"})*\n` +
          `• Active (Sale) Months Due: *${actCount} Month(s)* (@ ₹${fb.activeRate}/माह) = *₹${actTot.toLocaleString("en-IN")}*\n` +
          `• *कुल देय राशि (Total Due): ₹${dueAmt.toLocaleString("en-IN")}*`;
      } else {
        detail =
          `• Paid Till (PT Date): *${c.ptDate || "N/A"}* (*${fb.delayMon} Month(s) Delay*)\n` +
          (fb.activeDueMon > 0
            ? `• Active (Sale) Months (@ ₹${fb.activeRate}/माह): *${fb.activeDueMon} Month(s)* = *₹${fb.activeFee.toLocaleString("en-IN")}*\n`
            : `• 6-Month Nil Filing Package: *₹${Number(fb.pkgRate || 1200).toLocaleString("en-IN")}*\n`) +
          `• *कुल बकाया राशि (Total Pending Fee): ₹${dueAmt.toLocaleString("en-IN")}*`;
      }
      return `नमस्ते ${nm} जी${firmParen} 🙏\n\n` +
        `आपकी GST कंसल्टेंसी फ़ीस का विवरण नीचे दिया गया है:\n` +
        detail + `\n` + upiText + `\n` +
        `कृपया जल्द से जल्द पेमेंट करके स्क्रीनशॉट इसी नंबर पर भेज दें ताकि आपकी GST फाइलिंग समय पर होती रहे।\n\n` +
        `धन्यवाद 🙏\n- Jaiswal & Associates`;
    }

    if (presetId === "ret_pending") {
      const gstLine = c.gstin ? `GSTIN: *${c.gstin}*\n` : "";
      return `नमस्ते ${nm} जी${firmParen} 🙏\n\n` +
        gstLine +
        `⏳ आपके *${mon}* माह की GST रिटर्न अभी *पेंडिंग (Pending)* है।\n` +
        `कृपया इस माह के बिल / स्टेटमेंट भेज दें और फाइलिंग OTP के लिए उपलब्ध रहें ताकि ड्यू डेट से पहले रिटर्न फाइल हो सके।\n\n` +
        `धन्यवाद 🙏\n- Jaiswal & Associates`;
    }

    if (presetId === "ret_filed") {
      const gstLine = c.gstin ? `GSTIN: *${c.gstin}*\n` : "";
      return `नमस्ते ${nm} जी${firmParen} 🙏\n\n` +
        gstLine +
        `✅ आपके *${mon}* माह की GST रिटर्न सफलतापूर्वक *फाइल (Filed)* कर दी गई है।\n\n` +
        `किसी भी जानकारी या ARN कॉपी के लिए संपर्क करें।\n\n` +
        `धन्यवाद 🙏\n- Jaiswal & Associates`;
    }

    // Custom message with safe placeholder substitution
    const tpl = String(customTemplate || "");
    const upiInline = upi.upiId ? `${upi.upiId} (${upi.upiName})` : "-";
    return tpl
      .replace(/\{client\}/gi, nm)
      .replace(/\{firm\}/gi, firm || "-")
      .replace(/\{gstin\}/gi, c.gstin || "-")
      .replace(/\{due\}/gi, "₹" + dueAmt.toLocaleString("en-IN"))
      .replace(/\{ptDate\}/gi, c.ptDate || "-")
      .replace(/\{month\}/gi, mon)
      .replace(/\{upi\}/gi, upiInline);
  }

  function buildQueueList() {
    const allClients = Array.isArray(clients) ? clients : [];
    const active = allClients.filter(c => typeof isInactive === "function" ? !isInactive(c) : true);
    let list = [];

    if (activePreset === "etsy_stmt") {
      list = active.filter(c => c.clientType === "Etsy Client");
    } else if (activePreset === "fee_due") {
      list = active.filter(c => {
        if (typeof isApneFreeClient === "function" && isApneFreeClient(c)) return false;
        const due = typeof getClientPendingFee === "function" ? getClientPendingFee(c) : 0;
        if (due <= 0) return false;
        if (feeSubFilter === "CRITICAL_2M") {
          const fb = typeof getClientFeeBreakdown === "function" ? getClientFeeBreakdown(c) : { delayMon: Number(c.dueMon || 0) };
          return Number(fb.delayMon || 0) >= 2 || Number(c.dueMon || 0) >= 2;
        }
        return true;
      }).sort((a, b) => {
        const da = typeof getClientPendingFee === "function" ? getClientPendingFee(a) : 0;
        const db = typeof getClientPendingFee === "function" ? getClientPendingFee(b) : 0;
        return db - da;
      });
    } else if (activePreset === "ret_pending") {
      list = active.filter(c => !c.filed);
    } else if (activePreset === "ret_filed") {
      list = active.filter(c => Boolean(c.filed));
    } else {
      // Custom broadcast audience
      if (customAudience === "ETSY") list = active.filter(c => c.clientType === "Etsy Client");
      else if (customAudience === "REGULAR") list = active.filter(c => c.clientType !== "Etsy Client");
      else if (customAudience === "FEE_DUE") list = active.filter(c => (typeof getClientPendingFee === "function" ? getClientPendingFee(c) : 0) > 0);
      else if (customAudience === "PENDING") list = active.filter(c => !c.filed);
      else if (customAudience === "TABLE_FILTERED" && typeof getCurrentlyFilteredClients === "function") {
        list = getCurrentlyFilteredClients();
      } else {
        list = active;
      }
    }

    queueItems = list;
    // Jump cursor to first unsent, non-skipped client with a valid phone
    const sentSet = getSentSet(activePreset);
    const firstPending = queueItems.findIndex(c => {
      const k = clientKeyOf(c);
      return !sentSet.has(k) && !skippedKeys.has(k) && Boolean(normalizeWaPhone(c.mobile));
    });
    cursor = firstPending >= 0 ? firstPending : 0;
  }

  function advanceToNextUnsent(fromIdx) {
    const sentSet = getSentSet(activePreset);
    for (let i = fromIdx + 1; i < queueItems.length; i++) {
      const k = clientKeyOf(queueItems[i]);
      if (!sentSet.has(k) && !skippedKeys.has(k) && normalizeWaPhone(queueItems[i].mobile)) {
        cursor = i;
        return true;
      }
    }
    for (let i = 0; i <= fromIdx && i < queueItems.length; i++) {
      const k = clientKeyOf(queueItems[i]);
      if (!sentSet.has(k) && !skippedKeys.has(k) && normalizeWaPhone(queueItems[i].mobile)) {
        cursor = i;
        return true;
      }
    }
    return false;
  }

  function renderWaQueueModal() {
    const ov = document.getElementById("waQueueModalOverlay");
    if (!ov) return;

    // 1. Preset Pills
    const presetStrip = document.getElementById("waQueuePresetStrip");
    if (presetStrip) {
      presetStrip.innerHTML = PRESETS.map(p => {
        const isAct = p.id === activePreset;
        return `<button type="button" data-waq-preset="${escHtml(p.id)}" class="waq-preset-btn px-3 py-1.5 rounded-xl text-xs font-bold transition ${
          isAct ? "bg-indigo-600 text-white shadow-xs ring-2 ring-indigo-300" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
        }">${p.icon} ${escHtml(p.label)}</button>`;
      }).join("");
      presetStrip.querySelectorAll(".waq-preset-btn").forEach(b => {
        b.addEventListener("click", () => {
          activePreset = b.getAttribute("data-waq-preset") || "fee_due";
          skippedKeys.clear();
          buildQueueList();
          renderWaQueueModal();
        });
      });
    }

    // 2. Sub-controls visibility (Fee sub-filter / Custom controls)
    const feeSubWrap = document.getElementById("waQueueFeeSubWrap");
    const customWrap = document.getElementById("waQueueCustomWrap");
    if (feeSubWrap) feeSubWrap.classList.toggle("hidden", activePreset !== "fee_due");
    if (customWrap) customWrap.classList.toggle("hidden", activePreset !== "custom");

    const feeSubSel = document.getElementById("waQueueFeeSubSelect");
    if (feeSubSel) feeSubSel.value = feeSubFilter;
    const custAudSel = document.getElementById("waQueueCustomAudienceSelect");
    if (custAudSel) custAudSel.value = customAudience;
    const custTplEl = document.getElementById("waQueueCustomTplInput");
    if (custTplEl && document.activeElement !== custTplEl) custTplEl.value = customTemplate;

    // 3. Stats & Progress
    const sentSet = getSentSet(activePreset);
    const total = queueItems.length;
    let sentCount = 0, noPhoneCount = 0;
    queueItems.forEach(c => {
      if (sentSet.has(clientKeyOf(c))) sentCount++;
      if (!normalizeWaPhone(c.mobile)) noPhoneCount++;
    });
    const skippedCount = Array.from(skippedKeys).filter(k => queueItems.some(c => clientKeyOf(c) === k && !sentSet.has(k))).length;
    const leftCount = Math.max(0, total - sentCount - noPhoneCount);
    const pct = total > 0 ? Math.min(100, Math.round((sentCount * 100) / total)) : 0;

    const statEl = document.getElementById("waQueueStatsText");
    if (statEl) {
      statEl.textContent = `${total} Clients • ✅ ${sentCount} Sent • ⏭️ ${skippedCount} Skipped • ⏳ ${leftCount} Left${noPhoneCount ? ` • ⚠️ ${noPhoneCount} No Mobile` : ""}`;
    }
    const barEl = document.getElementById("waQueueProgressBar");
    if (barEl) barEl.style.width = pct + "%";

    // 4. Current Client Card
    const cardBody = document.getElementById("waQueueCurrentCard");
    const msgBox = document.getElementById("waQueueMessageInput");
    const sendBtn = document.getElementById("waQueueSendNextBtn");
    const billQrBtn = document.getElementById("waQueueBillQrBtn");
    const prevBtn = document.getElementById("waQueuePrevBtn");
    const skipBtn = document.getElementById("waQueueSkipBtn");

    if (total === 0) {
      if (cardBody) {
        cardBody.innerHTML = `<div class="text-center py-6 space-y-1.5">
          <div class="text-2xl">🎉</div>
          <div class="text-sm font-bold text-slate-800">Is category me koi pending client nahi hai!</div>
          <div class="text-xs text-slate-500">Upar se koi aur preset ya audience filter select karein.</div>
        </div>`;
      }
      if (msgBox) { msgBox.value = ""; msgBox.disabled = true; }
      if (sendBtn) sendBtn.disabled = true;
      if (billQrBtn) billQrBtn.classList.add("hidden");
      if (prevBtn) prevBtn.disabled = true;
      if (skipBtn) skipBtn.disabled = true;
    } else {
      if (cursor < 0) cursor = 0;
      if (cursor >= total) cursor = total - 1;
      const c = queueItems[cursor];
      const key = clientKeyOf(c);
      const ph = normalizeWaPhone(c.mobile);
      const isSent = sentSet.has(key);
      const dueAmt = typeof getClientPendingFee === "function" ? getClientPendingFee(c) : 0;
      const isFree = typeof isApneFreeClient === "function" && isApneFreeClient(c);

      if (cardBody) {
        cardBody.innerHTML = `
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="px-2 py-0.5 rounded-md text-[11px] font-mono font-extrabold bg-indigo-100 text-indigo-800">${cursor + 1} / ${total}</span>
                <span class="text-sm sm:text-base font-extrabold text-slate-900">${escHtml(c.client)}</span>
                ${isSent ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">✅ Sent Today</span>` : ""}
                ${!ph ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">⚠️ Valid Mobile Nahi Hai</span>` : ""}
              </div>
              <div class="text-xs text-indigo-700 font-semibold mt-0.5">${escHtml(c.firm || "-")} <span class="text-slate-400 font-normal">•</span> <span class="font-mono text-slate-600">${escHtml(c.gstin || "No GSTIN")}</span></div>
              <div class="text-[11px] text-slate-500 mt-0.5 font-mono">📞 ${escHtml(c.mobile || "-")} &nbsp;|&nbsp; PT: <b class="text-slate-700">${escHtml(isFree ? "FREE" : (c.ptDate || "-"))}</b> &nbsp;|&nbsp; Ref: ${escHtml(c.reference || "-")}</div>
            </div>
            <div class="flex items-center gap-1.5">
              ${dueAmt > 0
                ? `<span class="px-2.5 py-1 rounded-xl text-xs font-mono font-black bg-rose-50 text-rose-700 border border-rose-200">Due: ₹${dueAmt.toLocaleString("en-IN")}</span>`
                : `<span class="px-2.5 py-1 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">${isFree ? "🆓 Free" : "✓ 0 Due"}</span>`}
            </div>
          </div>
        `;
      }

      if (msgBox) {
        msgBox.disabled = false;
        msgBox.value = buildMessageForClient(c, activePreset);
      }
      if (sendBtn) {
        sendBtn.disabled = !ph;
        sendBtn.textContent = isSent ? "💬 Re-Send & Next →" : "💬 Send & Next →";
      }
      if (billQrBtn) {
        billQrBtn.classList.toggle("hidden", !(dueAmt > 0 && typeof window.openClientFeeBillQrPdf === "function"));
      }
      if (prevBtn) prevBtn.disabled = cursor <= 0;
      if (skipBtn) skipBtn.disabled = total <= 1;
    }

    // 5. Scrollable Queue Mini-List
    const listEl = document.getElementById("waQueueRosterList");
    if (listEl) {
      listEl.innerHTML = queueItems.map((c, idx) => {
        const k = clientKeyOf(c);
        const sent = sentSet.has(k);
        const skipped = skippedKeys.has(k);
        const hasPh = Boolean(normalizeWaPhone(c.mobile));
        const isCur = idx === cursor;
        const badge = sent ? "✅" : (!hasPh ? "⚠️" : (skipped ? "⏭️" : "⏳"));
        return `<button type="button" data-waq-idx="${idx}" class="waq-roster-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
          isCur
            ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
            : (sent
                ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"
                : (!hasPh
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"))
        }"><span>${badge}</span><span class="truncate max-w-[140px]">#${escHtml(c.sheetSr)} ${escHtml(c.client)}</span></button>`;
      }).join("");
      listEl.querySelectorAll(".waq-roster-btn").forEach(b => {
        b.addEventListener("click", () => {
          cursor = parseInt(b.getAttribute("data-waq-idx"), 10) || 0;
          renderWaQueueModal();
        });
      });
    }
  }

  function handleSendAndNext() {
    if (!queueItems.length || cursor < 0 || cursor >= queueItems.length) return;
    const c = queueItems[cursor];
    const ph = normalizeWaPhone(c.mobile);
    if (!ph) {
      if (typeof showToast === "function") showToast(`⚠️ ${c.client} ka valid mobile number nahi hai — Skip karein`);
      return;
    }
    const msgBox = document.getElementById("waQueueMessageInput");
    const msg = (msgBox && msgBox.value.trim()) ? msgBox.value.trim() : buildMessageForClient(c, activePreset);
    window.open("https://wa.me/" + ph + "?text=" + encodeURIComponent(msg), "_blank", "noopener,noreferrer");
    markClientSent(activePreset, clientKeyOf(c));
    skippedKeys.delete(clientKeyOf(c));
    const hasMore = advanceToNextUnsent(cursor);
    renderWaQueueModal();
    if (typeof showToast === "function") {
      showToast(hasMore
        ? `✅ ${c.client} ko WhatsApp khola! Agla client ready hai →`
        : `🎉 ${c.client} ko WhatsApp khola — Queue ke saare clients complete ho gaye!`);
    }
  }

  function openWaQueueModal(initialPreset) {
    if (initialPreset && PRESETS.some(p => p.id === initialPreset)) activePreset = initialPreset;
    buildQueueList();
    renderWaQueueModal();
    const ov = document.getElementById("waQueueModalOverlay");
    if (ov) ov.classList.remove("hidden");
  }

  function closeWaQueueModal() {
    const ov = document.getElementById("waQueueModalOverlay");
    if (ov) ov.classList.add("hidden");
  }

  window.openWaQueueModal = openWaQueueModal;
  window.closeWaQueueModal = closeWaQueueModal;
  window._waQueueBuildMsg = buildMessageForClient;

  // Wire Modal Event Listeners
  (function wireWaQueueEvents() {
    const ov = document.getElementById("waQueueModalOverlay");
    const closeBtn = document.getElementById("closeWaQueueModalBtn");
    const openTrackerBtn = document.getElementById("openWaQueueTrackerBtn");
    const openFeeBtn = document.getElementById("openWaQueueFeeBtn");
    const sendBtn = document.getElementById("waQueueSendNextBtn");
    const billQrBtn = document.getElementById("waQueueBillQrBtn");
    const prevBtn = document.getElementById("waQueuePrevBtn");
    const skipBtn = document.getElementById("waQueueSkipBtn");
    const resetBtn = document.getElementById("waQueueResetSentBtn");
    const feeSubSel = document.getElementById("waQueueFeeSubSelect");
    const custAudSel = document.getElementById("waQueueCustomAudienceSelect");
    const custTplEl = document.getElementById("waQueueCustomTplInput");

    if (openTrackerBtn) openTrackerBtn.addEventListener("click", () => openWaQueueModal("etsy_stmt"));
    if (openFeeBtn) openFeeBtn.addEventListener("click", () => openWaQueueModal("fee_due"));
    if (closeBtn) closeBtn.addEventListener("click", closeWaQueueModal);
    if (ov) ov.addEventListener("click", e => { if (e.target === ov) closeWaQueueModal(); });
    if (sendBtn) sendBtn.addEventListener("click", handleSendAndNext);
    if (billQrBtn) billQrBtn.addEventListener("click", () => {
      const c = queueItems[cursor];
      if (c && typeof window.openClientFeeBillQrPdf === "function") window.openClientFeeBillQrPdf(c.sr);
    });
    if (prevBtn) prevBtn.addEventListener("click", () => {
      if (cursor > 0) { cursor--; renderWaQueueModal(); }
    });
    if (skipBtn) skipBtn.addEventListener("click", () => {
      if (!queueItems.length) return;
      const c = queueItems[cursor];
      if (c) skippedKeys.add(clientKeyOf(c));
      if (!advanceToNextUnsent(cursor) && cursor < queueItems.length - 1) cursor++;
      renderWaQueueModal();
    });
    if (resetBtn) resetBtn.addEventListener("click", () => {
      clearSentForPreset(activePreset);
      buildQueueList();
      renderWaQueueModal();
      if (typeof showToast === "function") showToast("🔄 Aaj ki Sent list reset ho gayi!");
    });
    if (feeSubSel) feeSubSel.addEventListener("change", () => {
      feeSubFilter = feeSubSel.value || "ALL_DUE";
      buildQueueList();
      renderWaQueueModal();
    });
    if (custAudSel) custAudSel.addEventListener("change", () => {
      customAudience = custAudSel.value || "ALL_ACTIVE";
      buildQueueList();
      renderWaQueueModal();
    });
    if (custTplEl) custTplEl.addEventListener("input", () => {
      customTemplate = custTplEl.value;
      try { localStorage.setItem(WA_QUEUE_CUSTOM_TPL_KEY, customTemplate); } catch (_) {}
      const c = queueItems[cursor];
      const msgBox = document.getElementById("waQueueMessageInput");
      if (c && msgBox) msgBox.value = buildMessageForClient(c, "custom");
    });

    document.querySelectorAll(".waq-chip-btn").forEach(chip => {
      chip.addEventListener("click", () => {
        const tok = chip.getAttribute("data-token") || "";
        if (!custTplEl || !tok) return;
        const start = custTplEl.selectionStart || custTplEl.value.length;
        const end = custTplEl.selectionEnd || custTplEl.value.length;
        custTplEl.value = custTplEl.value.slice(0, start) + tok + custTplEl.value.slice(end);
        custTplEl.focus();
        custTplEl.dispatchEvent(new Event("input"));
      });
    });

    document.addEventListener("keydown", e => {
      if (!ov || ov.classList.contains("hidden")) return;
      if (e.key === "Escape") { e.preventDefault(); closeWaQueueModal(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); handleSendAndNext(); }
    });
  })();
})();
