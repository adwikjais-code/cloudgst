"use strict";

const path = require("path");
const { BrowserWindow, app } = require("electron");
const { DESKTOP_UA } = require("./phone-login");

function openPortalWindow({ username, password, gstin, fp, periodLabel, parent, iconPath }) {
  const titleParts = [gstin, periodLabel].filter(Boolean);
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    parent: parent || undefined,
    title: titleParts.length ? `GST Portal — ${titleParts.join(" • ")}` : "GST Portal",
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    webPreferences: {
      partition: "portal_win_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.webContents.setUserAgent(DESKTOP_UA);

  let didFill = false;
  let fillTries = 0;
  let didJumpGstr1 = false;

  const tryFill = () => {
    if (win.isDestroyed() || didFill || (!username && !password)) return;
    const js = `(function(){try{
      function set(el,v){
        if(!el||!v)return false;
        try{var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(el,v);}catch(e){el.value=v;}
        ['input','keyup','change','blur'].forEach(function(n){try{el.dispatchEvent(new Event(n,{bubbles:true}));}catch(_){}});
        try{if(window.angular&&angular.element(el).scope){var sc=angular.element(el).scope();if(sc&&sc.$apply)sc.$apply();}}catch(_){}
        return true;
      }
      var u=document.getElementById('username')||document.querySelector('input[name*=user i],input[id*=user i]');
      var p=document.getElementById('user_pass')||document.querySelector('input[type=password]');
      if(!u||!p)return 'WAIT';
      set(u,${JSON.stringify(String(username || ""))});
      set(p,${JSON.stringify(String(password || ""))});
      var cap=document.getElementById('captcha')||document.querySelector('input[name*=captcha i],input[id*=captcha i]');
      if(cap){try{cap.focus();}catch(_){}}
      return 'OK';
    }catch(e){return 'ERR';}})()`;
    win.webContents
      .executeJavaScript(js, true)
      .then((res) => {
        if (res === "OK") {
          didFill = true;
        } else if (!didFill && fillTries < 20 && !win.isDestroyed()) {
          fillTries++;
          setTimeout(tryFill, 500);
        }
      })
      .catch(() => {});
  };

  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    const u = String(win.webContents.getURL() || "").toLowerCase();
    if (u.includes("/login") && !didFill) {
      fillTries = 0;
      setTimeout(tryFill, 450);
    } else if (fp && !didJumpGstr1 && u.includes("/auth/dashboard")) {
      didJumpGstr1 = true;
      win.loadURL(`https://return.gst.gov.in/returns/auth/gstr1?fp=${encodeURIComponent(fp)}`).catch(() => {});
    }
  });

  win.webContents.on("before-input-event", (_ev, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      if (!win.isDestroyed()) win.close();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
      win.loadURL(url).catch(() => {});
    }
    return { action: "deny" };
  });

  win.webContents.session.on("will-download", (_ev, item) => {
    try {
      const dlDir = app.getPath("downloads");
      const clean = String(item.getFilename() || `GST_File_${Date.now()}`).replace(/[\\/:*?"<>|]/g, "_");
      item.setSavePath(path.join(dlDir, clean));
    } catch (_) {}
  });

  win.loadURL("https://services.gst.gov.in/services/login").catch(() => {});
  return win;
}

module.exports = { openPortalWindow };
