"use strict";
// CloudGST fingerprint lock (Windows Hello). package.json "main" isi file par point karta hai.
const { app, BrowserWindow, dialog, powerMonitor } = require("electron");
const { execFile } = require("child_process");

const IDLE_LOCK_SECONDS = 600; // 10 minute tak PC par koi kaam nahi = lock

let lockWin = null;
let locked = true;
let busy = false;
let started = false;
let creatingLock = false;
let quitting = false;
const hidden = new Set();

const PS = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Security.Credentials.UI.UserConsentVerifier,Windows.Security.Credentials.UI,ContentType=WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $t.Wait(-1); $t.Result }
  $av = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
  if ("$av" -ne 'Available') { Write-Output "NA:$av"; exit }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
[ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
public interface IHelloInterop {
  [return: MarshalAs(UnmanagedType.IInspectable)]
  object RequestVerificationForWindowAsync(IntPtr hwnd, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
}
public static class Hello {
  public static object Ask(Type t, IntPtr hwnd, string msg, Guid iid) {
    return ((IHelloInterop)WindowsRuntimeMarshal.GetActivationFactory(t)).RequestVerificationForWindowAsync(hwnd, msg, ref iid);
  }
}
'@
  $resType = [Windows.Security.Credentials.UI.UserConsentVerificationResult]
  $iid = ([Windows.Foundation.IAsyncOperation\`1[Windows.Security.Credentials.UI.UserConsentVerificationResult]]).GUID
  $op = [Hello]::Ask([Windows.Security.Credentials.UI.UserConsentVerifier], [IntPtr]__HWND__, 'CloudGST kholne ke liye ungli lagayein', $iid)
  Write-Output (Await $op $resType)
} catch { Write-Output "ERR:$($_.Exception.Message)" }
`;

function askHello(win) {
  const buf = win.getNativeWindowHandle();
  const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
  const encoded = Buffer.from(PS.replace("__HWND__", hwnd), "utf16le").toString("base64");
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { windowsHide: true },
      (err, stdout) => resolve(err ? "ERR:" + err.message : String(stdout).trim()));
  });
}

const PAGE = "data:text/html;charset=utf-8," + encodeURIComponent(
  '<meta charset="utf-8"><body style="background:#12265C;color:#fff;font-family:system-ui;text-align:center;padding-top:60px">' +
  '<h2>CloudGST Locked</h2><p>Fingerprint sensor par ungli lagayein</p>' +
  '<a href="https://unlock.invalid/" style="display:inline-block;margin-top:16px;padding:10px 22px;border-radius:10px;background:#fff;color:#12265C;font-weight:700;text-decoration:none">Dobara try karein</a></body>');

async function verify() {
  if (busy || !locked || !lockWin) return;
  busy = true;
  lockWin.show();
  lockWin.focus();
  const result = await askHello(lockWin);
  busy = false;
  if (result === "Verified") return unlock();
  if (/^NA:(NotConfiguredForUser|DeviceNotPresent|DisabledByPolicy)$/.test(result)) {
    dialog.showMessageBoxSync({ type: "warning", title: "CloudGST",
      message: "Windows Hello set nahi hai, isliye lock band hai.",
      detail: "Settings > Accounts > Sign-in options me fingerprint aur PIN set karein. (" + result + ")" });
    return unlock();
  }
  if (result.startsWith("ERR:")) dialog.showErrorBox("CloudGST lock error", result);
}

function showLock() {
  creatingLock = true;
  lockWin = new BrowserWindow({ width: 420, height: 320, resizable: false, autoHideMenuBar: true,
    title: "CloudGST Lock", backgroundColor: "#12265C" });
  creatingLock = false;
  lockWin.webContents.on("will-navigate", (ev) => { ev.preventDefault(); verify(); });
  lockWin.on("closed", () => { lockWin = null; if (locked && !quitting) app.quit(); });
  lockWin.webContents.once("did-finish-load", verify);
  lockWin.loadURL(PAGE);
}

function closeLock() {
  const w = lockWin;
  lockWin = null;
  if (w && !w.isDestroyed()) w.destroy();
}

function unlock() {
  locked = false;
  if (!started) {
    started = true;
    app.once("browser-window-created", () => setImmediate(closeLock));
    if (lockWin) lockWin.hide();
    require("./main.js");
    return;
  }
  for (const w of hidden) if (!w.isDestroyed()) w.show();
  hidden.clear();
  closeLock();
}

function hideWindow(w) {
  hidden.add(w);
  w.webContents.setBackgroundThrottling(false); // lock ke peeche bot chalta rahe
  w.hide();
}

function relock() {
  if (locked || !started) return;
  locked = true;
  for (const w of BrowserWindow.getAllWindows()) if (w.isVisible()) hideWindow(w);
  showLock();
}

app.on("before-quit", () => { quitting = true; });
app.on("browser-window-created", (_ev, w) => {
  if (creatingLock) return;
  w.on("show", () => { if (locked && started) hideWindow(w); });
  if (locked && started) setImmediate(() => { if (!w.isDestroyed()) hideWindow(w); });
});

if (process.platform !== "win32") {
  require("./main.js");
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (locked && lockWin) verify(); });
  app.whenReady().then(() => {
    showLock();
    powerMonitor.on("lock-screen", relock);
    powerMonitor.on("unlock-screen", verify);
    setInterval(() => { if (powerMonitor.getSystemIdleTime() >= IDLE_LOCK_SECONDS) relock(); }, 15000);
  });
}
