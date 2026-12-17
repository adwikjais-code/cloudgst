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

function buildPrepareScript(targetType, period, seq) {
  const is3b = targetType === "GSTR-3B";
  const targetKey = `PREP|${seq}|${targetType}|${period.fyLabel}|${period.monFull}`;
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
    if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgPrepSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}
    if(IS3B){
      if(((href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0)&&!isDash)||/DO YOU WANT TO FILE NIL RETURN|3\\.1\\s*\\(?[A-Z]?\\)?\\s*DETAILS OF OUTWARD|SAVE GSTR-?3B|SYSTEM GENERATED SUMMARY FOR GSTR-?3B/i.test(bodyU))return 'DONE';
    }else{
      if((href.indexOf('gstr1')>=0&&href.indexOf('gstr1a')<0&&href.indexOf('offline')<0&&!isDash)||(/B2B,\\s*SEZ,\\s*DE|ADD RECORD DETAILS|GENERATE SUMMARY|SAVE GSTR-?1|GSTR-?1\\s*\\/\\s*IFF/i.test(bodyU)&&!/GSTR-?3B/i.test(bodyU)))return 'DONE';
    }
    if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0||href.indexOf('cert')>=0||href.indexOf('profile')>=0)){
      W.__cgPrepSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;
      if(String(location.hostname||'').toLowerCase()==='return.gst.gov.in'){var br=Q('.breadcrumb a,ol.breadcrumb a').find(function(a){var ah=String(a.getAttribute('href')||'').trim().toLowerCase();if(!vis(a)||!ah||ah==='#'||ah.indexOf('javascript:')===0)return false;return /^RETURNS?$/i.test(flat(a))||ah.indexOf('/returns/auth/dashboard')>=0;});if(br){br.click();return 'GOTO_DASH';}}
      location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';
    }
    Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});
    var bs=Q('button,a');
    if(href.indexOf('/returns')>=0){
      var sels=Q('select').filter(vis);
      if(sels.length){
        var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;
        var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;
        sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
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
    if(D.readyState!=='complete')return 'WAIT_NAV';
    if(W.__cgRetDashKey===TKEY)return 'WAIT_NAV';
    var rb=Q('button,a').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){W.__cgRetDashKey=TKEY;rb.click();return 'GOTO_DASH';}
    var rl=Q('a').find(function(a){return vis(a)&&String(a.getAttribute('href')||'').indexOf('/returns/auth/dash')>=0;});if(rl){W.__cgRetDashKey=TKEY;rl.click();return 'GOTO_DASH';}
    return 'NONE';
  }catch(e){return 'NONE';}})()`;
}

function getPreviousCalendarMonth() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const month = prev.getMonth() + 1;
  const year = prev.getFullYear();
  const name = MONTH_NAMES[Math.max(0, Math.min(11, month - 1))];
  const fyStart = month >= 4 ? year : year - 1;
  const fy = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}`;
  return {
    fyLabel: fy,
    monFull: name.toUpperCase(),
    monShort: name.slice(0, 3).toUpperCase(),
    monTitle: name.slice(0, 3),
    year,
    shortMonthYear: `${name.slice(0, 3)} ${year}`,
    displayLabel: `${name} (${fy})`
  };
}

