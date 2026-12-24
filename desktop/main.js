"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const { app, BrowserWindow, ipcMain, shell, clipboard, dialog, Notification, safeStorage } = require("electron");
const { DesktopLogin } = require("./phone-login");
const { DesktopFetch } = require("./phone-fetch");
const { openPortalWindow } = require("./portal-window");
const { GstOtpStore, GstOtpImapMonitor } = require("./otp-engine");
const { openOtpSettingsWindow } = require("./otp-settings-window");
const { toWhatsAppDesktopUrl } = require("./whatsapp-link");
const { openPreviewWindow } = require("./preview-window");

const APP_VERSION = "win-" + (require("./package.json").version || "6.3.4");
const MAX_SLOTS = 5;
const registrationApp = require('./package.json').name === 'gst-registration';
const PREFERRED_PORT = registrationApp ? 18473 : 18472;

let mainWin = null;
let mainWinCreation = null;
let appIsQuitting = false;
let regWinRef = null;
let otpWinRef = null;
let otpStore = null;
let otpMonitor = null;
let lastFocusedPortalWin = null;
const openPortalWindows = new Set();
let assetServer = null;
let assetServer6 = null;
let serverPort = PREFERRED_PORT;

// ===== Windows Hello fingerprint lock (EXE) — flag userData me persist, startup par gate =====
let bioLockEnabled = false;
function bioLockFile() {
  return path.join(app.getPath("userData"), "cg-biolock.json");
}
function loadBioLock() {
  try { bioLockEnabled = !!JSON.parse(fs.readFileSync(bioLockFile(), "utf8")).enabled; }
  catch (_) { bioLockEnabled = false; }
}

const phoneLogins = new Array(MAX_SLOTS).fill(null);
const phoneFetches = new Array(MAX_SLOTS).fill(null);
const uploadBuffers = new Array(MAX_SLOTS).fill("");
const payloads = new Map();

function clampSlot(raw) {
  const n = Number(raw) || 0;
  return Math.max(0, Math.min(MAX_SLOTS - 1, n));
}

function makeId(prefix, slot) {
  return `${prefix}_${slot}_${Date.now()}_${Math.floor(Math.random() * 9000 + 1000)}`;
}

function storePayload(id, payload) {
  if (!id) return;
  payloads.set(id, String(payload || ""));
  if (payloads.size > 60) {
    const oldest = payloads.keys().next().value;
    if (oldest) payloads.delete(oldest);
  }
}

function resolveAppDir() {
  const unpacked = path.join(__dirname.replace("app.asar", "app.asar.unpacked"), "app");
  if (fs.existsSync(path.join(unpacked, "index.html"))) return unpacked;
  const local = path.join(__dirname, "app");
  if (fs.existsSync(path.join(local, "index.html"))) return local;
  const repoAssets = path.join(__dirname, "..", "android", "app", "src", "main", "assets", "app");
  if (fs.existsSync(path.join(repoAssets, "index.html"))) return repoAssets;
  return local;
}

function resolveIconPath() {
  const unpackedDir = __dirname.replace("app.asar", "app.asar.unpacked");
  for (const cand of [
    path.join(unpackedDir, "icon.ico"),
    path.join(unpackedDir, "icon.png"),
    path.join(__dirname, "icon.ico"),
    path.join(__dirname, "icon.png")
  ]) {
    if (fs.existsSync(cand)) return cand;
  }
  return undefined;
}

function mimeFor(ext) {
  switch (ext.toLowerCase()) {
    case ".html":
    case ".htm":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "application/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    case ".ttf":
      return "font/ttf";
    case ".wasm":
      return "application/wasm";
    default:
      return "application/octet-stream";
  }
}

function startAssetServer(rootDir) {
  const absRoot = path.resolve(rootDir);
  return new Promise((resolve, reject) => {
    const handler = (req, res) => {
      try {
        let reqPath = String((req.url || "/").split("?")[0]);
        reqPath = decodeURIComponent(reqPath);
        if (!reqPath || reqPath === "/") reqPath = "/index.html";
        reqPath = reqPath.replace(/^\/+/, "");
        // Windows Hello lock page (WebAuthn ko secure context chahiye — isliye server se hi serve)
        if (reqPath === "__biolock.html") {
          const lockHtml = fs.readFileSync(path.join(__dirname, "bio-lock.html"));
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": lockHtml.length, "Cache-Control": "no-cache" });
          if (req.method === "HEAD") res.end();
          else res.end(lockHtml);
          return;
        }
        const filePath = path.resolve(absRoot, reqPath);
        if (!filePath.startsWith(absRoot) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Not Found");
          return;
        }
        const data = fs.readFileSync(filePath);
        res.writeHead(200, {
          "Content-Type": mimeFor(path.extname(filePath)),
          "Content-Length": data.length,
          "Cache-Control": "no-cache"
        });
        if (req.method === "HEAD") res.end();
        else res.end(data);
      } catch (e) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Server Error");
      }
    };
    const srv = http.createServer(handler);
    // IPv6 loopback (::1) bhi SAME port par — Windows "localhost" pehle ::1 maangta hai;
    // bina iske lock page URL 127.0.0.1 par chala jata hai jahan Windows Hello (IP rpId) fail hota hai
    const srv6 = http.createServer(handler);
    srv6.on("error", () => {});

    srv.once("error", () => {
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        serverPort = (addr && addr.port) || PREFERRED_PORT;
        assetServer = srv;
        try { assetServer6 = srv6; srv6.listen(serverPort, "::1"); } catch (_) {}
        resolve(`http://127.0.0.1:${serverPort}/index.html`);
      });
    });

    srv.listen(PREFERRED_PORT, "127.0.0.1", () => {
      serverPort = PREFERRED_PORT;
      assetServer = srv;
      try { assetServer6 = srv6; srv6.listen(PREFERRED_PORT, "::1"); } catch (_) {}
      resolve(`http://127.0.0.1:${serverPort}/index.html`);
    });
  });
}

