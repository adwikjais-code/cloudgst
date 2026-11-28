"use strict";

const { BrowserWindow, session } = require("electron");

const LOGIN_URL = "https://services.gst.gov.in/services/login";
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function partitionForSlot(slot) {
  return "gst_slot_" + Math.max(0, Number(slot) || 0);
}

class DesktopLogin {
  constructor(slot, onPayload) {
    this.slot = Math.max(0, Number(slot) || 0);
    this.partition = partitionForSlot(this.slot);
    this.onPayload = onPayload;
    this.win = null;
    this.reqId = "";
    this.username = "";
    this.password = "";
    this.captchaSrc = "";
    this.tries = 0;
    this.clicks = 0;
    this.phase = 0; // 0=idle, 1=findCaptcha, 2=afterSubmit
    this.finished = false;
    this.awaitingUserInput = false;
    this.wrongCapPending = false;
    this.runSeq = 0;
    this.tickTimer = null;
    this.timeoutTimer = null;
    this._stage = "idle";
  }

  stage() {
    return this._stage || "idle";
  }

  isBusy() {
    return !this.finished && !this.awaitingUserInput && this.win !== null && !this.win.isDestroyed() && this.phase !== 0;
  }

  cancel() {
    this.runSeq++;
    this.finished = true;
    this.awaitingUserInput = false;
    this.wrongCapPending = false;
    this.phase = 0;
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
    this.clearTimers();
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.destroy();
      } catch (_) {}
    }
    this.win = null;
  }

  ensureWindow() {
    if (this.win && !this.win.isDestroyed()) return this.win;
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
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("did-finish-load", () => {
      if (this.finished || this.awaitingUserInput || this._stage === "clear-session") return;
      const urlStr = String(win.webContents.getURL() || "").toLowerCase();
      if (!urlStr || urlStr === "about:blank") return;
      this.scheduleTick(900);
    });
    win.webContents.on("did-fail-load", (_ev, code, desc, _url, isMainFrame) => {
      if (!isMainFrame || code === -3 || this._stage === "clear-session" || this.finished) return;
      this.deliver(this.err("network", `Portal page load nahi hua (${code} ${desc}). Internet/DNS check karein.`));
    });
    this.win = win;
    return win;
  }

  start(id, user, pass) {
    const seq = ++this.runSeq;
    this._stage = "start";
    this.reqId = String(id || "");
    this.username = String(user || "").trim();
    this.password = String(pass || "");
    this.finished = false;
    this.awaitingUserInput = false;
    this.wrongCapPending = false;
    this.tries = 0;
    this.clicks = 0;
    this.captchaSrc = "";
    this.phase = 1;
    this.clearTimers();
    const win = this.ensureWindow();
    const sess = session.fromPartition(this.partition);

    this._stage = "clear-session";
    try {
      win.webContents.stop();
    } catch (_) {}
    win.loadURL("about:blank").catch(() => {});

    sess
      .clearStorageData()
      .catch(() => {})
      .finally(() => {
        if (this.finished || this.runSeq !== seq || !this.win || this.win.isDestroyed()) return;
        this._stage = "load:login";
        this.win.loadURL(LOGIN_URL).catch(() => {});
        this.scheduleTick(1400);
      });

    this.scheduleTimeout(150000);
  }

  submitCaptcha(captcha) {
    this._stage = "submit-captcha";
    if (!this.win || this.win.isDestroyed() || this.finished) return;
    this.awaitingUserInput = false;
    this.wrongCapPending = false;
    this.phase = 2;
    this.tries = 0;
    this.clearTimers();
    this.scheduleTimeout(150000);

    const js = `(function(){try{
      function set(el,v){if(!el)return false;try{var d=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value');d.set.call(el,v);}catch(e){el.value=v;}
      el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}));return true;}
      function byId(ids){for(var i=0;i<ids.length;i++){var e=document.getElementById(ids[i]);if(e)return e;}return null;}
      var u=byId(['username','user_name','userid','login_name','userId'])||document.querySelector('input[name*=user i],input[id*=user i]');
      var p=byId(['user_pass','password','pwd','userPassword_u'])||document.querySelector('input[type=password]');
      var cp=byId(['captcha','captcha_code','captchacode','imgCaptchaText','captchaText'])||document.querySelector('input[name*=captcha i],input[id*=captcha i]');
      set(u,${JSON.stringify(this.username)});set(p,${JSON.stringify(this.password)});set(cp,${JSON.stringify(String(captcha || ""))});
      var btns=(p&&p.form?p.form:document).querySelectorAll('button[type=submit],input[type=submit]');
      for(var i=0;i<btns.length;i++){if(/LOGIN|SIGN/i.test(btns[i].innerText||btns[i].value||'')){btns[i].click();return 'OK';}}
      if(btns[0]){btns[0].click();return 'OK';}
      var allBtns=[].slice.call(document.querySelectorAll('button,input[type=submit],a.btn'));
      for(var j=0;j<allBtns.length;j++){if(/LOGIN|SIGN IN/i.test(allBtns[j].innerText||allBtns[j].value||'')){allBtns[j].click();return 'CLICKED';}}
      var f=p&&p.form;if(f&&f.submit){f.submit();return 'SUBMITTED';}
      return 'NOTFOUND';
    }catch(e){return 'ERR';}})()`;

    const seq = this.runSeq;
    this.win.webContents
      .executeJavaScript(js, true)
      .catch(() => {})
      .finally(() => {
        if (this.finished || this.runSeq !== seq || this.awaitingUserInput) return;
        this.phase = 2;
        this.tries = 0;
        this.scheduleTick(2200);
      });
  }

  submitOtp(otp) {
    this._stage = "submit-otp";
    if (!this.win || this.win.isDestroyed() || this.finished) return;
    this.awaitingUserInput = false;
    this.phase = 2;
    this.tries = 0;
    this.clearTimers();
    this.scheduleTimeout(150000);

    const qOtp = JSON.stringify(String(otp || ""));
    const js = `(function(){try{
      var el=document.querySelector('input[name*=otp i],input[id*=otp i],input[type=tel]')||document.querySelector('input[placeholder*=OTP i]');
      if(!el)return 'NOFIELD';
      try{var d=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value');d.set.call(el,${qOtp});}catch(e){el.value=${qOtp};}
      el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
      var btns=[].slice.call(document.querySelectorAll('button,input[type=submit]'));
      for(var i=0;i<btns.length;i++){var t=((btns[i].innerText||btns[i].value||'')+'').toUpperCase();if(t.indexOf('VERIFY')>=0||t.indexOf('SUBMIT')>=0||t.indexOf('CONTINUE')>=0){btns[i].click();return 'CLICKED';}}
      var f=el.form;if(f&&f.submit){f.submit();return 'SUBMITTED';}return 'NOTFOUND';
    }catch(e){return 'ERR';}})()`;

    const seq = this.runSeq;
    this.win.webContents
      .executeJavaScript(js, true)
      .catch(() => {})
      .finally(() => {
        if (this.finished || this.runSeq !== seq || this.awaitingUserInput) return;
        this.tries = 0;
        this.scheduleTick(2400);
      });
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

  scheduleTimeout(ms) {
    if (this.timeoutTimer) clearTimeout(this.timeoutTimer);
    const seq = this.runSeq;
    this.timeoutTimer = setTimeout(() => {
      if (this.finished || this.runSeq !== seq) return;
      this.deliver(this.err("timeout", `PC login (Tab ${this.slot + 1}): portal ne ${Math.round(ms / 1000)}s me jawab nahi diya. Dobara try karein.`));
    }, ms);
  }

  runTick() {
    if (this.finished || !this.win || this.win.isDestroyed()) return;
    const seq = this.runSeq;
    this.tries++;
    const js = this.phase === 1 ? this.buildFindCaptchaScript() : this.buildAfterSubmitScript();
    this.win.webContents
      .executeJavaScript(js, true)
      .then((rawVal) => {
        if (this.finished || this.runSeq !== seq) return;
        const raw = typeof rawVal === "string" ? rawVal : "";
        let d = null;
        try {
          d = JSON.parse(raw);
        } catch (_) {}
        const t = (d && d.t) || "";
        this._stage = "poll:" + (t || "wait");

        if (t === "CLICKLOGIN") {
          if (this.clicks < 2) {
            this.clicks++;
            this._stage = "click-login";
            this.scheduleTick(2500);
          } else if (this.tries >= 25) {
            this.deliver(this.err("login_timeout", "Portal login form nahi khula — dobara try karein."));
          } else {
            this.scheduleTick(1800);
          }
          return;
        }
        if (t === "CAPWAIT") {
          if (this.tries >= 18) {
            this.deliver(this.err("captcha_missing", "Login page par captcha image load nahi hui — dobara Re-Fetch dabayein."));
          } else {
            this.scheduleTick(1400);
          }
          return;
        }
        if (t === "CAPTCHA") {
          this.captchaSrc = String((d && d.src) || "");
          this.grabCaptcha(seq);
          return;
        }
        if (t === "IN") {
          if (this.phase !== 2) {
            this._stage = "reset-stale-in";
            const sess = session.fromPartition(this.partition);
            sess
              .clearStorageData()
              .catch(() => {})
              .finally(() => {
                if (this.finished || this.runSeq !== seq || !this.win || this.win.isDestroyed()) return;
                this.win.loadURL(LOGIN_URL).catch(() => {});
                this.scheduleTick(1600);
              });
            return;
          }
          this.deliver(JSON.stringify({ ok: true, source: "phone", loggedIn: true }));
          return;
        }
        if (t === "OTPREQ") {
          this.emitStep(JSON.stringify({ ok: true, source: "phone", otpRequired: true }));
          return;
        }
        if (t === "WRONGCAP") {
          this.wrongCapPending = true;
          this.phase = 1;
          this.tries = 0;
          this._stage = "reload-captcha";
          this.scheduleTick(1200);
          return;
        }
        if (t === "ERRMSG") {
          this.deliver(this.err("login_failed", "Portal ne login rok diya: " + ((d && d.msg) || "ID/password check karein")));
          return;
        }
        if (this.wrongCapPending && this.tries >= 4) {
          this.wrongCapPending = false;
          this.win.loadURL(LOGIN_URL).catch(() => {});
          this.scheduleTick(1800);
          return;
        }
        if (this.tries >= 45) {
          this.deliver(this.err("login_timeout", `PC login: portal ne form/Dashboard nahi diya (aakhri: ${raw.slice(0, 140)}). Dobara try karein.`));
          return;
        }
        this.scheduleTick(1600);
      })
      .catch(() => {
        if (this.finished || this.runSeq !== seq) return;
        this.scheduleTick(1600);
      });
  }

  async grabCaptcha(seq) {
    this._stage = "captcha-image";
    const src = (this.captchaSrc || "").trim();
    if (!src) {
      this.deliver(this.err("captcha_missing", "Login page par captcha nahi mila — dobara Re-Fetch dabayein."));
      return;
    }
    if (src.startsWith("data:")) {
      this.deliverCaptchaImage(src);
      return;
    }
    const url = src.startsWith("http") ? src : "https://services.gst.gov.in" + (src.startsWith("/") ? "" : "/") + src;
    try {
      const sess = session.fromPartition(this.partition);
      const resp = await sess.fetch(url, {
        headers: {
          "User-Agent": DESKTOP_UA,
          Referer: LOGIN_URL
        }
      });
      if (this.finished || this.runSeq !== seq) return;
      if (!resp.ok) {
        this.deliver(this.err("captcha_failed", `Captcha image HTTP ${resp.status} — dobara try karein.`));
        return;
      }
      const arrBuf = await resp.arrayBuffer();
      if (this.finished || this.runSeq !== seq) return;
      const b64 = "data:image/png;base64," + Buffer.from(arrBuf).toString("base64");
      this.deliverCaptchaImage(b64);
    } catch (e) {
      if (this.finished || this.runSeq !== seq) return;
      this.deliver(this.err("captcha_failed", `Captcha image nahi aa payi (${e && e.message ? e.message : e}).`));
    }
  }

  deliverCaptchaImage(dataUrl) {
    if (this.wrongCapPending) {
      this.wrongCapPending = false;
      this.emitStep(
        JSON.stringify({
          ok: false,
          source: "phone",
          code: "captcha_wrong",
          error: "Captcha galat tha — naya captcha daalein.",
          captchaBase64: dataUrl
        })
      );
    } else {
      this.emitStep(JSON.stringify({ ok: true, source: "phone", stage: "captcha", captchaBase64: dataUrl }));
    }
  }

  buildFindCaptchaScript() {
    return `(function(){try{
      function vis(e){return !!(e&&e.offsetParent!==null);}
      var D=document,Q=function(s,r){return [].slice.call((r||D).querySelectorAll(s));},
      T=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();},
      imgToDataUrl=function(m){try{if(!m)return '';if(m.tagName==='CANVAS')return m.toDataURL('image/png');
      if(!m.complete||!m.naturalWidth)return '';var c=D.createElement('canvas');c.width=m.naturalWidth;c.height=m.naturalHeight;
      c.getContext('2d').drawImage(m,0,0);return c.toDataURL('image/png');}catch(e){return (m&&m.src&&m.complete&&m.naturalWidth)?m.src:'';}},
      F=function(e,v){try{e.focus();var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
      if(d&&d.set)d.set.call(e,v);else e.value=v;
      ['input','keyup','change','blur'].forEach(function(n){e.dispatchEvent(new Event(n,{bubbles:true}));});
      try{if(window.angular){var s=angular.element(e).scope();if(s&&s.$apply)s.$apply();}}catch(a){}}catch(x){}};
      var href=String(location.href||'').toLowerCase();
      if(href.indexOf('gst.gov.in')<0)return JSON.stringify({t:'WAIT',u:href.slice(0,90)});
      var pw=null,u=null,cf=null;
      Q('input').forEach(function(e){var g=((e.type||'')+' '+(e.id||'')+' '+(e.name||'')+' '+(e.placeholder||'')).toLowerCase();
      if(!cf&&/captcha/.test(g))cf=e;else if(!pw&&(e.type==='password'||/pass|pwd/.test(g)))pw=e;
      else if(!u&&/user|login|gstin|id/.test(g)&&(e.type||'text')!=='hidden')u=e;});
      var cs='',di=D.getElementById('imgCaptcha')||D.querySelector('img[src*=captcha i],img[id*=captcha i]');
      if(di)cs=imgToDataUrl(di);
      if(!cs){Q('img,canvas').some(function(m){var id=((m.id||'')+' '+(m.src||'')+' '+(m.className||'')).toLowerCase();
      if(m.tagName==='CANVAS'||/captcha/.test(id)){cs=imgToDataUrl(m);return !!cs;}return false;});}
      if(!cs&&cf){var bx=cf.closest&&cf.closest('div,td,li,section,form');if(bx)Q('img,canvas',bx).some(function(m){cs=imgToDataUrl(m);return !!cs;});}
      if(pw&&cs)return JSON.stringify({t:'CAPTCHA',src:cs});
      if(pw&&!cs){if(u&&!window.__cgCapTrig){window.__cgCapTrig=1;F(u,'gstuser');try{pw.focus();pw.click();}catch(e){}}return JSON.stringify({t:'CAPWAIT'});}
      var hit=Q('button,a,input[type=button],input[type=submit]').some(function(b){if(!vis(b))return false;
      if(/^(LOGIN|LOG IN|SIGN IN|PROCEED|CONTINUE|CLICK HERE)/.test(T(b).toUpperCase())){try{b.click();}catch(e){}return true;}return false;});
      if(hit)return JSON.stringify({t:'CLICKLOGIN'});
      return JSON.stringify({t:'WAIT',u:href.slice(0,90),pw:!!pw,user:!!u,cap:!!cs});
    }catch(e){return JSON.stringify({t:'ERR',m:String((e&&e.message)||e)});}})()`;
  }

  buildAfterSubmitScript() {
    return `(function(){try{
      var href=String(location.href||'').toLowerCase();
      var body=String(((document.body&&(document.body.innerText||document.body.textContent))||'')).replace(/\\s+/g,' ');
      var otp=document.querySelector('input[name*=otp i],input[id*=otp i],input[placeholder*=OTP i]');
      if(otp)return JSON.stringify({t:'OTPREQ'});
      var hasPw=!!document.querySelector('input[type=password]');
      var isAuthUrl=href.indexOf('gst.gov.in')>=0&&href.indexOf('/auth/')>=0&&href.indexOf('/login')<0;
      if(isAuthUrl&&!hasPw&&/logout|sign\\s*out|return\\s+dashboard|fowelcome/i.test(body))return JSON.stringify({t:'IN'});
      if(/invalid\\s+captcha|wrong\\s+captcha|captcha.*(mismatch|incorrect|invalid)|enter\\s+valid\\s+characters/i.test(body))return JSON.stringify({t:'WRONGCAP'});
      if(/invalid\\s+(user\\s*id|username|password)|user\\s*id.*not\\s*(valid|exist)|incorrect\\s+password|account\\s+locked/i.test(body))return JSON.stringify({t:'ERRMSG',msg:body.slice(0,140)});
      return JSON.stringify({t:'WAIT',u:href});
    }catch(e){return JSON.stringify({t:'WAIT'});}})()`;
  }

  err(code, message) {
    return JSON.stringify({ ok: false, source: "phone", code, error: message });
  }

  emitStep(payload) {
    if (this.finished) return;
    this.awaitingUserInput = true;
    this._stage = "await-user";
    this.clearTimers();
    if (this.onPayload) this.onPayload(this.reqId, payload);
  }

  deliver(payload) {
    if (this.finished) return;
    this.finished = true;
    this.awaitingUserInput = false;
    this._stage = "done";
    this.clearTimers();
    if (this.onPayload) this.onPayload(this.reqId, payload);
  }
}

module.exports = { DesktopLogin, partitionForSlot, DESKTOP_UA };