function buildDownloadReturnScript(is3b, period, seq, openedView, openedSummary) {
  const targetKey = `DL|${seq}|${is3b ? "GSTR-3B" : "GSTR-1"}|${period.fyLabel}|${period.monFull}`;
  return `(function(){try{
    var IS3B=${is3b ? "true" : "false"},OPENED_VIEW=${openedView ? "true" : "false"},OPENED_SUMMARY=${openedSummary ? "true" : "false"},FY=${JSON.stringify(period.fyLabel)},MONF=${JSON.stringify(period.monFull)},MONS=${JSON.stringify(period.monShort)},TKEY=${JSON.stringify(targetKey)};
    var D=document,W=window;
    var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};
    var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};
    var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};
    var href=String(location.href||'').toLowerCase();
    if(href.indexOf('gst.gov.in')<0)return 'NONE';
    if(href.indexOf('/login')>=0||D.querySelector('input[type="password"]'))return 'LOGIN';
    var bodyU=flat(D.body).toUpperCase(),isDash=href.indexOf('/dashboard')>=0;
    if(/ACCESS\\s+DENIED/i.test(bodyU)){W.__cgDlSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}
    Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});
    var bs=Q('button,a');
    var isEn=function(el){try{if(el.disabled)return false;if(String(el.getAttribute('disabled')||'').toLowerCase()==='disabled')return false;if(/\\bdisabled\\b/i.test(String(el.className||'')))return false;return true;}catch(_){return true;}};
    var alreadyG1Sum=!IS3B&&!isDash&&bs.some(function(b){return vis(b)&&isEn(b)&&/^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$/i.test(flat(b));})&&(/GSTR-?1/i.test(bodyU)||/OUTWARD\\s+SUPPLIES/i.test(bodyU))&&(bodyU.indexOf(MONF)>=0||OPENED_VIEW);
    var onTargetView=alreadyG1Sum||(!isDash&&OPENED_VIEW&&(IS3B?(href.indexOf('gstr3b')>=0||href.indexOf('return3b')>=0||/GSTR-?3B/i.test(bodyU)):(href.indexOf('gstr1')>=0||href.indexOf('returns2')>=0||href.indexOf('summary')>=0||/GSTR-?1|OUTWARD\\s+SUPPLIES/i.test(bodyU))));
    if(onTargetView){
      if(!IS3B){
        var g1Pdf=bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|E-INVOICE/.test(bt))return false;return /^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$|DOWNLOAD\\s+SUMMARY\\s*\\(\\s*PDF\\s*\\)|DOWNLOAD.*\\(\\s*PDF\\s*\\)/.test(bt);});
        if(g1Pdf){try{g1Pdf.scrollIntoView({block:'center'});}catch(_){}g1Pdf.click();return 'CLICKED_DOWNLOAD';}
        if(!OPENED_SUMMARY&&W.__cgDlSummaryKey!==TKEY){var sb=bs.find(function(b){return vis(b)&&isEn(b)&&/^VIEW\\s+SUMMARY$/i.test(flat(b));})||bs.find(function(b){return vis(b)&&isEn(b)&&/VIEW\\s+SUMMARY/i.test(flat(b))&&!/DOWNLOAD/i.test(flat(b));});if(sb){W.__cgDlSummaryKey=TKEY;try{sb.scrollIntoView({block:'center'});}catch(_){}sb.click();return 'OPENED_SUMMARY';}}
        return OPENED_SUMMARY?'OPENED_SUMMARY':'OPENED_VIEW';
      }else{
        var dl3b=bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|NIL|CHALLAN/.test(bt))return false;return /DOWNLOAD\\s+FILED\\s+GSTR-?3B|DOWNLOAD.*PDF|DOWNLOAD\\s+SUMMARY|SYSTEM\\s+GENERATED.*PDF/.test(bt);})
          ||bs.find(function(b){if(!vis(b)||!isEn(b))return false;var bt=flat(b).toUpperCase();if(/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|CHALLAN/.test(bt))return false;return /^DOWNLOAD(\\s+GSTR-?3B)?$/.test(bt);});
        if(dl3b){try{dl3b.scrollIntoView({block:'center'});}catch(_){}dl3b.click();return 'CLICKED_DOWNLOAD';}
        return 'OPENED_VIEW';
      }
    }
    if(!isDash&&(href.indexOf('/returns/auth/gstr')>=0||href.indexOf('/returns2/')>=0||href.indexOf('/return3b')>=0||href.indexOf('offline')>=0||href.indexOf('cert')>=0||href.indexOf('profile')>=0)){
      W.__cgDlSearchedKey='';if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;
      if(String(location.hostname||'').toLowerCase()==='return.gst.gov.in'){var br=Q('.breadcrumb a,ol.breadcrumb a').find(function(a){var ah=String(a.getAttribute('href')||'').trim().toLowerCase();if(!vis(a)||!ah||ah==='#'||ah.indexOf('javascript:')===0)return false;return /^RETURNS?$/i.test(flat(a))||ah.indexOf('/returns/auth/dashboard')>=0;});if(br){br.click();return 'GOTO_DASH';}}
      location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';
    }
    if(href.indexOf('/returns')>=0){
      var sels=Q('select').filter(vis);
      if(sels.length){
        var changed=false,qn=(Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9))+1;
        var qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>=3?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):null;
        sels.forEach(function(sl){var ops=sl.options||[],allTxt=flat(sl).toUpperCase(),isFY=/20\\d{2}/.test(allTxt),isQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
          for(var o=0;o<ops.length;o++){var ot=String(ops[o].text||'').toUpperCase().trim();if(!ot||/^SELECT/.test(ot))continue;
            var hit=(isFY&&ot.indexOf(FY)>=0)||(isQ&&qn>0&&(ot.indexOf('QUARTER '+qn)>=0||(qR[qn]&&qR[qn].test(ot))))||(!isFY&&!isQ&&(ot.indexOf(MONF)>=0||(mR&&mR.test(ot))));
            if(hit){if(sl.selectedIndex!==o){sl.selectedIndex=o;sl.dispatchEvent(new Event('change',{bubbles:true}));try{if(W.angular&&W.angular.element)W.angular.element(sl).triggerHandler('change');}catch(_){}changed=true;}break;}}});
        if(changed){W.__cgDlSearchedKey='';return 'SETTING';}
        if(W.__cgDlSearchedKey!==TKEY){var sb2=bs.find(function(b){return vis(b)&&/^SEARCH$/i.test(flat(b));});if(sb2){W.__cgDlSearchedKey=TKEY;sb2.click();return 'SEARCHED';}}
        var mcFn=function(pt){return IS3B?/GSTR-?3B\\b/i.test(pt):(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt)&&!/GSTR-?3B/i.test(pt));};
        if(IS3B){for(var i=0;i<bs.length;i++){var b=bs[i];if(!vis(b)||!isEn(b))continue;var bt=flat(b).toUpperCase();if(/OFFLINE|JSON|EXCEL|CSV/.test(bt))continue;if(!/^DOWNLOAD(\\s*\\(PDF\\)|\\s+FILED|\\s+GSTR-?3B)?$/.test(bt))continue;
          for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){var pt=flat(p);if(pt.length>1500)break;if(mcFn(pt)){try{b.scrollIntoView({block:'center'});}catch(_){}b.click();return 'CLICKED_DOWNLOAD';}}}}
        for(var j=0;j<bs.length;j++){var vb=bs[j];if(!vis(vb)||!isEn(vb)||!/^VIEW$/i.test(flat(vb)))continue;
          for(var vp=vb.parentNode,vh=0;vp&&vh<6;vp=vp.parentNode,vh++){var vpt=flat(vp);if(vpt.length>1500)break;if(mcFn(vpt)){W.__cgDlOpenedViewKey=TKEY;W.__cgDlSummaryKey='';try{vb.scrollIntoView({block:'center'});}catch(_){}vb.click();return 'OPENED_VIEW';}}}
        for(var k=0;k<bs.length;k++){var pb=bs[k];if(!vis(pb)||!/PREPARE\\s+ONLINE/i.test(flat(pb)))continue;
          for(var pp=pb.parentNode,ph=0;pp&&ph<6;pp=pp.parentNode,ph++){var ppt=flat(pp);if(ppt.length>1500)break;if(mcFn(ppt))return 'NOT_FILED';}}
        return 'WAIT_TILES';
      }
    }
    if(D.readyState!=='complete')return 'WAIT_NAV';
    if(W.__cgRetDashKey===TKEY)return 'WAIT_NAV';
    var rb=Q('button,a').find(function(e){return vis(e)&&/^RETURNS?\\s+DASHBOARD$/i.test(flat(e));});if(rb){W.__cgRetDashKey=TKEY;rb.click();return 'GOTO_DASH';}
    var rl=Q('a').find(function(a){return vis(a)&&String(a.getAttribute('href')||'').indexOf('/returns/auth/dash')>=0;});if(rl){W.__cgRetDashKey=TKEY;rl.click();return 'GOTO_DASH';}
    return 'NONE';
  }catch(e){return 'NONE';}})()`;
}