function safeFileName(raw) {
  let n = String(raw || "").trim().replace(/[\\/:*?"<>|]/g, "_");
  if (!n) n = `CloudGST_${Date.now()}`;
  if (n.length > 100) n = n.slice(-100);
  return n;
}

function saveToDownloads(name, b64) {
  const dlDir = app.getPath("downloads");
  const clean = safeFileName(name);
  let target = path.join(dlDir, clean);
  if (fs.existsSync(target)) {
    const ext = path.extname(clean);
    const base = path.basename(clean, ext);
    target = path.join(dlDir, `${base}_${Date.now()}${ext}`);
  }
  const buf = Buffer.from(String(b64 || ""), "base64");
  fs.writeFileSync(target, buf);
  return target;
}

function notifyUiToast(msg) {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send("cg:toast-ui", String(msg || ""));
  }
}

function openExternalSmart(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return;
  const waUrl = toWhatsAppDesktopUrl(url);
  if (waUrl) {
    shell.openExternal(waUrl).catch(() => {
      if (url.startsWith("http://") || url.startsWith("https://")) {
        shell.openExternal(url).catch(() => {});
      }
    });
    return;
  }
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("mailto:") ||
    url.startsWith("tel:")
  ) {
    shell.openExternal(url).catch(() => {});
  }
}

function broadcastOtpState() {
  if (!otpStore) return;
  const snap = otpStore.snapshot();
  if (otpWinRef && !otpWinRef.isDestroyed()) {
    try { otpWinRef.webContents.send("cg:otp-state-push", snap); } catch (_) {}
  }
  if (mainWin && !mainWin.isDestroyed()) {
    try { mainWin.webContents.send("cg:otp-status-ui", snap); } catch (_) {}
  }
  for (const pw of openPortalWindows) {
    if (pw && !pw.isDestroyed() && typeof pw.__cgUpdateOtpStatus === "function") {
      try { pw.__cgUpdateOtpStatus(snap.status); } catch (_) {}
    }
  }
}

function dispatchOtpArrival(entry, { autoActions = true } = {}) {
  if (!entry || !entry.otp) return;
  const otp = String(entry.otp);
  const clientName = String(entry.clientName || "GST Taxpayer");
  const formRef = String(entry.formRef || "GST EVC OTP");
  const copied = Boolean(autoActions && otpStore && otpStore.isAutoCopyEnabled);
  if (copied) {
    try { clipboard.writeText(otp); } catch (_) {}
  }
  try {
    if (Notification && typeof Notification.isSupported === "function" && Notification.isSupported()) {
      const notif = new Notification({
        title: `🔑 GST OTP: ${otp}`,
        body: `${clientName} · ${formRef}${copied ? " (Copied)" : ""}`,
        icon: resolveIconPath(),
        silent: false
      });
      notif.on("click", () => {
        try { if (autoActions) clipboard.writeText(otp); } catch (_) {}
        const target = (lastFocusedPortalWin && !lastFocusedPortalWin.isDestroyed())
          ? lastFocusedPortalWin
          : (mainWin && !mainWin.isDestroyed() ? mainWin : null);
        if (target) {
          if (target.isMinimized()) target.restore();
          target.show();
          target.focus();
        }
      });
      notif.show();
    }
  } catch (_) {}

  if (autoActions) {
    for (const pw of openPortalWindows) {
      if (pw && !pw.isDestroyed() && typeof pw.__cgHandleIncomingOtp === "function") {
        try { pw.__cgHandleIncomingOtp(entry); } catch (_) {}
      }
    }
  }
  notifyUiToast(`🔑 OTP: ${otp} · ${clientName}${copied ? " (Copied)" : ""}`);
}

function openOtpSettings(parentWin) {
  if (!otpStore || !otpMonitor) return;
  const targetParent = (parentWin && !parentWin.isDestroyed())
    ? parentWin
    : ((lastFocusedPortalWin && !lastFocusedPortalWin.isDestroyed()) ? lastFocusedPortalWin : mainWin);
  otpWinRef = openOtpSettingsWindow({
    parent: targetParent,
    iconPath: resolveIconPath()
  });
  if (otpWinRef) {
    otpWinRef.once("closed", () => { otpWinRef = null; });
  }
}

function initOtpSystem() {
  if (registrationApp || otpStore) return;
  otpStore = new GstOtpStore({
    userDataDir: app.getPath("userData"),
    safeStorage
  });
  otpMonitor = new GstOtpImapMonitor(otpStore);
  otpStore.on("change", () => broadcastOtpState());
  otpMonitor.on("otp", (entry) => dispatchOtpArrival(entry, { autoActions: true }));
  otpMonitor.startIfEnabled();
}

