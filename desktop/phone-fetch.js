"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { BrowserWindow, session } = require("electron");
const { partitionForSlot, DESKTOP_UA } = require("./phone-login");
const { extractJson } = require("./zip-extract");

const AUTH_DASHBOARD = "https://services.gst.gov.in/services/auth/dashboard";
const RETURNS_DASHBOARD = "https://return.gst.gov.in/returns/auth/dashboard";
const TICK_MS = 2400;
const HARD_TIMEOUT_MS = 165000;

function sanitizeJsonName(raw) {
  let n = String(raw || "").trim().replace(/[^A-Za-z0-9._-]/g, "_");
  if (!n) n = "GSTR1.json";
  if (!n.toLowerCase().endsWith(".json")) n += ".json";
  if (n.length > 80) n = n.slice(-80);
  return n;
}

class DesktopFetch {
  constructor(slot, onPayload) {
    this.slot = Math.max(0, Number(slot) || 0);
    this.partition = partitionForSlot(this.slot);
    this.onPayload = onPayload;
    this.win = null;
    this.dlHooked = false;
    this.reqId = null;
    this.fyLabel = "";
    this.monFull = "";
    this.monShort = "";
    this.ticks = 0;
    this.clicked = false;
    this.finished = false;
    this.clearingDom = false;
    this.retriedDirect = false;
    this.netRetried = false;
    this.uploadMode = false;
    this.uploadFileName = "GSTR1.json";
    this.uploadJsonB64 = "";
    this.readingBlob = false;
    this.runSeq = 0;
    this.lastToken = "";
    this.lastDiag = null;
    this.tickTimer = null;
    this.timeoutTimer = null;
    this._stage = "idle";
  }

  stage() {
    return this._stage || "idle";
  }

  isBusy() {
    return this.reqId !== null && !this.finished;
  }

