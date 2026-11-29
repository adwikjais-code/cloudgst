"use strict";

const path = require("path");
const { BrowserWindow, app } = require("electron");
const { DESKTOP_UA } = require("./phone-login");

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

function resolveTargetPeriod(rawFp, rawLabel) {
  let month = -1;
  let year = -1;
  const fp = String(rawFp || "").trim();
  if (/^\d{6}$/.test(fp)) {
    const m = parseInt(fp.slice(0, 2), 10);
    const y = parseInt(fp.slice(2, 6), 10);
    if (m >= 1 && m <= 12 && y >= 2017) {
      month = m;
      year = y;
    }
  }
  if (month < 0) {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    month = prev.getMonth() + 1;
    year = prev.getFullYear();
  }
  const name = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))];
  const fyStart = month >= 4 ? year : year - 1;
  const fy = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
  return {
    fyLabel: fy,
    monFull: name.toUpperCase(),
    monShort: name.slice(0, 3).toUpperCase(),
    monTitle: name.slice(0, 3),
    displayLabel: String(rawLabel || "").trim() || `${name} (${fy})`
  };
}

function buildPrepareScript(targetType, period) {
  const is3b = targetType === "GSTR-3B";
  const targetKey = `${targetType}|${period.fyLabel}|${period.monFull}`;
  return `(function(){try{
    var IS3B=${is3b ? "true" : "false"},FY=${JSON.stringify(period.fyLabel)},MONF=${JSON.stringify(period.monFull)},MONS=${JSON.stringify(period.monShort)},TKEY=${JSON.stringify(targetKey)};
    var D=document,W=window;
    var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};
    var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};
    var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};
    var href=String(location.href||'').toLowerCase();
    if(href.indexOf('gst.gov.in')<0)return 'NONE';
    if(href.indexOf('/login')>=0||D.querySelector('input[type="password"]'))return 'LOGIN';
    var bodyU=flat(D.body).toUpperCase(),isDash=href.indexOf('/dashboard')>=0;
    if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgPrepSearchedKey='';var dn=D.querySelector('a[href*="/services/auth/dashboard"]')||Q('a,button').find(function(e){return vis(e)&&/^DASHBOARD$/i.test(flat(e));});if(dn){dn.click();return 'GOTO_DASH';}location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}
    if(IS3B){
      if(((href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0)&&!isDash)||/DO YOU WANT TO FILE NIL RETURN|3\\.1\\s*\\(?[A-Z]?\\)?\\s*DETAILS OF OUTWARD|SAVE GSTR-?3B|SYSTEM GENERATED SUMMARY FOR GSTR-?3B/i.test(bodyU))return 'DONE';
    }else{
      if((href.indexOf('gstr1')>=0&&href.indexOf('gstr1a')<0&&href.indexOf('offline')<0&&!isDash)||(/B2B,\\s*SEZ,\\s*DE|ADD RECORD DETAILS|GENERATE SUMMARY|SAVE GSTR-?1|GSTR-?1\\s*\\/\\s*IFF/i.test(bodyU)&&!/GSTR-?3B/i.test(bodyU)))return 'DONE';
    }
    if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0)){
      W.__cgPrepSearchedKey='';var rdl=D.querySelector('a[href*="/returns/auth/dash"]');if(rdl&&vis(rdl)){rdl.click();return 'GOTO_DASH';}
      var md=D.querySelector('a[href*="/services/auth/dashboard"]')||Q('a,button').find(function(e){return vis(e)&&/^DASHBOARD$/i.test(flat(e));});if(md){md.click();return 'GOTO_DASH';}
      location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';
    }
    Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});
    var bs=Q('button,a');
    if(href.indexOf('/returns')>=0){
      var sels=Q('select').filter(vis);
      if(sels.length){
        var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;
        var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;
        sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=/QUARTER|APR.*JUN/.test(allTxt);
          for(var o=0;o<ops.length;o++){var ot=String(ops[o].text||'').toUpperCase().trim();if(!ot||/^SELECT/.test(ot))continue;
            var hit=(isFY&&ot.indexOf(FY)>=0)||(isQ&&qn>0&&(ot.indexOf('QUARTER '+qn)>=0||(qR[qn]&&qR[qn].test(ot))))||(!isFY&&!isQ&&(ot.indexOf(MONF)>=0||(mR&&mR.test(ot))));
            if(hit){if(sl.selectedIndex!==o){sl.selectedIndex=o;sl.dispatchEvent(new Event('change',{bubbles:true}));try{if(W.angular&&W.angular.element)W.angular.element(sl).triggerHandler('change');}catch(_){}changed=true;}break;}}});
        if(changed){W.__cgPrepSearchedKey='';return 'SETTING';}
        if(W.__cgPrepSearchedKey!==TKEY){var sb=bs.find(function(b){return vis(b)&&/^SEARCH$/i.test(flat(b));});if(sb){W.__cgPrepSearchedKey=TKEY;sb.click();return 'SEARCHED';}}
        for(var i=0;i<bs.length;i++){var b=bs[i];if(!vis(b)||!/PREPARE\\s+ONLINE/i.test(flat(b)))continue;
          for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){var pt=flat(p);if(pt.length>1500)break;
            var mc=IS3B?/GSTR-?3B\\b/i.test(pt):(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt)&&!/GSTR-?3B/i.test(pt));
            if(mc){W.__cgPrepSearchedKey='';try{b.scrollIntoView({block:'center'});}catch(_){}b.click();return 'CLICKED_PREPARE';}}}
        for(var j=0;j<bs.length;j++){var vb=bs[j];if(!vis(vb)||!/^VIEW$/i.test(flat(vb)))continue;
          for(var vp=vb.parentNode,vh=0;vp&&vh<6;vp=vp.parentNode,vh++){var vpt=flat(vp);if(vpt.length>1500)break;
            var mf=IS3B?(/GSTR-?3B\\b/i.test(vpt)&&/FILED/i.test(vpt)):(/GSTR-?1(?!A)\\b/i.test(vpt)&&!/GSTR-?1A/i.test(vpt)&&!/GSTR-?3B/i.test(vpt)&&/FILED/i.test(vpt));
            if(mf)return 'ALREADY_FILED';}}
        return 'WAIT_TILES';
      }
    }
    var rl=D.querySelector('a[href*="/returns/auth/dash"]');if(rl&&vis(rl)){rl.click();return 'GOTO_DASH';}
    var rb=Q('a,button,span,li').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){rb.click();return 'GOTO_DASH';}
    return 'NONE';
  }catch(e){return 'NONE';}})()`;
}

