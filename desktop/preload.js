"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const MAX_SLOTS = 5;

// ===== Windows Hello (WebAuthn) — availability check async hai, preload start par chala kar cache karo =====
let cgBioAvail = "none";
try {
  if (typeof PublicKeyCredential !== "undefined" && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
    Promise.resolve(PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
      .then((ok) => { if (ok) cgBioAvail = "fingerprint"; })
      .catch(() => {});
  }
} catch (_) {}

contextBridge.exposeInMainWorld("CloudGSTNative", {
  appVersion: () => ipcRenderer.sendSync("cg:appVersion"),
  hasBiometric: () => cgBioAvail === "fingerprint",
  bioStatus: () => cgBioAvail,
  isBioLockEnabled: () => { try { return !!ipcRenderer.sendSync("cg:bioLockEnabled"); } catch (_) { return false; } },
  setBioLock: (enable) => { try { ipcRenderer.send("cg:setBioLock", !!enable); } catch (_) {} },
  bioUnlockDone: () => { try { ipcRenderer.send("cg:bioUnlocked"); } catch (_) {} },
  resetRegistration: () => ipcRenderer.invoke("cg:resetRegistration"),
  saveBase64: (name, b64) => ipcRenderer.send("cg:saveBase64", { name: String(name || "file"), b64: String(b64 || "") }),
  shareBase64: (name, b64, text) =>
    ipcRenderer.send("cg:shareBase64", { name: String(name || "file"), b64: String(b64 || ""), text: String(text || "") }),
  shareText: (text, title) => ipcRenderer.send("cg:shareText", { text: String(text || ""), title: String(title || "Share") }),
  openReg: () => ipcRenderer.send("cg:openReg"),
  basketBridge: true,
  openRegWithFiles: (filesJson) => { try { ipcRenderer.send("cg:openRegWithFiles", String(filesJson || "[]")); } catch (_) {} },
  openRegWithData: (dataJson) => { try { ipcRenderer.send("cg:openRegWithData", String(dataJson || "{}")); } catch (_) {} },
  openPortal: (u, p, g, fp, per) =>
    ipcRenderer.send("cg:openPortal", {
      u: String(u || ""),
      p: String(p || ""),
      g: String(g || ""),
      fp: String(fp || ""),
      per: String(per || "")
    }),
  openOtpSettings: () => ipcRenderer.send("cg:openOtpSettings"),
  otpStatus: () => ipcRenderer.invoke("cg:otpState"),
  onOtpStatus: (cb) => {
    if (typeof cb !== "function") return;
    ipcRenderer.on("cg:otp-status-ui", (_ev, snap) => {
      try { cb(snap); } catch (_) {}
    });
  },
  phoneMaxParallel: () => MAX_SLOTS,
  phoneLoginAvailable: () => true,
  phoneFetchAvailable: () => true,
  phoneUploadAvailable: () => true,
  phoneLoginVisible: () => {},
  phoneLoginStartSlot: (slot, user, pass) =>
    String(ipcRenderer.sendSync("cg:phoneLoginStartSlot", { slot: Number(slot) || 0, user: String(user || ""), pass: String(pass || "") }) || ""),
  phoneLoginStart: (user, pass) =>
    String(ipcRenderer.sendSync("cg:phoneLoginStartSlot", { slot: 0, user: String(user || ""), pass: String(pass || "") }) || ""),
  phoneLoginCaptchaSlot: (slot, captcha) =>
    ipcRenderer.send("cg:phoneLoginCaptchaSlot", { slot: Number(slot) || 0, captcha: String(captcha || "") }),
  phoneLoginCaptcha: (captcha) => ipcRenderer.send("cg:phoneLoginCaptchaSlot", { slot: 0, captcha: String(captcha || "") }),
  phoneLoginOtpSlot: (slot, otp) => ipcRenderer.send("cg:phoneLoginOtpSlot", { slot: Number(slot) || 0, otp: String(otp || "") }),
  phoneLoginOtp: (otp) => ipcRenderer.send("cg:phoneLoginOtpSlot", { slot: 0, otp: String(otp || "") }),
  phoneCancelSlot: (slot) => ipcRenderer.send("cg:phoneCancelSlot", { slot: Number(slot) || 0 }),
  onBotStopped: (cb) => ipcRenderer.on("cg:bot-stopped", (_ev, n) => { try { cb(n); } catch (_) {} }),
  phoneFetch2bSlot: (slot, fyLabel, monLabel) =>
    String(ipcRenderer.sendSync("cg:phoneFetch2bSlot", { slot: Number(slot) || 0, fy: String(fyLabel || ""), mon: String(monLabel || "") }) || ""),
  phoneFetch2b: (fyLabel, monLabel) =>
    String(ipcRenderer.sendSync("cg:phoneFetch2bSlot", { slot: 0, fy: String(fyLabel || ""), mon: String(monLabel || "") }) || ""),
  phoneUploadInit: (slot) => !!ipcRenderer.sendSync("cg:phoneUploadInit", { slot: Number(slot) || 0 }),
  phoneUploadAppend: (slot, chunk) => !!ipcRenderer.sendSync("cg:phoneUploadAppend", { slot: Number(slot) || 0, chunk: String(chunk || "") }),
  phoneUploadGstr1Slot: (slot, fyLabel, monLabel, fileName) =>
    String(
      ipcRenderer.sendSync("cg:phoneUploadGstr1Slot", {
        slot: Number(slot) || 0,
        fy: String(fyLabel || ""),
        mon: String(monLabel || ""),
        fileName: String(fileName || "GSTR1.json")
      }) || ""
    ),
  phonePayloadFor: (id) => String(ipcRenderer.sendSync("cg:phonePayloadFor", { id: String(id || "") }) || ""),
  phoneFetchChunk: (id, offset, len) =>
    String(
      ipcRenderer.sendSync("cg:phoneFetchChunk", {
        id: String(id || ""),
        offset: Math.max(0, Number(offset) || 0),
        len: Math.max(1, Math.min(Number(len) || 200000, 400000))
      }) || ""
    ),
  clearPhonePayload: (id) => ipcRenderer.send("cg:clearPhonePayload", { id: String(id || "") }),
  phoneStage: () => String(ipcRenderer.sendSync("cg:phoneStage") || "idle"),
  hasExternalKeyboard: () => false,
  hideSoftKeyboard: () => {},
  getPendingShareMeta: () => "[]",
  getPendingShareChunk: () => "",
  clearPendingShare: () => {},
  toast: (msg) => ipcRenderer.send("cg:toast", { msg: String(msg || "") })
});

ipcRenderer.on("cg:toast-ui", (_ev, msg) => {
  try {
    if (typeof window.showToast === "function") window.showToast(String(msg || ""));
  } catch (_) {}
});