  cancel() {
    this.runSeq++;
    this.finished = true;
    this.clearingDom = false;
    this.readingBlob = false;
    this.uploadJsonB64 = "";
    this._stage = "idle";
    this.clearTimers();
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.webContents.stop();
      } catch (_) {}
    }
  }

  destroy() {
    this.runSeq++;
    this.finished = true;
    this.uploadJsonB64 = "";
    this.clearTimers();
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy();
      } catch (_) {}
    }
    this.win = null;
  }

  resetState(id, fy, mon, upload) {
    this.runSeq++;
    this.reqId = String(id || "");
    this.fyLabel = String(fy || "").trim();
    let m = String(mon || "").trim().toUpperCase();
    const cut = m.indexOf("(");
    if (cut > 0) m = m.slice(0, cut).trim();
    this.monFull = m;
    this.monShort = m.length >= 3 ? m.slice(0, 3) : m;
    this.ticks = 0;
    this.clicked = false;
    this.finished = false;
    this.clearingDom = false;
    this.retriedDirect = false;
    this.netRetried = false;
    this.uploadMode = !!upload;
    this.uploadFileName = "GSTR1.json";
    this.uploadJsonB64 = "";
    this.readingBlob = false;
    this.lastToken = "";
    this.lastDiag = null;
    this.clearTimers();
  }

  start(id, fy, mon) {
    if (this.isBusy()) {
      setImmediate(() => {
        if (this.onPayload) {
          this.onPayload(id, this.err("busy", `Tab ${this.slot + 1} par fetch pehle se chal raha hai.`));
        }
      });
      return;
    }
    this.resetState(id, fy, mon, false);
    this._stage = "load";
    this.ensureWindow();
    this.loadFreshDashboard();
    this.scheduleTimeout();
  }

  startUploadGstr1(id, fy, mon, fileName, jsonBase64) {
    if (this.isBusy()) {
      setImmediate(() => {
        if (this.onPayload) {
          this.onPayload(id, this.err("busy", `Tab ${this.slot + 1} par kaam pehle se chal raha hai.`));
        }
      });
      return;
    }
    const trimmed = String(jsonBase64 || "").trim();
    if (!trimmed) {
      setImmediate(() => {
        if (this.onPayload) {
          this.onPayload(id, this.err("bad_json", "GSTR-1 JSON content missing hai."));
        }
      });
      return;
    }
    this.resetState(id, fy, mon, true);
    this.uploadFileName = sanitizeJsonName(fileName);
    this.uploadJsonB64 = trimmed;
    this._stage = "upload_load";
    this.ensureWindow();
    this.loadFreshDashboard();
    this.scheduleTimeout();
  }

  loadFreshDashboard() {
    const seq = this.runSeq;
    this.clearingDom = true;
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.webContents.stop();
      } catch (_) {}
      this.win.loadURL("about:blank").catch(() => {});
    }
    setTimeout(() => {
      if (this.finished || this.runSeq !== seq || !this.win || this.win.isDestroyed()) return;
      this.clearingDom = false;
      this.win.loadURL(AUTH_DASHBOARD).catch(() => {});
    }, 80);
  }

  ensureWindow() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const sess = session.fromPartition(this.partition);
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 860,
      webPreferences: {
        partition: this.partition,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });
    win.webContents.setUserAgent(DESKTOP_UA);
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (!this.finished && url) {
        if (url.startsWith("blob:")) {
          this.startBlobCapture();
        } else if (url.startsWith("http://") || url.startsWith("https://")) {
          win.loadURL(url).catch(() => {});
        }
      }
      return { action: "deny" };
    });

    win.webContents.on("did-finish-load", () => {
      if (this.finished || this.clearingDom) return;
      const urlStr = String(win.webContents.getURL() || "").toLowerCase();
      if (!urlStr || urlStr === "about:blank") return;
      this.injectBlobShim(win);
      this.scheduleTick(900);
    });

    win.webContents.on("did-fail-load", (_ev, code, desc, _url, isMainFrame) => {
      if (!isMainFrame || code === -3 || this.clearingDom || this.finished) return;
      const seq = this.runSeq;
      if (!this.netRetried) {
        this.netRetried = true;
        setTimeout(() => {
          if (this.finished || this.runSeq !== seq || !this.win || this.win.isDestroyed()) return;
          this.win.loadURL(AUTH_DASHBOARD).catch(() => {});
        }, 2500);
        return;
      }
      this.deliver(
        this.reqId,
        this.err("network", `PC mode: portal ka server hi nahi mila (${code} ${desc}). Internet/DNS check karein.${this.diagText()}`)
      );
    });

    if (!this.dlHooked) {
      this.dlHooked = true;
      sess.on("will-download", (_event, item, wc) => {
        if (!this.win || this.win.isDestroyed() || wc.id !== this.win.webContents.id) return;
        if (this.finished || this.uploadMode) {
          try {
            item.cancel();
          } catch (_) {}
          return;
        }
        const seq = this.runSeq;
        this._stage = "download";
        const fname = String(item.getFilename() || "gstr2b.zip").replace(/[\\/:*?"<>|]/g, "_");
        const dest = path.join(os.tmpdir(), `cg_dl_s${this.slot}_${Date.now()}_${fname}`);
        try {
          item.setSavePath(dest);
        } catch (_) {}
        item.once("done", (_e, state) => {
          try {
            if (this.finished || this.runSeq !== seq) return;
            if (state !== "completed") {
              this.deliver(this.reqId, this.err("download_failed", `PC mode: download fail (${state}). Dobara try karein.`));
              return;
            }
            const bytes = fs.readFileSync(dest);
            this.handleBytes(bytes);
          } catch (err) {
            if (!this.finished && this.runSeq === seq) {
              this.deliver(this.reqId, this.err("download_failed", `PC mode: downloaded file read nahi ho payi (${err.message}).`));
            }
          } finally {
            try {
              if (fs.existsSync(dest)) fs.unlinkSync(dest);
            } catch (_) {}
          }
        });
      });
    }

    this.win = win;
    return win;
  }

  injectBlobShim(win) {
    const shim = `(function(){try{
      if(window.__cgBlobShim)return;window.__cgBlobShim=1;
      if(typeof window.__cgBlobB64!=='string')window.__cgBlobB64='';
      var map={};var origCreate=URL.createObjectURL;
      URL.createObjectURL=function(b){var u=origCreate.call(URL,b);
      try{if(b&&b.size){map[u]=b;var fr=new FileReader();
      fr.onload=function(){window.__cgBlobB64=String(fr.result||'').split(',')[1]||'';};
      fr.readAsDataURL(b);}}catch(e){}return u;};
      var origClick=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){try{
      var h=this.getAttribute('href')||'';
      if(h.indexOf('blob:')===0){
        if(map[h]){var fr=new FileReader();fr.onload=function(){window.__cgBlobB64=String(fr.result||'').split(',')[1]||'';};fr.readAsDataURL(map[h]);}
        else if(window.fetch){fetch(h).then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();fr.onload=function(){window.__cgBlobB64=String(fr.result||'').split(',')[1]||'';};fr.readAsDataURL(b);}).catch(function(){});}
      }}catch(e){}return origClick.call(this);};
    }catch(e){}})()`;
    win.webContents.executeJavaScript(shim, true).catch(() => {});
  }

  startBlobCapture() {
    if (this.finished || this.readingBlob) return;
    this.readingBlob = true;
    this._stage = "download";
    this.readBlobChunk(0, "", 0, this.runSeq);
  }

  readBlobChunk(offset, acc, retries, seq) {
    if (this.finished || this.runSeq !== seq || !this.win || this.win.isDestroyed()) return;
    const ch = 200000;
    const js = `(function(){try{var s=window.__cgBlobB64||'';return s.slice(${offset},${offset + ch});}catch(e){return '';}})()`;
    this.win.webContents
      .executeJavaScript(js, true)
      .then((val) => {
        if (this.finished || this.runSeq !== seq) return;
        const chunk = typeof val === "string" ? val : "";
        if (!chunk) {
          if (acc.length > 100) {
            this.handleBytes(Buffer.from(acc, "base64"));
          } else if (offset === 0 && retries < 15) {
            setTimeout(() => this.readBlobChunk(0, acc, retries + 1, seq), 1000);
          } else {
            this.readingBlob = false;
            this.deliver(this.reqId, this.err("download_failed", "PC mode: portal blob download data padh nahi paye. Dobara try karein."));
          }
          return;
        }
        const nextAcc = acc + chunk;
        if (chunk.length < ch) {
          this.handleBytes(Buffer.from(nextAcc, "base64"));
        } else {
          this.readBlobChunk(offset + ch, nextAcc, retries, seq);
        }
      })
      .catch(() => {
        this.readingBlob = false;
      });
  }

  checkInlineBlobIfReady() {
    if (this.finished || this.uploadMode || this.readingBlob || !this.win || this.win.isDestroyed()) return;
    const seq = this.runSeq;
    this.win.webContents
      .executeJavaScript("(function(){try{var s=window.__cgBlobB64||'';if(s.length<60)return false;var h=atob(s.slice(0,60)).replace(/^\\xEF\\xBB\\xBF/,'').trim();return h.startsWith('PK')||h.startsWith('{')||h.startsWith('[');}catch(e){return false;}})()", true)
      .then((ready) => {
        if (this.finished || this.runSeq !== seq || this.readingBlob) return;
        if (ready === true) this.startBlobCapture();
      })
      .catch(() => {});
  }

  clearTimers() {
    if (this.tickTimer) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer);
      this.timeoutTimer = null;
    }
  }

  scheduleTick(delayMs) {
    if (this.tickTimer) clearTimeout(this.tickTimer);
    const seq = this.runSeq;
    this.tickTimer = setTimeout(() => {
      if (this.finished || this.runSeq !== seq) return;
      this.runTick();
    }, delayMs);
  }

  scheduleTimeout() {
    if (this.timeoutTimer) clearTimeout(this.timeoutTimer);
    const seq = this.runSeq;
    this.timeoutTimer = setTimeout(() => {
      if (this.finished || this.runSeq !== seq) return;
      if (this.uploadMode) {
        if (this.clicked) {
          this.deliver(
            this.reqId,
            this.err("upload_timeout", "PC mode: GSTR-1 JSON bhej di gayi par portal ka jawab nahi aaya. Portal par status check karein.")
          );
        } else {
          this.deliver(
            this.reqId,
            this.err("timeout", `PC mode: GSTR-1 upload page nahi khula (${Math.round(HARD_TIMEOUT_MS / 1000)}s)${this.diagText()}.`)
          );
        }
      } else if (this.clicked) {
        this.deliver(this.reqId, this.err("download_timeout", "PC mode: download shuru hui par file nahi aayi. Dobara try karein."));
      } else {
        this.deliver(
          this.reqId,
          this.err("timeout", `PC mode: portal ne ${Math.round(HARD_TIMEOUT_MS / 1000)}s me page nahi diya${this.diagText()}.`)
        );
      }
    }, HARD_TIMEOUT_MS);
  }

  runTick() {
    if (this.finished || !this.win || this.win.isDestroyed()) return;
    const seq = this.runSeq;
    this.ticks++;
    const script = this.uploadMode ? this.buildUploadTickScript() : this.buildTickScript();
    this.win.webContents
      .executeJavaScript(script, true)
      .then((val) => {
        if (this.finished || this.runSeq !== seq) return;
        const raw = typeof val === "string" ? val : "";
        let parsed = null;
        let tok = raw;
        try {
          parsed = JSON.parse(raw);
          tok = String((parsed && parsed.t) || "");
          if (parsed && (parsed.u || parsed.b)) this.lastDiag = parsed;
        } catch (_) {
          tok = raw.replace(/"/g, "").trim();
        }
        this.lastToken = tok;
        this._stage = (this.uploadMode ? "up:" : "poll:") + tok;

        if (tok.startsWith("ERR:")) {
          this.deliver(this.reqId, this.err("script_error", `PC mode: portal page par script error (${tok.slice(4)})${this.diagText()}`));
          return;
        }
        if (tok === "LOGIN") {
          this.deliver(this.reqId, this.err("login_required", "Is client ka GST portal login expire ho gaya — dobara try karein."));
          return;
        }
        if (tok === "UP_ERR") {
          const msg = (parsed && parsed.msg) || "";
          this.deliver(this.reqId, this.err("upload_failed", `Portal ne GSTR-1 upload me error diya: ${msg || "Upload reject hua"}`));
          return;
        }
        if (tok === "UP_OK") {
          const verified = !!(parsed && parsed.verified);
          const alertText = String((parsed && parsed.msg) || "");
          const rowArr = (parsed && Array.isArray(parsed.row) && parsed.row) || [];
          this.deliver(
            this.reqId,
            JSON.stringify({
              ok: true,
              source: "phone",
              uploaded: true,
              verified,
              message: verified
                ? "GSTR-1 JSON PC se portal par upload ho gayi (portal ne confirm kiya). Ab portal par summary check karke Submit & File (EVC/DSC) karein."
                : "⚠️ GSTR-1 JSON portal ko bhej di gayi, par portal ki taraf se confirmation message padh nahi paya. Portal par upload status zaroor check karein.",
              portalStatus: { alertText, latestRow: rowArr }
            })
          );
          return;
        }
        if (tok === "UPLOADED_FILE") {
          this.clicked = true;
        }
        if (tok === "NOTGEN") {
          this.deliver(
            this.reqId,
            JSON.stringify({
              ok: true,
              source: "phone",
              notGenerated2b: true,
              gstr2b: { summary: null },
              warnings: ["GSTR-2B not generated this month"]
            })
          );
          return;
        }
        if (tok === "CLICKED") {
          this.clicked = true;
          this.checkInlineBlobIfReady();
        } else if (this.clicked && !this.uploadMode) {
          this.checkInlineBlobIfReady();
        }
        if (tok === "NONE" && this.ticks === 6 && !this.retriedDirect && !this.fyLabel.startsWith("TCS|")) {
          this.retriedDirect = true;
          this.win.loadURL(AUTH_DASHBOARD).catch(() => {});
        }
        if (this.ticks >= 60) {
          this.deliver(this.reqId, this.err("timeout", `PC mode: portal ne jawab nahi diya (aakhri: ${this.lastToken})${this.diagText()}`));
          return;
        }
        this.scheduleTick(TICK_MS);
      })
      .catch(() => {
        if (this.finished || this.runSeq !== seq) return;
        this.scheduleTick(TICK_MS);
      });
  }

  handleBytes(bytes) {
    if (this.finished) return;
    try {
      if (!this.fyLabel.startsWith('TCS|') && bytes[0] === 80 && bytes[1] === 75) {
        this.deliver(this.reqId, JSON.stringify({ok:true, source:'phone', warnings:[],
          gstr2b:{zipBase64:bytes.toString('base64'), bytes:bytes.length}}));
        return;
      }
      const json = extractJson(bytes);
      if (!json || json.length < 40) {
        this.deliver(this.reqId, this.err("bad_file", "PC mode: download me valid JSON nahi mila."));
        return;
      }
      const buf = Buffer.from(json, "utf8");
      this.deliver(
        this.reqId,
        JSON.stringify({
          ok: true,
          source: "phone",
          gstr2b: {
            jsonBase64: buf.toString("base64"),
            fileName: `GSTR2B_${gstin}_${rtnprd}.json`,
            bytes: buf.length
          },
          warnings: []
        })
      );
    } catch (e) {
      this.deliver(this.reqId, this.err("parse_failed", `PC mode: JSON khol nahi paye (${e && e.message ? e.message : e}).`));
    }
  }

  buildUploadTickScript() {
    return `(function(){
    var out=function(t,extra){var b='';try{b=String((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').trim().slice(0,140);}catch(x){}
    var o={t:t,u:String(location.href||'').slice(0,120),b:b};if(extra)for(var k in extra)o[k]=extra[k];return JSON.stringify(o);};
    var vis=function(e){return !!(e&&e.offsetParent!==null);},
    flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};
    try{var FY=${JSON.stringify(this.fyLabel)},MONF=${JSON.stringify(this.monFull)},MONS=${JSON.stringify(this.monShort)},FNAME=${JSON.stringify(this.uploadFileName)},B64=${JSON.stringify(this.uploadJsonB64)};
    var href=String(location.href||'').toLowerCase(),W=window,D=document,Q=(s,r)=>[...(r||D).querySelectorAll(s)],
    F=flat,V=vis,O=out,cl=e=>(e.click(),O('OPENING')),fv=(a,r)=>a.find(e=>V(e)&&r.test(F(e))),sv;
    if(href.indexOf('gst.gov.in')<0)return O('WAIT');
    if(href.includes('/login')||D.querySelector('[type=password]'))return O('LOGIN');
    var B=F(D.body);
    if(/access.?denied/i.test(href+B))return !W.__cA?(W.__cA=1,location.href='https://services.gst.gov.in/services/auth/dashboard',O('OPENING')):O('LOGIN');
    Q('.modal button').forEach(b=>V(b)&&/REMIND|SKIP|CLOSE/i.test(F(b))&&b.click());
    var fi=D.querySelector('input[type="file"]');
    if(fi && (W.__cgUpPo || /gstr-?1\\b/i.test(href) || (/gstr-?1\\b/i.test(B) && !/gstr-?1a\\b/i.test(B))) && !/gstr-?1a\\b/i.test(href)){
      var readAlerts=()=>Q('.alert-success,.alert-info,.alert-danger,.err,.text-danger,.alert-warning').filter(V).map(F).filter(Boolean);
      if(!W.__cgUpSent){
        var tr0=D.querySelector('table tbody tr');W.__cgUpPrevRow=tr0?F(tr0):'';W.__cgUpPrevAlerts=readAlerts();
        var bin=atob(B64),bytes=new Uint8Array(bin.length);
        for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
        var file=new File([bytes],FNAME,{type:'application/json'});
        var dt=new DataTransfer();dt.items.add(file);fi.files=dt.files;
        fi.dispatchEvent(new Event('input',{bubbles:true}));
        fi.dispatchEvent(new Event('change',{bubbles:true}));
        try{if(W.angular&&W.angular.element){var sc=W.angular.element(fi).scope&&W.angular.element(fi).scope();if(sc&&sc.$applyAsync)sc.$applyAsync();}}catch(_){}
        W.__cgUpSent=1;W.__cgUpTicks=0;return O('UPLOADED_FILE');
      }
      W.__cgUpTicks=(W.__cgUpTicks||0)+1;
      if(W.__cgUpTicks<2)return O('UP_WAIT');
      var alerts=readAlerts().filter(a=>!W.__cgUpPrevAlerts.includes(a));
      var alertText=alerts.join(' | ');
      var tr=D.querySelector('table tbody tr');
      var rowArr=tr?[...tr.querySelectorAll('td')].map(F):[];
      var rowStr=tr?F(tr):'';
      if(rowStr===W.__cgUpPrevRow){rowStr='';rowArr=[];}
      var comb=alertText+' '+rowStr;
      var ERR_RE=/\\b(errors?|failed|invalid|unable|reject(?:ed)?|corrupt|mismatch|unsuccessful|not\\s+(?:valid|uploaded|processed|accepted|successful)|already\\s+filed|cannot\\s+be\\s+uploaded|something\\s+went\\s+wrong)\\b/i;
      var OK_RE=/\\b(success(?:ful(?:ly)?)?|uploaded|processed|accepted)\\b/i;
      if(ERR_RE.test(comb))return O('UP_ERR',{msg:comb.trim(),row:rowArr});
      if(OK_RE.test(comb)&&!/\\b(in\\s+progress|pending|queued|processing)\\b/i.test(comb))return O('UP_OK',{verified:true,msg:alertText,row:rowArr});
      if(W.__cgUpTicks>=8)return O('UP_OK',{verified:false,msg:alertText,row:rowArr});
      return O('UP_WAIT');
    }
    var bs=Q('button,a'),al=Q('a,button,span,li');
    var P=ss=>{if(!ss.length)return '';var ch=0,qn=('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9|0)+1,
    qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>2?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):0;
    ss.forEach(sl=>{var ops=sl.options,at=F(sl).toUpperCase(),iF=/20\\d{2}/.test(at),iQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
    for(var o=0;o<ops.length;o++){var ot=ops[o].text.toUpperCase().trim();if(/^$|SELECT/.test(ot))continue;
    if((iF&&ot.includes(FY))||(iQ&&qn&&(ot.includes('QUARTER '+qn)||qR[qn].test(ot)))||(!iF&&!iQ&&(ot.includes(MONF)||(mR&&mR.test(ot))))){
    if(sl.selectedIndex-o)sl.selectedIndex=o,sl.dispatchEvent(new Event('change',{bubbles:1})),ch=1;break;}}});
    if(ch){W.__cgUpSearched=0;return O('SETTING');}
    if(!W.__cgUpSearched){sv=fv(bs,/^SEARCH$/i);if(sv){W.__cgUpSearched=1;sv.click();return O('SEARCHED');}}
    return '';};
    if(href.includes('/returns')){
      if(sv=P(Q('select')))return sv;
      if(W.__cgUpSearched){
        for(var b of bs){if(!V(b))continue;var t=F(b);
          if(/PREPARE\\s+OFFLINE/i.test(t)){
            for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){
              var pt=F(p);if(pt.length>1200||/GSTR-?(?!1\\b)\\d/i.test(pt))break;
              if(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt))return !W.__cgUpPo?(W.__cgUpPo=1,b.click(),O('OPENING')):O('DASH');
            }
          }
        }
        var cards=Q('.card,.panel,.box,div').filter(e=>V(e)&&/GSTR-?1(?!A)\\b/i.test(F(e))&&!/GSTR-?1A/i.test(F(e))&&F(e).length<450);
        if(cards.some(e=>/\\bFILED\\b/i.test(F(e))&&!/PREPARE\\s+OFFLINE/i.test(F(e))))return O('UP_ERR',{msg:'Selected period ka GSTR-1 pehle se Filed hai.',row:[]});
      }
      return O('DASH');
    }
    if(sv=D.querySelector('a[href*="/returns/auth/dash"]'))return cl(sv);
    return (sv=fv(al,/^RETURNS? DASHBOARD$/i)||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');
    }catch(e){return O('ERR:'+e);}})()`;
  }

  buildTickScript() {
    return `(function(){
    var out=function(t){var b='';try{b=String((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').trim().slice(0,120);}catch(x){}
    return JSON.stringify({t:t,u:String(location.href||'').slice(0,120),b:b});};
    var vis=function(e){return !!(e&&e.offsetParent!==null);},
    flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();},
    sendJ=function(o){if(window.__cTD)return out('CLICKED');window.__cTD=1;o.p='0'.repeat(120);
    var j=JSON.stringify(o);window.__cgBlobB64=btoa(unescape(encodeURIComponent(j)));
    location.href=URL.createObjectURL(new Blob([j],{type:'application/octet-stream'}));return out('CLICKED');};
    try{var FY=${JSON.stringify(this.fyLabel)},MONF=${JSON.stringify(this.monFull)},MONS=${JSON.stringify(this.monShort)};
    var href=String(location.href||'').toLowerCase(),W=window,D=document,Q=(s,r)=>[...(r||D).querySelectorAll(s)],
    F=flat,V=vis,O=out,cl=e=>(e.click(),O('OPENING')),fv=(a,r)=>a.find(e=>V(e)&&r.test(F(e))),sv;
    if(href.indexOf('gst.gov.in')<0)return O('WAIT');
    if(href.includes('/login')||D.querySelector('[type=password]'))return O('LOGIN');
    var B=F(D.body);
    if(/access.?denied/i.test(href+B))return !W.__cA?(W.__cA=1,location.href='https://services.gst.gov.in/services/auth/dashboard',O('OPENING')):O('LOGIN');
    Q('.modal button').forEach(b=>V(b)&&/REMIND|SKIP|CLOSE/i.test(F(b))&&b.click());
    var bs=Q('button,a'),al=Q('a,button,span,li');
    var P=(ss,checkOnly)=>{if(!ss.length)return '';var ch=0,qn=('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9|0)+1,
    qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>2?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):0;
    ss.forEach(sl=>{var ops=sl.options,at=F(sl).toUpperCase(),iF=/20\\d{2}/.test(at),iQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
    for(var o=0;o<ops.length;o++){var ot=ops[o].text.toUpperCase().trim();if(/^$|SELECT/.test(ot))continue;
    if((iF&&ot.includes(FY))||(iQ&&qn&&(ot.includes('QUARTER '+qn)||qR[qn].test(ot)))||(!iF&&!iQ&&(ot.includes(MONF)||(mR&&mR.test(ot))))){
    if(sl.selectedIndex-o)sl.selectedIndex=o,sl.dispatchEvent(new Event('change',{bubbles:1})),ch=1;break;}}});
    return ch?O('SETTING'):checkOnly?'':(sv=fv(bs,/^SEARCH$/i))?(sv.click(),O('SEARCHED')):O('DASH');};
    if(FY.startsWith('TCS|')){FY=FY.slice(4);
    var si=B.search(/TCS Credit Received - Summary/i),sb2=si<0?'':B.slice(si,si+1500),
    hG=/\\d{2}[A-Z]{5}\\d{4}[A-Z]\\w{3}/i.test(sb2);
    if(si>=0){
    if(!hG&&(W.__w=(W.__w||0)+1)<5&&!/no record/i.test(sb2))return O('DASH');
    return sendJ({__cgTcs:1,b:sb2,context:B.slice(Math.max(0,si-500),si+1500),tables:Q('table').filter(V).map(t=>({
    head:Q('thead tr',t).filter(V).map(r=>[...r.cells].map(c=>({t:F(c),cs:c.colSpan||1,rs:c.rowSpan||1}))),
    body:Q('tbody tr',t).filter(V).map(r=>[...r.cells].map(F))}))});}
    var cr;if(sv=Q('div,span,p,h2,h3,h4,h5,a,button,li').find(e=>{if(V(e)&&/^TCS credit received$/i.test(F(e)))
    for(var t,p=e,k=0;p&&k<5;p=p.parentNode,k++)if((t=F(p)).length<500&&/records/i.test(t)&&!/amend/i.test(t))return cr=p;})){
    var m=(W.__m=(W.__m||0)+1)%3;
    return cl(m==1?sv:m==2?cr:Q('*',cr).find(x=>/records/i.test(F(x))&&!x.children.length)||cr);}
    if(/tdstcs|TDS and TCS/i.test(href+B)){if(sv=fv(bs,/PREPARE ONLINE|^VIEW\\b/i))return cl(sv);if(sv=P(Q('select')))return sv;}
    return (sv=Q('a').find(a=>/TDS and TCS|tdstcs/i.test(F(a)+a.href))||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');}
    var norm2b=s=>s.replace(/GSTR[\\s‐‑–-]*(\\d)/gi,'GSTR-$1'),body2b=norm2b(B);
    var offline2b=/^https:\\/\\/gstr2b\\.gst\\.gov\\.in\\//i.test(href)||/offline download for GSTR-2B/i.test(body2b);
    var dashboard=href.includes('/returns')&&fv(bs,/^SEARCH$/i),sels=Q('select');
    var usable=e=>V(e)&&!e.disabled&&!(e.getAttribute&&e.getAttribute('aria-disabled')==='true');
    if(W.__cG||offline2b){
      var file=bs.find(e=>usable(e)&&/^(?:FILE\\s*1|CLICK HERE TO DOWNLOAD(?: JSON(?: FILE)?)?|DOWNLOAD JSON(?: FILE)?)$/i.test(F(e)));
      if(file&&!W.__cgFile1){W.__cgFile1=1;file.click();return O('CLICKED');}
      if(W.__cgFile1)return O('DASH');
    }
    var gen=false;
    for(var b of bs){if(!V(b))continue;var t=F(b);
      if(/GENERATE JSON FILE TO DOWNLOAD|^GENERATE JSON(?: FILE)?(?: TO DOWNLOAD)?$/i.test(t)){
        gen=true;
        if(!W.__cG&&usable(b)){W.__cG=1;b.click();return O('CLICKED');}
        continue;
      }
      if(!usable(b)||!/DOWNLOAD/i.test(t)||/EXCEL|PDF|GENERATE/i.test(t))continue;
      for(var p=b.parentNode,h=0;p&&h<5;p=p.parentNode,h++){
        var pt=norm2b(F(p)),first=pt.match(/GSTR-\\d+[A-Z]*/i);
        if(!first)continue;
        if(!/^GSTR-2B$/i.test(first[0])||/GSTR-(?:2A|3B)\\b/i.test(pt))break;
        if(dashboard&&sels.length){
          if(sv=P(sels,true)){W.__cgPeriodChanged=1;return sv;}
          if(W.__cgPeriodChanged){W.__cgPeriodChanged=0;return P(sels);}
        }
        if(offline2b)W.__cgFile1=1;
        else W.__cgCard=Date.now();
        b.click();return O('CLICKED');
      }
    }
    if(offline2b||W.__cG){
      var unavailable=/no records? (?:for|to generate) GSTR-2B\\b|GSTR-2B (?:could not be|has not been) generated\\b|GSTR-2B (?:for (?:the )?current return period )?is not generated by (?:the )?system/i;
      var banner=Q('.alert-danger,.alert-error,[role=alert],.error-message').some(e=>V(e)&&unavailable.test(norm2b(F(e))));
      var direct=/^Error\\s*[!:.-]?\\s*(?:Either there (?:is|are) |There (?:is|are) )?(?:GSTR-2B|no records? (?:for|to generate) GSTR-2B)/i.test(body2b)&&unavailable.test(body2b.slice(0,240));
      W.__cgNo2b=(banner||direct)?(W.__cgNo2b||0)+1:0;
      if(W.__cgNo2b>=3)return O('NOTGEN');
      if(gen||W.__cG||W.__cgNo2b||/offline download for GSTR-2B/i.test(body2b))return O('DASH');
    }
    if(href.includes('/returns')&&(sv=P(Q('select'))))return sv;
    if(sv=D.querySelector('a[href*="/returns/auth/dash"]'))return cl(sv);
    return (sv=fv(al,/^RETURNS? DASHBOARD$/i)||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');
    }catch(e){return O('ERR:'+e);}})()`;
  }

  diagText() {
    if (!this.lastDiag) return "";
    let out = "";
    if (this.lastDiag.u) out += " | page: " + this.lastDiag.u;
    if (this.lastDiag.b) out += " | text: " + this.lastDiag.b;
    return out.slice(0, 280);
  }

  err(code, message) {
    return JSON.stringify({ ok: false, source: "phone", code, error: message });
  }

  deliver(id, payload) {
    if (this.finished) return;
    this.finished = true;
    this.uploadJsonB64 = "";
    this.clearTimers();
    const rid = id || this.reqId || "";
    if (this.onPayload) this.onPayload(rid, payload);
  }
}

module.exports = { DesktopFetch };