function buildDownloadCertScript(seq) {
  const targetKey = `CERT|${seq}`;
  return `(function(){try{
    var TKEY=${JSON.stringify(targetKey)};
    var D=document,W=window;
    var Q=function(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));};
    var vis=function(e){try{return !!(e&&e.offsetParent!==null);}catch(_){return false;}};
    var flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};
    var href=String(location.href||'').toLowerCase();
    if(href.indexOf('gst.gov.in')<0)return 'NONE';
    if(href.indexOf('/login')>=0||D.querySelector('input[type="password"]'))return 'LOGIN';
    var bodyU=flat(D.body).toUpperCase();
    if(/ACCESS\\s+DENIED/i.test(bodyU)){if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'ACCESS_DENIED';}
    Q('.modal button,.modal a').forEach(function(b){if(!vis(b))return;if(/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())){try{b.click();}catch(_){}}});
    var onCert=(href.indexOf('cert')>=0&&href.indexOf('dsc')<0)||(/VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?/i.test(bodyU)&&/FORM\\s+DESCRIPTION|DATE\\s+OF\\s+ISSUE|REG-?06|REGISTRATION\\s+CERTIFICATE|NO\\s+RECORDS/i.test(bodyU));
    if(onCert){
      var rows=Q('table tr').filter(function(tr){return tr.querySelectorAll('td').length>0;});
      var findDl=function(tr){var cs=Q('a,button,i.fa-download,span.fa-download,.glyphicon-download,.glyphicon-download-alt,[title*="Download" i],[ng-click*="down" i],[ng-click*="cert" i]',tr);for(var i=0;i<cs.length;i++){var el=cs[i];if(!vis(el))continue;return el.closest?(el.closest('a,button')||el):el;}return null;};
      for(var r=0;r<rows.length;r++){if(/REG-?06|REGISTRATION\\s+CERTIFICATE/.test(flat(rows[r]).toUpperCase())){var btn=findDl(rows[r]);if(btn){try{btn.scrollIntoView({block:'center'});}catch(_){}btn.click();return 'CLICKED_DOWNLOAD';}}}
      for(var r2=0;r2<rows.length;r2++){var btn2=findDl(rows[r2]);if(btn2){try{btn2.scrollIntoView({block:'center'});}catch(_){}btn2.click();return 'CLICKED_DOWNLOAD';}}
      if(/NO\\s+RECORDS?\\s+FOUND|NO\\s+CERTIFICATES?\\s+AVAILABLE/i.test(bodyU))return 'NO_CERT';
      return 'WAIT_CERT';
    }
    if(String(location.hostname||'').toLowerCase()!=='services.gst.gov.in'){if(W.__cgNavDashKey===TKEY)return 'WAIT_NAV';W.__cgNavDashKey=TKEY;location.href='https://services.gst.gov.in/services/auth/dashboard';return 'GOTO_DASH';}
    if(D.readyState!=='complete')return 'WAIT_NAV';
    if(W.__cgCertNavKey===TKEY)return 'WAIT_NAV';
    var links=Q('a');
    var vcl=links.find(function(a){return vis(a)&&/^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a));});
    if(vcl){W.__cgCertNavKey=TKEY;vcl.click();return 'GOTO_CERT';}
    if(W.__cgCertUserKey!==TKEY){var us=Q('a,button,span,li').find(function(e){return vis(e)&&/^USER\\s+SERVICES$/i.test(flat(e));});if(us){W.__cgCertUserKey=TKEY;try{us.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));}catch(_){}try{us.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));}catch(_){}us.click();try{var uli=us.closest('li');if(uli&&!uli.classList.contains('open'))uli.classList.add('open');}catch(_){}return 'GOTO_CERT';}}
    if(W.__cgCertSvcKey!==TKEY){var svc=Q('a,button,span,li').find(function(e){return vis(e)&&/^SERVICES$/i.test(flat(e));});if(svc){W.__cgCertSvcKey=TKEY;try{svc.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));}catch(_){}try{svc.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));}catch(_){}svc.click();try{var sli=svc.closest('li');if(sli&&!sli.classList.contains('open'))sli.classList.add('open');}catch(_){}return 'GOTO_CERT';}}
    if(W.__cgCertMenuKey!==TKEY){var mb=Q('button.navbar-toggle,.navbar-toggler').find(function(e){return vis(e);});if(mb){W.__cgCertMenuKey=TKEY;mb.click();return 'GOTO_CERT';}}
    var scl=links.find(function(a){var rh=String(a.href||'').toLowerCase();return rh.indexOf('https://services.gst.gov.in/services/auth/')===0&&(/^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a))||(rh.indexOf('cert')>=0&&rh.indexOf('dsc')<0));});
    if(scl){W.__cgCertNavKey=TKEY;scl.click();return 'GOTO_CERT';}
    return 'NONE';
  }catch(e){return 'NONE';}})()`;
}