function openPortalWindow({ username, password, gstin, fp, periodLabel, parent, iconPath }) {
  const period = resolveTargetPeriod(fp, periodLabel);
  const titleParts = [gstin, period.displayLabel].filter(Boolean);
  const partName = "portal_win_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    parent: parent || undefined,
    title: titleParts.length ? `GST Portal — ${titleParts.join(" • ")}` : "GST Portal",
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    webPreferences: {
      partition: partName,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.webContents.setUserAgent(DESKTOP_UA);

  let didFill = false;
  let fillTries = 0;
  let prepSeq = 0;
  let prepTicks = 0;
  let prepNoneTicks = 0;
  let prepTimer = null;

  const stopPrepare = () => {
    prepSeq++;
    if (prepTimer) { clearTimeout(prepTimer); prepTimer = null; }
  };

  const injectTopBar = () => {
    if (win.isDestroyed()) return;
    const barJs = `(function(){try{
      if(document.getElementById('__cgPortalTopBar'))return;
      var bar=document.createElement('div');
      bar.id='__cgPortalTopBar';
      bar.style.cssText='position:fixed;top:8px;right:14px;z-index:2147483647;display:flex;gap:6px;align-items:center;background:#0f172a;color:#fff;padding:6px 10px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.35);font-family:system-ui,sans-serif;font-size:12px;';
      bar.innerHTML='<span style="opacity:.85;font-weight:600;margin-right:4px;">CloudGST • ${period.displayLabel.replace(/'/g, "")}</span>'
        +'<button id="__cgBtnG1" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">📄 GSTR-1 (${period.monTitle})</button>'
        +'<button id="__cgBtnG3" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">📄 GSTR-3B (${period.monTitle})</button>'
        +'<span id="__cgPrepSt" style="color:#fde047;font-weight:600;margin-left:4px;"></span>';
      document.body.appendChild(bar);
      document.getElementById('__cgBtnG1').onclick=function(){window.__cgPortalCmd='GSTR-1';};
      document.getElementById('__cgBtnG3').onclick=function(){window.__cgPortalCmd='GSTR-3B';};
    }catch(_){}})()`;
    win.webContents.executeJavaScript(barJs, true).catch(() => {});
  };

  const setBarStatus = (txt) => {
    if (win.isDestroyed()) return;
    win.webContents.executeJavaScript(`(function(){var el=document.getElementById('__cgPrepSt');if(el)el.textContent=${JSON.stringify(String(txt || ""))};})()`, true).catch(() => {});
  };

  const startPrepare = (targetType) => {
    if (win.isDestroyed()) return;
    stopPrepare();
    const seq = prepSeq;
    prepTicks = 0;
    prepNoneTicks = 0;
    setBarStatus(`⏳ Opening ${targetType}...`);

    const step = () => {
      if (win.isDestroyed() || seq !== prepSeq) return;
      prepTicks++;
      win.webContents.executeJavaScript(buildPrepareScript(targetType, period), true).then((tok) => {
        if (win.isDestroyed() || seq !== prepSeq) return;
        const t = String(tok || "NONE").trim();
        if (t === "LOGIN") { stopPrepare(); setBarStatus("⚠️ Pehle Login karein"); return; }
        if (t === "DONE" || t === "CLICKED_PREPARE") { stopPrepare(); setBarStatus(`✅ ${targetType} Ready`); return; }
        if (t === "ALREADY_FILED") { stopPrepare(); setBarStatus(`ℹ️ ${targetType} Filed`); return; }
        let delay = 1250;
        if (t === "GOTO_DASH") { prepNoneTicks = 0; delay = 1450; }
        else if (t === "SETTING") { prepNoneTicks = 0; delay = 1000; }
        else if (t === "SEARCHED" || t === "WAIT_TILES") { prepNoneTicks = 0; delay = 1300; }
        else {
          prepNoneTicks++;
          if (prepNoneTicks === 3) {
            win.loadURL("https://services.gst.gov.in/services/auth/dashboard").catch(() => {});
            prepTimer = setTimeout(step, 1800);
            return;
          }
        }
        if (prepTicks >= 24) { stopPrepare(); setBarStatus(""); return; }
        prepTimer = setTimeout(step, delay);
      }).catch(() => {});
    };
    prepTimer = setTimeout(step, 350);
  };

  // Poll floating button commands cleanly without preload IPC
  const cmdPoller = setInterval(() => {
    if (win.isDestroyed()) { clearInterval(cmdPoller); return; }
    win.webContents.executeJavaScript(`(function(){var c=window.__cgPortalCmd||'';if(c)window.__cgPortalCmd='';return c;})()`, true)
      .then((cmd) => {
        if (cmd === "GSTR-1" || cmd === "GSTR-3B") startPrepare(cmd);
      }).catch(() => {});
  }, 400);

  win.on("closed", () => {
    clearInterval(cmdPoller);
    stopPrepare();
  });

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
    injectTopBar();
    if (u.includes("/login") && !didFill) {
      fillTries = 0;
      setTimeout(tryFill, 450);
    }
  });

  win.webContents.on("did-navigate-in-page", () => {
    if (win.isDestroyed()) return;
    injectTopBar();
  });

  win.webContents.on("before-input-event", (_ev, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      if (!win.isDestroyed()) win.close();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url || "about:blank");
      const host = (parsed.hostname || "").toLowerCase();
      if (!url || url === "about:blank" || host === "gst.gov.in" || host.endsWith(".gst.gov.in")) {
        // Preserve target="_blank" POST forms (GST Certificate PDF, Challan PDF, Filed Return PDF)
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 1000,
            height: 720,
            autoHideMenuBar: true,
            webPreferences: {
              partition: partName,
              contextIsolation: true,
              nodeIntegration: false
            }
          }
        };
      }
    } catch (_) {}
    return { action: "deny" };
  });

  win.webContents.session.on("will-download", (_ev, item, webContents) => {
    try {
      const dlDir = app.getPath("downloads");
      let clean = String(item.getFilename() || `GST_File_${Date.now()}`).replace(/[\\/:*?"<>|]/g, "_");
      const mime = String(item.getMimeType() || "").toLowerCase();
      const low = clean.toLowerCase();
      if (mime.includes("pdf") && !low.endsWith(".pdf")) {
        clean = clean.replace(/\.(json|txt|bin|html?)$/i, "") + ".pdf";
      } else if (mime.includes("zip") && !low.endsWith(".zip") && !low.endsWith(".xlsx")) {
        clean = clean.replace(/\.(json|txt|bin)$/i, "") + ".zip";
      } else if (mime.includes("csv") && !low.endsWith(".csv")) {
        clean = clean.replace(/\.(txt|bin)$/i, "") + ".csv";
      } else if (mime.includes("json") && !low.endsWith(".json")) {
        clean = clean.replace(/\.(txt|bin)$/i, "") + ".json";
      }
      item.setSavePath(path.join(dlDir, clean));
      setBarStatus(`⬇️ Saved: ${clean}`);
      // Auto-close blank popup window created purely for a download
      if (webContents && webContents.id !== win.webContents.id) {
        const popWin = BrowserWindow.fromWebContents(webContents);
        if (popWin && !popWin.isDestroyed()) {
          setTimeout(() => {
            try {
              const u = String(webContents.getURL() || "");
              if (!popWin.isDestroyed() && (!u || u === "about:blank")) popWin.close();
            } catch (_) {}
          }, 1200);
        }
      }
    } catch (_) {}
  });

  win.loadURL("https://services.gst.gov.in/services/login").catch(() => {});
  return win;
}

module.exports = { openPortalWindow };
