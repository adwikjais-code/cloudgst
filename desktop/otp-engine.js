"use strict";

const { EventEmitter } = require("events");
const fs = require("fs");
const path = require("path");
const tls = require("tls");

const MAX_HISTORY = 20;
const FRESHNESS_MS = 10 * 60 * 1000;

// MARK: - Persistent Store (DPAPI safeStorage for App Password + JSON file for settings/history)

class GstOtpStore extends EventEmitter {
  constructor({ userDataDir, safeStorage = null } = {}) {
    super();
    this._dir = userDataDir || process.cwd();
    this._file = path.join(this._dir, "gst_otp_store.json");
    this._safeStorage = safeStorage;
    this._memPassword = "";
    this._status = "Stopped";
    this._data = this._load();
    if (this.isServiceEnabled && this.hasCredentials) {
      this._status = "Ready";
    }
  }

  _defaults() {
    return {
      email: "",
      appPasswordEnc: "",
      enabled: false,
      autoFill: true,
      autoCopy: true,
      mailbox: "INBOX",
      lastSeenUid: 0,
      history: []
    };
  }

  _load() {
    try {
      if (fs.existsSync(this._file)) {
        const parsed = JSON.parse(fs.readFileSync(this._file, "utf8"));
        if (parsed && typeof parsed === "object") {
          return Object.assign(this._defaults(), parsed, {
            history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : []
          });
        }
      }
    } catch (_) {}
    return this._defaults();
  }

  _save() {
    try {
      fs.mkdirSync(this._dir, { recursive: true });
      const tmp = this._file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this._data, null, 2), "utf8");
      fs.renameSync(tmp, this._file);
    } catch (_) {}
  }

  _encryptPassword(plain) {
    const clean = String(plain || "").replace(/\s+/g, "");
    this._memPassword = clean;
    if (!clean) {
      this._data.appPasswordEnc = "";
      return;
    }
    try {
      if (this._safeStorage && typeof this._safeStorage.isEncryptionAvailable === "function" && this._safeStorage.isEncryptionAvailable()) {
        const buf = this._safeStorage.encryptString(clean);
        this._data.appPasswordEnc = "dpapi:" + buf.toString("base64");
        return;
      }
    } catch (_) {}
    // Fallback when OS keyring is unavailable (never store plaintext to disk)
    this._data.appPasswordEnc = "";
  }

  _decryptPassword() {
    if (this._memPassword) return this._memPassword;
    const raw = String(this._data.appPasswordEnc || "");
    if (!raw.startsWith("dpapi:")) return "";
    try {
      if (this._safeStorage && typeof this._safeStorage.isEncryptionAvailable === "function" && this._safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(raw.slice(6), "base64");
        const dec = this._safeStorage.decryptString(buf).replace(/\s+/g, "");
        this._memPassword = dec;
        return dec;
      }
    } catch (_) {}
    return "";
  }

  get status() {
    return this._status;
  }

  setStatus(text) {
    this._status = String(text || "");
    this.emit("change");
  }

  get email() {
    return String(this._data.email || "").trim();
  }

  get appPassword() {
    return this._decryptPassword();
  }

  get hasCredentials() {
    return Boolean(this.email && this.appPassword.length >= 16);
  }

  get isEncryptionAvailable() {
    try {
      return Boolean(this._safeStorage && typeof this._safeStorage.isEncryptionAvailable === "function" && this._safeStorage.isEncryptionAvailable());
    } catch (_) {
      return false;
    }
  }

  get isServiceEnabled() {
    return Boolean(this._data.enabled);
  }

  setServiceEnabled(enabled) {
    this._data.enabled = Boolean(enabled);
    this._save();
    this.emit("change");
  }

  get isAutoFillEnabled() {
    return this._data.autoFill !== false;
  }

  setAutoFillEnabled(enabled) {
    this._data.autoFill = Boolean(enabled);
    this._save();
    this.emit("change");
  }

  get isAutoCopyEnabled() {
    return this._data.autoCopy !== false;
  }

  setAutoCopyEnabled(enabled) {
    this._data.autoCopy = Boolean(enabled);
    this._save();
    this.emit("change");
  }

  get mailbox() {
    const raw = String(this._data.mailbox || "").trim();
    return raw || "INBOX";
  }

  setMailbox(rawMailbox) {
    const clean = String(rawMailbox || "").trim() || "INBOX";
    const old = this.mailbox;
    this._data.mailbox = clean;
    if (clean.toLowerCase() !== old.toLowerCase()) {
      this._data.lastSeenUid = 0;
    }
    this._save();
    this.emit("change");
  }

  get lastSeenUid() {
    const n = Number(this._data.lastSeenUid);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  set lastSeenUid(val) {
    const n = Number(val);
    this._data.lastSeenUid = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    this._save();
  }

  saveCredentials({ email, appPassword }) {
    const cleanEmail = String(email || "").trim();
    const oldEmail = this.email;
    this._data.email = cleanEmail;
    if (typeof appPassword === "string" && appPassword.replace(/\s+/g, "").length > 0) {
      this._encryptPassword(appPassword);
    }
    if (cleanEmail.toLowerCase() !== oldEmail.toLowerCase()) {
      this._data.lastSeenUid = 0;
    }
    this._save();
    this.emit("change");
  }

  getHistory() {
    return Array.isArray(this._data.history) ? this._data.history.slice() : [];
  }

  get latestFreshOtp() {
    const first = this.getHistory()[0];
    if (!first) return null;
    const ageMs = Date.now() - Number(first.timestampMs || 0);
    return ageMs > -5 * 60 * 1000 && ageMs < FRESHNESS_MS ? first : null;
  }

  addOtpIfNew(entry) {
    if (!entry || !entry.otp) return false;
    const list = this.getHistory();
    for (const existing of list) {
      if (entry.emailUid > 0 && Number(existing.emailUid) === Number(entry.emailUid)) {
        return false;
      }
      if (existing.otp === entry.otp && Math.abs(Number(existing.timestampMs || 0) - Number(entry.timestampMs || 0)) < 120000) {
        return false;
      }
    }
    list.unshift({
      otp: String(entry.otp),
      clientName: String(entry.clientName || "GST Taxpayer"),
      formRef: String(entry.formRef || "GST EVC OTP"),
      timestampMs: Number(entry.timestampMs || Date.now()),
      emailUid: Number(entry.emailUid || 0)
    });
    this._data.history = list.slice(0, MAX_HISTORY);
    this._save();
    this.emit("change");
    return true;
  }

  clearHistory() {
    this._data.history = [];
    this._save();
    this.emit("change");
  }

  snapshot() {
    return {
      status: this.status,
      email: this.email,
      hasSavedPassword: Boolean(this.appPassword),
      encryptionAvailable: this.isEncryptionAvailable,
      enabled: this.isServiceEnabled,
      autoFill: this.isAutoFillEnabled,
      autoCopy: this.isAutoCopyEnabled,
      mailbox: this.mailbox,
      history: this.getHistory(),
      latestFreshOtp: this.latestFreshOtp
    };
  }
}