function registerIpc() {
  ipcMain.on("cg:appVersion", (ev) => {
    ev.returnValue = APP_VERSION;
  });

  // Windows Hello fingerprint lock (EXE)
  ipcMain.on("cg:bioLockEnabled", (ev) => {
    ev.returnValue = bioLockEnabled;
  });
  ipcMain.on("cg:setBioLock", (_ev, enable) => {
    bioLockEnabled = !!enable;
    try { fs.writeFileSync(bioLockFile(), JSON.stringify({ enabled: bioLockEnabled })); } catch (_) {}
  });
  ipcMain.on("cg:bioUnlocked", () => {
    try {
      bioUnlockedFlag = true;
      if (bioLockWin && !bioLockWin.isDestroyed()) { try { bioLockWin.close(); } catch (_) {} }
      // App peeche pehle se loaded hai — bas reveal = mobile jaisa instant unlock
      if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); }
    } catch (_) {}
  });

  ipcMain.on("cg:phoneLoginStartSlot", (ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    const id = makeId("pl", slot);
    payloads.delete(id);
    if (!phoneLogins[slot]) {
      phoneLogins[slot] = new DesktopLogin(slot, (rid, payload) => storePayload(rid, payload));
    }
    if (phoneLogins[slot].isBusy()) {
      storePayload(id, JSON.stringify({ ok: false, source: "phone", code: "busy", error: `Tab ${slot + 1} par login pehle se chal raha hai.` }));
      ev.returnValue = id;
      return;
    }
    phoneLogins[slot].start(id, arg && arg.user, arg && arg.pass);
    ev.returnValue = id;
  });

  ipcMain.on("cg:phoneLoginCaptchaSlot", (_ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    if (phoneLogins[slot]) phoneLogins[slot].submitCaptcha(arg && arg.captcha);
  });

  ipcMain.on("cg:phoneLoginOtpSlot", (_ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    if (phoneLogins[slot]) phoneLogins[slot].submitOtp(arg && arg.otp);
  });

  ipcMain.on("cg:phoneCancelSlot", (_ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    if (phoneLogins[slot]) phoneLogins[slot].cancel();
    if (phoneFetches[slot]) phoneFetches[slot].cancel();
    uploadBuffers[slot] = "";
  });

  ipcMain.on("cg:phoneFetch2bSlot", (ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    const id = makeId("pf", slot);
    payloads.delete(id);
    if (!phoneFetches[slot]) {
      phoneFetches[slot] = new DesktopFetch(slot, (rid, payload) => storePayload(rid, payload));
    }
    phoneFetches[slot].start(id, arg && arg.fy, arg && arg.mon);
    ev.returnValue = id;
  });

  ipcMain.on("cg:phoneUploadInit", (ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    uploadBuffers[slot] = "";
    ev.returnValue = true;
  });

  ipcMain.on("cg:phoneUploadAppend", (ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    const ch = String((arg && arg.chunk) || "");
    if (uploadBuffers[slot].length + ch.length <= 30 * 1024 * 1024) {
      uploadBuffers[slot] += ch;
    }
    ev.returnValue = true;
  });

  ipcMain.on("cg:phoneUploadGstr1Slot", (ev, arg) => {
    const slot = clampSlot(arg && arg.slot);
    const id = makeId("pu", slot);
    const b64 = uploadBuffers[slot] || "";
    uploadBuffers[slot] = "";
    payloads.delete(id);
    if (!phoneFetches[slot]) {
      phoneFetches[slot] = new DesktopFetch(slot, (rid, payload) => storePayload(rid, payload));
    }
    phoneFetches[slot].startUploadGstr1(id, arg && arg.fy, arg && arg.mon, arg && arg.fileName, b64);
    ev.returnValue = id;
  });

  ipcMain.on("cg:phonePayloadFor", (ev, arg) => {
    const id = String((arg && arg.id) || "");
    ev.returnValue = payloads.get(id) || "";
  });

  ipcMain.on("cg:phoneFetchChunk", (ev, arg) => {
    const id = String((arg && arg.id) || "");
    const p = payloads.get(id) || "";
    const off = Math.max(0, Number(arg && arg.offset) || 0);
    const len = Math.max(1, Math.min(Number(arg && arg.len) || 200000, 400000));
    ev.returnValue = p.slice(off, off + len);
  });

  ipcMain.on("cg:clearPhonePayload", (_ev, arg) => {
    const id = String((arg && arg.id) || "");
    if (id) payloads.delete(id);
  });

  ipcMain.on("cg:phoneStage", (ev) => {
    const parts = [];
    for (let i = 0; i < MAX_SLOTS; i++) {
      if (phoneLogins[i] && phoneLogins[i].isBusy()) parts.push(`T${i + 1}:login:${phoneLogins[i].stage()}`);
      else if (phoneFetches[i] && phoneFetches[i].isBusy()) parts.push(`T${i + 1}:fetch:${phoneFetches[i].stage()}`);
    }
    ev.returnValue = parts.length ? parts.join(" | ") : "idle";
  });

  ipcMain.on("cg:openPortal", (_ev, arg) => {
    let pw = null;
    pw = openPortalWindow({
      username: (arg && arg.u) || "",
      password: (arg && arg.p) || "",
      gstin: (arg && arg.g) || "",
      fp: (arg && arg.fp) || "",
      periodLabel: (arg && arg.per) || "",
      parent: mainWin,
      iconPath: resolveIconPath(),
      onStopBot: () => {
        let n = 0;
        for (const f of phoneFetches) { try { if (f && f.isBusy()) { f.cancel(); n++; } } catch (_) {} }
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("cg:bot-stopped", n);
      },
      onFileDownloaded: (savedPath, portalWin) => {
        openPreviewWindow({
          filePath: savedPath,
          parent: portalWin || mainWin,
          iconPath: resolveIconPath()
        });
      },
      otpBridge: otpStore && otpMonitor ? {
        getState: () => otpStore.snapshot(),
        openSettings: () => openOtpSettings(pw),
        triggerTurboBurst: () => otpMonitor.triggerTurboBurst(25),
        copyOtp: (code) => {
          try { clipboard.writeText(String(code || "")); } catch (_) {}
          notifyUiToast(`📋 OTP ${String(code || "")} copied!`);
        }
      } : null
    });
    if (pw) {
      openPortalWindows.add(pw);
      lastFocusedPortalWin = pw;
      pw.on("focus", () => { lastFocusedPortalWin = pw; });
      pw.once("closed", () => {
        openPortalWindows.delete(pw);
        if (lastFocusedPortalWin === pw) {
          lastFocusedPortalWin = openPortalWindows.values().next().value || null;
        }
      });
    }
  });

  ipcMain.on("cg:openOtpSettings", () => openOtpSettings(mainWin));

  ipcMain.handle("cg:otpState", () => (otpStore ? otpStore.snapshot() : {
    status: "Unavailable",
    email: "",
    hasSavedPassword: false,
    encryptionAvailable: false,
    enabled: false,
    autoFill: true,
    autoCopy: true,
    mailbox: "INBOX",
    history: [],
    latestFreshOtp: null
  }));

  ipcMain.handle("cg:otpSave", (_ev, cfg) => {
    if (!otpStore || !otpMonitor) return null;
    const c = cfg || {};
    otpStore.saveCredentials({ email: c.email, appPassword: c.appPassword });
    if (typeof c.mailbox === "string") otpStore.setMailbox(c.mailbox);
    if (typeof c.autoFill === "boolean") otpStore.setAutoFillEnabled(c.autoFill);
    if (typeof c.autoCopy === "boolean") otpStore.setAutoCopyEnabled(c.autoCopy);
    if (c.start) otpMonitor.start();
    return otpStore.snapshot();
  });

  ipcMain.handle("cg:otpStart", () => {
    if (!otpStore || !otpMonitor) return null;
    otpMonitor.start();
    return otpStore.snapshot();
  });

  ipcMain.handle("cg:otpStop", () => {
    if (!otpStore || !otpMonitor) return null;
    otpMonitor.stop(true);
    return otpStore.snapshot();
  });

  ipcMain.handle("cg:otpCheckNow", async () => {
    if (!otpStore || !otpMonitor) return { hits: 0, state: null };
    const hits = await otpMonitor.checkNow();
    return { hits, state: otpStore.snapshot() };
  });

  ipcMain.handle("cg:otpClearHistory", () => {
    if (!otpStore) return null;
    otpStore.clearHistory();
    return otpStore.snapshot();
  });

  ipcMain.handle("cg:otpTest", () => {
    dispatchOtpArrival({
      otp: "847291",
      clientName: "TEST CLIENT",
      formRef: "Test Notification",
      timestampMs: Date.now(),
      emailUid: 0
    }, { autoActions: false });
    return { ok: true };
  });

  ipcMain.handle("cg:otpFill", async (_ev, entry) => {
    const target = (lastFocusedPortalWin && !lastFocusedPortalWin.isDestroyed())
      ? lastFocusedPortalWin
      : Array.from(openPortalWindows).find((w) => w && !w.isDestroyed());
    if (!target || typeof target.__cgFillOtp !== "function") {
      return { ok: false, reason: "no_portal" };
    }
    const status = await target.__cgFillOtp(entry);
    target.show();
    target.focus();
    return { ok: status === "filled" || status === "filled_split", status };
  });

  ipcMain.on("cg:otpCopy", (_ev, code) => {
    try { clipboard.writeText(String(code || "")); } catch (_) {}
    if (code) notifyUiToast(`📋 OTP ${String(code)} copied!`);
  });

  // 🆕 New GST Registration — in-app browser window, koi login nahi.
  // "I am a" -> Taxpayer, State -> Uttar Pradesh, Email pre-filled (user badal sakta hai).
  const loadRegAutofillJs = () => {
    const candidates = [
      path.join(__dirname, "app", "js", "reg-autofill.js"),
      path.join(__dirname, "..", "android", "app", "src", "main", "assets", "app", "js", "reg-autofill.js"),
      path.join(__dirname, "..", "web", "js", "reg-autofill.js")
    ];
    for (const c of candidates) {
      try { const s = fs.readFileSync(c, "utf8"); if (s && s.trim()) return s; } catch (_) {}
    }
    return "";
  };
  const REG_AUTOFILL_JS = loadRegAutofillJs();
  const injectRegAutofill = (target) => {
    if (!REG_AUTOFILL_JS || !target || target.isDestroyed()) return;
    target.executeJavaScript(REG_AUTOFILL_JS, true).catch(() => {});
  };
  const loadRegScanJs = () => {
    const candidates = [
      path.join(__dirname, "app", "js", "reg-scan.js"),
      path.join(__dirname, "..", "android", "app", "src", "main", "assets", "app", "js", "reg-scan.js"),
      path.join(__dirname, "..", "web", "js", "reg-scan.js")
    ];
    for (const c of candidates) {
      try { const s = fs.readFileSync(c, "utf8"); if (s && s.trim()) return s; } catch (_) {}
    }
    return "";
  };
  const loadRegJsQr = () => {
    const candidates = [
      path.join(__dirname, "app", "vendor", "jsQR.js"),
      path.join(__dirname, "..", "android", "app", "src", "main", "assets", "app", "vendor", "jsQR.js"),
      path.join(__dirname, "..", "web", "vendor", "jsQR.js")
    ];
    for (const c of candidates) {
      try { const s = fs.readFileSync(c, "utf8"); if (s && s.trim()) return s; } catch (_) {}
    }
    return "";
  };
  const REG_SCAN_JS = loadRegScanJs();
  const REG_JSQR_JS = loadRegJsQr();
  const injectRegScan = (target) => {
    if (!target || target.isDestroyed()) return;
    if (REG_JSQR_JS) target.executeJavaScript(REG_JSQR_JS, true).catch(() => {});
    if (REG_SCAN_JS) target.executeJavaScript(REG_SCAN_JS, true).catch(() => {});
  };
  const REG_SCAN_STORE_FILE = () => path.join(app.getPath("userData"), "cg-reg-scan.json");

  // Share inbox (WhatsApp photos) -> New Registration window: files [{name,mime,b64}]
  let pendingRegImports = [];
  // Workbench (pageNewRegMain) -> Part A/B autofill payload
  let pendingRegData = null;
  // Registration partitions are ephemeral. Require all windows to close so a
  // late scanner save cannot recreate the deleted file after reset.
  const registrationWindows = new Set();
  ipcMain.handle("cg:resetRegistration", event => {
    if (event.sender !== mainWin?.webContents || registrationWindows.size) return false;
    fs.rmSync(REG_SCAN_STORE_FILE(), { force:true });
    pendingRegImports = [];
    pendingRegData = null;
    return true;
  });
  const openRegWindow = () => {
    if (!registrationApp) return;
    try {
      const regWin = new BrowserWindow({
        width: 1150,
        height: 800,
        minWidth: 720,
        minHeight: 540,
        parent: mainWin || undefined,
        title: "New GST Registration",
        icon: resolveIconPath(),
        autoHideMenuBar: true,
        webPreferences: {
          // scanned data is saved via the native userData bridge (cg-reg-scan.json) — page storage stays ephemeral
          partition: "reg_" + Date.now(),
          contextIsolation: true,
          nodeIntegration: false,
          preload: path.join(__dirname, "preload-reg.js")
        }
      });
      registrationWindows.add(regWin);
      regWinRef = regWin;
      regWin.on("close", event => {
        const answer = dialog.showMessageBoxSync(regWin, {
          type: "warning", title: "New GST Registration",
          message: "GST रजिस्ट्रेशन बंद करें?",
          detail: "बिना सेव की गई जानकारी हट सकती है।",
          buttons: ["No · नहीं", "Yes · हाँ"], defaultId: 0, cancelId: 0
        });
        if (answer !== 1) event.preventDefault();
      });
      regWin.on("closed", () => { registrationWindows.delete(regWin); if (regWinRef === regWin) regWinRef = null; });
      regWin.webContents.setWindowOpenHandler(({ url }) => {
        try {
          const host = String((new URL(url)).hostname || "").toLowerCase();
          if (host === "gst.gov.in" || host.endsWith(".gst.gov.in")) return { action: "allow" };
        } catch (_) {}
        if (url && /^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
        return { action: "deny" };
      });
      regWin.webContents.on("did-finish-load", () => {
        injectRegAutofill(regWin.webContents);
        injectRegScan(regWin.webContents);
        flushRegImports(regWin.webContents);
        flushRegData(regWin.webContents);
      });
      regWin.webContents.on("did-navigate-in-page", () => {
        injectRegAutofill(regWin.webContents);
        injectRegScan(regWin.webContents);
        flushRegImports(regWin.webContents);
        flushRegData(regWin.webContents);
      });
      regWin.loadURL("https://reg.gst.gov.in/registration/").catch(() => {});
    } catch (e) {
      // Last resort: system browser me khol do
      try { shell.openExternal("https://reg.gst.gov.in/registration/"); } catch (_) {}
    }
  };
  ipcMain.on("cg:openReg", openRegWindow);
  ipcMain.on("cg:openRegWithFiles", (_ev, arg) => {
    if (!registrationApp) return;
    try {
      const arr = JSON.parse(String(arg || "[]"));
      if (!Array.isArray(arr) || !arr.length) return;
      pendingRegImports.push(...arr);
    } catch (_) { return; }
    if (regWinRef && !regWinRef.isDestroyed()) {
      regWinRef.show();
      regWinRef.focus();
      if (!regWinRef.webContents.isLoading()) flushRegImports(regWinRef.webContents);
      return;
    }
    openRegWindow();
  });
  // Share-inbox photos -> reg panel "Shared Photos" box (upload hone wale)
  const flushRegImports = (target) => {
    try {
      if (!target || target.isDestroyed()) return;
      if (!target.getURL().startsWith('https://reg.gst.gov.in/')) return;
      const files = pendingRegImports;
      pendingRegImports = [];
      for (const f of files) {
        const name = String((f && f.name) || "document");
        const mime = String((f && f.mime) || "");
        const b64 = String((f && f.b64) || "");
        if (!b64) continue;
        target.executeJavaScript(
          `window.__cgRegShareImport&&window.__cgRegShareImport(${JSON.stringify(name)},${JSON.stringify(mime)},${JSON.stringify(b64)});`,
          true
        ).catch(() => {});
      }
    } catch (_) {}
  };
  // Workbench Part A/B autofill data -> reg panel fill engine (reg-autofill.js)
  ipcMain.on("cg:openRegWithData", (_ev, arg) => {
    if (!registrationApp) return;
    const json = String(arg || "{}");
    const live = regWinRef && !regWinRef.isDestroyed() ? regWinRef : null;
    if (live) {
      try {
        live.webContents.executeJavaScript(
          `window.__cgRegApplyRegDataRaw&&window.__cgRegApplyRegDataRaw(${JSON.stringify(json)});`,
          true
        ).catch(() => {});
      } catch (_) {}
      return;
    }
    pendingRegData = json;
    openRegWindow();
  });
  const flushRegData = (target) => {
    try {
      if (!target || target.isDestroyed()) return;
      const json = pendingRegData;
      pendingRegData = null;
      if (!json) return;
      target.executeJavaScript(
        `window.__cgRegApplyRegDataRaw&&window.__cgRegApplyRegDataRaw(${JSON.stringify(json)});`,
        true
      ).catch(() => {});
    } catch (_) {}
  };

  // ---- New Registration PAN/Aadhaar scanner bridge (sirf reg window ke liye) ----
  ipcMain.on("cg:regToast", (_ev, msg) => {
    const text = String(msg || "").replace(/[\\"']/g, " ").slice(0, 300);
    const target = regWinRef && !regWinRef.isDestroyed() ? regWinRef : null;
    if (target) {
      target.webContents.executeJavaScript(
        `(function(){var d=document.getElementById('__cgRegToast');if(!d){d=document.createElement('div');d.id='__cgRegToast';d.style.cssText='position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#12265C;color:#fff;font:600 13px system-ui;padding:10px 18px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.4);max-width:90%;';document.body.appendChild(d);}d.textContent=${JSON.stringify(text)};clearTimeout(window.__cgRegToastT);window.__cgRegToastT=setTimeout(function(){try{d.remove();}catch(e){}},2600);})()`,
        true
      ).catch(() => {});
    } else {
      notifyUiToast(text);
    }
  });

  ipcMain.on('cg:basketReturn', (event,json) => {
    if (event.sender !== regWinRef?.webContents || !event.sender.getURL().startsWith('https://reg.gst.gov.in/')) return;
    if (!mainWin || mainWin.isDestroyed()) return;
    mainWin.webContents.executeJavaScript(`window.__cgBasketReceive && window.__cgBasketReceive(${JSON.stringify(json)})`).catch(()=>{});
  });
  ipcMain.on("cg:regScanStore", (_ev, arg) => {
    try {
      const file = REG_SCAN_STORE_FILE();
      const action = arg && arg.action;
      if (action === "save") {
        fs.writeFileSync(file, String((arg && arg.json) || ""), "utf8");
        return;
      }
      if (action === "clear") {
        try { fs.unlinkSync(file); } catch (_) {}
        return;
      }
      if (action === "load") {
        let json = "";
        try { json = fs.readFileSync(file, "utf8"); } catch (_) {}
        const target = regWinRef && !regWinRef.isDestroyed() ? regWinRef : null;
        if (target) {
          target.webContents.executeJavaScript(
            `window.__cgRegScanLoaded && window.__cgRegScanLoaded(${JSON.stringify(json)})`,
            true
          ).catch(() => {});
        }
      }
    } catch (_) {}
  });

  // --- Scan enhancement: grayscale + contrast + upscale (chhoti/blur photos fail hoti thin) ---
  function preprocessRgba(raw, width, height) {
    try {
      const src = raw.data;
      // upscale x2 if small (bilinear)
      let w = width, h = height, data = src;
      const maxSide = Math.max(w, h);
      let scale = 1;
      if (maxSide < 1400) scale = Math.min(2, 1600 / maxSide);
      else if (maxSide > 3000) scale = 3000 / maxSide;
      if (scale !== 1) {
        const nw = Math.max(1, Math.round(w * scale));
        const nh = Math.max(1, Math.round(h * scale));
        const out = new Uint8Array(nw * nh * 4);
        for (let y = 0; y < nh; y++) {
          const gy = (y * (h - 1)) / Math.max(1, nh - 1);
          const y0 = Math.floor(gy), y1 = Math.min(h - 1, y0 + 1), fy = gy - y0;
          for (let x = 0; x < nw; x++) {
            const gx = (x * (w - 1)) / Math.max(1, nw - 1);
            const x0 = Math.floor(gx), x1 = Math.min(w - 1, x0 + 1), fx = gx - x0;
            const i00 = (y0 * w + x0) * 4, i01 = (y0 * w + x1) * 4, i10 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
            for (let c = 0; c < 4; c++) {
              const v00 = src[i00 + c], v01 = src[i01 + c], v10 = src[i10 + c], v11 = src[i11 + c];
              const top = v00 + (v01 - v00) * fx, bot = v10 + (v11 - v10) * fx;
              out[(y * nw + x) * 4 + c] = Math.round(top + (bot - top) * fy);
            }
          }
        }
        data = out; w = nw; h = nh;
      }
      // grayscale + contrast 1.4
      const ctr = 1.4, thr = (1 - ctr) * 127.5;
      for (let i = 0; i < data.length; i += 4) {
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        let v = lum * ctr + thr;
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        data[i] = data[i + 1] = data[i + 2] = v;
      }
      return { data, width: w, height: h };
    } catch (_) {
      return { data: raw.data, width, height };
    }
  }

  const scoreSignal = (t) => {
    if (!t) return -1;
    let s = 0;
    if (/[A-Za-z]{5}[0-9]{4}[A-Za-z]/.test(t)) s += 6;
    const dm = t.match(/\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}\b/g);
    s += dm ? Math.min(dm.length * 3, 9) : 0;
    const wm = t.match(/[A-Za-z]{3,}/g);
    s += wm ? Math.min(wm.length, 35) : 0;
    return s;
  };

  function rgbaToPngBuffer(data, width, height) {
    const { PNG } = require("pngjs");
    const png = new PNG({ width, height });
    Buffer.from(data).copy(png.data);
    return PNG.sync.write(png);
  }

  ipcMain.on("cg:regScanProcess", async (_ev, arg) => {
    const kind = String((arg && arg.kind) || "pan");
    const b64 = String((arg && arg.b64) || "");
    const deliver = (payload) => {
      const target = regWinRef && !regWinRef.isDestroyed() ? regWinRef : null;
      if (!target) return;
      target.webContents.executeJavaScript(
        `window.__cgRegScanProcessed && window.__cgRegScanProcessed(${JSON.stringify(kind)},${JSON.stringify(JSON.stringify(payload))})`,
        true
      ).catch(() => {});
    };
    try {
      const buf = Buffer.from(b64, "base64");
      const jpeg = require("jpeg-js");
      const jsQR = require("jsqr");
      let raw = null;
      try {
        raw = jpeg.decode(buf, { maxMemoryUsageInMB: 512, formatAsRGBA: true });
      } catch (_) { raw = null; }
      const processed = raw ? preprocessRgba(raw, raw.width, raw.height) : null;
      // OCR helper — QR path bhi ise use karta hai, isliye yahin declare
      const langPath = path.join(__dirname, "node_modules", "@tesseract.js-data", "eng", "4.0.0");
      const cachePath = path.join(app.getPath("userData"), "tess-cache");
      const recognizeOn = async (imageBuf) => {
        const { createWorker } = require("tesseract.js");
        const worker = await createWorker("eng", 1, { langPath, gzip: true, cachePath });
        try {
          const { data } = await worker.recognize(imageBuf);
          return data && data.text ? String(data.text) : "";
        } finally {
          try { await worker.terminate(); } catch (_) {}
        }
      };
      // Step 1a: QR decode on original (on-device, pure JS)
      if (raw) {
        try {
          const code = jsQR(new Uint8ClampedArray(raw.data), raw.width, raw.height, { inversionAttempts: "attemptBoth" });
          if (code && code.data) {
            // QR mila to bhi OCR chala kar dono deliver karo (page merge karta hai)
            let ocrText = "";
            try {
              const ocrBuf2 = processed ? rgbaToPngBuffer(processed.data, processed.width, processed.height) : buf;
              ocrText = await recognizeOn(ocrBuf2);
              if (scoreSignal(ocrText) < 8) {
                const alt = await recognizeOn(buf);
                if (scoreSignal(alt) > scoreSignal(ocrText)) ocrText = alt;
              }
            } catch (_) { /* qr-only fallback */ }
            deliver(ocrText && ocrText.trim() ? { qr: String(code.data), text: ocrText } : { qr: String(code.data) });
            return;
          }
        } catch (_) { /* 1b try */ }
        // Step 1b: QR decode on enhanced image
        if (processed) {
          try {
            const code = jsQR(new Uint8ClampedArray(processed.data), processed.width, processed.height, { inversionAttempts: "attemptBoth" });
            if (code && code.data) {
              let ocrText = "";
              try {
                const ocrBuf2 = rgbaToPngBuffer(processed.data, processed.width, processed.height);
                ocrText = await recognizeOn(ocrBuf2);
              } catch (_) { /* qr-only fallback */ }
              deliver(ocrText && ocrText.trim() ? { qr: String(code.data), text: ocrText } : { qr: String(code.data) });
              return;
            }
          } catch (_) { /* OCR try karo */ }
        }
      }
      // Step 2: OCR (on-device tesseract.js) — enhanced pe pehle; signal kam ho to original pe bhi try karke behtar chuno
      try {
        const ocrBuf = processed ? rgbaToPngBuffer(processed.data, processed.width, processed.height) : buf;
        let text = await recognizeOn(ocrBuf);
        if (scoreSignal(text) < 8) {
          try {
            const alt = await recognizeOn(buf);
            if (scoreSignal(alt) > scoreSignal(text)) text = alt;
          } catch (_) { /* best-effort fallback */ }
        }
        deliver({ text: text && text.trim() ? text : "ERROR" });
      } catch (_) {
        deliver({ text: "ERROR" });
      }
    } catch (_) {
      deliver({ text: "ERROR" });
    }
  });

  ipcMain.on("cg:saveBase64", (_ev, arg) => {
    try {
      const saved = saveToDownloads(arg && arg.name, arg && arg.b64);
      notifyUiToast(`✅ Downloads me save ho gaya: ${path.basename(saved)}`);
      openPreviewWindow({ filePath: saved, parent: mainWin, iconPath: resolveIconPath() });
    } catch (e) {
      notifyUiToast(`❌ File save nahi hui: ${e && e.message ? e.message : e}`);
    }
  });

  ipcMain.on("cg:shareBase64", (_ev, arg) => {
    try {
      const saved = saveToDownloads(arg && arg.name, arg && arg.b64);
      const msgText = arg && arg.text ? String(arg.text) : "";
      if (msgText) {
        try {
          clipboard.writeText(msgText);
        } catch (_) {}
      }
      openPreviewWindow({
        filePath: saved,
        shareText: msgText,
        parent: mainWin,
        iconPath: resolveIconPath()
      });
      notifyUiToast(`✅ Preview khula — upar "Share on WhatsApp" dabayein: ${path.basename(saved)}`);
    } catch (e) {
      notifyUiToast(`❌ Share/Save fail: ${e && e.message ? e.message : e}`);
    }
  });

  ipcMain.on("cg:shareText", (_ev, arg) => {
    try {
      clipboard.writeText(String((arg && arg.text) || ""));
      notifyUiToast("📋 Clipboard par copy ho gaya!");
    } catch (_) {}
  });

  ipcMain.on("cg:toast", (_ev, arg) => {
    notifyUiToast(arg && arg.msg);
  });
}

async function createMainWindow() {
  if (appIsQuitting) return null;
  if (mainWin && !mainWin.isDestroyed()) return mainWin;
  if (mainWinCreation) return mainWinCreation;
  mainWinCreation = createMainWindowInstance();
  try {
    return await mainWinCreation;
  } finally {
    mainWinCreation = null;
  }
}

let bioLockWin = null;
let bioUnlockedFlag = false;

/** Mobile-style overlay: main app peeche hidden load hota hai; ye chhoti lock window upar Windows Hello leti hai. */
function createBioLockWindow() {
  try {
    const lockWin = new BrowserWindow({
      width: 470,
      height: 620,
      resizable: false,
      minimizable: false,
      maximizable: false,
      title: "CloudGST Locked",
      backgroundColor: "#12265C",
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });
    bioLockWin = lockWin;
    let fails = 0;
    lockWin.webContents.on("did-fail-load", (_ev, _code, _desc, failedUrl) => {
      try {
        if (String(failedUrl || "").indexOf("__biolock") === -1) return;
        fails++;
        if (fails === 1) { lockWin.loadURL(`http://127.0.0.1:${serverPort}/__biolock.html`).catch(() => {}); return; }
        // Load hi nahi hua — fail-open (never brick): app dikhao
        bioUnlockedFlag = true;
        if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); }
        try { lockWin.close(); } catch (_) {}
      } catch (_) {}
    });
    lockWin.once("ready-to-show", () => { try { lockWin.show(); lockWin.focus(); lockWin.moveTop(); } catch (_) {} });
    lockWin.loadURL(`http://localhost:${serverPort}/__biolock.html`).catch(() => {});
    lockWin.on("closed", () => {
      bioLockWin = null;
      // Bina unlock lock band = app quit (bypass nahi — Android "App band karein" jaisa)
      if (!bioUnlockedFlag && !appIsQuitting) { try { app.quit(); } catch (_) {} }
    });
  } catch (_) {
    // Lock window bana hi nahi paya — fail-open, app dikhao (never brick)
    bioUnlockedFlag = true;
    try { if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); } } catch (_) {}
  }
}