function buildOtpAutoFillJS(otp) {
  const qOtp = JSON.stringify(String(otp || ""));
  return `(function(){
    var code = ${qOtp};
    function isVis(el) {
      if (!el || el.disabled || el.readOnly) return false;
      var r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) return false;
      var st = window.getComputedStyle(el);
      return st && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
    }
    function isForbidden(el) {
      var meta = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('ng-model') || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
      var isOtpHint = meta.indexOf('otp') >= 0 || meta.indexOf('evc') >= 0 || meta.indexOf('one time') >= 0;
      if (meta.indexOf('captcha') >= 0 || meta.indexOf('user_pass') >= 0 || meta.indexOf('username') >= 0 || meta.indexOf('gstin') >= 0 || meta.indexOf('search') >= 0) return true;
      if (!isOtpHint && (/\\bpan\\b/.test(meta) || meta.indexOf('mobile') >= 0 || meta.indexOf('email') >= 0 || meta.indexOf('password') >= 0)) return true;
      return false;
    }
    function setVal(el, v) {
      try { el.focus(); } catch (_) {}
      var proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (proto && proto.set) { proto.set.call(el, v); } else { el.value = v; }
      ['input', 'change', 'keyup'].forEach(function(evName) {
        try { el.dispatchEvent(new Event(evName, { bubbles: true, cancelable: true })); } catch (_) {}
      });
      try {
        if (window.angular && window.angular.element) {
          var aEl = window.angular.element(el);
          aEl.val(v);
          aEl.triggerHandler('input');
          aEl.triggerHandler('change');
          var sc = aEl.scope && aEl.scope();
          if (sc && sc.$apply && !sc.$$phase && !(sc.$root && sc.$root.$$phase)) sc.$apply();
        }
      } catch (_) {}
      try {
        var oldOutline = el.style.outline;
        el.style.outline = '2.5px solid #16a34a';
        setTimeout(function(){ try { el.style.outline = oldOutline; } catch (_) {} }, 2200);
      } catch (_) {}
    }
    function collectDocs(rootDoc) {
      var docs = [rootDoc];
      try {
        var frames = rootDoc.querySelectorAll('iframe');
        for (var i = 0; i < frames.length; i++) {
          try { if (frames[i].contentDocument) docs.push(frames[i].contentDocument); } catch (_) {}
        }
      } catch (_) {}
      return docs;
    }
    function tryDoc(doc) {
      var inputs = Array.prototype.slice.call(doc.querySelectorAll('input')).filter(function(el) {
        var t = (el.type || 'text').toLowerCase();
        if (t !== 'text' && t !== 'tel' && t !== 'number' && t !== 'password' && t !== '') return false;
        return isVis(el) && !isForbidden(el);
      });
      if (!inputs.length) return '';
      var singleBoxes = inputs.filter(function(el) { return String(el.getAttribute('maxlength') || '') === '1'; });
      if (singleBoxes.length === 6 && code.length === 6) {
        for (var k = 0; k < 6; k++) setVal(singleBoxes[k], code.charAt(k));
        return 'filled_split';
      }
      var best = null, bestScore = 0;
      for (var i = 0; i < inputs.length; i++) {
        var el = inputs[i], score = 0;
        var meta = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('ng-model') || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.className || '')).toLowerCase();
        if (meta.indexOf('otp') >= 0) score += 60;
        if (meta.indexOf('evc') >= 0) score += 55;
        if (meta.indexOf('verification') >= 0 || meta.indexOf('one time') >= 0 || meta.indexOf('enter code') >= 0) score += 45;
        if (String(el.getAttribute('maxlength') || '') === '6') score += 20;
        var box = el.closest && el.closest('.modal, [role="dialog"], form, .panel, .card, .form-group');
        var ctxText = box ? String(box.innerText || '').toLowerCase() : '';
        if (ctxText.indexOf('electronic verification') >= 0 || ctxText.indexOf('enter otp') >= 0 || ctxText.indexOf('validate otp') >= 0 || ctxText.indexOf('one time password') >= 0 || ctxText.indexOf('evc') >= 0) score += 35;
        if (el.closest && el.closest('.modal.in, .modal.show, [role="dialog"]')) score += 15;
        if (doc.activeElement === el && score > 0) score += 10;
        if (score > bestScore) { bestScore = score; best = el; }
      }
      if (best && bestScore >= 45) { setVal(best, code); return 'filled'; }
      return '';
    }
    var docs = collectDocs(document);
    for (var d = 0; d < docs.length; d++) {
      var res = tryDoc(docs[d]);
      if (res) return res;
    }
    return 'not_found';
  })();`;
}

function buildFillCredentialsJS(username, password) {
  return `(function(){try{
    function set(el,v){
      if(!el||!v)return false;
      try{var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(el,v);}catch(e){el.value=v;}
      ['input','keyup','change','blur'].forEach(function(n){try{el.dispatchEvent(new Event(n,{bubbles:true}));}catch(_){}});
      try{if(window.angular&&angular.element(el).scope){var sc=angular.element(el).scope();if(sc&&sc.$apply&&!sc.$$phase&&!(sc.$root&&sc.$root.$$phase))sc.$apply();}}catch(_){}
      return true;
    }
    var u=document.getElementById('username')||document.querySelector('input[name*=user i],input[id*=user i]');
    var p=document.getElementById('user_pass')||document.querySelector('input[type=password]');
    if(!u||!p)return 'WAIT';
    set(u,${JSON.stringify(String(username || ""))});
    set(p,${JSON.stringify(String(password || ""))});
    var cap=document.getElementById('captcha')||document.querySelector('input[name*=captcha i],input[id*=captcha i]');
    if(cap){try{cap.focus();if(cap.select)cap.select();}catch(_){}}
    return 'OK';
  }catch(e){return 'ERR';}})()`;
}

