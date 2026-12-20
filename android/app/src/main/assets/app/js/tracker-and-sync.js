    const STORAGE_KEY = "gst_tracker_verified_clients_v5";
    const CLIENTS_INIT_KEY = "gst_clients_initialized_v1";
    const LAST_SYNC_AT_KEY = "gst_last_sync_at_v1";
    const LAST_SYNC_VER_KEY = "gst_last_sync_ver_v1";
    const LAST_ROV_SYNC_AT_KEY = "gst_last_rov_sync_at_v1";
    const SCRIPT_URL_KEY = "gst_tracker_apps_script_url_permanent";
    const PIN_STORAGE_KEY = "gst_tracker_pin_code_permanent";
    const SYNC_SECRET_KEY = "gst_apps_script_sync_secret_v1";
    const FEE_REV_KEY = "gst_fee_revision_v1";
    const NOTICE_LOG_STORAGE_KEY = "gst_notice_log_v1";

    function cgEsc(v) {
      return String(v === null || v === undefined ? "" : v)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }
    window.cgEsc = cgEsc;

    // ===== Client Directory: GSTIN & Portal ID swipe toggle (default hidden, choice saved) =====
    (function setupGstinColToggle() {
      const table = document.getElementById("clientDirectoryTable");
      const btn = document.getElementById("gstinColToggleBtn");
      const knob = document.getElementById("gstinColToggleKnob");
      if (!table || !btn) return;
      const K = "cd_gstin_col_v1";
      let vis = false;
      try { vis = localStorage.getItem(K) === "1"; } catch (_) {}
      const paint = () => {
        table.classList.toggle("gstin-col-off", !vis);
        btn.setAttribute("aria-checked", vis ? "true" : "false");
        btn.style.background = vis ? "#10b981" : "#cbd5e1";
        if (knob) knob.style.transform = vis ? "translateX(20px)" : "translateX(0)";
      };
      btn.addEventListener("click", () => {
        vis = !vis;
        try { localStorage.setItem(K, vis ? "1" : "0"); } catch (_) {}
        paint();
      });
      paint();
    })();

    function getLastSyncAt() { try { return Number(localStorage.getItem(LAST_SYNC_AT_KEY) || 0) || 0; } catch (e) { return 0; } }
    function setLastSyncAt(ts) { try { localStorage.setItem(LAST_SYNC_AT_KEY, String(ts || Date.now())); } catch (e) {} }
    function getLastSyncVer() { try { return String(localStorage.getItem(LAST_SYNC_VER_KEY) || "").trim(); } catch (e) { return ""; } }
    function setLastSyncVer(v) { try { if (v) localStorage.setItem(LAST_SYNC_VER_KEY, String(v)); } catch (e) {} }
    function getLastRovSyncAt() { try { return Number(localStorage.getItem(LAST_ROV_SYNC_AT_KEY) || 0) || 0; } catch (e) { return 0; } }
    function setLastRovSyncAt(ts) { try { localStorage.setItem(LAST_ROV_SYNC_AT_KEY, String(ts || Date.now())); } catch (e) {} }

    let clients = [];

    // DOM data attributes are strings, while older local/cloud records can store `sr`
    // as either a number or a string. Resolve the client consistently for every row action.
    function findClientBySr(sr) {
      const key = String(sr == null ? "" : sr).trim();
      if (!key) return null;
      return clients.find(client => String(client.sr == null ? "" : client.sr).trim() === key) || null;
    }

    let noticeLog = [];
    try {
      const savedNl = localStorage.getItem(NOTICE_LOG_STORAGE_KEY);
      if (savedNl) {
        const parsedNl = JSON.parse(savedNl);
        if (Array.isArray(parsedNl)) noticeLog = parsedNl;
      }
    } catch (e) {}
    function saveNoticeLog() {
      try { localStorage.setItem(NOTICE_LOG_STORAGE_KEY, JSON.stringify((noticeLog || []).slice(0, 150))); } catch (e) {}
    }
    let scriptUrl = "";
    let appPin = "";
    function getSyncSecret() {
      try { return String(localStorage.getItem(SYNC_SECRET_KEY) || "").trim(); } catch (e) { return ""; }
    }
    function saveSyncSecret(sec) {
      try {
        const s = String(sec || "").trim();
        if (s) localStorage.setItem(SYNC_SECRET_KEY, s);
        else localStorage.removeItem(SYNC_SECRET_KEY);
      } catch (e) {}
    }
    function withSyncSecret(payload) {
      const sec = getSyncSecret();
      return sec ? Object.assign({}, payload || {}, { syncSecret: sec }) : (payload || {});
    }
    function getLocalFeeRevision() {
      try { return Number(localStorage.getItem(FEE_REV_KEY) || 0) || 0; } catch (e) { return 0; }
    }
    function setLocalFeeRevision(rev) {
      try {
        const n = Number(rev);
        if (Number.isFinite(n) && n >= 0) localStorage.setItem(FEE_REV_KEY, String(n));
      } catch (e) {}
    }
    let searchQuery = "";
    let activeTab = "ALL";
    let activeClientType = "ALL";
    let activeDueFilter = "ALL";
    let activeRefFilter = "ALL";
    let activeStatusFilter = "ALL";
    let excludeRovFilter = false;
    let showInactive = false;
    const isInactive = c => String(c.status || "").toLowerCase() === "inactive";
    let toastTimer = null;

    function updateReferenceSuggestions() {
      const datalist = document.getElementById("referenceSuggestionsList");
      if (!datalist) return;
      const refSet = new Set();
      // Dynamically populate references from synced clients (no hardcoded personal contacts)
      clients.forEach(c => {
        const r = (c.reference || "").trim();
        if (r && r !== "-" && r !== "0") refSet.add(r);
      });
      const sorted = Array.from(refSet).sort((a, b) => a.localeCompare(b));
      datalist.innerHTML = sorted.map(r => `<option value="${cgEsc(r)}"></option>`).join("");
    }

        // Device Identity & Email OTP Verification
        // Modern WebAuthn Biometric / Fingerprint Authentication
    async function triggerBiometricAuthentication() {
      if (!bioEnrolled()) {
        showToast("🔐 Pehle is device par password se login karein — uske baad hi Fingerprint/Face chalega.");
        return;
      }
      try {
        const stored = localStorage.getItem(BIO_KEY) || getCookie(BIO_KEY);
        showToast("👆 Fingerprint / Face verify karein...");
        const cred = await navigator.credentials.get({
          publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            timeout: 60000,
            userVerification: "required",
            allowCredentials: [{ type: "public-key", id: unb64(stored), transports: ["internal"] }]
          }
        });
        if (cred && b64(cred.rawId) === stored) {
          unlockApp("🎉 Fingerprint Verified! (Client passwords dekhne ke liye app password se unlock karein)");
        }
      } catch (err) {
        showToast(err && err.name === "NotAllowedError" ? "❌ Fingerprint verify cancel/fail hua. Password dalein." : "ℹ️ Fingerprint chala nahi. Password dalein.");
      }
    }

    function getDeviceId() {
      let id = null;
      try { id = localStorage.getItem("gst_device_unique_id"); } catch (e) {}
      if (!id) id = getCookie("gst_device_unique_id");
      if (!id) {
        id = "dev_" + Math.random().toString(36).substring(2, 10) + "_" + Date.now().toString(36);
        try {
          localStorage.setItem("gst_device_unique_id", id);
          setCookie("gst_device_unique_id", id, 365);
        } catch(e) {}
      }
      return id;
    }

    function isDeviceTrusted() {
      return true; // email OTP security hata di gayi
    }

    function markDeviceTrusted() {
      try {
        localStorage.setItem("gst_device_trusted", "true");
        setCookie("gst_device_trusted", "true", 365);
      } catch(e) {}
    }

    async function sendDeviceEmailOtp() {
      if (!scriptUrl) return;
      const devId = getDeviceId();
      document.getElementById("otpModalSubtitle").textContent = "Aapke Gmail par OTP bheja ja raha hai...";
      try {
        const r = await postVerifiedToAppsScript({ action: "sendDeviceOtp", deviceId: devId });
        const d = r && r.data ? r.data : null;
        const sub = document.getElementById("otpModalSubtitle");
        if (r && r.ok && d && d.email) {
          sub.textContent = "OTP is address par bhej diya gaya hai: " + d.email + " (Spam/Promotions bhi dekhein)";
          showToast("📩 OTP bhej diya gaya!");
        } else if (r && r.ok) {
          sub.textContent = "❌ Apps Script ka purana version chal raha hai (OTP wala code nahi hai). Naya code paste karke 'New version' deploy karein.";
        } else {
          sub.textContent = "❌ OTP nahi gaya: " + ((r && r.message) || "Apps Script ne error diya") + " — Gmail permission / deploy settings check karein.";
        }
      } catch(e) {
        document.getElementById("otpModalSubtitle").textContent = "❌ Apps Script se connect nahi ho paya. Deploy me 'Who has access: Anyone' rakhein, URL /exec wala ho, aur Resend dabayein.";
      }
    }

    // ===== APK: native fingerprint lock ON hai to app ka apna password popup dobara na aaye =====
    function gpNativeBioOn() {
      try { return !!(window.CloudGSTNative && CloudGSTNative.isBioLockEnabled && CloudGSTNative.isBioLockEnabled()); } catch (_) { return false; }
    }

    // Native fingerprint verify hone ke baad app isse bulati hai -> lock screen hat jata hai
    window.cloudGstNativeUnlocked = function () {
      try {
        document.getElementById("pinLockOverlay").classList.add("hidden");
        document.getElementById("pinErrorMsg").classList.add("hidden");
        document.getElementById("pinInput").value = "";
        if (typeof showToast === "function") showToast("🔓 Face ID / Touch ID verified — app unlock ho gaya!");
      } catch (_) {}
    };

    // Client ka portal password (enc:v1:) dekhne ke liye app password chahiye hota hai
    window.gpAskAppPassword = function (subtitle) {
      try {
        const sub = document.getElementById("pinModalSubtitle");
        if (sub && subtitle) sub.textContent = subtitle;
        document.getElementById("pinInput").value = "";
        document.getElementById("pinErrorMsg").classList.add("hidden");
        document.getElementById("pinLockOverlay").classList.remove("hidden");
        setTimeout(() => { const f = document.getElementById("pinInput"); if (f) f.focus(); }, 120);
      } catch (_) {}
    };

    function checkDeviceAndAuthenticate() {
      // Fingerprint lock ON (APK) -> native lock screen hi gate hai, dobara password popup nahi
      if (gpNativeBioOn()) {
        document.getElementById("deviceOtpOverlay").classList.add("hidden");
        document.getElementById("pinLockOverlay").classList.add("hidden");
        return;
      }
      // Fresh install (na strong password, na legacy PIN): seedha strong password set karao (no hardcoded fallback PIN)
      document.getElementById("deviceOtpOverlay").classList.add("hidden");
      if (!hasStrongPw() && !appPin) {
        document.getElementById("pinLockOverlay").classList.add("hidden");
        if (typeof openPwModal === "function") openPwModal("migrate");
        return;
      }
      // Email OTP wali device-security hata di gayi hai: seedha password screen
      document.getElementById("pinInput").value = "";
      document.getElementById("pinErrorMsg").classList.add("hidden");
      document.getElementById("pinLockOverlay").classList.remove("hidden");
      setTimeout(() => { const f = document.getElementById("pinInput"); if (f) f.focus(); }, 100);
    }

    function loadClients() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved !== null) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && (parsed.length > 0 || localStorage.getItem(CLIENTS_INIT_KEY) === "1")) {
            clients = parsed;
            return;
          }
        }
      } catch (e) {}
      clients = JSON.parse(JSON.stringify(INITIAL_CLIENTS));
      saveClients();
    }

    let storageQuotaWarningShown = false;
    function safeStorageSet(key, value) {
      try {
        localStorage.setItem(key, value);
        return true;
      } catch (e) {
        // Do not evict the Etsy Master Sheet: it can contain unsynced invoices and fees.
        // The Master module persists its own fallback in IndexedDB; warn if another critical
        // local record (clients/auth/settings) cannot be stored at all.
        if (!storageQuotaWarningShown && typeof showToast === "function") {
          storageQuotaWarningShown = true;
          showToast("⚠️ Device storage full — app ka local save fail hua. Master Etsy backup rakhi hai; Sheets sync karein aur device storage free karein.");
        }
        return false;
      }
    }

    function saveClients() {
      safeStorageSet(CLIENTS_INIT_KEY, "1");
      safeStorageSet(STORAGE_KEY, JSON.stringify(clients));
      if (typeof scheduleEncryptClientPasswords === "function") scheduleEncryptClientPasswords();
    }

    function setCookie(name, value, days) {
      try {
        const d = new Date();
        d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
        document.cookie = `${name}=${encodeURIComponent(value)};expires=${d.toUTCString()};path=/;SameSite=Lax`;
      } catch(e) {}
    }

    function getCookie(name) {
      try {
        const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return match ? decodeURIComponent(match[2]) : null;
      } catch(e) { return null; }
    }

    function loadScriptUrl() {
      try {
        const saved = localStorage.getItem(SCRIPT_URL_KEY) ||
                      localStorage.getItem("gst_permanent_sync_url") ||
                      localStorage.getItem("gst_tracker_apps_script_url_v1") ||
                      localStorage.getItem("gst_tracker_apps_script_url_v3") ||
                      getCookie("gst_permanent_sync_url") ||
                      sessionStorage.getItem(SCRIPT_URL_KEY);
        if (saved && saved.trim()) {
          scriptUrl = saved.trim();
          document.getElementById("scriptUrlInput").value = scriptUrl;
          const directInp = document.getElementById("directBannerScriptUrlInput");
          if (directInp) directInp.value = scriptUrl;
        }
      } catch (e) {}
      updateSyncBanner();
    }

    function savePermanentConfig(url, pin) {
      if (url) {
        scriptUrl = url.trim();
        try {
          localStorage.setItem(SCRIPT_URL_KEY, scriptUrl);
          localStorage.setItem("gst_permanent_sync_url", scriptUrl);
          localStorage.setItem("gst_tracker_apps_script_url_v1", scriptUrl);
          sessionStorage.setItem(SCRIPT_URL_KEY, scriptUrl);
          setCookie("gst_permanent_sync_url", scriptUrl, 365);
        } catch(e) {}
      }
      if (pin) {
        appPin = String(pin).trim();
        try {
          localStorage.setItem(PIN_STORAGE_KEY, appPin);
          localStorage.setItem("gst_permanent_pin", appPin);
          localStorage.setItem("gst_tracker_pin_code_v3", appPin);
          localStorage.setItem("gst_user_custom_pin_set", "true");
          setCookie("gst_permanent_pin", appPin, 365);
          setCookie("gst_user_custom_pin_set", "true", 365);
        } catch(e) {}
      }
    }

    function loadPin() {
      try {
        const saved = localStorage.getItem(PIN_STORAGE_KEY) ||
                      localStorage.getItem("gst_permanent_pin") ||
                      getCookie("gst_permanent_pin");
        if (saved && saved.length === 6 && saved !== "123456") {
          appPin = saved;
        } else {
          appPin = "";
        }
      } catch (e) {
        appPin = "";
      }
      document.getElementById("pinModalSubtitle").textContent = hasStrongPw()
        ? "Apna Strong Password dalein"
        : (appPin ? "Upgrade: pehle purana 6-digit PIN dalein, phir naya strong password banayein" : "Naya Strong Password set karein");
    }

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.remove("hidden");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.classList.add("hidden"); }, 3000);
    }

    const MON_SHORT_ARR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    function formatDdmmyyyyMon(dateObj = new Date()) {
      const d = String(dateObj.getDate()).padStart(2, "0");
      const m = MON_SHORT_ARR[dateObj.getMonth()];
      const y = dateObj.getFullYear();
      return `${d}-${m}-${y}`;
    }
    function getDefaultMonthEndPtDate(dateObj = new Date()) {
      const y = dateObj.getFullYear();
      const m = dateObj.getMonth();
      const lastDay = new Date(y, m + 1, 0).getDate();
      const day = m === 1 ? lastDay : Math.min(30, lastDay);
      return `${String(day).padStart(2, "0")}-${MON_SHORT_ARR[m]}-${y}`;
    }
    function getCurrentMonYearLabel(dateObj = new Date()) {
      return `${MON_SHORT_ARR[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
    }

    function cleanClientKeyName(n) {
      return String(n || "").replace(/\*/g, "").trim().toUpperCase();
    }
    function getClientKey(c) {
      if (!c) return "";
      const gst = String(c.gstin || "").trim().toUpperCase();
      if (gst && gst.length >= 10) return "GST:" + gst;
      const uid = String(c.uid || "").trim().toUpperCase();
      if (uid) return "UID:" + uid;
      const cat = String(c.category || "PAID CLINTS").trim().toUpperCase();
      return "NM:" + cat + ":" + cleanClientKeyName(c.client);
    }
    function findClientByReceipt(item) {
      if (!item) return null;
      const gst = String(item.gstin || "").trim().toUpperCase();
      const matches = clients.filter(c => {
        if (gst) return String(c.gstin || "").trim().toUpperCase() === gst;
        if (item.clientKey) return getClientKey(c) === item.clientKey;
        if (item.client) return cleanClientKeyName(c.client) === cleanClientKeyName(item.client);
        return item.sr != null && c.sr === item.sr;
      });
      return matches.length === 1 ? matches[0] : null;
    }

    // Delete/clear se pehle sabse confirmation lene wala common helper
    function confirmDelete(msg) {
      try { return window.confirm(msg || "Kya aap pakka ye delete karna chahte hain?\n\nYe wapas nahi aa sakta."); }
      catch (e) { return false; }
    }

    const PENDING_SYNC_QUEUE_KEY = "gst_pending_sheet_sync_v1";
    const FEE_DIRTY_KEY = "gst_fee_dirty_v1";
    const FEE_DELETED_RECEIPTS_KEY = "gst_fee_deleted_rcps_v1";
    let syncInFlight = false;
    let lastSyncHealthState = ""; // "ok" | "error" | "offline"
    let lastSyncHealthMsg = "";

    function getPendingSyncQueue() {
      try {
        const raw = localStorage.getItem(PENDING_SYNC_QUEUE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) { return []; }
    }
    function savePendingSyncQueue(arr) {
      try { localStorage.setItem(PENDING_SYNC_QUEUE_KEY, JSON.stringify(arr || [])); } catch (e) {}
    }
    function queuePendingSheetSync(action, clientObj) {
      const q = getPendingSyncQueue();
      const key = getClientKey(clientObj);
      const copy = Object.assign({}, clientObj);
      // Client password GST Details Sheet ke Password column me sync hoga
      const idx = q.findIndex(it => it.action === action && it.key === key);
      const entry = { action, key, clientObj: copy, ts: Math.max(Date.now(), idx < 0 ? 0 : Number(q[idx].ts || 0) + 1) };
      if (idx >= 0) q[idx] = entry;
      else q.push(entry);
      savePendingSyncQueue(q);
      updateSyncBanner();
    }
    function isFeeDirty() {
      try { return localStorage.getItem(FEE_DIRTY_KEY) === "1"; } catch (e) { return false; }
    }
    function setFeeDirty(flag) {
      try {
        if (flag) localStorage.setItem(FEE_DIRTY_KEY, "1");
        else localStorage.removeItem(FEE_DIRTY_KEY);
      } catch (e) {}
    }
    function getDeletedReceiptIds() {
      try {
        const raw = localStorage.getItem(FEE_DELETED_RECEIPTS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) { return []; }
    }
    function addDeletedReceiptId(rNo) {
      if (!rNo) return;
      const arr = getDeletedReceiptIds();
      if (!arr.includes(rNo)) arr.push(rNo);
      try { localStorage.setItem(FEE_DELETED_RECEIPTS_KEY, JSON.stringify(arr.slice(-200))); } catch (e) {}
    }
    function clearDeletedReceiptIds() {
      try { localStorage.removeItem(FEE_DELETED_RECEIPTS_KEY); } catch (e) {}
    }

    function setSyncHealth(state, msg = "") {
      lastSyncHealthState = state;
      lastSyncHealthMsg = msg;
      updateSyncBanner();
    }

    function updateSyncBanner() {
      const dot = document.getElementById("syncStatusDot");
      const label = document.getElementById("syncStatusLabel");
      if (!dot || !label) return;
      const pendingCount = getPendingSyncQueue().length;
      if (!scriptUrl) {
        dot.className = "w-2.5 h-2.5 rounded-full bg-amber-500";
        label.textContent = "Offline / Local Mode (Sheet se auto-sync ke liye ⚙️ Setup me URL dalein)";
      } else if (lastSyncHealthState === "error" || pendingCount > 0) {
        dot.className = "w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse";
        const pendTxt = pendingCount > 0 ? ` (${pendingCount} pending retry)` : "";
        label.textContent = `Sheet Sync Error${pendTxt}: ${lastSyncHealthMsg || "Connection check karein"}`;
      } else if (lastSyncHealthState === "offline") {
        dot.className = "w-2.5 h-2.5 rounded-full bg-amber-500";
        label.textContent = `Offline Mode: ${lastSyncHealthMsg || "Internet band hai"}`;
      } else {
        dot.className = "w-2.5 h-2.5 rounded-full bg-emerald-500";
        label.textContent = "Google Sheet 2-Way Sync Active (Connected)";
      }
    }

    async function postVerifiedToAppsScript(payload) {
      if (!scriptUrl) {
        return { ok: false, noUrl: true, message: "Sheet Sync URL set nahi hai" };
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return { ok: false, offline: true, message: "Internet band hai" };
      }
      const res = await fetch(scriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(withSyncSecret(payload))
      });
      const text = await res.text();
      if (!res.ok) {
        return { ok: false, message: `HTTP ${res.status}` };
      }
      if (text.includes("accounts.google.com") || text.includes("ServiceLogin")) {
        return { ok: false, message: "Apps Script Deploy me 'Who has access: Anyone' karein" };
      }
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (e) {}
      if (!parsed || parsed.status !== "ok") {
        return { ok: false, message: (parsed && parsed.message) || "Apps Script ne valid ok response nahi diya" };
      }
      if (parsed.dataVer) {
        setLastSyncVer(parsed.dataVer);
        setLastSyncAt(Date.now());
      }
      return { ok: true, data: parsed };
    }

    // Serialize edits and background retries per client. A stale flush snapshot
    // must never be sent after a newer successful save, even with a slow network.
    const clientWrites = new Map();
    function pushClientToSheet(action, clientObj, opts = {}) {
      const key = getClientKey(clientObj);
      const snapshot = { ...clientObj };
      const previous = clientWrites.get(key) || Promise.resolve();
      const task = previous.catch(() => {}).then(async () => {
        const matches = it => it.key === key && it.action === action;
        const pending = getPendingSyncQueue().find(matches);
        if (opts.retry && (!pending || pending.ts !== opts.retry.ts)) return { ok: false, stale: true };
        const result = await sendClientToSheet(action, snapshot, opts);
        if (result.ok && pending) {
          savePendingSyncQueue(getPendingSyncQueue().filter(it => !matches(it) || it.ts !== pending.ts));
          updateSyncBanner();
        }
        return result;
      }).finally(() => { if (clientWrites.get(key) === task) clientWrites.delete(key); });
      clientWrites.set(key, task);
      return task;
    }

    async function sendClientToSheet(action, clientObj, opts) {
      if (!scriptUrl) {
        setSyncHealth("offline", "Sheet Sync URL nahi mila");
        if (!opts.silent) showToast("⚠️ Sirf browser me save hua — Sheet Sync URL set nahi hai!");
        return { ok: false, noUrl: true, message: "Sync URL missing" };
      }
      const payload = Object.assign({ action: action }, clientObj);
      // LocalStorage me encrypted password (enc:v1: / enc:d1:) ko sirf HTTPS Sheet sync ke liye decrypt karein
      if (payload.password && typeof isEnc === "function" && isEnc(payload.password) && typeof decPw === "function") {
        try {
          const dec = await decPw(payload.password);
          if (dec !== null) payload.password = dec;
          else delete payload.password; // Locked state me Sheet password overwrite mat karo
        } catch (_) { delete payload.password; }
      }
      // Client password GST Details Sheet ke alag Password column me sync hota hai
      try {
        const res = await postVerifiedToAppsScript(payload);
        if (!res.ok) {
          if (!opts.skipQueue) queuePendingSheetSync(action, clientObj);
          setSyncHealth(res.offline ? "offline" : "error", res.message);
          if (!opts.silent) {
            showToast(`❌ Sheet Sync FAIL (${res.message}) — Sirf browser me save hua!`);
          }
          return res;
        }
        setSyncHealth("ok");
        return res;
      } catch (err) {
        const msg = (err && err.message) ? err.message : "Network error";
        if (!opts.skipQueue) queuePendingSheetSync(action, clientObj);
        setSyncHealth("error", msg);
        if (!opts.silent) {
          showToast(`❌ Sheet Sync FAIL (${msg}) — Sirf browser me save hua!`);
        }
        return { ok: false, message: msg };
      }
    }

    let feePushSeq = 0;
    function removeDeletedReceiptIds(ids) {
      if (!Array.isArray(ids) || !ids.length) return;
      const drop = new Set(ids);
      const rest = getDeletedReceiptIds().filter(x => !drop.has(x));
      try {
        if (rest.length) localStorage.setItem(FEE_DELETED_RECEIPTS_KEY, JSON.stringify(rest));
        else localStorage.removeItem(FEE_DELETED_RECEIPTS_KEY);
      } catch (e) {}
    }
    async function pushFeeDataToSheet(opts = {}) {
      const myPushSeq = ++feePushSeq;
      const sentDeletedIds = getDeletedReceiptIds().slice();
      setFeeDirty(true);
      if (!scriptUrl) {
        setSyncHealth("offline", "Sheet Sync URL nahi mila");
        return { ok: false, noUrl: true, message: "Sync URL missing" };
      }
      const clientNames = {};
      clients.forEach(c => {
        const k = getClientKey(c);
        if (k) clientNames[k] = c.client || "";
      });
      const payload = {
        action: "saveFeeData",
        baseRevision: getLocalFeeRevision(),
        deletedReceipts: sentDeletedIds,
        ledger: feeLedger,
        profiles: clientFeeProfiles,
        customFees: customClientFees,
        rates: defaultFeeRates,
        clientNames: clientNames
      };
      try {
        const res = await postVerifiedToAppsScript(payload);
        if (!res.ok) {
          setSyncHealth(res.offline ? "offline" : "error", res.message);
          if (!opts.silent) showToast(`⚠️ Fee data browser me save hai, par Sheet Sync FAIL (${res.message})`);
          return res;
        }
        if (res.data && res.data.feeSaved === true) {
          if (res.data.revision !== undefined) setLocalFeeRevision(res.data.revision);
          // Agar is request ke dauran koi aur change/delete hua hai to dirty flag mat hatao (naya push usse handle karega)
          if (myPushSeq === feePushSeq) setFeeDirty(false);
          if (!res.data.merged) removeDeletedReceiptIds(sentDeletedIds);
          setSyncHealth("ok");
          return { ok: true, feeSaved: true, data: res.data };
        }
        return { ok: true, feeSaved: false, message: "Apps Script update karein (AppSync_Fixed.txt) tab Fee Ledger bhi Sheet me sync hoga" };
      } catch (err) {
        const msg = (err && err.message) ? err.message : "Network error";
        setSyncHealth("error", msg);
        if (!opts.silent) showToast(`⚠️ Fee data browser me save hai, par Sheet Sync FAIL (${msg})`);
        return { ok: false, message: msg };
      }
    }

    let flushQueueInFlight = false;
    async function flushPendingSheetQueue() {
      const q = getPendingSyncQueue();
      if (!q.length || !scriptUrl || (typeof navigator !== "undefined" && navigator.onLine === false)) return true;
      if (flushQueueInFlight) return false;
      flushQueueInFlight = true;
      try {
        for (const item of q) {
          await pushClientToSheet(item.action, item.clientObj, { silent: true, skipQueue: true, retry: item });
        }
        return getPendingSyncQueue().length === 0;
      } finally {
        flushQueueInFlight = false;
      }
    }

    // Sheet se client list aane ke baad jo changes abhi sheet tak nahi pahunche (pending queue) unko dobara upar laga do
    function overlayPendingQueueOnClients(list) {
      const q = getPendingSyncQueue();
      if (!q.length || !Array.isArray(list)) return list;
      q.forEach(item => {
        if (!item || !item.clientObj) return;
        const idx = list.findIndex(c => getClientKey(c) === item.key);
        if (idx >= 0) {
          list[idx] = Object.assign({}, list[idx], item.clientObj);
        } else if (item.action === "add") {
          list.unshift(Object.assign({}, item.clientObj));
        }
      });
      return list;
    }

    function migrateClientKeyAcrossMaps(oldKey, newKey) {
      if (!oldKey || !newKey || oldKey === newKey) return;
      if (clientFeeProfiles[oldKey] && !clientFeeProfiles[newKey]) {
        clientFeeProfiles[newKey] = clientFeeProfiles[oldKey];
        delete clientFeeProfiles[oldKey];
      }
      if (customClientFees[oldKey] !== undefined && customClientFees[newKey] === undefined) {
        customClientFees[newKey] = customClientFees[oldKey];
        delete customClientFees[oldKey];
      }
      if (typeof masterWorkbooks === "object" && masterWorkbooks && masterWorkbooks[oldKey] && !masterWorkbooks[newKey]) {
        masterWorkbooks[newKey] = masterWorkbooks[oldKey];
        delete masterWorkbooks[oldKey];
      }
      feeLedger.forEach(item => {
        if (item.clientKey === oldKey) item.clientKey = newKey;
      });
    }

    function migrateLegacySrKeys() {
      let changedFee = false;
      let changedMaster = false;
      [clientFeeProfiles, customClientFees].forEach(mapObj => {
        if (!mapObj || typeof mapObj !== "object") return;
        Object.keys(mapObj).forEach(k => {
          if (/^\d+$/.test(k)) {
            const c = clients.find(x => String(x.sr) === k);
            if (c) {
              const nk = getClientKey(c);
              if (nk && mapObj[nk] === undefined) mapObj[nk] = mapObj[k];
              delete mapObj[k];
              changedFee = true;
            }
          }
        });
      });
      if (typeof masterWorkbooks === "object" && masterWorkbooks) {
        Object.keys(masterWorkbooks).forEach(k => {
          if (/^\d+$/.test(k)) {
            const c = clients.find(x => String(x.sr) === k);
            if (c) {
              const nk = getClientKey(c);
              if (nk && masterWorkbooks[nk] === undefined) masterWorkbooks[nk] = masterWorkbooks[k];
              delete masterWorkbooks[k];
              changedMaster = true;
            }
          }
        });
      }
      feeLedger.forEach(item => {
        if (!item.clientKey) {
          const c = findClientByReceipt(item);
          if (c) {
            item.clientKey = getClientKey(c);
            if (!item.gstin && c.gstin) item.gstin = c.gstin;
            changedFee = true;
          }
        }
      });
      if (changedFee && typeof saveFeeState === "function") saveFeeState();
      if (changedMaster && typeof saveMasterWorkbooks === "function") saveMasterWorkbooks();
    }

    function mergeFeeDataFromSheet(sheetFee) {
      if (!sheetFee || !sheetFee.supported) return;
      if (Array.isArray(sheetFee.deletedReceipts)) {
        sheetFee.deletedReceipts.forEach(id => addDeletedReceiptId(id));
      }
      const delSet = new Set(getDeletedReceiptIds());
      const rawLedger = Array.isArray(sheetFee.ledger) ? sheetFee.ledger : [];
      const sLedger = rawLedger.filter(sr => !(sr && sr.receiptNo && delSet.has(String(sr.receiptNo).trim())));
      const sProfiles = (sheetFee.profiles && typeof sheetFee.profiles === "object") ? sheetFee.profiles : {};
      const sCustom = (sheetFee.customFees && typeof sheetFee.customFees === "object") ? sheetFee.customFees : {};
      const sRates = (sheetFee.rates && typeof sheetFee.rates === "object") ? sheetFee.rates : null;

      const sheetEmpty = rawLedger.length === 0 && Object.keys(sProfiles).length === 0 && Object.keys(sCustom).length === 0 && !sRates;
      const localHasData = feeLedger.length > 0 || Object.keys(clientFeeProfiles).length > 0 || Object.keys(customClientFees).length > 0;

      if (sheetEmpty && localHasData) {
        pushFeeDataToSheet({ silent: true });
        return;
      }

      if (isFeeDirty()) {
        const seen = new Set(feeLedger.map(r => `${r.receiptNo}|${r.clientKey || r.client}|${r.date}|${r.amount}`));
        sLedger.forEach(sr => {
          const sig = `${sr.receiptNo}|${sr.clientKey || sr.client}|${sr.date}|${sr.amount}`;
          if (!seen.has(sig)) {
            feeLedger.push(sr);
            seen.add(sig);
          }
        });
        Object.keys(sProfiles).forEach(k => {
          if (!clientFeeProfiles[k]) clientFeeProfiles[k] = sProfiles[k];
        });
        Object.keys(sCustom).forEach(k => {
          if (customClientFees[k] === undefined) customClientFees[k] = sCustom[k];
        });
        if (sheetFee.revision !== undefined) setLocalFeeRevision(sheetFee.revision);
        saveFeeState();
        pushFeeDataToSheet({ silent: true });
        return;
      }

      if (sRates) {
        defaultFeeRates = {
          sixMonthPkg: Number(sRates.sixMonthPkg ?? 1200),
          activePaid: Number(sRates.activePaid ?? 300),
          nilUnpaid: 0,
          etsy: Number(sRates.etsy ?? 500),
          regular: Number(sRates.regular ?? 500),
          apne: Number(sRates.apne ?? 0),
          upiId: String(sRates.upiId || defaultFeeRates.upiId || "").trim(),
          upiName: String(sRates.upiName || defaultFeeRates.upiName || "JAISWAL & ASSOCIATES").trim()
        };
      }
      clientFeeProfiles = Object.assign({}, sProfiles);
      customClientFees = Object.assign({}, sCustom);
      feeLedger = sLedger.slice();
      if (sheetFee.revision !== undefined) setLocalFeeRevision(sheetFee.revision);
      migrateLegacySrKeys();
      saveFeeState();
      if (typeof applyFeeRateInputsToUi === "function") applyFeeRateInputsToUi();
    }

    async function syncFromGoogleSheet(showModalIfMissing = false, isBackground = false, forceFull = false) {
      if (syncInFlight) return;
      let cleanUrl = (scriptUrl || "").trim();
      if (!cleanUrl) {
        if (showModalIfMissing) {
          document.getElementById("syncSetupModalOverlay").classList.remove("hidden");
        }
        if (!isBackground) showToast("ℹ️ Pehle upar URL box me Web App URL paste karein");
        return;
      }

      // Fast Smart Sync: agar abhi haal hi me (< 3 min) sync hua hai aur local data + queue clean hai, to login/background par dobara full download mat karo!
      const pendingCount = getPendingSyncQueue().length;
      if (isBackground && !forceFull && clients.length > 0 && pendingCount === 0 && !isFeeDirty()) {
        const ageMs = Date.now() - getLastSyncAt();
        if (ageMs >= 0 && ageMs < 180000) {
          const tEl = document.getElementById("lastSyncTime");
          if (tEl && !tEl.textContent) {
            const dStr = new Date(getLastSyncAt()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            tEl.textContent = `(Synced: ${dStr})`;
          }
          setSyncHealth("ok");
          return;
        }
      }

      if (cleanUrl.includes("script.google.com/home") || cleanUrl.includes("/edit")) {
        setSyncHealth("error", "Galat Editor link (/exec URL dalein)");
        if (!isBackground) showToast("❌ Yeh Editor link hai! 'Deploy > Manage deployments' se '/exec' wala Web App URL dalein.");
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSyncHealth("offline", "Internet band hai");
        if (!isBackground) showToast("❌ Internet band hai — Google Sheet sync nahi ho paya!");
        return;
      }

      syncInFlight = true;
      scriptUrl = cleanUrl;
      const btnText = document.getElementById("syncBtnText");
      if (btnText && !isBackground) btnText.textContent = "Syncing...";

      try {
        const flushedOk = await flushPendingSheetQueue();

        const syncSec = getSyncSecret();
        const lastVer = (!forceFull && !isFeeDirty() && clients.length > 0) ? getLastSyncVer() : "";
        let queryUrl = scriptUrl + (scriptUrl.includes("?") ? "&" : "?") + "t=" + Date.now();
        if (syncSec) queryUrl += "&syncSecret=" + encodeURIComponent(syncSec);
        if (forceFull) queryUrl += "&force=1";
        else if (lastVer) queryUrl += "&clientVer=" + encodeURIComponent(lastVer);

        const res = await fetch(queryUrl, {
          method: "GET",
          headers: { "Accept": "application/json" }
        });

        const textResponse = await res.text();
        if (!res.ok) {
          setSyncHealth("error", `HTTP ${res.status}`);
          if (!isBackground) showToast(`❌ Sheet Sync FAIL (HTTP ${res.status})`);
          return;
        }
        let data = null;
        try {
          data = JSON.parse(textResponse);
        } catch (jsonErr) {
          if (textResponse.includes("accounts.google.com") || textResponse.includes("ServiceLogin")) {
            setSyncHealth("error", "'Who has access: Anyone' set nahi hai");
            if (!isBackground) showToast("❌ Google Access Error: Apps Script Deploy me 'Who has access' ko 'Anyone' karein!");
            return;
          }
        }

        if (data && data.status === "ok") {
          if (data.dataVer) setLastSyncVer(data.dataVer);
          setLastSyncAt(Date.now());

          // Ultra-fast short-circuit (~150ms): Sheet me koi badlav nahi hua -> poora data re-parse karne ki zarurat nahi!
          if (data.notModified === true) {
            const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const tEl = document.getElementById("lastSyncTime");
            if (tEl) tEl.textContent = `(Up-to-date: ${nowStr})`;
            if (flushedOk) setSyncHealth("ok");
            if (!isBackground) showToast("⚡ Sab kuch pehle se up-to-date hai!");
            return;
          }
          let localCustomPin = null; try { localCustomPin = localStorage.getItem("gst_user_custom_pin_set"); } catch (e) {}
          if (hasStrongPw()) {
            /* strong password sirf is device par rehta hai, cloud PIN ignore */
          } else if (data.appPin && data.appPin.length === 6 && data.appPin !== "123456") {
            savePermanentConfig(null, data.appPin);
            loadPin();
          } else if (!localCustomPin && data.appPin && data.appPin.length === 6) {
            savePermanentConfig(null, data.appPin);
            loadPin();
          }

          if (data.vaultSalt && typeof readVaultSalt === "function" && !readVaultSalt()) {
            try { writeVaultSalt(data.vaultSalt); } catch (e) {}
          } else if (typeof readVaultSalt === "function" && readVaultSalt() && !data.vaultSalt && scriptUrl) {
            postVerifiedToAppsScript({ action: "saveVaultSalt", salt: readVaultSalt() }).catch(() => {});
          }

          if (Array.isArray(data.clients) && data.clients.length > 0) {
            const _normPer = (p) => {
              if (typeof window.gpNormPeriodKey === "function") return window.gpNormPeriodKey(p);
              const sp = String(p || "").trim();
              const m1 = sp.match(/^(\d{4}-\d{2})\s*\/\s*(\d{1,2})$/);
              return m1 ? `${m1[1]} / ${m1[2].padStart(2, "0")}` : sp;
            };
            // Prefer a stable GSTIN/UID. A name-only key is usable only when
            // unique in both the old snapshot and the refreshed client list.
            const duplicateKeys = new Set();
            for (const list of [clients, data.clients]) {
              const seen = new Set();
              for (const c of list) {
                const key = getClientKey(c);
                if (seen.has(key)) duplicateKeys.add(key);
                seen.add(key);
              }
            }
            const portalByKey = new Map();
            const portalHistByKey = new Map();
            clients.forEach(c => {
              const key = getClientKey(c);
              const k = duplicateKeys.has(key) ? null : key;
              const hist = {};
              if (c.portalHistory && typeof c.portalHistory === "object") {
                Object.keys(c.portalHistory).forEach(pk => {
                  const nk = _normPer(pk);
                  if (nk && c.portalHistory[pk]) hist[nk] = c.portalHistory[pk];
                });
              }
              if (c.portalData) {
                if (k) portalByKey.set(k, c.portalData);
                const pk = _normPer(c.portalData.period);
                if (pk) hist[pk] = c.portalData;
              }
              if (Object.keys(hist).length) {
                if (k) portalHistByKey.set(k, hist);
              }
            });
            const pwByKey = new Map();
            const rovByKey = new Map();
            clients.forEach(c => {
              const key = getClientKey(c);
              const k = duplicateKeys.has(key) ? null : key;
              if (c._rovLocal) {
                const rovEntry = { rov: Number(c.rov) || 0, ts: Number(c._rovTs) || 0 };
                if (k) rovByKey.set(k, rovEntry);
              }
              if (!c.password) return;
              if (k) pwByKey.set(k, c.password);
            });
            clients = overlayPendingQueueOnClients(data.clients);
            clients.forEach(c => {
              const key = getClientKey(c);
              const k = duplicateKeys.has(key) ? null : key;
              // Sheet ROV hi authoritative hai — sirf TTL ke andar wala local override ya missing ROV column par local rakhte hain
              {
                const loc = (k && rovByKey.get(k));
                if (loc && (!c.hasRovCol || (Date.now() - (loc.ts || 0) < ROV_LOCAL_TTL_MS))) {
                  c.rov = loc.rov; c._rovLocal = true; c._rovTs = loc.ts || Date.now();
                }
              }
              const sheetHistRaw = (c.portalHistory && typeof c.portalHistory === "object") ? c.portalHistory : null;
              const locHist = (k && portalHistByKey.get(k)) || null;
              const mergedHist = {};
              if (locHist) {
                Object.keys(locHist).forEach(pk => {
                  const nk = _normPer(pk);
                  if (nk && locHist[pk]) mergedHist[nk] = locHist[pk];
                });
              }
              if (sheetHistRaw) {
                Object.keys(sheetHistRaw).forEach(pk => {
                  const nk = _normPer(pk);
                  const shEntry = sheetHistRaw[pk];
                  if (!nk || !shEntry) return;
                  const locEntry = mergedHist[nk];
                  if (locEntry) {
                    const recentLocalDoc = locEntry._docLocalTs && (Date.now() - locEntry._docLocalTs < 30000);
                    if (shEntry.docCollected === undefined || (recentLocalDoc && Boolean(locEntry.docCollected) !== Boolean(shEntry.docCollected))) {
                      shEntry.docCollected = Boolean(locEntry.docCollected);
                      if (locEntry._docLocalTs) shEntry._docLocalTs = locEntry._docLocalTs;
                    }
                  }
                  mergedHist[nk] = shEntry;
                });
              }
              c.portalHistory = mergedHist;
              const sheetPeriodKey = c.portalData ? _normPer(c.portalData.period) : "";
              const locPortal = (sheetPeriodKey && c.portalHistory[sheetPeriodKey])
                || (k && portalByKey.get(k))
                || null;
              if (!c.portalData) {
                if (locPortal) c.portalData = locPortal;
              } else {
                if (c.portalData.gstr2bStatus && typeof gpParseGstr2bStatusFlags === "function") {
                  const stFlags = gpParseGstr2bStatusFlags(c.portalData.gstr2bStatus);
                  if (stFlags.gstr2bNotGenerated) c.portalData.gstr2bNotGenerated = true;
                  if (stFlags.missing.gstr2b || stFlags.missing.tcs) {
                    c.portalData.missing = stFlags.missing;
                    if (!c.portalData.partialNote && stFlags.partialNote) c.portalData.partialNote = stFlags.partialNote;
                  }
                }
                if (locPortal && String(c.portalData.period || "").trim() === String(locPortal.period || "").trim()) {
                  const recentLocalDoc = locPortal._docLocalTs && (Date.now() - locPortal._docLocalTs < 30000);
                  if (c.portalData.docCollected === undefined || (recentLocalDoc && Boolean(locPortal.docCollected) !== Boolean(c.portalData.docCollected))) {
                    c.portalData.docCollected = Boolean(locPortal.docCollected);
                    if (locPortal._docLocalTs) c.portalData._docLocalTs = locPortal._docLocalTs;
                  }
                  // A fresh 2B with zero IGST is valid. Never copy a stale NOT_GENERATED
                  // flag from local history over the Sheet's cleared status.
                  const sameUpdate = !locPortal.updatedAt || !c.portalData.updatedAt || String(locPortal.updatedAt) === String(c.portalData.updatedAt);
                  if (sameUpdate && !c.portalData.gstr2bStatus && locPortal.missing) {
                    const keep2bMiss = !!(locPortal.missing.gstr2b && !c.portalData.gstr2bNotGenerated && Number(c.portalData.igst || 0) === 0 && Number(c.portalData.suppliers || 0) === 0);
                    const keepTcsMiss = !!(locPortal.missing.tcs && Number(c.portalData.ecomGross || 0) === 0 && Number(c.portalData.ecomTcs || 0) === 0);
                    if (keep2bMiss || keepTcsMiss) {
                      c.portalData.missing = { gstr2b: keep2bMiss, tcs: keepTcsMiss };
                      if (!c.portalData.partialNote && locPortal.partialNote) c.portalData.partialNote = locPortal.partialNote;
                    }
                  }
                }
              }
              if (c.portalData && c.portalData.period) {
                const pk = _normPer(c.portalData.period);
                if (pk) c.portalHistory[pk] = c.portalData;
              }
              if (c.password) return;
              const matchedPw = k && pwByKey.get(k);
              if (matchedPw) c.password = matchedPw;
            });
            migrateLegacySrKeys();
            if (typeof encryptAllClientPasswordsAtRest === "function") await encryptAllClientPasswordsAtRest();
            saveClients();
          }

          if (Array.isArray(data.noticeLog)) {
            noticeLog = data.noticeLog;
            saveNoticeLog();
          }

          if (data.feeData) {
            mergeFeeDataFromSheet(data.feeData);
          }
          if (typeof normalizeApneFreeClients === "function") {
            normalizeApneFreeClients();
            saveClients();
          }

          renderApp();
          if (typeof isNoticeCenterOpen === "function" && isNoticeCenterOpen()) {
            renderNoticeCenterModal();
          }
          if (typeof populateJsonClientDropdown === "function") populateJsonClientDropdown();
          if (currentAppPage === "fees") renderFeePage();
          if (currentAppPage === "json") {
            if (typeof syncMasterInvoicePartToJsonPage === "function") syncMasterInvoicePartToJsonPage({ autoPickLatest: false });
            renderJsonPage();
          }
          if (currentAppPage === "master") renderMasterEtsyPage();
          if (typeof renderPortalPage === "function") renderPortalPage();

          const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          document.getElementById("lastSyncTime").textContent = `(Last synced: ${nowStr})`;
          if (flushedOk) setSyncHealth("ok");
          if (!isBackground) {
            showToast(`✅ Google Sheet se sabhi ${clients.length} clients & fee data live sync ho gaye!`);
          }
        } else {
          const msg = (data && data.message) || "Invalid JSON response";
          setSyncHealth("error", msg);
          if (!isBackground) showToast(`❌ Sheet Sync FAIL: ${msg}`);
        }
      } catch (err) {
        const msg = (err && err.message) ? err.message : "Network error";
        setSyncHealth("error", msg);
        if (!isBackground) showToast("❌ Sync fail: URL check karein ya Deploy me 'Who has access: Anyone' karein.");
      } finally {
        syncInFlight = false;
        if (btnText) btnText.textContent = "Sync Sheet";
      }
    }

    // Local (app me calculate / edit hui) ROV itne der tak Sheet ki purani IMPORTRANGE value se overwrite nahi hogi
    const ROV_LOCAL_TTL_MS = 12 * 60 * 60 * 1000;

    // ROV Sync Now button — Sheet se ROV turant refresh
    document.addEventListener("DOMContentLoaded", () => {
      const rovBtn = document.getElementById("rovSyncBtn");
      if (rovBtn) {
        rovBtn.addEventListener("click", async () => {
          if (!scriptUrl) {
            showToast("⚠️ Pehle upar Apps Script URL (scriptUrl) set karein — bina uske Sheet se data nahi aayega!");
            const urlInput = document.getElementById("scriptUrlInput");
            if (urlInput) { urlInput.focus(); urlInput.scrollIntoView({ behavior: "smooth", block: "center" }); }
            return;
          }
          rovBtn.disabled = true;
          rovBtn.querySelector("span").textContent = "ROV Syncing...";
          try {
            await syncFromGoogleSheet(false, false, true);
            showToast("⏳ Sabhi clients ka live ROV la rahe hain...");
            const live = await pullAllRovLive();
            if (live.ok) {
              setLastRovSyncAt(Date.now());
              renderApp();
              if (currentAppPage === "master") renderMasterEtsyPage();
              showToast(`✅ ROV sync: ${live.matched} Etsy clients live Master sheet se, ${live.changed} ka ROV badla` +
                (live.skipped ? ` (${live.skipped} ka Master sheet nahi mila/tab missing)` : "") +
                (live.partial ? " — kuch baaki hain, ek baar aur dabayein" : ""));
            } else {
              // Purana Apps Script deployed ho to purane tareeke se (local workbook + Drive pull)
              refreshAllClientRovsFromWorkbooks();
              await pullAllClientRovsFresh();
              renderApp();
              showToast("⚠️ Live ROV nahi mil paya (" + live.message + "). Purane tareeke se refresh kiya — ⚙️ Setup se naya Apps Script code deploy karein.");
            }
          } finally {
            rovBtn.disabled = false;
            rovBtn.querySelector("span").textContent = "₹ ROV Sync";
          }
        });
      }
    });

    function openClientDrive(sr) {
      const c = findClientBySr(sr);
      if (!c) return;
      const cleanUpper = (c.client || "").trim().toUpperCase().replace(/\*/g, "").trim();
      const cleanName = (c.client || "").trim().replace(/\*/g, "").trim();

      if (c.folderId) {
        window.open("https://drive.google.com/drive/folders/" + encodeURIComponent(c.folderId), "_blank", "noopener,noreferrer");
        showToast(`📁 ${cleanName} ka personal folder khol diya gaya!`);
        return;
      }

      if (typeof KNOWN_CLIENT_FOLDERS === "object" && KNOWN_CLIENT_FOLDERS && KNOWN_CLIENT_FOLDERS[cleanUpper]) {
        window.open(KNOWN_CLIENT_FOLDERS[cleanUpper], "_blank", "noopener,noreferrer");
        showToast(`📁 ${cleanName} ka personal folder khol diya gaya!`);
        return;
      }

      if (c.driveUrl && c.driveUrl.startsWith("https://drive.google.com/drive/folders/")) {
        window.open(c.driveUrl, "_blank", "noopener,noreferrer");
        showToast(`📁 ${cleanName} ka personal folder khol diya gaya!`);
        return;
      }

      window.open("https://drive.google.com/drive/my-drive", "_blank", "noopener,noreferrer");
      showToast("ℹ️ Personal folder link nahi mila — Sync button dabakar Sheet se folder links load karein.");
    }

    function copyText(text) {
      const str = String(text || "");
      let nativeOk = false;
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.cloudgst) {
          window.webkit.messageHandlers.cloudgst.postMessage({ cmd: "copyText", text: str });
          nativeOk = true;
        }
      } catch (e) {}
      try {
        if (navigator.clipboard && window.isSecureContext) {
          return navigator.clipboard.writeText(str).then(() => true).catch(() => legacyCopy(str) || nativeOk);
        }
      } catch (e) {}
      return Promise.resolve(legacyCopy(str) || nativeOk);
    }
    function legacyCopy(text) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch (e) { return false; }
    }

    let gstLoginPanelTimer = null;
    function closeGstLoginPanel() {
      const old = document.getElementById("gstLoginPanel");
      if (old) old.remove();
      if (gstLoginPanelTimer) { clearTimeout(gstLoginPanelTimer); gstLoginPanelTimer = null; }
    }
    function showGstLoginPanel(clientName, username, pwd) {
      closeGstLoginPanel();
      const box = document.createElement("div");
      box.id = "gstLoginPanel";
      box.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;width:min(94vw,380px);background:#fff;border:2px solid #4f46e5;border-radius:16px;box-shadow:0 10px 40px rgba(0,0,0,.3);padding:12px;font-family:inherit;";
      const title = document.createElement("div");
      title.style.cssText = "font-weight:700;font-size:13px;color:#312e81;margin-bottom:8px;display:flex;justify-content:space-between;gap:8px;";
      const t = document.createElement("span");
      t.textContent = "🚀 " + clientName + " — GST Login";
      const x = document.createElement("button");
      x.type = "button"; x.textContent = "✕"; x.style.cssText = "font-weight:700;color:#64748b;";
      x.addEventListener("click", closeGstLoginPanel);
      title.appendChild(t); title.appendChild(x);
      box.appendChild(title);

      const mk = (label, value) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.style.cssText = "display:block;width:100%;margin-top:6px;padding:10px;border-radius:12px;font-weight:700;font-size:13px;background:#4f46e5;color:#fff;";
        b.addEventListener("click", async () => {
          const ok = await copyText(value);
          showToast(ok ? "✅ Copy ho gaya — ab portal ke box me Paste karein" : "❌ Copy nahi hua — browser clipboard permission check karein");
        });
        box.appendChild(b);
      };
      mk("📋 1) ID copy karein: " + username, username);
      if (pwd) mk("🔑 2) Password copy karein", pwd);
      else {
        const n = document.createElement("div");
        n.style.cssText = "margin-top:8px;font-size:12px;color:#b45309;";
        n.textContent = "Password available nahi hai (app password se unlock karein ya ✏️ Edit me password dalein).";
        box.appendChild(n);
      }
      const hint = document.createElement("div");
      hint.style.cssText = "margin-top:8px;font-size:11px;color:#64748b;";
      hint.textContent = "Portal me ID paste → password paste → captcha bharein. Ye panel 90 sec me band ho jayega.";
      box.appendChild(hint);
      document.body.appendChild(box);
      gstLoginPanelTimer = setTimeout(closeGstLoginPanel, 90000);
    }

    async function triggerGstLogin(sr) {
      const c = findClientBySr(sr);
      if (!c) return;
      const username = (c.id || "").trim();

      if (!username) {
        showToast(`${c.client} ka Portal ID set nahi hai! ✏️ Edit karke dalein.`);
        return;
      }

      // Same password resolution as GST Portal page (handles plain, enc:v1:, and enc:sa:)
      let pwd = "";
      let pwReason = "";
      if (typeof window.gpResolvePassword === "function") {
        try {
          const pwRes = await window.gpResolvePassword({ rawPassword: c.password || "", _ref: c });
          pwd = String((pwRes && pwRes.pw) || "").trim();
          pwReason = (pwRes && pwRes.reason) || "";
        } catch (_) { pwd = ""; }
      } else {
        try {
          const p = await getClientPw(c);
          if (p === null) { pwReason = "locked"; pwd = ""; }
          else { pwd = (p || "").trim(); }
        } catch (_) { pwd = ""; }
      }

      // Native iPad / Android / Windows Desktop app: same in-app Portal Login with auto-fill + GSTR-1 & GSTR-3B buttons!
      if (window.CloudGSTNative && typeof window.CloudGSTNative.openPortal === "function") {
        if (pwReason === "locked") {
          if (window.gpAskAppPassword) {
            window.gpAskAppPassword("👆 Biometric se app khula hai — is client ka portal password decrypt karne ke liye app ka password dalein.");
          }
          showToast("🔐 Client password dekhne ke liye app password dalein");
          return;
        }
        if (!pwd || pwd.startsWith("enc:")) {
          showToast("⚠️ Password decrypt nahi hua — ✏️ Edit me plain password save karein.");
          return;
        }
        try {
          const fp = (typeof window.gpGetSelectedFp === "function") ? window.gpGetSelectedFp() : "";
          const perLabel = (typeof window.gpGetSelectedMonthDisplay === "function") ? window.gpGetSelectedMonthDisplay() : "";
          window.CloudGSTNative.openPortal(username, pwd, String(c.gstin || ""), String(fp || ""), String(perLabel || ""));
          showToast(`🌐 Portal Login khul gaya — ${username} ka ID & Password auto-fill ho raha hai!`);
          return;
        } catch (err) {
          console.warn("openPortal fallback:", err);
        }
      }

      // Web browser fallback: ID copy + naya tab + copy panel
      legacyCopy(username);
      window.open("https://services.gst.gov.in/services/login", "_blank", "noopener,noreferrer");
      showGstLoginPanel((c.client || "").replace(/\*/g, "").trim(), username, pwd);
      showToast(`🚀 GST Portal khul gaya! ID (${username}) copy ho gayi.`);
    }

    function openFilingStatusOption(sr, anchor) {
      // v6.3.77: tick button ke bilkul bagal me (inline) aata hai — koi coordinate/scroll calculation nahi,
      // isliye kabhi upar/door nahi jaata. Dobara button dabane ya bahar tap karne par band.
      const old = document.getElementById("filingStatusOption");
      if (old) { const same = old.dataset.sr === String(sr); old.remove(); if (same) return; }
      const client = findClientBySr(sr);
      if (!client || !anchor) return;
      const chip = document.createElement("span");
      chip.id = "filingStatusOption";
      chip.dataset.sr = String(sr);
      chip.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin:4px 0 0 6px;padding:5px 10px;background:#fff;border:1.5px solid #059669;border-radius:12px;box-shadow:0 2px 8px #0002;vertical-align:middle;white-space:nowrap;";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(client.filed);
      checkbox.setAttribute("aria-label", "Filed");
      checkbox.style.cssText = "width:24px;height:24px;cursor:pointer;accent-color:#059669;flex:0 0 auto;margin:0;";
      const txt = document.createElement("span");
      txt.textContent = "Filed";
      txt.style.cssText = "font-size:12px;font-weight:700;color:#065f46;";
      chip.appendChild(checkbox);
      chip.appendChild(txt);
      anchor.insertAdjacentElement("afterend", chip);
      const dismiss = event => { if (!chip.contains(event.target) && event.target !== anchor && !anchor.contains(event.target)) { chip.remove(); document.removeEventListener("pointerdown", dismiss); } };
      document.addEventListener("pointerdown", dismiss);
      checkbox.addEventListener("change", () => {
        chip.remove();
        document.removeEventListener("pointerdown", dismiss);
        if (checkbox.checked !== Boolean(client.filed)) toggleFilingStatus(sr);
      });
    }

    async function toggleFilingStatus(sr) {
      const target = findClientBySr(sr);
      if (!target) return;
      updateReferenceSuggestions();
      target.filed = !target.filed;
      saveClients();
      // scroll position yaad rakho — list dobara banne par page upar na kude
      const keepY = window.pageYOffset || document.documentElement.scrollTop || 0;
      renderApp();
      try { window.scrollTo(0, keepY); requestAnimationFrame(() => window.scrollTo(0, keepY)); } catch (_) {}
      const syncRes = await pushClientToSheet("update", target, { silent: true });
      if (syncRes.ok) {
        showToast(`${target.client}: ${target.filed ? "Filed ✓" : "Pending !"} (Sheet Synced)`);
      } else {
        showToast(`⚠️ ${target.client}: Browser me ${target.filed ? "Filed ✓" : "Pending !"} hua, par Sheet Sync FAIL (${syncRes.message})!`);
      }
    }

    function matchesRefGroup(refString, groupKey) {
      if (groupKey === "ALL") return true;
      const r = (refString || "").toUpperCase();
      if (groupKey === "ARBAZ") return r.includes("ARBAZ");
      if (groupKey === "R ANSARI") return r.includes("R ANSARI") || r.includes("R. ANSARI");
      if (groupKey === "QASIM") return r.includes("QASIM") || r.includes("SHADAB") || r.includes("SADAB");
      if (groupKey === "HAMZA") return r.includes("HAMZA");
      if (groupKey === "ADWIK") return r.includes("ADWIK") || r.includes("JAISWAL");
      if (groupKey === "OTHER") {
        return !r.includes("ARBAZ") && !r.includes("R ANSARI") && !r.includes("QASIM") && !r.includes("SHADAB") && !r.includes("HAMZA") && !r.includes("ADWIK");
      }
      return true;
    }

    function escapeNoticeHtml(s) {
      return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function hasActiveNotice(c) {
      const s = String((c && c.noticeStatus) || "").trim();
      if (!s) return false;
      return !/^(closed|resolved|cleared|none|nil|no|-)$/i.test(s);
    }

    function isClosedNotice(c) {
      const s = String((c && c.noticeStatus) || "").trim();
      return /^(closed|resolved)$/i.test(s);
    }

    function describeNoticeType(rawStatus) {
      const txt = String(rawStatus || "").replace(/^active\s*:\s*/i, "").trim();
      if (!txt) return "GST Department se aaya notice — portal par jaakar check karein.";
      if (/\bREG[-\s]?17\b/i.test(txt)) return "Registration cancel karne ka Show Cause Notice — samay par reply dena zaroori hai.";
      if (/\bREG[-\s]?31\b/i.test(txt)) return "GST Registration suspend hone ka notice — turant clarification/reply file karein.";
      if (/\bREG[-\s]?03\b/i.test(txt)) return "Registration application par clarification maangi gayi hai (7 working days me reply karein).";
      if (/\bREG[-\s]?19\b/i.test(txt)) return "GST Registration cancellation ka final order jaari hua hai.";
      if (/\bGSTR[-\s]?3A\b/i.test(txt)) return "Pending GST Return (GSTR-1/3B) file na karne par Non-Filer Notice aaya hai.";
      if (/\bASMT[-\s]?10\b/i.test(txt)) return "Return scrutiny me discrepancy/mismatch paaya gaya hai — explanation file karein.";
      if (/\bDRC[-\s]?01A\b/i.test(txt)) return "Tax liability ki pre-SCN intimation aayi hai (payment ya reply karein).";
      if (/\bDRC[-\s]?01B\b/i.test(txt)) return "GSTR-1 aur GSTR-3B ke tax figures me antar (mismatch) ka notice hai.";
      if (/\bDRC[-\s]?01C\b/i.test(txt)) return "GSTR-2B aur GSTR-3B ke ITC claim me antar (excess ITC) ka notice hai.";
      if (/\bDRC[-\s]?01\b/i.test(txt)) return "Tax/Interest/Penalty demand ka Show Cause Notice (SCN) jaari hua hai.";
      if (/\bDRC[-\s]?07\b/i.test(txt)) return "Demand Order summary jaari hui hai — amount aur appeal deadline check karein.";
      if (/\bRFD[-\s]?08\b/i.test(txt)) return "GST Refund claim par Show Cause Notice aaya hai.";
      if (/\bADT[-\s]?01\b/i.test(txt)) return "GST Audit ke liye notice aaya hai — books/records taiyar rakhein.";
      if (/\bCMP[-\s]?05\b/i.test(txt)) return "Composition scheme eligibility par Show Cause Notice aaya hai.";
      if (/show\s*cause|\bSCN\b/i.test(txt)) return "Show Cause Notice (SCN) aaya hai — GST Portal ke 'Notices and Orders' me reply file karein.";
      if (/clarification/i.test(txt)) return "Department ne clarification/documents maange hain — portal par reply upload karein.";
      if (/discrepanc/i.test(txt)) return "Return data me discrepancy mili hai — portal par details dekh kar reply karein.";
      if (/cancellation/i.test(txt)) return "Registration cancellation se juda notice hai — turant portal check karein.";
      if (/suspension/i.test(txt)) return "Registration suspension se juda notice hai — turant action lein.";
      if (/hearing/i.test(txt)) return "Personal Hearing ki tareekh/notice aaya hai — date check kar ke attend karein.";
      if (/demand/i.test(txt)) return "Tax/Penalty demand notice aaya hai — GST Portal par order/notice check karein.";
      if (/^(closed|resolved)$/i.test(txt)) return "Yeh GST Notice Closed mark ho chuka hai.";
      return "GST Department se notice aaya hai — GST Portal ke 'Services → User Services → View Notices and Orders' me dekhein.";
    }

    function parseNoticeDateToMs(dateStr) {
      const s = String(dateStr || "").trim();
      if (!s) return NaN;
      const monMap = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
      const m1 = s.match(/^(\d{1,2})[-\/\s]([A-Za-z]{3,})[-\/\s](\d{2,4})/);
      if (m1) {
        const mo = monMap[m1[2].slice(0, 3).toLowerCase()];
        if (mo !== undefined) {
          let yr = Number(m1[3]);
          if (yr < 100) yr += 2000;
          return new Date(yr, mo, Number(m1[1])).getTime();
        }
      }
      const m2 = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/);
      if (m2) {
        let yr = Number(m2[3]);
        if (yr < 100) yr += 2000;
        return new Date(yr, Number(m2[2]) - 1, Number(m2[1])).getTime();
      }
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : NaN;
    }

    function formatNoticeAge(dateStr) {
      const ms = parseNoticeDateToMs(dateStr);
      if (!Number.isFinite(ms)) return "";
      const today = new Date();
      const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
      const diffDays = Math.round((todayStart - ms) / 86400000);
      if (diffDays <= 0) return "Aaj aaya";
      if (diffDays === 1) return "Kal aaya (1 din pehle)";
      return `${diffDays} din pehle aaya`;
    }

    function normNoticeGstin(g) {
      return String(g || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    }

    function normNoticeName(n) {
      return String(n || "").replace(/\*/g, "").trim().toUpperCase();
    }

    function findLatestNoticeLogForClient(c) {
      if (!c || !Array.isArray(noticeLog) || !noticeLog.length) return null;
      const cg = normNoticeGstin(c.gstin);
      const cn = normNoticeName(c.client);
      const cf = normNoticeName(c.firm);
      return noticeLog.find(entry => {
        if (!entry) return false;
        const eg = normNoticeGstin(entry.gstin);
        const ec = normNoticeName(entry.client);
        if (cg.length === 15 && eg === cg) return true;
        if (cn && ec && ec === cn) return true;
        if (cf && cf.length >= 4 && ec && ec === cf) return true;
        return false;
      }) || null;
    }

    function formatShortNoticeBadge(c) {
      const raw = String((c && c.noticeStatus) || "").replace(/^active\s*:\s*/i, "").trim();
      const formHit = raw.match(/\b(REG-?\d+|GSTR-?3A|ASMT-?\d+|DRC-?\d+[A-Z]?|RFD-?\d+|ADT-?\d+|CMP-?\d+|SCN)\b/i);
      const label = formHit ? formHit[1].toUpperCase() : (raw.length > 16 ? raw.slice(0, 15) + "…" : (raw || "Notice"));
      const d = String((c && c.noticeDate) || "").trim().replace(/-20\d\d$/, "");
      return d ? `${label} • ${d}` : label;
    }

    function isLogEntryClosed(entry) {
      const st = String((entry && entry.matchStatus) || "").trim().toLowerCase();
      return st === "closed" || st === "cleared";
    }

    function getNoticeCenterItems() {
      const active = [];
      const closed = [];
      const representedLogKeys = new Set();

      const activeClientsList = clients.filter(c => !isInactive(c));
      activeClientsList.forEach(c => {
        const logHit = findLatestNoticeLogForClient(c);
        const cleanType = String(c.noticeStatus || "").replace(/^active\s*:\s*/i, "").trim();
        if (hasActiveNotice(c)) {
          if (logHit) representedLogKeys.add(logHit.messageId || `row:${logHit.logRow}`);
          active.push({
            kind: "client",
            sr: c.sr,
            client: c.client,
            firm: c.firm || "",
            gstin: c.gstin || "",
            mobile: c.mobile || "",
            category: c.category || "",
            noticeType: cleanType || (logHit && logHit.noticeType) || "GST Notice",
            noticeDate: c.noticeDate || (logHit && logHit.noticeDate) || "-",
            timestamp: (logHit && logHit.timestamp) || "",
            subject: (logHit && logHit.subject) || "",
            fromEmail: (logHit && logHit.fromEmail) || "",
            messageId: (logHit && logHit.messageId) || "",
            logRow: (logHit && logHit.logRow) || 0,
            closedAt: ""
          });
        } else if (isClosedNotice(c)) {
          if (logHit) representedLogKeys.add(logHit.messageId || `row:${logHit.logRow}`);
          closed.push({
            kind: "client",
            sr: c.sr,
            client: c.client,
            firm: c.firm || "",
            gstin: c.gstin || "",
            mobile: c.mobile || "",
            category: c.category || "",
            noticeType: (logHit && logHit.noticeType) || "GST Notice",
            noticeDate: c.noticeDate || (logHit && logHit.noticeDate) || "-",
            timestamp: (logHit && logHit.timestamp) || "",
            subject: (logHit && logHit.subject) || "",
            fromEmail: (logHit && logHit.fromEmail) || "",
            messageId: (logHit && logHit.messageId) || "",
            logRow: (logHit && logHit.logRow) || 0,
            closedAt: (logHit && logHit.closedAt) || ""
          });
        }
      });

      // Also include Notice_Log entries (e.g. Unmatched Gmail notices or historical closed logs)
      (noticeLog || []).forEach(entry => {
        if (!entry) return;
        const key = entry.messageId || `row:${entry.logRow}`;
        if (representedLogKeys.has(key)) return;
        const stLower = String(entry.matchStatus || "").trim().toLowerCase();
        if (stLower === "cleared") return;
        const item = {
          kind: "log",
          sr: null,
          client: entry.client || "Unmatched Gmail Notice",
          firm: stLower === "unmatched" ? "Sheet me GSTIN match nahi hua" : (entry.tab || ""),
          gstin: entry.gstin || "-",
          mobile: "",
          category: entry.tab || "",
          noticeType: entry.noticeType || "GST Notice",
          noticeDate: entry.noticeDate || "-",
          timestamp: entry.timestamp || "",
          subject: entry.subject || "",
          fromEmail: entry.fromEmail || "",
          messageId: entry.messageId || "",
          logRow: entry.logRow || 0,
          matchStatus: entry.matchStatus || "",
          closedAt: entry.closedAt || ""
        };
        if (isLogEntryClosed(entry)) {
          closed.push(item);
        } else {
          // Only show unmatched/pending log entries in Active (matched ones already handled via client row)
          if (stLower === "unmatched" || !entry.client) {
            active.push(item);
          }
        }
      });

      return { active, closed };
    }

    function sendNoticeClosedWhatsApp(c, noticeLabel, noticeDate) {
      if (!c) return;
      const raw = String(c.mobile || "").replace(/\D/g, "");
      if (!raw || raw.length < 10) {
        showToast(`⚠️ ${c.client} ka mobile number valid nahi hai — Notice Closed mark ho gaya!`);
        return;
      }
      const ph = raw.length === 10 ? "91" + raw : raw;
      const cleanType = String(noticeLabel || "GST Notice").replace(/^active\s*:\s*/i, "").trim();
      const datePart = noticeDate && noticeDate !== "-" ? ` (दिनांक: ${noticeDate})` : "";
      const firmPart = c.firm ? `\nफर्म: ${c.firm}` : "";
      const gstPart = c.gstin ? `\nGSTIN: ${c.gstin}` : "";
      const msg =
        `नमस्ते ${c.client} जी,\n\n` +
        `आपको सूचित किया जाता है कि आपका *GST Notice* (${cleanType})${datePart} का समाधान कर दिया गया है और अब यह *Closed* हो चुका है। ✅` +
        `${firmPart}${gstPart}\n\n` +
        `किसी भी जानकारी के लिए संपर्क करें।\nधन्यवाद!`;
      window.open("https://wa.me/" + ph + "?text=" + encodeURIComponent(msg), "_blank", "noopener,noreferrer");
      showToast(`💬 ${c.client} ko Closed notification bhejne ke liye WhatsApp khul gaya!`);
    }

    let activeNoticeModalSr = null;
    function openNoticeModal(sr) {
      const target = clients.find(c => Number(c.sr) === Number(sr));
      if (!target) return;
      activeNoticeModalSr = target.sr;
      const ov = document.getElementById("noticeModalOverlay");
      if (!ov) return;
      const logHit = findLatestNoticeLogForClient(target);
      const activeFlag = hasActiveNotice(target);
      const cleanStatus = String(target.noticeStatus || "").replace(/^active\s*:\s*/i, "").trim();
      const displayType = activeFlag
        ? (cleanStatus || (logHit && logHit.noticeType) || "Active GST Notice")
        : ((logHit && logHit.noticeType) ? `${logHit.noticeType} (Closed)` : (target.noticeStatus || "Closed"));
      const displayDate = target.noticeDate || (logHit && logHit.noticeDate) || "-";
      const dateWithTime = (logHit && logHit.timestamp && displayDate !== "-" && logHit.timestamp.indexOf(displayDate) === 0)
        ? logHit.timestamp
        : (logHit && logHit.timestamp && displayDate === "-" ? logHit.timestamp : displayDate);

      const pill = document.getElementById("noticeModalStatePill");
      if (pill) {
        pill.textContent = activeFlag ? "🔴 Active" : "✅ Closed";
        pill.className = "px-2 py-0.5 rounded-full text-[10px] font-bold " +
          (activeFlag ? "bg-rose-500 text-white" : "bg-emerald-500 text-white");
      }
      document.getElementById("noticeModalClient").textContent = `${target.client}${target.firm ? " — " + target.firm : ""}`;
      document.getElementById("noticeModalGstin").textContent = target.gstin || "-";
      document.getElementById("noticeModalDate").textContent = dateWithTime;
      const ageEl = document.getElementById("noticeModalAge");
      if (ageEl) ageEl.textContent = formatNoticeAge(displayDate);
      document.getElementById("noticeModalStatus").textContent = displayType;
      const descEl = document.getElementById("noticeModalDesc");
      if (descEl) descEl.textContent = describeNoticeType(activeFlag ? displayType : ((logHit && logHit.noticeType) || target.noticeStatus));

      const subjWrap = document.getElementById("noticeModalSubjectWrap");
      const subjEl = document.getElementById("noticeModalSubject");
      const fromEl = document.getElementById("noticeModalFrom");
      if (subjWrap && subjEl) {
        if (logHit && logHit.subject) {
          subjEl.textContent = logHit.subject;
          if (fromEl) fromEl.textContent = logHit.fromEmail ? `From: ${logHit.fromEmail}` : "";
          subjWrap.classList.remove("hidden");
        } else {
          subjWrap.classList.add("hidden");
        }
      }
      const closedInfoEl = document.getElementById("noticeModalClosedInfo");
      if (closedInfoEl) {
        if (!activeFlag) {
          closedInfoEl.textContent = (logHit && logHit.closedAt)
            ? `✅ Closed on: ${logHit.closedAt}`
            : "✅ Yeh notice Closed mark hai";
          closedInfoEl.classList.remove("hidden");
        } else {
          closedInfoEl.classList.add("hidden");
        }
      }

      const closeNoticeBtn = document.getElementById("noticeModalCloseNoticeBtn");
      const closeNotifyBtn = document.getElementById("noticeModalCloseNotifyBtn");
      if (closeNoticeBtn) {
        closeNoticeBtn.textContent = activeFlag ? "✓ Mark Closed" : "✓ Already Closed";
        closeNoticeBtn.disabled = !activeFlag;
        closeNoticeBtn.classList.toggle("opacity-60", !activeFlag);
      }
      if (closeNotifyBtn) {
        closeNotifyBtn.textContent = activeFlag ? "💬 Closed + Notify" : "💬 WhatsApp Notify";
      }
      ov.classList.remove("hidden");
    }

    function closeNoticeModal() {
      const ov = document.getElementById("noticeModalOverlay");
      if (ov) ov.classList.add("hidden");
      activeNoticeModalSr = null;
    }

    let noticeCenterActiveTab = "active";
    function isNoticeCenterOpen() {
      const ov = document.getElementById("noticeCenterModalOverlay");
      return Boolean(ov && !ov.classList.contains("hidden"));
    }

    function openNoticeCenterModal(tabName) {
      if (tabName === "active" || tabName === "closed") noticeCenterActiveTab = tabName;
      const ov = document.getElementById("noticeCenterModalOverlay");
      if (!ov) return;
      renderNoticeCenterModal();
      ov.classList.remove("hidden");
    }

    function closeNoticeCenterModal() {
      const ov = document.getElementById("noticeCenterModalOverlay");
      if (ov) ov.classList.add("hidden");
    }

    function renderNoticeCenterModal() {
      const listEl = document.getElementById("noticeCenterList");
      if (!listEl) return;
      const { active, closed } = getNoticeCenterItems();

      const acEl = document.getElementById("ncActiveCount");
      const ccEl = document.getElementById("ncClosedCount");
      if (acEl) acEl.textContent = active.length;
      if (ccEl) ccEl.textContent = closed.length;

      const tabA = document.getElementById("noticeCenterTabActive");
      const tabC = document.getElementById("noticeCenterTabClosed");
      if (tabA) {
        tabA.className = noticeCenterActiveTab === "active"
          ? "px-3 py-1.5 rounded-lg text-xs font-bold bg-purple-700 text-white shadow-2xs transition"
          : "px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 transition";
      }
      if (tabC) {
        tabC.className = noticeCenterActiveTab === "closed"
          ? "px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-700 text-white shadow-2xs transition"
          : "px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 transition";
      }

      const items = noticeCenterActiveTab === "closed" ? closed : active;
      if (!items.length) {
        listEl.innerHTML = noticeCenterActiveTab === "active"
          ? `<div class="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2.5">
               <div class="text-3xl">🎉</div>
               <div class="font-bold text-slate-800 text-sm">Abhi koi Active GST Notice nahi hai!</div>
               <div class="text-[11px] text-slate-500">Naya notice aate hi yahan dikhega. Fresh check karne ke liye upar <b>🔄 Sync</b> dabayein.</div>
               ${closed.length ? `<div class="pt-1"><button type="button" id="ncJumpClosedBtn" class="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition">✅ Closed Notices dekhein (${closed.length})</button></div>` : ""}
             </div>`
          : `<div class="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
               <div class="text-3xl">📋</div>
               <div class="font-bold text-slate-800 text-sm">Abhi koi Closed Notice record nahi hai.</div>
             </div>`;
        const jumpBtn = document.getElementById("ncJumpClosedBtn");
        if (jumpBtn) jumpBtn.addEventListener("click", () => { noticeCenterActiveTab = "closed"; renderNoticeCenterModal(); });
        return;
      }

      listEl.innerHTML = items.map((it, idx) => {
        const isClosedTab = noticeCenterActiveTab === "closed";
        const isLogOnly = it.kind === "log";
        const ageTxt = formatNoticeAge(it.noticeDate);
        const dateDisplay = (it.timestamp && it.noticeDate !== "-" && it.timestamp.indexOf(it.noticeDate) === 0)
          ? it.timestamp
          : (it.noticeDate !== "-" ? it.noticeDate : (it.timestamp || "-"));
        const desc = describeNoticeType(it.noticeType);
        const badgeHtml = isClosedTab
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">✅ Closed</span>`
          : (isLogOnly
            ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">⚠️ Unmatched Email</span>`
            : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">🔴 Active Notice</span>`);

        return `
          <div class="bg-white rounded-xl border ${isClosedTab ? "border-emerald-200/80" : "border-purple-200"} shadow-2xs p-3.5 space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-extrabold text-slate-900 text-xs sm:text-sm">${escapeNoticeHtml(it.client)}</span>
                  ${badgeHtml}
                </div>
                <div class="text-[11px] text-indigo-700 font-medium mt-0.5">${escapeNoticeHtml(it.firm || "-")}</div>
                <div class="text-[10.5px] font-mono text-slate-500 mt-0.5">GSTIN: <b class="text-slate-700">${escapeNoticeHtml(it.gstin || "-")}</b></div>
              </div>
              <div class="text-right shrink-0">
                <div class="text-[10px] font-semibold text-slate-400 uppercase">📅 Kab Aaya</div>
                <div class="font-mono font-bold text-purple-800 text-[11px]">${escapeNoticeHtml(dateDisplay)}</div>
                ${ageTxt ? `<div class="text-[10px] text-slate-500">${escapeNoticeHtml(ageTxt)}</div>` : ""}
              </div>
            </div>

            <div class="bg-purple-50/80 rounded-lg p-2.5 border border-purple-100 space-y-1">
              <div class="text-[10px] font-bold text-purple-700 uppercase">📌 Kis Chij Ki Notice Hai</div>
              <div class="font-bold text-purple-950 text-xs">${escapeNoticeHtml(it.noticeType)}</div>
              <div class="text-[11px] text-slate-700 leading-snug">${escapeNoticeHtml(desc)}</div>
              ${it.subject ? `<div class="text-[10.5px] text-slate-600 pt-1 border-t border-purple-200/60 break-words"><b>Subject:</b> ${escapeNoticeHtml(it.subject)}</div>` : ""}
              ${it.closedAt ? `<div class="text-[10.5px] font-semibold text-emerald-700 pt-0.5">✅ Closed: ${escapeNoticeHtml(it.closedAt)}</div>` : ""}
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                ${!isClosedTab ? `
                  <button type="button" data-nc-action="close" data-nc-idx="${idx}" class="nc-action-btn px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition shadow-2xs">✓ Mark Closed</button>
                  ${!isLogOnly ? `<button type="button" data-nc-action="closeNotify" data-nc-idx="${idx}" class="nc-action-btn px-3 py-1.5 rounded-lg text-[11px] font-bold bg-teal-600 text-white hover:bg-teal-700 transition shadow-2xs">💬 Closed + Notify</button>` : ""}
                ` : `
                  ${!isLogOnly ? `<button type="button" data-nc-action="notifyOnly" data-nc-idx="${idx}" class="nc-action-btn px-3 py-1.5 rounded-lg text-[11px] font-bold bg-teal-600 text-white hover:bg-teal-700 transition shadow-2xs">💬 WhatsApp Notify</button>` : ""}
                `}
              </div>
              <div class="flex items-center gap-1.5">
                ${!isLogOnly ? `<button type="button" data-nc-action="portal" data-nc-idx="${idx}" class="nc-action-btn px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition">🌐 Portal</button>` : ""}
                ${!isClosedTab ? `<button type="button" data-nc-action="clear" data-nc-idx="${idx}" class="nc-action-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition">✕ Clear</button>` : ""}
              </div>
            </div>
          </div>
        `;
      }).join("");

      listEl.querySelectorAll(".nc-action-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          const action = btn.getAttribute("data-nc-action");
          const idx = parseInt(btn.getAttribute("data-nc-idx"), 10);
          const item = items[idx];
          if (!item) return;
          if (action === "portal" && item.sr != null) {
            closeNoticeCenterModal();
            triggerGstLogin(item.sr);
            return;
          }
          if (action === "notifyOnly" && item.sr != null) {
            const c = clients.find(x => Number(x.sr) === Number(item.sr));
            sendNoticeClosedWhatsApp(c, item.noticeType, item.noticeDate);
            return;
          }
          if (item.kind === "log") {
            closeNoticeLogEntry(item, action === "clear" ? "" : "Closed");
            return;
          }
          if (action === "close") {
            setClientNoticeStatus(item.sr, "Closed", undefined, { messageId: item.messageId, logRow: item.logRow, noticeType: item.noticeType });
          } else if (action === "closeNotify") {
            setClientNoticeStatus(item.sr, "Closed", undefined, { notifyWhatsApp: true, messageId: item.messageId, logRow: item.logRow, noticeType: item.noticeType });
          } else if (action === "clear") {
            setClientNoticeStatus(item.sr, "", "", { messageId: item.messageId, logRow: item.logRow });
          }
        });
      });
    }

    async function closeNoticeLogEntry(entry, nextStatus) {
      if (!entry) return;
      const isClosed = /^closed$/i.test(String(nextStatus || ""));
      const label = isClosed ? "Closed" : "Cleared";
      const nowStamp = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-") +
        " " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
      const idx = (noticeLog || []).findIndex(x =>
        (entry.messageId && x.messageId === entry.messageId) ||
        (entry.logRow && Number(x.logRow) === Number(entry.logRow))
      );
      if (idx > -1) {
        noticeLog[idx].matchStatus = label;
        noticeLog[idx].closedAt = nowStamp;
        saveNoticeLog();
      }
      renderApp();
      if (isNoticeCenterOpen()) renderNoticeCenterModal();
      if (scriptUrl) {
        try {
          const res = await fetch(scriptUrl, {
            method: "POST",
            keepalive: true,
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(withSyncSecret({
              action: "updateNoticeStatus",
              logOnly: true,
              messageId: entry.messageId || "",
              logRow: entry.logRow || 0,
              noticeStatus: isClosed ? "Closed" : ""
            }))
          });
          const data = await res.json().catch(() => ({}));
          if (data && data.status === "ok") {
            showToast(isClosed ? "✅ Notice Closed mark ho gaya aur Sheet update ho gayi!" : "✅ Notice Clear ho gaya!");
            return;
          }
          if (data && data.status === "error") {
            showToast(`⚠️ Local saved, par Sheet update fail: ${data.message || "Apps Script update karein"}`);
            return;
          }
        } catch (e) {}
      }
      showToast(isClosed ? "✅ Notice Closed (local saved)" : "✅ Notice cleared");
    }

    async function setClientNoticeStatus(sr, nextStatus, nextDate, opts) {
      const target = clients.find(c => Number(c.sr) === Number(sr));
      if (!target) return;
      const options = opts || {};
      const prevNoticeLabel = options.noticeType || String(target.noticeStatus || "").replace(/^active\s*:\s*/i, "").trim();
      const prevNoticeDate = target.noticeDate || "";
      const logHit = findLatestNoticeLogForClient(target);
      const msgId = options.messageId || (logHit && logHit.messageId) || "";
      const logRow = options.logRow || (logHit && logHit.logRow) || 0;

      target.noticeStatus = String(nextStatus || "");
      if (nextDate !== undefined) target.noticeDate = String(nextDate || "");
      saveClients();

      // Update local noticeLog copy optimistically so Notice Center reflects Closed right away
      const isClosed = /^closed$/i.test(String(nextStatus || ""));
      const logLabel = isClosed ? "Closed" : (nextStatus ? String(nextStatus) : "Cleared");
      const nowStamp = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }).replace(/ /g, "-") +
        " " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
      const cg = normNoticeGstin(target.gstin);
      const cn = normNoticeName(target.client);
      let logTouched = false;
      (noticeLog || []).forEach(entry => {
        if (!entry) return;
        const hit = (msgId && entry.messageId === msgId) ||
          (logRow && Number(entry.logRow) === Number(logRow)) ||
          (!isLogEntryClosed(entry) && ((cg.length === 15 && normNoticeGstin(entry.gstin) === cg) || (!cg && !entry.gstin && cn && normNoticeName(entry.client) === cn)));
        if (hit) {
          entry.matchStatus = logLabel;
          entry.closedAt = nowStamp;
          logTouched = true;
        }
      });
      if (logTouched) saveNoticeLog();

      closeNoticeModal();
      renderApp();
      if (isNoticeCenterOpen()) renderNoticeCenterModal();

      // Fire Sheet POST with keepalive BEFORE switching to WhatsApp so iOS/Android never suspends it
      const syncPromise = scriptUrl
        ? fetch(scriptUrl, {
            method: "POST",
            keepalive: true,
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(withSyncSecret({
              action: "updateNoticeStatus",
              category: target.category,
              client: target.client,
              gstin: target.gstin,
              noticeStatus: target.noticeStatus,
              noticeDate: target.noticeDate,
              messageId: msgId,
              logRow: logRow
            }))
          }).then(r => r.json().catch(() => ({}))).catch(() => null)
        : Promise.resolve(null);

      if (options.notifyWhatsApp) {
        sendNoticeClosedWhatsApp(target, prevNoticeLabel || (logHit && logHit.noticeType) || "GST Notice", prevNoticeDate || (logHit && logHit.noticeDate) || "");
      }

      const data = await syncPromise;
      if (data && data.status === "ok") {
        if (!options.notifyWhatsApp) {
          showToast(isClosed ? `✅ ${target.client} ka Notice Closed mark ho gaya (Sheet synced)!` : `✅ ${target.client} ka Notice clear ho gaya!`);
        }
        return;
      }
      if (data && data.status === "error") {
        showToast(`⚠️ Local saved, par Sheet sync fail: ${data.message || "Apps Script check karein"}`);
        return;
      }
      if (!options.notifyWhatsApp) {
        showToast(isClosed ? `✅ ${target.client} Notice Closed (local saved)` : `✅ ${target.client} Notice cleared`);
      }
    }

    (function wireNoticeModal() {
      const closeBtn = document.getElementById("closeNoticeModalBtn");
      const ov = document.getElementById("noticeModalOverlay");
      const portalBtn = document.getElementById("noticeModalPortalBtn");
      const clearBtn = document.getElementById("noticeModalClearBtn");
      const closedBtn = document.getElementById("noticeModalCloseNoticeBtn");
      const closeNotifyBtn = document.getElementById("noticeModalCloseNotifyBtn");
      if (closeBtn) closeBtn.addEventListener("click", closeNoticeModal);
      if (ov) ov.addEventListener("click", ev => { if (ev.target === ov) closeNoticeModal(); });
      if (portalBtn) portalBtn.addEventListener("click", () => {
        const sr = activeNoticeModalSr;
        closeNoticeModal();
        if (sr != null) triggerGstLogin(sr);
      });
      if (clearBtn) clearBtn.addEventListener("click", () => {
        if (activeNoticeModalSr != null) setClientNoticeStatus(activeNoticeModalSr, "", "");
      });
      if (closedBtn) closedBtn.addEventListener("click", () => {
        if (activeNoticeModalSr != null) setClientNoticeStatus(activeNoticeModalSr, "Closed");
      });
      if (closeNotifyBtn) closeNotifyBtn.addEventListener("click", () => {
        if (activeNoticeModalSr == null) return;
        const target = clients.find(c => Number(c.sr) === Number(activeNoticeModalSr));
        if (!target) return;
        if (hasActiveNotice(target)) {
          setClientNoticeStatus(activeNoticeModalSr, "Closed", undefined, { notifyWhatsApp: true });
        } else {
          const logHit = findLatestNoticeLogForClient(target);
          closeNoticeModal();
          sendNoticeClosedWhatsApp(target, (logHit && logHit.noticeType) || "GST Notice", target.noticeDate || (logHit && logHit.noticeDate) || "");
        }
      });

      // Notice Center Modal wiring (Client Page Bell Icon popup)
      const ncOv = document.getElementById("noticeCenterModalOverlay");
      const ncClose = document.getElementById("closeNoticeCenterBtn");
      const ncTabA = document.getElementById("noticeCenterTabActive");
      const ncTabC = document.getElementById("noticeCenterTabClosed");
      const ncSync = document.getElementById("noticeCenterSyncBtn");
      const ncFilter = document.getElementById("noticeCenterFilterTableBtn");
      if (ncClose) ncClose.addEventListener("click", closeNoticeCenterModal);
      if (ncOv) ncOv.addEventListener("click", ev => { if (ev.target === ncOv) closeNoticeCenterModal(); });
      if (ncTabA) ncTabA.addEventListener("click", () => { noticeCenterActiveTab = "active"; renderNoticeCenterModal(); });
      if (ncTabC) ncTabC.addEventListener("click", () => { noticeCenterActiveTab = "closed"; renderNoticeCenterModal(); });
      if (ncSync) ncSync.addEventListener("click", async () => {
        showToast("🔄 Sheet se fresh notices sync ho rahe hain...");
        await syncFromGoogleSheet(false, false, true);
        renderNoticeCenterModal();
        showToast("✅ Notices update ho gaye!");
      });
      if (ncFilter) ncFilter.addEventListener("click", () => {
        showInactive = false;
        activeStatusFilter = activeStatusFilter === "NOTICE" ? "ALL" : "NOTICE";
        closeNoticeCenterModal();
        renderApp();
        showToast(activeStatusFilter === "NOTICE" ? "🔔 Table me sirf Active Notices wale clients" : "📋 Sabhi clients");
      });
    })();

    function getCurrentlyFilteredClients() {
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch = c => !q || (
        c.client.toLowerCase().includes(q) || c.firm.toLowerCase().includes(q) ||
        c.gstin.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) ||
        c.reference.toLowerCase().includes(q) || c.mobile.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q));
      if (showInactive) return clients.filter(c => isInactive(c) && (!excludeRovFilter || !(Number(c.rov || 0) > 0)) && matchesSearch(c));
      const tabFiltered = clients.filter(c => !isInactive(c) && (activeTab === "ALL" || c.category === activeTab));
      return tabFiltered.filter(c => {
        if (activeClientType === "ETSY" && c.clientType !== "Etsy Client") return false;
        if (activeClientType === "REGULAR" && c.clientType !== "Regular Client") return false;
        const freeApne = typeof isApneFreeClient === "function" && isApneFreeClient(c);
        if (activeDueFilter === "RED" && (freeApne || !(c.dueMon > 1))) return false;
        if (activeDueFilter === "YELLOW" && (freeApne || c.dueMon !== 1)) return false;
        if (activeDueFilter === "GREEN" && !freeApne && c.dueMon !== 0) return false;
        if (!matchesRefGroup(c.reference, activeRefFilter)) return false;
        if (activeStatusFilter === "PENDING" && c.filed) return false;
        if (activeStatusFilter === "FILED" && !c.filed) return false;
        if (activeStatusFilter === "NOTICE" && !hasActiveNotice(c)) return false;
        if (activeStatusFilter === "ROV" && !(Number(c.rov || 0) > 0)) return false;
        if (excludeRovFilter && Number(c.rov || 0) > 0) return false;
        if (!q) return true;
        return (
          c.client.toLowerCase().includes(q) ||
          c.firm.toLowerCase().includes(q) ||
          c.gstin.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q) ||
          c.reference.toLowerCase().includes(q) ||
          c.mobile.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q)
        );
      });
    }

    function updateSummaryCardStyles() {
      const allCard = document.getElementById("cardAllBtn");
      const filedCard = document.getElementById("cardFiledBtn");
      const pendingCard = document.getElementById("cardPendingBtn");

      allCard.className = "text-left bg-white rounded-2xl p-5 shadow-xs border cursor-pointer transition flex items-center justify-between " +
        (activeStatusFilter === "ALL" ? "border-indigo-500 ring-2 ring-indigo-500/15 bg-indigo-50/10" : "border-slate-200 hover:border-slate-300");

      filedCard.className = "text-left bg-white rounded-2xl p-5 shadow-xs border cursor-pointer transition flex items-center justify-between " +
        (activeStatusFilter === "FILED" ? "border-emerald-500 ring-2 ring-emerald-500/15 bg-emerald-50/10" : "border-slate-200 hover:border-emerald-300");

      pendingCard.className = "text-left bg-white rounded-2xl p-5 shadow-xs border cursor-pointer transition flex items-center justify-between " +
        (activeStatusFilter === "PENDING" ? "border-amber-500 ring-2 ring-amber-500/15 bg-amber-50/10" : "border-slate-200 hover:border-amber-300");
    }

    function renderApp() {
      updateSummaryCardStyles();
      const activeList = clients.filter(c => !isInactive(c));
      document.getElementById("tabCountAll").textContent = activeList.length;
      document.getElementById("tabCountPaid").textContent = activeList.filter(c => c.category === "PAID CLINTS").length;
      document.getElementById("tabCountApne").textContent = activeList.filter(c => c.category === "Apne").length;
      document.getElementById("typeCountEtsy").textContent = activeList.filter(c => c.clientType === "Etsy Client").length;
      document.getElementById("typeCountReg").textContent = activeList.filter(c => c.clientType === "Regular Client").length;
      document.getElementById("inactiveCount").textContent = clients.filter(isInactive).length;
      const inBtn = document.getElementById("inactiveClBtn");
      inBtn.className = "px-3 py-1.5 rounded-lg text-xs font-bold transition " + (showInactive ? "bg-slate-700 text-white ring-2 ring-offset-1 ring-slate-700" : "bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200");

      const tabFiltered = activeList.filter(c => activeTab === "ALL" || c.category === activeTab);
      const totalCount = tabFiltered.length;
      const filedCount = tabFiltered.filter(c => c.filed).length;
      const pendingCount = totalCount - filedCount;

      document.getElementById("totalCount").textContent = totalCount;
      document.getElementById("filedCount").textContent = filedCount;
      document.getElementById("pendingCount").textContent = pendingCount;

      document.getElementById("dueRedCount").textContent = tabFiltered.filter(c => !isApneFreeClient(c) && c.dueMon > 1).length;
      document.getElementById("dueYellowCount").textContent = tabFiltered.filter(c => !isApneFreeClient(c) && c.dueMon === 1).length;
      document.getElementById("dueGreenCount").textContent = tabFiltered.filter(c => isApneFreeClient(c) || c.dueMon === 0).length;

      // Quick filter counts (Notices Center active count / ROV Balance)
      const noticeCountEl = document.getElementById("quickNoticeCount");
      const rovCountEl = document.getElementById("quickRovCount");
      const withoutRovCountEl = document.getElementById("quickWithoutRovCount");
      const withoutRovBtn = document.getElementById("filterWithoutRovBtn");
      const totalActiveNotices = getNoticeCenterItems().active.length;
      if (noticeCountEl) {
        noticeCountEl.textContent = totalActiveNotices;
        noticeCountEl.className = totalActiveNotices > 0
          ? "inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold bg-rose-600 text-white animate-pulse"
          : "inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold bg-purple-600 text-white";
      }
      const rovPositiveCount = tabFiltered.filter(c => Number(c.rov || 0) > 0).length;
      if (rovCountEl) rovCountEl.textContent = rovPositiveCount;
      if (withoutRovCountEl) withoutRovCountEl.textContent = tabFiltered.length - rovPositiveCount;
      if (withoutRovBtn) {
        withoutRovBtn.className = excludeRovFilter
          ? "px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 text-white border border-rose-600 ring-2 ring-offset-1 ring-rose-500 shadow-xs transition"
          : "px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200/80 hover:bg-rose-100 transition";
      }

      document.querySelectorAll(".status-quick-btn").forEach(b => {
        const q = b.getAttribute("data-quick");
        const on = activeStatusFilter === q;
        b.classList.toggle("ring-2", on);
        b.classList.toggle("ring-offset-1", on);
        b.classList.toggle("ring-purple-500", on && q === "NOTICE");
        b.classList.toggle("ring-emerald-500", on && q === "ROV");
      });

      const filtered = getCurrentlyFilteredClients();
      document.getElementById("visibleClientCount").textContent = filtered.length;

      const tbody = document.getElementById("clientTableBody");
      if (filtered.length === 0) {
        if (clients.length === 0) {
          tbody.innerHTML = `<tr><td colspan="8" class="text-center py-12 px-4">
            <div class="max-w-md mx-auto space-y-2.5">
              <div class="text-3xl">☁️</div>
              <div class="text-sm font-bold text-slate-800">Google Sheet Connect karke Clients Load karein</div>
              <div class="text-xs text-slate-500">Privacy ke liye koi client data app me hardcoded nahi hai. Apna Apps Script Web App URL dalte hi saare clients turant sync hokar device me save ho jayenge.</div>
              <div class="pt-1">
                <button type="button" id="emptyStateOpenSyncBtn" class="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition">⚙️ Sheet Sync Setup Kholien</button>
              </div>
            </div>
          </td></tr>`;
          const esBtn = document.getElementById("emptyStateOpenSyncBtn");
          if (esBtn) esBtn.addEventListener("click", () => {
            const ov = document.getElementById("syncSetupModalOverlay");
            if (ov) ov.classList.remove("hidden");
          });
        } else {
          tbody.innerHTML = `<tr><td colspan="8" class="text-center py-10 text-slate-400">Koi client nahi mila. Filter reset karein.</td></tr>`;
        }
        return;
      }

      tbody.innerHTML = filtered.map(c => {
        const tabBadge = c.category === "PAID CLINTS"
          ? `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200/80">#${cgEsc(c.sheetSr)}</span>`
          : `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-teal-50 text-teal-800 border border-teal-200">#${cgEsc(c.sheetSr)} Apne</span>`;

        const isFreeAcc = isApneFreeClient(c);
        let dueBadge = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80">0 Due</span>`;
        if (isFreeAcc) {
          dueBadge = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">🆓 Free Account</span>`;
        } else if (c.dueMon > 1) {
          dueBadge = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">🔴 ${Number(c.dueMon)} Mon</span>`;
        } else if (c.dueMon === 1) {
          dueBadge = `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">🟡 1 Mon</span>`;
        }

        const noticeBadge = hasActiveNotice(c)
          ? `<div class="mt-1"><button type="button" data-notice-sr="${cgEsc(c.sr)}" title="${escapeNoticeHtml(c.noticeStatus || '')} (${escapeNoticeHtml(c.noticeDate || '')}) — click karke details dekhein ya Closed karein" class="notice-badge-btn inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300 hover:bg-purple-200 cursor-pointer transition">🔔 ${escapeNoticeHtml(formatShortNoticeBadge(c))}</button></div>`
          : (isClosedNotice(c)
            ? `<div class="mt-1"><button type="button" data-notice-sr="${cgEsc(c.sr)}" title="Notice Closed (${escapeNoticeHtml(c.noticeDate || '')}) — click karke details dekhein ya client ko WhatsApp notify karein" class="notice-badge-btn inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer transition">✅ Notice Closed${c.noticeDate ? " • " + escapeNoticeHtml(String(c.noticeDate).replace(/-20\d\d$/, "")) : ""}</button></div>`
            : "");

        const statusBtn = c.filed
          ? `<button type="button" data-sr="${cgEsc(c.sr)}" class="toggle-status-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition"><span>✓ Filed</span></button>`
          : `<button type="button" data-sr="${cgEsc(c.sr)}" class="toggle-status-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition"><span>⏳ Pending</span></button>`;

        return `
          <tr class="client-dir-row hover:bg-slate-50/80 transition border-b border-slate-100">
            <td class="col-sr py-3 px-2 text-xs font-semibold text-slate-500">${tabBadge}</td>
            <td class="col-client py-3 px-2 cursor-pointer master-etsy-btn" data-masteretsy-sr="${cgEsc(c.sr)}" role="button" tabindex="0" aria-label="Master Etsy: ${cgEsc(c.client || '')}">
              <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                <span class="font-semibold text-slate-900 text-xs sm:text-[13px] break-words">${cgEsc(c.client)}</span>
                ${isInactive(c) ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-300">🚫 Inactive</span>` : ""}
                ${c.clientType === "Etsy Client"
                  ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200/80">🛍️ Etsy</span>`
                  : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-50 text-sky-800 border border-sky-200/80">🏢 Regular</span>`}
              </div>
              <div class="text-xs text-indigo-600 font-medium mt-0.5 truncate">${cgEsc(c.firm || "-")}</div>
              <div class="client-dir-addr text-[11px] text-slate-400 truncate">${cgEsc(c.address || "-")}</div>
            </td>
            <td class="col-gstin py-3 px-2">
              <button type="button" data-edit-sr="${cgEsc(c.sr)}" aria-label="Edit GSTIN" class="edit-client-btn inline-block font-mono text-[11px] font-semibold text-slate-800 bg-slate-100/80 px-1.5 py-0.5 rounded-md border border-slate-200/60 cursor-pointer">${cgEsc(c.gstin || "-")}</button>
              <div class="text-[11px] text-slate-500 mt-1 font-mono truncate">ID: <span class="font-semibold text-slate-700">${cgEsc(c.id || "-")}</span></div>
            </td>
            <td class="col-ref py-3 px-2">
              <div class="text-xs font-medium text-slate-800 leading-snug break-words">${cgEsc(c.reference || "-")}</div>
              <button type="button" data-contact-sr="${cgEsc(c.sr)}" title="Call ya WhatsApp options" class="client-contact-trigger text-[11px] text-slate-500 hover:text-indigo-700 font-mono mt-0.5 bg-transparent border-0 p-0 cursor-pointer">📞 ${cgEsc(c.mobile || "-")}</button>
            </td>
            <td class="col-due py-3 px-2 text-center">
              ${dueBadge}
              ${noticeBadge}
              <div class="client-dir-pt text-[10.5px] ${isFreeAcc ? 'text-teal-700 font-medium' : 'text-slate-500'} mt-1 font-mono">${isFreeAcc ? 'PT: <b>FREE</b>' : `PT: <b class="text-slate-700">${cgEsc(c.ptDate || "-")}</b>`}</div>
            </td>
            <td class="col-rov py-3 px-2 text-right font-mono text-xs font-semibold ${c.rov > 0 ? 'text-slate-900' : 'text-slate-400'}">
              ₹${Number(c.rov || 0).toLocaleString('en-IN')}
            </td>
            <td class="col-status py-3 px-2 text-center">${statusBtn}</td>
            <td class="col-actions py-3 px-2 text-right">
              <div class="client-dir-actions flex items-center justify-end gap-1 flex-wrap">
                <button type="button" data-files-sr="${c.sr}" title="Drive, Documents aur Etsy options" class="client-files-btn inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200/80 transition">
                  <span>📁 Files</span><span class="text-[9px] text-slate-500">▾</span>
                </button>
                <button type="button" data-login-sr="${c.sr}" title="App ke andar GST Portal khulega, ID/password auto-fill + GSTR-1 / GSTR-3B buttons" class="gst-login-btn inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-2xs transition">
                  <span>🌐 Portal Login</span>
                </button>
                <button type="button" data-wa-sr="${c.sr}" title="WhatsApp reminder" class="client-wa-btn inline-flex items-center gap-0.5 px-1.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition">
                  ${WA_ICON_SVG}<span class="text-[9px]">▾</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join("");

      document.querySelectorAll(".toggle-status-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          openFilingStatusOption(parseInt(btn.getAttribute("data-sr"), 10), btn);
        });
      });

      document.querySelectorAll(".client-files-btn").forEach(btn => {
        btn.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openFilesMenu(btn.getAttribute("data-files-sr"), btn);
        });
      });

      document.querySelectorAll(".master-etsy-btn").forEach(btn => {
        const open = () => openClientInMasterEtsyEditor(parseInt(btn.getAttribute("data-masteretsy-sr"), 10));
        btn.addEventListener("click", open);
        btn.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } });
      });

      document.querySelectorAll(".gst-login-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          triggerGstLogin(parseInt(btn.getAttribute("data-login-sr"), 10));
        });
      });

      document.querySelectorAll(".client-wa-btn").forEach(btn => {
        btn.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openWaMenu(btn.getAttribute("data-wa-sr"), btn);
        });
      });

      document.querySelectorAll(".client-contact-trigger").forEach(btn => {
        btn.addEventListener("click", ev => { ev.stopPropagation(); openContactMenu(parseInt(btn.getAttribute("data-contact-sr"), 10), btn); });
      });

      document.querySelectorAll(".notice-badge-btn").forEach(btn => {
        btn.addEventListener("click", ev => {
          ev.stopPropagation();
          openNoticeModal(parseInt(btn.getAttribute("data-notice-sr"), 10));
        });
      });

      document.querySelectorAll(".edit-client-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          openEditModal(parseInt(btn.getAttribute("data-edit-sr"), 10));
          document.getElementById("formGstin").focus();
        });
      });

    }

    // Browser ki chhupi hui validation ("Please fill out this field") ki jagah apna saaf message
    (function setupClientFormValidationHints() {
      const form = document.getElementById("clientForm");
      if (!form) return;
      form.addEventListener("invalid", (ev) => {
        const el = ev.target;
        if (!el) return;
        const label = el.id ? el.id.replace(/^form/, "") : "field";
        showToast(`⚠️ ${label} sahi nahi hai — ek baar check karein`);
        try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) {}
      }, true);
    })();

    function openAddModal() {
      updateReferenceSuggestions();
      window.__cloudGstPendingNewClientDocs = null;
      document.getElementById("modalTitle").textContent = "+ Add New GST Client";
      document.getElementById("modalSubtitle").textContent = "Naye client ki details bharein";
      document.getElementById("formClientSr").value = "";
      const initCat = activeTab === "Apne" ? "Apne" : "PAID CLINTS";
      document.getElementById("formCategory").value = initCat;
      document.getElementById("formClientType").value = "Etsy Client";
      document.getElementById("formStatus").value = "Active";
      document.getElementById("formClientName").value = "";
      document.getElementById("formFirm").value = "";
      document.getElementById("formGstin").value = "";
      document.getElementById("formClientId").value = "";
      document.getElementById("formPassword").value = ""; document.getElementById("formPassword").dataset.locked = "";
      document.getElementById("formMobile").value = "";
      document.getElementById("formReference").value = "";
      document.getElementById("formRDate").value = formatDdmmyyyyMon(new Date());
      document.getElementById("formPtDate").value = (initCat === "Apne" && Number(defaultFeeRates.apne || 0) === 0) ? "FREE" : getDefaultMonthEndPtDate(new Date());
      document.getElementById("formDueMon").value = 0;
      document.getElementById("formRov").value = 0;
      const fnS = document.getElementById("formNoticeStatus"); if (fnS) fnS.value = "";
      const fnD = document.getElementById("formNoticeDate"); if (fnD) fnD.value = "";
      document.getElementById("formAddress").value = "";
      document.getElementById("formDriveFolder").value = "";
      document.getElementById("clientModalOverlay").classList.remove("hidden");
    }

    function openEditModal(sr) {
      const target = findClientBySr(sr);
      if (!target) return;
      document.getElementById("modalTitle").textContent = `Edit Client: ${target.client}`;
      document.getElementById("modalSubtitle").textContent = `${target.firm} (${target.category} #${target.sheetSr})`;
      document.getElementById("formClientSr").value = String(target.sr);
      document.getElementById("formCategory").value = target.category || "PAID CLINTS";
      document.getElementById("formClientType").value = target.clientType || "Etsy Client";
      document.getElementById("formStatus").value = isInactive(target) ? "Inactive" : "Active";
      document.getElementById("formClientName").value = target.client || "";
      document.getElementById("formFirm").value = target.firm || "";
      document.getElementById("formGstin").value = target.gstin || "";
      document.getElementById("formClientId").value = target.id || "";
      { const pf = document.getElementById("formPassword"); pf.value = ""; pf.dataset.locked = ""; pf.placeholder = "e.g. Zara@1234";
        if (isEnc(target.password)) {
          getClientPw(target).then(v => { if (v === null) { pf.dataset.locked = "1"; pf.placeholder = "🔒 App password se unlock karke dekhein"; } else pf.value = v; });
        } else pf.value = target.password || ""; }
      document.getElementById("formMobile").value = target.mobile || "";
      document.getElementById("formReference").value = target.reference || "";
      document.getElementById("formRDate").value = target.rDate || "";
      document.getElementById("formPtDate").value = target.ptDate || "";
      document.getElementById("formDueMon").value = Number(target.dueMon || 0);
      document.getElementById("formRov").value = Number(target.rov || 0);
      const fnS = document.getElementById("formNoticeStatus"); if (fnS) fnS.value = target.noticeStatus || "";
      const fnD = document.getElementById("formNoticeDate"); if (fnD) fnD.value = target.noticeDate || "";
      document.getElementById("formAddress").value = target.address || "";
      document.getElementById("formDriveFolder").value = target.driveUrl || "";
      document.getElementById("clientModalOverlay").classList.remove("hidden");
    }

    function closeClientModal() {
      document.getElementById("clientModalOverlay").classList.add("hidden");
      window.__cloudGstPendingNewClientDocs = null;
    }

    document.getElementById("openAddModalBtn").addEventListener("click", openAddModal);
    {
      const scanBtn = document.getElementById("scanDriveCertsBtn");
      if (scanBtn) scanBtn.addEventListener("click", scanDriveGstCerts);
    }
    document.getElementById("formCategory").addEventListener("change", e => {
      if (e.target.value === "Apne" && Number(defaultFeeRates.apne || 0) === 0) {
        document.getElementById("formPtDate").value = "FREE";
        document.getElementById("formDueMon").value = 0;
      } else if (String(document.getElementById("formPtDate").value || "").trim().toUpperCase() === "FREE") {
        document.getElementById("formPtDate").value = getDefaultMonthEndPtDate(new Date());
      }
    });
    document.getElementById("closeModalBtn").addEventListener("click", closeClientModal);
    document.getElementById("cancelModalBtn").addEventListener("click", closeClientModal);

    document.getElementById("clientForm").addEventListener("submit", async e => {
      e.preventDefault();
      const saveBtnEl = document.getElementById("saveClientBtn");
      if (saveBtnEl && saveBtnEl.disabled) return; // double click se do save na jaye

      const srVal = document.getElementById("formClientSr").value;
      const category = document.getElementById("formCategory").value;
      const clientType = document.getElementById("formClientType").value;
      const status = document.getElementById("formStatus").value === "Inactive" ? "Inactive" : "Active";
      const clientName = document.getElementById("formClientName").value.trim().toUpperCase();
      const firm = document.getElementById("formFirm").value.trim().toUpperCase();
      const gstin = document.getElementById("formGstin").value.trim().toUpperCase();
      const id = document.getElementById("formClientId").value.trim();
      const password = document.getElementById("formPassword").value.trim();
      const pwField = document.getElementById("formPassword");
      let storedPw;
      if (pwField.dataset.locked === "1" && !password) storedPw = undefined;
      else storedPw = password ? await encPw(password) : ""; // LocalStorage me hamesha AES-GCM encrypted save hota hai (Sheet sync me HTTPS ke liye decrypt hota hai)
      const mobile = document.getElementById("formMobile").value.trim();
      const reference = document.getElementById("formReference").value.trim();
      const rDate = document.getElementById("formRDate").value.trim() || formatDdmmyyyyMon(new Date());
      const rawPtDate = document.getElementById("formPtDate").value.trim();
      const isApneFreeSubmit = category === "Apne" && Number(defaultFeeRates.apne || 0) === 0;
      const ptDate = isApneFreeSubmit ? "FREE" : rawPtDate;
      // Number input me comma / space / khaali value aane par browser chup-chaap submit rok deta tha —
      // isliye ab khud saaf karte hain ("1,200" bhi 1200)
      const numOf = (v) => {
        const n = Number(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
        return isFinite(n) ? n : 0;
      };
      const dueMon = isApneFreeSubmit ? 0 : Math.min(36, Math.max(0, Math.round(numOf(document.getElementById("formDueMon").value))));
      const rov = Math.max(0, numOf(document.getElementById("formRov").value));
      const noticeStatus = ((document.getElementById("formNoticeStatus") || {}).value || "").trim();
      const noticeDate = ((document.getElementById("formNoticeDate") || {}).value || "").trim();
      const address = document.getElementById("formAddress").value.trim();
      const driveUrl = document.getElementById("formDriveFolder").value.trim();

      if (!clientName) {
        showToast("⚠️ Client ka naam khaali hai — naam bharein");
        const el = document.getElementById("formClientName");
        if (el) { el.focus(); el.classList.add("ring-2", "ring-rose-400"); setTimeout(() => el.classList.remove("ring-2", "ring-rose-400"), 2500); }
        return;
      }
      if (!firm) {
        showToast("⚠️ Firm ka naam khaali hai — firm bharein");
        const el = document.getElementById("formFirm");
        if (el) { el.focus(); el.classList.add("ring-2", "ring-rose-400"); setTimeout(() => el.classList.remove("ring-2", "ring-rose-400"), 2500); }
        return;
      }
      if (saveBtnEl) { saveBtnEl.disabled = true; saveBtnEl.dataset.oldText = saveBtnEl.textContent; saveBtnEl.textContent = "Saving…"; }

      let pendingPushAction = null;
      let pendingPushObj = null;
      let okMsg = "";

      if (srVal) {
        // sr kabhi string hota hai (Sheet se aane par), isliye Number() se compare — pehle yahan silent fail hota tha
        const target = clients.find(c => Number(c.sr) === Number(srVal));
        if (!target) {
          showToast("⚠️ Ye client record nahi mila (list refresh ho gayi hogi) — modal band karke dobara Edit dabayein");
          if (saveBtnEl) { saveBtnEl.disabled = false; saveBtnEl.textContent = saveBtnEl.dataset.oldText || "Save Changes"; }
          return;
        }
        if (target) {
          const oldKey = getClientKey(target);
          const originalIdentity = { client: target.client, gstin: target.gstin || "" };
          target.category = category;
          target.clientType = clientType;
          target.status = status;
          target.client = clientName;
          target.firm = firm;
          target.gstin = gstin;
          target.id = id;
          if (storedPw !== undefined) target.password = storedPw;
          target.mobile = mobile;
          target.reference = reference;
          target.rDate = rDate;
          target.ptDate = ptDate;
          target.dueMon = dueMon;
          target.rov = rov;
          target._rovLocal = true; target._rovTs = Date.now();
          target.noticeStatus = noticeStatus;
          target.noticeDate = noticeDate;
          target.address = address;
          target.driveUrl = driveUrl;
          const newKey = getClientKey(target);
          if (oldKey !== newKey) {
            migrateClientKeyAcrossMaps(oldKey, newKey);
            saveFeeState();
            saveMasterWorkbooks();
          }
          pendingPushAction = "update";
          pendingPushObj = Object.assign({}, target, { explicitNoticeEdit: true, originalIdentity });
          okMsg = `${clientName} Sheet me update ho gaya!`;
        }
      } else {
        const maxSr = clients.reduce((m, c) => Math.max(m, c.sr), 0);
        const catCount = clients.filter(c => c.category === category).length;
        const newObj = {
          sr: maxSr + 1,
          sheetSr: catCount + 1,
          category: category,
          clientType: clientType,
          status: status,
          client: clientName,
          id: id,
          password: storedPw === undefined ? "" : storedPw,
          gstin: gstin,
          firm: firm,
          mobile: mobile,
          rDate: rDate,
          filed: false,
          ptDate: ptDate,
          dueMon: dueMon,
          noticeStatus: noticeStatus,
          noticeDate: noticeDate,
          rov: rov,
          activeM: "",
          reference: reference,
          address: address,
          driveUrl: driveUrl
        };
        clients.unshift(newObj);
        pendingPushAction = "add";
        pendingPushObj = newObj;
        okMsg = `Naya client ${clientName} Sheet me add ho gaya!`;
      }

      const pendingSharedDocs = (!srVal && Array.isArray(window.__cloudGstPendingNewClientDocs) && window.__cloudGstPendingNewClientDocs.length)
        ? window.__cloudGstPendingNewClientDocs.slice()
        : null;
      window.__cloudGstPendingNewClientDocs = null;

      try {
        saveClients();
        closeClientModal();
        renderApp();
        if (typeof renderPortalPage === "function") renderPortalPage();
        if (pendingPushAction && pendingPushObj) {
          const syncRes = await pushClientToSheet(pendingPushAction, pendingPushObj, { silent: true });
          if (pendingSharedDocs && typeof window.cloudGstUploadSharedDocsToClient === "function") {
            if (!scriptUrl) {
              showToast(`✅ ${clientName} add ho gaya (Document upload ke liye Sheet Sync URL set karein)`);
            } else {
              showToast(`⏳ ${clientName} add ho gaya — GST paper Drive > Documents me upload ho raha hai...`);
              const up = await window.cloudGstUploadSharedDocsToClient(pendingPushObj, pendingSharedDocs);
              const sheetPart = syncRes.ok ? `✅ ${okMsg}` : `⚠️ ${clientName} browser me save hua (Sheet Sync FAIL: ${syncRes.message})`;
              const docPart = up.ok && !up.failed.length
                ? `📎 ${up.ok}/${up.total} GST paper Drive > Documents me save!`
                : `⚠️ Document upload: ${up.ok}/${up.total} saved${up.failed.length ? " (" + up.failed.join(" | ") + ")" : ""}`;
              showStickyToast(`${sheetPart} • ${docPart}`, up.failed.length || !syncRes.ok ? 8000 : 5500);
            }
          } else if (syncRes.ok) {
            showToast(`✅ ${okMsg}`);
          } else {
            showToast(`⚠️ ${clientName} browser me save hua, par Sheet Sync FAIL (${syncRes.message})!`);
          }
        } else {
          showToast("✅ Save ho gaya");
        }
      } catch (err) {
        showToast("❌ Save me error: " + ((err && err.message) || "unknown") + " — dobara try karein");
      } finally {
        if (saveBtnEl) { saveBtnEl.disabled = false; saveBtnEl.textContent = saveBtnEl.dataset.oldText || "Save Changes"; }
      }
    });

    // Robust GST Certificate PDF Parser (With Full Address Extraction)
    function parseGstCertificateText(rawText, filename) {
      const text = String(rawText || "").replace(/\r/g, "\n");
      const out = { gstin: "", client: "", firm: "", address: "", pin: "", rDate: formatDdmmyyyyMon(new Date()) };

      // 1. GSTIN (15 characters)
      const gstMatch = text.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/i);
      if (gstMatch) out.gstin = gstMatch[1].toUpperCase();

      // 2. Legal Name (Client Name) - Multiple fallback strategies
      const legalPatterns = [
        /Legal\s+Name\s*[:\-]?\s*([A-Za-z0-9\s.&()-]+?)(?=\s*(?:2\.|Trade|Additional|Constitution|\n|$))/i,
        /1\.\s*Legal\s+Name\s+([A-Za-z\s]+?)(?=\s*(?:2\.|Trade|\n|$))/i,
        /Details\s+of\s+Proprietor[\s\S]*?Name\s+([A-Za-z\s]+?)(?=\s*Designation|\n)/i
      ];
      for (const pat of legalPatterns) {
        const m = text.match(pat);
        if (m && m[1] && m[1].trim()) {
          out.client = m[1].replace(/[0-9]+$/g, "").replace(/\s+/g, " ").trim().toUpperCase();
          break;
        }
      }

      // If text extraction yielded no name (e.g. image/scanned PDF), use file name
      if (!out.client || out.client === "0") {
        const cleanBase = filename.replace(/\.pdf$/i, "").replace(/GST|Registration|Certificate|REG-06/gi, "").replace(/[-_]/g, " ").trim();
        if (cleanBase.length > 2) {
          out.client = cleanBase.toUpperCase();
        } else {
          out.client = "NEW CLIENT (" + (out.gstin || "REG-06") + ")";
        }
      }

      // 3. Trade Name (Firm Name)
      const tradePatterns = [
        /Trade\s+Name(?:,\s*if\s*any)?\s*[:\-]?\s*([A-Za-z0-9\s.&()-]+?)(?=\s*(?:3\.|Additional|Constitution|\n|$))/i,
        /2\.\s*Trade\s+Name[^\n]*\s+([A-Za-z0-9\s.&()-]+?)(?=\s*(?:3\.|Additional|\n|$))/i
      ];
      for (const pat of tradePatterns) {
        const m = text.match(pat);
        if (m && m[1] && m[1].trim()) {
          out.firm = m[1].replace(/\s+/g, " ").trim().toUpperCase();
          break;
        }
      }
      if (!out.firm) out.firm = out.client;

      // 4. Address of Principal Place of Business
      const addrMatch = text.match(/5\.\s*Address\s+of\s+Principal\s+Place\s+of\s+Business([\s\S]*?)(?=\s*(?:6\.|Date\s+of\s+Liability|Annexure|Signature|$))/i);
      if (addrMatch) {
        let rawAddr = addrMatch[1];
        rawAddr = rawAddr.replace(/Building\s+No\.?\/Flat\s+No\.?\s*:\s*/gi, "");
        rawAddr = rawAddr.replace(/Road\/Street\s*:\s*/gi, ", ");
        rawAddr = rawAddr.replace(/City\/Town\/Village\s*:\s*/gi, ", ");
        rawAddr = rawAddr.replace(/District\s*:\s*/gi, ", ");
        rawAddr = rawAddr.replace(/State\s*:\s*/gi, ", ");
        rawAddr = rawAddr.replace(/PIN\s+Code\s*:\s*/gi, " - ");
        rawAddr = rawAddr.replace(/[\r\n]+/g, " ");
        rawAddr = rawAddr.replace(/\s*,\s*/g, ", ");
        rawAddr = rawAddr.replace(/^\s*0\s*,?\s*/, "");
        out.address = rawAddr.replace(/\s+/g, " ").trim().replace(/^,|,$/g, "");
      }

      // 4B. PIN Code
      const pinMatch = text.match(/\b(2[0-9]{5})\b/);
      if (pinMatch) {
        out.pin = pinMatch[1];
        if (!out.address) out.address = `PIN: ${pinMatch[1]}`;
      }

      // 5. Date of Registration (DD/MM/YYYY)
      const dateMatch = text.match(/Date\s+of\s+issue\s+of\s+Certificate\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{4})/i) ||
                        text.match(/\b(\d{2}\/\d{2}\/202\d)\b/);
      if (dateMatch) {
        const parts = dateMatch[1].split("/");
        if (parts.length === 3) {
          const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
          const mIdx = parseInt(parts[1], 10) - 1;
          if (mIdx >= 0 && mIdx < 12) {
            out.rDate = `${parts[0]}-${months[mIdx]}-${parts[2]}`;
          }
        }
      }

      return out;
    }

    // Auto-Add from GST Certificate PDF
    document.getElementById("quickHeaderCertInput").addEventListener("change", async e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      showToast(`⏳ ${file.name} padha ja raha hai...`);

      let extracted = { gstin: "", client: "", firm: "", pin: "", rDate: formatDdmmyyyyMon(new Date()) };

      try {
        if (window.pdfjsLib && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
          const buf = await file.arrayBuffer();
          const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
          let text = "";
          for (let i = 1; i <= Math.min(pdf.numPages, 3); i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            text += content.items.map(it => it.str).join(" ") + "\n";
          }
          extracted = parseGstCertificateText(text, file.name);
        } else {
          extracted = parseGstCertificateText("", file.name);
        }
      } catch (err) {
        extracted = parseGstCertificateText("", file.name);
      }

      const clientName = extracted.client.trim();
      const firm = extracted.firm.trim();
      const gstin = extracted.gstin.trim();
      const firstWord = clientName.split(" ")[0].replace(/[^A-Za-z]/g, "");
      const cleanWord = firstWord ? firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase() : "Client";
      const autoId = `Ad${cleanWord}${new Date().getFullYear()}`;

      // Check if client with this name or GSTIN already exists
      const existing = clients.find(c => gstin ? String(c.gstin || "").trim().toUpperCase() === gstin : cleanClientKeyName(c.client) === cleanClientKeyName(clientName));
      if (existing) {
        showToast(`⚠️ ${clientName} pehle se list me maujood hai!`);
        searchQuery = clientName;
        document.getElementById("searchInput").value = clientName;
        renderApp();
        e.target.value = "";
        return;
      }

      const maxSr = clients.reduce((m, c) => Math.max(m, c.sr), 0);
      const catCount = clients.filter(c => c.category === "PAID CLINTS").length;

      const newClient = {
        sr: maxSr + 1,
        sheetSr: catCount + 1,
        category: "PAID CLINTS",
        clientType: (firm.includes("RUGS") || firm.includes("CARPET")) ? "Etsy Client" : "Regular Client",
        status: "Active",
        client: clientName,
        id: autoId,
        password: "",
        gstin: gstin,
        firm: firm,
        mobile: "",
        rDate: extracted.rDate,
        filed: false,
        ptDate: getDefaultMonthEndPtDate(new Date()),
        dueMon: 0,
        noticeStatus: "",
        noticeDate: "",
        rov: 0,
        activeM: "",
        reference: "",
        address: extracted.address || (extracted.pin ? `PIN: ${extracted.pin}` : ""),
        driveUrl: ""
      };

      // Add to top of clients list
      clients.unshift(newClient);
      saveClients();
      pushClientToSheet("add", newClient, { silent: true }).then(syncRes => {
        if (!syncRes.ok) {
          showToast(`⚠️ ${clientName} browser me add hua, par Sheet Sync FAIL (${syncRes.message})!`);
        }
      });

      // Reset search filter so the newly added client is immediately visible on top
      searchQuery = "";
      document.getElementById("searchInput").value = "";
      activeStatusFilter = "ALL";

      renderApp();
      showToast(`✅ Naya Client '${clientName}' (${firm}) list me sabse upar jud gaya!`);
      e.target.value = "";
    });

    /* ===== ➕ Client dropdown — 3 options ek saaf button me (manual / 1 file / Drive scan) ===== */
    (function setupAddClientMenu() {
      const wrap = document.getElementById("addClientMenuWrap");
      const btn = document.getElementById("addClientMenuBtn");
      const menu = document.getElementById("addClientMenu");
      if (!wrap || !btn || !menu) return;
      const closeMenu = () => { menu.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); };
      // Mobile (chhoti screen) par dropdown absolute right-0 se screen ke bahar chala jata tha
      // -> phone par fixed panel, chaudi aur screen ke andar
      const isNarrowScreen = () => {
        try { return window.matchMedia("(max-width: 768px)").matches; } catch (_) { return window.innerWidth <= 768; }
      };
      const placeMenu = () => {
        if (!isNarrowScreen()) {
          menu.style.position = ""; menu.style.left = ""; menu.style.right = "";
          menu.style.width = ""; menu.style.top = ""; menu.style.maxHeight = ""; menu.style.zIndex = "";
          return;
        }
        const r = btn.getBoundingClientRect();
        menu.style.position = "fixed";
        menu.style.left = "10px";
        menu.style.right = "10px";
        menu.style.width = "auto";
        menu.style.top = Math.round(r.bottom + 8) + "px";
        menu.style.maxHeight = Math.max(200, Math.round(window.innerHeight - r.bottom - 24)) + "px";
        menu.style.overflowY = "auto";
        menu.style.zIndex = "80";
      };
      const openMenu = () => { placeMenu(); menu.classList.remove("hidden"); btn.setAttribute("aria-expanded", "true"); };
      btn.addEventListener("click", ev => {
        ev.stopPropagation();
        if (menu.classList.contains("hidden")) openMenu(); else closeMenu();
      });
      document.addEventListener("click", ev => { if (!wrap.contains(ev.target)) closeMenu(); });
      document.addEventListener("keydown", ev => { if (ev.key === "Escape") closeMenu(); });
      wrap.querySelectorAll("[data-add-opt]").forEach(el => el.addEventListener("click", () => setTimeout(closeMenu, 80)));
      window.addEventListener("scroll", () => { if (!menu.classList.contains("hidden")) closeMenu(); }, { passive: true });
      window.addEventListener("resize", () => { if (!menu.classList.contains("hidden")) placeMenu(); });
    })();

    /* ===== 🔐 Header Menu — PIN & Lock ek dropdown me ===== */
    (function setupHeaderMoreMenu() {
      const wrap = document.getElementById("headerMoreWrap");
      const btn = document.getElementById("headerMoreBtn");
      const menu = document.getElementById("headerMoreMenu");
      if (!wrap || !btn || !menu) return;
      const closeMenu = () => { menu.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); };
      btn.addEventListener("click", ev => {
        ev.stopPropagation();
        if (menu.classList.contains("hidden")) { menu.classList.remove("hidden"); btn.setAttribute("aria-expanded", "true"); }
        else closeMenu();
      });
      document.addEventListener("click", ev => { if (!wrap.contains(ev.target)) closeMenu(); });
      document.addEventListener("keydown", ev => { if (ev.key === "Escape") closeMenu(); });
      // PIN / Lock click karne par menu apne aap band ho jaye
      for (const id of ["openChangePinModalBtn", "lockAppBtn"]) {
        document.getElementById(id)?.addEventListener("click", () => setTimeout(closeMenu, 60));
      }
    })();

    /* ===== ☁️ Drive "GST Certificates" folder scan → preview → ek click me add ===== */
    function driveCertNormGstin(v) { return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }

    async function scanDriveGstCerts() {
      if (!scriptUrl) { showToast("⚠️ Pehle ⚙️ Setup me Apps Script URL daalein"); return; }
      const btn = document.getElementById("scanDriveCertsBtn");
      const old = btn ? btn.innerHTML : "";
      if (btn) { btn.disabled = true; btn.style.opacity = "0.6"; }
      showToast("⏳ Drive folder scan ho raha hai… pehli baar OCR me 1-2 min lag sakte hain");
      let res = null;
      try {
        const r = await fetch(scriptUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(withSyncSecret({ action: "scanGstCerts" }))
        });
        res = JSON.parse(await r.text());
      } catch (err) {
        showToast("❌ Scan fail: " + ((err && err.message) || "network error"));
      }
      if (btn) { btn.disabled = false; btn.style.opacity = ""; btn.innerHTML = old; }
      if (!res) return;
      if (res.status !== "ok") {
        if (res.code === "folder_not_found" || /folder nahi mila/i.test(String(res.message || ""))) { showDriveFolderMissing(res); return; }
        const msg = String(res.message || "Scan fail");
        if (/unknown\s*action/i.test(msg)) {
          showToast("⚠️ Apps Script purani hai — app me ⚙️ Setup → 📋 Copy Code dabayein, Sheet ke Apps Script me paste karke Deploy (Manage deployments → ✏️ → New version) karein");
        } else {
          showToast("❌ " + msg);
        }
        return;
      }
      if (res.created) { showDriveFolderCreated(res); return; }
      if (res.code === "folder_not_found") { showDriveFolderMissing(res); return; }
      openDriveCertModal(res);
    }

    // Folder khud ban gaya (json folder ki tarah) — seedha link dikhate hain
    function showDriveFolderCreated(res) {
      const prev = document.getElementById("driveCertOverlay");
      if (prev) prev.remove();
      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
      const wrap = document.createElement("div");
      wrap.id = "driveCertOverlay";
      wrap.className = "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4";
      wrap.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
          <div class="px-5 py-4 border-b border-slate-200">
            <div class="text-sm font-bold text-slate-900">📁 Folder ban gaya</div>
          </div>
          <div class="px-5 py-4 text-[12.5px] text-slate-600 leading-relaxed">
            Drive me <b>${esc(res.folder)}</b> folder khud ban gaya hai — aapko kuch karne ki zaroorat nahi.
            Ab isme GST certificates (PDF/photo) daal dein, phir dobara scan karein. Agli baar seedha isi folder me dekhega.
          </div>
          <div class="px-5 py-3 bg-slate-50/70 border-t border-slate-200 flex items-center justify-end gap-2">
            <button id="driveCertCreatedClose" type="button" class="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition">Band karein</button>
            ${res.folderUrl ? `<a href="${esc(res.folderUrl)}" target="_blank" rel="noopener" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition">📂 Folder kholein</a>` : ""}
          </div>
        </div>`;
      document.body.appendChild(wrap);
      const close = () => wrap.remove();
      wrap.addEventListener("click", ev => { if (ev.target === wrap) close(); });
      const b = document.getElementById("driveCertCreatedClose");
      if (b) b.addEventListener("click", close);
    }

    // Folder na mile to: 2 raste — folder banaiye, ya ek baar folder ka link paste kar dijiye (hamesha wahi use hoga)
    function showDriveFolderMissing(res) {
      const prev = document.getElementById("driveCertOverlay");
      if (prev) prev.remove();
      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
      const wrap = document.createElement("div");
      wrap.id = "driveCertOverlay";
      wrap.className = "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4";
      wrap.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
          <div class="px-5 py-4 border-b border-slate-200">
            <div class="text-sm font-bold text-slate-900">📁 GST Certificates folder</div>
            <div class="text-[11px] text-slate-500 mt-0.5">App sirf isi ek folder me dekhta hai — kisi doosre folder me nahi.</div>
          </div>
          <div class="px-5 py-4 space-y-3">
            <div class="text-[12.5px] text-slate-600 leading-relaxed">
              <b>Rasta 1:</b> My Drive me folder banaiye — naam bilkul <b>GST Certificates</b> — phir dobara scan karein.
            </div>
            <div class="rounded-xl bg-slate-50 ring-1 ring-slate-200 p-3">
              <div class="text-[12px] font-semibold text-slate-700">Rasta 2: folder ka link paste karein (ek baar)</div>
              <div class="text-[10.5px] text-slate-500 mt-0.5">Drive me folder kholein → link copy kariye → yahan paste → Set. Iske baad hamesha yahi folder use hoga.</div>
              <div class="mt-2 flex items-center gap-2">
                <input id="driveCertFolderInput" type="text" placeholder="https://drive.google.com/drive/folders/..." class="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-[11.5px] font-mono focus:ring-2 focus:ring-indigo-500" />
                <button id="driveCertFolderSave" type="button" class="px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition">Set</button>
              </div>
              <div id="driveCertFolderMsg" class="text-[10.5px] mt-1.5 text-slate-500"></div>
            </div>
          </div>
          <div class="px-5 py-3 bg-slate-50/70 border-t border-slate-200 flex items-center justify-end gap-2">
            <button id="driveCertMissingClose" type="button" class="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition">Band karein</button>
            <button id="driveCertRescan" type="button" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition">🔄 Dobara scan</button>
          </div>
        </div>`;
      document.body.appendChild(wrap);

      const close = () => wrap.remove();
      wrap.addEventListener("click", ev => { if (ev.target === wrap) close(); });
      document.getElementById("driveCertMissingClose").addEventListener("click", close);
      document.getElementById("driveCertRescan").addEventListener("click", () => { close(); scanDriveGstCerts(); });

      const saveBtn = document.getElementById("driveCertFolderSave");
      const inp = document.getElementById("driveCertFolderInput");
      const msg = document.getElementById("driveCertFolderMsg");
      saveBtn.addEventListener("click", async () => {
        const link = (inp.value || "").trim();
        if (!link) { msg.textContent = "Pehle link paste kariye."; msg.className = "text-[10.5px] mt-1.5 text-amber-600"; return; }
        saveBtn.disabled = true; saveBtn.textContent = "…";
        msg.textContent = "Set ho raha hai…"; msg.className = "text-[10.5px] mt-1.5 text-slate-500";
        try {
          const r = await fetch(scriptUrl, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(withSyncSecret({ action: "setGstCertFolder", folderLink: link })) });
          const out = JSON.parse(await r.text());
          if (out && out.status === "ok") {
            msg.textContent = `✅ Folder set: ${out.folder}`;
            msg.className = "text-[10.5px] mt-1.5 text-emerald-600";
            close();
            scanDriveGstCerts();
            return;
          }
          msg.textContent = "❌ " + ((out && out.message) || "Set nahi hua");
          msg.className = "text-[10.5px] mt-1.5 text-rose-600";
        } catch (err) {
          msg.textContent = "❌ " + ((err && err.message) || "network error");
          msg.className = "text-[10.5px] mt-1.5 text-rose-600";
        }
        saveBtn.disabled = false; saveBtn.textContent = "Set";
      });
      setTimeout(() => inp && inp.focus(), 120);
    }

    function openDriveCertModal(res) {
      const prev = document.getElementById("driveCertOverlay");
      if (prev) prev.remove();

      const localGstins = new Set((clients || []).map(c => driveCertNormGstin(c.gstin)).filter(Boolean));
      const all = (res.candidates || []).map(c => Object.assign({}, c, {
        dupLocal: localGstins.has(driveCertNormGstin(c.gstin))
      }));
      const fresh = all.filter(c => !c.dupLocal);
      const skipped = res.skipped || [];

      if (!fresh.length) {
        showToast(`✅ Koi naya GSTIN nahi mila — ${skipped.length} pehle se hain, ${all.length} local me maujood`);
        return;
      }

      const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
      const rows = fresh.map((c, i) => `
        <label class="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50 cursor-pointer">
          <input type="checkbox" class="driveCertPick mt-1 accent-indigo-600" data-idx="${i}" checked />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-[12.5px] font-bold text-slate-900">${esc(c.client)}</span>
              ${c.firm && c.firm !== c.client ? `<span class="text-[10.5px] text-slate-500">· ${esc(c.firm)}</span>` : ""}
              <span class="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-600">${esc(c.gstin)}</span>
            </div>
            <div class="text-[10.5px] text-slate-500 mt-0.5">
              ${esc(c.state || "")}${c.state && c.rDate ? " · " : ""}${esc(c.rDate || "")}${c.address ? " · " + esc(c.address).slice(0, 90) : ""}
            </div>
            ${c.warn ? `<div class="text-[10px] text-amber-600 mt-0.5">⚠️ ${esc(c.warn)}</div>` : ""}
          </div>
          <span class="text-[9.5px] uppercase tracking-wide text-slate-300">${esc(c.source === "ocr" ? "OCR" : "file")}</span>
        </label>`).join("");

      const ocrNote = res.ocrAvailable === false
        ? `<span class="text-amber-600">· OCR service off (file name me GSTIN hona chahiye)</span>`
        : (res.ocrUsed ? `<span class="text-slate-400">· ${res.ocrUsed} file OCR se padhi</span>` : "");

      const wrap = document.createElement("div");
      wrap.id = "driveCertOverlay";
      wrap.className = "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4";
      wrap.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
          <div class="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
            <div>
              <div class="text-sm font-bold text-slate-900">☁️ Drive folder se naye clients</div>
              <div class="text-[11px] text-slate-500 mt-0.5">
                Folder <b>${esc(res.folder)}</b> · ${Number(res.total) || 0} file · <b class="text-emerald-600">${fresh.length} naye</b> ·
                ${skipped.length} skip (pehle se hain) ${ocrNote}
              </div>
            </div>
            <button id="driveCertClose" type="button" class="shrink-0 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition">✕</button>
          </div>
          <div class="flex-1 overflow-auto divide-y divide-slate-100">${rows}</div>
          <div class="px-4 sm:px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
            <label class="inline-flex items-center gap-2 text-[11.5px] font-medium text-slate-600 cursor-pointer">
              <input type="checkbox" id="driveCertAll" class="accent-indigo-600" checked /> Sab select
            </label>
            <div class="flex items-center gap-2">
              <button id="driveCertCancel" type="button" class="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition">Cancel</button>
              <button id="driveCertAdd" type="button" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition">
                ➕ Add selected (<span id="driveCertCount">${fresh.length}</span>)
              </button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(wrap);

      const picks = Array.from(wrap.querySelectorAll(".driveCertPick"));
      const countEl = document.getElementById("driveCertCount");
      const syncCount = () => {
        const n = picks.filter(p => p.checked).length;
        if (countEl) countEl.textContent = String(n);
        const addBtn = document.getElementById("driveCertAdd");
        if (addBtn) addBtn.disabled = n === 0;
      };
      picks.forEach(p => p.addEventListener("change", syncCount));
      const allBox = document.getElementById("driveCertAll");
      if (allBox) allBox.addEventListener("change", () => { picks.forEach(p => { p.checked = allBox.checked; }); syncCount(); });

      const close = () => wrap.remove();
      document.getElementById("driveCertClose").addEventListener("click", close);
      document.getElementById("driveCertCancel").addEventListener("click", close);
      wrap.addEventListener("click", ev => { if (ev.target === wrap) close(); });

      const addBtn = document.getElementById("driveCertAdd");
      if (addBtn) addBtn.addEventListener("click", () => {
        const chosen = picks.filter(p => p.checked).map(p => fresh[Number(p.dataset.idx)]);
        close();
        addDriveCertClients(chosen);
      });
      syncCount();
    }

    function addDriveCertClients(list) {
      let added = 0;
      const failed = [];
      (list || []).forEach(c => {
        const gstin = driveCertNormGstin(c.gstin);
        if (gstin && clients.some(x => driveCertNormGstin(x.gstin) === gstin)) return; // double safety
        const clientName = String(c.client || c.firm || gstin || "Client").trim();
        const firm = String(c.firm || clientName).trim();
        const firstWord = clientName.split(" ")[0].replace(/[^A-Za-z]/g, "");
        const cleanWord = firstWord ? firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase() : "Client";
        const maxSr = clients.reduce((m, x) => Math.max(m, Number(x.sr) || 0), 0);
        const catCount = clients.filter(x => x.category === "PAID CLINTS").length;
        const addrParts = [];
        if (c.state) addrParts.push(c.state);
        if (c.address) addrParts.push(c.address);
        const newClient = {
          sr: maxSr + 1,
          sheetSr: catCount + 1,
          category: "PAID CLINTS",
          clientType: /RUGS|CARPET/i.test(firm) ? "Etsy Client" : "Regular Client",
          status: "Active",
          client: clientName,
          id: `Ad${cleanWord}${new Date().getFullYear()}`,
          password: "",
          gstin: gstin,
          firm: firm,
          mobile: "",
          rDate: c.rDate || formatDdmmyyyyMon(new Date()),
          filed: false,
          ptDate: getDefaultMonthEndPtDate(new Date()),
          dueMon: 0,
          noticeStatus: "",
          noticeDate: "",
          rov: 0,
          activeM: "",
          reference: "",
          address: addrParts.join(" · "),
          driveUrl: ""
        };
        clients.unshift(newClient);
        added++;
        pushClientToSheet("add", newClient, { silent: true }).then(sr => {
          if (!sr.ok) failed.push(clientName);
        });
      });
      saveClients();
      searchQuery = "";
      const si = document.getElementById("searchInput");
      if (si) si.value = "";
      activeStatusFilter = "ALL";
      renderApp();
      if (added) {
        showToast(`✅ ${added} naye client add ho gaye${failed.length ? ` (${failed.length} ka Sheet sync fail — Sync Sheet dabayein)` : ""}`);
      } else {
        showToast("⚠️ Kuch add nahi hua — sab pehle se list me hain");
      }
    }

    // Inactive CL button
    document.getElementById("inactiveClBtn").addEventListener("click", () => {
      showInactive = !showInactive;
      renderApp();
      showToast(showInactive ? "🚫 Sabhi Inactive clients (dono tab se)" : "✅ Active clients");
    });

    // Summary card clicks
    document.getElementById("cardAllBtn").addEventListener("click", () => {
      showInactive = false;
      activeStatusFilter = "ALL";
      renderApp();
      showToast("📋 Sabhi clients dikh rahe hain");
    });
    document.getElementById("cardFiledBtn").addEventListener("click", () => {
      showInactive = false;
      activeStatusFilter = activeStatusFilter === "FILED" ? "ALL" : "FILED";
      renderApp();
      showToast(activeStatusFilter === "FILED" ? "✓ Sirf FILED clients" : "📋 Sabhi clients");
    });
    document.getElementById("cardPendingBtn").addEventListener("click", () => {
      showInactive = false;
      activeStatusFilter = activeStatusFilter === "PENDING" ? "ALL" : "PENDING";
      renderApp();
      showToast(activeStatusFilter === "PENDING" ? "⏳ Sirf PENDING clients" : "📋 Sabhi clients");
    });

    // Tab buttons
    document.querySelectorAll(".tab-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        showInactive = false;
        activeTab = btn.getAttribute("data-tab");
        document.querySelectorAll(".tab-filter-btn").forEach(b => {
          b.className = "tab-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold transition " +
            (b.getAttribute("data-tab") === activeTab ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200");
        });
        renderApp();
      });
    });

    // Type buttons (Etsy vs Regular)
    document.querySelectorAll(".type-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        showInactive = false;
        const t = btn.getAttribute("data-type");
        activeClientType = activeClientType === t ? "ALL" : t;
        document.querySelectorAll(".type-filter-btn").forEach(b => {
          const bt = b.getAttribute("data-type");
          if (bt === activeClientType) {
            b.className = "type-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold ring-2 ring-offset-1 " + (bt === "ETSY" ? "bg-amber-500 text-slate-950 ring-amber-500" : "bg-sky-600 text-white ring-sky-600") + " transition";
          } else {
            b.className = "type-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold " + (bt === "ETSY" ? "bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100" : "bg-sky-50 text-sky-900 border border-sky-300 hover:bg-sky-100") + " transition";
          }
        });
        renderApp();
      });
    });

    // Due buttons
    document.querySelectorAll(".due-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        showInactive = false;
        const d = btn.getAttribute("data-due");
        activeDueFilter = activeDueFilter === d ? "ALL" : d;
        document.querySelectorAll(".due-filter-btn").forEach(b => {
          const bd = b.getAttribute("data-due");
          b.classList.toggle("ring-2", bd === activeDueFilter);
          b.classList.toggle("ring-offset-1", bd === activeDueFilter);
        });
        renderApp();
      });
    });

    // Select filters
    document.getElementById("refFilterSelect").addEventListener("change", e => {
      showInactive = false;
      activeRefFilter = e.target.value;
      renderApp();
    });
    // Quick status filter buttons (Bell Notice Center / ROV Balance)
    document.querySelectorAll(".status-quick-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        showInactive = false;
        const v = btn.getAttribute("data-quick");
        if (v === "NOTICE") {
          openNoticeCenterModal("active");
          return;
        }
        activeStatusFilter = activeStatusFilter === v ? "ALL" : v;
        if (activeStatusFilter === "ROV") excludeRovFilter = false;
        renderApp();
        if (activeStatusFilter === "ROV") showToast("💵 Sirf ROV Balance wale clients");
        else showToast("📋 Sabhi clients");
      });
    });
    // Independent "W ROV" (Without ROV) filter toggle — layers on top of ANY active filter
    const filterWithoutRovBtn = document.getElementById("filterWithoutRovBtn");
    if (filterWithoutRovBtn) {
      filterWithoutRovBtn.addEventListener("click", () => {
        excludeRovFilter = !excludeRovFilter;
        if (excludeRovFilter && activeStatusFilter === "ROV") {
          activeStatusFilter = "ALL";
        }
        renderApp();
        showToast(excludeRovFilter
          ? "🚫 W ROV ON — ROV wale clients current filter se hat gaye"
          : "✅ W ROV OFF — ROV wale clients wapas dikh rahe hain");
      });
    }
    document.getElementById("clearAllFiltersBtn").addEventListener("click", () => {
      showInactive = false;
      activeTab = "ALL";
      activeClientType = "ALL";
      activeDueFilter = "ALL";
      activeRefFilter = "ALL";
      activeStatusFilter = "ALL";
      excludeRovFilter = false;
      searchQuery = "";
      document.getElementById("searchInput").value = "";
      document.getElementById("refFilterSelect").value = "ALL";
      document.querySelectorAll(".tab-filter-btn").forEach(b => {
        b.className = "tab-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold transition " +
          (b.getAttribute("data-tab") === "ALL" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200");
      });
      document.querySelectorAll(".type-filter-btn").forEach(b => {
        const bt = b.getAttribute("data-type");
        b.className = "type-filter-btn px-3 py-1.5 rounded-lg text-xs font-bold " + (bt === "ETSY" ? "bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100" : "bg-sky-50 text-sky-900 border border-sky-300 hover:bg-sky-100") + " transition";
      });
      document.querySelectorAll(".due-filter-btn").forEach(b => {
        b.classList.remove("ring-2", "ring-offset-1");
      });
      renderApp();
      showToast("Saare filters reset ho gaye");
    });

    document.getElementById("searchInput").addEventListener("input", e => {
      searchQuery = e.target.value;
      renderApp();
    });

    // Sync Handlers
    document.getElementById("syncSheetBtn").addEventListener("click", () => {
      syncFromGoogleSheet(true, false, true); // Manual Sync = hamesha full fresh pull
    });
    document.getElementById("openSyncSetupBtn").addEventListener("click", () => {
      document.getElementById("scriptUrlInput").value = scriptUrl;
      const ssInp = document.getElementById("syncSecretInput");
      if (ssInp) ssInp.value = getSyncSecret();
      document.getElementById("syncSetupModalOverlay").classList.remove("hidden");
    });
    document.getElementById("bannerSetupLinkBtn").addEventListener("click", () => {
      document.getElementById("scriptUrlInput").value = scriptUrl;
      const ssInp = document.getElementById("syncSecretInput");
      if (ssInp) ssInp.value = getSyncSecret();
      document.getElementById("syncSetupModalOverlay").classList.remove("hidden");
    });
    document.getElementById("saveSyncSecretBtn")?.addEventListener("click", () => {
      const val = (document.getElementById("syncSecretInput")?.value || "").trim();
      saveSyncSecret(val);
      showToast(val ? "🔐 Apps Script SYNC_SECRET save ho gaya!" : "🔓 SYNC_SECRET local se hata diya gaya.");
      if (scriptUrl) syncFromGoogleSheet(false, false, true);
    });
    document.getElementById("closeSyncModalBtn").addEventListener("click", () => {
      document.getElementById("syncSetupModalOverlay").classList.add("hidden");
    });
    document.getElementById("closeSyncModalFooterBtn").addEventListener("click", () => {
      document.getElementById("syncSetupModalOverlay").classList.add("hidden");
    });

    document.getElementById("directBannerSaveSyncBtn").addEventListener("click", () => {
      const val = document.getElementById("directBannerScriptUrlInput").value.trim();
      savePermanentConfig(val, null);
      document.getElementById("scriptUrlInput").value = val;
      updateSyncBanner();
      if (val) {
        showToast("✅ Apps Script Sync URL hamesha ke liye save ho gaya!");
        syncFromGoogleSheet(false, false, true);
      } else {
        showToast("URL hata diya gaya");
      }
    });

    document.getElementById("saveScriptUrlBtn").addEventListener("click", () => {
      const val = document.getElementById("scriptUrlInput").value.trim();
      savePermanentConfig(val, null);
      const directInp = document.getElementById("directBannerScriptUrlInput");
      if (directInp) directInp.value = val;
      updateSyncBanner();
      document.getElementById("syncSetupModalOverlay").classList.add("hidden");
      if (val) {
        showToast("✅ Apps Script Sync URL hamesha ke liye save ho gaya!");
        syncFromGoogleSheet(false, false, true);
      } else {
        showToast("Local mode active (URL hata diya gaya)");
      }
    });

    async function copyTextSafe(text) {
      const str = String(text || "");
      let nativeCopied = false;
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.cloudgst) {
          window.webkit.messageHandlers.cloudgst.postMessage({ cmd: "copyText", text: str });
          nativeCopied = true;
        }
      } catch (e) {}
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(str);
          return true;
        }
      } catch (e) {}
      try {
        const ta = document.createElement("textarea");
        ta.value = str;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try { ta.setSelectionRange(0, str.length); } catch (e) {}
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return Boolean(ok || nativeCopied);
      } catch (e) {
        return nativeCopied;
      }
    }

    document.getElementById("copyAppsScriptBtn").addEventListener("click", async () => {
      const code = document.getElementById("appsScriptCodeBlock").textContent;
      const ok = await copyTextSafe(code);
      showToast(ok ? "✅ AppSync.gs code copy ho gaya!" : "Code copy fail hua");
    });

    const copyGmailBtn = document.getElementById("copyGmailNoticeScriptBtn");
    if (copyGmailBtn) {
      copyGmailBtn.addEventListener("click", async () => {
        const block = document.getElementById("gmailNoticeScriptCodeBlock");
        let code = block ? block.textContent : "";
        if (!code || code.includes("__GMAIL_NOTICE_SCANNER_CODE_BLOCK__")) {
          showToast("⚠️ Gmail Scanner code load nahi hua");
          return;
        }
        const curUrl = (document.getElementById("scriptUrlInput") ? document.getElementById("scriptUrlInput").value.trim() : "") || scriptUrl || "";
        const curSec = getSyncSecret() || (document.getElementById("syncSecretInput") ? document.getElementById("syncSecretInput").value.trim() : "");
        if (curUrl) {
          code = code.replace(/var CLOUDGST_WEBAPP_URL = '[^']*';/, `var CLOUDGST_WEBAPP_URL = '${curUrl.replace(/'/g, "\\'")}';`);
        }
        if (curSec) {
          code = code.replace(/var CLOUDGST_SYNC_SECRET = '[^']*';/, `var CLOUDGST_SYNC_SECRET = '${curSec.replace(/'/g, "\\'")}';`);
        }
        const ok = await copyTextSafe(code);
        if (ok) {
          showToast(curUrl ? "✅ Gmail Notice Scanner code (URL pre-filled!) copy ho gaya!" : "✅ Gmail Notice Scanner code copy ho gaya (URL paste kar lein)");
        } else {
          showToast("Code copy fail hua");
        }
      });
    }

    // CSV Export
    document.getElementById("exportCsvBtn").addEventListener("click", () => {
      const rows = getCurrentlyFilteredClients();
      if (rows.length === 0) {
        showToast("Export karne ke liye koi client nahi hai!");
        return;
      }
      const headers = ["Sr No", "Category", "Type", "Client Name", "Portal ID", "GSTIN", "Firm", "Mobile", "R Date", "Filing Status", "PT Date", "Due Mon", "ROV", "Reference", "Address", "Status"];
      const escape = val => {
        const str = String(val === undefined || val === null ? "" : val);
        return str.includes(",") || str.includes('"') ? '"' + str.replace(/"/g, '""') + '"' : str;
      };
      const lines = [headers.join(",")];
      rows.forEach(c => {
        lines.push([c.sheetSr, c.category, c.clientType, c.client, c.id, c.gstin, c.firm, c.mobile, c.rDate, c.filed ? "FILED" : "PENDING", c.ptDate, c.dueMon, c.rov, c.reference, c.address, isInactive(c) ? "Inactive" : "Active"].map(escape).join(","));
      });
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      window.cloudGstDownloadBlob(blob, `GST_Clients_${rows.length}_records.csv`);
      showToast(`${rows.length} clients ki CSV download ho gayi!`);
    });

    window.cloudGstDownloadBlob = function(blob, fileName) {
      if (window.CloudGSTNative && typeof window.CloudGSTNative.saveBase64 === "function") {
        try {
          const fr = new FileReader();
          fr.onload = () => {
            const s = String(fr.result || "");
            const b64 = s.indexOf(",") >= 0 ? s.slice(s.indexOf(",") + 1) : s;
            window.CloudGSTNative.saveBase64(fileName, b64);
          };
          fr.readAsDataURL(blob);
          return;
        } catch (_) {}
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };

    // Lock Screen & PIN
    document.getElementById("lockAppBtn").addEventListener("click", () => {
      loadPin();
      document.getElementById("pinInput").value = "";
      document.getElementById("pinErrorMsg").classList.add("hidden");
      document.getElementById("pinLockOverlay").classList.remove("hidden");
      document.getElementById("pinInput").focus();
    });

        // Device OTP Handlers
    document.getElementById("deviceOtpForm").addEventListener("submit", async e => {
      e.preventDefault();
      const enteredOtp = document.getElementById("otpCodeInput").value.trim();
      const devId = getDeviceId();
      const errEl = document.getElementById("otpErrorMsg");
      errEl.classList.add("hidden");

      if (enteredOtp.length !== 6) {
        errEl.textContent = "❌ Theek 6-digit OTP dalein!";
        errEl.classList.remove("hidden");
        return;
      }

      showToast("⏳ OTP verify ho raha hai...");
      try {
        const r = await postVerifiedToAppsScript({ action: "verifyDeviceOtp", deviceId: devId, otp: enteredOtp });
        if (r && r.ok) {
          markDeviceTrusted();
          document.getElementById("deviceOtpOverlay").classList.add("hidden");
          showToast("🎉 Naya Device safaltapoorvak Trust ho gaya!");
          // Proceed to Password prompt
          document.getElementById("pinLockOverlay").classList.remove("hidden");
          document.getElementById("pinInput").focus();
        } else {
          errEl.textContent = "❌ " + ((r && r.message) || "Galat OTP! Kripya apna sahi email OTP dalein.");
          errEl.classList.remove("hidden");
        }
      } catch(err) {
        errEl.textContent = "❌ OTP verify fail. Internet check karein ya Resend dabayein.";
        errEl.classList.remove("hidden");
      }
    });

    document.getElementById("resendOtpBtn").addEventListener("click", () => {
      sendDeviceEmailOtp();
    });

    document.getElementById("skipOtpEmergencyBtn").addEventListener("click", () => {
      const otpInp = document.getElementById("otpCodeInput");
      otpInp.placeholder = "Enter Master Key (Emergency)";
      otpInp.focus();
      showToast("🔑 Emergency: Upar box me apni Master Key likhein aur Verify dabayein!");
    });

    document.getElementById("biometricUnlockBtn").addEventListener("click", () => {
      triggerBiometricAuthentication();
    });

    document.getElementById("deviceBiometricBtn").addEventListener("click", () => {
      triggerBiometricAuthentication();
    });

    // ================= STRONG PASSWORD MODULE =================
    const AUTH_KEY = "gst_auth_v2";
    const AUTH_COOKIE_KEY = "gst_auth_v2_ck";
    const FAIL_KEY = "gst_auth_fail_v2";
    const PW_MIN_LEN = 10;
    const PW_COMMON = ["password","passw0rd","qwerty","admin","letmein","welcome","abc123","123456","111111","iloveyou","gst","tax","adwik"];
    let pwMode = "change"; // change | migrate | reset
    let memAuthRaw = null;
    let memVaultSalt = null;

    // IndexedDB backup for Auth & Vault Salt (survives localStorage quota & cookie limits)
    const SEC_IDB_NAME = "gst_tracker_sec_v1";
    const SEC_IDB_STORE = "kv";
    function openSecIdb() {
      return new Promise(resolve => {
        try {
          if (typeof indexedDB === "undefined" || !indexedDB) return resolve(null);
          const req = indexedDB.open(SEC_IDB_NAME, 1);
          req.onupgradeneeded = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains(SEC_IDB_STORE)) db.createObjectStore(SEC_IDB_STORE);
            } catch (e) {}
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    }
    async function idbSetSec(k, v) {
      const db = await openSecIdb();
      if (!db) return false;
      return new Promise(resolve => {
        try {
          const tx = db.transaction(SEC_IDB_STORE, "readwrite");
          tx.objectStore(SEC_IDB_STORE).put(v, k);
          tx.oncomplete = () => { try { db.close(); } catch (e) {} resolve(true); };
          tx.onerror = () => { try { db.close(); } catch (e) {} resolve(false); };
        } catch (e) { try { db.close(); } catch (x) {} resolve(false); }
      });
    }
    async function idbGetSec(k) {
      const db = await openSecIdb();
      if (!db) return null;
      return new Promise(resolve => {
        try {
          const tx = db.transaction(SEC_IDB_STORE, "readonly");
          const req = tx.objectStore(SEC_IDB_STORE).get(k);
          req.onsuccess = () => { try { db.close(); } catch (e) {} resolve(req.result || null); };
          req.onerror = () => { try { db.close(); } catch (e) {} resolve(null); };
        } catch (e) { try { db.close(); } catch (x) {} resolve(null); }
      });
    }
    function deleteLocalDb(name) {
      if (!window.indexedDB) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve();
        request.onerror = request.onblocked = () => reject(new Error("Database busy"));
      });
    }

    async function resetLocalDevice() {
      const native = window.CloudGSTNative;
      if (native) {
        if (!native.resetRegistration) throw new Error("Update app before reset");
        // Android/iOS acknowledge asynchronously; Electron returns a Promise.
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => finish(false), 15000);
          function finish(ok) {
            clearTimeout(timer);
            delete window.__cgResetFinished;
            if (ok === true) resolve(); else reject(new Error("Registration reset incomplete"));
          }
          window.__cgResetFinished = finish;
          try {
            const result = native.resetRegistration();
            if (result && typeof result.then === "function") result.then(finish, () => finish(false));
          } catch (_) { finish(false); }
        });
      }
      await deleteLocalDb("cgRegistrationBasket");
      await deleteLocalDb("cgRegVault");
      await deleteLocalDb(SEC_IDB_NAME);
      memAuthRaw = null;
      memVaultSalt = null;
      localStorage.clear();
      sessionStorage.clear();
      document.cookie.split(";").forEach(c => {
        const n = c.split("=")[0].trim();
        if (n) document.cookie = n + "=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/";
      });
    }

    function readAuthRaw() {
      let raw = null;
      try { raw = localStorage.getItem(AUTH_KEY); } catch (e) {}
      if (!raw) raw = getCookie(AUTH_COOKIE_KEY);
      if (!raw) { try { raw = sessionStorage.getItem(AUTH_KEY); } catch (e) {} }
      if (!raw && memAuthRaw) raw = memAuthRaw;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.s && parsed.h && parsed.i) {
            memAuthRaw = raw;
            // Self-heal missing layers silently
            try { if (!localStorage.getItem(AUTH_KEY)) safeStorageSet(AUTH_KEY, raw); } catch (e) {}
            if (!getCookie(AUTH_COOKIE_KEY)) setCookie(AUTH_COOKIE_KEY, raw, 365);
            try { sessionStorage.setItem(AUTH_KEY, raw); } catch (e) {}
            return raw;
          }
        } catch (e) {}
      }
      return null;
    }

    const b64 = buf => btoa(String.fromCharCode.apply(null, new Uint8Array(buf)));
    const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

    async function pwDerive(pw, saltBytes, iter) {
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
      return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, key, 256));
    }
    function hasStrongPw() { return !!readAuthRaw(); }

    // ===== VAULT: client portal passwords AES-GCM se encrypt (key = app password se, sirf memory me) =====
    let vaultKey = null;
    const VAULT_SALT_KEY = "gst_vault_salt_v1";
    const VAULT_SALT_COOKIE_KEY = "gst_vault_salt_v1_ck";
    function readVaultSalt() {
      let s = null;
      try { s = localStorage.getItem(VAULT_SALT_KEY); } catch (e) {}
      if (!s) s = getCookie(VAULT_SALT_COOKIE_KEY);
      if (!s) { try { s = sessionStorage.getItem(VAULT_SALT_KEY); } catch (e) {} }
      if (!s && memVaultSalt) s = memVaultSalt;
      if (s) {
        memVaultSalt = s;
        try { if (!localStorage.getItem(VAULT_SALT_KEY)) safeStorageSet(VAULT_SALT_KEY, s); } catch (e) {}
        if (!getCookie(VAULT_SALT_COOKIE_KEY)) setCookie(VAULT_SALT_COOKIE_KEY, s, 365);
        try { sessionStorage.setItem(VAULT_SALT_KEY, s); } catch (e) {}
      }
      return s;
    }
    function writeVaultSalt(salt) {
      memVaultSalt = salt;
      safeStorageSet(VAULT_SALT_KEY, salt);
      setCookie(VAULT_SALT_COOKIE_KEY, salt, 365);
      try { sessionStorage.setItem(VAULT_SALT_KEY, salt); } catch (e) {}
      idbSetSec(VAULT_SALT_KEY, salt);
    }

    // Startup IndexedDB restore: agar localStorage + cookie dono clear hue hon, IndexedDB se turant wapas laayein
    (async function restoreSecFromIdbOnBoot() {
      try {
        if (!readVaultSalt()) {
          const idbSalt = await idbGetSec(VAULT_SALT_KEY);
          if (idbSalt) writeVaultSalt(idbSalt);
        } else {
          idbSetSec(VAULT_SALT_KEY, readVaultSalt());
        }
        if (!readAuthRaw()) {
          const idbAuth = await idbGetSec(AUTH_KEY);
          if (idbAuth) {
            memAuthRaw = idbAuth;
            safeStorageSet(AUTH_KEY, idbAuth);
            setCookie(AUTH_COOKIE_KEY, idbAuth, 365);
            try { sessionStorage.setItem(AUTH_KEY, idbAuth); } catch (e) {}
            loadPin();
            refreshBioUI();
            if (typeof refreshOtpSetupUI === "function") refreshOtpSetupUI();
          }
        } else {
          idbSetSec(AUTH_KEY, readAuthRaw());
        }
      } catch (e) {} finally {
        // Wait for IndexedDB's saved auth to restore before deciding whether this is
        // a first-run setup or an existing-password unlock.
        try { checkDeviceAndAuthenticate(); } catch (_) {}
      }
    })();

    const isEnc = v => typeof v === "string" && (v.indexOf("enc:v1:") === 0 || v.indexOf("enc:d1:") === 0);
    const DEVICE_ENC_KEY_NAME = "cg_device_aes_key_v1";
    let deviceEncKey = null;
    async function getOrCreateDeviceEncKey() {
      if (deviceEncKey) return deviceEncKey;
      try {
        if (!window.crypto || !crypto.subtle) return null;
        const existing = await idbGetSec(DEVICE_ENC_KEY_NAME);
        if (existing && typeof existing === "object" && existing.type === "secret") {
          deviceEncKey = existing;
          return deviceEncKey;
        }
        const generated = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        await idbSetSec(DEVICE_ENC_KEY_NAME, generated);
        deviceEncKey = generated;
        return deviceEncKey;
      } catch (e) { return null; }
    }
    async function deriveVaultKey(pw, saltB64) {
      const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
      return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: 210000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    }
    async function encPw(plain) {
      if (!plain) return "";
      if (isEnc(plain)) return plain;
      if (vaultKey) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, vaultKey, new TextEncoder().encode(plain));
        return "enc:v1:" + b64(iv) + ":" + b64(ct);
      }
      const dKey = await getOrCreateDeviceEncKey();
      if (dKey) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, dKey, new TextEncoder().encode(plain));
        return "enc:d1:" + b64(iv) + ":" + b64(ct);
      }
      return plain;
    }
    async function decPw(s) { // null = decrypt nahi ho paya (app locked / galat key)
      if (!isEnc(s)) return s || "";
      try {
        const p = s.split(":");
        if (p[1] === "v1") {
          if (!vaultKey) return null;
          return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p[2]) }, vaultKey, unb64(p[3])));
        }
        if (p[1] === "d1") {
          const dKey = await getOrCreateDeviceEncKey();
          if (!dKey) return null;
          return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p[2]) }, dKey, unb64(p[3])));
        }
        return null;
      } catch (e) { return null; }
    }
    async function getClientPw(c) { return decPw(c.password); }

    let encryptPasswordsTimer = null;
    async function encryptAllClientPasswordsAtRest() {
      try {
        const dKey = vaultKey ? null : await getOrCreateDeviceEncKey();
        if (!vaultKey && !dKey) return false;
        let changed = false;
        for (const c of clients) {
          if (!c || !c.password) continue;
          // Agar vaultKey available hai aur password enc:d1: hai to enc:v1: me upgrade karo; agar plain hai to encrypt karo
          if (!isEnc(c.password)) {
            const encrypted = await encPw(c.password);
            if (encrypted && isEnc(encrypted)) { c.password = encrypted; changed = true; }
          } else if (vaultKey && c.password.indexOf("enc:d1:") === 0) {
            const plain = await decPw(c.password);
            if (plain !== null && plain !== "") {
              const upgraded = await encPw(plain);
              if (upgraded && upgraded.indexOf("enc:v1:") === 0) { c.password = upgraded; changed = true; }
            }
          }
        }
        if (changed) {
          try {
            localStorage.setItem(CLIENTS_INIT_KEY, "1");
            localStorage.setItem(STORAGE_KEY, JSON.stringify(clients));
          } catch (e) {}
        }
        return changed;
      } catch (e) { return false; }
    }
    function scheduleEncryptClientPasswords() {
      if (encryptPasswordsTimer) clearTimeout(encryptPasswordsTimer);
      encryptPasswordsTimer = setTimeout(() => {
        encryptPasswordsTimer = null;
        encryptAllClientPasswordsAtRest();
      }, 60);
    }

    async function setupVault(pw, plainByKey) {
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      writeVaultSalt(salt);
      if (scriptUrl) { postVerifiedToAppsScript({ action: "saveVaultSalt", salt: salt }).catch(() => {}); }
      vaultKey = await deriveVaultKey(pw, salt);
      for (const c of clients) {
        let p = c.password || "";
        const ck = getClientKey(c);
        if (isEnc(p)) {
          const recovered = (plainByKey && (plainByKey.has(ck) ? plainByKey.get(ck) : plainByKey.get(c.sr))) || "";
          if (recovered) p = recovered;
          else if (p.indexOf("enc:d1:") === 0) {
            const decD1 = await decPw(p);
            if (decD1) p = decD1;
          }
        }
        if (p && !isEnc(p)) {
          c.password = await encPw(p);
        }
      }
      saveClients();
    }

    // ===== BIOMETRIC: sirf password login ke BAAD enable hota hai, is device par =====
    const BIO_KEY = "gst_bio_cred_v1";
    function bioEnrolled() { try { return !!(localStorage.getItem(BIO_KEY) || getCookie(BIO_KEY)) && hasStrongPw() && isDeviceTrusted(); } catch (e) { return false; } }
    async function bioSupported() {
      try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { return false; }
    }
    function refreshBioUI() {
      document.getElementById("biometricBtnContainer").classList.toggle("hidden", !bioEnrolled());
      document.getElementById("deviceBiometricBtn").classList.add("hidden"); // naye device par biometric se bypass nahi
    }
    const NATIVE_BIO_ASKED_KEY = "cg_native_bio_asked_v1";
    function maybeOfferNativeBio(forceAsk) {
      const native = window.CloudGSTNative;
      if (!native || !native.setBioLock) return false;
      let st = "none";
      try { st = native.bioStatus ? String(native.bioStatus()) : (native.hasBiometric && native.hasBiometric() ? "fingerprint" : "none"); } catch (_) {}
      if (st === "none") return false;
      let alreadyOn = false;
      try { alreadyOn = !!(native.isBioLockEnabled && native.isBioLockEnabled()); } catch (_) {}
      if (alreadyOn) return true;
      let alreadyAsked = false;
      try { alreadyAsked = localStorage.getItem(NATIVE_BIO_ASKED_KEY) === "1"; } catch (_) {}
      if (alreadyAsked && !forceAsk) return true;
      safeStorageSet(NATIVE_BIO_ASKED_KEY, "1");
      setTimeout(() => {
        try {
          const ok = window.confirm("👆 Would you like to use Fingerprint / Touch ID to unlock CloudGST?");
          if (ok) {
            native.setBioLock(true);
            if (window.__gpPaintBioLock) setTimeout(window.__gpPaintBioLock, 400);
          }
        } catch (_) {}
      }, 350);
      return true;
    }

    async function maybeOfferBio(fromPasswordSave) {
      if (window.CloudGSTNative) {
        maybeOfferNativeBio(Boolean(fromPasswordSave));
        return;
      }
      if (bioEnrolled() || !isDeviceTrusted() || !(await bioSupported())) return;
      document.getElementById("bioOfferBar").classList.remove("hidden");
    }
    async function enrollBiometric() {
      document.getElementById("bioOfferBar").classList.add("hidden");
      if (!hasStrongPw() || !isDeviceTrusted()) return;
      try {
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            rp: { name: "GST Client Portal" },
            user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "admin", displayName: "Administrator" },
            pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
            authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
            timeout: 60000
          }
        });
        if (cred) {
          const rawB64 = b64(cred.rawId);
          safeStorageSet(BIO_KEY, rawB64);
          setCookie(BIO_KEY, rawB64, 365);
          refreshBioUI();
          showToast("✅ Fingerprint/Face unlock is device par on ho gaya!");
        }
      } catch (e) { showToast("❌ Fingerprint on nahi ho paya (cancel ya support nahi)."); }
    }
    async function unlockVault(pw) {
      const salt = readVaultSalt();
      if (!salt) return setupVault(pw, null);
      vaultKey = await deriveVaultKey(pw, salt);
      // Security: sabhi client passwords ko localStorage me AES-GCM (enc:v1:) encrypted hi rakhein — kabhi plaintext wapas na likhein
      await encryptAllClientPasswordsAtRest();
    }

    async function setStrongPassword(pw) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iter = 210000;
      const h = await pwDerive(pw, salt, iter);
      const authPayload = JSON.stringify({ s: b64(salt), h: h, i: iter });
      memAuthRaw = authPayload;
      const lsSaved = safeStorageSet(AUTH_KEY, authPayload);
      setCookie(AUTH_COOKIE_KEY, authPayload, 365);
      try { sessionStorage.setItem(AUTH_KEY, authPayload); } catch (e) {}
      await idbSetSec(AUTH_KEY, authPayload);
      try {
        // purana kamzor PIN / master key / cookies hamesha ke liye hata do
        ["gst_tracker_pin_code_permanent","gst_permanent_pin","gst_tracker_pin_code_v3","gst_user_custom_pin_set","gst_custom_master_key"].forEach(k => localStorage.removeItem(k));
        localStorage.removeItem(FAIL_KEY);
        localStorage.removeItem("gst_bio_cred_v1"); // password badla to fingerprint dobara on karna hoga
      } catch (e) {}
      ["gst_permanent_pin","gst_user_custom_pin_set","gst_custom_master_key", BIO_KEY].forEach(k => setCookie(k, "", -1));
      return lsSaved || !!getCookie(AUTH_COOKIE_KEY);
    }
    async function verifyStrongPw(pw) {
      try {
        const raw = readAuthRaw();
        if (!raw) return false;
        const r = JSON.parse(raw);
        const h = await pwDerive(pw, unb64(r.s), r.i);
        let d = h.length ^ r.h.length;
        for (let k = 0; k < h.length; k++) d |= h.charCodeAt(k) ^ (r.h.charCodeAt(k) || 0);
        return d === 0;
      } catch (e) { return false; }
    }

    // ---- policy + meter ----
    function pwRuleList(pw) {
      const low = pw.toLowerCase();
      return [
        [`Kam se kam ${PW_MIN_LEN} characters`, pw.length >= PW_MIN_LEN],
        ["Capital letter (A-Z)", /[A-Z]/.test(pw)],
        ["Small letter (a-z)", /[a-z]/.test(pw)],
        ["Number (0-9)", /\d/.test(pw)],
        ["Symbol (@ # $ ! ...)", /[^A-Za-z0-9]/.test(pw)],
        ["Aam word / ek hi character 3 baar nahi", !PW_COMMON.some(w => low.includes(w)) && !/(.)\1{2,}/.test(pw)]
      ];
    }
    function validatePw(pw) {
      const bad = pwRuleList(pw).find(r => !r[1]);
      return bad ? "❌ Password rule poora nahi: " + bad[0] : "";
    }
    function pwScore(pw) {
      if (!pw) return 0;
      const rules = pwRuleList(pw);
      if (!rules.every(r => r[1])) return 1;
      let s = 2;
      if (pw.length >= 14) s++;
      if (pw.length >= 18) s++;
      return s;
    }
    function renderMeter() {
      const pw = document.getElementById("newPinInputSecure").value;
      const sc = pwScore(pw);
      const cols = ["#e2e8f0", "#ef4444", "#f59e0b", "#10b981", "#059669"];
      const names = ["", "Kamzor", "Theek-thaak", "Strong", "Bahut Strong"];
      document.querySelectorAll(".pw-seg").forEach((el, n) => { el.style.background = n < sc ? cols[sc] : "#e2e8f0"; });
      const lb = document.getElementById("pwStrengthLabel");
      lb.textContent = pw ? names[sc] : "";
      lb.style.color = cols[sc];
      document.getElementById("pwRules").innerHTML = pwRuleList(pw).map(r => `<li style="color:${r[1] ? "#059669" : "#64748b"}">${r[1] ? "✅" : "⬜"} ${r[0]}</li>`).join("");
    }
    function generatePw() {
      const U = "ABCDEFGHJKLMNPQRSTUVWXYZ", L = "abcdefghijkmnopqrstuvwxyz", D = "23456789", S = "!@#$%^&*?-_";
      const all = U + L + D + S;
      const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
      const c = [U[rnd(U.length)], L[rnd(L.length)], D[rnd(D.length)], S[rnd(S.length)]];
      while (c.length < 16) c.push(all[rnd(all.length)]);
      for (let k = c.length - 1; k > 0; k--) { const m = rnd(k + 1); [c[k], c[m]] = [c[m], c[k]]; }
      return c.join("");
    }

    // ---- brute-force lockout (5 galat try ke baad 30s, phir double, max 1 ghanta) ----
    function getFail() { try { return JSON.parse(localStorage.getItem(FAIL_KEY)) || { n: 0, until: 0 }; } catch (e) { return { n: 0, until: 0 }; } }
    function lockLeft() { return Math.max(0, getFail().until - Date.now()); }
    function recordFail() {
      const f = getFail(); f.n++;
      if (f.n >= 5) f.until = Date.now() + Math.min(30000 * Math.pow(2, f.n - 5), 3600000);
      try { localStorage.setItem(FAIL_KEY, JSON.stringify(f)); } catch (e) {}
      return f;
    }
    let lockTimer = null;
    function refreshLockUI() {
      const err = document.getElementById("pinErrorMsg"), btn = document.getElementById("unlockPinBtn");
      const left = lockLeft();
      if (left > 0) {
        err.textContent = `⏳ Bahut zyada galat koshish. ${Math.ceil(left / 1000)} sec baad try karein.`;
        err.classList.remove("hidden"); btn.disabled = true; btn.style.opacity = .5;
        if (!lockTimer) lockTimer = setInterval(refreshLockUI, 1000);
      } else {
        btn.disabled = false; btn.style.opacity = 1;
        if (lockTimer) { clearInterval(lockTimer); lockTimer = null; err.classList.add("hidden"); }
      }
    }
    function unlockApp(msg, viaPw, fromPasswordSave) {
      document.getElementById("pinLockOverlay").classList.add("hidden");
      document.getElementById("pinErrorMsg").classList.add("hidden");
      document.getElementById("pinInput").value = "";
      showToast(msg || "App Unlocked! 🔓");
      if (viaPw) maybeOfferBio(Boolean(fromPasswordSave));
    }

    // ---- password modal ----
    function openPwModal(mode) {
      pwMode = mode;
      const ov = document.getElementById("changePinModalOverlay");
      const isChange = mode === "change";
      document.getElementById("oldPwWrap").classList.toggle("hidden", !isChange);
      document.getElementById("oldPinInput").required = isChange;
      document.getElementById("cancelChangePinBtn").classList.toggle("hidden", !isChange);
      document.getElementById("changePwTitle").textContent = isChange ? "Password Badlein" : (mode === "migrate" ? "Strong Password Banayein" : "Naya Password Set Karein");
      document.getElementById("changePwSub").textContent = isChange ? "Pehle purana password verify karein" : "Purana 6-digit PIN ab band hoga. Naya strong password zaroori hai.";
      // pinLockOverlay uses z-index 2147483647; setup/reset must render above it.
      if (!isChange) document.getElementById("pinLockOverlay").classList.add("hidden");
      ov.style.zIndex = isChange ? "" : "60";
      ["oldPinInput","newPinInputSecure","confirmNewPinInput"].forEach(id => { const el = document.getElementById(id); el.value = ""; el.type = "password"; });
      document.getElementById("changePinErrorMsg").classList.add("hidden");
      renderMeter();
      ov.classList.remove("hidden");
      document.getElementById(isChange ? "oldPinInput" : "newPinInputSecure").focus();
    }

    document.addEventListener("click", e => {
      const eye = e.target.closest(".pw-eye");
      if (eye) { const el = document.getElementById(eye.dataset.target); el.type = el.type === "password" ? "text" : "password"; }
    });
    document.getElementById("newPinInputSecure").addEventListener("input", renderMeter);
    document.getElementById("genPwBtn").addEventListener("click", () => {
      const pw = generatePw();
      ["newPinInputSecure","confirmNewPinInput"].forEach(id => { const el = document.getElementById(id); el.value = pw; el.type = "text"; });
      renderMeter();
      showToast("🎲 Password ban gaya — isse kisi safe jagah note kar lein!");
    });

    document.getElementById("pinUnlockForm").addEventListener("submit", async e => {
      e.preventDefault();
      const err = document.getElementById("pinErrorMsg");
      if (!hasStrongPw() && !appPin) {
        document.getElementById("pinInput").value = "";
        document.getElementById("pinLockOverlay").classList.add("hidden");
        openPwModal("migrate");
        return;
      }
      if (lockLeft() > 0) { refreshLockUI(); return; }
      const entered = document.getElementById("pinInput").value;
      let ok;
      if (hasStrongPw()) ok = await verifyStrongPw(entered);
      else ok = Boolean(appPin && entered === appPin); // sirf ek baar: purane PIN se upgrade
      if (ok) {
        try { localStorage.removeItem(FAIL_KEY); } catch (e) {}
        if (hasStrongPw()) { await unlockVault(entered); unlockApp(undefined, true); }
        else { document.getElementById("pinInput").value = ""; openPwModal("migrate"); }
      } else {
        const f = recordFail();
        document.getElementById("pinInput").value = "";
        if (f.n >= 5) { refreshLockUI(); }
        else { err.textContent = `❌ Galat Password! (${5 - f.n} koshish baaki)`; err.classList.remove("hidden"); document.getElementById("pinInput").focus(); }
      }
    });

    document.getElementById("forgotPinBtn").addEventListener("click", () => {
      document.getElementById("forgotPinBox").classList.toggle("hidden");
    });
    document.getElementById("wipeDeviceBtn").addEventListener("click", async () => {
      const er = document.getElementById("resetErrorMsg");
      if (document.getElementById("resetConfirmInput").value.trim().toUpperCase() !== "RESET") {
        er.textContent = "❌ Confirm ke liye RESET likhein."; er.classList.remove("hidden"); return;
      }
      const btn = document.getElementById("wipeDeviceBtn");
      btn.disabled = true;
      try {
        await resetLocalDevice();
        location.reload();
      } catch (_) {
        er.textContent = "Reset पूरा नहीं हुआ। Registration और दूसरे tabs बंद करके दोबारा कोशिश करें।";
        er.classList.remove("hidden");
        btn.disabled = false;
      }
    });

    document.getElementById("openChangePinModalBtn").addEventListener("click", () => openPwModal("change"));
    document.getElementById("cancelChangePinBtn").addEventListener("click", () => {
      document.getElementById("changePinModalOverlay").classList.add("hidden");
    });

    document.getElementById("secureChangePinForm").addEventListener("submit", async e => {
      e.preventDefault();
      const errEl = document.getElementById("changePinErrorMsg");
      const fail = m => { errEl.textContent = m; errEl.classList.remove("hidden"); };
      const oldPw = document.getElementById("oldPinInput").value;
      const np = document.getElementById("newPinInputSecure").value;
      const cp = document.getElementById("confirmNewPinInput").value;
      if (pwMode === "change") {
        if (lockLeft() > 0) return fail("⏳ Kuch der baad try karein.");
        const okOld = hasStrongPw() ? await verifyStrongPw(oldPw) : Boolean(appPin && oldPw === appPin);
        if (!okOld) { recordFail(); return fail("❌ Purana password galat hai!"); }
      }
      const msg = validatePw(np);
      if (msg) return fail(msg);
      if (np !== cp) return fail("❌ Naya password aur Confirm match nahi ho rahe!");
      let plainBySr = null;
      if (pwMode === "change") {
        const vs = readVaultSalt();
        if (!vaultKey && vs) vaultKey = await deriveVaultKey(oldPw, vs);
        plainBySr = new Map();
        for (const c of clients) { const pl = await decPw(c.password); if (pl !== null) plainBySr.set(getClientKey(c), pl); }
      } else if (pwMode === "reset") {
        const n = clients.filter(c => isEnc(c.password)).length;
        const formEl = document.getElementById("secureChangePinForm");
        if (n > 0 && formEl.dataset.confirmWipe !== "1") {
          formEl.dataset.confirmWipe = "1";
          return fail("⚠️ Reset karne par " + n + " clients ke saved GST portal passwords mit jayenge. Confirm karne ke liye dobara 'Save Strong Password' dabayein.");
        }
        if (formEl) formEl.dataset.confirmWipe = "";
      }
      await setStrongPassword(np);
      await setupVault(np, plainBySr);
      loadPin();
      document.getElementById("changePinModalOverlay").classList.add("hidden");
      document.getElementById("changePinModalOverlay").style.zIndex = "";
      if (pwMode !== "change") unlockApp("🔐 Strong password set ho gaya! App unlock hai.", true, true);
      else { showToast("🔐 Naya strong password save ho gaya!"); maybeOfferBio(true); }
    });

    document.getElementById("lockAppBtn").addEventListener("click", () => { vaultKey = null; refreshBioUI(); });
    document.getElementById("bioOfferYes").addEventListener("click", enrollBiometric);
    document.getElementById("bioOfferLater").addEventListener("click", () => document.getElementById("bioOfferBar").classList.add("hidden"));
    refreshBioUI();

    // Fingerprint ek baar on hone ke baad lock screen aate hi apne se prompt aayega (button dabane ki zarurat nahi)
    let bioAutoBusy = false;
    async function autoBio() {
      if (bioAutoBusy || !bioEnrolled()) return;
      const lock = document.getElementById("pinLockOverlay");
      if (lock.classList.contains("hidden") || document.hidden) return;
      bioAutoBusy = true;
      try { await triggerBiometricAuthentication(); } finally { bioAutoBusy = false; }
    }
    setTimeout(autoBio, 500);
    document.getElementById("lockAppBtn").addEventListener("click", () => setTimeout(autoBio, 400));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(autoBio, 300); });


    // Fresh device (na password, na Sheet URL): OTP screen par hi URL daalne ka option
    function refreshOtpSetupUI() {
      const need = !scriptUrl && !hasStrongPw();
      document.getElementById("otpSetupUrlBox").classList.toggle("hidden", !need);
      if (need) document.getElementById("otpModalSubtitle").textContent = "Is device par Sheet connect nahi hai. Pehle neeche Apps Script URL dalein, phir Gmail par OTP aayega.";
    }
    document.getElementById("otpConnectUrlBtn").addEventListener("click", () => {
      if (scriptUrl || hasStrongPw()) return; // sirf bilkul fresh setup me
      const u = document.getElementById("otpScriptUrlInput").value.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u)) {
        showToast("❌ Sahi Apps Script URL dalein (https://script.google.com/macros/s/.../exec)");
        return;
      }
      savePermanentConfig(u, null);
      scriptUrl = u;
      refreshOtpSetupUI();
      sendDeviceEmailOtp();
    });

    // Emergency/master-key button ab nahi chalega (backdoor hata diya)
    document.getElementById("skipOtpEmergencyBtn").classList.add("hidden");

    // 10-minute idle auto-lock removed as requested — app locks only via manual Lock button or fresh launch.

