"use strict";

const path = require("path");
const { BrowserWindow } = require("electron");

let otpWin = null;

function openOtpSettingsWindow({ parent, iconPath }) {
  if (otpWin && !otpWin.isDestroyed()) {
    if (otpWin.isMinimized()) otpWin.restore();
    otpWin.show();
    otpWin.focus();
    return otpWin;
  }
  const win = new BrowserWindow({
    width: 540,
    height: 610,
    minWidth: 440,
    minHeight: 480,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    title: "GST OTP Auto-Fetch Settings",
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    backgroundColor: "#f4f6fb",
    webPreferences: {
      preload: path.join(__dirname, "preload-otp.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, "otp-settings.html")).catch(() => {});
  otpWin = win;
  win.once("closed", () => {
    if (otpWin === win) otpWin = null;
  });
  return win;
}

module.exports = { openOtpSettingsWindow };