function otpButtonVisual(status) {
  const s = String(status || "");
  if (s.startsWith("Listening")) return { label: "🔑 OTP ●", bg: "#059669" };
  if (s.startsWith("Connecting") || s.startsWith("Reconnecting")) return { label: "🔑 OTP…", bg: "#b45309" };
  return { label: "🔑 OTP", bg: "#334155" };
}

function openPortalWindow({ username, password, gstin, fp, periodLabel, parent, iconPath, otpBridge, onFileDownloaded, onStopBot }) {
  const period = resolveTargetPeriod(fp, periodLabel);
  const prevMonth = getPreviousCalendarMonth();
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
  let dlOpenedView = false;
  let dlOpenedSummary = false;
  let accessDeniedCount = 0;
  let prepTimer = null;
  let otpWatchTimer = null;
  let fillStatusTimer = null;
  let latestBannerOtp = null;
  const popupContents = new Set();

  const stopOtpWatch = () => {
    if (otpWatchTimer) { clearTimeout(otpWatchTimer); otpWatchTimer = null; }
  };

  const stopFillStatusTimer = () => {
    if (fillStatusTimer) { clearTimeout(fillStatusTimer); fillStatusTimer = null; }
  };

  const stopPrepare = () => {
    prepSeq++;
    dlOpenedView = false;
    dlOpenedSummary = false;
    accessDeniedCount = 0;
    if (prepTimer) { clearTimeout(prepTimer); prepTimer = null; }
    stopFillStatusTimer();
  };

  const showOtpBanner = (text, bgColor, showFill) => {
    if (win.isDestroyed()) return;
    const js = `(function(){try{
      var b=document.getElementById('__cgOtpBanner');
      if(!b){
        b=document.createElement('div');
        b.id='__cgOtpBanner';
        b.style.cssText='position:fixed;top:52px;right:14px;z-index:2147483647;display:flex;gap:8px;align-items:center;padding:8px 12px;border-radius:10px;color:#fff;font-family:system-ui,sans-serif;font-size:12px;font-weight:700;box-shadow:0 6px 20px rgba(15,23,42,.35);max-width:560px;';
        b.innerHTML='<span id="__cgOtpBannerTxt" style="flex:1"></span>'
          +'<button id="__cgOtpBannerFill" style="background:#facc15;color:#0f172a;border:none;border-radius:6px;padding:4px 9px;font-weight:800;cursor:pointer;font-size:11.5px;">Fill</button>'
          +'<button id="__cgOtpBannerCopy" style="background:rgba(255,255,255,.22);color:#fff;border:none;border-radius:6px;padding:4px 9px;font-weight:700;cursor:pointer;font-size:11.5px;">Copy</button>'
          +'<button id="__cgOtpBannerClose" style="background:transparent;color:#fff;border:none;font-size:15px;font-weight:700;cursor:pointer;padding:0 3px;">×</button>';
        document.body.appendChild(b);
        document.getElementById('__cgOtpBannerFill').onclick=function(){window.__cgPortalCmd='OTP_FILL';};
        document.getElementById('__cgOtpBannerCopy').onclick=function(){window.__cgPortalCmd='OTP_COPY';var btn=this;btn.textContent='Copied ✓';setTimeout(function(){btn.textContent='Copy';},1400);};
        document.getElementById('__cgOtpBannerClose').onclick=function(){b.style.display='none';};
      }
      b.style.background=${JSON.stringify(bgColor || "#1e3a8a")};
      b.style.display='flex';
      document.getElementById('__cgOtpBannerTxt').textContent=${JSON.stringify(String(text || ""))};
      document.getElementById('__cgOtpBannerFill').style.display=${showFill ? "'inline-block'" : "'none'"};
    }catch(_){}})()`;
    win.webContents.executeJavaScript(js, true).catch(() => {});
  };

  const evaluateOtpTargets = async (js) => {
    const targets = [win.webContents];
    for (const wc of popupContents) {
      if (wc && !wc.isDestroyed() && wc.id !== win.webContents.id) targets.push(wc);
    }
    for (const wc of targets) {
      try {
        const res = await wc.executeJavaScript(js, true);
        if (res === "filled" || res === "filled_split") return res;
      } catch (_) {}
    }
    return "not_found";
  };

  const fillOtpInPortal = (entry, isAuto, remainingWatchTicks) => {
    stopOtpWatch();
    if (!entry || !entry.otp || win.isDestroyed()) return Promise.resolve("not_found");
    latestBannerOtp = entry;
    const js = buildOtpAutoFillJS(entry.otp);
    return evaluateOtpTargets(js).then((status) => {
      if (win.isDestroyed()) return status;
      if (status === "filled" || status === "filled_split") {
        showOtpBanner(`✅ OTP ${entry.otp} Auto-Filled · ${entry.clientName || "GST Taxpayer"} — Click VALIDATE`, "#065f46", false);
      } else {
        const autoCopyOn = otpBridge && otpBridge.getState ? otpBridge.getState().autoCopy : false;
        showOtpBanner(
          `🔑 OTP: ${entry.otp} · ${entry.clientName || "GST Taxpayer"}${autoCopyOn ? " (Copied)" : ""} — Open EVC box & click Fill`,
          "#1e40af",
          true
        );
        if (isAuto && remainingWatchTicks > 0) {
          otpWatchTimer = setTimeout(() => {
            if (!win.isDestroyed() && latestBannerOtp === entry) {
              fillOtpInPortal(entry, true, remainingWatchTicks - 1);
            }
          }, 1200);
        }
      }
      return status;
    });
  };

  const handleIncomingOtp = (entry) => {
    if (!entry || !entry.otp || win.isDestroyed()) return;
    latestBannerOtp = entry;
    const autoFillOn = otpBridge && otpBridge.getState ? otpBridge.getState().autoFill : false;
    if (autoFillOn) {
      fillOtpInPortal(entry, true, 10);
    } else {
      showOtpBanner(`🔑 OTP: ${entry.otp} · ${entry.clientName || "GST Taxpayer"} (${entry.formRef || "GST EVC"})`, "#1e3a8a", true);
    }
  };

  const updateOtpStatus = (status) => {
    if (win.isDestroyed()) return;
    const vis = otpButtonVisual(status);
    const js = `(function(){var b=document.getElementById('__cgBtnOtp');if(b){b.textContent=${JSON.stringify(vis.label)};b.style.background=${JSON.stringify(vis.bg)};}})()`;
    win.webContents.executeJavaScript(js, true).catch(() => {});
  };

  win.__cgHandleIncomingOtp = handleIncomingOtp;
  win.__cgUpdateOtpStatus = updateOtpStatus;
  win.__cgFillOtp = (entry) => fillOtpInPortal(entry, false, 0);

  const injectTopBar = () => {
    if (win.isDestroyed()) return;
    const prevLbl = prevMonth.shortMonthYear.replace(/'/g, "");
    const otpVis = otpButtonVisual(otpBridge && otpBridge.getState ? otpBridge.getState().status : "");
    let canBack = false, canFwd = false;
    try { canBack = !!win.webContents.canGoBack(); } catch (_) {}
    try { canFwd = !!win.webContents.canGoForward(); } catch (_) {}
    const navBackStyle = `background:#334155;color:#fff;border:none;border-radius:6px;padding:5px 9px;font-weight:700;cursor:pointer;font-size:13px;opacity:${canBack ? 1 : 0.35};`;
    const navFwdStyle = `background:#334155;color:#fff;border:none;border-radius:6px;padding:5px 9px;font-weight:700;cursor:pointer;font-size:13px;opacity:${canFwd ? 1 : 0.35};`;
    const barJs = `(function(){try{
      if(!window.__cgOtpClickBound){
        window.__cgOtpClickBound=true;
        document.addEventListener('click',function(ev){
          try{
            var el=ev.target&&ev.target.closest?ev.target.closest('button,a,input[type=button],input[type=submit]'):null;
            if(!el)return;
            var txt=String(el.innerText||el.textContent||el.value||'').toUpperCase();
            if(/FILE\\s+WITH\\s+EVC|GENERATE\\s+OTP|RESEND\\s+OTP|SEND\\s+OTP|VALIDATE\\s+WITH\\s+EVC/.test(txt)){
              window.__cgOtpBurst=true;
            }
          }catch(_){}
        },true);
      }
      if(document.getElementById('__cgPortalTopBar'))return;
      var bar=document.createElement('div');
      bar.id='__cgPortalTopBar';
      bar.style.cssText='position:fixed;top:8px;right:14px;z-index:2147483647;display:flex;gap:6px;align-items:center;background:#12265C;color:#fff;padding:6px 10px;border-radius:10px;box-shadow:0 4px 16px rgba(18,38,92,.40);font-family:system-ui,sans-serif;font-size:12px;';
      bar.innerHTML='<button id="__cgNavBack" title="Back" style="${navBackStyle}">◀</button>'
        +'<button id="__cgNavFwd" title="Forward" style="${navFwdStyle}">▶</button>'
        +'<span style="opacity:.85;font-weight:600;margin-right:4px;">CloudGST • ${period.displayLabel.replace(/'/g, "")}</span>'
        +'<button id="__cgBtnStop" title="Chal rahe bot ko turant rok dein — phir manually karke dobara try karein" style="background:#dc2626;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">⏹ Stop</button>'
        +'<button id="__cgBtnOtp" title="GST OTP Auto-Fetch Settings" style="background:${otpVis.bg};color:#fff;border:none;border-radius:6px;padding:5px 9px;font-weight:700;cursor:pointer;">${otpVis.label}</button>'
        +'<button id="__cgBtnG1" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">📄 GSTR-1 (${period.monTitle})</button>'
        +'<button id="__cgBtnG3" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">📄 GSTR-3B (${period.monTitle})</button>'
        +'<div style="position:relative;display:inline-block;">'
        +'<button id="__cgBtnDl" style="background:#7c3aed;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-weight:700;cursor:pointer;">⬇ Download ▾</button>'
        +'<div id="__cgDlMenu" style="display:none;position:absolute;right:0;top:115%;min-width:230px;background:#1B357A;border:1px solid #2D51B3;border-radius:8px;box-shadow:0 8px 24px rgba(18,38,92,.45);padding:4px;z-index:2147483647;">'
        +'<button id="__cgDlG1" style="display:block;width:100%;text-align:left;background:transparent;color:#fff;border:none;border-radius:6px;padding:8px 10px;font-weight:600;font-size:12px;cursor:pointer;">📄 GSTR-1 PDF (${prevLbl})</button>'
        +'<button id="__cgDlG3" style="display:block;width:100%;text-align:left;background:transparent;color:#fff;border:none;border-radius:6px;padding:8px 10px;font-weight:600;font-size:12px;cursor:pointer;">📄 GSTR-3B PDF (${prevLbl})</button>'
        +'<button id="__cgDlCert" style="display:block;width:100%;text-align:left;background:transparent;color:#fff;border:none;border-radius:6px;padding:8px 10px;font-weight:600;font-size:12px;cursor:pointer;">📜 GST Certificate (PDF)</button>'
        +'</div></div>'
        +'<button id="__cgBtnFillId" title="One-click re-fill saved GST Username & Password" style="background:#d97706;color:#fff;border:none;border-radius:6px;padding:5px 9px;font-weight:700;cursor:pointer;white-space:nowrap;">Fill ID</button>'
        +'<span id="__cgPrepSt" style="color:#fde047;font-weight:600;margin-left:4px;"></span>';
      document.body.appendChild(bar);
      var menu=document.getElementById('__cgDlMenu');
      document.getElementById('__cgBtnStop').onclick=function(){menu.style.display='none';window.__cgPortalCmd='STOP_BOT';};
      document.getElementById('__cgBtnOtp').onclick=function(){menu.style.display='none';window.__cgPortalCmd='OPEN_OTP';};
      document.getElementById('__cgBtnG1').onclick=function(){menu.style.display='none';window.__cgPortalCmd='GSTR-1';};
      document.getElementById('__cgBtnG3').onclick=function(){menu.style.display='none';window.__cgPortalCmd='GSTR-3B';};
      document.getElementById('__cgBtnDl').onclick=function(ev){ev.stopPropagation();menu.style.display=(menu.style.display==='block')?'none':'block';};
      document.getElementById('__cgDlG1').onclick=function(){menu.style.display='none';window.__cgPortalCmd='DL_GSTR1';};
      document.getElementById('__cgDlG3').onclick=function(){menu.style.display='none';window.__cgPortalCmd='DL_GSTR3B';};
      document.getElementById('__cgDlCert').onclick=function(){menu.style.display='none';window.__cgPortalCmd='DL_CERT';};
      document.getElementById('__cgBtnFillId').onclick=function(){menu.style.display='none';window.__cgPortalCmd='FILL_ID';};
      document.getElementById('__cgNavBack').onclick=function(){window.__cgPortalCmd='NAV_BACK';};
      document.getElementById('__cgNavFwd').onclick=function(){window.__cgPortalCmd='NAV_FORWARD';};
      document.addEventListener('click',function(){if(menu)menu.style.display='none';});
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
    if (targetType === "DL_GSTR1") setBarStatus(`⬇️ GSTR-1 PDF (${prevMonth.shortMonthYear})...`);
    else if (targetType === "DL_GSTR3B") setBarStatus(`⬇️ GSTR-3B PDF (${prevMonth.shortMonthYear})...`);
    else if (targetType === "DL_CERT") setBarStatus("⬇️ GST Certificate (PDF)...");
    else setBarStatus(`⏳ Opening ${targetType}...`);

    const step = () => {
      if (win.isDestroyed() || seq !== prepSeq) return;
      if (win.webContents.isLoading()) {
        prepTimer = setTimeout(step, 700);
        return;
      }
      prepTicks++;
      let script;
      if (targetType === "DL_GSTR1") script = buildDownloadReturnScript(false, prevMonth, seq, dlOpenedView, dlOpenedSummary);
      else if (targetType === "DL_GSTR3B") script = buildDownloadReturnScript(true, prevMonth, seq, dlOpenedView, dlOpenedSummary);
      else if (targetType === "DL_CERT") script = buildDownloadCertScript(seq);
      else script = buildPrepareScript(targetType, period, seq);
      win.webContents.executeJavaScript(script, true).then((tok) => {
        if (win.isDestroyed() || seq !== prepSeq) return;
        const t = String(tok || "NONE").trim();
        if (t === "LOGIN") { stopPrepare(); setBarStatus("⚠️ Pehle Login karein"); return; }
        if (t === "DONE" || t === "CLICKED_PREPARE") { stopPrepare(); setBarStatus(`✅ ${targetType} Ready`); return; }
        if (t === "ALREADY_FILED") { stopPrepare(); setBarStatus(`ℹ️ ${targetType} Filed`); return; }
        if (t === "CLICKED_DOWNLOAD") { stopPrepare(); setBarStatus("✅ Download Started!"); return; }
        if (t === "NOT_FILED") { stopPrepare(); setBarStatus(`ℹ️ ${prevMonth.shortMonthYear} Filed nahi hai`); return; }
        if (t === "NO_CERT") { stopPrepare(); setBarStatus("ℹ️ Koi Certificate nahi mila"); return; }
        if (t === "ACCESS_DENIED") {
          prepNoneTicks = 0;
          dlOpenedView = false;
          dlOpenedSummary = false;
          accessDeniedCount++;
          if (accessDeniedCount >= 2) {
            stopPrepare();
            setBarStatus("⚠️ Access Denied — Dashboard se Return Dashboard click karein");
            return;
          }
          setBarStatus("⏳ Refreshing Dashboard...");
          prepTimer = setTimeout(step, 2600);
          return;
        }
        if (t === "OPENED_VIEW") {
          prepNoneTicks = 0;
          dlOpenedView = true;
          prepTimer = setTimeout(step, 1800);
          return;
        }
        if (t === "OPENED_SUMMARY") {
          prepNoneTicks = 0;
          dlOpenedView = true;
          dlOpenedSummary = true;
          prepTimer = setTimeout(step, 1800);
          return;
        }
        let delay = 1250;
        if (t === "WAIT_NAV") { prepNoneTicks = 0; delay = 1000; }
        else if (t === "GOTO_DASH" || t === "GOTO_CERT") { prepNoneTicks = 0; delay = 2000; }
        else if (t === "SETTING") { prepNoneTicks = 0; delay = 1000; }
        else if (t === "SEARCHED" || t === "WAIT_TILES" || t === "WAIT_CERT") { prepNoneTicks = 0; delay = 1300; }
        else {
          prepNoneTicks++;
          if (prepNoneTicks === 3) {
            win.loadURL("https://services.gst.gov.in/services/auth/dashboard").catch(() => {});
            prepTimer = setTimeout(step, 1800);
            return;
          }
        }
        if (prepTicks >= 26) { stopPrepare(); setBarStatus(""); return; }
        prepTimer = setTimeout(step, delay);
      }).catch(() => {});
    };
    prepTimer = setTimeout(step, 350);
  };

  const setTempFillStatus = (txt) => {
    stopFillStatusTimer();
    setBarStatus(txt);
    fillStatusTimer = setTimeout(() => {
      fillStatusTimer = null;
      if (!prepTimer && !win.isDestroyed()) setBarStatus("");
    }, 2200);
  };

  const fillCredentialsNow = ({ manual = false } = {}) => {
    if (win.isDestroyed()) return;
    if (!username && !password) {
      if (manual) setTempFillStatus("⚠️ Saved ID/Password nahi hai");
      return;
    }
    if (!manual && didFill) return;
    const js = buildFillCredentialsJS(username, password);
    win.webContents
      .executeJavaScript(js, true)
      .then((res) => {
        if (win.isDestroyed()) return;
        if (res === "OK") {
          didFill = true;
          if (manual) setTempFillStatus("✅ ID Filled");
        } else if (manual) {
          setTempFillStatus("⚠️ Login box nahi mila");
        } else if (!didFill && fillTries < 20) {
          fillTries++;
          setTimeout(() => fillCredentialsNow({ manual: false }), 500);
        }
      })
      .catch(() => {});
  };

  // Reflect main-process history state onto the injected ◀ / ▶ buttons
  const refreshNavLight = () => {
    if (win.isDestroyed()) return;
    let canBack = false, canFwd = false;
    try { canBack = !!win.webContents.canGoBack(); } catch (_) {}
    try { canFwd = !!win.webContents.canGoForward(); } catch (_) {}
    const js = `(function(){var b=document.getElementById('__cgNavBack'),f=document.getElementById('__cgNavFwd');if(b)b.style.opacity=${canBack ? 1 : 0.35};if(f)f.style.opacity=${canFwd ? 1 : 0.35};})()`;
    win.webContents.executeJavaScript(js, true).catch(() => {});
  };

  // Poll floating button commands + Turbo Burst trigger cleanly without preload IPC
  const cmdPoller = setInterval(() => {
    if (win.isDestroyed()) { clearInterval(cmdPoller); return; }
    win.webContents.executeJavaScript(`(function(){var c=window.__cgPortalCmd||'';if(c)window.__cgPortalCmd='';var b=!!window.__cgOtpBurst;if(b)window.__cgOtpBurst=false;return {c:c,b:b};})()`, true)
      .then((res) => {
        if (!res) return;
        if (res.b && otpBridge && typeof otpBridge.triggerTurboBurst === "function") {
          otpBridge.triggerTurboBurst();
        }
        const cmd = res.c;
        if (cmd === "NAV_BACK") { try { win.webContents.goBack(); } catch (_) {} refreshNavLight(); return; }
        if (cmd === "NAV_FORWARD") { try { win.webContents.goForward(); } catch (_) {} refreshNavLight(); return; }
        if (cmd === "STOP_BOT") { stopPrepare(); if (typeof onStopBot === "function") onStopBot(); return; }
        if (cmd === "FILL_ID") { fillCredentialsNow({ manual: true }); return; }
        if (cmd === "OPEN_OTP") {
          if (otpBridge && typeof otpBridge.openSettings === "function") otpBridge.openSettings();
          return;
        }
        if (cmd === "OTP_FILL") {
          const entry = latestBannerOtp || (otpBridge && otpBridge.getState ? otpBridge.getState().latestFreshOtp : null);
          if (entry) fillOtpInPortal(entry, false, 0);
          return;
        }
        if (cmd === "OTP_COPY") {
          const entry = latestBannerOtp || (otpBridge && otpBridge.getState ? otpBridge.getState().latestFreshOtp : null);
          if (entry && otpBridge && typeof otpBridge.copyOtp === "function") otpBridge.copyOtp(entry.otp);
          return;
        }
        if (cmd === "GSTR-1" || cmd === "GSTR-3B" || cmd === "DL_GSTR1" || cmd === "DL_GSTR3B" || cmd === "DL_CERT") {
          startPrepare(cmd);
        }
      }).catch(() => {});
  }, 400);

  win.webContents.on("did-create-window", (childWin) => {
    if (!childWin || childWin.isDestroyed()) return;
    const wc = childWin.webContents;
    popupContents.add(wc);
    childWin.once("closed", () => popupContents.delete(wc));
  });

  win.on("closed", () => {
    clearInterval(cmdPoller);
    stopPrepare();
    stopOtpWatch();
    stopFillStatusTimer();
    popupContents.clear();
  });

  const tryFill = () => fillCredentialsNow({ manual: false });

  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    refreshNavLight();
    const u = String(win.webContents.getURL() || "").toLowerCase();
    injectTopBar();
    if (u.includes("/login") && !didFill) {
      fillTries = 0;
      setTimeout(tryFill, 450);
    }
  });

  win.webContents.on("did-navigate", () => {
    if (win.isDestroyed()) return;
    refreshNavLight();
    injectTopBar();
  });

  win.webContents.on("did-navigate-in-page", () => {
    if (win.isDestroyed()) return;
    refreshNavLight();
    injectTopBar();
  });

  win.webContents.on("before-input-event", (_ev, input) => {
    if (win.isDestroyed()) return;
    if (input.type === "keyDown" && input.alt && (input.key === "ArrowLeft" || input.key === "ArrowRight")) {
      try { if (input.key === "ArrowLeft") win.webContents.goBack(); else win.webContents.goForward(); } catch (_) {}
      refreshNavLight();
      return;
    }
    if (input.type === "keyDown" && input.key === "Escape") {
      win.close();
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
      const savePath = path.join(dlDir, clean);
      item.setSavePath(savePath);
      setBarStatus(`⬇️ Downloading: ${clean}`);
      item.once("done", (_e, state) => {
        if (state === "completed") {
          const finalPath = item.getSavePath() || savePath;
          setBarStatus(`✅ Saved: ${path.basename(finalPath)}`);
          if (typeof onFileDownloaded === "function") {
            try { onFileDownloaded(finalPath, win); } catch (_) {}
          }
        }
      });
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

module.exports = { openPortalWindow, buildOtpAutoFillJS, buildFillCredentialsJS, otpButtonVisual };