// MARK: - GST OTP MIME & Regex Parser (exact parity with iOS GstOtpEngine.swift)

const P_EVC_EXACT = /Electronic\s+Verification[\s\S]{0,60}?Form\s+is\s*[:\-]?\s*([A-Za-z0-9]{6})\b/gi;
const P_OTP_GENERAL = /(?:One\s+Time\s+Password\s*(?:\(OTP\))?|EVC\s*OTP|Email\s*OTP|Verification\s*Code|\bOTP\b)[\s\S]{0,120}?\bis\s*[:\-]?\s*([A-Za-z0-9]{6})\b/gi;
const P_OTP_COLON = /(?:\bOTP\b|Verification\s*Code|One\s+Time\s+Password(?:\s*\(OTP\))?)\s*[:\-]\s*([A-Za-z0-9]{6})\b/gi;
const P_OTP_REVERSE = /\b([A-Za-z0-9]{6})\s+is\s+(?:your|the)\s+(?:One\s+Time\s+Password|OTP|EVC)/gi;
const P_CLIENT_NEXT_LINE = /Dear\s+Sir\/Madam\s*,?\s*[\r\n]+\s*([^\r\n,]{2,60})/i;
const P_CLIENT_SAME_LINE = /Dear\s+(?!Sir\/Madam|Applicant|Taxpayer|User)([^\r\n,]{2,60})/i;
const P_FORM_CODE = /\b((?:GST\s+)?(?:REG|RFD|DRC|CMP|ITC|PMT|TRAN|PCT|ADT|APL|ASMT|SPL)-\d+[A-Z]?|GSTR-\d+[A-Z]?)\b/i;
const P_REF_LINE = /in\s+reference\s+to\s+(?:the\s+)?([^.\r\n]{4,70})/i;

const COMMON_SIX_WORDS = new Set([
  "PLEASE", "REGARD", "SYSTEM", "NUMBER", "PORTAL", "VALIDA", "VERIFY", "ONLINE",
  "HEREBY", "ISSUED", "RETURN", "FILING", "ACCESS", "SUBMIT", "ACTIVE", "STATUS",
  "FACADE", "DECADE", "DEFACE", "EFFACE", "BEADED", "CABBED", "DABBED", "ACCEDE",
  "DEEDED", "FEEDED", "BEEFED", "BADDED"
]);