async function createMainWindowInstance() {
  const indexUrl = (assetServer && assetServer.listening)
    ? `http://127.0.0.1:${serverPort}/index.html`
    : await startAssetServer(resolveAppDir());
  if (appIsQuitting) return null;
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: app.getName(),
    icon: resolveIconPath(),
    autoHideMenuBar: true,
    backgroundColor: "#12265C",
    show: !bioLockEnabled, // locked = app peeche hidden load hota hai (mobile jaisa instant reveal)
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.webContents.on("did-finish-load", () => {
    try { if ((win.webContents.getURL() || "").indexOf("__biolock") !== -1) return; } catch (_) {}
    const initOtpStatus = otpStore ? String(otpStore.status || "Stopped") : "";
    win.webContents
      .executeJavaScript(
        `(function(){
          document.documentElement.classList.add('native-app');
          if(!window.__cgWinDlShim){
            window.__cgWinDlShim=1;
            function bridgeA(a){try{
              var h=(a&&a.getAttribute&&a.getAttribute('href'))||(a&&a.href)||'';
              if(h.indexOf('blob:')!==0&&h.indexOf('data:')!==0)return false;
              var nm=(a.getAttribute&&a.getAttribute('download'))||('CloudGST_'+Date.now());
              fetch(h).then(function(r){return r.blob();}).then(function(b){
                var fr=new FileReader();fr.onload=function(){
                  var b64=String(fr.result||'').split(',')[1]||'';
                  if(b64&&window.CloudGSTNative&&CloudGSTNative.saveBase64)CloudGSTNative.saveBase64(nm,b64);
                };fr.readAsDataURL(b);
              }).catch(function(){});
              return true;
            }catch(e){return false;}}
            var oc=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){if(bridgeA(this))return;return oc.apply(this,arguments);};
          }
          if(!${registrationApp ? "true" : "false"} && window.CloudGSTNative && CloudGSTNative.openOtpSettings && !document.getElementById('__cgMainOtpPill')){
            var pill=document.createElement('button');
            pill.id='__cgMainOtpPill';
            pill.type='button';
            pill.style.cssText='position:fixed;right:16px;bottom:16px;z-index:9990;display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:#12265C;color:#fff;font-family:system-ui,sans-serif;font-size:12px;font-weight:700;cursor:pointer;box-shadow:0 6px 18px rgba(18,38,92,.32);opacity:.94;transition:opacity .15s,transform .15s;';
            pill.innerHTML='<span id="__cgMainOtpDot" style="width:8px;height:8px;border-radius:50%;background:#94a3b8;display:inline-block;"></span><span>🔑 OTP</span>';
            pill.onmouseenter=function(){pill.style.opacity='1';pill.style.transform='translateY(-1px)';};
            pill.onmouseleave=function(){pill.style.opacity='.94';pill.style.transform='none';};
            pill.onclick=function(){CloudGSTNative.openOtpSettings();};
            document.body.appendChild(pill);
            var applySt=function(st){
              var s=String(st||'Stopped');
              var dot=document.getElementById('__cgMainOtpDot');
              if(dot)dot.style.background=s.indexOf('Listening')===0?'#22c55e':((s.indexOf('Connecting')===0||s.indexOf('Reconnecting')===0)?'#f59e0b':'#94a3b8');
              pill.title='GST OTP Auto-Fetch: '+s+' (Click to configure)';
            };
            applySt(${JSON.stringify(initOtpStatus)});
            if(CloudGSTNative.onOtpStatus)CloudGSTNative.onOtpStatus(function(snap){applySt(snap&&snap.status);});
          }
        })();`,
        true
      )
      .catch(() => {});
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSmart(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (ev, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}/`)) {
      ev.preventDefault();
      if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("whatsapp://")) {
        openExternalSmart(url);
      }
    }
  });

  win.webContents.session.on("will-download", (_ev, item) => {
    try {
      const dlDir = app.getPath("downloads");
      const clean = safeFileName(item.getFilename());
      const savePath = path.join(dlDir, clean);
      item.setSavePath(savePath);
      item.once("done", (_e, state) => {
        if (state === "completed") {
          const finalPath = item.getSavePath() || savePath;
          notifyUiToast(`✅ Downloads me save ho gaya: ${path.basename(finalPath)}`);
          openPreviewWindow({ filePath: finalPath, parent: mainWin, iconPath: resolveIconPath() });
        }
      });
    } catch (_) {}
  });

  // Mobile jaisa superfast: app PEECHE turant load hota hai; lock alag chhoti window me (upar)
  win.loadURL(indexUrl).catch(() => {});
  if (bioLockEnabled) createBioLockWindow();
  mainWin = win;
  win.once("closed", () => {
    if (mainWin === win) mainWin = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (appIsQuitting) return;
    try {
      if (mainWin && !mainWin.isDestroyed()) {
        // Lock chal raha hai toh taskbar/second-instance se app mat dikhao (bypass nahi)
        if (bioLockEnabled && !bioUnlockedFlag) {
          try { if (bioLockWin && !bioLockWin.isDestroyed()) { bioLockWin.show(); bioLockWin.focus(); } } catch (_) {}
          return;
        }
        if (mainWin.isMinimized()) mainWin.restore();
        mainWin.show();
        mainWin.focus();
        return;
      }
    } catch (_) {
      mainWin = null;
    }
    if (app.isReady()) {
      createMainWindow().catch(err => console.error("CloudGST window reopen failed:", err));
    }
  });

  app.whenReady().then(() => {
    if (process.platform === "win32" && !registrationApp && typeof app.setAppUserModelId === "function") {
      app.setAppUserModelId("com.cloudgst.desktop");
    }
    loadBioLock();
    initOtpSystem();
    registerIpc();
    return createMainWindow();
  }).catch(err => console.error("CloudGST startup failed:", err));

  app.on("before-quit", () => {
    appIsQuitting = true;
    try {
      if (otpMonitor) otpMonitor.stop(false);
    } catch (_) {}
    for (let i = 0; i < MAX_SLOTS; i++) {
      try {
        if (phoneLogins[i]) phoneLogins[i].destroy();
      } catch (_) {}
      try {
        if (phoneFetches[i]) phoneFetches[i].destroy();
      } catch (_) {}
    }
    try {
      if (assetServer) assetServer.close();
      if (assetServer6) { try { assetServer6.close(); } catch (_) {} }
    } catch (_) {}
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
