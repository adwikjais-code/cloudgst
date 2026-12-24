"use strict";
// CloudGST fingerprint lock (Windows Hello). package.json "main" isi file par point karta hai.
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, dialog, powerMonitor, safeStorage } = require("electron");
const { spawn } = require("child_process");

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
  $dll = Join-Path $env:LOCALAPPDATA 'cloudgst-hello-v1.dll'
  if (-not (Test-Path $dll)) {
  Add-Type -OutputAssembly $dll -TypeDefinition @'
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
  }
  Add-Type -Path $dll
  $resType = [Windows.Security.Credentials.UI.UserConsentVerificationResult]
  $iid = ([Windows.Foundation.IAsyncOperation\`1[Windows.Security.Credentials.UI.UserConsentVerificationResult]]).GUID
  $hwnd = [long][Console]::In.ReadLine() # window tayyar hone tak yahin ruko
  $op = [Hello]::Ask([Windows.Security.Credentials.UI.UserConsentVerifier], [IntPtr]$hwnd, 'CloudGST kholne ke liye ungli lagayein', $iid)
  Write-Output (Await $op $resType)
} catch { Write-Output "ERR:$($_.Exception.Message)" }
`;

let warm = null;

function startHello() {
  const encoded = Buffer.from(PS, "utf16le").toString("base64");
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stdin.on("error", () => {});
  child.done = new Promise((resolve) => {
    child.on("error", (e) => resolve("ERR:" + e.message));
    child.on("close", () => resolve(out.trim() || "ERR:PowerShell se jawab nahi mila"));
  });
  return child;
}

function askHello(win) {
  const buf = win.getNativeWindowHandle();
  const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
  const child = warm && warm.exitCode === null ? warm : startHello();
  warm = null;
  child.stdin.end(hwnd + "\n");
  return child.done;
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
  if (/^(NotConfiguredForUser|DeviceNotPresent|DisabledByPolicy)$/.test(result)) {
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

// ---- App password: ek baar type karein, phir fingerprint ke baad apne aap bhar jayega ----
const PW_FILE = () => path.join(app.getPath("userData"), "cg-hello-pw.bin");

function pageScript(saved) {
  return new Promise((done) => {
    const $ = (id) => document.getElementById(id);
    const ov = $("pinLockOverlay"), form = $("pinUnlockForm"), input = $("pinInput");
    if (!ov || !form || !input) return done(null);
    const watch = (pw, onFail) => {
      let n = 0;
      const t = setInterval(() => {
        const setup = $("changePinModalOverlay");
        if (ov.classList.contains("hidden") && (!setup || setup.classList.contains("hidden"))) { clearInterval(t); done(pw); }
        else if (++n > 50) { clearInterval(t); if (onFail) onFail(); }
      }, 200);
    };
    let auto = false;
    form.addEventListener("submit", () => { if (!auto) watch(input.value); }, true);
    if (!saved) return;
    let tries = 0;
    const w = setInterval(() => {
      if (!ov.classList.contains("hidden")) {
        clearInterval(w);
        input.value = saved;
        auto = true;
        form.requestSubmit();
        auto = false;
        watch(saved, () => done(false));
      } else if (++tries > 100) clearInterval(w);
    }, 100);
  });
}

async function autoPassword(wc) {
  if (locked || !wc.getURL().startsWith("http://127.0.0.1:") || !safeStorage.isEncryptionAvailable()) return;
  let saved = "";
  try { saved = safeStorage.decryptString(fs.readFileSync(PW_FILE())); } catch (_) {}
  try {
    const result = await wc.executeJavaScript(`(${pageScript})(${JSON.stringify(saved)})`, true);
    if (result === false) { // purana password ab galat hai
      fs.rmSync(PW_FILE(), { force: true });
      return autoPassword(wc);
    }
    if (result) fs.writeFileSync(PW_FILE(), safeStorage.encryptString(result));
  } catch (_) {}
}

app.on("before-quit", () => { quitting = true; if (warm) warm.kill(); });
app.on("browser-window-created", (_ev, w) => {
  if (creatingLock) return;
  w.webContents.on("did-finish-load", () => autoPassword(w.webContents));
  w.on("show", () => { if (locked && started) hideWindow(w); });
  if (locked && started) setImmediate(() => { if (!w.isDestroyed()) hideWindow(w); });
});

if (process.platform !== "win32") {
  require("./main.js");
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  warm = startHello(); // app load hone ke saath-saath tayyari
  app.on("second-instance", () => { if (locked && lockWin) verify(); });
  app.whenReady().then(() => {
    showLock();
    powerMonitor.on("lock-screen", relock);
    powerMonitor.on("unlock-screen", verify);
    setInterval(() => { if (powerMonitor.getSystemIdleTime() >= IDLE_LOCK_SECONDS) relock(); }, 15000);
  });
}
