(function initShareInbox() {
  const showStickyToast = msg => alert(msg);
  let shareFiles = [];
  let shareBusy = false;

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function fmtBytes(n) {
    const b = Number(n) || 0;
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + " MB";
    if (b >= 1024) return Math.round(b / 1024) + " KB";
    return b + " B";
  }

  function isSpreadsheetFile(f) {
    const nm = String((f && f.name) || "").toLowerCase();
    const mt = String((f && f.mime) || "").toLowerCase();
    return /\.(csv|xlsx|xlsm|xls)$/i.test(nm)
      || mt.includes("csv")
      || mt.includes("excel")
      || mt.includes("spreadsheet")
      || mt === "text/plain";
  }

  function fileIcon(f) {
    const nm = String((f && f.name) || "").toLowerCase();
    const mt = String((f && f.mime) || "").toLowerCase();
    if (isSpreadsheetFile(f)) return "📊";
    if (mt.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic)$/i.test(nm)) return "🖼️";
    if (mt.includes("pdf") || nm.endsWith(".pdf")) return "📕";
    return "📎";
  }

  // Popup ko hamesha screen ke DIKHNE WALE hisse (visual viewport) me rakho.
  // Share se app khulte waqt WebView ka layout abhi settle nahi hota, isliye fixed overlay
  // kabhi page ke beech/neeche bann jata tha — ab har kuch der me aur scroll/resize par dobara set hota hai.
  let sharePlaceTimers = [];
  function placeShareOverlay() {
    const ov = document.getElementById("shareInboxSheetWrap");
    if (!ov || ov.classList.contains("hidden")) return;
    const vv = window.visualViewport;
    const w = vv ? vv.width : window.innerWidth;
    const h = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const left = vv ? vv.offsetLeft : 0;
    ov.style.top = top + "px";
    ov.style.left = left + "px";
    ov.style.right = "auto";
    ov.style.bottom = "auto";
    ov.style.width = w + "px";
    ov.style.height = h + "px";
  }
  function startSharePlacement() {
    stopSharePlacement();
    placeShareOverlay();
    [60, 200, 500, 1000, 2000, 3500].forEach(ms => sharePlaceTimers.push(setTimeout(placeShareOverlay, ms)));
    try {
      window.addEventListener("resize", placeShareOverlay);
      window.addEventListener("scroll", placeShareOverlay, { passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", placeShareOverlay);
        window.visualViewport.addEventListener("scroll", placeShareOverlay);
      }
    } catch (_) {}
  }
  function stopSharePlacement() {
    sharePlaceTimers.forEach(clearTimeout);
    sharePlaceTimers = [];
    try {
      window.removeEventListener("resize", placeShareOverlay);
      window.removeEventListener("scroll", placeShareOverlay);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", placeShareOverlay);
        window.visualViewport.removeEventListener("scroll", placeShareOverlay);
      }
    } catch (_) {}
  }

  function ensureShareModal() {
    let ov = document.getElementById("shareInboxSheetWrap");
    if (ov) return ov;
    ov = document.createElement("div");
    ov.id = "shareInboxSheetWrap";
    // apni alag CSS class: app ke "glass modal" rules (animation/opacity) is popup par lagte hi nahi,
    // isliye share se app khulne par bhi popup turant dikhta hai
    if (!document.getElementById("cgShareSheetCss")) {
      const st = document.createElement("style");
      st.id = "cgShareSheetCss";
      st.textContent = ".cg-share-wrap{position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55);padding:12px;box-sizing:border-box;}" +
        ".cg-share-wrap.hidden{display:none !important;}" +
        ".cg-share-card{overscroll-behavior:contain;}";
      document.head.appendChild(st);
    }
    ov.className = "cg-share-wrap hidden";
    ov.innerHTML = `
      <div class="cg-share-card" style="background:#fff;width:100%;max-width:520px;max-height:100%;display:flex;flex-direction:column;border-radius:18px;overflow:hidden;box-shadow:0 10px 40px rgba(15,23,42,.45);">
        <div class="px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-900 text-white" style="flex:0 0 auto;">
          <div class="min-w-0">
            <div class="text-sm font-bold truncate">📥 Shared Files <span id="shareFileCount"></span></div>
          </div>
          <button id="shareInboxCloseBtn" type="button" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-bold">✕</button>
        </div>
        <div class="px-3 pt-2.5 pb-3 space-y-2.5" style="flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;">
          <input id="shareInboxPicker" type="file" accept="image/*,application/pdf,.pdf" multiple hidden />
          <button id="shareInboxMore" type="button" class="w-full px-3 py-2 rounded-xl bg-violet-50 border border-violet-300 text-violet-800 text-xs font-bold">＋ और Photos / PDF जोड़ें · एक साथ चुनें</button>
          <div id="shareInboxFilesList" class="space-y-1" style="max-height:260px;overflow-y:auto;"></div>
          <div id="shareInboxStatus" class="hidden rounded-xl px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200"></div>

          <div id="shareBasketTools" hidden class="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-2">
            <button id="shareBasketSave" type="button" class="w-full rounded-lg bg-indigo-700 px-3 py-2.5 text-white font-bold text-xs disabled:opacity-50">📥 New Registration के लिए जमा करें</button>
            <div class="flex items-center justify-between gap-2 text-xs"><span class="text-slate-600">एक-एक करके और शेयर कर सकते हैं।</span>
              <button id="shareBasketOpen" type="button" class="font-bold text-indigo-800 shrink-0">📥 Basket देखें</button>
            </div>
          </div>
          <button id="shareInboxRegBtn" type="button" class="w-full px-3 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-bold transition shadow-xs">
            🪪 New Registration me bhejo
          </button>
        </div>
      </div>`;
    document.body.appendChild(ov);

    ov.addEventListener("click", (e) => {
      if (e.target === ov && !shareBusy) closeShareModal();
    });
    document.getElementById("shareInboxCloseBtn").addEventListener("click", () => {
      if (!shareBusy) closeShareModal();
    });
    const picker = document.getElementById("shareInboxPicker");
    document.getElementById("shareInboxMore").onclick = () => picker.click();
    picker.onchange = () => {
      const files = Array.from(picker.files || []);
      picker.value = "";
      if (files.length) addPickedFiles(files);
    };
    document.getElementById("shareInboxFilesList").onclick = event => {
      const remove = event.target.closest("[data-remove-share]");
      if (!remove || shareBusy) return;
      shareFiles.splice(Number(remove.dataset.removeShare), 1);
      if (!shareFiles.length) return closeShareModal();
      renderShareFiles();  updateShareButtons();
    };
    const basket = window.regBasket;
    if (basket) {
      const lock = document.getElementById('pinLockOverlay');
      if (lock) {
        const protect = () => { ov.style.visibility = lock.classList.contains('hidden') ? '' : 'hidden'; };
        new MutationObserver(protect).observe(lock,{attributes:true,attributeFilter:['class']});
        protect();
      }
      document.getElementById('shareBasketOpen').onclick = () => {
        if (!shareFiles.length) closeShareModal();
        basket.open();
      };
      document.getElementById('shareBasketSave').onclick = async () => {
        if (shareBusy) return;
        const batch = shareFiles.filter(basket.supported);
        if (!batch.length) return;
        shareBusy = true; updateShareButtons();
        setShareStatus('Basket में जमा कर रहे हैं…');
        try {
          const message = await basket.add(batch);
          // Remove only the committed files; keep spreadsheets and late arrivals.
          shareFiles = shareFiles.filter(f => !batch.includes(f));
          renderShareFiles();
          setShareStatus(message + '। अब WhatsApp से अगली फ़ाइल शेयर करें या Basket खोलें।', 'ok');
        } catch (_) {
          setShareStatus('जमा नहीं हुआ। हर Photo / PDF 20 MB तक रखें और खाली जगह जाँचें।', 'err');
        } finally { shareBusy = false; updateShareButtons(); }
      };
    }
    document.getElementById("shareInboxRegBtn").addEventListener("click", handleShareRegBtn);
    return ov;
  }

  function closeShareModal() {
    const ov = document.getElementById("shareInboxSheetWrap");
    if (ov) ov.classList.add("hidden");
    stopSharePlacement();
    shareFiles = [];
  }

  function setShareStatus(msg, tone) {
    const el = document.getElementById("shareInboxStatus");
    if (!el) return;
    if (!msg) { el.classList.add("hidden"); el.textContent = ""; return; }
    el.classList.remove("hidden", "bg-slate-100", "text-slate-700", "border-slate-200",
      "bg-emerald-50", "text-emerald-800", "border-emerald-200",
      "bg-rose-50", "text-rose-800", "border-rose-200",
      "bg-amber-50", "text-amber-800", "border-amber-200");
    if (tone === "ok") el.classList.add("bg-emerald-50", "text-emerald-800", "border-emerald-200");
    else if (tone === "err") el.classList.add("bg-rose-50", "text-rose-800", "border-rose-200");
    else if (tone === "warn") el.classList.add("bg-amber-50", "text-amber-800", "border-amber-200");
    else el.classList.add("bg-slate-100", "text-slate-700", "border-slate-200");
    el.textContent = msg;
  }

  function renderShareFiles() {
    const box = document.getElementById("shareInboxFilesList");
    if (!box) return;
    document.getElementById("shareFileCount").textContent = "(" + shareFiles.length + ")";
    const hint = shareFiles.length > 1
      ? '<div class="text-[10.5px] font-semibold text-violet-800" style="padding:0 2px 4px;">📥 Sab files Registration ke Shared Documents me aayengi — wahan tap karke Bijli bill, NOC, Photo, Aadhaar, PAN etc. me bhejein.</div>'
      : "";
    box.innerHTML = hint + shareFiles.map((f, i) => `
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-base leading-none">${fileIcon(f)}</span>
          <span class="text-xs font-semibold text-slate-800 truncate" title="${escHtml(f.name)}">${escHtml(f.name)}</span>
        </div>
        <span class="text-[10px] font-mono text-slate-500 shrink-0">${fmtBytes(f.size)}</span>
        <button type="button" data-remove-share="${i}" aria-label="Remove ${escHtml(f.name)}" class="text-rose-700 px-2 py-1">✕</button>
      </div>`).join("");
  }

  async function addPickedFiles(files) {
    if (shareBusy) return;
    shareBusy = true;
    updateShareButtons();
    const added = [];
    try {
      // Sequential reads keep picker order and avoid decoding many full-size photos at once.
      for (const f of files) {
        if (!f.size || f.size > 20 * 1024 * 1024 || !(/^image\//i.test(f.type) || /\.(pdf|png|jpe?g|webp|heic|heif)$/i.test(f.name))) continue;
        try {
          const b64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = reader.onabort = reject;
            reader.readAsDataURL(f);
          });
          if (b64) added.push({ name: f.name, mime: f.type || "application/octet-stream", size: f.size, b64 });
        } catch (_) { /* Report unreadable files below, keep the rest. */ }
      }
      if (added.length) appendShareFiles(added);
      if (added.length !== files.length) {
        const msg = `${files.length - added.length} file(s) नहीं पढ़ सके। Photo / PDF, हर फाइल 20 MB तक चुनें।`;
        if (shareFiles.length) setShareStatus(msg, "warn"); else showStickyToast(msg, 6000);
      }
    } finally {
      shareBusy = false;
      updateShareButtons();
    }
  }

  const regPick = document.getElementById("regPickDocuments");
  if (regPick && window.CloudGSTNative?.openRegWithFiles) {
    regPick.hidden = false;
    regPick.onclick = () => ensureShareModal().querySelector("#shareInboxPicker").click();
  }

  function updateShareButtons() {
    const basket = window.regBasket;
    const tools = document.getElementById('shareBasketTools');
    if (basket && tools) {
      const n = shareFiles.filter(basket.supported).length;
      tools.hidden = !n && !basket.count();
      const save = document.getElementById('shareBasketSave');
      save.hidden = !n;
      save.disabled = shareBusy;
      save.textContent = `📥 New Registration के लिए जमा करें (${n})`;
      document.getElementById('shareBasketOpen').disabled = shareBusy;
      document.getElementById('shareBasketOpen').textContent = `📥 Basket देखें (${basket.count()})`;
    }
    const more = document.getElementById("shareInboxMore");
    if (more) more.disabled = shareBusy;
    if (regPick) regPick.disabled = shareBusy;
    const regBtn = document.getElementById("shareInboxRegBtn");
    if (regBtn) {
      regBtn.hidden = !shareFiles.length;
      regBtn.disabled = shareBusy || !shareFiles.length;
      regBtn.textContent = shareFiles.length > 1
        ? "🪪 Sab " + shareFiles.length + " files New Registration me bhejo"
        : "🪪 New Registration me bhejo";
    }
  }

  async function handleShareRegBtn() {
    if (shareBusy || !shareFiles.length) return;
    if (peekNativeShare().meta.length) {
      setShareStatus("बाकी फाइलें आ रही हैं। गिनती देखकर फिर भेजें।", "info");
      openShareInboxFromNative();
      return;
    }
    const native = window.CloudGSTNative;
    if (!native?.openRegWithFiles) return setShareStatus("New Registration के लिए GST Registration app खोलें।", "warn");
    try {
      // Keep the complete batch together. Classification happens on the registration page.
      const list = shareFiles.map(({ name, mime, b64 }) => ({ name, mime, b64 }));
      if (native.basketBridge && window.regBasket) await window.regBasket.launch(list);
      else native.openRegWithFiles(JSON.stringify(list));
      closeShareModal(); // no delayed close that can discard the next incoming batch
    } catch (_) {
      setShareStatus("फाइलें नहीं भेज पाए। दोबारा कोशिश करें।", "err");
    }
  }

  const {peekNativeShare, openShareInboxFromNative} = window.createShareQueue(appendShareFiles, showStickyToast);

  function appendShareFiles(incoming) {
    if (shareFiles.length) {
      shareFiles = shareFiles.concat(incoming);
      setShareStatus("", "");
      renderShareFiles(); updateShareButtons();
      return true;
    }
    shareFiles = incoming;
    const ov = ensureShareModal();
    setShareStatus("", "");
    renderShareFiles();

    updateShareButtons();
    ov.classList.remove("hidden");
    startSharePlacement();
    return true;
  }

  window.cloudGstHandleSharedFiles = openShareInboxFromNative;
  const openShareOnStart = () => setTimeout(() => { try { openShareInboxFromNative(); } catch (_) {} }, 400);
  if (document.readyState === "complete") openShareOnStart();
  else window.addEventListener("load", openShareOnStart, { once: true });
})();
