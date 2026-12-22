    (function () {
      const K_BRIDGE = "sa_bridge_url_v1";
      const K_SECRET = "sa_bridge_sec_v1";
      const K_CLOUD = "sa_cloud_url_v1";
      const K_PC = "sa_pc_url_v1";

      let gpCategoryFilter = "ALL";
      let gpCredsMode = false;
      let gpActiveWaClient = null;
      let gpActiveWaTpl = "etsy";
      let gpActiveFetches = 0;
      let gpBotStopped = false;
      let gpActiveB2bKey = null;
      let gpLastFetchKey = null;
      const gpExpanded = new Set();
      const gpExpandTimers = new Map();
      const GP_AUTO_HIDE_MS = 45000; // 45 sec baad expanded detail apne aap hide ho jayega
      function gpScheduleAutoHide(key) {
        if (gpExpandTimers.has(key)) clearTimeout(gpExpandTimers.get(key));
        const t = setTimeout(() => {
          gpExpandTimers.delete(key);
          if (gpExpanded.has(key)) {
            gpExpanded.delete(key);
            gpRenderSerialList();
          }
        }, GP_AUTO_HIDE_MS);
        gpExpandTimers.set(key, t);
      }
      function gpClearAutoHide(key) {
        if (gpExpandTimers.has(key)) {
          clearTimeout(gpExpandTimers.get(key));
          gpExpandTimers.delete(key);
        }
      }
      const gpRowState = new Map();

      // Auto-matched local GSTR-1 JSON files keyed by GSTIN -> { fileName, fp, invCount, jsonObj, uploaded }
      const gpMatchedJsons = new Map();
      function gpGetSelectedFp() {
        const fy = document.getElementById("gpFySel")?.value || "2026-27";
        const mm = String(document.getElementById("gpMonSel")?.value || "10").padStart(2, "0");
        const startYr = parseInt(fy.slice(0, 4), 10) || 2026;
        const yr = parseInt(mm, 10) >= 4 ? startYr : startYr + 1;
        return `${mm}${yr}`;
      }
      function gpGetSelectedPeriod() {
        const fy = document.getElementById("gpFySel")?.value || "2026-27";
        const mm = String(document.getElementById("gpMonSel")?.value || "10").padStart(2, "0");
        return `${fy} / ${mm}`;
      }
      function gpNormPeriodKey(p) {
        const sp = String(p || "").trim();
        if (!sp) return "";
        const m1 = sp.match(/^(\d{4}-\d{2})\s*\/\s*(\d{1,2})$/);
        if (m1) return `${m1[1]} / ${m1[2].padStart(2, "0")}`;
        const m2 = sp.match(/^(\d{2})(\d{4})$/);
        if (m2) {
          const mm = parseInt(m2[1], 10);
          const yr = parseInt(m2[2], 10);
          const startYr = mm >= 4 ? yr : yr - 1;
          return `${startYr}-${String(startYr + 1).slice(-2)} / ${m2[1]}`;
        }
        return sp;
      }
      window.gpNormPeriodKey = gpNormPeriodKey;
      function gpIsPeriodMatch(savedPeriod) {
        const sp = String(savedPeriod || "").trim();
        if (!sp) return false;
        const wantLabel = gpGetSelectedPeriod();
        const wantFp = gpGetSelectedFp();
        if (sp === wantLabel || sp === wantFp) return true;
        if (gpNormPeriodKey(sp) === gpNormPeriodKey(wantLabel)) return true;
        const norm = sp.replace(/\s+/g, "");
        if (norm === wantLabel.replace(/\s+/g, "")) return true;
        return false;
      }
      function gpEnsurePortalHistory(ref) {
        if (!ref) return null;
        if (!ref.portalHistory || typeof ref.portalHistory !== "object") {
          ref.portalHistory = {};
        }
        if (ref.portalData && ref.portalData.period) {
          const k = gpNormPeriodKey(ref.portalData.period);
          if (k && !ref.portalHistory[k]) ref.portalHistory[k] = ref.portalData;
        }
        return ref.portalHistory;
      }
      function gpHasAnyPortalData(c) {
        if (!c) return false;
        if (c.portalData) return true;
        const hist = (c._ref && c._ref.portalHistory) || c.portalHistory;
        return !!(hist && typeof hist === "object" && Object.keys(hist).length > 0);
      }
      function gpGetActivePortalData(c) {
        if (!c) return null;
        const ref = c._ref || c;
        const wantKey = gpNormPeriodKey(gpGetSelectedPeriod());
        const hist = (ref && ref.portalHistory && typeof ref.portalHistory === "object") ? ref.portalHistory : (c.portalHistory && typeof c.portalHistory === "object" ? c.portalHistory : null);
        if (hist) {
          if (wantKey && hist[wantKey]) return hist[wantKey];
          for (const k of Object.keys(hist)) {
            const entry = hist[k];
            if (entry && (gpNormPeriodKey(k) === wantKey || gpIsPeriodMatch(entry.period))) return entry;
          }
        }
        const pd = (ref && ref.portalData) || c.portalData;
        if (!pd) return null;
        return gpIsPeriodMatch(pd.period) ? pd : null;
      }

      const GP_MONTH_SHORT = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      function gpHistoryKeySort(nk) {
        const m = String(nk || "").match(/^(\d{4})-\d{2}\s*\/\s*(\d{1,2})$/);
        if (!m) return 0;
        const fyStart = Number(m[1]);
        const mm = Number(m[2]);
        // Indian FY (Apr–Mar): Jan/Feb/Mar pichhle FY ke calendar year wale hote hain — gpHistoryLabel jaisa hi calendar-year mapping
        const calYear = mm >= 4 ? fyStart : fyStart + 1;
        return calYear * 100 + mm;
      }
      function gpHistoryLabel(nk) {
        const m = String(nk || "").match(/^(\d{4})-\d{2}\s*\/\s*(\d{1,2})$/);
        if (!m) return String(nk || "");
        const fyStart = Number(m[1]);
        const mm = Number(m[2]);
        const yr = mm >= 4 ? fyStart : fyStart + 1;
        return `${GP_MONTH_SHORT[mm] || mm} '${String(yr).slice(-2)}`;
      }
      function gpHistoryFyFromKey(nk) {
        const m = String(nk || "").match(/^(\d{4})-\d{2}/);
        if (!m) return "";
        const fyStart = Number(m[1]);
        return `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
      }
      function gpHistoryMonthFromKey(nk) {
        const m = String(nk || "").match(/\/\s*(\d{1,2})$/);
        return m ? String(Number(m[1])).padStart(2, "0") : "";
      }
      function gpHistoryCounts() {
        const counts = new Map();
        const KEY_RE = /^\d{4}-\d{2}\s*\/\s*\d{1,2}$/; // unparseable period ko chip mat banne do (dead click se bachne ke liye)
        gpGetAppClients().forEach(c => {
          const ref = (c && c._ref) ? c._ref : c;
          const hist = (ref && ref.portalHistory && typeof ref.portalHistory === "object") ? ref.portalHistory : null;
          if (!hist) return;
          Object.keys(hist).forEach(pk => {
            const nk = gpNormPeriodKey(pk);
            if (nk && KEY_RE.test(nk) && hist[pk]) counts.set(nk, (counts.get(nk) || 0) + 1);
          });
        });
        return counts;
      }
      function gpRenderHistoryChips() {
        const row = document.getElementById("gpHistoryRow");
        const box = document.getElementById("gpHistoryChips");
        if (!row || !box) return;
        const entries = [...gpHistoryCounts().entries()]
          .sort((a, b) => gpHistoryKeySort(b[0]) - gpHistoryKeySort(a[0]))
          .slice(0, 24);
        if (!entries.length) { row.classList.add("hidden"); row.classList.remove("flex"); box.innerHTML = ""; return; }
        const wantKey = gpNormPeriodKey(gpGetSelectedPeriod());
        box.innerHTML = entries.map(([nk, count]) => {
          const on = nk === wantKey;
          const cls = on
            ? "gp-hist-chip shrink-0 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition bg-indigo-600 border-indigo-600 text-white shadow-sm"
            : "gp-hist-chip shrink-0 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition bg-white border-slate-200 text-slate-600 hover:border-indigo-400 hover:text-indigo-700";
          return `<button type="button" data-gp-hist="${gpEsc(nk)}" title="${gpEsc(nk)} — ${count} client${count === 1 ? "" : "s"} ka data" class="${cls}">${gpEsc(gpHistoryLabel(nk))} <span class="${on ? "text-indigo-200" : "text-slate-400"}">${count}</span></button>`;
        }).join("");
        row.classList.remove("hidden");
        row.classList.add("flex");
      }
      function gpSelectHistoryPeriod(nk) {
        if (gpActiveFetches) return gpToast("Fetch/upload poora hone ke baad month badlein.");
        const fy = gpHistoryFyFromKey(nk);
        const mm = gpHistoryMonthFromKey(nk);
        const fySel = document.getElementById("gpFySel");
        const monSel = document.getElementById("gpMonSel");
        if (!fy || !mm || !fySel || !monSel) return;
        if (!Array.from(fySel.options).some(o => o.value === fy)) {
          const opt = document.createElement("option");
          opt.value = fy;
          opt.textContent = `FY ${fy}`;
          fySel.insertBefore(opt, fySel.firstChild);
        }
        fySel.value = fy;
        monSel.value = mm;
        gpExpanded.clear();
        gpUpdateFolderBanner();
        gpRenderSerialList();
        try { fySel.blur(); monSel.blur(); } catch (_) {}
        gpToast(`🕓 ${gpHistoryLabel(nk)} select ho gaya — 🔐 Fetch se is period ka fresh data bhi le sakte hain`);
      }

      const gpToast = (msg) => {
        if (typeof showToast === "function") showToast(msg);
      };
      // Naya browser / cleared storage: khaali chhodo to Cloud (Railway) par hi jao — "URL set karein" wali dead-end na aaye
      const gpGetBridgeUrl = () => {
        let u = (localStorage.getItem(K_BRIDGE) || "").trim();
        if (!u) u = (localStorage.getItem(K_CLOUD) || "").trim();
        if (!u) u = "https://cloudgst-production.up.railway.app";
        return u.replace(/\/+$/, "");
      };
      const gpGetBridgeSec = () => (localStorage.getItem(K_SECRET) || "").trim();

      function gpEsc(v) {
        return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      }
      function gpFmtInr(n) {
        return "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");
      }
      function gpCopyText(txt, label) {
        if (!txt) return;
        const str = String(txt);
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.cloudgst) {
            window.webkit.messageHandlers.cloudgst.postMessage({ cmd: "copyText", text: str });
          }
        } catch (_) {}
        if (typeof copyText === "function") {
          copyText(str).catch(() => {});
        } else if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(str).catch(() => {});
        } else {
          const ta = document.createElement("textarea");
          ta.value = str; document.body.appendChild(ta); ta.select();
          try { document.execCommand("copy"); } catch (_) {}
          document.body.removeChild(ta);
        }
        gpToast(`📋 ${label || "Copied"}: ${str}`);
      }

      function gpGetState(key) {
        if (!gpRowState.has(key)) {
          gpRowState.set(key, {
            phase: "idle", sessionId: null, captchaBase64: "", note: "",
            sheetStatus: "", liveRawData: null, driveSaving: false, showPw: false,
            cooldownUntil: 0, abort: null
          });
        }
        return gpRowState.get(key);
      }

      function gpGetAppClients() {
        const list = (typeof clients !== "undefined" && Array.isArray(clients)) ? clients : [];
        return list.map((c, idx) => {
          const key = (typeof getClientKey === "function" ? getClientKey(c) : (c.gstin || c.client || String(c.sr || idx + 1)));
          return {
            sr: c.sr || (idx + 1),
            sheetSr: c.sheetSr || c.sr || (idx + 1),
            clientKey: String(key),
            clientName: String(c.client || "").trim(),
            firm: String(c.firm || "").trim(),
            gstin: String(c.gstin || "").trim().toUpperCase(),
            portalId: String(c.id || "").trim(),
            rawPassword: String(c.password || "").trim(),
            mobile: String(c.mobile || "").trim(),
            category: c.category || "PAID CLINTS",
            status: String(c.status || ""),
            portalData: c.portalData || null,
            portalHistory: (c.portalHistory && typeof c.portalHistory === "object") ? c.portalHistory : null,
            _ref: c
          };
        });
      }

      async function gpDecryptLegacySa(val) {
        if (!String(val || "").startsWith("enc:sa:")) return null;
        try {
          const saltStr = localStorage.getItem("sa_vault_salt_v1") || "";
          if (!saltStr) return null;
          const p = String(val).split(":");
          const _vaultSec = (gpGetBridgeSec() || "").trim();
          if (!_vaultSec) return null; // secret set nahi -> decrypt nahi (pehle hardcoded default password chalta tha)
          const pass = "GST_STANDALONE_VAULT::" + _vaultSec;
          const unb64Local = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
          const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
          const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64Local(saltStr), iterations: 120000 }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
          return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64Local(p[2]) }, key, unb64Local(p[3])));
        } catch (_) { return null; }
      }

      async function gpResolvePassword(c) {
        if (!c || !c.rawPassword) return { ok: false, reason: "empty", pw: "" };
        let val = String(c.rawPassword).trim();
        if ((val.startsWith("enc:v1:") || val.startsWith("enc:d1:")) && typeof getClientPw === "function") {
          const dec = await getClientPw(c._ref);
          if (dec === null) return { ok: false, reason: "locked", pw: "" };
          val = String(dec || "").trim();
        }
        if (val.startsWith("enc:sa:")) {
          const decSa = await gpDecryptLegacySa(val);
          if (!decSa) return { ok: false, reason: "encrypted", pw: "" };
          val = String(decSa).trim();
        }
        if (val.startsWith("enc:")) return { ok: false, reason: "encrypted", pw: "" };
        return { ok: !!val, reason: val ? "ok" : "empty", pw: val };
      }
      window.gpResolvePassword = gpResolvePassword;

      // ===== Bridge health / auto-retry (v5.9.14) =====
      // Net error par (Load failed / Failed to fetch) hi retry — HTTP error/CORS par nahi, warna bekar spam hoga.
      let gpBridgeOffline = false;
      function gpBridgeMark(up) {
        const was = gpBridgeOffline;
        gpBridgeOffline = !up;
        if (was !== gpBridgeOffline) { try { gpRenderSerialList(); } catch (_) {} }
      }
      function gpBridgeOrigin() { try { return (window.location && window.location.origin) || "-"; } catch (_) { return "-"; } }
      const GP_IDEMPOTENT_RE = /\/api\/gst\/(ping|health|fetch-status)$/;
      async function gpCallBridge(endpoint, bodyObj, callOpts) {
        const o = callOpts || {};
        const idem = bodyObj === null || GP_IDEMPOTENT_RE.test(endpoint) || /\/api\/gst\/init-login$/.test(endpoint);
        const waits = (o.retry === false || !idem) ? [0] : [0, 1800, 4500];
        let lastErr = null;
        for (let i = 0; i < waits.length; i++) {
          if (waits[i]) await new Promise(r => setTimeout(r, waits[i]));
          if (o.signal && o.signal.aborted) { const e = new Error("Aapne cancel kiya."); e.aborted = true; throw e; }
          try {
            const res = await gpCallBridgeOnce(endpoint, bodyObj, callOpts);
            gpBridgeMark(true);
            return res;
          } catch (e) {
            lastErr = e;
            if (!(e && e.network)) throw e;
            gpBridgeMark(false);
            if (i < waits.length - 1 && typeof o.onRetry === "function") {
              try { o.onRetry(i + 1, waits[i + 1]); } catch (_) {}
            }
          }
        }
        throw lastErr;
      }
      // /health me secret nahi chahiye — isliye CORS/auth ka panga nahi
      async function gpBridgeHealth(timeoutMs) {
        const base = gpGetBridgeUrl();
        if (!base) return { ok: false, reason: "Bridge URL set nahi hai" };
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), Math.max(2000, Number(timeoutMs) || 6000));
        const t0 = Date.now();
        try {
          const r = await fetch(base + "/health", { method: "GET", signal: ctrl.signal, cache: "no-store" });
          const txt = await r.text();
          let d = null; try { d = JSON.parse(txt); } catch (_) {}
          const ms = Date.now() - t0;
          if (r.ok && d && d.ok) { gpBridgeMark(true); return { ok: true, ms, data: d, url: base }; }
          gpBridgeMark(false);
          return { ok: false, ms, http: r.status, reason: "HTTP " + r.status, url: base };
        } catch (e) {
          gpBridgeMark(false);
          const msg = (e && e.message) ? e.message : "network error";
          return { ok: false, ms: Date.now() - t0, reason: /abort/i.test(msg) ? "timeout" : msg, url: base };
        } finally { clearTimeout(timer); }
      }
      // Bridge down ho to chup-chaap fail na karo — thodi der khud intezaar karo
      async function gpWaitBridgeUp(maxMs, onTick) {
        const t0 = Date.now();
        let attempt = 0;
        while (true) {
          attempt++;
          const h = await gpBridgeHealth(6000);
          if (h.ok) return h;
          if (typeof onTick === "function") { try { onTick(attempt, Math.round((Date.now() - t0) / 1000), h); } catch (_) {} }
          if (Date.now() - t0 >= Math.max(0, Number(maxMs) || 0)) return { ok: false, last: h };
          await new Promise(r => setTimeout(r, 2500));
        }
      }
      // ===== GSTR-2B / E-Com / Auto-Next options: default sab OFF (user khud tick karega) =====
      const K_OPT2B = "gst_opt_2b_v1", K_OPT_TCS = "gst_opt_tcs_v1";
      let gpOptsUserTouched = false;
      function gpReadOptions() {
        const a = document.getElementById("gpOpt2b"), b = document.getElementById("gpOptTcs");
        return { gstr2b: !!(a && a.checked), tcs: !!(b && b.checked), notices: false };
      }
      function gpSaveOptions() {
        gpOptsUserTouched = true;
      }
      function gpSetDefaultPrevMonth() {
        try {
          const now = new Date();
          const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
          const m = prev.getMonth() + 1; // 1..12
          const y = prev.getFullYear();
          const fyStart = m >= 4 ? y : y - 1;
          const fyStr = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
          const mmStr = String(m).padStart(2, "0");
          const fySel = document.getElementById("gpFySel");
          const monSel = document.getElementById("gpMonSel");
          if (fySel) {
            if (!Array.from(fySel.options).some(o => o.value === fyStr)) {
              const opt = document.createElement("option");
              opt.value = fyStr;
              opt.textContent = `FY ${fyStr}`;
              fySel.insertBefore(opt, fySel.firstChild);
            }
            fySel.value = fyStr;
          }
          if (monSel) monSel.value = mmStr;
        } catch (_) {}
      }

      function gpInitOptions() {
        gpSetDefaultPrevMonth();
        const resetUnchecked = () => {
          if (gpOptsUserTouched) return;
          try {
            localStorage.removeItem(K_OPT2B);
            localStorage.removeItem(K_OPT_TCS);
          } catch (_) {}
          for (const id of ["gpOpt2b", "gpOptTcs", "gpAutoNextChk", "gpAutoDriveChk"]) {
            const el = document.getElementById(id);
            if (el) el.checked = false;
          }
        };
        resetUnchecked();
        // Safari/iOS/WebView reload par form-state restore na ho -> sab unticked rakho
        try { window.addEventListener("pageshow", () => setTimeout(resetUnchecked, 50)); } catch (_) {}
        try { window.addEventListener("pageshow", () => setTimeout(resetUnchecked, 400)); } catch (_) {}
        for (const id of ["gpOpt2b", "gpOptTcs", "gpAutoNextChk", "gpAutoDriveChk"]) {
          document.getElementById(id)?.addEventListener("change", (e) => {
            gpSaveOptions();
            try { e.target && e.target.blur && e.target.blur(); } catch (_) {}
          });
        }
      }

      async function gpCallBridgeOnce(endpoint, bodyObj, callOpts) {
        const base = gpGetBridgeUrl();
        if (!base) {
          document.getElementById("gpSettingsDrawer")?.classList.remove("hidden");
          throw new Error("Bridge Server URL set karein (⚙️ Settings).");
        }
        const headers = { "Content-Type": "application/json" };
        const sec = gpGetBridgeSec();
        if (sec) headers["x-api-secret"] = sec;
        const o = callOpts || {};
        const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : 120000;
        const ctrl = new AbortController();
        const onOuterAbort = () => ctrl.abort();
        if (o.signal) {
          if (o.signal.aborted) ctrl.abort();
          else o.signal.addEventListener("abort", onOuterAbort, { once: true });
        }
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        let resp;
        try {
          resp = await fetch(base + endpoint, {
            method: bodyObj === null ? "GET" : "POST",
            headers,
            body: bodyObj === null ? undefined : JSON.stringify(bodyObj),
            signal: ctrl.signal
          });
        } catch (err) {
          clearTimeout(timer);
          if (o.signal) o.signal.removeEventListener("abort", onOuterAbort);
          const aborted = !!(err && (err.name === "AbortError" || /abort/i.test(String(err.message || ""))));
          if (aborted) {
            const e = new Error((o.signal && o.signal.aborted)
              ? "Aapne cancel kiya."
              : `Bridge ne ${Math.round(timeoutMs / 60000)} min me jawab nahi diya (timeout). Dobara try karein.`);
            e.aborted = true;
            throw e;
          }
          const _msg = (err && err.message) ? err.message : "network error";
          const _origin = (() => { try { return (window.location && window.location.origin) || "-"; } catch (_) { return "-"; } })();
          const e2 = new Error(`Bridge se connect nahi ho paya (${_msg}) — URL: ${base} · origin: ${_origin}. Internet / Bridge URL / CORS check karein.`);
          e2.network = true;
          e2.bridgeUrl = base;
          e2.origin = _origin;
          throw e2;
        }
        clearTimeout(timer);
        if (o.signal) o.signal.removeEventListener("abort", onOuterAbort);
        // Bridge kabhi HTML error page (502/504/timeout) bhej deta hai -> seedha resp.json() phatta tha
        let raw = "";
        try { raw = await resp.text(); } catch (_) { raw = ""; }
        let data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (_) { data = null; }
        if (!data) {
          const short = String(raw || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
          const e = new Error(`Bridge ne JSON ke bajaye HTTP ${resp.status} bheja${short ? " (" + short + ")" : ""}. Thodi der baad try karein.`);
          e.data = { ok: false, httpStatus: resp.status, rawExcerpt: short };
          throw e;
        }
        if (!resp.ok || !data.ok) {
          const e = new Error(data.error || ("HTTP " + resp.status));
          e.data = data;
          throw e;
        }
        return data;
      }

      async function gpSaveToGstDetailsSheet(clientWrap, data, saveDrive) {
        const periodLabel = `${data.fy || document.getElementById("gpFySel")?.value || "2026-27"} / ${String(data.month || document.getElementById("gpMonSel")?.value || "10").padStart(2, "0")}`;
        const periodKey = gpNormPeriodKey(periodLabel);
        const hist = gpEnsurePortalHistory(clientWrap._ref);
        const _prevPd = (hist && periodKey && hist[periodKey])
          ? hist[periodKey]
          : (clientWrap._ref.portalData && gpNormPeriodKey(clientWrap._ref.portalData.period) === periodKey ? clientWrap._ref.portalData : null);
        const merged = gpMergePortalSaveData(_prevPd, data, periodLabel, clientWrap.gstin);
        const localPortalObj = merged.localPortalObj;
        localPortalObj.updatedAt = new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
        const prevDrive = localPortalObj.driveLink || "";
        const prevDocCol = !!localPortalObj.docCollected;
        const _b2bPack = merged.b2bPack;
        const ecoPlat = merged.ecomPlatforms;
        const ecoList = merged.ecoList;

        if (hist && periodKey) hist[periodKey] = localPortalObj;
        clientWrap._ref.portalData = localPortalObj;
        if (typeof saveClients === "function") saveClients();

        if (typeof postVerifiedToAppsScript !== "function" || !scriptUrl) {
          return { ok: false, label: "⚠️ Sheet URL missing", driveLink: prevDrive };
        }

        const res = await postVerifiedToAppsScript({
          action: "savePortalClientData",
          category: clientWrap.category,
          client: clientWrap.clientName,
          gstin: clientWrap.gstin,
          fy: data.fy || "",
          month: data.month || "",
          period: periodLabel,
          noticesCount: 0,
          noticesSummary: "",
          igst: localPortalObj.igst,
          cgst: localPortalObj.cgst,
          sgst: localPortalObj.sgst,
          cess: localPortalObj.cess,
          ineligible: localPortalObj.ineligible,
          suppliers: localPortalObj.suppliers,
          ecomGross: localPortalObj.ecomGross,
          ecomNet: localPortalObj.ecomNet,
          ecomTcs: localPortalObj.ecomTcs,
          ecomPlatforms: ecoPlat,
          b2bSellersJson: _b2bPack.json,
          b2bJsonNote: _b2bPack.note,
          ecoListJson: JSON.stringify(ecoList),
          // docCollected sirf tab bhejo jab sheet/local history me uska known state ho —
          // fresh device/offline state me undefined bhejne se sheet ka tick false se overwrite ho jata hai
          docCollected: _prevPd ? prevDocCol : undefined,
          gstr2bStatus: merged.gstr2bStatus,
          gstr2bSkipped: data.status?.gstr2b?.state === "skipped",
          tcsSkipped: data.status?.tcs?.state === "skipped",
          saveDrive: !!saveDrive,
          gstr2bFileName: data.gstr2b?.fileName || "",
          gstr2bJsonBase64: saveDrive ? (data.gstr2b?.jsonBase64 || "") : ""
        });

        if (res.ok) {
          if (res.data?.driveLink) localPortalObj.driveLink = res.data.driveLink;
          if (res.data?.updatedAt) localPortalObj.updatedAt = res.data.updatedAt;
          if (typeof saveClients === "function") saveClients();
          const isPartialSave = !!(localPortalObj.gstr2bNotGenerated || localPortalObj.partialNote || localPortalObj.missing?.gstr2b || localPortalObj.missing?.tcs);
          const okLabel = isPartialSave
            ? "⚠️ Adhoora Sheet Synced"
            : (res.data?.driveLink && saveDrive ? "📗 Synced + ☁️ Drive" : "📗 GST Details Synced");
          return {
            ok: true,
            label: okLabel,
            driveLink: res.data?.driveLink || ""
          };
        }
        return { ok: false, label: "❌ " + (res.message || "Sheet Err"), driveLink: prevDrive };
      }

      function gpUpdateQuickButtons() {
        const pcBtn = document.getElementById("gpQuickPcBtn");
        const clBtn = document.getElementById("gpQuickCloudBtn");
        if (typeof gpPhoneAvailable === "function" && gpPhoneAvailable()) {
          if (pcBtn) pcBtn.classList.add("hidden");
          if (clBtn) clBtn.classList.add("hidden");
          return;
        }
        const cur = gpGetBridgeUrl();
        const isPc = cur.includes("localhost") || cur.includes("127.0.0.1") || cur.includes("trycloudflare.com");
        if (pcBtn) pcBtn.className = "px-3 py-1.5 rounded-xl text-xs font-semibold border transition " + (isPc ? "bg-emerald-600 border-emerald-600 text-white" : "bg-emerald-50 border-emerald-200 text-emerald-800");
        if (clBtn) clBtn.className = "px-3 py-1.5 rounded-xl text-xs font-semibold border transition " + (!isPc && cur ? "bg-sky-600 border-sky-600 text-white" : "bg-sky-50 border-sky-200 text-sky-800");
      }

      // ---- Error history (page refresh ke baad bhi rahe) ----
      const GP_ERRLOG_KEY = "gst_gp_errlog_v1";
      function gpErrLogAll() { try { return JSON.parse(localStorage.getItem(GP_ERRLOG_KEY) || "{}") || {}; } catch (_) { return {}; } }
      function gpErrLogAdd(clientKey, msg) {
        if (!clientKey || !msg) return;
        const all = gpErrLogAll();
        const arr = Array.isArray(all[clientKey]) ? all[clientKey] : [];
        arr.unshift({ at: Date.now(), msg: String(msg).slice(0, 300) });
        all[clientKey] = arr.slice(0, 3);
        try { localStorage.setItem(GP_ERRLOG_KEY, JSON.stringify(all)); } catch (_) {}
      }
      function gpErrLogGet(clientKey) { const a = gpErrLogAll()[clientKey]; return Array.isArray(a) ? a : []; }
      function gpErrLogClear(clientKey) { const all = gpErrLogAll(); if (!all[clientKey]) return; delete all[clientKey]; try { localStorage.setItem(GP_ERRLOG_KEY, JSON.stringify(all)); } catch (_) {} }

      // ---- "Adhoora" filter: fail hua, ya partial data save hua ----
      function gpIsAdhoora(c) {
        const pd = gpGetActivePortalData(c);
        const st = gpGetState(c.clientKey);
        if (st && (st.phase === "error" || st.partialNote)) return true;
        return !!(pd && (pd.gstr2bNotGenerated || pd.partialNote || (pd.missing && (pd.missing.gstr2b || pd.missing.tcs))));
      }
      function gpAdhooraClients() { return gpGetAppClients().filter(gpIsAdhoora); }

      // Clients page jaise: default sirf Active clients dikhte hain; 🚫 Inactive chip par sirf inactive.
      function gpIsInactiveClient(c) {
        return String(c.status || "").toLowerCase() === "inactive";
      }
      function gpGetFilteredClients() {
        const all = gpGetAppClients();
        const q = (document.getElementById("gpSearchInp")?.value || "").trim().toLowerCase();
        const inactiveView = gpCategoryFilter === "INACTIVE";
        return all.filter(c => {
          if (inactiveView ? !gpIsInactiveClient(c) : gpIsInactiveClient(c)) return false;
          const pd = gpGetActivePortalData(c);
          const hasEcom = !!(pd && !(pd.missing && pd.missing.tcs) && (Number(pd.ecomGross || 0) > 0 || Number(pd.ecomTcs || 0) > 0));
          if (gpCategoryFilter === "PAID CLINTS" && c.category !== "PAID CLINTS") return false;
          if (gpCategoryFilter === "Apne" && c.category !== "Apne") return false;
          if (gpCategoryFilter === "FETCHED" && !pd) return false;
          if (gpCategoryFilter === "PENDING" && pd) return false;
          if (gpCategoryFilter === "ECOM_NONZERO" && !hasEcom) return false;
          if (gpCategoryFilter === "DOC_PENDING" && !(hasEcom && !pd.docCollected)) return false;
          if (gpCategoryFilter === "JSON_READY" && !(c.gstin && gpMatchedJsons.has(c.gstin))) return false;
          if (gpCategoryFilter === "ADHOORA" && !gpIsAdhoora(c)) return false;
          if (!q) return true;
          const hay = `${c.sheetSr} #${c.sheetSr} ${c.sr} ${c.clientName} ${c.firm} ${c.gstin} ${c.portalId}`.toLowerCase();
          return hay.includes(q);
        });
      }

      function gpUpdateBadgesAndProgress() {
        const all = gpGetAppClients();
        const ready = all.filter(c => c.portalId && c.rawPassword).length;
        const activeFetched = all.filter(c => !!gpGetActivePortalData(c));
        const fetched = activeFetched.length;
        const hasAnyOldData = all.some(c => gpHasAnyPortalData(c) && !gpGetActivePortalData(c));
        const pct = all.length ? Math.round((fetched / all.length) * 100) : 0;

        const rb = document.getElementById("gpReadyBadge");
        const ab = document.getElementById("gpActiveFetchBadge");
        if (rb) rb.textContent = `${ready}/${all.length} Ready`;

        const ecomClients = activeFetched.filter(c => {
          const pd = gpGetActivePortalData(c);
          return !(pd.missing && pd.missing.tcs) && (Number(pd.ecomGross || 0) > 0 || Number(pd.ecomTcs || 0) > 0);
        });
        const docPend = ecomClients.filter(c => !gpGetActivePortalData(c).docCollected).length;

        const ecEl = document.getElementById("gpEcomNonZeroCount");
        if (ecEl) ecEl.textContent = `(${ecomClients.length})`;
        const dpEl = document.getElementById("gpDocPendingCount");
        if (dpEl) dpEl.textContent = `(${docPend})`;
        const jrEl = document.getElementById("gpJsonReadyCount");
        if (jrEl) jrEl.textContent = `(${gpMatchedJsons.size})`;
        const adEl = document.getElementById("gpAdhooraCount");
        if (adEl) adEl.textContent = `(${gpAdhooraClients().length})`;
        const inEl = document.getElementById("gpInactiveCount");
        if (inEl) inEl.textContent = `(${all.filter(gpIsInactiveClient).length})`;
        if (ab) {
          ab.textContent = `⚡ ${gpActiveFetches} Active...`;
          ab.classList.toggle("hidden", gpActiveFetches <= 0);
        }
        (function bindToolbarStop() {
          if (window.__cgBotStopBound) return;
          window.__cgBotStopBound = true;
          const _ph = ["loading_cap", "captcha", "otp", "fetching", "saving"];
          window.__cgStopAllBotRuns = () => {
            let n = 0;
            gpRowState.forEach((st, k) => {
              if (!_ph.includes(st.phase)) return;
              n++;
              if (st.sessionId === "PHONE" || gpPhoneModeNow()) {
                try { if (window.CloudGSTNative && CloudGSTNative.phoneCancelSlot) CloudGSTNative.phoneCancelSlot(st.phoneSlot || 0); } catch (_) {}
              } else if (st.sessionId) {
                gpCallBridge("/api/gst/logout", { sessionId: st.sessionId }).catch(() => {});
              }
              if (st.abort) { try { st.abort.abort(); } catch (_) {} }
              gpFreePhoneSlot(k);
              st.phase = "idle"; st.sessionId = null; st.captchaBase64 = ""; st.note = ""; st._capDraft = ""; st._submittingCap = false;
            });
            gpBotStopped = true;
            gpRenderSerialList();
            gpToast(n ? `⏹ ${n} bot run rok diya gaya — ab manually karke dobara Fetch karein.` : "⚠️ Rokne ke liye koi active run nahi hai.");
            return n;
          };
          try {
            if (window.CloudGSTNative && typeof CloudGSTNative.onBotStopped === "function") {
              CloudGSTNative.onBotStopped(() => window.__cgStopAllBotRuns());
            }
          } catch (_) {}
        })();
        // Portal-page Stop button (APK): active runs ke time visible — sirf Android par
        // (iOS/EXE par hamesha hidden, unka UI/behavior jaisa tha waisa hi)
        const _stopBtn = document.getElementById("gpStopAllBtn");
        if (_stopBtn) {
          const _ph = ["loading_cap", "captcha", "otp", "fetching", "saving"];
          let _any = gpActiveFetches > 0;
          if (!_any) gpRowState.forEach(s0 => { if (_ph.includes(s0.phase)) _any = true; });
          const _isAndroid = /Android/i.test(navigator.userAgent || "");
          _stopBtn.classList.toggle("hidden", !_isAndroid || !_any);
          _stopBtn.onclick = () => { try { window.__cgStopAllBotRuns && window.__cgStopAllBotRuns(); } catch (_) {} };
        }

        const fc = document.getElementById("gpKpiFetchedCount");
        const tc = document.getElementById("gpKpiTotalCount");
        const pp = document.getElementById("gpKpiProgressPct");
        const pb = document.getElementById("gpKpiProgressBar");
        if (fc) fc.textContent = String(fetched);
        if (tc) tc.textContent = `/ ${all.length} clients`;
        if (pp) pp.textContent = `${pct}%`;
        if (pb) pb.style.width = `${pct}%`;

        const nmBanner = document.getElementById("gpNewMonthBanner");
        const nmTitle = document.getElementById("gpNewMonthTitle");
        if (nmBanner) nmBanner.classList.toggle("hidden", !(fetched === 0 && hasAnyOldData));
        if (nmTitle) nmTitle.textContent = `${gpGetSelectedPeriod()} — Saara GSTR-2B & E-Com Data Blank Hai!`;
      }

      function gpBuildDrawerHtml(c, st) {
        const pd = gpGetActivePortalData(c);
        if (!pd) return "";
        let sellers = Array.isArray(pd.b2bSellers) && pd.b2bSellers.length ? pd.b2bSellers : (st.liveRawData ? gpExtractB2bSellersFromData(st.liveRawData) : []);
        const ecoList = (Array.isArray(pd.ecoList) && pd.ecoList.length)
          ? pd.ecoList
          : (pd.ecomPlatforms ? [{ name: pd.ecomPlatforms, gstin: "", gross: pd.ecomGross || 0, tcs: pd.ecomTcs || 0 }] : []);

        let drivePart = "";
        if (pd.driveLink) {
          drivePart = `<a href="${gpEsc(pd.driveLink)}" target="_blank" class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold transition">☁️ 2B JSON Saved ↗</a>`;
        } else if (st.driveSaving) {
          drivePart = `<span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-semibold">⏳ Saving Drive...</span>`;
        } else if (st.liveRawData?.gstr2b?.jsonBase64) {
          drivePart = `<button type="button" class="gp-manual-drive-btn px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold transition" data-k="${gpEsc(c.clientKey)}">☁️ Save 2B to Drive</button>`;
        }

        const supCount = sellers.length || Number(pd.suppliers || 0);
        const sellerBtn = supCount > 0
          ? `<div class="flex items-center gap-1.5">
              <span class="text-[11px] font-semibold text-slate-600">${supCount} B2B Sellers</span>
              <button type="button" class="gp-open-b2b-btn px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 text-xs font-bold transition" data-k="${gpEsc(c.clientKey)}" title="B2B Invoices Detail Dekhein">↗</button>
            </div>`
          : `<span class="text-[11px] font-medium text-slate-400">0 B2B Sellers</span>`;


        const is2bMissing = !!(pd.missing && pd.missing.gstr2b);
        const isTcsMissing = !!(pd.missing && pd.missing.tcs);
        const is2bSkipped = String(pd.gstr2bStatus || st.gstr2bStatus || "").includes("2B_SKIPPED");
        const isTcsSkipped = String(pd.gstr2bStatus || st.gstr2bStatus || "").includes("TCS_SKIPPED");
        const isPartial = !!(pd.gstr2bNotGenerated || is2bMissing || isTcsMissing || st.partialNote || pd.partialNote);
        const gstr2bBodyHtml = pd.gstr2bNotGenerated
          ? `<div class="rounded-lg bg-slate-50 border border-slate-200 px-3 py-3 text-xs text-slate-600 italic">Not Generated this month. If available on the portal, click Re-Fetch.</div>`
          : (is2bMissing
            ? `<div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-3 text-xs text-amber-800 font-medium">⚠️ ${is2bSkipped ? "GSTR-2B इस बार fetch options में select नहीं था" : "GSTR-2B portal se fetch nahi ho paya (purana valid data bhi nahi tha) — dobara Fetch karke retry karein."}</div>`
            : `<div class="grid grid-cols-3 gap-2">
                <div class="bg-slate-50 rounded-lg p-2.5">
                  <div class="text-[10px] text-slate-400 font-semibold">IGST</div>
                  <div class="text-sm font-bold text-slate-900 tabular-nums mt-0.5">${gpFmtInr(pd.igst)}</div>
                </div>
                <div class="bg-slate-50 rounded-lg p-2.5">
                  <div class="text-[10px] text-slate-400 font-semibold">CGST</div>
                  <div class="text-sm font-bold text-slate-900 tabular-nums mt-0.5">${gpFmtInr(pd.cgst)}</div>
                </div>
                <div class="bg-slate-50 rounded-lg p-2.5">
                  <div class="text-[10px] text-slate-400 font-semibold">SGST</div>
                  <div class="text-sm font-bold text-slate-900 tabular-nums mt-0.5">${gpFmtInr(pd.sgst)}</div>
                </div>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                <div class="flex items-center gap-3">
                  <span>Cess: <b class="text-slate-700">${gpFmtInr(pd.cess)}</b></span>
                  <span>Ineligible: <b class="${Number(pd.ineligible || 0) > 0 ? "text-amber-700" : "text-slate-700"}">${gpFmtInr(pd.ineligible)}</b></span>
                </div>
                ${drivePart}
              </div>`);

        const tcsBodyHtml = isTcsMissing
          ? `<div class="rounded-lg bg-amber-50 border border-amber-200 px-3 py-3 text-xs text-amber-800 font-medium">⚠️ ${isTcsSkipped ? "E-Com / TCS is fetch me select nahi tha — fetch karne ke liye E-Com tick karke Fetch karein." : "E-Com / TCS portal se fetch nahi ho paya — dobara Fetch karke retry karein."}</div>`
          : `<div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div class="sm:col-span-5 bg-emerald-50/60 rounded-lg p-2.5 border border-emerald-100 flex flex-col justify-center">
                    <div class="text-[10px] text-emerald-700 font-semibold">Gross Taxable</div>
                    <div class="text-sm font-extrabold text-emerald-800 tabular-nums mt-0.5">${gpFmtInr(pd.ecomGross)}</div>
                  </div>
                  <div class="sm:col-span-7 bg-slate-50 rounded-lg p-2.5 space-y-1.5">
                    <div class="text-[10px] text-slate-400 font-semibold uppercase tracking-wide">TCS Platform &amp; GSTIN</div>
                    ${ecoList.length ? ecoList.map(e => `
                      <div class="flex items-center justify-between gap-1.5 text-[11px]">
                        <div class="min-w-0 truncate">
                          <span class="font-semibold text-slate-800">${gpEsc(e.name)}</span>
                          ${e.gstin ? `<span class="font-mono text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded ml-1">${gpEsc(e.gstin)}</span>` : ""}
                        </div>
                        ${e.gstin ? `<button type="button" data-copy-gstin="${gpEsc(e.gstin)}" class="gp-copy-gstin-btn shrink-0 px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[10px] text-slate-600" title="Copy ECO GSTIN">📋</button>` : ""}
                      </div>`).join("") : '<div class="text-[11px] text-slate-400 italic">Koi E-Commerce TCS nahi kata</div>'}
                  </div>
                </div>`;

        const syncLabelText = st.sheetStatus || ((isPartial ? "⚠️ Adhoora Sync" : "📗 Synced") + (pd.updatedAt ? " • " + pd.updatedAt : ""));

        return `
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div class="bg-white rounded-xl border ${is2bMissing ? "border-amber-200" : "border-slate-200/90"} p-3.5 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500">GSTR-2B ITC Summary</span>
                ${sellerBtn}
              </div>
              ${gstr2bBodyHtml}
            </div>

            <div class="bg-white rounded-xl border ${isTcsMissing ? "border-amber-200" : "border-slate-200/90"} p-3.5 flex flex-col justify-between space-y-2.5">
              <div class="space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500">E-Commerce Gross &amp; TCS</span>
                  <span class="text-[11px] font-semibold ${isTcsMissing ? "text-amber-700 bg-amber-50" : "text-emerald-700 bg-emerald-50"} px-2 py-0.5 rounded-md">${isTcsMissing ? (isTcsSkipped ? "TCS Skipped" : "TCS Fail") : ("TCS " + gpFmtInr(pd.ecomTcs))}</span>
                </div>
                ${tcsBodyHtml}
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                <span>Period: <b class="text-slate-700 font-mono">${gpEsc(pd.period || "—")}</b></span>
                <span class="${isPartial ? "text-amber-700" : "text-emerald-700"} font-semibold shrink-0">${gpEsc(syncLabelText)}</span>
              </div>
            </div>
          </div>`;
      }

      let gpCooldownTimer = null;
      function gpCooldownActive() {
        let any = false;
        gpRowState.forEach(st => { if (st && st.cooldownUntil && st.cooldownUntil > Date.now()) any = true; });
        return any;
      }
      function gpEnsureCooldownTicker() {
        if (gpCooldownTimer) return;
        gpCooldownTimer = setInterval(() => {
          if (!gpCooldownActive()) { clearInterval(gpCooldownTimer); gpCooldownTimer = null; }
          gpRenderSerialList();
        }, 1000);
      }

      // ===== Android APK: app ke andar portal khulein, ID/password pehle se bhare (sirf captcha dalna) =====
      function gpNativePortalBtn(c) {
        if (!window.CloudGSTNative || !c.portalId || !c.rawPassword) return "";
        return `<div class="mb-1"><button type="button" class="gp-native-portal-btn px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold w-full" data-k="${gpEsc(c.clientKey)}" title="App ke andar GST portal khulega, ID/password pehle se bhare hue — aapko sirf captcha dalna hai">🌐 Portal Login</button></div>`;
      }

      async function gpNativeOpenPortal(clientKey) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        if (!c) return;
        if (!window.CloudGSTNative) return gpToast("⚠️ Portal Login sirf Android app me chalta hai.");
        if (!c.portalId) return gpToast("⚠️ Portal ID save nahi hai — ✏️ se add karein.");
        const pwRes = await gpResolvePassword(c);
        if ((!pwRes.ok && pwRes.reason === "locked") || (!pwRes.pw && pwRes.reason === "locked")) {
          if (window.gpAskAppPassword) {
            gpAskAppPassword("👆 Fingerprint se app khula hai — is client ka portal password decrypt karne ke liye app ka password dalein.");
          }
          return gpToast("🔐 Client password dekhne ke liye app password dalein");
        }
        if (!pwRes.ok || !pwRes.pw || pwRes.pw.startsWith("enc:")) {
          return gpToast("⚠️ Password decrypt nahi hua — ✏️ se plain password save karein.");
        }
        try {
          // month/FY bhi bhejo -> app ke portal screen me "GSTR-1" button us month ka page kholta hai
          const fp = (typeof gpGetSelectedFp === "function") ? gpGetSelectedFp() : "";
          const perLabel = (typeof gpGetSelectedMonthDisplay === "function") ? gpGetSelectedMonthDisplay() : "";
          window.CloudGSTNative.openPortal(String(c.portalId || "").trim(), String(pwRes.pw || "").trim(), String(c.gstin || ""), String(fp || ""), String(perLabel || ""));
          // 📱 Phone mode: yaad rakho ki phone par is client ka portal login khula hai
          gpPhoneLoginClient(String(c.gstin || c.portalId || "").trim());
        } catch (e) {
          gpToast("❌ App ne portal nahi khola: " + (e.message || e));
        }
      }

      function gpBuildActionCellHtml(c, st, ready, isExp, pd) {
        if (!ready) {
          return `<button type="button" class="gp-edit-btn px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold" data-sr="${gpEsc(c.sr)}">✏️ Add Pass</button>`;
        }
        if (st.phase === "loading_cap") return '<span class="text-xs font-semibold text-indigo-600">⏳ Captcha...</span>';
        if (st.phase === "captcha") {
          const isUp = st.pendingAction === "UPLOAD";
          const sub = !!st._submittingCap;
          return `<div class="inline-flex flex-wrap items-center gap-1.5 justify-end">
            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded ${isUp ? "bg-purple-100 text-purple-800" : "bg-slate-200 text-slate-700"}">${isUp ? "GSTR-1" : "Fetch"}</span>
            <img src="${st.captchaBase64}" alt="Captcha" style="height:64px;min-width:180px" class="rounded-lg border border-slate-300 bg-white px-1 object-contain" />
            <input type="text" autocomplete="off" inputmode="${window.__cgExtKb ? "none" : "text"}" placeholder="Code" value="${gpEsc(st._capDraft || "")}" ${sub ? "disabled" : ""} class="gp-cap-inp w-20 px-2 py-1.5 rounded-lg border ${isUp ? "border-purple-400" : "border-indigo-400"} text-xs font-mono bg-white outline-none" data-k="${gpEsc(c.clientKey)}" />
            <button type="button" ${sub ? "disabled" : ""} class="gp-cap-submit-btn px-2.5 py-1.5 rounded-lg ${isUp ? "bg-purple-600 hover:bg-purple-700" : "bg-emerald-600 hover:bg-emerald-700"} text-white text-[11px] font-semibold" data-k="${gpEsc(c.clientKey)}">${sub ? "⏳" : (isUp ? "Upload" : "Go")}</button>
            <button type="button" class="gp-cap-reload-btn px-1.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px]" data-k="${gpEsc(c.clientKey)}" title="Refresh Captcha">🔄</button>
            <button type="button" class="gp-cap-cancel-btn px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-bold" data-k="${gpEsc(c.clientKey)}" title="Cancel Captcha">✕</button>
          </div>`;
        }
        if (st.phase === "otp") {
          return `<div class="inline-flex items-center gap-1.5 justify-end">
            <input type="text" inputmode="${window.__cgExtKb ? "none" : "text"}" placeholder="OTP" class="gp-otp-inp w-20 px-2 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-mono outline-none" data-k="${gpEsc(c.clientKey)}" />
            <button type="button" class="gp-otp-submit-btn px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-[11px] font-semibold" data-k="${gpEsc(c.clientKey)}">Verify</button>
            <button type="button" class="gp-cap-cancel-btn px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-bold" data-k="${gpEsc(c.clientKey)}" title="Cancel">✕</button>
          </div>`;
        }
        if (st.phase === "fetching" || st.phase === "saving") {
          const lbl = st.pendingAction === "UPLOAD" ? "Uploading GSTR-1..." : (st.phase === "saving" ? "Saving..." : "Fetching...");
          return `<div class="inline-flex items-center gap-1.5 justify-end">
            <span class="text-xs font-semibold ${st.pendingAction === "UPLOAD" ? "text-purple-700" : "text-indigo-600"}">⏳ ${lbl}${st.progressText ? `<span class="block max-w-[220px] truncate text-[10px] font-normal text-slate-500" title="${gpEsc(st.progressText)}">${gpEsc(st.progressText)}</span>` : ""}</span>
            <button type="button" class="gp-cancel-fetch-btn px-2 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-bold" data-k="${gpEsc(c.clientKey)}" title="Cancel (portal ka login bhi band ho jayega)">✕</button>
          </div>`;
        }
        // Fail ke baad 90s cool-down: bar-bar retry hi portal ke WAF se block karata hai
        const cdLeft = Math.max(0, Math.ceil(((st.cooldownUntil || 0) - Date.now()) / 1000));
        if (cdLeft > 0) {
          return `<div class="inline-flex items-center gap-1.5 justify-end">
            <button type="button" disabled class="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-400 text-[11px] font-semibold cursor-not-allowed" title="Bar-bar retry portal ko block karta hai — thoda rukein">⏳ ${cdLeft}s</button>
            ${pd ? `<button type="button" class="gp-toggle-exp-btn px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 text-[11px] font-semibold transition" data-k="${gpEsc(c.clientKey)}">${isExp ? "▴ Hide" : "▾ View"}</button>` : ""}
          </div>`;
        }
        const mj = c.gstin ? gpMatchedJsons.get(c.gstin) : null;
        const wantFp = gpGetSelectedFp();
        const canUpload = !!(mj && (mj.fp === wantFp) && !mj.uploaded);
        const uploadBtn = canUpload
          ? `<button type="button" class="gp-load-upload-cap-btn px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-semibold transition" data-k="${gpEsc(c.clientKey)}" title="${gpEsc(mj.fileName)}">📤 Upload</button>`
          : "";
        return `<div class="inline-flex items-center gap-1.5 justify-end">
          ${uploadBtn}
          <button type="button" class="gp-load-cap-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition ${pd ? "bg-slate-100 hover:bg-slate-200 text-slate-700" : "bg-slate-900 hover:bg-indigo-600 text-white"}" data-k="${gpEsc(c.clientKey)}">${pd ? "🔄 Re-Fetch" : "🔐 Fetch"}</button>
          ${pd ? `<button type="button" class="gp-toggle-exp-btn px-2 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 text-[11px] font-semibold transition" data-k="${gpEsc(c.clientKey)}">${isExp ? "▴ Hide" : "▾ View"}</button>` : ""}
        </div>`;
      }

      function gpRenderSerialList(focusKey) {
        for (const id of ["gpFySel", "gpMonSel"]) {
          const select = document.getElementById(id);
          if (select) select.disabled = gpActiveFetches > 0;
        }
        let _activeInp = null;
        try {
          const ae = document.activeElement;
          if (ae && ae.closest && ae.closest("#pagePortalMain")) {
            const k = ae.getAttribute("data-k");
            if (k && ae.classList.contains("gp-cap-inp")) {
              gpGetState(k)._capDraft = ae.value;
              _activeInp = { key: k, sel: `.gp-cap-inp[data-k="${CSS.escape(k)}"]`, pos: ae.selectionStart, hasDraft: !!(ae.value && ae.value.trim()) };
            } else if (k && ae.classList.contains("gp-otp-inp")) {
              gpGetState(k)._otpDraft = ae.value;
              _activeInp = { key: k, sel: `.gp-otp-inp[data-k="${CSS.escape(k)}"]`, pos: ae.selectionStart, hasDraft: !!(ae.value && ae.value.trim()) };
            }
          }
        } catch (_) {}
        try {
          const _bb = document.getElementById("gpBridgeOfflineBanner");
          if (_bb) _bb.classList.add("hidden");
          const _bs = document.getElementById("gpBridgeOfflineSub");
          if (_bs && gpBridgeOffline) _bs.textContent = "Bridge server jawab nahi de raha (" + (gpGetBridgeUrl() || "URL set nahi") + ") — app apne aap dobara try karta rahega.";
        } catch (_) {}
        gpUpdateBadgesAndProgress();
        gpRenderHistoryChips();
        const list = gpGetFilteredClients();
        const thead = document.getElementById("gpSerialTableHead");
        const tbody = document.getElementById("gpSerialTableBody");
        const expBtn = document.getElementById("gpExpandAllBtn");
        const credsBtn = document.getElementById("gpToggleCredsModeBtn");

        if (credsBtn) {
          credsBtn.textContent = gpCredsMode ? "↩ Back to Portal Data" : "🔑 ID / Password";
          credsBtn.className = "px-3 py-1.5 rounded-xl text-xs font-semibold transition shadow-xs " + (gpCredsMode
            ? "bg-slate-900 hover:bg-slate-800 text-white"
            : "bg-indigo-600 hover:bg-indigo-700 text-white");
        }
        if (expBtn) expBtn.classList.toggle("hidden", gpCredsMode);

        if (gpCredsMode) {
          if (thead) {
            thead.innerHTML = `
              <tr class="bg-indigo-50/80 border-b border-indigo-200 text-[11px] font-semibold uppercase tracking-wider text-indigo-900">
                <th class="py-3 pl-4 pr-2 w-16">Sr #</th>
                <th class="py-3 px-3">Client &amp; GSTIN</th>
                <th class="py-3 px-3">Portal User ID</th>
                <th class="py-3 px-3">Portal Password</th>
                <th class="py-3 pl-3 pr-4 text-right">Action</th>
              </tr>`;
          }
          if (tbody) {
            tbody.innerHTML = list.length ? list.map(c => {
              const st = gpGetState(c.clientKey);
              const pwHtml = !c.rawPassword
                ? '<span class="text-slate-400 italic">No Pass</span>'
                : (st.showPw ? `<span class="font-mono font-semibold text-slate-900 gp-pw-plain" data-k="${gpEsc(c.clientKey)}">...</span>` : '<span class="font-mono text-slate-500">••••••••</span>');
              return `
                <tr class="hover:bg-slate-50/80 transition">
                  <td class="py-3 pl-4 pr-2 align-middle"><span class="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono text-[11px] font-bold flex items-center justify-center">${gpEsc(c.sheetSr)}</span></td>
                  <td class="py-3 px-3 align-middle">
                    <div class="flex items-center gap-1.5">
                      <span class="font-bold text-slate-900 text-xs sm:text-[13px]">${gpEsc(c.clientName)}</span>
                      <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${c.category === "Apne" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}">${c.category === "Apne" ? "Apne" : "PAID"}</span>
                      ${gpIsInactiveClient(c) ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200 text-slate-600 border border-slate-300">🚫 Inactive</span>` : ""}
                    </div>
                    <div class="text-[11px] text-slate-500 mt-0.5">${c.firm ? gpEsc(c.firm) + " • " : ""}<span class="font-mono text-slate-400">${gpEsc(c.gstin || "No GSTIN")}</span></div>
                  </td>
                  <td class="py-3 px-3 align-middle">
                    <div class="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                      <span class="font-mono font-semibold text-slate-800">${gpEsc(c.portalId || "—")}</span>
                      ${c.portalId ? `<button type="button" data-copy-cred="${gpEsc(c.portalId)}" class="gp-copy-cred-btn text-slate-400 hover:text-indigo-700 text-xs" title="Copy ID">📋</button>` : ""}
                    </div>
                  </td>
                  <td class="py-3 px-3 align-middle">
                    <div class="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                      ${pwHtml}
                      ${c.rawPassword ? `<button type="button" class="gp-eye-btn text-slate-500 hover:text-slate-900 text-xs" data-k="${gpEsc(c.clientKey)}" title="Show/Hide">${st.showPw ? "🙈" : "👁️"}</button>` : ""}
                      ${c.rawPassword ? `<button type="button" class="gp-copy-pw-btn text-slate-400 hover:text-indigo-700 text-xs" data-k="${gpEsc(c.clientKey)}" title="Copy Password">📋</button>` : ""}
                    </div>
                  </td>
                  <td class="py-3 pl-3 pr-4 align-middle text-right">
                    <button type="button" class="gp-edit-btn px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-800 text-[11px] font-semibold transition" data-sr="${gpEsc(c.sr)}">✏️ Edit</button>
                  </td>
                </tr>`;
            }).join("") : '<tr><td colspan="5" class="py-10 text-center text-xs text-slate-400">Koi client match nahi hua.</td></tr>';
          }
        } else {
          if (thead) {
            thead.innerHTML = `
              <tr class="bg-slate-50/90 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th class="py-3 pl-4 pr-2 w-16">Sr #</th>
                <th class="py-3 px-3">Client &amp; GSTIN</th>
                <th class="py-3 px-3 text-right">GSTR-2B ITC</th>
                <th class="py-3 px-3 text-right">E-Com Gross</th>
                <th class="py-3 px-3 text-center">Doc Collection</th>
                <th class="py-3 px-3 text-center">Status</th>
                <th class="py-3 pl-3 pr-4 text-right">Action / Captcha</th>
              </tr>`;
          }
          if (tbody) {
            const waSvg = (typeof WA_ICON_SVG !== "undefined") ? WA_ICON_SVG : "💬";
            tbody.innerHTML = list.length ? list.map(c => {
              const st = gpGetState(c.clientKey);
              const pd = gpGetActivePortalData(c);
              const ready = !!(c.portalId && c.rawPassword);
              const is2bSkipped = !!pd && String(pd.gstr2bStatus || st.gstr2bStatus || "").includes("2B_SKIPPED");
              const isTcsSkipped = !!pd && String(pd.gstr2bStatus || st.gstr2bStatus || "").includes("TCS_SKIPPED");
              const isExp = !!pd && gpExpanded.has(c.clientKey);
              const itcSum = pd ? (Number(pd.igst || 0) + Number(pd.cgst || 0) + Number(pd.sgst || 0) + Number(pd.cess || 0)) : 0;
              const hasEcom = !!(pd && !(pd.missing && pd.missing.tcs) && (Number(pd.ecomGross || 0) > 0 || Number(pd.ecomTcs || 0) > 0));

              let docCellHtml = '<span class="text-slate-300">—</span>';
              if (hasEcom) {
                const isRec = !!pd.docCollected;
                const docStatusBtn = isRec
                  ? `<button type="button" data-doc-k="${gpEsc(c.clientKey)}" class="gp-doc-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition cursor-pointer"><span>✓ Received</span></button>`
                  : `<button type="button" data-doc-k="${gpEsc(c.clientKey)}" class="gp-doc-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition cursor-pointer"><span>⏳ Pending</span></button>`;
                docCellHtml = `
                  <div class="inline-flex items-center gap-1.5">
                    ${docStatusBtn}
                    <button type="button" data-wa-k="${gpEsc(c.clientKey)}" class="gp-wa-doc-btn inline-flex items-center justify-center p-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition" title="WhatsApp: Etsy Statement / Transport Bill mangein">${waSvg}</button>
                  </div>`;
              }

              let statusBadge = '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-500">Pending</span>';
              if (st.phase === "fetching" || st.phase === "saving") statusBadge = '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 animate-pulse">Working...</span>';
              else if (st.phase === "error") statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200" title="${gpEsc(st.note)}">Error</span>`;
              else if (pd && (pd.gstr2bNotGenerated || st.partialNote || pd.partialNote || (pd.missing && (pd.missing.gstr2b || pd.missing.tcs)))) statusBadge = `<div class="inline-flex flex-col items-center gap-0.5"><span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200" title="${gpEsc(st.partialNote || pd.partialNote || "Kuch section portal se nahi mila.")}">⚠️ Adhoora</span><span class="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">${gpEsc(pd.period || "")}${pd.updatedAt ? " • " + gpEsc(pd.updatedAt) : ""}</span></div>`;
              else if (pd) statusBadge = `<div class="inline-flex flex-col items-center gap-0.5"><span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Synced</span><span class="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">${gpEsc(pd.period || "")}${pd.updatedAt ? " • " + gpEsc(pd.updatedAt) : ""}</span></div>`;

              const mjBadge = (function() {
                const mj = c.gstin ? gpMatchedJsons.get(c.gstin) : null;
                if (!mj) return "";
                const wantFp = gpGetSelectedFp();
                const matchFp = mj.fp === wantFp;
                if (mj.uploaded) return `<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">✅ GSTR-1 Uploaded (${gpEsc(mj.fp || wantFp)})</div>`;
                if (!matchFp) return `<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold" title="${gpEsc(mj.fileName)}">⚠️ JSON Month Mismatch (${gpEsc(mj.fp)})</div>`;
                return `<div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-800 text-[10px] font-bold" title="${gpEsc(mj.fileName)}">🧾 GSTR-1 Ready • ${mj.invCount} Inv</div>`;
              })();

              const mainRow = `
                <tr class="transition ${isExp ? "bg-indigo-50/30" : "hover:bg-slate-50/80"} ${st.phase === "captcha" ? "bg-indigo-50/50" : ""}">
                  <td class="py-3 pl-4 pr-2 align-middle"><span class="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono text-[11px] font-bold flex items-center justify-center">${gpEsc(c.sheetSr)}</span></td>
                  <td class="py-3 px-3 align-middle">
                    <div class="flex items-center gap-1.5">
                      <span class="font-bold text-slate-900 text-xs sm:text-[13px]">${gpEsc(c.clientName)}</span>
                      <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${c.category === "Apne" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}">${c.category === "Apne" ? "Apne" : "PAID"}</span>
                      ${gpIsInactiveClient(c) ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200 text-slate-600 border border-slate-300">🚫 Inactive</span>` : ""}
                    </div>
                    <div class="text-[11px] text-slate-500 mt-0.5">${c.firm ? gpEsc(c.firm) + " • " : ""}<span class="font-mono text-slate-400">${gpEsc(c.gstin || "No GSTIN")}</span></div>
                    ${mjBadge}
                  </td>
                  <td class="py-3 px-3 align-middle text-right tabular-nums">${pd ? (pd.gstr2bNotGenerated
                    ? `<div class="text-[11px] font-semibold text-slate-500 italic leading-tight" title="GSTR-2B was not generated for this month. Click Re-Fetch if available on the portal.">Not Generated this month</div>`
                    : (pd.missing && pd.missing.gstr2b
                      ? `<div class="font-bold text-amber-600 text-[13px]" title="${is2bSkipped ? "GSTR-2B is fetch me select nahi tha" : "GSTR-2B is baar portal se fetch nahi ho paya (purana data bhi nahi tha)"}">—</div><div class="text-[10px] text-amber-600 font-semibold">${is2bSkipped ? "2B skip hua" : "2B fail hua"}</div>`
                      : `<div class="font-bold text-slate-900 text-[13px]">${gpFmtInr(itcSum)}</div><div class="text-[10px] text-slate-400">I ${gpFmtInr(pd.igst)} · C ${gpFmtInr(pd.cgst)}</div>`)
                  ) : '<span class="text-slate-300">—</span>'}</td>
                  <td class="py-3 px-3 align-middle text-right tabular-nums">${pd ? (pd.missing && pd.missing.tcs ? `<div class="font-bold text-amber-600 text-[13px]" title="${isTcsSkipped ? "E-Com / TCS is fetch me select nahi tha" : "E-Com / TCS is baar portal se fetch nahi ho paya"}">—</div><div class="text-[10px] text-amber-600 font-semibold">${isTcsSkipped ? "TCS skip hua" : "TCS fail hua"}</div>` : `<div class="font-bold ${hasEcom ? "text-emerald-700" : "text-slate-400"} text-[13px]">${gpFmtInr(pd.ecomGross)}</div><div class="text-[10px] text-slate-400">TCS ${gpFmtInr(pd.ecomTcs)}</div>`) : '<span class="text-slate-300">—</span>'}</td>
                  <td class="py-3 px-3 align-middle text-center">${docCellHtml}</td>
                  <td class="py-3 px-3 align-middle text-center">${statusBadge}</td>
                  <td class="py-3 pl-3 pr-4 align-middle text-right">${gpNativePortalBtn(c)}${gpBuildActionCellHtml(c, st, ready, isExp, pd)}</td>
                </tr>`;

              const _errLog = gpErrLogGet(c.clientKey);
              const _errWhen = h => h ? new Date(h.at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
              const errStrip = (st.phase === "error" && st.note)
                ? `<tr class="bg-rose-50/80 border-b border-rose-100"><td colspan="7" class="px-4 py-2 text-xs text-rose-700 font-medium">❌ ${gpEsc(st.note)}${_errLog.length > 1 ? ` <span class="text-rose-500 font-semibold">• is client par total ${_errLog.length} baar fail (pichhla: ${gpEsc(_errWhen(_errLog[1]))})</span>` : ""}</td></tr>`
                : (_errLog.length ? `<tr class="bg-slate-50 border-b border-slate-100"><td colspan="7" class="px-4 py-1.5 text-[11px] text-slate-500">ℹ️ Pichhli koshish fail hui thi: ${gpEsc(_errLog[0].msg)} <span class="text-slate-400">(${gpEsc(_errWhen(_errLog[0]))})</span> — ab theek hai</td></tr>` : "");
              const detailRow = isExp ? `<tr class="bg-slate-50/80 border-b border-slate-200/80"><td colspan="7" class="px-4 py-3.5">${gpBuildDrawerHtml(c, st)}</td></tr>` : "";
              const _pnBase = (st.phase === "done" || st.phase === "idle") ? (st.partialNote || (pd && pd.partialNote) || "") : "";
              const _pn = [_pnBase, (pd && pd.b2bJsonNote) ? pd.b2bJsonNote : ""].filter(Boolean).join(" • ");
              const partialStrip = (pd && _pn) ? `<tr class="bg-amber-50/80 border-b border-amber-100"><td colspan="7" class="px-4 py-2 text-xs text-amber-800 font-medium">${gpEsc(_pn)}</td></tr>` : "";
              return mainRow + errStrip + partialStrip + detailRow;
            }).join("") : '<tr><td colspan="7" class="py-10 text-center text-xs text-slate-400">Koi client match nahi hua.</td></tr>';
          }
        }

        document.querySelectorAll("#pagePortalMain .gp-pw-plain").forEach(async (el) => {
          const k = el.getAttribute("data-k");
          const c = list.find(x => x.clientKey === k);
          if (!c) return;
          const res = await gpResolvePassword(c);
          el.textContent = (res.reason === "locked" || res.reason === "encrypted") ? "⚠️ Encrypted (✏️ se fix)" : (res.pw || "—");
        });

        document.querySelectorAll("#pagePortalMain .gp-eye-btn").forEach(b => b.addEventListener("click", () => {
          const st = gpGetState(b.getAttribute("data-k"));
          st.showPw = !st.showPw;
          gpRenderSerialList();
        }));
        document.querySelectorAll("#pagePortalMain .gp-copy-cred-btn").forEach(b => b.addEventListener("click", () => {
          gpCopyText(b.getAttribute("data-copy-cred"), "Portal ID");
        }));
        document.querySelectorAll("#pagePortalMain .gp-copy-pw-btn").forEach(b => b.addEventListener("click", async () => {
          const c = list.find(x => x.clientKey === b.getAttribute("data-k"));
          if (!c) return;
          const r = await gpResolvePassword(c);
          if (r.ok && r.pw) gpCopyText(r.pw, "Password");
          else gpToast("⚠️ Password decrypt nahi hua — ✏️ se plain password save karein.");
        }));
        document.querySelectorAll("#pagePortalMain .gp-edit-btn").forEach(b => b.addEventListener("click", () => {
          const sr = parseInt(b.getAttribute("data-sr"), 10);
          if (typeof openEditModal === "function" && !isNaN(sr)) openEditModal(sr);
        }));
        document.querySelectorAll("#pagePortalMain .gp-doc-btn").forEach(btn => btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          gpOpenDocStatusOption(btn.getAttribute("data-doc-k"), btn);
        }));
        document.querySelectorAll("#pagePortalMain .gp-wa-doc-btn").forEach(b => b.addEventListener("click", () => {
          gpOpenWaDocModal(b.getAttribute("data-wa-k"));
        }));
        document.querySelectorAll("#pagePortalMain .gp-toggle-exp-btn").forEach(b => b.addEventListener("click", () => {
          const k = b.getAttribute("data-k");
          if (gpExpanded.has(k)) { gpExpanded.delete(k); gpClearAutoHide(k); }
          else { gpExpanded.add(k); gpScheduleAutoHide(k); }
          gpRenderSerialList();
        }));
        document.querySelectorAll("#pagePortalMain .gp-native-portal-btn").forEach(b => b.addEventListener("click", () => {
          gpNativeOpenPortal(b.getAttribute("data-k"));
        }));
        document.querySelectorAll("#pagePortalMain .gp-load-cap-btn").forEach(b => b.addEventListener("click", () => {
          gpHoldKbFocus();
          gpLoadCaptchaForClient(b.getAttribute("data-k"), "FETCH");
        }));
        document.querySelectorAll("#pagePortalMain .gp-cancel-fetch-btn").forEach(b => b.addEventListener("click", () => {
          const k = b.getAttribute("data-k");
          const st = gpGetState(k);
          if (st.sessionId === "PHONE" || gpPhoneModeNow()) {
            try { if (window.CloudGSTNative && CloudGSTNative.phoneCancelSlot) CloudGSTNative.phoneCancelSlot(st.phoneSlot || 0); } catch (_) {}
          } else if (st.sessionId) {
            gpCallBridge("/api/gst/logout", { sessionId: st.sessionId }).catch(() => {});
          }
          if (st.abort) { try { st.abort.abort(); } catch (_) {} }
        }));
        document.querySelectorAll("#pagePortalMain .gp-load-upload-cap-btn").forEach(b => b.addEventListener("click", () => {
          gpHoldKbFocus();
          gpLoadCaptchaForClient(b.getAttribute("data-k"), "UPLOAD");
        }));
        document.querySelectorAll("#pagePortalMain .gp-cap-reload-btn").forEach(b => b.addEventListener("click", () => {
          gpHoldKbFocus();
          const k = b.getAttribute("data-k");
          gpLoadCaptchaForClient(k, gpGetState(k).pendingAction || "FETCH");
        }));
        document.querySelectorAll("#pagePortalMain .gp-cap-submit-btn").forEach(b => b.addEventListener("click", () => {
          gpHoldKbFocus();
          gpSubmitCaptchaForClient(b.getAttribute("data-k"));
        }));
        document.querySelectorAll("#pagePortalMain .gp-cap-cancel-btn").forEach(b => b.addEventListener("click", () => {
          const k = b.getAttribute("data-k");
          const st = gpGetState(k);
          if (st.sessionId === "PHONE" || gpPhoneModeNow()) {
            try { if (window.CloudGSTNative && CloudGSTNative.phoneCancelSlot) CloudGSTNative.phoneCancelSlot(st.phoneSlot || 0); } catch (_) {}
          } else if (st.sessionId) {
            gpCallBridge("/api/gst/logout", { sessionId: st.sessionId }).catch(() => {});
          }
          gpFreePhoneSlot(k);
          st.phase = "idle"; st.sessionId = null; st.captchaBase64 = ""; st.note = ""; st._capDraft = ""; st._submittingCap = false;
          gpRenderSerialList();
        }));
        document.querySelectorAll("#pagePortalMain .gp-cap-inp").forEach(inp => {
          inp.addEventListener("input", () => {
            gpGetState(inp.getAttribute("data-k"))._capDraft = inp.value;
            gpMarkDirectCapKey(inp.value.slice(-1));
            // 6 ank poore hote hi auto submit
            const st = gpGetState(inp.getAttribute("data-k"));
            if (/^\d{6}$/.test(inp.value.trim()) && !st._submittingCap) {
              gpHoldKbFocus();
              gpSubmitCaptchaForClient(inp.getAttribute("data-k"));
            }
          });
          inp.addEventListener("keydown", (ev) => {
            gpMarkDirectCapKey(ev.key || "");
            if (ev.key === "Enter") {
              ev.preventDefault();
              gpHoldKbFocus();
              gpSubmitCaptchaForClient(inp.getAttribute("data-k"));
            }
          });
        });
        document.querySelectorAll("#pagePortalMain .gp-otp-inp").forEach(inp => {
          inp.addEventListener("input", () => {
            gpGetState(inp.getAttribute("data-k"))._otpDraft = inp.value;
            gpMarkDirectCapKey(inp.value.slice(-1));
          });
          inp.addEventListener("keydown", (ev) => {
            gpMarkDirectCapKey(ev.key || "");
            if (ev.key === "Enter") {
              ev.preventDefault();
              gpHoldKbFocus();
              gpSubmitOtpForClient(inp.getAttribute("data-k"));
            }
          });
        });
        document.querySelectorAll("#pagePortalMain .gp-otp-submit-btn").forEach(b => b.addEventListener("click", () => {
          gpHoldKbFocus();
          gpSubmitOtpForClient(b.getAttribute("data-k"));
        }));
        document.querySelectorAll("#pagePortalMain .gp-manual-drive-btn").forEach(b => b.addEventListener("click", () => {
          gpManualSaveDrive(b.getAttribute("data-k"));
        }));
        document.querySelectorAll("#pagePortalMain .gp-open-b2b-btn").forEach(b => b.addEventListener("click", () => {
          const k = b.getAttribute("data-k");
          if (gpExpanded.has(k)) gpScheduleAutoHide(k);
          gpOpenB2bModal(k);
        }));
        document.querySelectorAll("#pagePortalMain .gp-copy-gstin-btn").forEach(b => b.addEventListener("click", () => {
          gpCopyText(b.getAttribute("data-copy-gstin"), "ECO GSTIN");
        }));

        function gpFocusCaptchaEl(el) {
          if (!el || el.disabled) return false;
          const k = el.getAttribute("data-k");
          if (k) window.__gpLastCapFocusKey = k;
          document.querySelectorAll("#pagePortalMain .gp-cap-inp, #pagePortalMain .gp-otp-inp").forEach(x => {
            x.classList.remove("ring-2", "ring-indigo-500", "border-indigo-600");
          });
          el.classList.add("ring-2", "ring-indigo-500", "border-indigo-600");
          try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
          const doFocus = () => {
            try {
              if (!document.body.contains(el) || el.disabled) return;
              el.focus({ preventScroll: true });
              const len = (el.value || "").length;
              if (el.setSelectionRange) el.setSelectionRange(len, len);
            } catch (_) {
              try { el.focus(); } catch (_2) {}
            }
          };
          doFocus();
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(doFocus);
          setTimeout(doFocus, 90);
          setTimeout(doFocus, 240);
          return true;
        }

        const keepMidTyping = _activeInp && _activeInp.hasDraft && _activeInp.key !== focusKey
          ? document.querySelector(`#pagePortalMain ${_activeInp.sel}:not([disabled])`)
          : null;

        if (keepMidTyping) {
          gpFocusCaptchaEl(keepMidTyping);
          try { if (typeof _activeInp.pos === "number") keepMidTyping.setSelectionRange(_activeInp.pos, _activeInp.pos); } catch (_) {}
        } else if (focusKey) {
          window.__gpLastCapFocusKey = focusKey;
          const inp = document.querySelector(`#pagePortalMain .gp-cap-inp[data-k="${CSS.escape(focusKey)}"]:not([disabled]), #pagePortalMain .gp-otp-inp[data-k="${CSS.escape(focusKey)}"]:not([disabled])`);
          if (inp) gpFocusCaptchaEl(inp);
        } else if (_activeInp) {
          const inp = document.querySelector(`#pagePortalMain ${_activeInp.sel}`);
          if (inp && !inp.disabled) {
            gpFocusCaptchaEl(inp);
            try { if (typeof _activeInp.pos === "number") inp.setSelectionRange(_activeInp.pos, _activeInp.pos); } catch (_) {}
          } else {
            const nextInp = gpGetActiveCaptchaInput();
            if (nextInp) gpFocusCaptchaEl(nextInp);
          }
        } else {
          // If no other real text input is focused (including when gpKbFocusKeeper holds focus), auto-focus waiting captcha/OTP box!
          const ae = document.activeElement;
          const isKeeper = ae && ae.id === "gpKbFocusKeeper";
          const isTypingElsewhere = !isKeeper && ae && ae.nodeType === 1 && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
          if (!isTypingElsewhere && !document.querySelector(".fixed.inset-0:not(.hidden)")) {
            const waitingInp = gpGetActiveCaptchaInput();
            if (waitingInp) gpFocusCaptchaEl(waitingInp);
          }
        }
      }

      function gpOpenDocStatusOption(clientKey, anchor) {
        // v6.3.77: tick button ke bilkul bagal me (inline) aata hai
        const old = document.getElementById("gpDocStatusOption");
        if (old) { const same = old.dataset.docKey === String(clientKey); old.remove(); if (same) return; }
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        const pd = c ? gpGetActivePortalData(c) : null;
        if (!pd || !anchor) return;

        const chip = document.createElement("span");
        chip.id = "gpDocStatusOption";
        chip.dataset.docKey = String(clientKey);
        chip.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin:4px 0 0 6px;padding:5px 10px;background:#fff;border:1.5px solid #059669;border-radius:12px;box-shadow:0 2px 8px #0002;vertical-align:middle;white-space:nowrap;";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(pd.docCollected);
        checkbox.setAttribute("aria-label", "Document Received");
        checkbox.style.cssText = "width:24px;height:24px;cursor:pointer;accent-color:#059669;flex:0 0 auto;margin:0;";
        const txt = document.createElement("span");
        txt.textContent = "Doc mila";
        txt.style.cssText = "font-size:12px;font-weight:700;color:#065f46;";
        chip.appendChild(checkbox);
        chip.appendChild(txt);
        anchor.insertAdjacentElement("afterend", chip);

        const dismiss = event => {
          if (!chip.contains(event.target) && event.target !== anchor && !anchor.contains(event.target)) {
            chip.remove();
            document.removeEventListener("pointerdown", dismiss);
          }
        };
        document.addEventListener("pointerdown", dismiss);
        checkbox.addEventListener("change", () => {
          chip.remove();
          document.removeEventListener("pointerdown", dismiss);
          if (checkbox.checked !== Boolean(pd.docCollected)) {
            gpToggleDocCollected(clientKey, checkbox.checked);
          }
        });
      }

      async function gpToggleDocCollected(clientKey, checked) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        const pd = c ? gpGetActivePortalData(c) : null;
        if (!pd) return;
        pd.docCollected = !!checked;
        pd._docLocalTs = Date.now();
        if (typeof saveClients === "function") saveClients();
        const gpKeepY = window.pageYOffset || document.documentElement.scrollTop || 0;
        gpRenderSerialList();
        try { window.scrollTo(0, gpKeepY); requestAnimationFrame(() => window.scrollTo(0, gpKeepY)); } catch (_) {}
        if (typeof postVerifiedToAppsScript === "function" && scriptUrl) {
          const res = await postVerifiedToAppsScript({
            action: "saveDocCollected",
            category: c.category,
            client: c.clientName,
            gstin: c.gstin,
            period: pd.period || gpGetSelectedPeriod(),
            docCollected: !!checked
          }).catch(e => ({ ok: false, message: e?.message || "Network error" }));
          if (res.ok) {
            gpToast(checked
              ? `✅ ${c.clientName}: Doc Received (Sheet Checkbox Synced)`
              : `⏳ ${c.clientName}: Doc Pending (Sheet Checkbox Synced)`);
          } else {
            gpToast(`⚠️ ${c.clientName}: Local save hua, Sheet sync FAIL (${res.message || "GST_Details_AppSync.txt redeploy karein"})`);
          }
        }
      }

      function gpGetSelectedMonthDisplay() {
        const sel = document.getElementById("gpMonSel");
        const label = sel?.options[sel.selectedIndex]?.text || "October";
        return label.replace(/\s*\(\d+\)/, "").trim() + " (" + (document.getElementById("gpFySel")?.value || "2026-27") + ")";
      }
      window.gpGetSelectedFp = gpGetSelectedFp;
      window.gpGetSelectedMonthDisplay = gpGetSelectedMonthDisplay;

      function gpBuildWaDocMessage(c, tpl) {
        const mName = gpGetSelectedMonthDisplay();
        const firmPart = c.firm ? ` (${c.firm})` : "";
        if (tpl === "etsy") {
          return `Namaste ${c.clientName} ji${firmPart},\n\n${mName} ki GST return filing ke liye kripya apna *Etsy Monthly Statement (sirf CSV file, PDF nahi)* bhej dijiye taaki aapki GSTR-1 samay par file ho sake.\n\nDhanyawad!`;
        }
        if (tpl === "transport") {
          return `Namaste ${c.clientName} ji${firmPart},\n\n${mName} ki GST filing aur export records ke liye kripya is mahine ke *Transport Bills / Courier / Shipping Bills* bhej dijiye.\n\nDhanyawad!`;
        }
        return `Namaste ${c.clientName} ji${firmPart},\n\n${mName} ki GST return filing ke liye kripya ye dono documents bhej dijiye:\n1. *Etsy Monthly Statement (sirf CSV file, PDF nahi)*\n2. *Transport Bills / Shipping Bills*\n\nTaaki aapki return samay par file ho sake. Dhanyawad!`;
      }

      function gpUpdateWaTplUI() {
        if (!gpActiveWaClient) return;
        document.querySelectorAll("#gpWaDocModalOverlay .gp-wa-tpl-btn").forEach(b => {
          const on = b.getAttribute("data-gp-wa-tpl") === gpActiveWaTpl;
          b.className = "gp-wa-tpl-btn px-2 py-2.5 rounded-xl text-center transition " + (on
            ? "border-2 border-emerald-600 bg-emerald-50 text-emerald-900 font-bold"
            : "border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold");
        });
        const area = document.getElementById("gpWaDocMsgArea");
        if (area) area.value = gpBuildWaDocMessage(gpActiveWaClient, gpActiveWaTpl);
      }

      function gpOpenWaDocModal(clientKey) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        if (!c) return;
        gpActiveWaClient = c;
        gpActiveWaTpl = "etsy";
        const tEl = document.getElementById("gpWaDocModalTitle");
        const sEl = document.getElementById("gpWaDocModalSub");
        if (tEl) tEl.textContent = `WhatsApp — ${c.clientName}`;
        if (sEl) sEl.textContent = `${c.firm || ""} • 📱 ${c.mobile || "Mobile nahi hai"} • ${gpGetSelectedMonthDisplay()}`;
        gpUpdateWaTplUI();
        document.getElementById("gpWaDocModalOverlay")?.classList.remove("hidden");
      }

      function gpRenderB2bModal() {
        const c = gpGetAppClients().find(x => x.clientKey === gpActiveB2bKey);
        const pd = c ? gpGetActivePortalData(c) : null;
        if (!c || !pd) return;
        const st = gpGetState(c.clientKey);
        const rawSellers = (Array.isArray(pd.b2bSellers) && pd.b2bSellers.length)
          ? pd.b2bSellers
          : (st.liveRawData ? gpExtractB2bSellersFromData(st.liveRawData) : []);
        const q = (document.getElementById("gpB2bSearchInp")?.value || "").trim().toLowerCase();
        const sellers = rawSellers.filter(s => {
          if (!q) return true;
          const invTxt = (s.invoices || []).map(iv => `${iv.num} ${iv.dt}`).join(" ");
          return `${s.name} ${s.gstin} ${invTxt}`.toLowerCase().includes(q);
        });

        document.getElementById("gpB2bModalTitle").textContent = `${c.clientName} — GSTR-2B B2B Invoices`;
        document.getElementById("gpB2bModalSub").textContent = `${c.firm || ""} • ${c.gstin || ""} • Period: ${pd.period || "—"}`;

        let sumInv = 0, sumTax = 0, sumI = 0, sumC = 0, sumS = 0, hasAnyInv = false;
        const rowsHtml = [];
        sellers.forEach((s, idx) => {
          const invs = Array.isArray(s.invoices) ? s.invoices : [];
          if (invs.length) hasAnyInv = true;
          const rowItc = Number(s.igst || 0) + Number(s.cgst || 0) + Number(s.sgst || 0);
          sumInv += Number(s.invCount || invs.length || 0);
          sumTax += Number(s.taxable || 0);
          sumI += Number(s.igst || 0);
          sumC += Number(s.cgst || 0);
          sumS += Number(s.sgst || 0);

          rowsHtml.push(`
            <tr class="bg-slate-50/90 font-semibold">
              <td class="py-2.5 pl-3 pr-2 text-slate-500 font-mono">${idx + 1}</td>
              <td class="py-2.5 px-3">
                <div class="font-bold text-slate-900">${gpEsc(s.name)}</div>
                <div class="flex items-center gap-1.5 mt-0.5">
                  <span class="font-mono text-[10px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">${gpEsc(s.gstin)}</span>
                  <button type="button" data-copy-seller="${gpEsc(s.gstin)}" class="gp-copy-seller-btn px-1 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[10px] text-slate-600" title="Copy Seller GSTIN">📋</button>
                </div>
              </td>
              <td class="py-2.5 px-3 text-center text-[10px] text-slate-400 whitespace-nowrap">${s.supfildt ? `Filed ${gpEsc(s.supfildt)}` : "—"}</td>
              <td class="py-2.5 px-3 text-center text-slate-700 tabular-nums whitespace-nowrap">${Number(s.invCount || invs.length || 0)} Inv</td>
              <td class="py-2.5 px-3 text-right text-slate-800 tabular-nums">${gpFmtInr(s.taxable)}</td>
              <td class="py-2.5 px-3 text-right text-slate-800 tabular-nums">${gpFmtInr(s.igst)}</td>
              <td class="py-2.5 px-3 text-right text-slate-800 tabular-nums">${gpFmtInr(s.cgst)}</td>
              <td class="py-2.5 px-3 text-right text-slate-800 tabular-nums">${gpFmtInr(s.sgst)}</td>
              <td class="py-2.5 pl-3 pr-4 text-right font-bold text-indigo-700 tabular-nums">${gpFmtInr(rowItc)}</td>
            </tr>`);

          invs.forEach(iv => {
            const ivItc = Number(iv.igst || 0) + Number(iv.cgst || 0) + Number(iv.sgst || 0);
            const invDate = String(iv.dt || iv.idt || iv.inv_dt || iv.docdt || iv.date || "").trim();
            rowsHtml.push(`
              <tr class="bg-white hover:bg-indigo-50/20 text-[11px]">
                <td class="py-1.5 pl-3 pr-2 text-slate-300">↳</td>
                <td class="py-1.5 px-3">
                  <span class="font-mono font-semibold text-slate-800">${gpEsc(iv.num || "—")}</span>
                  ${iv.rate ? `<span class="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">${gpEsc(iv.rate)}</span>` : ""}
                  <span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${iv.itcavl === "N" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}">ITC: ${gpEsc(iv.itcavl || "Y")}</span>
                </td>
                <td class="py-1.5 px-3 text-center font-mono font-semibold text-slate-700 whitespace-nowrap">${gpEsc(invDate || "—")}</td>
                <td class="py-1.5 px-3 text-center text-slate-500 tabular-nums whitespace-nowrap">${gpFmtInr(iv.val)}</td>
                <td class="py-1.5 px-3 text-right text-slate-700 tabular-nums">${gpFmtInr(iv.txval)}</td>
                <td class="py-1.5 px-3 text-right text-slate-700 tabular-nums">${gpFmtInr(iv.igst)}</td>
                <td class="py-1.5 px-3 text-right text-slate-700 tabular-nums">${gpFmtInr(iv.cgst)}</td>
                <td class="py-1.5 px-3 text-right text-slate-700 tabular-nums">${gpFmtInr(iv.sgst)}</td>
                <td class="py-1.5 pl-3 pr-4 text-right font-semibold text-slate-900 tabular-nums">${gpFmtInr(ivItc)}</td>
              </tr>`);
          });
        });

        if (sellers.length && !hasAnyInv) {
          rowsHtml.push('<tr><td colspan="9" class="py-2.5 px-3 text-center text-[11px] font-medium bg-amber-50 text-amber-800">ℹ️ Purana fetched data hai — har invoice ki Date aur No. dekhne ke liye is client ko ek baar 🔄 Re-Fetch karein.</td></tr>');
        }

        document.getElementById("gpB2bTableBody").innerHTML = rowsHtml.join("") || (
          '<tr><td colspan="9" class="py-8 text-center text-slate-400">' +
          (rawSellers.length ? "Koi B2B seller ya invoice match nahi hua." : "Purana data bina invoice list ke save hua tha — poori invoice detail ke liye 🔄 Re-Fetch dabayein.") +
          '</td></tr>'
        );

        const grandItc = sumI + sumC + sumS;
        document.getElementById("gpB2bModalTotalsPill").textContent = `${sellers.length} Sellers • ${sumInv} Invoices • ITC ${gpFmtInr(grandItc)}`;
        document.getElementById("gpB2bTableFoot").innerHTML = sellers.length ? `
          <tr>
            <td colspan="3" class="py-2.5 pl-3 pr-3 text-xs uppercase tracking-wider text-slate-500">Total</td>
            <td class="py-2.5 px-3 text-center tabular-nums">${sumInv} Inv</td>
            <td class="py-2.5 px-3 text-right tabular-nums">${gpFmtInr(sumTax)}</td>
            <td class="py-2.5 px-3 text-right tabular-nums">${gpFmtInr(sumI)}</td>
            <td class="py-2.5 px-3 text-right tabular-nums">${gpFmtInr(sumC)}</td>
            <td class="py-2.5 px-3 text-right tabular-nums">${gpFmtInr(sumS)}</td>
            <td class="py-2.5 pl-3 pr-4 text-right text-indigo-700 tabular-nums">${gpFmtInr(grandItc)}</td>
          </tr>` : "";

        document.querySelectorAll("#gpB2bTableBody .gp-copy-seller-btn").forEach(b => b.addEventListener("click", () => {
          gpCopyText(b.getAttribute("data-copy-seller"), "Seller GSTIN");
        }));
      }

      function gpOpenB2bModal(clientKey) {
        gpActiveB2bKey = clientKey;
        const sInp = document.getElementById("gpB2bSearchInp");
        if (sInp) sInp.value = "";
        gpRenderB2bModal();
        document.getElementById("gpB2bModalOverlay")?.classList.remove("hidden");
      }
      function gpCloseB2bModal() {
        document.getElementById("gpB2bModalOverlay")?.classList.add("hidden");
        gpActiveB2bKey = null;
      }

      async function gpLoadCaptchaForClient(clientKey, actionMode) {
        gpBotStopped = false;
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        if (!c) return;
        const mode = actionMode || "FETCH";
        if (mode !== "UPLOAD") {
          const _opts = gpReadOptions();
          if (!_opts.gstr2b && !_opts.tcs) {
            return gpToast("⚠️ Pehle upar GSTR-2B ya E-Com tick karein, phir Fetch dabayein.");
          }
        }
        const st0 = gpGetState(clientKey);
        if (st0._loadingCapStart) return;
        if (st0.cooldownUntil && st0.cooldownUntil > Date.now()) {
          return gpToast(`⏳ ${Math.ceil((st0.cooldownUntil - Date.now()) / 1000)}s rukein — bar-bar retry portal ko block karta hai.`);
        }
        st0._loadingCapStart = true;
        if (mode !== "UPLOAD") gpLastFetchKey = clientKey;
        let pwCheck;
        try {
          pwCheck = await gpResolvePassword(c);
        } finally {
          st0._loadingCapStart = false;
        }
        if (pwCheck.reason === "locked" || pwCheck.reason === "encrypted") {
          return gpToast("⚠️ Is client ka password encrypted (enc:...) hai — ✏️ daba kar plain password save karein.");
        }
        if (!c.portalId || !pwCheck.pw) {
          return gpToast("⚠️ Is client ka Portal ID ya Password missing hai — ✏️ par click karke add karein.");
        }
        const st = gpGetState(clientKey);
        st.pendingAction = actionMode || "FETCH";
        if (gpPhoneModeNow() && gpPhoneLoginAvailable()) {
          const slot = gpAllocPhoneSlot(clientKey);
          if (slot < 0) {
            return gpToast("⏳ Sabhi " + gpPhoneMaxSlots() + " tabs busy hain — ek finish hote hi agla chalega.");
          }
          st.phoneSlot = slot;
          if (mode !== "UPLOAD") gpLastFetchKey = clientKey;
          // 📱 Phone mode (Multi-Profile): har client ko apna alag hidden WebView tab (0..4)
          st.sessionId = "PHONE";
          st.captchaBase64 = "";
          st.note = "";
          st.cooldownUntil = 0;
          st.phase = "loading_cap";
          gpRenderSerialList();
          gpPhoneDbg("login start: T" + ((Number(st.phoneSlot) || 0) + 1));
          try {
            const pres = await gpPhoneLoginStart(c, (pwCheck && pwCheck.pw) || "", st.phoneSlot || 0, st);
            gpPhoneDbg("login reply: " + JSON.stringify({
              ok: !!(pres && pres.ok), loggedIn: !!(pres && pres.loggedIn),
              stage: String((pres && pres.stage) || ""), code: String((pres && pres.code) || ""),
              hasCaptcha: !!(pres && pres.captchaBase64)
            }));
            if (pres && pres.loggedIn) {          // session pehle se zinda hai -> seedha fetch ya upload
              st.phase = "idle";
              gpRenderSerialList();
              if (st.pendingAction === "UPLOAD") {
                return gpTriggerGstr1UploadInBackground(c, st);
              }
              return gpTriggerFetchInBackground(c, st);
            }
            st.captchaBase64 = (pres && pres.captchaBase64) || "";
            st.phase = st.captchaBase64 ? "captcha" : "error";
            if (!st.captchaBase64) {
              st.note = "Phone login: captcha nahi mila";
              gpFreePhoneSlot(clientKey);
            }
          } catch (e) {
            gpFreePhoneSlot(clientKey);
            st.phase = "error";
            st.note = e.message;
            gpErrLogAdd(clientKey, e.message);
            gpToast("❌ " + e.message);
          }
          gpRenderSerialList(clientKey);
          return;
        }
        if (mode !== "UPLOAD") gpLastFetchKey = clientKey;
        st.phase = "loading_cap";
        st.note = "";
        st._capDraft = "";
        st._submittingCap = false;
        gpRenderSerialList();
        try {
          const res = await gpCallBridge("/api/gst/init-login", { username: c.portalId, keepOthers: true });
          st.sessionId = res.sessionId;
          st.captchaBase64 = res.captchaBase64;
          st.phase = "captcha";
          gpRenderSerialList(clientKey);
        } catch (e) {
          st.phase = "error";
          st.note = e.message;
          gpErrLogAdd(clientKey, e.message);
          const _netFail = !!(e && e.network);
          st.cooldownUntil = _netFail ? 0 : (Date.now() + 90000);
          if (!_netFail) gpEnsureCooldownTicker();
          gpRenderSerialList();
          gpToast(_netFail
            ? ("☁️ Captcha load fail: " + e.message)
            : ("❌ Captcha load fail: " + e.message + " — 90s baad dobara try karein."));
        }
      }

      function gpTriggerFetchInBackground(c, st) {
        // Dono option OFF = kuchh fetch hi nahi hoga -> chup-chaap khaali save mat karo
        const _opts = gpReadOptions();
        if (!_opts.gstr2b && !_opts.tcs) {
          gpFreePhoneSlot(c.clientKey);
          st.phase = "error";
          st.note = "⚠️ GSTR-2B aur E-Com dono OFF hain — upar kam se kam ek tick karein, phir Re-Fetch. (Kuchh save nahi kiya.)";
          gpErrLogAdd(c.clientKey, "2B + E-Com dono OFF the — fetch nahi chala");
          gpRenderSerialList();
          gpToast("⚠️ " + (c.clientName || "Client") + ": GSTR-2B aur E-Com dono OFF hain — pehle ek ON karein.");
          return;
        }
        st.phase = "fetching";
        st.note = "";
        st.partialNote = "";
        st.cooldownUntil = 0;
        const ctrl = new AbortController();
        st.abort = ctrl;
        st.progressText = st.sessionId === "PHONE" ? "📱 Fetch जारी है — ऐप खुला और स्क्रीन चालू रखें…" : "Shuru ho raha hai…";
        const _progSid = st.sessionId;
        const _phoneMode = gpPhoneModeNow();
        let _progPoll = _phoneMode ? null : setInterval(() => {
          if (st.phase !== "fetching" && st.phase !== "saving") return;
          gpCallBridge("/api/gst/fetch-status?sessionId=" + encodeURIComponent(_progSid), null, { timeoutMs: 8000 })
            .then(pr => {
              const msg = pr && pr.progress && pr.progress.message;
              if (msg && msg !== st.progressText) { st.progressText = msg; gpRenderSerialList(); }
            })
            .catch(() => {});
        }, 5000);
        gpActiveFetches++;
        gpRenderSerialList();

        const fy = document.getElementById("gpFySel").value;
        const month = document.getElementById("gpMonSel").value;
        const wantFp = gpGetSelectedFp();
        const monDisp = gpGetSelectedMonthDisplay();
        const options = gpReadOptions();
        const wantDrive = !!document.getElementById("gpAutoDriveChk")?.checked;

        const _runFetch = async () => {
          if (!_phoneMode) {
            // Cloud: pehle dekho bridge zinda hai — down ho to 60s tak khud intezaar, phir saaf message
            const up = await gpWaitBridgeUp(60000, (n, secs) => {
              st.progressText = `⏳ Bridge server jawab nahi de raha — dobara jud rahe hain (${secs}s)…`;
              gpRenderSerialList();
            });
            if (!up.ok) {
              const e = new Error("Bridge server down hai (60s tak jawab nahi aaya: " + ((up.last && up.last.reason) || "no response") + "). Server up hote hi Re-Fetch karein — kuchh save nahi hua.");
              e.code = "bridge_down";
              throw e;
            }
          }
          if (_phoneMode) {
            const parseTcsFromPhone = (tcsResp, wantFp) => {
              const outTcs = { rows: [], totalGrossTaxable: 0, totalReturned: 0, totalNetValue: 0, totalTcs: 0, mode: "none", taxPeriodMismatch: "", taxPeriodUnverified: "" };
              try {
                const b64 = tcsResp && tcsResp.gstr2b && tcsResp.gstr2b.jsonBase64;
                if (!b64) {
                  outTcs.taxPeriodUnverified = wantFp || "requested period missing";
                  outTcs._dbg = "phone TCS payload missing";
                  return outTcs;
                }
                const rawObj = JSON.parse(decodeURIComponent(escape(atob(b64))));
                const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{13}$/i;
                const parseAmt = (v) => {
                  let s = String(v == null ? "" : v).replace(/[₹,\s]/g, "");
                  let neg = false;
                  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
                  if (s.startsWith("-")) { neg = true; s = s.slice(1); }
                  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
                  const n = parseFloat(s);
                  return neg ? -n : n;
                };
                const amt0 = (v) => { const n = parseAmt(v); return isNaN(n) ? 0 : n; };
                const periodApi = window.Gstr2bParser || {};
                const periodFromCells = (cells) => typeof periodApi.gpTcsFindPeriodInCells === "function" ? periodApi.gpTcsFindPeriodInCells(cells) : "";
                const periodFromText = (text) => typeof periodApi.gpTcsFindPeriodInText === "function" ? periodApi.gpTcsFindPeriodInText(text) : "";
                const looksLikePeriod = (v) => {
                  const normalizer = periodApi.gpTcsTaxPeriodToFp;
                  if (typeof normalizer === "function" && normalizer(v)) return true;
                  const s = String(v).trim();
                  return /^\d{6}$/.test(s) || /^\d{2}[-\/]\d{4}$/.test(s) || /^[A-Za-z]{3,9}[-\s,]*\d{2,4}$/.test(s);
                };
                const normalizePeriod = periodApi.gpTcsTaxPeriodToFp;
                const wantedPeriod = typeof normalizePeriod === "function" ? normalizePeriod(wantFp) : "";
                const pagePeriod = periodFromText(rawObj.context || rawObj.b || "");
                const contextPeriod = wantedPeriod && typeof normalizePeriod === "function" && normalizePeriod(pagePeriod) === wantedPeriod ? wantedPeriod : "";
                const buildColumnLabels = (head) => {
                  const labels = [], occupied = [];
                  (head || []).forEach((row, r) => {
                    occupied[r] = occupied[r] || {};
                    let c = 0;
                    row.forEach(cell => {
                      while (occupied[r][c]) c++;
                      const cs = cell.cs || 1, rs = cell.rs || 1;
                      for (let i = 0; i < cs; i++) {
                        labels[c + i] = ((labels[c + i] || "") + " " + (cell.t || "")).trim();
                        for (let j = 1; j < rs; j++) { occupied[r + j] = occupied[r + j] || {}; occupied[r + j][c + i] = true; }
                      }
                      c += cs;
                    });
                  });
                  return labels.map(l => String(l || "").toLowerCase());
                };
                const mapTcsColumns = (labels) => {
                  const find = (re, ex) => labels.findIndex((l, i) => re.test(l) && !(ex || []).includes(i));
                  const gstin = find(/gstin|gstn|\buin\b/), name = find(/name/, [gstin]), gross = find(/gross/);
                  const ret = find(/return(?!\s*period)/, [gross]), net = find(/\bnet\b/, [gross, ret]);
                  const igst = find(/integrated|igst/), cgst = find(/central|cgst/), sgst = find(/state|sgst|utgst/);
                  const period = find(/period/, [gross, ret, net]);
                  return { gstin, name, gross, ret, net, igst, cgst, sgst, period };
                };
                const tables = Array.isArray(rawObj.tables) ? rawObj.tables : [];
                let tableGstinRows = 0;
                for (const tbl of tables) {
                  const body = (tbl.body || []).filter(r => r.some(v => GSTIN_RE.test(String(v).trim())));
                  tableGstinRows += body.length;
                  if (!body.length) continue;
                  const labels = buildColumnLabels(tbl.head);
                  const m = mapTcsColumns(labels);
                  const headerOk = m.gstin >= 0 && m.gross >= 0 && body.every(r => r.length === labels.length);
                  if (headerOk) {
                    outTcs.mode = outTcs.mode === "fallback" ? "fallback" : "header";
                    for (const r of body) {
                      const gstin = String(r[m.gstin] || "").trim();
                      if (!GSTIN_RE.test(gstin)) continue;
                      const gross = amt0(r[m.gross]), returned = m.ret >= 0 ? amt0(r[m.ret]) : 0;
                      const net = m.net >= 0 ? amt0(r[m.net]) : (m.ret >= 0 ? gross - returned : gross);
                      outTcs.rows.push({
                        ecoGstin: gstin.toUpperCase(),
                        ecoName: (m.name >= 0 && String(r[m.name] || "").trim()) || "E-Commerce Operator",
                        taxPeriod: (m.period >= 0 ? String(r[m.period] || "").trim() : "") || periodFromCells(r) || contextPeriod,
                        grossTaxableAmount: gross, returnedValue: returned, netValueSupplies: net,
                        tcsIgst: m.igst >= 0 ? amt0(r[m.igst]) : 0,
                        tcsCgst: m.cgst >= 0 ? amt0(r[m.cgst]) : 0,
                        tcsSgst: m.sgst >= 0 ? amt0(r[m.sgst]) : 0
                      });
                    }
                  } else {
                    outTcs.mode = "fallback";
                    for (const r of body) {
                      const gi = r.findIndex(v => GSTIN_RE.test(String(v).trim()));
                      const gstin = String(r[gi]).trim();
                      const shift = m.gstin >= 0 ? gi - m.gstin : 0;
                      const atColumn = (index) => index >= 0 && index + shift >= 0 && index + shift < r.length ? r[index + shift] : "";
                      const name = (m.name >= 0 ? String(atColumn(m.name) || "").trim() : "")
                        || r.find((v, i) => i !== gi && isNaN(parseAmt(v)) && !looksLikePeriod(v) && String(v).trim().length > 2)
                        || "E-Commerce Operator";
                      const mappedGross = m.gross >= 0 ? parseAmt(atColumn(m.gross)) : NaN;
                      let gross, returned, net, igst, cgst, sgst;
                      if (!isNaN(mappedGross)) {
                        gross = mappedGross;
                        returned = m.ret >= 0 ? amt0(atColumn(m.ret)) : 0;
                        net = m.net >= 0 ? amt0(atColumn(m.net)) : (m.ret >= 0 ? gross - returned : gross);
                        igst = m.igst >= 0 ? amt0(atColumn(m.igst)) : 0;
                        cgst = m.cgst >= 0 ? amt0(atColumn(m.cgst)) : 0;
                        sgst = m.sgst >= 0 ? amt0(atColumn(m.sgst)) : 0;
                      } else {
                        const a = r.slice(gi + 1).filter(v => !/^\d{6}$/.test(String(v).trim()) && !looksLikePeriod(v)).map(parseAmt).filter(n => !isNaN(n));
                        gross = a[0] || 0;
                        returned = 0;
                        if (a.length >= 6) { returned = a[1]; net = a[2]; igst = a[3]; cgst = a[4]; sgst = a[5]; }
                        else { net = a.length > 1 ? a[1] : gross; igst = a[2] || 0; cgst = a[3] || 0; sgst = a[4] || 0; }
                      }
                      const headerPeriod = m.period >= 0 ? String(atColumn(m.period) || "").trim() : "";
                      outTcs.rows.push({ ecoGstin: gstin.toUpperCase(), ecoName: name, taxPeriod: headerPeriod || periodFromCells(r) || contextPeriod, grossTaxableAmount: gross, returnedValue: returned, netValueSupplies: net, tcsIgst: igst || 0, tcsCgst: cgst || 0, tcsSgst: sgst || 0 });
                    }
                  }
                }
                outTcs._dbg = "tables:" + tables.length + " tableRows:" + tableGstinRows + " context:" + (contextPeriod ? "match" : "none");
                if (!outTcs.rows.length && rawObj.b) {
                  outTcs._dbg += " | textFallback";
                  const txt = String(rawObj.b || "");
                  const ms = Array.from(txt.matchAll(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3})\b/gi));
                  for (let i = 0; i < ms.length; i++) {
                    const gstin = ms[i][1].toUpperCase();
                    const ch = txt.slice(ms[i].index + 15, i + 1 < ms.length ? ms[i + 1].index : txt.length).split(/\b(?:BACK|REJECT|ACCEPT|Total)\b/i)[0].trim();
                    const nm = Array.from(ch.matchAll(/\b\d{1,3}(?:,\d{2,3})*\.\d{2}\b/g)).map(x => parseFloat(x[0].replace(/,/g, "")));
                    const taxPeriod = periodFromText(ch) || contextPeriod;
                    const ecoName = (ch.split(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-\s]20\d{2}\b|\b\d{1,3}(?:,\d{2,3})*\.\d{2}\b/i)[0] || "").replace(/\s+/g, " ").trim() || "E-Commerce Operator";
                    let gross = nm[0] || 0, ret = 0, net = gross, igst = 0, cgst = 0, sgst = 0;
                    if (nm.length >= 6) { ret = nm[1]; net = nm[2]; igst = nm[3]; cgst = nm[4]; sgst = nm[5]; }
                    else if (nm.length >= 4) { net = nm[1]; igst = nm[2]; cgst = nm[3]; sgst = nm[4] || 0; }
                    outTcs.rows.push({ ecoGstin: gstin, ecoName, taxPeriod, grossTaxableAmount: gross, returnedValue: ret, netValueSupplies: net, tcsIgst: igst, tcsCgst: cgst, tcsSgst: sgst });
                  }
                }
                // Period ko namespace se lo: filter `Gstr2bParser` API par hai, direct global nahi.
                // Filter unavailable/period missing/unknown ho to phone se mila TCS fail-closed rahega.
                const periodFilter = window.Gstr2bParser && window.Gstr2bParser.gpFilterTcsRowsByPeriod;
                if (!wantFp) {
                  outTcs.taxPeriodUnverified = "requested period missing";
                  outTcs.rows = [];
                } else if (typeof periodFilter !== "function") {
                  outTcs.taxPeriodUnverified = wantFp;
                  outTcs._dbg = (outTcs._dbg || "") + " | period filter unavailable";
                  outTcs.rows = [];
                } else {
                  const filt = periodFilter(outTcs.rows, wantFp);
                  if (filt.dropped) outTcs._dbg = (outTcs._dbg || "") + " | taxPeriod dropped " + filt.dropped + "/" + (filt.kept + filt.dropped + (filt.unverified || 0));
                  if (filt.unverified) {
                    outTcs.taxPeriodUnverified = filt.want || wantFp;
                    outTcs._dbg = (outTcs._dbg || "") + " | taxPeriod unverified " + filt.unverified;
                    outTcs.rows = [];
                  } else if (filt.mismatchAll) {
                    outTcs.taxPeriodMismatch = filt.want || wantFp;
                    outTcs.rows = [];
                  } else {
                    outTcs.rows = filt.rows;
                  }
                }
                outTcs.totalGrossTaxable = outTcs.rows.reduce((s, r) => s + (r.grossTaxableAmount || 0), 0);
                outTcs.totalReturned = outTcs.rows.reduce((s, r) => s + (r.returnedValue || 0), 0);
                outTcs.totalNetValue = outTcs.rows.reduce((s, r) => s + (r.netValueSupplies || 0), 0);
                outTcs.totalTcs = outTcs.rows.reduce((s, r) => s + (r.tcsIgst || 0) + (r.tcsCgst || 0) + (r.tcsSgst || 0), 0);
                outTcs._dbg += " | mode:" + outTcs.mode + " kept:" + outTcs.rows.length;
              } catch (e) {
                // Error text JSON/payload ka snippet expose kar sakta hai; sirf generic parse state rakhein.
                outTcs._dbg = "parse-error";
                outTcs.rows = [];
                outTcs.totalGrossTaxable = 0;
                outTcs.totalReturned = 0;
                outTcs.totalNetValue = 0;
                outTcs.totalTcs = 0;
                outTcs.taxPeriodMismatch = "";
                outTcs.taxPeriodUnverified = wantFp || "requested period missing";
              }
              return outTcs;
            };
            let res2b = null;
            if (options.gstr2b) {
              res2b = await gpPhoneFetch2b(fy, monDisp, st.phoneSlot || 0, ctrl.signal, st);
              // Confirm a negative result once in a fresh dashboard on the same login.
              if (res2b.notGenerated2b && !ctrl.signal.aborted) {
                st.progressText = "GSTR-2B: portal का जवाब दोबारा जाँच रहे हैं…";
                gpRenderSerialList();
                res2b = await gpPhoneFetch2b(fy, monDisp, st.phoneSlot || 0, ctrl.signal, st);
              }
            } else {
              res2b = { ok: true, source: "phone", fy, month, gstr2b: { summary: null }, status: { gstr2b: { state: "skipped" } }, warnings: [] };
            }
            if (ctrl.signal.aborted) { const ea = new Error("Aapne cancel kiya."); ea.aborted = true; throw ea; }
            res2b.fy = res2b.fy || fy;
            res2b.month = res2b.month || month;
            res2b.status = res2b.status || {};
            if (options.tcs) {
              st.progressText = "🛍 Phone se E-Commerce / TCS la rahe hain…";
              gpRenderSerialList();
              try {
                const tcsRaw = await gpPhoneFetch2b("TCS|" + fy, monDisp, st.phoneSlot || 0, ctrl.signal);
                const parsedTcs = parseTcsFromPhone(tcsRaw, wantFp);
                const tcsParseState = parsedTcs.taxPeriodUnverified ? "period-unverified"
                  : parsedTcs.taxPeriodMismatch ? "period-mismatch"
                  : (parsedTcs.rows || []).length ? "rows-found" : "empty";
                const tcsHasAmounts = Number(parsedTcs.totalGrossTaxable || 0) > 0 || Number(parsedTcs.totalTcs || 0) > 0;
                gpPhoneDbg("TCS parse: " + tcsParseState + " period=" + wantFp + " mode=" + (parsedTcs.mode || "none")
                  + " rows=" + ((parsedTcs.rows || []).length) + " amounts=" + (tcsHasAmounts ? "yes" : "no")
                  + (parsedTcs._dbg ? " | " + parsedTcs._dbg : ""));
                res2b.ecommerceTcs = parsedTcs;
                if (parsedTcs.taxPeriodMismatch || parsedTcs.taxPeriodUnverified) {
                  // Mismatch ya period unverified — galat/andaza lagaya hua data save NAHI karna.
                  const periodUnknown = !!parsedTcs.taxPeriodUnverified;
                  const message = periodUnknown
                    ? "Portal ke TCS rows ka period verify nahi ho saka (" + wantFp + ") — galat number save NAHI kiya. Dobara try karein."
                    : "Portal ne is month (" + wantFp + ") ka TCS nahi diya — dusre period ka data dikh raha tha. Galat number save NAHI kiya. Dobara try karein.";
                  res2b.status.tcs = { state: "failed", message };
                  res2b.partial = { tcs: true, text: periodUnknown
                    ? "E-Com/TCS: requested period verify nahi ho saka — galat figure save nahi kiya, dobara try karein."
                    : "E-Com/TCS: portal ne requested period ka TCS nahi diya — galat figure save nahi kiya, dobara try karein." };
                } else {
                  res2b.status.tcs = { state: parsedTcs.rows.length ? "ok" : "empty", message: parsedTcs.rows.length ? (parsedTcs.rows.length + " ECO row mili") : "Is month koi TCS record nahi hai." };
                  if ((!parsedTcs.rows.length) && parsedTcs._dbg) {
                    res2b.partial = { tcs: false, text: "TCS 0 rows (" + parsedTcs._dbg + ")" };
                  }
                }
              } catch (te) {
                if (te && te.aborted) throw te;
                gpPhoneDbg("TCS fetch failed: code=" + gpPhoneDebugErrorCode(te));
                if (te && te.code === "login_required") throw te;
                if (!options.gstr2b) throw te;
                res2b.status.tcs = { state: "failed", message: (te && te.message) || "TCS fetch fail" };
                res2b.partial = { tcs: true, text: "E-Com/TCS fetch nahi ho paya: " + ((te && te.message) || "") };
              }
            } else {
              res2b.status.tcs = { state: "skipped", message: "Option off tha." };
            }
            return res2b;
          }
          const initial = await gpCallBridge("/api/gst/fetch-all", { sessionId: st.sessionId, fy, month, autoClose: true, options, async: true }, {
            signal: ctrl.signal, timeoutMs: 900000, retry: false,
            onRetry: (n) => { st.progressText = `⏳ Connection toota — retry ${n}…`; gpRenderSerialList(); }
          });
          if (!(initial && initial.pending)) return initial;

          // Async background job: Railway/Safari 60s idle proxy drop se bachne ke liye short polls par result lo
          if (_progPoll) { try { clearInterval(_progPoll); } catch (_) {} _progPoll = null; }
          const deadline = Date.now() + 900000;
          while (Date.now() < deadline) {
            if (ctrl.signal.aborted) { const ea = new Error("Aapne cancel kiya."); ea.aborted = true; throw ea; }
            await new Promise(r => setTimeout(r, 1200));
            if (ctrl.signal.aborted) { const ea = new Error("Aapne cancel kiya."); ea.aborted = true; throw ea; }
            const pr = await gpCallBridge("/api/gst/fetch-status?sessionId=" + encodeURIComponent(_progSid), null, {
              timeoutMs: 10000, signal: ctrl.signal,
              onRetry: (n) => { st.progressText = `⏳ Connection check — retry ${n}…`; gpRenderSerialList(); }
            });
            const msg = pr && pr.progress && pr.progress.message;
            if (msg && msg !== st.progressText) { st.progressText = msg; gpRenderSerialList(); }
            if (pr && pr.done) {
              const finalRes = pr.result;
              if (!finalRes || !finalRes.ok) {
                const ef = new Error((finalRes && finalRes.error) || "Fetch fail hua.");
                ef.data = finalRes;
                throw ef;
              }
              return finalRes;
            }
          }
          const et = new Error("Bridge ne 15 min me jawab nahi diya (timeout). Dobara try karein.");
          et.aborted = true;
          throw et;
        };
        _runFetch()
          .then(async (data) => {
            if (data.fy !== fy || String(data.month).padStart(2, "0") !== String(month).padStart(2, "0")) {
              throw new Error("Fetch ka period request se alag hai. Save roka gaya.");
            }
            st.liveRawData = null;
            st.phase = "saving";
            gpRenderSerialList();
            const saved = await gpSaveToGstDetailsSheet(c, data, wantDrive);
            st.liveRawData = data;
            st.sheetStatus = saved.label;
            if (!saved.ok) {
              st.phase = "error";
              st.note = "Local data save hua, Sheet sync nahi hua: " + saved.label;
              gpErrLogAdd(c.clientKey, st.note);
              gpToast(`⚠️ ${c.clientName}: ${st.note}`);
              return;
            }
            st.phase = "done";
            gpErrLogClear(c.clientKey);
            st.cooldownUntil = 0;
            st.partialNote = c._ref?.portalData?.partialNote || (data.partial && data.partial.text) || (data.notGenerated2b ? "Not Generated this month." : "");
            if (st.partialNote) gpToast(`✅ ${c.clientName}: jitna mila save ho gaya — ${st.partialNote}`);
            else gpToast(`✅ ${c.clientName}: data fetch hokar GST Details Sheet me save ho gaya!`);
          })
          .catch(err => {
            if (err && err.aborted) {
              st.phase = "idle";
              st.note = "";
              gpToast(`⏹ ${c.clientName}: fetch cancel ho gaya.`);
            } else {
              st.phase = "error";
              st.note = err.message;
              gpErrLogAdd(c.clientKey, err.message);
              const _needLogin = err && err.code === "login_required";
              const _bridgeDown = !!(err && (err.code === "bridge_down" || err.network));
              st.cooldownUntil = (_needLogin || _bridgeDown) ? 0 : Date.now() + 90000;
              if (_bridgeDown) gpBridgeMark(false);
              if (!_needLogin && !_bridgeDown) gpEnsureCooldownTicker();
              gpToast(_bridgeDown
                ? `☁️ ${c.clientName}: ${err.message}`
                : (_needLogin
                  ? `🔐 ${c.clientName}: ${err.message}`
                  : `❌ ${c.clientName}: ${err.message} — 90s baad dobara try karein.`));
              gpPhoneDbg("fetch failed: code=" + gpPhoneDebugErrorCode(err));
              if (_needLogin) {
                gpPhoneLoginClient("");
                // phone mode: captcha/OTP wala card khud khul jata hai (portal screen nahi)
                setTimeout(() => { try { gpLoadCaptchaForClient(c.clientKey, "FETCH"); } catch (_) {} }, 500);
              }
            }
            if (st.sessionId && st.sessionId !== "PHONE") gpCallBridge("/api/gst/logout", { sessionId: st.sessionId }).catch(() => {});
          })
          .finally(() => {
            try { clearInterval(_progPoll); } catch (_) {}
            st.progressText = "";
            st.abort = null;
            gpActiveFetches = Math.max(0, gpActiveFetches - 1);
            gpFreePhoneSlot(c.clientKey);
            gpRenderSerialList();
          });
      }

      function gpTriggerGstr1UploadInBackground(c, st) {
        const mj = c.gstin ? gpMatchedJsons.get(c.gstin) : null;
        if (!mj || !mj.jsonObj) {
          gpFreePhoneSlot(c.clientKey);
          st.phase = "error"; st.note = "Matched GSTR-1 JSON nahi mili."; gpRenderSerialList(); return;
        }
        const fy = document.getElementById("gpFySel").value;
        const month = document.getElementById("gpMonSel").value;
        const wantFp = gpGetSelectedFp();
        if (!c.gstin || String(mj.jsonObj.gstin || "").trim().toUpperCase() !== c.gstin || String(mj.jsonObj.fp || "").trim() !== wantFp) {
          gpFreePhoneSlot(c.clientKey);
          st.phase = "error";
          st.note = `JSON ka GSTIN ya period (${wantFp}) missing/mismatch hai — upload roka gaya.`;
          gpToast("⚠️ " + st.note);
          gpRenderSerialList();
          return;
        }
        const _phoneMode = gpPhoneModeNow() || st.sessionId === "PHONE";
        const ctrl = new AbortController();
        st.abort = ctrl;
        st.phase = "fetching";
        st.note = "";
        st.progressText = _phoneMode
          ? `📱 Phone se GSTR-1 JSON upload ho rahi hai (Tab ${(st.phoneSlot || 0) + 1})…`
          : "☁️ GSTR-1 JSON upload ho rahi hai…";
        gpActiveFetches++;
        gpRenderSerialList();

        mj.uploaded = false; // A previous attempt cannot confirm this one.
        const runUpload = _phoneMode
          ? gpPhoneUploadGstr1(
              fy,
              (typeof gpGetSelectedMonthDisplay === "function" ? gpGetSelectedMonthDisplay() : ""),
              mj.fileName || "GSTR1.json",
              mj.jsonObj,
              st.phoneSlot || 0,
              ctrl.signal
            )
          : gpCallBridge("/api/gst/upload-gstr1", {
              sessionId: st.sessionId,
              fy, month,
              jsonContent: mj.jsonObj,
              fileName: mj.fileName
            }, { signal: ctrl.signal });

        runUpload
          .then(res => {
            const status = res?.portalStatus;
            const feedback = [status?.alertText, ...(status?.latestRow || [])].join(" ");
            mj.uploaded = res?.verified === true && !/\b(errors?|failed|rejected|invalid|not\s+(?:uploaded|accepted|processed|successful)|unsuccessful|queued|pending|processing|in\s+progress)\b/i.test(feedback);
            if (!mj.uploaded) {
              st.phase = "error";
              st.pendingAction = "FETCH";
              st.progressText = "";
              st.note = "GSTR-1 upload confirm nahi hua. Dobara bhejne se pehle GST Portal par status check karein.";
              gpToast(`⚠️ ${c.clientName}: ${st.note}`);
              return;
            }
            st.phase = "done";
            st.pendingAction = "FETCH";
            st.progressText = "";
            gpToast(`🎉 ${c.clientName}: ${(res && res.message) || "GSTR-1 JSON upload ho gaya!"}`);
          })
          .catch(err => {
            if (err && err.aborted) {
              st.phase = "idle";
              st.progressText = "";
              st.note = "";
              gpToast(`⏹ ${c.clientName}: GSTR-1 upload cancel ho gaya.`);
            } else {
              st.phase = "error";
              st.progressText = "";
              st.note = "GSTR-1 Upload: " + err.message;
              gpErrLogAdd(c.clientKey, st.note);
              gpToast(`❌ ${c.clientName} GSTR-1 Upload: ${err.message}`);
            }
          })
          .finally(() => {
            st.abort = null;
            if (_phoneMode) {
              gpFreePhoneSlot(c.clientKey);
            } else if (st.sessionId) {
              gpCallBridge("/api/gst/logout", { sessionId: st.sessionId }).catch(() => {});
            }
            st.sessionId = null;
            gpActiveFetches = Math.max(0, gpActiveFetches - 1);
            gpUpdateFolderBanner();
            gpRenderSerialList();
          });
      }

      function gpUpdateFolderBanner() {
        const banner = document.getElementById("gpFolderBanner");
        const title = document.getElementById("gpFolderBannerTitle");
        const sub = document.getElementById("gpFolderBannerSub");
        const mPill = document.getElementById("gpFolderMatchedPill");
        const mmPill = document.getElementById("gpFolderMismatchPill");
        const total = gpMatchedJsons.size;
        if (banner) banner.classList.toggle("hidden", total === 0);
        if (!total) return;
        const wantFp = gpGetSelectedFp();
        let ready = 0, mismatch = 0, done = 0;
        gpMatchedJsons.forEach(mj => {
          if (mj.uploaded) done++;
          else if (mj.fp === wantFp) ready++;
          else mismatch++;
        });
        if (title) title.textContent = `📂 ${total} GSTR-1 JSON Auto-Matched (Period ${wantFp})`;
        if (sub) sub.textContent = done > 0
          ? `${done} uploaded, ${ready} baaki hain — har matched client ke aage purple '📤 Upload' dabayein.`
          : "Har matched client ke aage purple '📤 Upload' button aa gaya hai — bas Captcha dalein.";
        if (mPill) mPill.textContent = `✓ ${ready} Ready` + (done ? ` • ${done} Done` : "");
        if (mmPill) { mmPill.textContent = `⚠ ${mismatch} Wrong Month`; mmPill.classList.toggle("hidden", mismatch === 0); }
      }

      // ===== Drive "json" folder: list + select (file chooser bilkul nahi) =====
      let gpSavedJsonLoading = false;
      function gpApplyGstr1JsonObject(name, obj, silent) {
        const byGstin = new Map();
        gpGetAppClients().forEach(c => { if (c.gstin) byGstin.set(c.gstin, c); });
        const gstin = String(obj.gstin || "").trim().toUpperCase();
        if (!gstin || !byGstin.has(gstin)) {
          if (!silent) gpToast(`⚠️ ${name}: is GSTIN ka client list me nahi mila (${gstin || "GSTIN missing"})`);
          return false;
        }
        const fp = String(obj.fp || "").trim();
        const invCount = (Array.isArray(obj.exp) ? obj.exp.reduce((a, g) => a + ((g.inv || []).length), 0) : 0)
          + (Array.isArray(obj.b2b) ? obj.b2b.reduce((a, g) => a + ((g.inv || []).length), 0) : 0)
          + (Array.isArray(obj.b2cs) ? obj.b2cs.length : 0);
        const wantFp = gpGetSelectedFp();
        gpMatchedJsons.set(gstin, { fileName: name, fp, invCount, jsonObj: obj, uploaded: false });
        gpUpdateFolderBanner();
        gpRenderSerialList();
        if (!silent) gpToast(`☁️ ${name} load ho gayi (${invCount} inv)` + (fp && fp !== wantFp ? ` — ⚠️ JSON ka month ${fp} hai, selected ${wantFp}` : ""));
        return true;
      }

      async function gpRefreshSavedJsonList(autoLoadLatest) {
        const sel = document.getElementById("gpSavedJsonSel");
        if (!sel || gpSavedJsonLoading) return;
        gpSavedJsonLoading = true;
        const prev = sel.value;
        sel.innerHTML = '<option value="">⏳ json folder load ho raha hai…</option>';
        try {
          const res = await postVerifiedToAppsScript({ action: "listGstr1Json" });
          if (!res.ok) {
            sel.innerHTML = `<option value="">⚠️ ${gpEsc(res.message || "Drive list fail")}</option>`;
            gpToast("❌ Drive 'json' folder list fail: " + (res.message || "") + " — Settings → 📋 Copy Code se naya Apps Script paste karein.");
            return;
          }
          const files = (res.data && Array.isArray(res.data.files)) ? res.data.files : [];
          if (!files.length) {
            sel.innerHTML = '<option value="">(json folder khaali — JSON page se “Drive me Save” karein)</option>';
            return;
          }
          sel.innerHTML = `<option value="">☁️ json folder (${files.length}) — file chunein</option>` + files.map(f =>
            `<option value="${gpEsc(f.id)}" data-name="${gpEsc(f.name)}">${gpEsc(f.name)}${f.updated ? " • " + gpEsc(f.updated) : ""}</option>`).join("");
          if (prev) sel.value = prev;
          if (autoLoadLatest && files.length) { sel.value = files[0].id; await gpLoadSavedJsonById(files[0].id); }
        } finally {
          gpSavedJsonLoading = false;
        }
      }

      window.gpRefreshSavedJsonList = gpRefreshSavedJsonList;

      async function gpLoadAllSavedJson() {
        const sel = document.getElementById("gpSavedJsonSel");
        if (!sel) return;
        const opts = Array.from(sel.options).filter(o => o.value);
        if (!opts.length) return gpToast("⚠️ json folder khaali hai — pehle JSON page se “Drive me Save” karein.");
        gpToast(`⏳ ${opts.length} JSON Drive se load ho rahi hain…`);
        const wantFp = gpGetSelectedFp();
        let ok = 0, mismatch = 0, skipped = 0;
        const matchedGstins = new Set();
        for (const o of opts) {
          try {
            const res = await postVerifiedToAppsScript({ action: "readGstr1Json", id: o.value });
            if (!res.ok) { skipped++; continue; }
            const obj = JSON.parse(String((res.data && res.data.text) || "{}"));
            const gstin = String(obj.gstin || "").trim().toUpperCase();
            if (String(obj.fp || "").trim() !== wantFp) { mismatch++; continue; }
            if (!gstin || matchedGstins.has(gstin)) { skipped++; continue; }
            if (gpApplyGstr1JsonObject((res.data && res.data.name) || o.textContent, obj, true)) {
              matchedGstins.add(gstin);
              ok++;
            } else skipped++;
          } catch (_) { skipped++; }
        }
        gpUpdateFolderBanner();
        gpRenderSerialList();
        gpToast(`☁️ ${ok} JSON selected period (${wantFp}) match hui${mismatch ? ` • ${mismatch} dusre period ki skip` : ""}${skipped ? ` • ${skipped} unmatched/invalid` : ""}.`);
      }

      async function gpLoadSavedJsonById(id) {
        if (!id) return;
        const sel = document.getElementById("gpSavedJsonSel");
        const opt = sel ? Array.from(sel.options).find(o => o.value === id) : null;
        const nm = opt ? (opt.getAttribute("data-name") || opt.textContent) : "GSTR-1 JSON";
        gpToast(`⏳ ${nm} Drive se aa rahi hai…`);
        const res = await postVerifiedToAppsScript({ action: "readGstr1Json", id });
        if (!res.ok) return gpToast("❌ Drive se padh nahi paye: " + (res.message || ""));
        try {
          const obj = JSON.parse(String((res.data && res.data.text) || "{}"));
          gpApplyGstr1JsonObject((res.data && res.data.name) || nm, obj);
        } catch (e) {
          gpToast("❌ JSON parse fail: " + e.message);
        }
      }

      async function gpHandleGstr1Files(fileList) {
        const files = Array.from(fileList || []).filter(f => f.name.toLowerCase().endsWith(".json"));
        if (!files.length) return gpToast("⚠️ Koi .json file nahi mili.");
        const appClients = gpGetAppClients();
        const byGstin = new Map();
        appClients.forEach(c => { if (c.gstin) byGstin.set(c.gstin, c); });
        const wantFp = gpGetSelectedFp();
        let matched = 0, mismatch = 0, skipped = 0;

        for (const f of files) {
          try {
            const obj = JSON.parse(await f.text());
            const gstin = String(obj.gstin || "").trim().toUpperCase();
            if (!gstin || !byGstin.has(gstin)) { skipped++; continue; }
            const fp = String(obj.fp || "").trim();
            const invCount = (Array.isArray(obj.exp) ? obj.exp.reduce((a, g) => a + (g.inv?.length || 0), 0) : 0)
              + (Array.isArray(obj.b2b) ? obj.b2b.reduce((a, g) => a + (g.inv?.length || 0), 0) : 0)
              + (Array.isArray(obj.b2cs) ? obj.b2cs.length : 0);
            if (fp !== wantFp) mismatch++; else matched++;
            gpMatchedJsons.set(gstin, { fileName: f.name, fp, invCount, jsonObj: obj, uploaded: false });
          } catch (_) { skipped++; }
        }
        gpUpdateFolderBanner();
        gpRenderSerialList();
        gpToast(`📂 ${matched} GSTR-1 JSON auto-match ho gayi!` + (mismatch ? ` (${mismatch} wrong month)` : "") + (skipped ? ` (${skipped} unmatched)` : ""));
      }

      function gpAutoOpenNextSerialCaptcha(currentKey, actionMode) {
        if (gpBotStopped) return;
        if (!document.getElementById("gpAutoNextChk")?.checked) return;
        const visible = gpGetFilteredClients();
        if (visible.length <= 1) return;
        const idx = visible.findIndex(x => x.clientKey === currentKey);
        if (idx < 0) return;
        const wantFp = gpGetSelectedFp();
        for (let i = idx + 1; i < visible.length; i++) {
          const nxt = visible[i];
          const nst = gpGetState(nxt.clientKey);
          if (!(nxt.portalId && nxt.rawPassword && nst.phase === "idle")) continue;
          if (actionMode === "UPLOAD") {
            const mj = nxt.gstin ? gpMatchedJsons.get(nxt.gstin) : null;
            if (!mj || mj.uploaded || (mj.fp !== wantFp)) continue;
          }
          const isCloud = !gpGetBridgeUrl().includes("localhost") && !gpGetBridgeUrl().includes("127.0.0.1");
          // 📱 Phone mode: Multi-Profile par 5 parallel isolated tabs!
          const isPhone = (typeof gpPhoneModeNow === "function") && gpPhoneModeNow();
          const maxPar = isPhone ? gpPhoneMaxSlots() : 2;
          if ((isPhone || isCloud) && gpActiveFetches >= maxPar) {
            const waitSlot = () => {
              if (gpBotStopped) return;
              if (gpActiveFetches < maxPar) gpLoadCaptchaForClient(nxt.clientKey, actionMode || "FETCH");
              else setTimeout(waitSlot, 1200);
            };
            setTimeout(waitSlot, 1200);
          } else {
            gpLoadCaptchaForClient(nxt.clientKey, actionMode || "FETCH");
          }
          break;
        }
      }

      async function gpSubmitCaptchaForClient(clientKey) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        if (!c) return;
        const st = gpGetState(clientKey);
        if (st._submittingCap) return;
        const inp = document.querySelector(`#pagePortalMain .gp-cap-inp[data-k="${CSS.escape(clientKey)}"]`);
        const cap = (inp?.value || st._capDraft || "").trim();
        if (!cap) return gpToast("⚠️ Captcha dalein.");
        st._submittingCap = true;
        st._capDraft = cap;
        const btn = document.querySelector(`#pagePortalMain .gp-cap-submit-btn[data-k="${CSS.escape(clientKey)}"]`);
        // Hold iPadOS WKWebView input focus synchronously BEFORE disabling the old captcha input!
        gpHoldKbFocus();
        if (btn) { btn.disabled = true; btn.textContent = "⏳"; }
        if (inp) inp.disabled = true;

        try {
          const pwRes = await gpResolvePassword(c);
          if (!pwRes.ok || !pwRes.pw || pwRes.pw.startsWith("enc:")) {
            return gpToast("⚠️ Password encrypted hai ya decrypt nahi hua — ✏️ se plain password save karein.");
          }

          if (gpPhoneModeNow() && gpPhoneLoginAvailable()) {
            // 📱 Phone mode: captcha chhupe WebView ke login page me jata hai (cloud ki zaroorat nahi)
            try {
              const pres = await gpPhoneLoginCaptcha(cap, st.phoneSlot || 0, st);
              st._capDraft = "";
              if (pres && pres.otpRequired) {
                st.phase = "otp";
                gpRenderSerialList(clientKey);
              } else if (st.pendingAction === "UPLOAD") {
                st.phase = "idle";
                st.note = "";
                gpRenderSerialList();
                gpTriggerGstr1UploadInBackground(c, st);
                gpAutoOpenNextSerialCaptcha(clientKey, "UPLOAD");
              } else {
                st.phase = "idle";
                st.note = "";
                gpRenderSerialList();
                gpTriggerFetchInBackground(c, st);
                gpAutoOpenNextSerialCaptcha(clientKey, "FETCH");
              }
            } catch (e) {
              st._capDraft = "";
              if (e && e.data && e.data.captchaBase64) {
                st.captchaBase64 = e.data.captchaBase64;
                st.phase = "captcha";
                st.note = "";
              } else {
                gpFreePhoneSlot(clientKey);
                st.phase = "error";
                st.note = e.message;
                gpErrLogAdd(clientKey, e.message);
              }
              gpRenderSerialList(clientKey);
              gpToast("❌ " + e.message);
            }
            return;
          }

          try {
            const res = await gpCallBridge("/api/gst/submit-login", {
              sessionId: st.sessionId,
              username: String(c.portalId || "").trim(),
              password: String(pwRes.pw || "").trim(),
              captcha: cap
            });
            st._capDraft = "";
            if (res.status === "otp_required") {
              st.phase = "otp";
              gpRenderSerialList();
            } else if (st.pendingAction === "UPLOAD") {
              gpTriggerGstr1UploadInBackground(c, st);
              gpAutoOpenNextSerialCaptcha(clientKey, "UPLOAD");
            } else {
              gpTriggerFetchInBackground(c, st);
              gpAutoOpenNextSerialCaptcha(clientKey, "FETCH");
            }
          } catch (e) {
            st._capDraft = "";
            if (e.data?.captchaBase64) {
              st.captchaBase64 = e.data.captchaBase64;
              st.phase = "captcha";
              gpRenderSerialList(clientKey);
            } else {
              st.note = e.message;
              gpRenderSerialList();
            }
            gpToast("❌ " + e.message);
          }
        } finally {
          st._submittingCap = false;
          const bNow = document.querySelector(`#pagePortalMain .gp-cap-submit-btn[data-k="${CSS.escape(clientKey)}"]`);
          if (bNow) { bNow.disabled = false; bNow.textContent = st.pendingAction === "UPLOAD" ? "Upload" : "Go"; }
          const iNow = document.querySelector(`#pagePortalMain .gp-cap-inp[data-k="${CSS.escape(clientKey)}"]`);
          if (iNow) iNow.disabled = false;
        }
      }

      async function gpSubmitOtpForClient(clientKey) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        if (!c) return;
        const st = gpGetState(clientKey);
        if (st._submittingOtp) return;
        const inp = document.querySelector(`#pagePortalMain .gp-otp-inp[data-k="${CSS.escape(clientKey)}"]`);
        const otp = (inp?.value || "").trim();
        if (!otp) return gpToast("⚠️ OTP dalein.");
        st._submittingOtp = true;
        const btn = document.querySelector(`#pagePortalMain .gp-otp-submit-btn[data-k="${CSS.escape(clientKey)}"]`);
        if (btn) { btn.disabled = true; btn.textContent = "⏳"; }

        try {
          if (gpPhoneModeNow() && gpPhoneLoginAvailable()) {
            try {
              await gpPhoneLoginOtp(otp, st.phoneSlot || 0, st);
              st.phase = "idle";
              st.note = "";
              gpRenderSerialList();
              if (st.pendingAction === "UPLOAD") {
                gpTriggerGstr1UploadInBackground(c, st);
                gpAutoOpenNextSerialCaptcha(clientKey, "UPLOAD");
              } else {
                gpTriggerFetchInBackground(c, st);
                gpAutoOpenNextSerialCaptcha(clientKey, "FETCH");
              }
            } catch (e) {
              gpFreePhoneSlot(clientKey);
              st.phase = "error";
              st.note = e.message;
              gpRenderSerialList(clientKey);
              gpToast("❌ " + e.message);
            }
            return;
          }

          try {
            await gpCallBridge("/api/gst/submit-otp", { sessionId: st.sessionId, otp });
            if (st.pendingAction === "UPLOAD") {
              gpTriggerGstr1UploadInBackground(c, st);
              gpAutoOpenNextSerialCaptcha(clientKey, "UPLOAD");
            } else {
              gpTriggerFetchInBackground(c, st);
              gpAutoOpenNextSerialCaptcha(clientKey, "FETCH");
            }
          } catch (e) {
            gpToast("❌ " + e.message);
          }
        } finally {
          st._submittingOtp = false;
          const bNow = document.querySelector(`#pagePortalMain .gp-otp-submit-btn[data-k="${CSS.escape(clientKey)}"]`);
          if (bNow) { bNow.disabled = false; bNow.textContent = "Verify"; }
        }
      }

      async function gpManualSaveDrive(clientKey) {
        const c = gpGetAppClients().find(x => x.clientKey === clientKey);
        const st = gpGetState(clientKey);
        if (!c || !st.liveRawData) return;
        st.driveSaving = true;
        gpRenderSerialList();
        try {
          const saved = await gpSaveToGstDetailsSheet(c, st.liveRawData, true);
          st.sheetStatus = saved.label;
          if (!saved.ok) return gpToast("⚠️ Drive save nahi hua: " + saved.label);
          gpToast(saved.driveLink ? `☁️ ${c.clientName} GSTR-2B Drive folder me save ho gaya!` : "⚠️ Drive link nahi mila.");
        } catch (e) {
          gpToast("❌ Drive save error: " + e.message);
        } finally {
          st.driveSaving = false;
          gpRenderSerialList();
        }
      }

      async function gpPushAllPasswordsToGstDetails() {
        if (typeof postVerifiedToAppsScript !== "function" || !scriptUrl) {
          return gpToast("⚠️ Pehle GST Details Sheet URL (⚙️ Setup) connect karein.");
        }
        const appList = gpGetAppClients().filter(c => c.rawPassword);
        const items = [];
        let skippedEnc = 0;
        for (const c of appList) {
          const r = await gpResolvePassword(c);
          if (r.ok && r.pw && !r.pw.startsWith("enc:")) {
            items.push({ client: c.clientName, gstin: c.gstin, category: c.category, password: r.pw });
          } else {
            skippedEnc++;
          }
        }
        if (!items.length) {
          return gpToast(skippedEnc > 0
            ? "🔒 Passwords abhi encrypted hain — GST Details Sheet ya ✏️ se plain password dal dein."
            : "ℹ️ Abhi kisi client ka password saved nahi hai.");
        }
        const btn = document.getElementById("gpPushAllPwBtn");
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Syncing..."; }
        try {
          const res = await postVerifiedToAppsScript({ action: "syncAllPasswords", items });
          if (res.ok) {
            gpRenderSerialList();
            gpToast(`✅ ${items.length} plain passwords GST Details Sheet me sync ho gaye!`);
          } else {
            gpToast("❌ Password sync fail: " + (res.message || "Apps Script update karein"));
          }
        } catch (e) {
          gpToast("❌ Password sync error: " + e.message);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "🔐 Sync Passwords"; }
        }
      }

      window.renderPortalPage = function renderPortalPage() {
        gpUpdateFolderBanner();
        gpRenderSerialList();
      };

      document.querySelectorAll(".gp-cat-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          gpCategoryFilter = btn.getAttribute("data-gp-cat") || "ALL";
          document.querySelectorAll(".gp-cat-btn").forEach(b => {
            const on = b.getAttribute("data-gp-cat") === gpCategoryFilter;
            b.className = "gp-cat-btn px-2.5 py-1.5 rounded-lg transition " + (on ? "font-semibold bg-white text-slate-900 shadow-2xs" : "font-medium text-slate-600 hover:text-slate-900");
          });
          gpRenderSerialList();
        });
      });



      document.getElementById("gpExpandAllBtn")?.addEventListener("click", () => {
        const fetchedKeys = gpGetFilteredClients().filter(c => !!gpGetActivePortalData(c)).map(c => c.clientKey);
        const allOpen = fetchedKeys.length > 0 && fetchedKeys.every(k => gpExpanded.has(k));
        if (allOpen) fetchedKeys.forEach(k => { gpExpanded.delete(k); gpClearAutoHide(k); });
        else fetchedKeys.forEach(k => { gpExpanded.add(k); gpScheduleAutoHide(k); });
        const btn = document.getElementById("gpExpandAllBtn");
        if (btn) btn.textContent = allOpen ? "Expand All" : "Collapse All";
        gpRenderSerialList();
      });

      document.getElementById("gpSearchInp")?.addEventListener("input", () => gpRenderSerialList());
      document.getElementById("gpPushAllPwBtn")?.addEventListener("click", gpPushAllPasswordsToGstDetails);
      document.getElementById("gpToggleSettingsBtn")?.addEventListener("click", () => document.getElementById("gpSettingsDrawer")?.classList.toggle("hidden"));

      document.getElementById("gpCloseB2bModalBtn")?.addEventListener("click", gpCloseB2bModal);
      document.getElementById("gpCloseB2bModalFooterBtn")?.addEventListener("click", gpCloseB2bModal);
      document.getElementById("gpB2bModalOverlay")?.addEventListener("click", (e) => { if (e.target.id === "gpB2bModalOverlay") gpCloseB2bModal(); });
      document.getElementById("gpB2bSearchInp")?.addEventListener("input", gpRenderB2bModal);

      document.getElementById("gpQuickPcBtn")?.addEventListener("click", async () => {
        const pc = localStorage.getItem(K_PC) || "http://localhost:3000";
        localStorage.setItem(K_BRIDGE, pc);
        document.getElementById("gpBridgeUrlInp").value = pc;
        gpUpdateQuickButtons();
        try { await gpCallBridge("/api/gst/ping", null); gpToast("💻 PC Fast Server connected!"); } catch (e) { gpToast("⚠️ PC Server off hai (" + pc + ")"); }
      });

      document.getElementById("gpQuickCloudBtn")?.addEventListener("click", async () => {
        const cl = localStorage.getItem(K_CLOUD) || "https://cloudgst-production.up.railway.app";
        localStorage.setItem(K_BRIDGE, cl);
        document.getElementById("gpBridgeUrlInp").value = cl;
        gpUpdateQuickButtons();
        try { await gpCallBridge("/api/gst/ping", null); gpToast("☁️ Cloud Server connected!"); } catch (e) { gpToast("⏳ Cloud wake ho raha hai: " + e.message); }
      });

      document.getElementById("gpSaveSettingsBtn")?.addEventListener("click", async () => {
        const bUrl = document.getElementById("gpBridgeUrlInp").value.trim().replace(/\/+$/, "");
        const bSec = document.getElementById("gpBridgeSecInp").value.trim();
        if (bUrl) {
          localStorage.setItem(K_BRIDGE, bUrl);
          if (bUrl.includes("localhost") || bUrl.includes("127.0.0.1") || bUrl.includes("trycloudflare.com")) localStorage.setItem(K_PC, bUrl);
          else localStorage.setItem(K_CLOUD, bUrl);
        }
        if (bSec) localStorage.setItem(K_SECRET, bSec);
        gpUpdateQuickButtons();
        if (bUrl) {
          try { await gpCallBridge("/api/gst/ping", null); gpToast("✅ Bridge Server connected!"); } catch (e) { gpToast("⚠️ Bridge check: " + e.message); }
        }
      });

      document.getElementById("gpExportCsvBtn")?.addEventListener("click", () => {
        const rows = [["Sr", "Category", "Client", "GSTIN", "Period", "IGST", "CGST", "SGST", "Cess", "Suppliers", "ECom_Gross", "ECom_TCS", "ECO_Platforms", "Drive_Link", "Updated"]];
        gpGetAppClients().forEach(c => {
          const pd = gpGetActivePortalData(c) || {};
          const tcsVerified = !(pd.missing && pd.missing.tcs);
          rows.push([c.sheetSr, c.category, c.clientName, c.gstin, pd.period || "", pd.igst || 0, pd.cgst || 0, pd.sgst || 0, pd.cess || 0, pd.suppliers || 0, tcsVerified ? (pd.ecomGross || 0) : "", tcsVerified ? (pd.ecomTcs || 0) : "", tcsVerified ? (pd.ecomPlatforms || "") : "", pd.driveLink || "", pd.updatedAt || ""]);
        });
        const csv = rows.map(r => r.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        if (typeof window.cloudGstDownloadBlob === "function") {
          window.cloudGstDownloadBlob(blob, "GST_Portal_Fetched_Data.csv");
        } else {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "GST_Portal_Fetched_Data.csv";
          a.click();
        }
      });

      // ===== Android back / swipe gesture / Esc key: pehle dropdown/drawer/modal band, phir pichhla page, phir app =====
      window.cloudGstHandleBack = function () {
        try {
          const now = Date.now();
          if (window.__cgLastBackTs && (now - window.__cgLastBackTs) < 180) return true;
          window.__cgLastBackTs = now;
          // 0) Close open inline popups / menus / drawers first
          const popupIds = ["gstLoginPanel", "addClientMenu", "jsonClientSearchDropdown", "masterClientSearchDropdown", "gpSettingsDrawer"];
          for (const pid of popupIds) {
            const el = document.getElementById(pid);
            if (!el) continue;
            const hidden = el.classList.contains("hidden") || (el.style && el.style.display === "none");
            if (!hidden) {
              if (pid === "gstLoginPanel") { el.remove(); }
              else { el.classList.add("hidden"); }
              return true;
            }
          }
          // 1) sabse upar wala khula modal/popup band karo (jo bhi ho)
          const overlays = Array.prototype.slice.call(document.querySelectorAll('[id$="Overlay"]'));
          for (let i = overlays.length - 1; i >= 0; i--) {
            const el = overlays[i];
            if (el.id === "pinLockOverlay" || el.id === "deviceOtpOverlay") continue;
            const hidden = el.classList.contains("hidden") || (el.style && el.style.display === "none");
            if (!hidden) {
              el.classList.add("hidden");
              if (el.style) el.style.display = "";
              try { document.body.style.overflow = ""; } catch (_) {}
              return true;
            }
          }
          // 2) pichhla page
          if (window.__gpPageStack && window.__gpPageStack.length) {
            const prev = window.__gpPageStack.pop();
            window.__gpBackNav = true;
            switchAppPage(prev);
            return true;
          }
          // 3) kisi bhi dusre page se tracker par
          if (currentAppPage && currentAppPage !== "tracker") {
            window.__gpBackNav = true;
            switchAppPage("tracker");
            return true;
          }
          return false;
        } catch (e) {
          return false;
        }
      };

      // ===== Fingerprint app-lock toggle (sirf Android APK me) =====
      (function gpInitBioLock() {
        const row = document.getElementById("gpBioLockRow");
        const btn = document.getElementById("gpBioLockBtn");
        if (!row || !btn || !window.CloudGSTNative) return;
        row.classList.remove("hidden");            // option HAMESHA dikhega (pehle chhup jata tha)
        const paint = () => {
          let on = false, canLock = true;
          try { on = !!window.CloudGSTNative.isBioLockEnabled(); } catch (_) {}
          try { canLock = !window.CloudGSTNative.bioStatus || window.CloudGSTNative.bioStatus() !== "none"; }
          catch (_) { canLock = true; }
          btn.textContent = canLock
            ? `🔒 App lock (Face ID / Touch ID): ${on ? "ON" : "OFF"}`
            : "🔒 App lock: device me Face ID / Touch ID / Passcode set nahi hai";
          btn.className = "px-3 py-2 rounded-xl text-xs font-semibold border transition " + (!canLock
            ? "bg-amber-50 text-amber-800 border-amber-300"
            : (on ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300"));
        };
        try {
          if (!document.getElementById("gpPhoneDbgBtn")) {
            const dbg = document.createElement("button");
            dbg.id = "gpPhoneDbgBtn";
            dbg.type = "button";
            dbg.textContent = "📋 Phone mode debug copy";
            dbg.className = "px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 transition mt-2";
            dbg.addEventListener("click", () => gpPhoneDebugCopy());
            btn.insertAdjacentElement("afterend", dbg);
          }
        } catch (_) { }
        window.__gpPaintBioLock = paint;
        paint();
        btn.addEventListener("click", () => {
          if (typeof window.gpToggleNativeBio === "function") { window.gpToggleNativeBio(); return; }
          let on = false;
          try { on = !!window.CloudGSTNative.isBioLockEnabled(); } catch (_) {}
          try { window.CloudGSTNative.setBioLock(!on); } catch (_) {}
          setTimeout(paint, 400);
        });
      })();

      // ===== Data source: 📱 Phone (bina cloud) / ☁️ Cloud — header me switch =====
      const GP_SRC_KEY = "gst_data_source_v1";
      const GP_PHONE_CLIENT_KEY = "gst_phone_login_client_v1";
      function gpPhoneAvailable() {
        try { return !!(window.CloudGSTNative && CloudGSTNative.phoneFetch2b); } catch (_) { return false; }
      }
      // Phone-Only mode: Cloud mode hata diya gaya hai, hamesha phone mode active rahega
      try { localStorage.setItem("gst_data_source_v1", "phone"); } catch (_) {}
      function gpDataSource() {
        return "phone";
      }
      // 📱 Phone-mode debug log (ek tap me copy karke bhej sakte hain)
      const GP_DBG_KEY = "gst_phone_debug_v2";
      try { localStorage.removeItem("gst_phone_debug_v1"); } catch (_) { }
      function gpPhoneDebugErrorCode(error) {
        const code = String(error && error.code || "").toLowerCase();
        return /^[a-z][a-z0-9_-]{0,39}$/.test(code) ? code : "unknown";
      }
      function gpPhoneDebugStage(stage) {
        return String(stage || "-").split(":").slice(0, 2).join(":").replace(/\b[0-9]{2}[A-Z0-9]{13}\b/gi, "[GSTIN]").slice(0, 80);
      }
      function gpPhoneDbg(msg) {
        try {
          const safeMsg = String(msg)
            .replace(/\b[0-9]{2}[A-Z0-9]{13}\b/gi, "[GSTIN]")
            .replace(/(captchaBase64\s*[:=]\s*["']?)[A-Za-z0-9+/=_-]{16,}["']?/gi, "$1[redacted]")
            .slice(0, 300);
          const line = new Date().toLocaleTimeString("en-IN") + " • " + safeMsg;
          const arr = JSON.parse(localStorage.getItem(GP_DBG_KEY) || "[]");
          arr.push(line);
          while (arr.length > 60) arr.shift();
          localStorage.setItem(GP_DBG_KEY, JSON.stringify(arr));
        } catch (_) { }
      }
      function gpPhoneDebugText() {
        let base = "";
        try {
          base = "app " + (window.CloudGSTNative && CloudGSTNative.appVersion ? CloudGSTNative.appVersion() : "web")
            + " | source: " + gpDataSource()
            + " | phone api: " + (gpPhoneAvailable() ? "yes" : "no")
            + " | login api: " + (gpPhoneLoginAvailable() ? "yes" : "no");
          base += "\nstage: " + gpPhoneDebugStage(window.CloudGSTNative.phoneStage ? window.CloudGSTNative.phoneStage() : "-");
        } catch (_) { }
        let lines = [];
        try { lines = JSON.parse(localStorage.getItem(GP_DBG_KEY) || "[]"); } catch (_) { }
        return "CloudGST phone-mode debug\n" + base + "\n---\n" + (lines.join("\n") || "(koi entry nahi)");
      }
      async function gpPhoneDebugCopy() {
        const txt = gpPhoneDebugText();
        try {
          if (window.CloudGSTNative && CloudGSTNative.shareText) { CloudGSTNative.shareText(txt, "Phone mode debug"); return; }
        } catch (_) { }
        try { await navigator.clipboard.writeText(txt); gpToast("📋 Debug copy ho gaya"); }
        catch (_) { gpToast("Debug: " + txt.slice(0, 200)); }
      }
      window.gpPhoneDebugCopy = gpPhoneDebugCopy;
      window.__gpPhoneDebugText = gpPhoneDebugText;
      function gpSetDataSource() {
        try { localStorage.setItem(GP_SRC_KEY, "phone"); } catch (_) {}
        if (window.__gpPaintSrcSwitch) window.__gpPaintSrcSwitch();
        gpToast("📱 Phone Mode active — saara fetch phone ke andar chhup kar hota hai");
      }
      function gpPhoneModeNow() { return gpDataSource() === "phone" && gpPhoneAvailable(); }
      function gpPhoneLoginClient(v) {
        try {
          if (v === undefined) return String(localStorage.getItem(GP_PHONE_CLIENT_KEY) || "");
          if (v) localStorage.setItem(GP_PHONE_CLIENT_KEY, String(v));
          else localStorage.removeItem(GP_PHONE_CLIENT_KEY);
        } catch (_) { }
        return "";
      }
      // debug/test hook (app ke andar bhi kaam aata hai)
      window.__gpGetSrc = gpDataSource;
      window.__gpSetSrc = gpSetDataSource;
      window.__gpPhoneMode = gpPhoneModeNow;
      window.__gpPhoneFetch = (fy, mon) => gpPhoneFetch2b(fy, mon);
      window.__gpPhoneLoginStart = (c, pw) => gpPhoneLoginStart(c, pw);
      window.__gpPhoneLoginCaptcha = (cap) => gpPhoneLoginCaptcha(cap);
      window.__gpPhoneLoginOtp = (otp) => gpPhoneLoginOtp(otp);
      window.__gpPhoneLoginAvailable = gpPhoneLoginAvailable;

      // ===== 5-Tab Parallel Multi-Profile Slot Pool =====
      function gpPhoneMaxSlots() {
        try {
          if (window.CloudGSTNative && CloudGSTNative.phoneMaxParallel) {
            return Math.max(1, Math.min(5, Number(CloudGSTNative.phoneMaxParallel()) || 1));
          }
        } catch (_) {}
        return 1;
      }
      const gpSlotOwners = new Map(); // slotIdx -> clientKey
      function gpAllocPhoneSlot(clientKey) {
        const maxS = gpPhoneMaxSlots();
        for (const [s, k] of gpSlotOwners.entries()) {
          if (k === clientKey) return s;
        }
        for (let s = 0; s < maxS; s++) {
          if (!gpSlotOwners.has(s)) {
            gpSlotOwners.set(s, clientKey);
            return s;
          }
        }
        return -1;
      }
      function gpFreePhoneSlot(clientKey) {
        for (const [s, k] of Array.from(gpSlotOwners.entries())) {
          if (k === clientKey) gpSlotOwners.delete(s);
        }
      }
      function gpPhoneLoginAvailable() {
        try { return !!(window.CloudGSTNative && CloudGSTNative.phoneLoginStart); } catch (_) { return false; }
      }
      let gpPhoneLoginId = "";
      const gpPhonePending = {};
      window.gpPhoneFetchReady = function (id) {
        const p = gpPhonePending[id];
        if (!p || !window.CloudGSTNative) return;
        try {
          let out = "", off = 0, guard = 0;
          while (guard++ < 80) {
            const ch = String(window.CloudGSTNative.phoneFetchChunk(String(id), off, 300000) || "");
            if (!ch) break;
            out += ch;
            off += ch.length;
          }
          delete gpPhonePending[id];
          const data = out ? JSON.parse(out) : { ok: false, error: "Phone mode: jawab khali aaya." };
          if (data && data.ok === false) {
            const e = new Error(data.error || "Phone mode fail");
            e.code = data.code || "";
            e.data = data;
            p.reject(e);
          } else {
            p.resolve(data);
          }
        } catch (e) {
          delete gpPhonePending[id];
          p.reject(new Error("Phone mode ka jawab padh nahi paye: " + (e.message || e)));
        }
      };
      // Native se jawab POLL karke lo (push miss ho jaye to bhi jawab milta hai) — stage bhi dikhta hai
      function gpNativePoll(id, label, timeoutMs, onStage, signal) {
        return new Promise((resolve, reject) => {
          const started = Date.now();
          let lastStage = "";
          let settled = false;
          const finish = (fn, arg) => {
            if (settled) return;
            settled = true;
            clearInterval(timer);
            if (signal && onAbort) {
              try { signal.removeEventListener("abort", onAbort); } catch (_) {}
            }
            try { if (window.CloudGSTNative && CloudGSTNative.clearPhonePayload) CloudGSTNative.clearPhonePayload(String(id)); } catch (_) {}
            fn(arg);
          };
          const onAbort = () => {
            const ea = new Error("Aapne cancel kiya.");
            ea.aborted = true; ea.code = "cancelled";
            finish(reject, ea);
          };
          const tick = () => {
            if (settled) return;
            if (signal && signal.aborted) { onAbort(); return; }
            let raw = "";
            try { raw = String(window.CloudGSTNative.phonePayloadFor(String(id)) || ""); } catch (_) { raw = ""; }
            try { lastStage = String(window.CloudGSTNative.phoneStage() || lastStage || ""); } catch (_) { }
            try { if (onStage) onStage(lastStage); } catch (_) { }
            if (raw) {
              try {
                const data = JSON.parse(raw);
                if (data && data.ok === false) {
                  const e = new Error(data.error || (label + " fail"));
                  e.code = data.code || "native_error";
                  e.data = data;
                  finish(reject, e);
                } else finish(resolve, data);
              } catch (e) {
                finish(reject, Object.assign(new Error(label + ": jawab padh nahi paye"), {code:"invalid_reply"}));
              }
              return;
            }
            if (Date.now() - started > timeoutMs) {
              finish(reject, Object.assign(new Error(label + ": time par jawab nahi aaya"), {code:"bridge_timeout"}));
            }
          };
          const timer = setInterval(tick, 1200);
          if (signal) {
            if (signal.aborted) { onAbort(); return; }
            signal.addEventListener("abort", onAbort, { once: true });
          }
          tick();
        });
      }

      function gpPhoneLoginStart(c, pw, slot, stRef) {
        return new Promise((resolve, reject) => {
          if (!gpPhoneLoginAvailable()) return reject(new Error("Phone login is app me nahi hai."));
          const s = Number(slot) || 0;
          let id = "";
          try {
            id = String(window.CloudGSTNative.phoneLoginStartSlot
              ? window.CloudGSTNative.phoneLoginStartSlot(s, String(c.portalId || "").trim(), String(pw || ""))
              : window.CloudGSTNative.phoneLoginStart(String(c.portalId || "").trim(), String(pw || "")) || "");
          } catch (e) { id = ""; }
          if (!id) return reject(new Error("Phone login start nahi ho paya."));
          gpPhoneLoginId = id;
          if (stRef) stRef._phoneLoginId = id;
          const onStage = (stage) => { if (stage) gpPhoneDbg("T" + (s + 1) + " " + gpPhoneDebugStage(stage)); };
          gpNativePoll(id, "Phone login (Tab " + (s + 1) + ")", 320000, onStage).then(resolve, reject);
        });
      }
      function gpPhoneLoginCaptcha(cap, slot, stRef) {
        return new Promise((resolve, reject) => {
          const s = Number(slot) || 0;
          const reqId = (stRef && stRef._phoneLoginId) || gpPhoneLoginId;
          if (!reqId) return reject(new Error("Pehle phone login start karein."));
          try {
            if (window.CloudGSTNative.clearPhonePayload) window.CloudGSTNative.clearPhonePayload(reqId);
            if (window.CloudGSTNative.phoneLoginCaptchaSlot) window.CloudGSTNative.phoneLoginCaptchaSlot(s, String(cap || ""));
            else window.CloudGSTNative.phoneLoginCaptcha(String(cap || ""));
          } catch (e) { return reject(new Error("Captcha bhej nahi paye: " + (e.message || e))); }
          gpPhoneDbg("T" + (s + 1) + " captcha submit");
          gpNativePoll(reqId, "Phone login (Tab " + (s + 1) + ")", 320000).then(resolve, reject);
        });
      }
      function gpPhoneLoginOtp(otp, slot, stRef) {
        return new Promise((resolve, reject) => {
          const s = Number(slot) || 0;
          const reqId = (stRef && stRef._phoneLoginId) || gpPhoneLoginId;
          if (!reqId) return reject(new Error("Pehle phone login start karein."));
          try {
            if (window.CloudGSTNative.clearPhonePayload) window.CloudGSTNative.clearPhonePayload(reqId);
            if (window.CloudGSTNative.phoneLoginOtpSlot) window.CloudGSTNative.phoneLoginOtpSlot(s, String(otp || ""));
            else window.CloudGSTNative.phoneLoginOtp(String(otp || ""));
          } catch (e) { return reject(new Error("OTP bhej nahi paye: " + (e.message || e))); }
          gpPhoneDbg("T" + (s + 1) + " otp submit");
          gpNativePoll(reqId, "Phone login OTP (Tab " + (s + 1) + ")", 320000).then(resolve, reject);
        });
      }
      function gpPhoneFetch2b(fy, mon, slot, signal, row) {
        return new Promise((resolve, reject) => {
          if (!gpPhoneAvailable()) return reject(new Error("Phone mode sirf app me chalta hai."));
          const s = Number(slot) || 0;
          let id = "";
          try {
            id = String(window.CloudGSTNative.phoneFetch2bSlot
              ? window.CloudGSTNative.phoneFetch2bSlot(s, String(fy || ""), String(mon || ""))
              : window.CloudGSTNative.phoneFetch2b(String(fy || ""), String(mon || "")) || "");
          } catch (e) { id = ""; }
          if (!id) return reject(new Error("Phone mode start nahi ho paya — app dobara khol kar try karein."));
          gpPhoneDbg("T" + (s + 1) + " fetch start (" + fy + ")");
          const is2b = !String(fy).startsWith("TCS|");
          let previous = "";
          const steps = {
            dashboard:"Dashboard", returns:"Returns Dashboard", period:"महीना चुन रहे हैं",
            search:"Search", card:"Download खोल रहे हैं", offline:"JSON पेज",
            json:"JSON का इंतज़ार", json_wait:"पोर्टल JSON बना रहा है — इंतज़ार…", retry_json:"JSON दोबारा माँग रहे हैं", file:"फ़ाइल खोल रहे हैं", download:"डाउनलोड जारी है",
            retry_returns:"दोबारा Returns Dashboard खोल रहे हैं"
          };
          // Use only this request's known stage labels, never page text, URLs or another slot's state.
          const progress = () => {
            const step = window.CloudGSTNative.phoneFetchStageFor?.(id);
            if (step === previous || !Object.prototype.hasOwnProperty.call(steps, step)) return;
            previous = step;
            gpPhoneDbg(`T${s+1} 2B step=${step}`);
            if (row && !signal?.aborted) {
              row.progressText = 'GSTR-2B: ' + steps[step];
              gpRenderSerialList();
            }
          };
          gpNativePoll(id, "Phone mode (Tab " + (s + 1) + ")", 660000, is2b ? progress : null, signal).then((r) => {
            const result = !is2b ? 'ok' : r.notGenerated2b ? '2B unavailable' : r.gstr2b?.zipBase64 ? '2B ZIP received' : r.gstr2b?.jsonBase64 ? '2B JSON received' : '2B no file';
            gpPhoneDbg("T" + (s + 1) + " " + result); resolve(r); },
            (e) => { gpPhoneDbg("T" + (s + 1) + " fail code=" + gpPhoneDebugErrorCode(e)); reject(e); });
        });
      }

      function gpPhoneUploadAvailable() {
        try { return !!(window.CloudGSTNative && CloudGSTNative.phoneUploadGstr1Slot); } catch (_) { return false; }
      }
      function gpUtf8ToBase64(str) {
        const bytes = new TextEncoder().encode(String(str || ""));
        let bin = "";
        const CH = 32768;
        for (let i = 0; i < bytes.length; i += CH) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
        }
        return btoa(bin);
      }
      function gpPhoneUploadGstr1(fy, mon, fileName, jsonObj, slot, signal) {
        return new Promise((resolve, reject) => {
          if (!gpPhoneUploadAvailable()) {
            return reject(new Error("Phone mode GSTR-1 upload is app version me available nahi hai — naya app install karein."));
          }
          const s = Number(slot) || 0;
          let id = "";
          try {
            const b64 = gpUtf8ToBase64(JSON.stringify(jsonObj, null, 2));
            window.CloudGSTNative.phoneUploadInit(s);
            const CH = 180000;
            for (let off = 0; off < b64.length; off += CH) {
              window.CloudGSTNative.phoneUploadAppend(s, b64.slice(off, off + CH));
            }
            id = String(window.CloudGSTNative.phoneUploadGstr1Slot(s, String(fy || ""), String(mon || ""), String(fileName || "GSTR1.json")) || "");
          } catch (e) {
            return reject(new Error("Phone GSTR-1 upload start nahi ho paya: " + (e && e.message ? e.message : e)));
          }
          if (!id) return reject(new Error("Phone GSTR-1 upload start nahi ho paya — dobara try karein."));
          gpPhoneDbg("T" + (s + 1) + " gstr1 upload start (" + fy + ")");
          gpNativePoll(id, "Phone GSTR-1 Upload (Tab " + (s + 1) + ")", 200000, null, signal).then(
            (r) => { gpPhoneDbg("T" + (s + 1) + " gstr1 upload ok"); resolve(r); },
            (e) => { gpPhoneDbg("T" + (s + 1) + " gstr1 upload fail code=" + gpPhoneDebugErrorCode(e)); reject(e); }
          );
        });
      }

      // APK: sirf Phone Mode (Cloud aur PC options hide); Web App: Cloud aur PC options full available
      (function gpInitSrcSwitch() {
        // Header ka LAST element: ek hi icon chip — 💻 (PC Native) ya 📱 (Phone), bina text.
        // PIN/Lock ab headerMoreWrap dropdown me hain, isliye row wahi se milti hai.
        const moreWrap = document.getElementById("headerMoreWrap");
        const row = moreWrap && moreWrap.parentElement;
        if (!row || document.getElementById("gpSrcSwitch")) return;
        const wrap = document.createElement("div");
        wrap.id = "gpSrcSwitch";
        wrap.className = "inline-flex items-center rounded-xl overflow-hidden border border-emerald-600/60 bg-emerald-900/60 text-emerald-100 text-[11px] font-bold px-2.5 py-2";
        const isWinApp = !!(window.CloudGSTNative && typeof CloudGSTNative.appVersion === "function" && String(CloudGSTNative.appVersion() || "").indexOf("win-") === 0);
        const slots = gpPhoneMaxSlots();
        wrap.textContent = isWinApp ? "💻" : "📱";
        wrap.title = (isWinApp
          ? "100% PC Native Mode — Fetch aur GSTR-1 Upload seedha PC app se (no server needed)"
          : "100% Phone Mode — Fetch aur GSTR-1 Upload seedha phone se")
          + (slots > 1 ? " · " + slots + " parallel tabs" : "");
        row.appendChild(wrap);
        const applyApkOnlyUi = function () {
          const isApk = gpPhoneAvailable();
          wrap.classList.toggle("hidden", !isApk);
          if (!isApk) return;
          // APK me PC / Cloud buttons aur Bridge settings hata do (web app me sab intact rahega)
          try {
            const pcBtn = document.getElementById("gpQuickPcBtn");
            if (pcBtn) pcBtn.classList.add("hidden");
            const clBtn = document.getElementById("gpQuickCloudBtn");
            if (clBtn) clBtn.classList.add("hidden");
            const bb = document.getElementById("gpBridgeOfflineBanner");
            if (bb) bb.classList.add("hidden");
            const sd = document.getElementById("gpSettingsDrawer");
            if (sd) {
              Array.from(sd.children).forEach(row => {
                if (row.id !== "gpBioLockRow" && !row.querySelector("#gpBioLockBtn")) {
                  row.classList.add("hidden");
                }
              });
            }
          } catch (_) {}
        };
        window.__gpPaintSrcSwitch = applyApkOnlyUi;
        applyApkOnlyUi();
      })();

      // ===== APK: header me seedha 👆 Fingerprint button (option dhoondhna na pade) =====
      // Top header me Fingerprint ON/OFF button nahi dikhana (ab first password save par prompt puchhta hai, aur Settings drawer me toggle rahega)
      (function gpInitNativeBioHelper() {
        const native = window.CloudGSTNative;
        if (!native) return;
        const oldBtn = document.getElementById("gpNativeBioBtn");
        if (oldBtn) oldBtn.remove();
        window.gpToggleNativeBio = () => {
          const st = native.bioStatus ? String(native.bioStatus()) : (native.hasBiometric && native.hasBiometric() ? "fingerprint" : "none");
          if (st === "none") {
            if (window.showToast) showToast("⚠️ Device Settings me pehle Fingerprint / Touch ID ya Passcode set karein");
            return;
          }
          let on = false;
          try { on = !!native.isBioLockEnabled(); } catch (_) {}
          try { native.setBioLock(!on); } catch (_) {}
          setTimeout(() => { if (window.__gpPaintBioLock) window.__gpPaintBioLock(); }, 400);
        };
      })();

      document.getElementById("gpSavedJsonSel")?.addEventListener("change", (e) => {
        const id = e.target.value;
        if (id) gpLoadSavedJsonById(id);
      });
      document.getElementById("gpRefreshSavedJsonBtn")?.addEventListener("click", () => gpRefreshSavedJsonList(false));
      document.getElementById("gpHistoryChips")?.addEventListener("click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-gp-hist]") : null;
        if (!btn) return;
        e.preventDefault();
        gpSelectHistoryPeriod(btn.getAttribute("data-gp-hist") || "");
      });
      document.getElementById("gpLoadAllSavedJsonBtn")?.addEventListener("click", () => gpLoadAllSavedJson());
      document.getElementById("gpClearFolderBtn")?.addEventListener("click", () => { gpMatchedJsons.clear(); gpUpdateFolderBanner(); gpRenderSerialList(); });
      document.getElementById("gpToggleCredsModeBtn")?.addEventListener("click", () => { gpCredsMode = !gpCredsMode; gpRenderSerialList(); });
      document.getElementById("gpFySel")?.addEventListener("change", (e) => { gpExpanded.clear(); gpUpdateFolderBanner(); gpRenderSerialList(); try { e.target.blur(); } catch (_) {} });
      document.getElementById("gpMonSel")?.addEventListener("change", (e) => { gpExpanded.clear(); gpUpdateFolderBanner(); gpRenderSerialList(); try { e.target.blur(); } catch (_) {} });
      document.querySelectorAll("#gpWaDocModalOverlay .gp-wa-tpl-btn").forEach(b => b.addEventListener("click", () => {
        gpActiveWaTpl = b.getAttribute("data-gp-wa-tpl") || "etsy";
        gpUpdateWaTplUI();
      }));
      document.getElementById("gpCloseWaDocModalBtn")?.addEventListener("click", () => document.getElementById("gpWaDocModalOverlay")?.classList.add("hidden"));
      document.getElementById("gpWaDocModalOverlay")?.addEventListener("click", (e) => { if (e.target.id === "gpWaDocModalOverlay") document.getElementById("gpWaDocModalOverlay")?.classList.add("hidden"); });
      document.getElementById("gpWaDocCopyBtn")?.addEventListener("click", () => {
        gpCopyText(document.getElementById("gpWaDocMsgArea")?.value || "", "WhatsApp Message");
      });
      document.getElementById("gpWaDocSendBtn")?.addEventListener("click", () => {
        if (!gpActiveWaClient) return;
        const msg = (document.getElementById("gpWaDocMsgArea")?.value || "").trim();
        const digits = String(gpActiveWaClient.mobile || "").replace(/\D/g, "");
        if (!digits) { gpToast("⚠️ Is client ka Mobile No. saved nahi hai — ✏️ se mobile add karein."); return; }
        const phone = digits.length === 10 ? ("91" + digits) : digits;
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
        document.getElementById("gpWaDocModalOverlay")?.classList.add("hidden");
      });

      const bInp = document.getElementById("gpBridgeUrlInp");
      const sInp = document.getElementById("gpBridgeSecInp");
      if (bInp) bInp.value = gpGetBridgeUrl() || "https://cloudgst-production.up.railway.app";
      if (sInp) sInp.value = gpGetBridgeSec();
      gpUpdateQuickButtons();
      gpInitOptions();
      document.getElementById("gpBridgeTestBtn")?.addEventListener("click", async () => {
        const info = document.getElementById("gpBridgeInfo");
        if (info) info.textContent = "checking…";
        const h = await gpBridgeHealth(8000);
        if (info) {
          info.textContent = h.ok
            ? `✅ v${(h.data && h.data.version) || "?"} · ${h.ms}ms · uptime ${(h.data && h.data.uptimeSec != null) ? h.data.uptimeSec + "s" : "-"} · ${h.url}`
            : `❌ ${h.reason || "fail"} · ${h.url}`;
        }
        gpToast(h.ok ? `✅ Bridge theek (v${(h.data && h.data.version) || "?"}, ${h.ms}ms)` : `❌ Bridge: ${h.reason || "fail"} — ${h.url}`);
      });
      document.getElementById("gpBridgeRetryBtn")?.addEventListener("click", async () => {
        gpToast("🔄 Bridge dobara check kar rahe hain…");
        const up = await gpWaitBridgeUp(20000, (n, secs) => {
          const sub = document.getElementById("gpBridgeOfflineSub");
          if (sub) sub.textContent = "Check ho raha hai… (" + secs + "s)";
        });
        if (up.ok) { gpBridgeMark(true); gpToast("✅ Bridge wapas aa gaya (v" + ((up.data && up.data.version) || "?") + ") — ab Re-Fetch karein."); }
        else { gpBridgeMark(false); gpToast("❌ Bridge abhi bhi down: " + ((up.last && up.last.reason) || "no response")); }
      });
      let gpLastSpaceTriggerTs = 0;
      function gpTriggerNextFetchBySpace() {
        const now = Date.now();
        if (now - gpLastSpaceTriggerTs < 350) return false;
        const portalPage = document.getElementById("pagePortalMain");
        if (!portalPage || portalPage.classList.contains("hidden")) return false;
        if (gpCredsMode) return false;
        if (document.querySelector(".fixed.inset-0:not(.hidden)")) return false;
        const tbody = document.getElementById("gpSerialTableBody");
        if (!tbody) return false;
        const btnByKey = new Map();
        tbody.querySelectorAll(".gp-load-cap-btn").forEach((btn) => {
          if (btn.disabled) return;
          const k = btn.getAttribute("data-k");
          if (k && !btnByKey.has(k)) btnByKey.set(k, btn);
        });
        if (!btnByKey.size) {
          gpLastSpaceTriggerTs = now;
          gpToast("ℹ️ Abhi koi agla Fetch / Re-Fetch client ready nahi hai.");
          return true;
        }
        const list = gpGetFilteredClients();
        let targetBtn = null;
        if (list.length) {
          const lastIdx = gpLastFetchKey ? list.findIndex(c => c.clientKey === gpLastFetchKey) : -1;
          for (let offset = 1; offset <= list.length; offset++) {
            const c = list[(lastIdx + offset) % list.length];
            if (c && btnByKey.has(c.clientKey)) {
              targetBtn = btnByKey.get(c.clientKey);
              break;
            }
          }
        }
        if (!targetBtn) targetBtn = btnByKey.values().next().value;
        if (!targetBtn) return false;
        gpLastSpaceTriggerTs = now;
        try {
          const row = targetBtn.closest("tr") || targetBtn;
          if (row && row.scrollIntoView) row.scrollIntoView({ block: "nearest", behavior: "smooth" });
        } catch (_) {}
        targetBtn.click();
        return true;
      }

      document.addEventListener("keydown", (e) => {
        if (!e || (e.code !== "Space" && e.key !== " ")) return;
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        const portalPage = document.getElementById("pagePortalMain");
        if (!portalPage || portalPage.classList.contains("hidden")) return;
        if (gpCredsMode) return;
        if (document.querySelector(".fixed.inset-0:not(.hidden)")) return;
        const t = e.target;
        if (t && t.nodeType === 1) {
          const tag = (t.tagName || "").toUpperCase();
          if (t.isContentEditable || tag === "TEXTAREA" || tag === "SELECT") return;
          if (tag === "INPUT") {
            const isCapOrOtp = t.id === "gpKbFocusKeeper" || (t.classList && (t.classList.contains("gp-cap-inp") || t.classList.contains("gp-otp-inp")));
            if (!isCapOrOtp) {
              const ty = (t.type || "text").toLowerCase();
              if (ty !== "button" && ty !== "submit") return;
            }
          }
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        gpMarkDirectCapKey("Space");
        gpTriggerNextFetchBySpace();
      }, true);

      // ===== Global Keyboard Shortcuts (iPad / Android / PC Physical Keyboard) =====
      // Ctrl+1 Clients | Ctrl+2 Fees | Ctrl+3 Etsy Master | Ctrl+4 GSTR-1 JSON | Ctrl+5 GST Portal
      // Ctrl+S Focus active page Search | Esc Back / Close modal | Auto-capture typing into active Captcha box
      function cgFocusActiveSearch() {
        const pickVisible = (ids) => {
          for (const id of ids) {
            const el = document.getElementById(id);
            if (!el) continue;
            const ov = el.closest('[id$="Overlay"]');
            if (ov && (ov.classList.contains("hidden") || ov.style.display === "none")) continue;
            if (el.offsetParent !== null) return el;
          }
          return null;
        };
        const modalSearch = pickVisible(["shareInboxSearchInp", "gpB2bSearchInp"]);
        const pageMap = {
          tracker: "searchInput",
          fees: "feeSearchInput",
          master: "masterClientSearchInput",
          json: "jsonClientSearchInput",
          portal: "gpSearchInp"
        };
        const target = modalSearch || document.getElementById(pageMap[currentAppPage] || "searchInput");
        if (!target) return false;
        try { target.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
        try { target.focus(); target.select(); } catch (_) {}
        return true;
      }

      window.cloudGstHandleShortcut = function (cmd) {
        try {
          if (cmd === "page:1") { switchAppPage("tracker"); return true; }
          if (cmd === "page:2") { switchAppPage("fees"); return true; }
          if (cmd === "page:3") { switchAppPage("master"); return true; }
          if (cmd === "page:4") { switchAppPage("json"); return true; }
          if (cmd === "page:5") { switchAppPage("portal"); return true; }
          if (cmd === "search") { return cgFocusActiveSearch(); }
          if (cmd === "back") { return !!(window.cloudGstHandleBack && window.cloudGstHandleBack()); }
          return false;
        } catch (_) {
          return false;
        }
      };

      // ===== Persistent Focus Keeper + Bulletproof Captcha Typing Capture (iPadOS WKWebView + Android + PC) =====
      let gpLastCapFeed = { key: "", fromNative: false, ts: 0 };
      function gpMarkDirectCapKey(k) {
        if (!k) return;
        gpLastCapFeed = { key: String(k), fromNative: false, ts: Date.now() };
      }

      function gpGetActiveCaptchaInput() {
        if (window.__gpLastCapFocusKey) {
          try {
            const pref = document.querySelector(`#pagePortalMain .gp-cap-inp[data-k="${CSS.escape(window.__gpLastCapFocusKey)}"]:not([disabled]), #pagePortalMain .gp-otp-inp[data-k="${CSS.escape(window.__gpLastCapFocusKey)}"]:not([disabled])`);
            if (pref) return pref;
          } catch (_) {}
        }
        return document.querySelector("#pagePortalMain .gp-cap-inp:not([disabled]), #pagePortalMain .gp-otp-inp:not([disabled])");
      }

      function gpEnsureKbFocusKeeper() {
        let el = document.getElementById("gpKbFocusKeeper");
        if (el) return el;
        el = document.createElement("input");
        el.id = "gpKbFocusKeeper";
        el.type = "text";
        el.autocomplete = "off";
        el.setAttribute("autocorrect", "off");
        el.setAttribute("autocapitalize", "off");
        el.setAttribute("spellcheck", "false");
        el.setAttribute("aria-hidden", "true");
        el.tabIndex = -1;
        el.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;";
        el.addEventListener("input", () => {
          const val = String(el.value || "");
          el.value = "";
          if (!val) return;
          for (const ch of val) gpFeedCaptchaKey(ch, false);
        });
        el.addEventListener("keydown", (ev) => {
          const k = ev.key || "";
          if (k === "Enter") { ev.preventDefault(); gpFeedCaptchaKey("Enter", false); }
          else if (k === "Backspace") { ev.preventDefault(); gpFeedCaptchaKey("Backspace", false); }
        });
        document.body.appendChild(el);
        return el;
      }

      function gpHoldKbFocus() {
        try {
          const keeper = gpEnsureKbFocusKeeper();
          keeper.inputMode = window.__cgExtKb ? "none" : "text";
          keeper.value = "";
          keeper.focus({ preventScroll: true });
        } catch (_) {}
      }

      function gpFeedCaptchaKey(k, fromNative) {
        if (!k) return false;
        const portalPage = document.getElementById("pagePortalMain");
        if (!portalPage || portalPage.classList.contains("hidden") || gpCredsMode) return false;
        if (document.querySelector(".fixed.inset-0:not(.hidden)")) return false;

        const normKey = (k === " ") ? "Space" : k;
        const now = Date.now();
        const dedupMs = (normKey === "Space" || normKey === "Enter") ? 260 : 120;
        if (gpLastCapFeed.key === normKey && gpLastCapFeed.fromNative !== !!fromNative && (now - gpLastCapFeed.ts) < dedupMs) {
          return true;
        }

        if (normKey === "Space") {
          gpLastCapFeed = { key: "Space", fromNative: !!fromNative, ts: now };
          return gpTriggerNextFetchBySpace();
        }

        const capInp = gpGetActiveCaptchaInput();
        if (!capInp) return false;

        if (/^[a-zA-Z0-9]$/.test(normKey)) {
          gpLastCapFeed = { key: normKey, fromNative: !!fromNative, ts: now };
          capInp.value = (capInp.value || "") + normKey;
          const ck = capInp.getAttribute("data-k");
          if (ck) {
            if (capInp.classList.contains("gp-otp-inp")) gpGetState(ck)._otpDraft = capInp.value;
            else gpGetState(ck)._capDraft = capInp.value;
          }
          try { capInp.focus({ preventScroll: true }); } catch (_) { try { capInp.focus(); } catch (_2) {} }
          try { capInp.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
          return true;
        }
        if (normKey === "Backspace") {
          gpLastCapFeed = { key: "Backspace", fromNative: !!fromNative, ts: now };
          capInp.value = String(capInp.value || "").slice(0, -1);
          const ck = capInp.getAttribute("data-k");
          if (ck) {
            if (capInp.classList.contains("gp-otp-inp")) gpGetState(ck)._otpDraft = capInp.value;
            else gpGetState(ck)._capDraft = capInp.value;
          }
          try { capInp.focus({ preventScroll: true }); } catch (_) {}
          return true;
        }
        if (normKey === "Enter") {
          gpLastCapFeed = { key: "Enter", fromNative: !!fromNative, ts: now };
          const ck = capInp.getAttribute("data-k");
          if (!ck) return false;
          gpHoldKbFocus();
          if (capInp.classList.contains("gp-otp-inp")) gpSubmitOtpForClient(ck);
          else gpSubmitCaptchaForClient(ck);
          return true;
        }
        return false;
      }

      window.cloudGstHandleNativeKey = function (k) {
        try {
          const ae = document.activeElement;
          if (ae && ae.id !== "gpKbFocusKeeper") {
            const tag = (ae.tagName || "").toUpperCase();
            if (ae.isContentEditable || tag === "TEXTAREA" || tag === "SELECT") return false;
            if (tag === "INPUT") {
              const ty = (ae.type || "text").toLowerCase();
              if (!["button", "submit", "checkbox", "radio"].includes(ty)) return false;
            }
          }
          return gpFeedCaptchaKey(k, true);
        } catch (_) {
          return false;
        }
      };

      document.addEventListener("keydown", (e) => {
        if (!e) return;
        // 1) Escape -> Back / close modal, drawer, or return to previous page
        if (e.key === "Escape") {
          const handled = window.cloudGstHandleBack && window.cloudGstHandleBack();
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }

        // 2) Ctrl+1..5 -> Switch pages | Ctrl+S -> Focus current page Search input
        if (e.ctrlKey && !e.altKey) {
          const k = String(e.key || "").toLowerCase();
          if (k === "1" || k === "2" || k === "3" || k === "4" || k === "5") {
            e.preventDefault();
            e.stopPropagation();
            window.cloudGstHandleShortcut("page:" + k);
            return;
          }
          if (k === "s") {
            e.preventDefault();
            e.stopPropagation();
            window.cloudGstHandleShortcut("search");
            return;
          }
        }

        // 3) Portal page auto-capture: if a Captcha/OTP box is waiting & user starts typing on keyboard without tapping it first
        if (!e.ctrlKey && !e.altKey && !e.metaKey && currentAppPage === "portal" && !gpCredsMode) {
          if (document.querySelector(".fixed.inset-0:not(.hidden)")) return;
          const t = e.target;
          const isKeeper = t && t.id === "gpKbFocusKeeper";
          const inField = !isKeeper && t && t.nodeType === 1 && (
            t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" ||
            (t.tagName === "INPUT" && !["button", "submit", "checkbox", "radio"].includes(String(t.type || "text").toLowerCase()))
          );
          if (inField) return;
          const k = e.key || "";
          if (/^[a-zA-Z0-9]$/.test(k) || k === "Backspace" || k === "Enter") {
            if (gpFeedCaptchaKey(k, false)) {
              e.preventDefault();
              e.stopPropagation();
            }
          }
        }
      }, true);

      if (!gpPhoneAvailable()) gpBridgeHealth(6000);
      window.renderPortalPage();
    })();
