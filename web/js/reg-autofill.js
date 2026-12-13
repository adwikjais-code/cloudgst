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
        var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        var desc = Object.getOwnPropertyDescriptor(proto, 'value');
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

    function step(recheck) {
      if (recheck === true) {
        // The portal can recreate the dropdowns after the first render.
        flags.amaSel = flags.stateSel = flags.email = false;
      } else if (++flags.tries > MAX_TRIES) return;

      // Part A defaults must not leak into a later address or contact step.
      if (currentSection() !== 'registration') return;
      // ---- 1) "I am a" -> Taxpayer ----
      if (!flags.amaSel) {
        // 1a) radio inputs
        var radios = document.querySelectorAll('input[type="radio"]');
        for (var i = 0; i < radios.length; i++) {
          var r = radios[i];
          if (!visiblePortalNode(r) || r.disabled) continue;
          var hint = controlHint(r) + ' ' + (r.value || '');
          if (looksLikeTaxpayer(hint)) {
            // Only default an empty group, never undo a manual role selection.
            var selected = r.name && Array.from(radios).some(function (other) {
              return other.checked && other.name === r.name && other.form === r.form;
            });
            if (!r.checked && !selected) { try { r.click(); } catch (_) {} }
            flags.amaSel = true;
            break;
          }
        }
        // 1b) plain <select>
        if (!flags.amaSel) {
          var sels = document.querySelectorAll('select');
          for (var j = 0; j < sels.length; j++) {
            var s = sels[j];
            if (!visiblePortalNode(s) || s.disabled) continue;
            var cur = s.options && s.options[s.selectedIndex];
            if (cur && looksLikeTaxpayer(cur.text || '')) { flags.amaSel = true; break; }
            var o = findOption(s, TAXPAYER_RE);
            if (o) {
              if (!cur || !cur.value || /^[-\s]*(?:please )?(select|choose|i am a)/i.test(cur.text)) setSelect(s, o);
              flags.amaSel = true;
              break;
            }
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
          if (!visiblePortalNode(s2) || s2.disabled) continue;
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
        var em = Array.from(document.querySelectorAll(
          'input[type="email"], input[name*="email" i], input[id*="email" i], ' +
          'input[placeholder*="email" i], input[formcontrolname*="email" i]'
        )).find(function (el) {
          return visiblePortalNode(el) && !el.disabled && !el.readOnly && !/otp|confirm|alternate|verify|captcha/.test(controlHint(el));
        });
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
    function controlHint(el) {
      var labels = Array.from(el.labels || []).map(function (label) {
        var copy = label.cloneNode(true);
        copy.querySelectorAll('select,textarea').forEach(function (node) { node.remove(); });
        return copy.textContent;
      });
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
      return (caption + ' ' + attrs).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_\-.\s]+/g,' ').toLowerCase().trim();
    }
    function scannerField(el) {
      var hint = controlHint(el);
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
      // Check before writing any identity field, including on a reused form.
      if (candidates.panNo.some(function (el) {
        var existing = el.value.trim().toUpperCase();
        return existing && existing !== values.panNo;
      })) return {filled:0, skipped:['PAN अलग है या अधूरा है — सही client और PAN जाँचें']};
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

    // Determine the current step from the live portal, not the order of tabs.
    // Always resolve targets again on click: Angular can replace the whole form.
    var sections = {
      registration: ['Legal Name, PAN और Mobile', /new registration|registration part a/],
      business: ['Business Details', /business details|details of business/],
      promoter: ['Promoter / Partners', /promoters?|partners?|proprietor details/],
      signatory: ['Authorized Signatory', /authori[sz]ed signator/],
      principal: ['Principal Place of Business', /principal place|principal business address/],
      goods: ['Goods & Services', /goods.{0,12}services|details of goods|details of services/],
      bank: ['Bank Accounts', /bank (?:account|details)/],
      verification: ['Verification', /^verification(?: details)?$/]
    };
    function visiblePortalNode(el) {
      return el.isConnected && !el.closest('#__cgRegScanPanel, #__cgDocumentView, [hidden], [aria-hidden="true"], [inert]') &&
        el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    }
    function sectionFrom(selector) {
      var found = new Set();
      document.querySelectorAll(selector).forEach(function (el) {
        if (!visiblePortalNode(el)) return;
        var text = (el.innerText || el.getAttribute('aria-label') || '').toLowerCase().replace(/^\s*\d+[.)\s-]*/, '').replace(/\s+/g,' ').trim();
        // The government masthead is present on every step. It is not the
        // Goods & Services tab. An inactive next-step caption is not an OTP form.
        if (text.length > 90 || /goods\s+(?:and|&)\s+services\s+tax\b/.test(text)) return;
        if (/additional place|authori[sz]ed representative|state specific|aadhaar authentication|otp verification/.test(text)) found.add('unsupported');
        else Object.keys(sections).forEach(function (key) { if (sections[key][1].test(text)) found.add(key); });
      });
      return found.size > 1 ? 'unsupported' : Array.from(found)[0];
    }
    function currentSection() {
      var active = sectionFrom('[aria-current="step"], [role="tab"][aria-selected="true"], [role="tab"].active, li.active, .nav-link.active, .step.active, .tab.active, .active-step');
      if (active && active !== 'registration') return active;
      var controls = Array.from(document.querySelectorAll('input:not([type=hidden]),select,textarea')).filter(visiblePortalNode);
      var hints = controls.map(controlHint);
      function has(re) { return hints.some(function (h) { return re.test(h); }); }
      var checked = controls.filter(function (el) { return el.type === 'radio' && el.checked; });
      if (checked.some(function (el) { return /temporary reference|\btrn\b/.test(controlHint(el)) || /^trn$/i.test(el.value); })) return 'unsupported';
      // User Credentials and OTP Verification both appear in the progress bar.
      // Prefer the visible first-step controls over those static captions.
      var newRegistration = checked.some(function (el) { return /new registration/.test(controlHint(el)); });
      var taxpayer = controls.some(function (el) { return el.tagName === 'SELECT' && findOption(el,TAXPAYER_RE); });
      var statePicker = controls.some(function (el) { return el.tagName === 'SELECT' && findOption(el,UP_RE); });
      var role = taxpayer || has(/i am a\b|registration type|register as/);
      var identity = has(/legal\s*name|\blgl?\s*nm\b|name of (the )?business/) && has(/\bpan\b|permanent account/);
      if ((newRegistration || role) && (identity || statePicker || has(/\bstate\b|e ?mail/))) return 'registration';
      var heading = active || sectionFrom('h1,h2,h3,h4,h5,legend,[role="heading"],.panel-title');
      if (heading && heading !== 'registration') return heading;
      if (has(/\bifsc\b/) && has(/account (?:no|number)/)) return 'bank';
      if (has(/constitution of business/) && has(/trade name/)) return 'business';
      if (has(/\b(hsn|sac)\b/)) return 'goods';
      if (has(/principal place of business/)) return 'principal';
      if (has(/name of (?:the )?authori[sz]ed signatory/) && has(/\bplace\b/)) return 'verification';
      if (identity || (heading === 'registration' && role)) return 'registration';
      return 'unsupported';
    }
    window.__cgRegistrationPage = function () {
      var key = currentSection();
      return {key:key, title:sections[key] ? sections[key][0] : 'Current Page'};
    };

    var contactRules = {
      panNo:/permanent account|\bpan(?: no| number| num)?\b/, mobile:/\bmobile\b|\bmob (?:no|num|number)\b/,
      email:/\be ?mail\b/, aadhaarNo:/\baadhaa?r(?: no| number| num)?\b/, dob:/date of birth|\bdob\b/,
      gender:/\bgender\b/, address:/\b(?:residential |full |complete )?address\b(?! line 2)/,
      pincode:/\bpin ?code\b|postal code/, state:/\bstate\b/, district:/\bdistrict\b/
    };
    var pageRules = {
      business:{firmName:/\b(?:trade|firm) name\b/, constitution:/constitution (?:of )?business|\bconstitution\b/},
      principal:{businessPin:/pin ?code|postal code/, businessDistrict:/district/, businessState:/\bstate\b/,
        businessBuilding:/building|house (?:no|number)|flat (?:no|number)|premises name/,
        businessStreet:/road|street|lane/, businessCity:/\bcity\b|town|village/, businessAddress:/\baddress\b(?! line 2)/},
      goods:{hsn:/\bhsn\b|harmonized system/, sac:/\bsac\b|service accounting code/},
      bank:{accountNo:/\b(?:bank )?(?:account|acct|acc) (?:no|number|num)\b/, ifsc:/\bifsc\b/},
      verification:{signer:/name of (?:the )?authori[sz]ed signatory|\bsignatory name\b|\bauthori[sz]ed signatory\b/, place:/\bplace\b/}
    };
    var attachmentRules = {
      principal:{light:/electricity bill|power bill|bijli/, khatauni:/khatauni|khasra/, consent:/consent|\bnoc\b/, rent:/rent agreement|lease agreement/},
      bank:{bank:/pass ?book|bank proof|proof of bank|cancelled cheque/},
      promoter:{photo:/\bphoto(?:graph)?\b/}, signatory:{photo:/\bphoto(?:graph)?\b/}
    };
    function matchField(section, el) {
      var hint = controlHint(el);
      if (/otp|one time|captcha|password|confirm|re enter|alternate|declaration|signature/.test(hint)) return null;
      if (section === 'principal' && /e ?mail|additional place|correspondence/.test(hint)) return null;
      var rules = pageRules[section];
      if (el.type === 'file') rules = attachmentRules[section];
      else if (section === 'promoter' || section === 'signatory') {
        var father = /father/.test(hint);
        var group = el.closest('fieldset,.form-group,.row');
        var title = group && group.querySelector(':scope > legend,:scope > label,:scope > .control-label');
        if (title && /father/i.test(title.textContent) && !group.querySelector('input[id*="pan" i]')) father = true;
        if (/spouse|mother|guardian|designation|director identification|passport|photo|upload/.test(hint)) return null;
        var part = hint.match(/\b(first|middle|last|sur)\s*(?:name|nm)\b/);
        if (part) return (father ? 'father' : 'pan') + ({first:'First',middle:'Middle',last:'Last',sur:'Last'})[part[1]];
        if (father) return /name/.test(hint) ? 'fatherName' : null;
        if (/full name|name of (?:the )?(?:person|promoter|partner|authori[sz]ed signatory)/.test(hint)) return 'legalName';
        if (/aadhaa?r auth|aadhaa?r enrol|aadhaa?r linked/.test(hint)) return null;
        if (/\be ?mail\b/.test(hint)) return 'email';
        rules = contactRules;
      }
      if (!rules) return null;
      var keys = Object.keys(rules).filter(function (key) { return rules[key].test(hint); });
      if (keys.length > 1 && section === 'principal' && keys.includes('businessAddress')) keys.splice(keys.indexOf('businessAddress'),1);
      return keys.length === 1 ? keys[0] : null;
    }
    function writePageField(el, value) {
      if (!value || !visiblePortalNode(el) || el.disabled || el.readOnly) return false;
      if (el.tagName === 'SELECT') {
        var options = Array.from(el.options).filter(function (o) { return !o.disabled && o.text.trim().toLowerCase() === value.toLowerCase(); });
        if (options.length !== 1) return false;
        if (el.selectedIndex === options[0].index) return true;
        if (el.value && !/^[-\s]*(?:please )?(?:select|choose)/i.test(el.options[el.selectedIndex].text) && scannerWrites.get(el) !== el.value) return false;
        setSelect(el,options[0]);
        if (el.selectedIndex !== options[0].index) return false;
      } else {
        if (el.type === 'date') value = value.replace(/^(\d{2})[/-](\d{2})[/-](\d{4})$/, '$3-$2-$1');
        if (el.value.trim() === value) return true;
        if ((el.value.trim() && scannerWrites.get(el) !== el.value) || (el.maxLength >= 0 && value.length > el.maxLength)) return false;
        setText(el,value);
        if (el.value.trim() !== value) return false;
      }
      scannerWrites.set(el,el.value);
      return true;
    }
    window.__cgFillRegistrationPage = async function (section, read, attach) {
      if (!sections[section] || currentSection() !== section) return null;
      if (section === 'registration') {
        step(true);
        if (currentSection() !== section) return null;
        return window.__cgFillRegistrationIdentity({legalName:read('legalName'),panNo:read('panNo'),mobile:read('mobile')});
      }
      var targets = new Map(), filled = 0, skipped = [], genders = [];
      document.querySelectorAll('input,textarea,select').forEach(function (el) {
        if (el.type === 'radio' && (section === 'promoter' || section === 'signatory') && visiblePortalNode(el) && /gender/i.test(controlHint(el))) genders.push(el);
        if (!visiblePortalNode(el) || (el.tagName === 'INPUT' && !/^(text|tel|number|date|email|search|file)$/.test(el.type))) return;
        var key = matchField(section,el);
        if (key) targets.set(key,targets.has(key) ? null : el);
      });
      // Do not mix the current scanner identity with a different existing PAN.
      var pan = targets.get('panNo');
      if (pan && pan.value.trim() && read('panNo') && pan.value.trim().toUpperCase() !== read('panNo')) {
        return {filled:0,skipped:['PAN अलग है — सही client चुनें']};
      }
      if (genders.length && !targets.has('gender')) {
        var gender = read('gender').toLowerCase();
        var choices = genders.filter(function (el) {
          return !el.disabled && gender && [gender,gender[0]].includes(el.value.toLowerCase());
        });
        if (choices.length === 1 && !genders.some(function (el) { return el.checked; })) choices[0].click();
        if (choices.length === 1 && choices[0].checked) filled++; else skipped.push('gender');
      }
      for (var entry of targets) {
        var key = entry[0], el = entry[1], ok = false;
        if (currentSection() !== section) return null;
        if (el && visiblePortalNode(el) && !el.disabled) {
          if (el.type === 'file') {
            if (!el.files.length) ok = await attach(key,el);
          } else ok = writePageField(el, read(key));
        }
        if (ok) filled++; else skipped.push(key);
      }
      return {filled:filled,skipped:skipped};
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
      if (flags.tries > MAX_TRIES || (flags.email && flags.stateSel && flags.amaSel)) {
        try { window.clearInterval(iv); } catch (_) {}
        return;
      }
      try { step(); } catch (_) {}
    }, 650);
  } catch (e) { /* best-effort — kabhi app ko break na kare */ }
})();
