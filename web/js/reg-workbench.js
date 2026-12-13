// =====================================================================================
// NEW GST REGISTRATION — Workbench (v6.3.75)
// pageNewRegMain ke liye: 📥 WhatsApp Quick Import + ✨ Smart Extract,
// Part A (TRN + Rule 14A) / Part B (Business/Address/HSN) + sticky Autofill Bar.
// Koi data kahin upload nahi hota — sab is device (localStorage) me hi rehta hai.
// =====================================================================================
(function () {
  'use strict';

  var STORE_KEY = 'cg_reg_workbench_v1';

  // 14 tracked fields — Part A (6) + Part B (8) — readiness "X/14 fields ready"
  var PART_A_FIELDS = [
    { key: 'legalName', id: 'regLegalName', label: 'Legal Name' },
    { key: 'tradeName', id: 'regTradeName', label: 'Trade / Business Name' },
    { key: 'panNo', id: 'regPanNo', label: 'PAN' },
    { key: 'email', id: 'regEmail', label: 'Email' },
    { key: 'mobile', id: 'regMobile', label: 'Mobile' },
    { key: 'dob', id: 'regDob', label: 'DOB (PAN)' }
  ];
  var PART_B_FIELDS = [
    { key: 'constitution', id: 'regConstitution', label: 'Constitution' },
    { key: 'addr1', id: 'regAddr1', label: 'Address Line 1' },
    { key: 'addr2', id: 'regAddr2', label: 'Address Line 2' },
    { key: 'pincode', id: 'regPincode', label: 'PIN Code' },
    { key: 'state', id: 'regState', label: 'State / UT' },
    { key: 'district', id: 'regDistrict', label: 'District' },
    { key: 'hsnGoods', id: 'regHsnGoods', label: 'HSN/SAC (Goods)' },
    { key: 'hsnServices', id: 'regHsnServices', label: 'HSN/SAC (Services)' }
  ];
  var ALL_FIELDS = PART_A_FIELDS.concat(PART_B_FIELDS);

  // GST state-code -> name (GSTIN ke first 2 digits se state guess)
  var GST_STATE_CODES = {
    '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
    '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
    '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
    '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
    '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
    '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
    '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
    '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
    '38': 'Ladakh'
  };

  var state = { fields: {}, rule14a: true };

  // ── persistence ──────────────────────────────────────────────────────────
  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') {
          if (p.fields && typeof p.fields === 'object') state.fields = p.fields;
          if (typeof p.rule14a === 'boolean') state.rule14a = p.rule14a;
        }
      }
    } catch (_) {}
  }
  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  // ── Smart Extract — free text se fields ─────────────────────────────────
  // (patterns reg-scan.js ke OCR parsers + etsy-parser extract ke hi hain — reuse)
  var PAN_RE = /\b([A-Z]{5}[0-9]{4}[A-Z])\b/;
  var GSTIN_RE = /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/;
  var EMAIL_RE = /\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i;

  function extractFromText(text) {
    var out = {};
    var t = String(text || '');
    // normalize: emojis/asterisks hatao, multi-space collapse
    var flat = t.replace(/\r/g, '\n').replace(/[ \t]+/g, ' ');

    // GSTIN -> PAN (chars 3-12) + state
    var gm = flat.match(GSTIN_RE);
    if (gm) {
      out.gstin = gm[1].toUpperCase();
      out.panNo = out.gstin.slice(2, 12).toUpperCase();
      out.state = GST_STATE_CODES[out.gstin.slice(0, 2)] || '';
    }

    var pm = flat.match(PAN_RE);
    if (pm) out.panNo = pm[1].toUpperCase();

    var em = flat.match(EMAIL_RE);
    if (em) out.email = em[1].toLowerCase();

    // Mobile: +91 / spaces / dashes ke saath bhi (10 digit 6-9 se shuru).
    // (v6.3.76 fix: ^|[^\d] guard — bank A/c jaise lambe digit runs se false mobile nahi banta)
    var mob = flat.match(/(?:^|[^\d])(?:\+?\d{1,3}[\s\-]?)?([6-9]\d{4})[\s\-]?(\d{5})(?!\d)/);
    if (mob) out.mobile = mob[1] + mob[2];

    // Pincode: labelled pehle, phir 6-digit (mobile se bacha hua)
    var pinm = flat.match(/(?:pin\s*code|pincode|zip|पिन)[^0-9]{0,12}([1-9]\d{5})/i) ||
      flat.replace(out.mobile || /\b\B/, ' ').match(/\b([1-9]\d{5})\b/);
    if (pinm) out.pincode = pinm[1];

    // Name: labelled "Name:" / "Legal Name:" / "Naam:" — trade/firm naam se bachate hue.
    // (v6.3.76 fix: \b guard — "Filename:" / "username:" jaise words me "name" match nahi hoga)
    var nameRe = /(?:(trade|firm|business|shop|company|d\/b)\s+)?\b(legal\s+name|client\s+name|applicant\s+name|name\s+of(?:\s+the)?\s+(?:business|proprietor|applicant|firm)|name|naam|नाम)\s*[:\-]\s*([^\n,;|]{3,60})/gi;
    var mm;
    while ((mm = nameRe.exec(flat))) {
      if (!mm[1]) { out.legalName = mm[3].replace(/[*_~]/g, '').trim(); break; }
    }
    if (!out.legalName) {
      // fallback: pehli line jo naam jaisi ho (2-4 words, mostly letters)
      var lines = flat.split('\n');
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i].replace(/[*_~]/g, '').trim();
        if (!ln || /[:\-@0-9]/.test(ln)) continue;
        if (PAN_RE.test(ln) || EMAIL_RE.test(ln)) continue;
        var words = ln.split(/\s+/);
        if (words.length >= 2 && words.length <= 5 && /^[\p{L}\s.]+$/u.test(ln)) { out.legalName = ln; break; }
      }
    }

    // Trade/Firm/Business name (v6.3.76: "firm name:" / "shop name:" jaise variants bhi)
    var tm = flat.match(/(?:firm(?:\s+name)?|trade\s*name|business\s*name|shop(?:\s+name)?|company(?:\s+name)?|d\/b\/?a|प्रतिष्ठा)\s*[:\-]\s*([^\n,;|]{3,60})/i);
    if (tm) out.tradeName = tm[1].replace(/[*_~]/g, '').trim();

    // DOB
    var dm = flat.match(/(?:dob|date\s*of\s*birth|जन्म\s*तिथि)[^0-9]{0,12}(\d{1,2}[\s\/\-.]\d{1,2}[\s\/\-.]\d{4}|\d{4}[\s\/\-.]\d{1,2}[\s\/\-.]\d{1,2})/i);
    if (dm) out.dob = dm[1];

    // Address: labelled block -> addr1/addr2 (+ state/district guess).
    // (v6.3.76 fix: "Email address:" / "Phone address:" jaise labels pehle hata do —
    // ye real address nahi hain, aur inka block aage ka asli Address kha jaata tha)
    var addrText = flat.replace(/(?:e-?mail|phone|mobile|web\s*site|url)\s+addr(?:ess)?\s*[:\-]?/gi, ' ');
    var am = addrText.match(/(?:address|pata|पता|addr)\s*[:\-]?\s*([\s\S]{4,220}?)(?=\n\s*\n|(?:pin|pincode|zip|mobile|phone|email|e-?mail|gst|pan|dob)\s*[:\-]|$)/i);
    if (am) {
      var block = am[1].replace(/[*_~]/g, '');
      var alines = block.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      if (alines.length) out.addr1 = alines[0].slice(0, 120);
      if (alines.length > 1) out.addr2 = alines.slice(1).join(', ').slice(0, 120);
      if (!out.state) {
        for (var code in GST_STATE_CODES) {
          var sname = GST_STATE_CODES[code];
          if (block.toLowerCase().indexOf(sname.toLowerCase()) >= 0) { out.state = sname; break; }
        }
      }
    }
    return out;
  }

  // ── UI helpers ──────────────────────────────────────────────────────────
  function el(id) { return document.getElementById(id); }

  function toast(msg) {
    try {
      if (typeof window.showToast === 'function') { window.showToast(msg); return; }
    } catch (_) {}
    try {
      var d = document.createElement('div');
      d.textContent = msg;
      d.style.cssText = 'position:fixed;bottom:88px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#0f172a;color:#fff;font:600 13px system-ui;padding:10px 16px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:90vw;';
      document.body.appendChild(d);
      setTimeout(function () { try { d.remove(); } catch (_) {} }, 3200);
    } catch (_) {}
  }

  function fieldValue(key) { return String(state.fields[key] || '').trim(); }

  function updateReadiness() {
    var filled = 0;
    ALL_FIELDS.forEach(function (f) { if (fieldValue(f.key)) filled++; });
    var pill = el('regReadyPill');
    if (pill) {
      pill.textContent = (filled ? '✅ ' : '') + filled + '/14 fields ready';
      pill.style.background = filled >= 12 ? '#dcfce7' : (filled >= 7 ? '#fef9c3' : '#f1f5f9');
      pill.style.color = filled >= 12 ? '#166534' : (filled >= 7 ? '#854d0e' : '#475569');
    }
  }

  function markMissing() {
    ALL_FIELDS.forEach(function (f) {
      var input = el(f.id);
      if (!input) return;
      var wrap = input.closest('.reg-field') || input.parentNode;
      if (!wrap || !wrap.classList) return;
      if (fieldValue(f.key)) wrap.classList.remove('reg-missing');
      else wrap.classList.add('reg-missing');
    });
  }

  function fillForm(extracted) {
    if (!extracted) return;
    var map = {
      legalName: extracted.legalName, tradeName: extracted.tradeName, panNo: extracted.panNo,
      email: extracted.email, mobile: extracted.mobile, dob: extracted.dob,
      pincode: extracted.pincode, state: extracted.state,
      addr1: extracted.addr1, addr2: extracted.addr2
    };
    Object.keys(map).forEach(function (k) {
      if (map[k]) state.fields[k] = map[k];
    });
    render();
    markMissing();
    updateReadiness();
    saveState();
  }

  function render() {
    ALL_FIELDS.forEach(function (f) {
      var input = el(f.id);
      if (input && input.value !== (state.fields[f.key] || '')) input.value = state.fields[f.key] || '';
    });
    updateReadiness();
  }

  // ── Run Part A / Part B Autofill (GST portal) ──────────────────────────
  function collectPart(part) {
    var keys = (part === 'A' ? PART_A_FIELDS : PART_B_FIELDS).map(function (f) { return f.key; });
    var data = {};
    keys.forEach(function (k) { data[k] = fieldValue(k); });
    return data;
  }

  function runAutofill(part) {
    var payload = { part: part, data: collectPart(part), rule14a: !!state.rule14a };
    var filled = Object.keys(payload.data).filter(function (k) { return payload.data[k]; }).length;
    if (!filled) {
      toast('⚠️ Part ' + part + ' ke fields khaali hain — pehle data bharein ya Smart Extract chalayein');
      markMissing();
      return;
    }
    var native = window.CloudGSTNative;
    if (native?.basketBridge && window.regBasket) {
      window.regBasket.launch([], payload).catch(function () { toast('Basket नहीं खुली।'); });
      return;
    }
    if (native && typeof native.openRegWithData === 'function') {
      try {
        native.openRegWithData(JSON.stringify(payload));
        toast('✅ Part ' + part + ' Autofill — GST portal me fill ho raha hai...');
        return;
      } catch (_) {}
    }
    // Fallback (old binary / web): clipboard + portal khol do
    try {
      var lines = Object.keys(payload.data).map(function (k) {
        return k + ': ' + (payload.data[k] || '-');
      }).join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(lines);
    } catch (_) {}
    try { if (window.openNewRegistration) window.openNewRegistration(); } catch (_) {}
    toast('⚠️ App update (v6.3.75) chahiye for 1-click autofill — data clipboard me copy hua hai');
  }

  // ── share-inbox / external entry points ─────────────────────────────────
  if (typeof window !== 'undefined') {
  window.__cgRegWorkbenchFill = function (extracted) {
    try {
      // {client, firm, gstin, address, pin, rawText...} — etsy-parser ke extract shape ko map karo
      var e = extracted || {};
      var mapped = {
        legalName: e.legalName || e.client || '',
        tradeName: e.tradeName || (e.firm && e.firm !== '-' ? e.firm : ''),
        panNo: e.panNo || (e.gstin ? String(e.gstin).slice(2, 12).toUpperCase() : ''),
        email: e.email || '',
        mobile: e.mobile || '',
        dob: e.dob || '',
        pincode: e.pincode || e.pin || '',
        state: e.state || '',
        addr1: e.addr1 || (e.address ? String(e.address).split('\n')[0] : ''),
        addr2: e.addr2 || ''
      };
      if (e.rawText) {
        var t = extractFromText(e.rawText);
        Object.keys(t).forEach(function (k) { if (!mapped[k]) mapped[k] = t[k]; });
      }
      fillForm(mapped);
      var tab = el('navPageNewRegBtn');
      if (tab) try { tab.click(); } catch (_) {}
      toast('📥 Registration form me data bhar diya — check karke Autofill chalayein');
    } catch (_) {}
  };
  }

  // ── init ────────────────────────────────────────────────────────────────
  function install() {
    loadState();

    ALL_FIELDS.forEach(function (f) {
      var input = el(f.id);
      if (!input) return;
      input.addEventListener('input', function () {
        state.fields[f.key] = input.value;
        var wrap = input.closest('.reg-field') || input.parentNode;
        if (wrap && wrap.classList && input.value.trim()) wrap.classList.remove('reg-missing');
        updateReadiness();
        saveState();
      });
    });

    var extractBtn = el('regSmartExtractBtn');
    if (extractBtn) extractBtn.addEventListener('click', function () {
      var ta = el('regImportText');
      var txt = ta ? ta.value : '';
      if (!String(txt || '').trim()) {
        toast('⚠️ Pehle WhatsApp se text paste karein');
        return;
      }
      var e = extractFromText(txt);
      fillForm(e);
      var got = Object.keys(e).length;
      toast(got ? '✨ Smart Extract: ' + got + ' fields mil gaye — missing ko halka highlight kiya' : '⚠️ Kuch nahi mila — text check karein');
    });

    var clearBtn = el('regPasteClearBtn');
    if (clearBtn) clearBtn.addEventListener('click', function () {
      var ta = el('regImportText');
      if (ta) ta.value = '';
    });

    var yes = el('regRule14AYes'), no = el('regRule14ANo');
    function paint14a() {
      if (yes) { yes.classList.toggle('reg-14a-on', !!state.rule14a); yes.classList.toggle('reg-14a-off', !state.rule14a); }
      if (no) { no.classList.toggle('reg-14a-on', !state.rule14a); no.classList.toggle('reg-14a-off', !!state.rule14a); }
    }
    if (yes) yes.addEventListener('click', function () { state.rule14a = true; paint14a(); saveState(); });
    if (no) no.addEventListener('click', function () { state.rule14a = false; paint14a(); saveState(); });
    paint14a();

    window.regWorkbench = {
      export: function () {
        var fields = {};
        ALL_FIELDS.forEach(function (f) { if (typeof state.fields[f.key] === 'string') fields[f.key] = state.fields[f.key]; });
        return {fields:fields,rule14a:state.rule14a};
      },
      replace: function (form) {
        state = {fields:{}, rule14a:form.rule14a !== false};
        ALL_FIELDS.forEach(function (field) {
          if (typeof form.fields[field.key] === 'string') state.fields[field.key] = form.fields[field.key];
        });
        if (el('regImportText')) el('regImportText').value = '';
        saveState(); render(); paint14a();
      }
    };
    var runA = el('regRunPartABtn');
    if (runA) runA.addEventListener('click', function () { runAutofill('A'); });
    var runB = el('regRunPartBBtn');
    if (runB) runB.addEventListener('click', function () { runAutofill('B'); });

    render();
    updateReadiness();
    // (v6.3.76: markMissing() hata diya — ab sirf Smart Extract / autofill ke baad
    // missing fields highlight hote hain; fresh page load par saara amber nahi)
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', install, { once: true });
    } else {
      install();
    }
  }

  // ── Node test exports (parsers) ─────────────────────────────────────────
  if (typeof module === 'object' && module.exports) {
    module.exports = { extractFromText: extractFromText, GST_STATE_CODES: GST_STATE_CODES, PART_A_FIELDS: PART_A_FIELDS, PART_B_FIELDS: PART_B_FIELDS };
  }
})();