function isLikelyGstOtpEmail(from, subject) {
  const f = String(from || "").toLowerCase();
  const s = String(subject || "").toLowerCase();
  const fromGst = f.includes("gst.gov.in") || f.includes("gstn") || f.includes("donotreply") || f.includes("noreply") || f.includes("no-reply");
  const otpSub = s.includes("otp") || s.includes("one time password") || s.includes("evc") || s.includes("verification") || s.includes("validation");
  const gstSub = s.includes("gst") || s.includes("evc") || s.includes("gstr");
  return (fromGst && otpSub) || (gstSub && otpSub);
}

function decodeQuotedPrintable(input) {
  const joined = String(input || "").replace(/=\r\n/g, "").replace(/=\n/g, "");
  const bytes = [];
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === "=" && i + 2 < joined.length) {
      const hex = joined.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    const code = joined.charCodeAt(i);
    if (code < 128) bytes.push(code);
    else {
      const enc = Buffer.from(joined[i], "utf8");
      for (const b of enc) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeRfc2047(input) {
  const raw = String(input || "");
  if (!raw.includes("=?")) return raw;
  return raw.replace(/=\?([^?]+)\?([BbQq])\?([^?]+)\?=/g, (_m, _cs, enc, payload) => {
    try {
      if (String(enc).toUpperCase() === "B") {
        return Buffer.from(payload, "base64").toString("utf8");
      }
      return decodeQuotedPrintable(String(payload).replace(/_/g, " "));
    } catch (_) {
      return _m;
    }
  });
}

function parseHeaders(raw) {
  const unfolded = String(raw || "").replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ");
  const map = {};
  for (const line of unfolded.split("\n")) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    map[key] = decodeRfc2047(val);
  }
  return map;
}

function extractBoundary(contentType) {
  const m = /boundary="?([^"\s;]+)"?/i.exec(String(contentType || ""));
  return m ? m[1] : "";
}

function decodeBody(body, encoding) {
  const enc = String(encoding || "").toLowerCase();
  if (enc.includes("base64")) {
    const clean = String(body || "").replace(/\s+/g, "");
    const alignedLen = Math.floor(clean.length / 4) * 4;
    if (alignedLen >= 4) {
      try {
        return Buffer.from(clean.slice(0, alignedLen), "base64").toString("utf8");
      } catch (_) {}
    }
  } else if (enc.includes("quoted-printable")) {
    return decodeQuotedPrintable(body);
  }
  return String(body || "");
}

function extractBodyFromRawMime(raw) {
  const normalized = String(raw || "").replace(/\r\n/g, "\n");
  const splitIdx = normalized.indexOf("\n\n");
  if (splitIdx < 0) return normalized;
  const headerBlock = normalized.slice(0, splitIdx);
  const bodyBlock = normalized.slice(splitIdx + 2);
  const headers = parseHeaders(headerBlock);
  const contentType = headers["content-type"] || "text/plain";
  const encoding = headers["content-transfer-encoding"] || "";

  if (contentType.toLowerCase().includes("multipart/")) {
    const boundary = extractBoundary(contentType);
    if (boundary) {
      const parts = bodyBlock.split("--" + boundary);
      let htmlFallback = "";
      for (let i = 1; i < parts.length; i++) {
        let part = parts[i];
        if (part.startsWith("--")) break;
        if (part.startsWith("\n")) part = part.slice(1);
        const pSplit = part.indexOf("\n\n");
        if (pSplit < 0) continue;
        const pHeaders = parseHeaders(part.slice(0, pSplit));
        const pBodyRaw = part.slice(pSplit + 2);
        const pType = String(pHeaders["content-type"] || "text/plain").toLowerCase();
        const pEnc = pHeaders["content-transfer-encoding"] || "";
        if (pType.includes("multipart/")) {
          const nested = extractBodyFromRawMime(part);
          if (nested) return nested;
        } else if (pType.includes("text/plain")) {
          return decodeBody(pBodyRaw, pEnc);
        } else if (pType.includes("text/html")) {
          htmlFallback = decodeBody(pBodyRaw, pEnc);
        }
      }
      return htmlFallback;
    }
  }
  return decodeBody(bodyBlock, encoding);
}

