// New GST Registration (reg.gst.gov.in) — default auto-fill
// "I am a" -> Taxpayer | State/UT -> Uttar Pradesh | Email -> shubham8009140861@gmail.com
//
// Note: yeh script reg.gst.gov.in ke naye registration form par INJECT hoti hai
// (native in-app browser ke through). Koi data kahin bheja nahi jata —
// yeh sirf fields fill karti hai. User jab chahe fields clear karke
// apni values bhar sakta hai — script dobara overwrite NAHI karti
// (har field sirf ek baar / jab tak khali ho tabhi fill hoti hai).
//
// Host guard: sirf *.gst.gov.in par hi kuch karegi — kahin aur idle rahegi.
(function () {
  'use strict';

  var EMAIL = 'shubham8009140861@gmail.com';
  var UP_RE = /uttar\s*pradesh/i;
  var TAXPAYER_RE = /^\s*taxpayer\s*$/i;
  var MAX_TRIES = 80;

  try {
    var host = String((window.location && window.location.hostname) || '').toLowerCase();
    if (!/(^|\.)gst\.gov\.in$/.test(host)) return;

    if (window.__cgRegAutofillInstalled) {
      if (window.__cgRegStep) { try { window.__cgRegStep(); } catch (_) {} }
      return;
    }
    window.__cgRegAutofillInstalled = 1;

    var flags = { email: false, stateSel: false, amaSel: false, tries: 0 };

    function fireAll(el) {
      ['input', 'change', 'keyup', 'blur'].forEach(function (n) {
        try { el.dispatchEvent(new Event(n, { bubbles: true })); } catch (_) {}
      });
    }

    function setText(el, value) {
      try {
        var desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
        if (desc && desc.set) { desc.set.call(el, value); } else { el.value = value; }
      } catch (_) {
        try { el.value = value; } catch (__) {}
      }
      fireAll(el);
    }

    function setSelect(sel, opt) {
      try { sel.value = opt.value; } catch (_) {}
      try { sel.selectedIndex = opt.index; } catch (_) {}
      fireAll(sel);
    }

    function findOption(sel, re) {
      var opts = sel.options || [];
      for (var i = 0; i < opts.length; i++) {
        try { if (re.test(opts[i].text || '')) return opts[i]; } catch (_) {}
      }
      return null;
    }

    function cssEscape(s) {
      if (window.CSS && CSS.escape) return CSS.escape(String(s));
      return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    }

    function nearbyText(el) {
      var t = ' ';
      try {
        if (el.id) {
          var lab = document.querySelector('label[for="' + cssEscape(el.id) + '"]');
          if (lab && lab.innerText) t += ' ' + lab.innerText;
        }
      } catch (_) {}
      var p = el.parentElement;
      for (var i = 0; i < 2 && p; i++, p = p.parentElement) {
        if (p.innerText && p.innerText.length < 400) t += ' ' + p.innerText;
      }
      return t.toLowerCase();
    }

    function looksLikeTaxpayer(hint) {
      var h = (hint || '').toLowerCase();
      if (!/taxpayer/.test(h)) return false;
      return !/(non|practitioner|deductor|collector|tourist|evec|evc)/.test(h);
    }

    function step() {
      flags.tries++;
      if (flags.tries > MAX_TRIES) return;

      // ---- 1) "I am a" -> Taxpayer ----
      if (!flags.amaSel) {
        // 1a) radio inputs
        var radios = document.querySelectorAll('input[type="radio"]');
        for (var i = 0; i < radios.length; i++) {
          var r = radios[i];
          var hint = nearbyText(r) + ' ' + (r.value || '') + ' ' + (r.name || '') + ' ' + (r.id || '');
          if (looksLikeTaxpayer(hint)) {
            if (!r.checked) { try { r.click(); } catch (_) {} }
            flags.amaSel = true;
            break;
          }
        }
        // 1b) plain <select>
        if (!flags.amaSel) {
          var sels = document.querySelectorAll('select');
          for (var j = 0; j < sels.length; j++) {
            var s = sels[j];
            if (s.dataset.cgAtu === '1') { flags.amaSel = true; break; }
            var cur = s.options && s.options[s.selectedIndex];
            if (cur && looksLikeTaxpayer(cur.text || '')) { s.dataset.cgAtu = '1'; flags.amaSel = true; break; }
            var o = findOption(s, TAXPAYER_RE);
            if (o) { setSelect(s, o); s.dataset.cgAtu = '1'; flags.amaSel = true; break; }
          }
        }
        // 1c) Angular Material mat-select / ng-select fallback
        if (!flags.amaSel) {
          try {
            var amaCand = document.querySelectorAll('mat-select, .mat-select-trigger, .ng-select-container, .ng-select');
            for (var a = 0; a < amaCand.length; a++) {
              var ac = amaCand[a];
              if (ac.dataset.cgAmaT === '1') { flags.amaSel = true; break; }
              var aWrap = ac.closest('mat-form-field, .mat-form-field, .ng-select, .form-group, div') || ac;
              var aTxt = ((aWrap && aWrap.innerText) || '').toLowerCase();
              if (!/(i\s*am\s*a?|register\s*as|am\s*a\b|registration\s*type|category)/.test(aTxt)) continue;
              if (/taxpayer/.test((ac.innerText || ac.textContent || '').toLowerCase())) { ac.dataset.cgAmaT = '1'; flags.amaSel = true; break; }
              ac.dataset.cgAmaT = '1';
              try { ac.click(); } catch (_) {}
              setTimeout(function () {
                try {
                  var opts = document.querySelectorAll('mat-option, .mat-option, [role="option"]');
                  for (var q = 0; q < opts.length; q++) {
                    var ot = (opts[q].innerText || opts[q].textContent || '').trim();
                    if (TAXPAYER_RE.test(ot)) { opts[q].click(); break; }
                  }
                } catch (_) {}
              }, 220);
              break;
            }
          } catch (_) {}
        }
      }

      // ---- 2) State/UT -> Uttar Pradesh ----
      if (!flags.stateSel) {
        // 2a) plain <select>
        var sels2 = document.querySelectorAll('select');
        for (var k = 0; k < sels2.length; k++) {
          var s2 = sels2[k];
          if (s2.dataset.cgUp === '1') { flags.stateSel = true; break; }
          var cur2 = s2.options && s2.options[s2.selectedIndex];
          var curTxt = cur2 ? String(cur2.text || '') : '';
          if (UP_RE.test(curTxt)) { s2.dataset.cgUp = '1'; flags.stateSel = true; break; }
          var target = findOption(s2, UP_RE);
          if (!target) continue; // UP option wala select nahi — koi aur field hai
          var isPlaceholder = !String(curTxt).trim() || /^(select|choose|--|state\b)/i.test(String(curTxt).trim());
          if (!isPlaceholder && cur2 && cur2.value) {
            // User ne khud koi aur state choose kiya — respect, dobara touch nahi karenge
            s2.dataset.cgUp = '1';
            flags.stateSel = true;
            continue;
          }
          setSelect(s2, target);
          s2.dataset.cgUp = '1';
          flags.stateSel = true;
          break;
        }
        // 2b) mat-select / ng-select fallback
        if (!flags.stateSel) {
          try {
            var stCand = document.querySelectorAll('mat-select, .mat-select-trigger, .ng-select-container, .ng-select');
            for (var m = 0; m < stCand.length; m++) {
              var sc = stCand[m];
              if (sc.dataset.cgUpT === '1') { flags.stateSel = true; break; }
              var sWrap = sc.closest('mat-form-field, .mat-form-field, .ng-select, .form-group, div') || sc;
              var sTxt = ((sWrap && sWrap.innerText) || '').toLowerCase();
              var scSelf = (sc.innerText || sc.textContent || '').toLowerCase();
              if (UP_RE.test(scSelf)) { sc.dataset.cgUpT = '1'; flags.stateSel = true; break; }
              if (!/(state|ut\b|ut\/ut|union|state\/ut|province)/.test(sTxt)) continue;
              sc.dataset.cgUpT = '1';
              try { sc.click(); } catch (_) {}
              setTimeout(function () {
                try {
                  var opts2 = document.querySelectorAll('mat-option, .mat-option, [role="option"]');
                  for (var w = 0; w < opts2.length; w++) {
                    var ot2 = (opts2[w].innerText || opts2[w].textContent || '').trim();
                    if (UP_RE.test(ot2) && ot2.length < 30) { opts2[w].click(); break; }
                  }
                } catch (_) {}
              }, 220);
              break;
            }
          } catch (_) {}
        }
      }

      // ---- 3) Email -> default ----
      if (!flags.email) {
        var em = document.querySelector(
          'input[type="email"], input[name*="email" i], input[id*="email" i], ' +
          'input[placeholder*="email" i], input[formcontrolname*="email" i]'
        );
        if (em) {
          if (!String(em.value || '').trim()) setText(em, EMAIL);
          try { em.dataset.cgEmail = '1'; } catch (_) {}
          flags.email = true;
        }
      }
    }

    // ── v6.3.75: Workbench (app page) se bulk autofill — Part A / Part B ──
    // __cgRegApplyRegDataRaw(json) — native bridge se; payload: {part, data, rule14a}
    // Sirf empty fields ya khud ke bhare (data-cgFilled) fields badalte hain —
    // user ki manually typed values hamesha safe rehti hain.

    function fillOne(el, value) {
      if (!el || value == null || value === '') return false;
      var v = String(value).trim();
      if (!v) return false;
      var cur = String(el.value || '').trim();
      if (cur && el.dataset && el.dataset.cgFilled !== '1') return false; // user-typed — respect
      if (el.tagName === 'SELECT') {
        var target = findOption(el, new RegExp('^' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'));
        if (!target) target = findOption(el, new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
        if (!target) return false;
        setSelect(el, target);
      } else {
        setText(el, v);
      }
      try { el.dataset.cgFilled = '1'; } catch (_) {}
      return true;
    }

    // Part A scanner shortcut. The legal-name caption itself mentions PAN, so
    // match each input's own label/attributes, never text from an entire row.
    var scannerWrites = new WeakMap();
    function scannerField(el) {
      var labels = Array.from(el.labels || []).map(function (label) { return label.textContent; });
      var ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/);
      ids.forEach(function (id) {
        var label = id && document.getElementById(id);
        if (label) labels.push(label.textContent);
      });
      if (!labels.length) {
        var parent = el.parentElement;
        for (var n = 0; parent && n < 3; n++, parent = parent.parentElement) {
          if (parent.querySelectorAll('input:not([type=hidden]),select,textarea').length !== 1) break;
          var local = parent.querySelector('label, .control-label, mat-label');
          if (local) { labels.push(local.textContent); break; }
        }
      }
      var caption = labels.concat([el.placeholder, el.getAttribute('aria-label'), el.title]).join(' ');
      var attrs = [el.id,el.name,el.getAttribute('formcontrolname'),el.getAttribute('ng-model'),el.getAttribute('data-ng-model')].join(' ');
      var hint = (caption + ' ' + attrs).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_\-.]+/g,' ').toLowerCase();
      if (/otp|captcha|password|verify|confirmation|alternate|father|trade\s*name|firm\s*name/.test(hint)) return null;
      if (/legal\s*name|\blgl?\s*nm\b|legal\s*nm|name\s*(?:of\s*(?:the\s*)?business|as\s*(?:mentioned\s*)?(?:in|on|per)\s*pan)/.test(hint)) return 'legalName';
      if (/permanent\s*account|\bpan(?:\s*(?:number|no|num))?\b/.test(hint)) return 'panNo';
      if (/\bmobile(?:\s*(?:number|no|num))?\b|\bmob\s*(?:num|no|ile|number)?\b/.test(hint)) return 'mobile';
      return null;
    }

    window.__cgFillRegistrationIdentity = function (values) {
      var candidates = {legalName:[], panNo:[], mobile:[]};
      document.querySelectorAll('input').forEach(function (el) {
        if (!/^(text|tel|number)$/.test(el.type) || el.closest('#__cgRegScanPanel, [hidden], [aria-hidden="true"]') ||
            !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') return;
        var key = scannerField(el);
        if (key) candidates[key].push(el);
      });
      var filled = 0, skipped = [];
      var titles = {legalName:'Legal Name', panNo:'PAN', mobile:'Mobile'};
      Object.keys(candidates).forEach(function (key) {
        var matches = candidates[key], el = matches[0], value = values[key];
        if (!value || matches.length !== 1 || !el.isConnected) { skipped.push(titles[key]); return; }
        if (el.value.trim() === value) { filled++; return; }
        // Never replace a manual correction or truncate a name to fit.
        if (el.disabled || el.readOnly || (el.value.trim() && scannerWrites.get(el) !== el.value) ||
            (el.maxLength >= 0 && value.length > el.maxLength)) { skipped.push(titles[key]); return; }
        setText(el, value);
        if (el.value.trim() === value) { scannerWrites.set(el, el.value); filled++; }
        else skipped.push(titles[key]);
      });
      return {filled:filled, skipped:skipped};
    };

    function findControl(matchers) {
      var cands = document.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="file"]), select, textarea');
      var best = null, bestScore = 0;
      for (var i = 0; i < cands.length; i++) {
        var el = cands[i];
        var hint = nearbyText(el);
        for (var m = 0; m < matchers.length; m++) {
          if (matchers[m].test(hint)) {
            var score = matchers[m].source.length;
            if (score > bestScore) { bestScore = score; best = el; }
            break;
          }
        }
      }
      return best;
    }

    var PART_A_MATCHERS = {
      legalName: [/legal\s*name/i, /name\s*of\s*(the\s*)?(business|proprietor|applicant)/i, /applicant\s*name/i],
      tradeName: [/trade\s*name/i, /business\s*name/i, /firm\s*name/i],
      panNo: [/permanent\s*account/i, /\bpan\s*(number|no|of)/i, /\bpan\b/i],
      email: [/e-?mail/i],
      mobile: [/mobile/i, /phone/i],
      dob: [/date\s*of\s*birth/i, /\bdob\b/i]
    };
    var PART_B_MATCHERS = {
      constitution: [/constitution/i, /type\s*of\s*(business|organisation|organization)/i],
      addr1: [/address\s*(line\s*)?1/i, /address\s*of\s*(the\s*)?(principal\s*)?place/i, /\baddress\b/i],
      addr2: [/address\s*(line\s*)?2/i, /building.*number|street/i],
      pincode: [/pin\s*code/i, /postal/i, /\bpin\b/i],
      state: [/state\s*\/?\s*ut/i, /\bstate\b/i],
      district: [/district/i, /city\s*\/?\s*town/i],
      hsnGoods: [/hsn.*goods/i, /goods.*hsn/i, /commodit/i],
      hsnServices: [/sac.*service/i, /service.*sac/i, /hsn.*service/i]
    };

    function applyRule14a(enabled) {
      try {
        var cands = document.querySelectorAll('select, input[type="radio"]');
        for (var i = 0; i < cands.length; i++) {
          var el = cands[i];
          var hint = nearbyText(el);
          if (!/aadhaar\s*auth/i.test(hint)) continue;
          if (el.tagName === 'SELECT') {
            var opt = findOption(el, enabled ? /\byes\b/i : /\bno\b/i);
            if (opt) { setSelect(el, opt); return true; }
          } else if (el.type === 'radio') {
            var val = String(el.value || '') + ' ' + String(el.id || '');
            if (enabled ? /\byes\b/i.test(val) : /\bno\b/i.test(val)) {
              if (!el.checked) { try { el.click(); } catch (_) {} }
              return true;
            }
          }
        }
      } catch (_) {}
      return false;
    }

    window.__cgRegApplyRegData = function (part, data, rule14a) {
      try {
        data = data || {};
        var matchers = (String(part).toUpperCase() === 'B') ? PART_B_MATCHERS : PART_A_MATCHERS;
        var filled = 0, missing = [];
        Object.keys(matchers).forEach(function (key) {
          var v = data[key];
          if (v == null || String(v).trim() === '') { return; }
          var el = findControl(matchers[key]);
          if (el && fillOne(el, v)) filled++;
          else missing.push(key);
        });
        if (String(part).toUpperCase() === 'B' && typeof rule14a === 'boolean') {
          applyRule14a(rule14a);
        }
        if (window.CloudGSTNative && window.CloudGSTNative.toast) {
          window.CloudGSTNative.toast('✅ Part ' + String(part || 'A') + ': ' + filled + ' fields portal me bhar gaye' + (missing.length ? ' — ' + missing.join(', ') + ' portal par mile nahi' : ''));
        }
        return { filled: filled, missing: missing };
      } catch (_) { return { filled: 0, missing: [] }; }
    };
    window.__cgRegApplyRegDataRaw = function (json) {
      try {
        var payload = JSON.parse(String(json || '{}'));
        return window.__cgRegApplyRegData(payload.part, payload.data, payload.rule14a);
      } catch (_) { return { filled: 0, missing: [] }; }
    };

    window.__cgRegStep = step;
    step();

    var iv = window.setInterval(function () {
      flags.tries++;
      if (flags.tries > MAX_TRIES || (flags.email && flags.stateSel && flags.amaSel)) {
        try { window.clearInterval(iv); } catch (_) {}
        return;
      }
      try { step(); } catch (_) {}
    }, 650);
  } catch (e) { /* best-effort — kabhi app ko break na kare */ }
})();
