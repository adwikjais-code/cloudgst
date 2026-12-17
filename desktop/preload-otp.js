"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("CloudGSTOtp", {
  getState: () => ipcRenderer.invoke("cg:otpState"),
  saveConfig: (cfg) => ipcRenderer.invoke("cg:otpSave", cfg || {}),
  start: () => ipcRenderer.invoke("cg:otpStart"),
  stop: () => ipcRenderer.invoke("cg:otpStop"),
  checkNow: () => ipcRenderer.invoke("cg:otpCheckNow"),
  clearHistory: () => ipcRenderer.invoke("cg:otpClearHistory"),
  testOtp: () => ipcRenderer.invoke("cg:otpTest"),
  fillOtp: (entry) => ipcRenderer.invoke("cg:otpFill", entry || {}),
  copyOtp: (otp) => ipcRenderer.send("cg:otpCopy", String(otp || "")),
  onState: (cb) => {
    if (typeof cb !== "function") return;
    ipcRenderer.on("cg:otp-state-push", (_ev, snap) => {
      try { cb(snap); } catch (_) {}
    });
  }
});