function stripHtml(raw) {
  return String(raw || "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>|<\/div>|<\/tr>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/[ \t\x0B\f]+/g, " ")
    .trim();
}

function isValidOtpCandidate(candidate) {
  if (!candidate || candidate.length !== 6) return false;
  const up = candidate.toUpperCase();
  if (COMMON_SIX_WORDS.has(up)) return false;
  if (/\d/.test(up)) return true;
  return /^[A-F]{6}$/.test(up);
}

function matchOtp(regex, text) {
  regex.lastIndex = 0;
  let m;
  while ((m = regex.exec(text)) !== null) {
    if (isValidOtpCandidate(m[1])) return m[1];
  }
  return null;
}

function cleanName(raw) {
  const n = String(raw || "").replace(/[,.:]+$/, "").trim();
  if (n.length < 2) return "";
  const low = n.toLowerCase();
  const skipPrefixes = [
    "this mail", "this email", "your ", "thank you", "thanks", "greetings",
    "please ", "we have", "with reference", "in reference", "otp ", "one time password"
  ];
  if (skipPrefixes.some((p) => low.startsWith(p))) return "";
  if (low.includes("applicant") || low.includes("taxpayer") || low.includes("electronic verification") || low.includes("one time password")) {
    return "";
  }
  return n;
}

function extractClientName(text) {
  const m1 = P_CLIENT_NEXT_LINE.exec(text);
  if (m1) {
    const n = cleanName(m1[1]);
    if (n) return n;
  }
  const m2 = P_CLIENT_SAME_LINE.exec(text);
  if (m2) {
    const n = cleanName(m2[1]);
    if (n) return n;
  }
  return "GST Taxpayer";
}

function extractFormRef(subject, text) {
  const mForm = P_FORM_CODE.exec(text);
  if (mForm) return mForm[1].toUpperCase().replace(/\s+/g, " ");
  const mRef = P_REF_LINE.exec(text);
  if (mRef) {
    const ref = mRef[1].trim();
    return ref.length > 36 ? ref.slice(0, 36) + "…" : ref;
  }
  const s = String(subject || "").trim();
  if (s) {
    const low = s.toLowerCase();
    if (low.includes("evc")) return "EVC Signature";
    if (low.includes("validation")) return "Email Validation OTP";
    return s.length > 36 ? s.slice(0, 36) + "…" : s;
  }
  return "GST EVC OTP";
}

function parseGstOtp(from, subject, bodyText) {
  const trimmed = String(bodyText || "").trim();
  if (!trimmed) return null;
  const clean = stripHtml(trimmed);
  const combined = `${from || ""} ${subject || ""} ${clean}`.toLowerCase();
  if (
    !combined.includes("gst") &&
    !combined.includes("evc") &&
    !combined.includes("goods and services tax") &&
    !combined.includes("electronic verification")
  ) {
    return null;
  }
  const found =
    matchOtp(P_EVC_EXACT, clean) ||
    matchOtp(P_OTP_GENERAL, clean) ||
    matchOtp(P_OTP_COLON, clean) ||
    matchOtp(P_OTP_REVERSE, clean);
  if (!found) return null;
  return {
    otp: found.toUpperCase(),
    clientName: extractClientName(clean),
    formRef: extractFormRef(subject, clean)
  };
}

const GstOtpParser = {
  isLikelyGstOtpEmail,
  extractBodyFromRawMime,
  parseHeaders,
  stripHtml,
  parse: parseGstOtp
};

// MARK: - Native Node TLS IMAP Socket (single persistent data pump — zero orphaned listeners)

class ImapError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

class ImapSocket {
  constructor(host, port, connectTimeoutMs = 12000) {
    this._host = host;
    this._port = port;
    this._connectTimeoutMs = connectTimeoutMs;
    this._sock = null;
    this._buf = Buffer.alloc(0);
    this._closed = false;
    this._err = null;
    this._waiter = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.close();
        reject(new ImapError("timeout", "Connection timeout"));
      }, this._connectTimeoutMs);

      const sock = tls.connect({
        host: this._host,
        port: this._port,
        servername: this._host,
        rejectUnauthorized: true
      });
      this._sock = sock;
      sock.setNoDelay(true);
      sock.setKeepAlive(true, 15000);

      sock.once("secureConnect", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });

      sock.on("data", (chunk) => {
        if (chunk && chunk.length) {
          this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : Buffer.from(chunk);
          this._notify();
        }
      });

      sock.on("error", (err) => {
        this._closed = true;
        if (!this._err) this._err = err;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        this._notify();
      });

      sock.on("close", () => {
        this._closed = true;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new ImapError("closed", "Connection closed"));
        }
        this._notify();
      });
    });
  }

  _notify() {
    const w = this._waiter;
    if (w) {
      this._waiter = null;
      w();
    }
  }

  _waitData(timeoutMs) {
    return new Promise((resolve) => {
      if (this._closed || this._err) return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (this._waiter === finish) this._waiter = null;
        resolve();
      };
      const timer = setTimeout(finish, Math.max(50, timeoutMs));
      this._waiter = finish;
    });
  }

  send(text) {
    return new Promise((resolve, reject) => {
      if (this._closed || !this._sock) return reject(new ImapError("closed", "Socket closed"));
      const timer = setTimeout(() => reject(new ImapError("timeout", "Send timeout")), 10000);
      this._sock.write(text, "utf8", (err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async readLine(timeoutMs = 12000) {
    const deadline = Date.now() + Math.max(50, timeoutMs);
    while (true) {
      const idx = this._buf.indexOf("\r\n");
      if (idx >= 0) {
        const line = this._buf.subarray(0, idx).toString("utf8");
        this._buf = this._buf.subarray(idx + 2);
        return line;
      }
      if (this._err) throw this._err;
      if (this._closed) throw new ImapError("closed", "Connection closed");
      const rem = deadline - Date.now();
      if (rem <= 0) throw new ImapError("timeout", "Read line timeout");
      await this._waitData(rem);
    }
  }

  async readExact(count, timeoutMs = 20000) {
    if (count <= 0) return Buffer.alloc(0);
    const deadline = Date.now() + Math.max(50, timeoutMs);
    while (this._buf.length < count) {
      if (this._err) throw this._err;
      if (this._closed) throw new ImapError("closed", "Connection closed");
      const rem = deadline - Date.now();
      if (rem <= 0) {
        if (this._buf.length >= count) break;
        throw new ImapError("timeout", "Read exact timeout");
      }
      await this._waitData(rem);
    }
    const out = Buffer.from(this._buf.subarray(0, count));
    this._buf = this._buf.subarray(count);
    return out;
  }

  close() {
    this._closed = true;
    try {
      if (this._sock) this._sock.destroy();
    } catch (_) {}
    this._notify();
  }
}

// MARK: - IMAP Helper Functions

function imapEscape(s) {
  return String(s || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function parseExistsLine(line) {
  const m = /^\*\s+(\d+)\s+EXISTS\s*$/i.exec(String(line || ""));
  return m ? parseInt(m[1], 10) : null;
}

function parseTrailingLiteralSize(line) {
  const m = /\{(\d+)\}\s*$/.exec(String(line || ""));
  return m ? parseInt(m[1], 10) : null;
}

function parseUid(text) {
  const m = /\bUID\s+(\d+)/i.exec(String(text || ""));
  return m ? parseInt(m[1], 10) : null;
}

function parseInternalDate(text) {
  const m = /INTERNALDATE\s+"([^"]+)"/i.exec(String(text || ""));
  if (!m) return null;
  const ts = Date.parse(m[1].trim());
  return Number.isFinite(ts) ? ts : null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// MARK: - IMAP IDLE Monitor (~1 sec Push + Turbo Burst)

class GstOtpImapMonitor extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this._running = false;
    this._sessionGen = 0;
    this._activeSock = null;
    this._inIdle = false;
    this._idleDoneSent = false;
    this._manualCheckPending = false;
    this._silentSyncPending = false;
    this._manualCallbacks = [];
    this._turboBurstUntil = 0;
    this._tagCounter = 0;
    this._sleepWake = null;
  }

  get isListening() {
    return this.store.status.startsWith("Listening");
  }

  _nextTag() {
    this._tagCounter += 1;
    return "A" + String(this._tagCounter).padStart(4, "0");
  }

  _isCurrent(gen) {
    return this._running && this._sessionGen === gen;
  }

  _wakeIdle() {
    if (this._inIdle && !this._idleDoneSent && this._activeSock) {
      this._idleDoneSent = true;
      const sock = this._activeSock;
      sock.send("DONE\r\n").catch(() => {});
    }
    if (this._sleepWake) {
      const fn = this._sleepWake;
      this._sleepWake = null;
      fn();
    }
  }

  _waitBackoff(ms) {
    return new Promise((resolve) => {
      let timer = null;
      const done = () => {
        if (timer) clearTimeout(timer);
        if (this._sleepWake === done) this._sleepWake = null;
        resolve();
      };
      this._sleepWake = done;
      timer = setTimeout(done, ms);
    });
  }

  triggerTurboBurst(seconds = 25) {
    if (!this.store.isServiceEnabled || !this.store.hasCredentials) return;
    this.startIfEnabled();
    const target = Date.now() + seconds * 1000;
    if (target > this._turboBurstUntil) this._turboBurstUntil = target;
    this._wakeIdle();
  }

  startIfEnabled() {
    if (!this.store.isServiceEnabled || !this.store.hasCredentials) return;
    if (!this._running) this.start();
  }

  start() {
    this.store.setServiceEnabled(true);
    this._sessionGen += 1;
    const myGen = this._sessionGen;
    this._running = true;
    const old = this._activeSock;
    this._activeSock = null;
    this._inIdle = false;
    this._idleDoneSent = false;
    this._silentSyncPending = false;
    if (old) old.close();
    if (this._sleepWake) {
      const fn = this._sleepWake;
      this._sleepWake = null;
      fn();
    }
    this._monitorLoop(myGen).catch(() => {});
  }

  stop(updateUiStatus = true) {
    this._sessionGen += 1;
    this._running = false;
    const old = this._activeSock;
    this._activeSock = null;
    this._inIdle = false;
    this._idleDoneSent = false;
    this._manualCheckPending = false;
    this._silentSyncPending = false;
    const cbs = this._manualCallbacks.splice(0);
    if (old) old.close();
    if (this._sleepWake) {
      const fn = this._sleepWake;
      this._sleepWake = null;
      fn();
    }
    for (const cb of cbs) cb(0);
    if (updateUiStatus) {
      this.store.setServiceEnabled(false);
      this.store.setStatus("Stopped");
    }
  }

  wakeAndCheckNewMail() {
    if (!this.store.isServiceEnabled || !this.store.hasCredentials) return;
    if (this._running) {
      this._silentSyncPending = true;
      this._wakeIdle();
    } else {
      this.startIfEnabled();
    }
  }

  checkNow() {
    return new Promise((resolve) => {
      if (this._running) {
        this._manualCheckPending = true;
        this._manualCallbacks.push(resolve);
        this._wakeIdle();
      } else {
        this.oneShotCheck(true).then(resolve).catch(() => resolve(0));
      }
    });
  }

  async oneShotCheck(manual) {
    const email = this.store.email;
    const pass = this.store.appPassword;
    if (!email || !pass) return 0;
    let sock = null;
    try {
      sock = new ImapSocket("imap.gmail.com", 993);
      await sock.connect();
      await sock.readLine(12000);
      await this._login(sock, email, pass);
      const { exists } = await this._examineMailbox(sock);
      const hits = await this._scanInbox(sock, exists, manual);
      await sock.send(`${this._nextTag()} LOGOUT\r\n`).catch(() => {});
      sock.close();
      return hits;
    } catch (_) {
      if (sock) sock.close();
      return 0;
    }
  }

  async _monitorLoop(gen) {
    let backoffSec = 2;
    while (this._isCurrent(gen)) {
      const email = this.store.email;
      const pass = this.store.appPassword;
      if (!email || !pass) {
        this.store.setStatus("Enter Gmail ID & App Password");
        this.stop(false);
        break;
      }
      let sock = null;
      try {
        this.store.setStatus("Connecting to Gmail...");
        sock = new ImapSocket("imap.gmail.com", 993);
        await sock.connect();
        if (!this._isCurrent(gen)) {
          sock.close();
          break;
        }
        this._activeSock = sock;

        await sock.readLine(12000);
        await this._login(sock, email, pass);
        const boxInfo = await this._examineMailbox(sock);
        let exists = boxInfo.exists;
        let uidNext = boxInfo.uidNext;

        backoffSec = 2;
        if (this._isCurrent(gen)) {
          const boxTag = boxInfo.activeBox.toLowerCase() === "inbox" ? "" : ` [${boxInfo.activeBox}]`;
          this.store.setStatus(`Listening (Turbo) · ${email}${boxTag}`);
        }

        const initManual = this._manualCheckPending;
        this._manualCheckPending = false;
        this._silentSyncPending = false;
        const initCbs = this._manualCallbacks.splice(0);
        const initHits = await this._scanInbox(sock, exists, initManual);
        if (initHits > 0) this._turboBurstUntil = 0;
        for (const cb of initCbs) cb(initHits);

        while (this._isCurrent(gen)) {
          const idleTag = this._nextTag();
          await sock.send(`${idleTag} IDLE\r\n`);
          const cont = await sock.readLine(10000);
          if (!cont.startsWith("+")) {
            throw new ImapError("protocol", `IDLE rejected: ${cont}`);
          }

          this._inIdle = true;
          this._idleDoneSent = false;
          const idleWindowMs = Date.now() < this._turboBurstUntil ? 1500 : 25000;
          let newMailSignaled = false;
          const deadline = Date.now() + idleWindowMs;

          while (this._isCurrent(gen)) {
            if (this._manualCheckPending || this._silentSyncPending || this._idleDoneSent) {
              if (!this._idleDoneSent) {
                this._idleDoneSent = true;
                await sock.send("DONE\r\n");
              }
              break;
            }
            const rem = deadline - Date.now();
            if (rem <= 0) {
              if (!this._idleDoneSent) {
                this._idleDoneSent = true;
                await sock.send("DONE\r\n");
              }
              break;
            }
            try {
              const line = await sock.readLine(Math.min(rem, idleWindowMs));
              if (line.startsWith(`${idleTag} `)) {
                this._idleDoneSent = true;
                break;
              }
              const pe = parseExistsLine(line);
              if (pe !== null && pe !== exists) {
                exists = pe;
                newMailSignaled = true;
                if (!this._idleDoneSent) {
                  this._idleDoneSent = true;
                  await sock.send("DONE\r\n");
                }
                break;
              }
            } catch (e) {
              if (e && e.code === "timeout") {
                if (!this._idleDoneSent) {
                  this._idleDoneSent = true;
                  await sock.send("DONE\r\n");
                }
                break;
              }
              throw e;
            }
          }

          this._inIdle = false;
          if (!this._isCurrent(gen)) break;

          // Wait for tagged IDLE completion
          if (!this._idleDoneSent) {
            this._idleDoneSent = true;
            await sock.send("DONE\r\n");
          }
          while (this._isCurrent(gen)) {
            const line = await sock.readLine(8000);
            const pe = parseExistsLine(line);
            if (pe !== null && pe !== exists) {
              exists = pe;
              newMailSignaled = true;
            }
            if (line.startsWith(`${idleTag} `)) break;
          }

          // Skip NOOP when Gmail already pushed * EXISTS during IDLE
          if (!newMailSignaled) {
            const noopLines = await this._sendCommand(sock, "NOOP");
            for (const l of noopLines) {
              const pe = parseExistsLine(l);
              if (pe !== null && pe !== exists) {
                exists = pe;
                newMailSignaled = true;
              }
            }
          }

          const manualNow = this._manualCheckPending;
          this._manualCheckPending = false;
          const silentNow = this._silentSyncPending;
          this._silentSyncPending = false;
          const cbsNow = this._manualCallbacks.splice(0);

          if (manualNow || silentNow || newMailSignaled) {
            const hits = await this._scanInbox(sock, exists, manualNow);
            if (hits > 0) this._turboBurstUntil = 0;
            for (const cb of cbsNow) cb(hits);
          } else {
            for (const cb of cbsNow) cb(0);
            if (uidNext === 0) {
              const info = await this._examineMailbox(sock);
              uidNext = info.uidNext;
            }
          }
        }
      } catch (err) {
        if (sock) sock.close();
        if (this._activeSock === sock) this._activeSock = null;
        this._inIdle = false;
        this._idleDoneSent = false;
        const cbs = this._manualCallbacks.splice(0);
        for (const cb of cbs) cb(0);

        if (err && err.code === "auth_failed") {
          if (this._isCurrent(gen)) {
            this.store.setStatus("Login failed — check Gmail & App Password");
            this.store.setServiceEnabled(false);
            this._running = false;
          }
          break;
        }
        if (!this._isCurrent(gen)) break;
        this.store.setStatus(`Reconnecting in ${backoffSec}s...`);
        await this._waitBackoff(backoffSec * 1000);
        backoffSec = Math.min(backoffSec * 2, 10);
      }
    }
  }

  async _login(sock, email, pass) {
    const tag = this._nextTag();
    await sock.send(`${tag} LOGIN "${imapEscape(email)}" "${imapEscape(pass)}"\r\n`);
    while (true) {
      const line = await sock.readLine(12000);
      if (line.startsWith(`${tag} `)) {
        const up = line.toUpperCase();
        if (up.startsWith(`${tag} OK`)) return;
        if (up.includes("AUTHENTICATIONFAILED") || up.includes("INVALID CREDENTIALS") || up.startsWith(`${tag} NO`)) {
          throw new ImapError("auth_failed", line);
        }
        throw new ImapError("protocol", line);
      }
    }
  }

  async _examineMailbox(sock) {
    const desired = this.store.mailbox;
    let activeBox = desired;
    let lines;
    try {
      lines = await this._sendCommand(sock, `EXAMINE "${imapEscape(desired)}"`);
    } catch (err) {
      if (desired.toLowerCase() !== "inbox") {
        activeBox = "INBOX";
        lines = await this._sendCommand(sock, "EXAMINE INBOX");
      } else {
        throw err;
      }
    }
    let exists = 0;
    let uidNext = 0;
    for (const l of lines) {
      const pe = parseExistsLine(l);
      if (pe !== null) exists = pe;
      const m = /UIDNEXT\s+(\d+)/i.exec(l);
      if (m) uidNext = parseInt(m[1], 10);
    }
    return { exists, uidNext, activeBox };
  }

  async _sendCommand(sock, cmd) {
    const tag = this._nextTag();
    await sock.send(`${tag} ${cmd}\r\n`);
    const out = [];
    while (true) {
      const line = await sock.readLine(12000);
      if (line.startsWith(`${tag} `)) {
        if (!line.toUpperCase().startsWith(`${tag} OK`)) {
          throw new ImapError("protocol", line);
        }
        return out;
      }
      out.push(line);
    }
  }

  async _fetchWithLiterals(sock, cmd) {
    const tag = this._nextTag();
    await sock.send(`${tag} ${cmd}\r\n`);
    const items = [];
    while (true) {
      const line = await sock.readLine(15000);
      if (line.startsWith(`${tag} `)) return items;
      if (!line.startsWith("* ") || !line.toUpperCase().includes("FETCH")) continue;
      let fullMeta = line;
      let literal = "";
      const litSize = parseTrailingLiteralSize(line);
      if (litSize !== null && litSize > 0) {
        const data = await sock.readExact(litSize, 20000);
        literal = data.toString("utf8");
        const tail = await sock.readLine(10000);
        fullMeta += " " + tail;
      }
      const uid = parseUid(fullMeta);
      if (uid !== null) {
        items.push({ uid, internalDateMs: parseInternalDate(fullMeta), literal });
      }
    }
  }

  async _scanInbox(sock, exists, manual) {
    if (exists <= 0) return 0;
    const lastUid = this.store.lastSeenUid;
    const singlePacketMode = !manual && lastUid > 0;
    const fetchCmd = singlePacketMode
      ? `UID FETCH ${lastUid + 1}:* (UID INTERNALDATE BODY.PEEK[]<0.8192>)`
      : `FETCH ${Math.max(1, exists - (manual ? 20 : 10) + 1)}:${exists} (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])`;

    const items = (await this._fetchWithLiterals(sock, fetchCmd)).sort((a, b) => a.uid - b.uid);
    let maxUid = lastUid;
    const cutoffMs = Date.now() - FRESHNESS_MS;
    let found = 0;

    for (const item of items) {
      if (!manual && lastUid > 0 && item.uid <= lastUid) continue;
      if (item.internalDateMs !== null && item.internalDateMs < cutoffMs) {
        if (item.uid > maxUid) maxUid = item.uid;
        continue;
      }

      const norm = String(item.literal || "").replace(/\r\n/g, "\n");
      const splitIdx = norm.indexOf("\n\n");
      const headerPart = splitIdx >= 0 ? norm.slice(0, splitIdx) : norm;
      const headers = GstOtpParser.parseHeaders(headerPart);
      const from = headers.from || "";
      const subject = headers.subject || "";

      if (GstOtpParser.isLikelyGstOtpEmail(from, subject)) {
        let parsed = null;
        if (singlePacketMode && item.literal) {
          const bodyText = GstOtpParser.extractBodyFromRawMime(item.literal);
          parsed = GstOtpParser.parse(from, subject, bodyText);
        }
        if (!parsed) {
          const fullItems = await this._fetchWithLiterals(sock, `UID FETCH ${item.uid} (UID BODY.PEEK[])`);
          const rawMime = fullItems[0] && fullItems[0].literal;
          if (rawMime) {
            const bodyText = GstOtpParser.extractBodyFromRawMime(rawMime);
            parsed = GstOtpParser.parse(from, subject, bodyText);
          }
        }
        if (parsed) {
          const entry = {
            otp: parsed.otp,
            clientName: parsed.clientName,
            formRef: parsed.formRef,
            timestampMs: item.internalDateMs || Date.now(),
            emailUid: item.uid
          };
          if (this.store.addOtpIfNew(entry)) {
            this.emit("otp", entry);
            found += 1;
          }
        }
      }

      if (item.uid > maxUid) maxUid = item.uid;
    }

    if (maxUid > lastUid) {
      this.store.lastSeenUid = maxUid;
    }
    return found;
  }
}

module.exports = {
  GstOtpStore,
  GstOtpParser,
  GstOtpImapMonitor,
  parseExistsLine,
  parseTrailingLiteralSize,
  parseUid,
  parseInternalDate
};
