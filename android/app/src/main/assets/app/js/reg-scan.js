// New GST Registration — PAN / Aadhaar Scanner (on-device, nothing uploaded)
//
// In-app registration browser me drag panel khulta hai jisme:
//   - 📷 PAN Scan + 📷 Aadhaar (Dono sides ek saath) buttons (camera ya gallery)
//   - OCR/QR decoding sirf device pe hota hai; image kabhi kisi server pe NAHI jati
//   - Extracted fields (naam, pita ka naam — first/last, PAN no, DOB, gender,
//     address, Aadhaar no) editable hain aur device pe SAVE hote hain
//     (clear karne ke liye 🗑️ Clear button)
//   - GST form me field focus karke us row ke "⤵" pe click karein — value type ho jayegi
//
// Node tests ke liye parsing functions module.exports se bhi available hain.

(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  root.CloudGSTRegScan = api;
  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { api.installUI(); }, { once: true });
    } else {
      api.installUI();
    }
  } catch (e) { try { api.installUI(); } catch (_) {} }
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
  var AADHAAR_RE = /\b(\d{4})[- ]?(\d{4})[- ]?(\d{4})\b/;

  // ---------- pure helpers (node-testable) ----------

  function normSpaces(s) {
    return String(s == null ? '' : s).replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
  }

  function splitName(full) {
    var toks = normSpaces(String(full || '').toUpperCase()).split(/\s+/).filter(Boolean);
    if (!toks.length) return { first: '', middle: '', last: '' };
    if (toks.length === 1) return { first: toks[0], middle: '', last: '' };
    if (toks.length === 2) return { first: toks[0], middle: '', last: toks[1] };
    return { first: toks[0], middle: toks.slice(1, -1).join(' '), last: toks[toks.length - 1] };
  }

  function formatAadhaar(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (d.length === 12) return d.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
    return d;
  }

  function normGender(g) {
    var t = String(g || '').trim().toUpperCase();
    if (!t) return '';
    if (/^(M\b|MALE|पुरुष)/.test(t)) return 'Male';
    if (/^(F\b|FEMALE|महिला)/.test(t)) return 'Female';
    if (/TRANS/.test(t)) return 'Transgender';
    return '';
  }

  // PAN ka strict regex + OCR confusable repair (O<->0, I/L<->1, S<->5, Z<->2, B<->8, G<->6, A<->4, E<->3)
  var PAN_TO_DIGIT = { O: '0', I: '1', L: '1', S: '5', Z: '2', B: '8', G: '6', A: '4', E: '3', T: '7', Q: '9' };
  var PAN_TO_LETTER = { '0': 'O', '1': 'I', '5': 'S', '2': 'Z', '8': 'B', '6': 'G', '4': 'A', '3': 'E', '7': 'T', '9': 'Q' };

  function repairPanTokenCost(tok) {
    var t = String(tok || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (t.length !== 10) return null;
    var out = [];
    var cost = 0;
    for (var i = 0; i < 10; i++) {
      var ch = t.charAt(i);
      var isLetterPos = (i < 5 || i === 9);
      if (isLetterPos) {
        if (/[A-Z]/.test(ch)) { out.push(ch); }
        else if (PAN_TO_LETTER[ch]) { out.push(PAN_TO_LETTER[ch]); cost++; }
        else { return null; }
      } else {
        if (/[0-9]/.test(ch)) { out.push(ch); }
        else if (PAN_TO_DIGIT[ch]) { out.push(PAN_TO_DIGIT[ch]); cost++; }
        else { return null; }
      }
    }
    var cand = out.join('');
    return PAN_RE.test(cand) ? { pan: cand, cost: cost } : null;
  }

  function findPan(raw) {
    var text = String(raw || '').toUpperCase();
    var strict = text.match(PAN_RE);
    if (strict) return strict[0];
    var tokens = text.match(/[A-Z0-9]{10,12}/g) || [];
    var best = null;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      for (var off = 0; off + 10 <= t.length; off++) {
        var r = repairPanTokenCost(t.substr(off, 10));
        if (r && (!best || r.cost < best.cost)) best = r;
      }
    }
    return best ? best.pan : '';
  }

  function isLikelyPanNameLine(l) {
    var t = normSpaces(l).toUpperCase();
    if (!/^[A-Za-z][A-Za-z .'&()-]{1,58}$/.test(t)) return false;
    if (t.replace(/[^A-Za-z]/g, '').length < 2) return false;
    // Lambe/khaas label words substring se, chhote words (DOB/TAX/NAME...) sirf poore shabd ke roop me — warna DOBHAL, TAXAK jaise asli naam reject ho jate the
    if (/(INCOME|DEPARTMENT|GOVT|GOVERNMENT|PERMANENT|ACCOUNT|NUMBER|FATHER|MOTHER|SIGNATURE|PANCARD|PAN\s*CARD)/.test(t)) return false;
    if (/\b(TAX|INDIA|DOB|NAME|DATE|BIRTH|CARD|VALID|APPLIED|ISSUE)\b/.test(t)) return false;
    return true;
  }

  function isLikelyAadhaarNameLine(l) {
    var t = normSpaces(l);
    if (!/^[A-Za-z][A-Za-z .'&()-]{1,58}$/.test(t)) return false;
    var up = t.toUpperCase();
    // Chhote words (VID/MALE/QR...) poore shabd ke roop me — warna VIDYA, DAVID, KAMALE jaise asli naam reject ho jate the
    if (/(GOVERNMENT|UIDAI|UNIQUE|IDENTIFICATION|AUTHORITY|AADHAAR|ENROLMENT|ENROLLMENT|DOWNLOAD|ADHIKAR)/.test(up)) return false;
    if (/\b(INDIA|DOB|MALE|FEMALE|VID|HELP|VALID|SECURE|QR|GENERATED|ISSUE|MERA)\b/.test(up)) return false;
    if (/^(DOB|YOB|MALE|FEMALE|TRANSGENDER)\b/.test(up)) return false;
    if (/^\d/.test(up)) return false;
    return true;
  }

  // PAN card anchors: 'नाम / Name', 'Father's Name', 'Date of Birth' — in marker lines ke AAS-PAAS ke 2-3 hi line hain asal values
  function isCardholderMarker(l) {
    var t = normSpaces(l).toUpperCase();
    if (/FATHER|पिता|PITA\b/.test(t)) return false;
    return /(^|[^A-Z])NAME\b/.test(t);
  }
  function isFatherMarker(l) {
    var t = normSpaces(l).toUpperCase();
    return /FATHER|पिता/.test(t);
  }
  function isDobMarker(l) {
    var t = normSpaces(l).toUpperCase();
    return /DATE\s*OF\s*BIRTH|DOB|जन्म|\bBIRTH\b/.test(t);
  }
  function idxOfFirstLine(lines, pred) {
    for (var i = 0; i < lines.length; i++) { if (pred(lines[i])) return i; }
    return -1;
  }
  // window me se SABSE LAMBA name-line chuno (signature junk jaise "ARE TRA" se bachao)
  function pickAnchoredLine(lines, startIdx, endIdx) {
    var best = null, bestScore = 0;
    var hi = Math.min(lines.length, Math.max(startIdx, endIdx));
    for (var i = startIdx; i < hi; i++) {
      var l = lines[i];
      if (!isLikelyPanNameLine(l)) continue;
      var letters = (l.match(/[A-Za-z]/g) || []).length;
      if (letters > bestScore) { bestScore = letters; best = l; }
    }
    return best;
  }

  // PAN 2.0 QR payload parser: structured markers (pan/dob/name) dhoondho.
  // Signed blob (>60 chars) me bina marker ke PAN-pattern stray hota hai (signature ke andar) — use weak maano.
  function parsePanQrPayload(qr) {
    var q = String(qr || '');
    if (!q.trim()) return null;
    var out = {};
    var panByMarker = q.match(/(?:pan(?:\s*(?:number|no|card|id|number_number))?|pan_nbr|panNumber)["'\s:=]{0,15}([A-Za-z]{5}[0-9]{4}[A-Za-z])/i);
    var panAll = q.match(/[A-Za-z]{5}[0-9]{4}[A-Za-z]/g) || [];
    var panNo = panByMarker ? panByMarker[1].toUpperCase()
      : (panAll.length === 1 ? panAll[0].toUpperCase() : '');
    if (panNo) { out.panNo = panNo; out.panByMarker = !!panByMarker; out.panAmbiguous = !panByMarker && (panAll.length > 1 || q.length > 60); }
    var dobM = q.match(/(?:dob|dateOfBirth|birth(?:Date)?|dtBirth)["'\s:=]{0,15}(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})/i);
    if (dobM) {
      var dm = dobM[1].match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
      out.dob = dm[1].padStart(2, '0') + '/' + dm[2].padStart(2, '0') + '/' + dm[3];
    }
    var nameM = q.match(/(?:^|[^a-z])name["'\s:=]{0,12}([A-Za-z][A-Za-z .'-]{2,58})/i);
    if (nameM) {
      var sn = splitName(nameM[1].toUpperCase());
      out.panFirst = sn.first; out.panMiddle = sn.middle; out.panLast = sn.last;
    }
    var fatherM = q.match(/father(?:'|\s*\w{0,6}\s*)?name["'\s:=]{0,12}([A-Za-z][A-Za-z .'-]{2,58})/i)
      || q.match(/fatherName["'\s:=]{0,12}([A-Za-z][A-Za-z .'-]{2,58})/i);
    if (fatherM) {
      var s2 = splitName(fatherM[1].toUpperCase());
      out.fatherFirst = s2.first; out.fatherMiddle = s2.middle; out.fatherLast = s2.last;
    }
    return Object.keys(out).length ? out : null;
  }

  function parsePanText(raw) {
    var text = String(raw || '').replace(/ /g, ' ');
    var out = {
      panNo: '', dob: '',
      panFirst: '', panMiddle: '', panLast: '',
      fatherFirst: '', fatherMiddle: '', fatherLast: ''
    };
    out.panNo = findPan(text);
    var lines = text.split(/\r?\n/).map(normSpaces).filter(Boolean);

    var nameMark = idxOfFirstLine(lines, isCardholderMarker);
    var fatherMark = idxOfFirstLine(lines, isFatherMarker);
    var dobMark = idxOfFirstLine(lines, isDobMarker);

    // DOB seedha marker window me dikhta hai (lines[dobMark..+2])
    if (dobMark >= 0) {
      var dobEnd = Math.min(lines.length - 1, dobMark + 2);
      for (var di = dobMark; di <= dobEnd; di++) {
        var dmatch = lines[di].match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/);
        if (dmatch) {
          out.dob = dmatch[1].padStart(2, '0') + '/' + dmatch[2].padStart(2, '0') + '/' + dmatch[3];
          break;
        }
      }
    }
    if (!out.dob) {
      var dmatch2 = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/);
      if (dmatch2) out.dob = dmatch2[1].padStart(2, '0') + '/' + dmatch2[2].padStart(2, '0') + '/' + dmatch2[3];
    }

    var cardholderLine = null;
    if (nameMark >= 0) {
      var endName = (fatherMark > nameMark) ? fatherMark : (dobMark > nameMark ? dobMark : nameMark + 4);
      cardholderLine = pickAnchoredLine(lines, nameMark + 1, endName);
      if (cardholderLine) {
        var s = splitName(cardholderLine);
        out.panFirst = s.first; out.panMiddle = s.middle; out.panLast = s.last;
      }
    }
    if (fatherMark >= 0) {
      var endFather = (dobMark > fatherMark) ? dobMark : fatherMark + 4;
      var fatherLine = pickAnchoredLine(lines, fatherMark + 1, endFather);
      if (fatherLine && fatherLine !== cardholderLine) {
        var s2 = splitName(fatherLine);
        out.fatherFirst = s2.first; out.fatherMiddle = s2.middle; out.fatherLast = s2.last;
      }
    }

    // Anchored parse na ho paya to generic fallback (multi-word priority)
    var candidates = lines.filter(isLikelyPanNameLine);
    var multi = candidates.filter(function (l) { return l.split(/\s+/).filter(Boolean).length >= 2; });
    var singles = candidates.filter(function (l) { return l.split(/\s+/).filter(Boolean).length < 2; });
    var nameLines = multi.concat(singles);
    if (!out.panFirst && nameLines.length) {
      var s3 = splitName(nameLines[0]);
      cardholderLine = nameLines[0];
      out.panFirst = s3.first; out.panMiddle = s3.middle; out.panLast = s3.last;
    }
    if (!out.fatherFirst && nameLines.length) {
      var fatherCand = null;
      for (var i = 0; i < nameLines.length; i++) {
        if (nameLines[i] !== cardholderLine) { fatherCand = nameLines[i]; break; }
      }
      if (fatherCand) {
        var s4 = splitName(fatherCand);
        out.fatherFirst = s4.first; out.fatherMiddle = s4.middle; out.fatherLast = s4.last;
      }
    }
    return out;
  }

  function looksLikeSecureQr(qr) {
    var t = String(qr || '').trim().replace(/\s+/g, '');
    return /^[A-Za-z0-9+/_-]{80,}={0,3}$/.test(t);
  }

  // ---------- pure-JS DEFLATE / GZIP (iOS 15–16.3 me DecompressionStream nahi hota) ----------
  // Aadhaar secure QR = base64(gzip(deflate(XML))) — QR hi ground truth hai (naam/address/state/district).
  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

  function inflateRawBytes(buf) {
    var pos = 0, bitbuf = 0, bitcnt = 0, out = [];
    function bits(n) {
      while (bitcnt < n) {
        if (pos >= buf.length) throw new Error('inflate eof');
        bitbuf |= buf[pos++] << bitcnt;
        bitcnt += 8;
      }
      var v = bitbuf & ((1 << n) - 1);
      bitbuf >>>= n; bitcnt -= n;
      return v;
    }
    function mkTable(lengths) {
      var max = 0, i, counts = [], offs = [], codes = {};
      for (i = 0; i < lengths.length; i++) if (lengths[i] > max) max = lengths[i];
      for (i = 0; i <= max; i++) counts[i] = 0;
      for (i = 0; i < lengths.length; i++) counts[lengths[i]]++;
      counts[0] = 0;
      var code = 0;
      for (i = 1; i <= max; i++) { code = (code + counts[i - 1]) << 1; offs[i] = code; }
      for (i = 0; i < lengths.length; i++) {
        if (lengths[i]) { codes[lengths[i] + ',' + offs[lengths[i]]] = i; offs[lengths[i]]++; }
      }
      return { max: max, codes: codes };
    }
    function sym(t) {
      var code = 0;
      for (var len = 1; len <= t.max; len++) {
        code = (code << 1) | bits(1);
        var v = t.codes[len + ',' + code];
        if (v !== undefined) return v;
      }
      throw new Error('inflate bad code');
    }
    var fixedLit = (function () {
      var l = [];
      for (var i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
      return mkTable(l);
    })();
    var fixedDist = (function () { var l = []; for (var i = 0; i < 30; i++) l[i] = 5; return mkTable(l); })();

    var finalBlock = 0;
    while (!finalBlock) {
      finalBlock = bits(1);
      var type = bits(2);
      var lit = fixedLit, dist = fixedDist, i;
      if (type === 0) {                                  // stored
        bitcnt = 0; bitbuf = 0;
        var len = buf[pos] | (buf[pos + 1] << 8);
        pos += 4;
        for (i = 0; i < len; i++) out.push(buf[pos++]);
        continue;
      }
      if (type === 2) {                                  // dynamic huffman
        var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        var order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        var clen = [], k;
        for (k = 0; k < 19; k++) clen[k] = 0;
        for (k = 0; k < hclen; k++) clen[order[k]] = bits(3);
        var ctree = mkTable(clen);
        var lens = [], guard = 0;
        while (lens.length < hlit + hdist) {
          if (++guard > hlit + hdist + 64) throw new Error('inflate len loop');
          var symv = sym(ctree);
          if (symv < 16) lens.push(symv);
          else if (symv === 16) { var prev = lens[lens.length - 1] || 0, r16 = bits(2) + 3; while (r16--) lens.push(prev); }
          else if (symv === 17) { var r17 = bits(3) + 3; while (r17--) lens.push(0); }
          else { var r18 = bits(7) + 11; while (r18--) lens.push(0); }
        }
        lit = mkTable(lens.slice(0, hlit));
        dist = mkTable(lens.slice(hlit, hlit + hdist));
      } else if (type !== 1) {
        throw new Error('inflate bad block type');
      }
      for (;;) {
        var v = sym(lit);
        if (v === 256) break;                            // end of block
        if (v < 256) { out.push(v); continue; }
        v -= 257;
        var copyLen = LEN_BASE[v] + bits(LEN_EXTRA[v]);
        var dsym = sym(dist);
        var copyDist = DIST_BASE[dsym] + bits(DIST_EXTRA[dsym]);
        var from = out.length - copyDist;
        if (from < 0) throw new Error('inflate bad distance');
        for (var q = 0; q < copyLen; q++) out.push(out[from + q]);
      }
    }
    return out;
  }

  function gunzipBytes(buf) {
    if (buf.length > 18 && buf[0] === 0x1f && buf[1] === 0x8b) {            // gzip
      var flg = buf[3], p = 10;
      if (flg & 0x04) p += 2 + (buf[p] | (buf[p + 1] << 8));               // FEXTRA
      if (flg & 0x08) { while (p < buf.length && buf[p] !== 0) p++; p++; } // FNAME
      if (flg & 0x10) { while (p < buf.length && buf[p] !== 0) p++; p++; } // FCOMMENT
      if (flg & 0x02) p += 2;                                              // FHCRC
      return inflateRawBytes(buf.subarray(p));
    }
    if (buf.length > 6 && (buf[0] & 0x0f) === 8 && (((buf[0] << 8) | buf[1]) % 31) === 0) {
      return inflateRawBytes(buf.subarray(2));                             // zlib wrapper
    }
    return inflateRawBytes(buf);                                           // raw deflate
  }

  function decodeSecureAadhaarQr(qr) {
    // Secure QR = base64(gzip|deflate(XML)). Pehle pure-JS path (iOS 15+ sab par chalta hai),
    // phir DecompressionStream backup — dono fail ho to null.
    return new Promise(function (resolve) {
      try {
        if (typeof atob !== 'function') return resolve(null);
        var b64 = String(qr || '').trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        var bin = atob(b64);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;

        var decodeBytes = function (u8) {
          try {
            var txt = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(u8));
            return parseAadhaarQrXml(txt);
          } catch (_) { return null; }
        };

        // 1) pure-JS inflate (gzip / zlib / raw deflate)
        try {
          var jsParsed = decodeBytes(gunzipBytes(bytes));
          if (jsParsed) return resolve(jsParsed);
        } catch (_) {}

        // 2) platform DecompressionStream (iOS 16.4+ / modern browsers)
        if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined') return resolve(null);
        var formats = ['gzip', 'deflate', 'deflate-raw'];
        var idx = 0;
        function tryNext() {
          if (idx >= formats.length) return resolve(null);
          var fmt = formats[idx++];
          try {
            var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(fmt));
            new Response(stream).arrayBuffer().then(function (ab) {
              var parsed = decodeBytes(new Uint8Array(ab));
              if (parsed) return resolve(parsed);
              tryNext();
            }, function () { tryNext(); });
          } catch (_) { tryNext(); }
        }
        tryNext();
      } catch (_) { resolve(null); }
    });
  }

  // Scan process hone ke baad async secure-QR decode — mili to structured fields seedha fill
  function enhanceAadhaarSecureQr(kind, qr) {
    try {
      if (kind !== 'aadhaar') return;
      if (!qr || parseAadhaarQrXml(qr) || !looksLikeSecureQr(qr)) return;
      decodeSecureAadhaarQr(qr).then(function (parsed) {
        if (!parsed) return;
        applyParsed('aadhaar', parsed);
        renderFields();
        saveScan();
        setStatus('Secure QR decode ✓ — Aadhaar fields fill ho gaye (naam/DOB/gender/address/UID/PIN) — verify karke ⤵ se bharein.');
      });
    } catch (_) {}
  }

  function parseAadhaarQrXml(xmlText) {
    var s = String(xmlText || '');
    if (!/PrintLetterBarcodeData/i.test(s)) return null;
    function attr(name) {
      var m = s.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*"([^"]*)"', 'i'));
      return m ? normSpaces(m[1]) : '';
    }
    var uid = attr('uid');
    var name = attr('name');
    if (!uid && !name) return null;
    var aadhaarNo = /[x*]/i.test(uid) ? uid.replace(/\s+/g, ' ').trim().toUpperCase() : formatAadhaar(uid);
    var co = attr('co'), house = attr('house'), street = attr('street'), lm = attr('lm'), loc = attr('loc'), vtc = attr('vtc'), dist = attr('dist'), state = attr('state');
    var addr = [co, house, street, lm, loc, vtc, dist, state].filter(Boolean).join(', ');
    var dobA = attr('dob'), yob = attr('yob');
    var dob = dobA || (yob ? '01/01/' + yob : '');
    var sn = splitName((name || '').toUpperCase());
    return {
      aadhaarNo: aadhaarNo,
      aadhaarFirst: sn.first, aadhaarMiddle: sn.middle, aadhaarLast: sn.last,
      gender: normGender(attr('gender')),
      dob: dob,
      address: addr,
      pincode: attr('pc'),
      state: state,
      district: dist
    };
  }

  // ---------- Aadhaar NAAM line pick ----------
  // iOS Vision ka output har card/photo pe alag hota hai: kabhi "नाम / Name" label alag line me,
  // kabhi Hindi naam + English naam alag-alag lines, kabhi dono ek hi line me, kabhi English-only.
  // Pehle sirf "Devanagari line ke agle 2 Latin lines" wala rule tha — usme naam blank/galat aa jata tha.
  var AADHAAR_NAME_LABEL_RE = /^(?:नाम|na[rmn][nm]?[eo])\s*(?:\/\s*(?:नाम|na[rmn][nm]?[eo]))?\s*[:\-–.|]?\s*/i;
  var AADHAAR_NAME_JUNK_LONG_RE = /(GOVERNMENT|GOVT|UIDAI|UNIQUE|IDENTIFICATION|AUTHORITY|AADHAAR|ENROL|DOWNLOAD|ADHIKAR|ADDRESS|TRANSGENDER|SIGNATURE|S\/O|D\/O|W\/O|C\/O)/i;
  var AADHAAR_NAME_JUNK_WORD_RE = /\b(INDIA|DOB|YOB|MALE|FEMALE|VID|HELP|VALID|SECURE|QR|GENERATED|ISSUE|MERA|PRINT|DATE|NAME|BIRTH|BHARAT|TEL|MOB|EMAIL|CARE|GRIEVANCE|TOTAL|PLEASE|PROOF|IDENTITY|CITIZEN)\b/i;

  // Line se sirf Latin naam-tokens nikalo — Hindi label/naam hata do ("नाम / Name अविनाश" -> [])
  function latinNameTokens(l) {
    var s = normSpaces(l).replace(AADHAAR_NAME_LABEL_RE, '');
    s = s.replace(/[\/|]\s*(?:नाम|na[rm]e|पता|address)\b/gi, ' ');
    var toks = s.replace(/[\u0900-\u097F]+/g, ' ').split(/\s+/).filter(Boolean);
    return toks.filter(function (t) { return /^[A-Za-z][A-Za-z.'&()-]{0,24}$/.test(t); });
  }
  // Valid naam candidate (uppercase) ya '' — labels/junk/sentence lines reject
  function aadhaarNameCandidate(l) {
    // S/O, C/O, W/O, D/O, FATHER... wali line kabhi cardholder ka naam nahi hoti
    if (/(?:^|[\s(])(?:S|C|W|D)\s*\/\s*[OW]\b|\bFATHER\b|\bMOTHER\b|\bSPOUSE\b|\bHUSBAND\b/i.test(normSpaces(l))) return '';
    var toks = latinNameTokens(l);
    if (!toks.length) return '';
    var up = toks.join(' ').toUpperCase();
    if (!/^[A-Z][A-Z .'&()-]{1,58}$/.test(up)) return '';
    if (AADHAAR_NAME_JUNK_LONG_RE.test(up) || AADHAAR_NAME_JUNK_WORD_RE.test(up)) return '';
    if (up.replace(/[^A-Z]/g, '').length < 3) return '';
    if (toks.length > 5) return '';                       // 5 se zyada shabd = address/sentence line
    return up;
  }
  // "Name" / "नाम / Name" type label line (naam khud is line me nahi)
  function isAadhaarNameMarker(l) {
    var s = normSpaces(l);
    if (!s || !/(?:नाम|na[rmn][nm]?[eo])/i.test(s)) return false;
    var rest = s.replace(/[\u0900-\u097F]+/g, ' ').replace(/na[rmn][nm]?[eo]/gi, ' ').replace(/[\/|:\-–.,]+/g, ' ').trim();
    return rest === '';
  }
  function pickAadhaarName(lines) {
    var i, j;
    // 0) Explicit "Name"/"नाम" marker (OCR typo Narne/Namo bhi) — usi line ka remainder, warna agle 3 lines
    for (i = 0; i < lines.length; i++) {
      if (!/(?:नाम|na[rmn][nm]?[eo])/i.test(lines[i])) continue;
      var same = aadhaarNameCandidate(lines[i]);
      if (same) return same;                              // "Name: Avinash Kumar"
      if (!isAadhaarNameMarker(lines[i])) continue;
      for (j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        var cm = aadhaarNameCandidate(lines[j]);
        if (cm) return cm;
      }
    }
    // 1) Hindi naam line ke turant baad wali English line — Aadhaar ka printed layout yahi hai.
    //    (Ye SABSE bharosemand signal hai: Vision ka pass kabhi Hindi lines ko Latin gibberish
    //     me padh leta hai, aur "sabse lambi line" wale rule se wahi gibberish naam ban jata tha.)
    for (i = 0; i < lines.length; i++) {
      if (!/[\u0900-\u097F]/.test(lines[i])) continue;
      var devIsLabel = /^(?:नाम|name|पता|address|जन्म|dob|पुरुष|male|महिला|female|भारत|government|आधार|aadhaar)\b/i.test(normSpaces(lines[i]));
      for (j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        var cj = aadhaarNameCandidate(lines[j]);
        if (cj) {
          if (devIsLabel && j === i + 1 && /^(?:नाम|name)\b/i.test(normSpaces(lines[i]))) return cj;
          return cj;
        }
      }
    }
    var dobIdx = idxOfFirstLine(lines, function (l) {
      return /DOB|\u091c\u0928\u094d\u092e|\bYOB\b|Year\s*of\s*Birth/i.test(l) || /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(l);
    });
    // 2) DOB line ke TURANT UPAR wali line — Aadhaar front ka printed layout yahi hai
    //    (Hindi naam -> English naam -> DOB). Script se independent: Hindi gibberish me padi ho
    //    ya Vision Devanagari padh hi na paye, tab bhi English naam DOB ke upar hi hota hai.
    if (dobIdx > 0) {
      for (var up = dobIdx - 1; up >= Math.max(0, dobIdx - 3); up--) {
        var cu = aadhaarNameCandidate(lines[up]);
        if (cu) return cu;
      }
    }
    // 3) DOB/date line se PEHLE wali PEHLI valid Latin naam line (reading order — "sabse lambi" nahi,
    //    warna OCR gibberish jeet jata hai)
    var limit = dobIdx > 0 ? dobIdx : lines.length;
    for (i = 0; i < limit; i++) {
      var ck = aadhaarNameCandidate(lines[i]);
      if (ck) return ck;
    }
    // 4) Poori text me pehla valid naam line (English-only card / back scans)
    for (i = 0; i < lines.length; i++) {
      var cl = aadhaarNameCandidate(lines[i]);
      if (cl) return cl;
    }
    return '';
  }

  // Address cleanup: "/ Address:" junk prefix hatao, English block ho to Hindi duplicate drop (GST form English), repeat parts dedupe
  function cleanAadhaarAddress(a) {
    var s = normSpaces(a);
    s = s.replace(/^(?:[\u0900-\u097F]+\s*)?[\/|]?\s*(?:address|पता)\s*[:\-–.]?\s*,?\s*/i, '');
    s = s.replace(/^[\/|,\-–\s]+/, '');
    var parts = s.split(/\s*,\s*/).map(normSpaces).filter(Boolean);
    // Har part se Latin hissa nikalo — Vision kabhi Hindi line aur English shuru ek hi comma-part me jod deta hai
    var latinParts = parts.map(function (p) {
      if (!/[\u0900-\u097F]/.test(p)) return p;
      var lat = p.replace(/[\u0900-\u097F]+/g, ' ').replace(/\s+/g, ' ').trim();
      lat = lat.replace(/^[\s\-\u2013,|]+/, '').replace(/^\d{6}\s+(?=[A-Za-z])/, '');   // gale hue PIN/dash ko aage se hatao
      return /[A-Za-z]{2,}/.test(lat) ? lat : '';
    }).filter(Boolean);
    if (latinParts.length >= 2 && latinParts.join(' ').replace(/[^A-Za-z]/g, '').length >= 8) parts = latinParts;
    var seen = {}, uniq = [];
    parts.forEach(function (p) {
      var key = p.toLowerCase();
      if (!seen[key]) { seen[key] = 1; uniq.push(p); }
    });
    return uniq.join(', ').replace(/\s+/g, ' ').replace(/,\s*$/, '').trim();
  }

  function parseAadhaarText(raw) {
    var text = String(raw || '').replace(/ /g, ' ');
    var out = {
      aadhaarNo: '', aadhaarFirst: '', aadhaarMiddle: '', aadhaarLast: '',
      gender: '', dob: '', address: '', pincode: '', state: '', district: ''
    };
    var am = text.match(AADHAAR_RE);
    if (am) out.aadhaarNo = am[1] + ' ' + am[2] + ' ' + am[3];
    if (!out.aadhaarNo) {
      var masked = text.match(/\b(?:X{2,4}[\s\-.]?){2,3}\d{4}\b/i) || text.match(/\bX{4,8}[\s\-.]?\d{4}\b/i);
      if (masked) out.aadhaarNo = masked[0].toUpperCase().replace(/[\s\-.]+/g, ' ').trim();
    }

    // DOB: "DOB / जन्म तिथि" marker wali line ka date pehle; warna Issue/जारी lines hata kar baaki text se
    var markerDob = text.match(/(?:DOB|\u091c\u0928\u094d\u092e\s*\u0924\u093f\u0925\u093f|Year\s*of\s*Birth|Birth)\D{0,25}(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/i);
    if (markerDob) {
      out.dob = markerDob[1].padStart(2, '0') + '/' + markerDob[2].padStart(2, '0') + '/' + markerDob[3];
    } else {
      var noIssue = text.split(/\r?\n/).filter(function (l) { return !/issue|issued|print\s*date|generated|downloaded|\u091c\u093e\u0930\u0940|\u092a\u094d\u0930\u093f\u0902\u091f/i.test(l); }).join('\n');
      var dm = noIssue.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/);
      if (dm) out.dob = dm[1].padStart(2, '0') + '/' + dm[2].padStart(2, '0') + '/' + dm[3];
    }
    if (!out.dob) {
      var ym = text.match(/(?:DOB|YOB|Year\s*of\s*Birth|Birth)\D{0,20}(\d{4})/i);
      if (ym) out.dob = '01/01/' + ym[1];
    }

    var gm = text.match(/(?:\b(MALE|FEMALE|TRANSGENDER)\b|(पुरुष|महिला))/i);
    if (gm) out.gender = normGender(gm[1] || gm[2]);

    var pins = text.match(/\b[1-9]\d{5}\b/g);
    if (pins && pins.length) {
      for (var i = pins.length - 1; i >= 0; i--) {
        if (!out.aadhaarNo.replace(/\s/g, '').includes(pins[i])) { out.pincode = pins[i]; break; }
      }
      if (!out.pincode) out.pincode = pins[pins.length - 1];
    }

    var lines = text.split(/\r?\n/).map(normSpaces).filter(Boolean);

    // Naam: marker / Hindi-English pairing / DOB se pehle wali best line (Vision ka order har card pe alag)
    var namePicked = pickAadhaarName(lines);
    if (namePicked) {
      var sn = splitName(namePicked);
      out.aadhaarFirst = sn.first; out.aadhaarMiddle = sn.middle; out.aadhaarLast = sn.last;
    }

    // Address = gender wali line ke baad se Aadhaar number wali line tak ke lines
    var genderIdx = -1, aadIdx = -1;
    var AADHAAR_IN = /\d{4}[- ]?\d{4}[- ]?\d{4}/;
    for (var i2 = 0; i2 < lines.length; i2++) {
      if (genderIdx < 0 && /^(MALE|FEMALE|TRANSGENDER|पुरुष|महिला)\b/i.test(lines[i2])) genderIdx = i2;
      if (genderIdx >= 0 && AADHAAR_IN.test(lines[i2]) && i2 > genderIdx) { aadIdx = i2; break; }
    }
    var addrLines = [];
    if (genderIdx >= 0 && aadIdx > genderIdx) addrLines = lines.slice(genderIdx + 1, aadIdx);
    else if (genderIdx >= 0) addrLines = lines.slice(genderIdx + 1, Math.min(lines.length, genderIdx + 5));
    addrLines = addrLines.filter(function (l) {
      if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(l)) return false;         // DOB line
      if (/^(DOB|YOB|DOY|YEAR OF BIRTH)\b/i.test(l)) return false;                   // DOB/YOB line
      return true;
    });
    out.address = cleanAadhaarAddress(addrLines.join(', ').replace(/\s*,\s*,\s*/g, ', ').trim());

    var st = out.address.match(/\b(UTTAR\s+PRADESH|DELHI|MAHARASHTRA|BIHAR|JHARKHAND|GUJARAT|RAJASTHAN|HARYANA|PUNJAB|MADHYA\s+PRADESH|WEST\s+BENGAL|KARNATAKA|TAMIL\s+NADU|TELANGANA|KERALA|ODISHA|CHHATTISGARH|HIMACHAL\s+PRADESH|UTTARAKHAND|ASSAM|GOA|TRIPURA|MANIPUR|MEGHALAYA|NAGALAND|ARUNACHAL\s+PRADESH|MIZORAM|SIKKIM|ANDHRA\s+PRADESH)\b/i);
    if (st) out.state = normSpaces(st[1]).replace(/\s+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    var dm2 = out.address.match(/,\s*([^,]+?),\s*[^,]+\s*(?:UTTAR|DELHI|MAH|BIH|JHAR|GUJ|RAJ|HAR|PUN|MAD|WEST|KAR|TAM|TEL|KER|ODI|CHH|HIM|UTT|ASS|GOA)/i);
    if (dm2) out.district = normSpaces(dm2[1]);

    return out;
  }

  // Aadhaar BACK side (address) — PIN/State/District/address lines. Front identity fields ise chhua nahi jata.
  // iOS Vision kabhi poora English address block + footer ek hi line me de deta hai — isliye junk ko line se KAATO (prefix rakho), poori line drop nahi.
  var AADHAAR_STATE_HI_RE = /(उत्तर\s*प्रदेश|महाराष्ट्र|गुजरात|राजस्थान|हरियाणा|पंजाब|मध्य\s*प्रदेश|पश्चिम\s*बंगाल|कर्नाटक|केरल|ओडिशा|छत्तीसगढ़|हिमाचल\s*प्रदेश|उत्तराखंड|असम|गोवा|तेलंगाना|आंध्र\s*प्रदेश|बिहार|झारखंड|दिल्ली|तमिल\s*नाडु)/;
  var AADHAAR_STATE_LATIN_RE = /\b(UTTAR\s+PRADESH|DELHI|MAHARASHTRA|BIHAR|JHARKHAND|GUJARAT|RAJASTHAN|HARYANA|PUNJAB|MADHYA\s+PRADESH|WEST\s+BENGAL|KARNATAKA|TAMIL\s+NADU|TELANGANA|KERALA|ODISHA|CHHATTISGARH|HIMACHAL\s+PRADESH|UTTARAKHAND|ASSAM|GOA|TRIPURA|MANIPUR|MEGHALAYA|NAGALAND|ARUNACHAL\s+PRADESH|MIZORAM|SIKKIM|ANDHRA\s+PRADESH)\b/i;
  var AADHAAR_STATE_RE = /(उत्तर\s*प्रदेश|महाराष्ट्र|गुजरात|राजस्थान|हरियाणा|पंजाब|मध्य\s*प्रदेश|पश्चिम\s*बंगाल|कर्नाटक|केरल|ओडिशा|छत्तीसगढ़|हिमाचल\s*प्रदेश|उत्तराखंड|असम|गोवा|तेलंगाना|आंध्र\s*प्रदेश|बिहार|झारखंड|दिल्ली|तमिल\s*नाडु)|\b(UTTAR\s+PRADESH|DELHI|MAHARASHTRA|BIHAR|JHARKHAND|GUJARAT|RAJASTHAN|HARYANA|PUNJAB|MADHYA\s+PRADESH|WEST\s+BENGAL|KARNATAKA|TAMIL\s+NADU|TELANGANA|KERALA|ODISHA|CHHATTISGARH|HIMACHAL\s+PRADESH|UTTARAKHAND|ASSAM|GOA|TRIPURA|MANIPUR|MEGHALAYA|NAGALAND|ARUNACHAL\s+PRADESH|MIZORAM|SIKKIM|ANDHRA\s+PRADESH)\b/i;
  var AADHAAR_FOOTER_MARKERS = [/Unique\s+Identification/i, /UIDAI/i, /Toll\s*Free/i, /help@/i, /www\./i, /\.gov\.in/i, /\b1947\b/];
  function titleState(st) {
    return normSpaces(st).replace(/\s+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function stripFooterJunk(l) {
    var cut = l.length;
    for (var i = 0; i < AADHAAR_FOOTER_MARKERS.length; i++) {
      var m = l.match(AADHAAR_FOOTER_MARKERS[i]);
      if (m && m.index < cut) cut = m.index;
    }
    return l.slice(0, cut).replace(/[\s,|–\-]+$/, '').trim();
  }
  function parseAadhaarBackText(raw) {
    var text = String(raw || '').replace(/\u00a0/g, ' ');
    var out = { address: '', pincode: '', state: '', district: '' };
    var rawLines = text.split(/\r?\n/).map(normSpaces).filter(Boolean);

    // Step 1: lines ko clean karo — rotated Print Date line drop, footer junk KAATO (prefix rakho)
    var lines = [];
    for (var i0 = 0; i0 < rawLines.length; i0++) {
      var l0 = rawLines[i0];
      if (/^print\s*date|^प्रिंट/i.test(l0)) continue;                              // rotated print-date line
      if (/^(DOB|YOB|Issue|Issued|जारी)\b/i.test(l0)) continue;
      if (/^\d{4}[- ]?\d{4}[- ]?\d{4}$/.test(l0)) continue;                        // lone aadhaar no
      if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(l0)) continue;            // lone date
      var stripped = stripFooterJunk(l0);
      if (stripped && stripped.length >= 2) lines.push(stripped);
    }
    var cleanText = lines.join('\n');

    // Step 2: PIN — 6-digit, 12-digit aadhaar ko PIN nahi
    var pins = cleanText.match(/(^|[^\d])[1-9]\d{5}(?=[^\d]|$)/g);
    if (pins && pins.length) {
      for (var i = pins.length - 1; i >= 0; i--) {
        var p = pins[i].replace(/\D/g, '');
        if (p.length === 6) { out.pincode = p; break; }
      }
    }

    // Step 3: State
    // Latin (English) state ko priority — GST form dropdown English chahiye; warna Hindi
    var st = cleanText.match(AADHAAR_STATE_LATIN_RE) || cleanText.match(AADHAAR_STATE_HI_RE);
    if (st) out.state = titleState(st[1]);

    // Step 4: District = state wali line me state se JUST PEHLE wala comma-part, ya state line ke pehli line
    if (st) {
      // Latin wali state line ko priority (District English me chahiye); warna Hindi wali
      var stIdx = -1, stIdxAny = -1;
      for (var k = 0; k < lines.length; k++) {
        if (AADHAAR_STATE_LATIN_RE.test(lines[k])) { stIdx = k; break; }
        if (stIdxAny < 0 && AADHAAR_STATE_RE.test(lines[k])) stIdxAny = k;
      }
      if (stIdx < 0) stIdx = stIdxAny;
      if (stIdx >= 0) {
        var sameLine = lines[stIdx];
        var lineMatch = sameLine.toUpperCase().match(AADHAAR_STATE_LATIN_RE) || sameLine.match(AADHAAR_STATE_HI_RE);
        var before = (lineMatch ? sameLine.slice(0, lineMatch.index) : '').replace(/[-–,]+\s*$/, '').trim();
        var bits = before.split(',').map(normSpaces).filter(Boolean);
        if (bits.length) out.district = bits[bits.length - 1].replace(/^distt?\.?\s*/i, '');
        else if (stIdx > 0) {
          var prev = normSpaces(lines[stIdx - 1].replace(/[,\-–]+\s*$/, ''));
          var pb = prev.split(',').map(normSpaces).filter(Boolean);
          out.district = (pb.length ? pb[pb.length - 1] : prev).replace(/^distt?\.?\s*/i, '');
        }
      }
    }

    // Step 5: Address — English "Address:" block mil jaye to WAHI use karo (Hindi block skip), warna marker remainder + baaki lines
    var englishStart = -1;
    for (var e = 0; e < lines.length; e++) {
      if (/^address\s*[:\-–]/i.test(lines[e])) englishStart = e;               // LAST Address: marker wala block jeet ta hai
    }
    var addrLines = [];
    if (englishStart >= 0) {
      for (var a = englishStart; a < lines.length; a++) {
        var mA = lines[a].match(/^address\s*[:\-–]\s*(.*)$/i);
        var part = mA ? normSpaces(mA[1]) : lines[a];
        if (part) addrLines.push(part);
      }
    } else {
      for (var b = 0; b < lines.length; b++) {
        var mB = lines[b].match(/^(?:पता|Pata|ADDRESS)\s*[:\-–]?\s*(.*)$/i);
        var partB = mB ? normSpaces(mB[1]) : lines[b];
        if (partB) addrLines.push(partB);
      }
    }
    out.address = cleanAadhaarAddress(addrLines.join(', ').replace(/\s*,\s*,\s*/g, ', ').replace(/\s+/g, ' ').replace(/,\s*$/, '').trim());

    return out;
  }

  // Ek image front hai ya back — text/QR content se detect (multi-photo dual scan ke liye)
  // Side scoring (v6.3.68): label ke saath scores bhi — ambiguity me score-delta
  // se decide hota hai (order nahi). STRONG markers sirf ek side par hote hain;
  // WEAK markers (uidai.gov.in/1947/citiz) letter ke DONO sides/footer par milte
  // hain — isliye unka wazan kam (warna letter-ka-front bhi 'back' ban jata tha).
  function scoreAadhaarSide(text, qr) {
    var t = String(text || '');
    if (qr && (parseAadhaarQrXml(qr) || looksLikeSecureQr(qr))) return { label: 'both', frontScore: 99, backScore: 99 };
    var backScore = 0, frontScore = 0;
    // STRONG back markers (sirf back side)
    if (/\u092a\u0924\u093e/.test(t)) backScore += 3;                                   // पता
    if (/address/i.test(t)) backScore += 3;
    if (/print\s*date/i.test(t)) backScore += 2;
    if (/\u092a\u094d\u0930\u093f\u0902\u091f/.test(t)) backScore += 2;                 // प्रिंट
    // WEAK back markers (letter footer — front par bhi milte hain)
    if (/uidai\.gov\.in/i.test(t)) backScore += 1;
    if (/\b1947\b/.test(t)) backScore += 1;
    if (/citiz/i.test(t)) backScore += 1;
    // STRONG front markers (naam/DOB/gender/father)
    if (/\u091c\u0928\u094d\u092e/.test(t)) frontScore += 3;                            // जन्म
    if (/\u0928\u093e\u092e/.test(t)) frontScore += 2;                                  // नाम
    if (/father|\u092a\u093f\u0924\u093e/.test(t)) frontScore += 2;                     // पिता / Father's Name
    if (/\b(male|female|transgender)\b/i.test(t)) frontScore += 2;
    if (/\u092a\u0941\u0930\u0941\u0937|\u092e\u0939\u093f\u0932\u093e/.test(t)) frontScore += 2;  // पुरुष/महिला
    if (/year\s*of\s*birth|\byob\b/i.test(t)) frontScore += 2;
    // WEAK front markers
    if (/dob/i.test(t)) frontScore += 1;
    if (/issue/i.test(t)) frontScore += 1;
    if (backScore === 0 && frontScore === 0) return { label: null, frontScore: 0, backScore: 0 };
    return { label: backScore >= frontScore ? 'back' : 'front', frontScore: frontScore, backScore: backScore };
  }

  function classifyAadhaarSide(text, qr) {
    return scoreAadhaarSide(text, qr).label;
  }

  // Dual scan: 2 images kaunsi front, kaunsi back — content-based; warna selection order; 'both' jitna ho sake cover karta hai
  function assignDualSides(items) {
    var n = items.length;
    var scores = items.map(function (it) { return scoreAadhaarSide(it.text, it.qr); });
    var cls = scores.map(function (s) { return s.label; });
    var frontIdx = -1, backIdx = -1, i;
    // Dono images ka content saaf alag-alag (ek front, ek back) nikle to content jeete — user ne pehle back kheencha ho to bhi sahi slot
    if (n === 2 && ((cls[0] === 'front' && cls[1] === 'back') || (cls[0] === 'back' && cls[1] === 'front'))) {
      frontIdx = cls[0] === 'front' ? 0 : 1;
      backIdx = 1 - frontIdx;
    }
    for (i = 0; i < n && (frontIdx < 0 || backIdx < 0); i++) {                 // native sequence side hints (content unclear ho tab)
      var h = items[i] && items[i].side;
      if (h === 'front' && frontIdx < 0) frontIdx = i;
      else if (h === 'back' && backIdx < 0) backIdx = i;
    }
    // Label tab use ho jab label UNIQUE ho (2 image dono 'back' hue to "pehla back"
    // uthana galat hai — usse aage score-delta decide karta hai).
    for (i = 0; i < n; i++) {
      if (cls[i] === 'front' && frontIdx < 0 && i !== backIdx && cls.indexOf('front') === cls.lastIndexOf('front')) frontIdx = i;
    }
    for (i = 0; i < n; i++) {
      if (cls[i] === 'back' && backIdx < 0 && i !== frontIdx && cls.indexOf('back') === cls.lastIndexOf('back')) backIdx = i;
    }
    for (i = 0; i < n; i++) {                                                   // QR XML = sab kuch wala image sabse pehle khali slot leta hai
      if (cls[i] === 'both') {
        if (frontIdx < 0 && i !== backIdx) frontIdx = i;
        else if (backIdx < 0 && i !== frontIdx) backIdx = i;
      }
    }
    // Ambiguity (dono same label / dono null / labels dono missing): score-delta se
    // decide — sabse "front-like" (max frontScore-backScore) → front slot, sabse
    // "back-like" → back slot. Gallery picker order ≠ card side — isliye order
    // sirf tie-break hai (v6.3.68 fix: front par back overwrite).
    if (frontIdx < 0 || backIdx < 0) {
      var free = [];
      for (i = 0; i < n; i++) if (i !== frontIdx && i !== backIdx) free.push(i);
      free.sort(function (a, b) {
        return (scores[b].frontScore - scores[b].backScore) - (scores[a].frontScore - scores[a].backScore);
      }); // sabse front-like pehle; delta tie = stable order
      if (frontIdx < 0 && free.length) { frontIdx = free.shift(); }
      if (backIdx < 0 && free.length) { backIdx = free.pop(); }                // sabse back-like (list ka end)
    }
    for (i = 0; i < n; i++) {                                                   // jo bhi khali slot bacha, order se bharo
      if (i !== frontIdx && i !== backIdx) {
        if (frontIdx < 0) frontIdx = i;
        else if (backIdx < 0) backIdx = i;
      }
    }
    var out = [];
    if (frontIdx >= 0) out.push({ side: 'front', idx: frontIdx });
    if (backIdx >= 0 && backIdx !== frontIdx) out.push({ side: 'back', idx: backIdx });
    return out;
  }

  // ---------- browser-only: panel UI + native OCR bridge ----------

  function emptyScanData() {
    return {
      panNo: '', dob: '',
      panFirst: '', panMiddle: '', panLast: '',
      fatherFirst: '', fatherMiddle: '', fatherLast: '',
      aadhaarNo: '', aadhaarFirst: '', aadhaarMiddle: '', aadhaarLast: '',
      gender: '', dobAadhaar: '', address: '', pincode: '', state: '', district: ''
    };
  }

  var scanData = emptyScanData();

  // ── Saved Records (v6.3.67) ── PAN/Aadhaar naam ke saath pura data save, ek tap
  // me wapas load. Records bhi usi opaque store me rehte hain (envelope v2), isliye
  // Android SharedPreferences / desktop userData / iOS WKWebView store me bina
  // native changes ke teeno shells me persist hote hain.
  var savedRecords = [];       // [{id, label, savedAt, data:{...scanData}}]
  var recordsLocalWrites = 0;  // native load callback ke stale wipe se bachav
  var pendingDeleteId = null;
  var pendingDeleteTimer = null;

  function buildScanEnvelope(current, records) {
    return { v: 2, current: current, records: records || [] };
  }

  function parseScanEnvelope(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.v === 2 || (obj.current && typeof obj.current === 'object')) {
      return {
        legacy: false,
        current: (obj.current && typeof obj.current === 'object') ? obj.current : {},
        records: Array.isArray(obj.records) ? obj.records : []
      };
    }
    // legacy flat v1 payload (sirf scanData)
    return { legacy: true, current: obj, records: [] };
  }

  function recordLabelFromData(d) {
    d = d || {};
    var name = [d.panFirst || d.aadhaarFirst, d.panMiddle || d.aadhaarMiddle, d.panLast || d.aadhaarLast]
      .filter(Boolean).join(' ').trim();
    var pan = String(d.panNo || '').trim().toUpperCase();
    if (name && pan) return name + ' (' + pan + ')';
    if (name) return name;
    if (pan) return 'PAN ' + pan;
    var ad = String(d.aadhaarNo || '').trim();
    if (ad) return 'Aadhaar ' + ad.slice(-4);
    return 'Record';
  }

  // Do lists ko id se union karo (same id ho to naya savedAt jeete) — khali/purani list se records kabhi na mite
  function mergeSavedRecords(a, b) {
    var byId = {}, order = [];
    (a || []).concat(b || []).forEach(function (r) {
      if (!r || !r.id) return;
      var old = byId[r.id];
      if (!old) { byId[r.id] = r; order.push(r.id); }
      else if (String(r.savedAt || '') > String(old.savedAt || '')) byId[r.id] = r;
    });
    return order.map(function (id) { return byId[id]; }).sort(function (x, y) {
      return String(y.savedAt || '').localeCompare(String(x.savedAt || ''));
    });
  }

  function normalizeSavedRecords(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (r) {
      return r && typeof r === 'object' && r.data && typeof r.data === 'object';
    }).map(function (r) {
      return {
        id: String(r.id || ('r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7))),
        label: String(r.label || recordLabelFromData(r.data)),
        savedAt: String(r.savedAt || ''),
        data: r.data
      };
    });
  }

  // Record kholne par FULL replace (merge nahi) — record ka pura data hi form me aaye.
  function recordToScanData(data) {
    var out = emptyScanData();
    Object.keys(out).forEach(function (k) {
      if (data && typeof data[k] === 'string') out[k] = data[k];
    });
    return out;
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Aadhaar two-side scan: FRONT = identity (naam/DOB/Aadhaar no/gender), BACK = address (address/PIN/state/district)
  var AADHAAR_FRONT_KEYS = ['aadhaarNo', 'aadhaarFirst', 'aadhaarMiddle', 'aadhaarLast', 'gender', 'dobAadhaar'];
  var AADHAAR_BACK_KEYS = ['address', 'pincode', 'state', 'district'];
  var pendingAadhaarSides = [];
  function setPendingAadhaarSide(side) {
    pendingAadhaarSides.length = 0;
    if (side === 'front' || side === 'back') pendingAadhaarSides.push(side);
  }

  // Dual scan (dono sides ek saath): camera mode = 2 sequential shots; gallery mode = multi-select 2 photos
  var dualScan = { mode: null, results: [], nativeSequence: false };
  function resetDualScan() { dualScan.mode = null; dualScan.results = []; dualScan.nativeSequence = false; dualScan.queue = []; }

  var PAN_FIELDS = [
    { key: 'panFirst', label: 'First Name (Cardholder)' },
    { key: 'panMiddle', label: 'Middle Name' },
    { key: 'panLast', label: 'Last Name' },
    { key: 'fatherFirst', label: "Father's First Name" },
    { key: 'fatherMiddle', label: "Father's Middle Name" },
    { key: 'fatherLast', label: "Father's Last Name" },
    { key: 'panNo', label: 'PAN Number' },
    { key: 'dob', label: 'Date of Birth (PAN)' }
  ];
  var AADHAAR_FIELDS = [
    { key: 'aadhaarFirst', label: 'First Name (Aadhaar)' },
    { key: 'aadhaarMiddle', label: 'Middle Name' },
    { key: 'aadhaarLast', label: 'Last Name' },
    { key: 'aadhaarNo', label: 'Aadhaar Number' },
    { key: 'gender', label: 'Gender' },
    { key: 'dobAadhaar', label: 'Date of Birth (Aadhaar)' },
    { key: 'address', label: 'Address' },
    { key: 'pincode', label: 'PIN Code' },
    { key: 'state', label: 'State' },
    { key: 'district', label: 'District' }
  ];

  var lastFocusEl = null;
  var panelEl = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg) {
    try {
      if (window.CloudGSTNative && window.CloudGSTNative.toast) { window.CloudGSTNative.toast(String(msg)); return; }
    } catch (_) {}
    try { console.log('[RegScan]', msg); } catch (_) {}
  }

  function isFocusableField(t) {
    if (!t) return false;
    var tag = String(t.tagName || '').toUpperCase();
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return true;
    try {
      var role = (t.getAttribute && t.getAttribute('role')) || '';
      if (/^(textbox|combobox|searchbox|listbox|spinbutton|option)$/i.test(role)) return true;
      if (t.isContentEditable) return true;
      if (t.classList && t.classList.contains('mat-select-trigger')) return true;
      if (t.closest && t.closest('mat-select')) return true;
    } catch (_) {}
    return false;
  }

  function trackFocus() {
    document.addEventListener('focusin', function (e) {
      if (isFocusableField(e.target)) lastFocusEl = e.target;
    }, true);
  }

  function setStatus(msg) {
    var el = (panelEl && panelEl.querySelector && panelEl.querySelector('#__cgRSStatus'))
      || document.getElementById('__cgRSStatus');
    if (el) el.textContent = msg || '';
  }

  function saveScan() {
    try {
      // Envelope v2: {v:2, current, records} — legacy flat payload se back-compat.
      var json = JSON.stringify(buildScanEnvelope(scanData, savedRecords));
      // Backup: sirf is browser-session me (sessionStorage) — page/step reload par data wapas aaye,
      // native save/load na chale tab bhi. Session band hote hi mit jata hai.
      try { window.sessionStorage.setItem('__cg_reg_scan', json); } catch (_) {}
      if (window.CloudGSTNative && window.CloudGSTNative.regScanSave) {
        window.CloudGSTNative.regScanSave(json);
        return;
      }
      try { window.localStorage.setItem('__cg_reg_scan', json); } catch (_) {}
    } catch (_) {}
  }

  // Load response (native ya localStorage) — legacy flat ho ya naya envelope,
  // dono se current scanData aur saved records nikalte hain.
  function absorbLoadedPayload(obj) {
    var parsed = parseScanEnvelope(obj);
    if (!parsed) return;
    // Native load callback der se aata hai — agar uske baad user ne record save/
    // delete kiya tha, to stale records se current list ko kabhi mat mitao.
    if (!recordsLocalWrites && Array.isArray(parsed.records)) {
      savedRecords = mergeSavedRecords(savedRecords, normalizeSavedRecords(parsed.records));
      renderRecordsList();
    }
    applyScanData(parsed.current);
  }

  var PAN_KEYS = ['panFirst', 'panMiddle', 'panLast', 'fatherFirst', 'fatherMiddle', 'fatherLast', 'panNo', 'dob'];
  var AADHAAR_KEYS = ['aadhaarFirst', 'aadhaarMiddle', 'aadhaarLast', 'aadhaarNo', 'gender', 'dobAadhaar', 'address', 'pincode', 'state', 'district'];

  // ── Saved Records: actions ─────────────────────────────────────────────

  // Panel ke dikhte fields (input) me jo value hai wo scanData me khali jagah le lo — typing/autofill ka event miss ho to bhi Save chale
  function syncScanDataFromInputs() {
    try {
      var nodes = (panelEl && panelEl.querySelectorAll) ? panelEl.querySelectorAll('input[data-cgkey]') : [];
      Array.prototype.forEach.call(nodes, function (inp) {
        var k = inp.getAttribute('data-cgkey');
        var v = typeof inp.value === 'string' ? inp.value.trim() : '';
        if (k && v && !scanData[k]) scanData[k] = v;
      });
    } catch (_) {}
  }

  function saveRecord() {
    syncScanDataFromInputs();
    var hasAny = PAN_KEYS.concat(AADHAAR_KEYS).some(function (k) { return !!scanData[k]; });
    if (!hasAny) {
      setPanelCollapsed(false);
      setStatus('Pehle PAN/Aadhaar scan karein ya data bharein — phir 💾 Save dabayein.');
      toast('Save ke liye pehle data scan karein');
      return;
    }
    var inp = panelEl && panelEl.querySelector('#__cgRSRecName');
    var label = String((inp && inp.value) || '').trim() || recordLabelFromData(scanData);
    // Same naam ka record ho to update (dobara save = naya version), warna naya record.
    var existingId = null;
    savedRecords.forEach(function (r) {
      if (r.label.toLowerCase() === label.toLowerCase()) existingId = r.id;
    });
    var rec = {
      id: existingId || ('r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
      label: label,
      savedAt: new Date().toISOString(),
      data: JSON.parse(JSON.stringify(scanData))
    };
    if (existingId) {
      savedRecords = savedRecords.map(function (r) { return r.id === existingId ? rec : r; });
    } else {
      savedRecords.unshift(rec);
    }
    recordsLocalWrites++;
    saveScan();
    renderRecordsList();
    if (inp) inp.value = '';
    setPanelCollapsed(false);
    setStatus('💾 "' + label + '" ' + (existingId ? 'update' : 'save') + ' ho gaya (' + savedRecords.length + ' records).');
    toast('💾 "' + label + '" ' + (existingId ? 'update' : 'save') + ' ho gaya');
  }

  function openRecord(id) {
    var rec = null;
    savedRecords.forEach(function (r) { if (r.id === id) rec = r; });
    if (!rec) { setStatus('Record nahi mila.'); return; }
    // Full replace — record kholne par pura data hi aana chahiye (merge nahi).
    scanData = recordToScanData(rec.data);
    renderFields();
    saveScan();
    setStatus('📂 "' + rec.label + '" ka pura data form me aa gaya — ab ⤵ se fields me bhar sakte hain.');
  }

  function requestDeleteRecord(id) {
    if (pendingDeleteId !== id) {
      // Do-tap confirm (window.confirm Electron/iOS par unreliable hai).
      pendingDeleteId = id;
      if (pendingDeleteTimer) clearTimeout(pendingDeleteTimer);
      pendingDeleteTimer = setTimeout(function () {
        pendingDeleteId = null;
        renderRecordsList();
      }, 5000);
      renderRecordsList();
      setStatus('⚠️ Confirm: record mitane ke liye 🗑️ par 5 second me DOBARA tap karein.');
      return;
    }
    if (pendingDeleteTimer) clearTimeout(pendingDeleteTimer);
    pendingDeleteId = null;
    var label = '';
    savedRecords = savedRecords.filter(function (r) {
      if (r.id === id) { label = r.label; return false; }
      return true;
    });
    recordsLocalWrites++;
    saveScan();
    renderRecordsList();
    setStatus('🗑️ "' + label + '" delete ho gaya. 🆕 New Form se fresh entry kar sakte hain.');
  }

  function newForm() {
    // Naya form — current khali, saved records jaise ke taise (dubara mil jayenge).
    scanData = emptyScanData();
    renderFields();
    saveScan();
    try {
      var rawWrap = panelEl && panelEl.querySelector('#__cgRSRawWrap');
      var rawView = panelEl && panelEl.querySelector('#__cgRSRawText');
      if (rawWrap) rawWrap.style.display = 'none';
      if (rawView) rawView.textContent = '';
    } catch (_) {}
    setStatus('🆕 Naya form tayyar hai — PAN/Aadhaar scan karke naya data bharein.');
  }

  function renderRecordsList() {
    var box = panelEl && panelEl.querySelector && panelEl.querySelector('#__cgRSRecList');
    if (!box) return;
    if (!savedRecords.length) {
      box.innerHTML = '<div style="font-size:9.5px;color:#64748b;padding:3px 2px;line-height:1.4;">Koi saved record nahi — naam likhkar 💾 Save dabayein. Saved record me pura data ek tap me wapas aata hai.</div>';
      return;
    }
    box.innerHTML = savedRecords.map(function (r) {
      var d = r.savedAt ? new Date(r.savedAt) : null;
      var when = (d && !isNaN(d.getTime()))
        ? (String(d.getDate()).padStart(2, '0') + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getFullYear())
        : '';
      var armed = pendingDeleteId === r.id;
      return (
        '<div class="__cgRSRecRow" style="display:flex;align-items:center;gap:4px;padding:4px 6px;border:1px solid ' + (armed ? '#fca5a5' : '#e2e8f0') + ';border-radius:8px;background:' + (armed ? '#fef2f2' : '#f8fafc') + ';">' +
          '<div style="flex:1 1 auto;min-width:0;">' +
            '<div style="font-size:10.5px;font-weight:800;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="' + escHtml(r.label) + '">' + escHtml(r.label) + '</div>' +
            (when ? '<div style="font-size:8.5px;color:#94a3b8;">' + when + '</div>' : '') +
          '</div>' +
          '<button type="button" class="__cgRSRecOpen" data-recid="' + escHtml(r.id) + '" title="Pura data kholein" style="border:1px solid #bfdbfe;background:#eff6ff;color:#1d4ed8;border-radius:8px;font-size:10px;font-weight:800;padding:3px 7px;cursor:pointer;flex:0 0 auto;">📂 Kholein</button>' +
          '<button type="button" class="__cgRSRecDel" data-recid="' + escHtml(r.id) + '" title="Record delete" style="border:1px solid ' + (armed ? '#ef4444' : '#fecaca') + ';background:' + (armed ? '#ef4444' : '#fff') + ';color:' + (armed ? '#fff' : '#dc2626') + ';border-radius:8px;font-size:10px;font-weight:800;padding:3px 7px;cursor:pointer;flex:0 0 auto;">' + (armed ? 'Sure? 🗑️' : '🗑️') + '</button>' +
        '</div>'
      );
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('.__cgRSRecOpen'), function (b) {
      b.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        openRecord(b.getAttribute('data-recid'));
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll('.__cgRSRecDel'), function (b) {
      b.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        requestDeleteRecord(b.getAttribute('data-recid'));
      });
    });
  }
  var FIELD_LABELS = {
    panFirst: 'Cardholder naam', panMiddle: 'Middle name', panLast: 'Last name',
    fatherFirst: "Pita ka naam (first)", fatherMiddle: "Pita ka middle", fatherLast: "Pita ka last", panNo: 'PAN no', dob: 'DOB',
    aadhaarFirst: 'Naam (first)', aadhaarMiddle: 'Middle name', aadhaarLast: 'Last name', aadhaarNo: 'Aadhaar no',
    gender: 'Gender', dobAadhaar: 'DOB', address: 'Address', pincode: 'PIN', state: 'State', district: 'District'
  };

  function resetKindFields(kind) {
    var keys = kind === 'pan' ? PAN_KEYS : AADHAAR_KEYS;
    keys.forEach(function (k) { scanData[k] = ''; });
  }

  function kindFoundSummary(kind) {
    var keys = kind === 'pan' ? PAN_KEYS : AADHAAR_KEYS;
    var names = keys.filter(function (k) { return !!scanData[k]; }).map(function (k) { return FIELD_LABELS[k] || k; });
    if (!names.length) return { count: 0, text: '' };
    return { count: names.length, text: names.join(', ') };
  }

  function loadScanFromStorage() {
    try {
      var rawSess = null;
      try { rawSess = window.sessionStorage.getItem('__cg_reg_scan'); } catch (_) {}
      if (rawSess) { try { absorbLoadedPayload(JSON.parse(rawSess)); } catch (_) {} }
      if (window.CloudGSTNative && window.CloudGSTNative.regScanLoad) {
        window.CloudGSTNative.regScanLoad(); // native wapas window.__cgRegScanLoaded(json) call karega
        return;
      }
      var raw = null;
      try { raw = window.localStorage.getItem('__cg_reg_scan'); } catch (_) {}
      if (raw) absorbLoadedPayload(JSON.parse(raw));
    } catch (_) {}
  }

  function clearScan() {
    // Sirf CURRENT data delete — saved records surakshit (v6.3.67). Records
    // mitane ke liye unki row ka 🗑️ hai. Native regScanClear poori store mita
    // deta tha (records bhi), isliye ab envelope overwrite se current khali karte hain.
    scanData = emptyScanData();
    saveScan();
    renderFields();
    try {
      var rawWrap = panelEl && panelEl.querySelector('#__cgRSRawWrap');
      var rawView = panelEl && panelEl.querySelector('#__cgRSRawText');
      if (rawWrap) rawWrap.style.display = 'none';
      if (rawView) rawView.textContent = '';
    } catch (_) {}
    setStatus('Current data delete ho gaya (saved records safe hain).');
  }

  function applyScanData(data) {
    if (!data || typeof data !== 'object') return;
    // IMPORTANT: restore merge-only — sirf khali fields bharein, fresh scan ke non-empty values kabhi overwrite na ho.
    // (Native load response aksar fresh scan ke BAAD aata hai; purana clobber hota tha.)
    var changed = false;
    var base = emptyScanData();
    Object.keys(base).forEach(function (k) {
      var v = data[k];
      if (typeof v === 'string' && v && !scanData[k]) { scanData[k] = v; changed = true; }
    });
    // Aadhaar DOB key compatibility
    if (!scanData.dobAadhaar && typeof data.dobAadhaar === 'undefined' && data.aadhaarNo && data.dob) {
      scanData.dobAadhaar = data.dob; changed = true;
    }
    if (changed) renderFields();
  }

  function fireAll(el) {
    ['input', 'change', 'keyup', 'blur'].forEach(function (n) {
      try { el.dispatchEvent(new Event(n, { bubbles: true })); } catch (_) {}
    });
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(String(text));
        return true;
      }
    } catch (_) {}
    try {
      var ta = document.createElement('textarea');
      ta.value = String(text);
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch (_) { return false; }
  }

  function insertAtFocus(value) {
    var v = String(value == null ? '' : value);
    if (!v.trim()) { setStatus('Value khali hai.'); return; }
    var el = lastFocusEl;
    if (!el || !document.contains(el)) {
      if (copyText(v)) { setStatus('Field focus nahi hai — clipboard me copy ho gaya (Ctrl/Cmd+V).'); }
      else setStatus('Field focus karein, phir ⤵ dabayein.');
      return;
    }
    var tag = el.tagName;
    try { el.focus(); } catch (_) {}
    if (tag === 'SELECT') {
      var matched = false;
      var target = v.toLowerCase();
      if (el.options) {
        for (var i = 0; i < el.options.length; i++) {
          var o = el.options[i];
          var ov = String(o.value || '').toLowerCase();
          var ot = String(o.text || '').toLowerCase().trim();
          if (ov === target || ot === target || (ot && ot.indexOf(target) !== -1)) {
            el.selectedIndex = i;
            fireAll(el);
            matched = true;
            break;
          }
        }
      }
      if (matched) { setStatus('Dropdown me select ho gaya ✓'); return; }
      if (copyText(v)) { setStatus('Dropdown match nahi hua — clipboard me copy ho gaya.'); }
      return;
    }
    // Text input/textarea: insertText sabse pehle (React/Angular ke saath kaam karta hai)
    var inserted = false;
    var isTextLike = /^(INPUT|TEXTAREA)$/.test(tag) || el.isContentEditable || /^(textbox|combobox|searchbox)$/i.test((el.getAttribute && el.getAttribute('role')) || '');
    if (isTextLike) {
      try {
        if (el.isContentEditable || !/^(INPUT|TEXTAREA)$/.test(tag)) {
          try {
            var sel = window.getSelection();
            var range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          } catch (_) {}
        }
        inserted = !!(document.execCommand && document.execCommand('insertText', false, v));
      } catch (_) {}
      if (!inserted && /^(INPUT|TEXTAREA)$/.test(tag)) {
        try {
          var proto = tag === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
          var desc = Object.getOwnPropertyDescriptor(proto.prototype, 'value');
          if (desc && desc.set) desc.set.call(el, v); else el.value = v;
          fireAll(el);
          inserted = true;
        } catch (_) {}
      }
    }
    if (inserted) setStatus('Field me bhar diya ✓');
    else if (copyText(v)) setStatus('Ye field direct fill nahi hua — value clipboard me copy ho gaya (Ctrl/Cmd+V).');
  }

  function fieldRow(group, f) {
    return (
      '<label class="__cgRSRow" style="display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:8px;background:#f8fafc;border:1px solid #e2e8f0;">' +
        '<span style="flex:0 0 132px;font-size:10px;font-weight:700;color:#334155;line-height:1.25;">' + esc(f.label) + '</span>' +
        '<input data-cgkey="' + esc(f.key) + '" type="text" spellcheck="false" ' +
          'style="flex:1 1 auto;min-width:0;border:1px solid #cbd5e1;border-radius:6px;padding:3px 6px;font-size:11px;font-weight:600;color:#0f172a;background:#fff;" value="' + esc(scanData[f.key] || '') + '" />' +
        '<button type="button" class="__cgRSFill" data-cgkey="' + esc(f.key) + '" title="Focused field me bharo" ' +
          'style="flex:0 0 auto;border:none;border-radius:6px;background:#0ea5e9;color:#fff;font-size:12px;padding:3px 7px;cursor:pointer;font-weight:800;">⤵</button>' +
      '</label>'
    );
  }

  function renderFields() {
    if (panelEl && document.body && !document.body.contains(panelEl)) {
      try { document.body.appendChild(panelEl); } catch (_) {}
    }
    if (!panelEl) panelEl = document.getElementById('__cgRegScanPanel') || panelEl;
    if (!panelEl) return;
    var panBox = panelEl.querySelector('#__cgRSPanFields');
    var adBox = panelEl.querySelector('#__cgRSAadhaarFields');
    if (panBox) panBox.innerHTML = PAN_FIELDS.map(function (f) { return fieldRow('pan', f); }).join('');
    if (adBox) adBox.innerHTML = AADHAAR_FIELDS.map(function (f) { return fieldRow('aadhaar', f); }).join('');
    panelEl.querySelectorAll('input[data-cgkey]').forEach(function (inp) {
      var onEdit = function () {
        scanData[inp.getAttribute('data-cgkey')] = inp.value;
        saveScan();
      };
      inp.addEventListener('input', onEdit);
      inp.addEventListener('change', onEdit);
    });
    panelEl.querySelectorAll('.__cgRSFill').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var key = btn.getAttribute('data-cgkey');
        insertAtFocus(scanData[key] || '');
      });
    });
  }

  function setPanelCollapsed(collapsed) {
    if (!panelEl) return;
    var body = panelEl.querySelector('#__cgRSBody');
    var fab = panelEl.querySelector('#__cgRSFab');
    if (body) body.style.display = collapsed ? 'none' : 'block';
    if (fab) fab.style.display = collapsed ? 'flex' : 'none';
  }

  function ensurePanel() {
    if (panelEl) {
      if (!document.body.contains(panelEl)) {
        try { document.body.appendChild(panelEl); } catch (_) {}
      }
      return panelEl;
    }
    var existing = document.getElementById('__cgRegScanPanel');
    if (existing) {
      panelEl = existing;
      setPanelCollapsed(false);
      return existing;
    }
    var host = document.createElement('div');
    host.id = '__cgRegScanPanel';
    host.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483646;font-family:system-ui,-apple-system,Segoe UI,sans-serif;';
    host.innerHTML =
      '<style>' +
        '#__cgRSCard button:focus{outline:2px solid #38bdf8;}' +
        '#__cgRSBody{width:330px;max-width:92vw;max-height:82vh;overflow:auto;background:#ffffff;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 10px 30px rgba(15,23,42,.35);padding:10px;}' +
        '.__cgRSHead{display:flex;align-items:center;gap:6px;margin-bottom:8px;}' +
        '.__cgRSTitle{font-size:13px;font-weight:800;color:#0f172a;flex:1 1 auto;}' +
        '.__cgRSIconBtn{border:none;background:#e2e8f0;color:#0f172a;border-radius:8px;width:28px;height:28px;cursor:pointer;font-size:13px;font-weight:800;}' +
        '.__cgRSScanRow{display:flex;gap:6px;margin:6px 0;}' +
        '.__cgRSScanBtn{flex:1 1 auto;border:none;border-radius:10px;padding:9px 6px;font-size:12px;font-weight:800;color:#fff;cursor:pointer;}' +
        '#__cgRSPanBtn{background:#16a34a;}' +
        '#__cgRSStatus{font-size:10.5px;color:#475569;min-height:14px;margin:2px 2px 6px;}' +
        '.__cgRSGroup{font-size:11px;font-weight:800;color:#1e293b;margin:6px 2px 4px;display:flex;align-items:center;gap:6px;}' +
        '.__cgRSClear{background:#fee2e2;color:#b91c1c;border:1px solid #fecaca;border-radius:8px;font-size:10.5px;padding:3px 8px;cursor:pointer;font-weight:800;margin-left:auto;}' +
        '#__cgRSFab{display:none;align-items:center;justify-content:center;width:46px;height:46px;border-radius:23px;border:none;background:#12265C;color:#fff;font-size:22px;cursor:pointer;box-shadow:0 6px 18px rgba(18,38,92,.45);}' +
        '.__cgRSMenuWrap{position:relative;}' +
        '.__cgRSChoiceMenu{display:none;position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:10;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 28px rgba(2,6,23,.28);padding:6px;flex-direction:column;gap:4px;}' +
        '.__cgRSChoiceMenu.open{display:flex;}' +
        '.__cgRSChoiceItem{border:none;background:#f8fafc;border-radius:8px;padding:9px 10px;font-size:11.5px;font-weight:800;text-align:left;cursor:pointer;color:#0f172a;}' +
        '.__cgRSChoiceItem:active{background:#e2e8f0;}' +
        '.__cgRSSideBtn{flex:1 1 auto;border:1.5px solid #7c3aed;color:#4c1d95;background:#f5f3ff;border-radius:10px;padding:6px 4px;font-size:11px;font-weight:800;cursor:pointer;line-height:1.3;}' +
      '</style>' +
      '<button id="__cgRSFab" title="PAN / Aadhaar Scan">🪪</button>' +
      '<div id="__cgRSCard">' +
        '<div id="__cgRSBody">' +
          '<div class="__cgRSHead">' +
            '<div class="__cgRSTitle">🪪 PAN / Aadhaar Scan <span style="font-weight:600;color:#64748b;font-size:10px;">(on-device only)</span></div>' +
            '<button type="button" class="__cgRSIconBtn" id="__cgRSMin" title="Minimize">—</button>' +
            '<button type="button" class="__cgRSIconBtn" id="__cgRSClose" title="Hide">✕</button>' +
          '</div>' +
          '<div class="__cgRSScanRow">' +
            '<div class="__cgRSMenuWrap" style="flex:1 1 auto;">' +
              '<button type="button" id="__cgRSPanBtn" class="__cgRSScanBtn" style="width:100%;">📷 PAN Scan</button>' +
              '<div class="__cgRSChoiceMenu" id="__cgRSPanMenu">' +
                '<button type="button" class="__cgRSChoiceItem" data-act="camera">📷 Camera se scan</button>' +
                '<button type="button" class="__cgRSChoiceItem" data-act="gallery">📁 Gallery/photos se chunein</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="__cgRSMenuWrap" style="margin:0 2px 4px;">' +
            '<button type="button" id="__cgRSAadDualBtn" class="__cgRSSideBtn" style="display:block;width:100%;margin:0;background:#6d28d9;border-color:#6d28d9;color:#fff;font-size:11.5px;padding:8px 4px;">📷 Aadhaar — Dono sides ek saath<span style="display:block;font-size:9px;font-weight:600;color:#e9d5ff;">back to back: FRONT, phir BACK photos — fields auto-merge</span></button>' +
            '<div class="__cgRSChoiceMenu" id="__cgRSAadDualMenu">' +
              '<button type="button" class="__cgRSChoiceItem" data-act="camera">📷 Camera — FRONT phir BACK (2 shots)</button>' +
              '<button type="button" class="__cgRSChoiceItem" data-act="gallery">📁 Gallery se 2 photos chunein</button>' +
            '</div>' +
          '</div>' +
          '<input type="file" accept="image/*" id="__cgRSPanFile" style="display:none" />' +
          '<input type="file" accept="image/*" id="__cgRSAadDualFile" multiple style="display:none" />' +
          '<div id="__cgRSStatus">Form ka field focus karke kisi row ke ⤵ dabayein.</div>' +
          '<div class="__cgRSGroup">📁 Saved Records <span style="font-weight:600;color:#64748b;font-size:9px;">— PAN naam se save, tap se pura data wapas</span></div>' +
          '<div style="display:flex;gap:4px;margin:0 2px 5px;">' +
            '<input id="__cgRSRecName" type="text" autocomplete="off" spellcheck="false" placeholder="Record ka naam (jaise: ADWIK JAISWAL)" style="flex:1 1 auto;min-width:0;border:1px solid #cbd5e1;border-radius:8px;padding:5px 8px;font-size:11px;font-weight:600;" />' +
            '<button type="button" id="__cgRSRecSave" style="flex:0 0 auto;border:none;border-radius:8px;background:#16a34a;color:#fff;font-size:11px;font-weight:800;padding:5px 11px;cursor:pointer;">💾 Save</button>' +
          '</div>' +
          '<div id="__cgRSRecList" style="display:flex;flex-direction:column;gap:4px;max-height:152px;overflow:auto;margin:0 2px 6px;"></div>' +
          '<div style="display:flex;gap:4px;margin:0 2px 6px;">' +
            '<button type="button" id="__cgRSNewBtn" style="flex:1 1 auto;border:1.5px solid #16a34a;color:#15803d;background:#f0fdf4;border-radius:8px;font-size:11.5px;font-weight:800;padding:7px 4px;cursor:pointer;">🆕 New Form (fresh data)</button>' +
          '</div>' +
          '<details id="__cgRSRawWrap" style="display:none;margin:0 2px 6px;"><summary style="font-size:9.5px;color:#475569;cursor:pointer;font-weight:700;">🔎 Raw OCR text (support ke liye — copy karke bhejo)</summary><pre id="__cgRSRawText" style="white-space:pre-wrap;word-break:break-word;font-size:9px;max-height:110px;overflow:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:4px;margin:4px 0 0;color:#334155;"></pre></details>' +
          '<div class="__cgRSGroup">🪪 PAN <button type="button" class="__cgRSClear" id="__cgRSClearBtn">🗑️ Clear Data</button></div>' +
          '<div id="__cgRSPanFields" style="display:flex;flex-direction:column;gap:4px;"></div>' +
          '<div class="__cgRSGroup">🪪 Aadhaar <span style="font-weight:600;color:#64748b;font-size:9px;">— ek tap: दोनों side scan, fields auto-merge</span></div>' +
          '<div id="__cgRSAadhaarFields" style="display:flex;flex-direction:column;gap:4px;"></div>' +
        '</div>' +
      '</div>';
    (document.body || document.documentElement).appendChild(host);
    panelEl = host;

    host.querySelector('#__cgRSMin').addEventListener('click', function () { setPanelCollapsed(true); });
    host.querySelector('#__cgRSClose').addEventListener('click', function () { setPanelCollapsed(true); });
    host.querySelector('#__cgRSFab').addEventListener('click', function () { setPanelCollapsed(false); });
    host.querySelector('#__cgRSClearBtn').addEventListener('click', function () { clearScan(); });
    function openScan(kind, side) {
      setPendingAadhaarSide(kind === 'aadhaar' ? side || null : null);
      var nativeCam = window.CloudGSTNative && typeof window.CloudGSTNative.regScanCamera === 'function';
      var label = side === 'front' ? 'Aadhaar FRONT' : side === 'back' ? 'Aadhaar BACK' : 'card';
      if (nativeCam) {
        setStatus('Camera khul raha hai — ' + label + ' ko frame karke photo lein…');
        try { window.CloudGSTNative.regScanCamera(kind); return; } catch (_) { /* gallery pe gir jayein */ }
      }
      var sel = kind === 'pan' ? '#__cgRSPanFile' : '#__cgRSAadDualFile';
      var input = host.querySelector(sel);
      if (input) input.click();
    }
    window.__cgRegScanCameraFallback = function (kind) {
      setStatus('Camera available nahi — gallery/photos se chunein.');
      if (kind !== 'pan' && dualScan.mode) resetDualScan();   // native dual sequence gir gaya — state saaf karo
      setPendingAadhaarSide(kind === 'aadhaar' ? 'front' : null);
      var sel = kind === 'pan' ? '#__cgRSPanFile' : '#__cgRSAadDualFile';
      var input = host.querySelector(sel);
      if (input) input.click();
    };
    window.__cgRegScanCameraCancelled = function () {
      setPendingAadhaarSide(null);
      if (dualScan.mode) {
        var got = dualScan.results.length;
        if (got >= 1) {
          setStatus('Camera band ho gaya — ek photo mil gayi, wahi apply kar rahe hain…');
          finalizeDualScan();
          return;
        }
        resetDualScan();
        setStatus('Camera band ho gaya — dobara 📷 Dono sides dabayein.');
        return;
      }
      setStatus('Camera band ho gaya — dobara 📷 dabayein.');
    };
    function hasNativeCam() { return !!(window.CloudGSTNative && typeof window.CloudGSTNative.regScanCamera === 'function'); }
    function closeChoiceMenus() {
      var open = host.querySelectorAll('.__cgRSChoiceMenu.open');
      for (var i = 0; i < open.length; i++) open[i].classList.remove('open');
    }
    function toggleChoiceMenu(id) {
      var menu = host.querySelector('#' + id);
      if (!menu) return;
      var willOpen = !menu.classList.contains('open');
      closeChoiceMenus();
      if (willOpen) menu.classList.add('open');
    }
    function pickFrom(sel) { var input = host.querySelector(sel); if (input) input.click(); }
    host.querySelector('#__cgRSPanBtn').addEventListener('click', function () {
      if (!hasNativeCam()) { openScan('pan'); return; }   // web/browser: seedha gallery/photos picker
      toggleChoiceMenu('__cgRSPanMenu');
    });
    host.querySelector('#__cgRSPanMenu [data-act="camera"]').addEventListener('click', function () { closeChoiceMenus(); openScan('pan'); });
    host.querySelector('#__cgRSPanMenu [data-act="gallery"]').addEventListener('click', function () { closeChoiceMenus(); pickFrom('#__cgRSPanFile'); });
    host.querySelector('#__cgRSAadDualMenu [data-act="camera"]').addEventListener('click', function () { closeChoiceMenus(); startDualCameraScan(); });
    host.querySelector('#__cgRSAadDualMenu [data-act="gallery"]').addEventListener('click', function () { closeChoiceMenus(); pickFrom('#__cgRSAadDualFile'); });
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      var inside = t && t.closest && (t.closest('.__cgRSChoiceMenu') || t.closest('#__cgRSPanBtn') || t.closest('#__cgRSAadDualBtn'));
      if (!inside) closeChoiceMenus();
    }, true);
    host.querySelector('#__cgRSPanFile').addEventListener('change', function (ev) { handleFile(ev, 'pan'); });
    host.querySelector('#__cgRSAadDualBtn').addEventListener('click', function () {
      if (!hasNativeCam()) { startDualCameraScan(); return; }   // web: seedha 2-photo picker
      toggleChoiceMenu('__cgRSAadDualMenu');
    });
    host.querySelector('#__cgRSAadDualFile').addEventListener('change', function (ev) { handleDualFiles(ev); });
    host.querySelector('#__cgRSRecSave').addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); saveRecord(); });
    host.querySelector('#__cgRSRecName').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); saveRecord(); }
    });
    host.querySelector('#__cgRSNewBtn').addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); newForm(); });

    renderFields();
    renderRecordsList();
    loadScanFromStorage();
    return host;
  }

  function fileToImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('File read fail')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('Image load fail')); };
        img.onload = function () { resolve(img); };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  function imageToCanvas(img, maxSide) {
    var w = img.naturalWidth || img.width || 1;
    var h = img.naturalHeight || img.height || 1;
    var scale = Math.min(1, (maxSide || 1600) / Math.max(w, h));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function tryQrDecode(canvas) {
    try {
      if (typeof window.jsQR !== 'function') return null;
      var ctx = canvas.getContext('2d');
      var imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var out = window.jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
      return out && out.data ? out.data : null;
    } catch (_) {
      return null;
    }
  }

  function applyParsed(kind, parsed) {
    if (!parsed) return false;
    if (kind === 'pan') {
      scanData.panNo = parsed.panNo || scanData.panNo;
      scanData.dob = parsed.dob || scanData.dob;
      if (parsed.panFirst) { scanData.panFirst = parsed.panFirst; scanData.panMiddle = parsed.panMiddle; scanData.panLast = parsed.panLast; }
      if (parsed.fatherFirst) { scanData.fatherFirst = parsed.fatherFirst; scanData.fatherMiddle = parsed.fatherMiddle; scanData.fatherLast = parsed.fatherLast; }
      return true;
    }
    scanData.aadhaarNo = parsed.aadhaarNo || scanData.aadhaarNo;
    scanData.gender = parsed.gender || scanData.gender;
    scanData.dobAadhaar = parsed.dob || scanData.dobAadhaar;
    if (parsed.aadhaarFirst) { scanData.aadhaarFirst = parsed.aadhaarFirst; scanData.aadhaarMiddle = parsed.aadhaarMiddle; scanData.aadhaarLast = parsed.aadhaarLast; }
    scanData.address = parsed.address || scanData.address;
    scanData.pincode = parsed.pincode || scanData.pincode;
    scanData.state = parsed.state || scanData.state;
    scanData.district = parsed.district || scanData.district;
    return true;
  }

  var __isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (__isBrowser) {
  function updateRawView(text, qr) {
    var rawView = panelEl && panelEl.querySelector('#__cgRSRawText');
    var rawWrap = panelEl && panelEl.querySelector('#__cgRSRawWrap');
    if (!rawView || !rawWrap) return;
    var rawTxt = text || '';
    rawView.textContent = rawTxt && rawTxt !== 'ERROR'
      ? rawTxt.slice(0, 4000)
      : '(OCR text nahi mila' + (qr ? ' — sirf QR mila' : '') + ')';
    rawWrap.style.display = 'block';
  }
  window.__cgRegScanProcessed = function (kind, payload) {
    try { if (window.__cgRSWatchdog) { clearTimeout(window.__cgRSWatchdog); window.__cgRSWatchdog = null; } } catch (_) {}
    try {
      var obj = payload && typeof payload === 'object' ? payload : JSON.parse(String(payload || '{}'));
      var qr0 = obj && obj.qr ? String(obj.qr) : null;
      var text0 = obj && obj.text ? String(obj.text) : null;
      var sideHint = obj && (obj.side === 'front' || obj.side === 'back') ? obj.side : null;
      if (dualScan.mode) {
        if (pendingAadhaarSides.length) pendingAadhaarSides.shift();
        dualScan.results.push({ qr: qr0, text: text0, side: sideHint });
        try { enhanceAadhaarSecureQr('aadhaar', qr0); } catch (_) {}
        try { updateRawView(text0, qr0); } catch (_) {}
        if (dualScan.nativeSequence) {          // aadhaar_dual: native back-to-back capture — camera JS se dubara nahi kholna
          if (dualScan.results.length < 2) {
            setStatus(sideHint === 'back' ? 'Back ✓ — Front bhi processing me hai…' : 'Front ✓ ho gaya — Back bhi processing me hai…');
            armNativeDualWatchdog();
            return;
          }
          finalizeDualScan();
          return;
        }
        if (dualScan.mode === 'camera' && dualScan.results.length === 1) {
          setStatus('Front ✓ ho gaya — ab CARD KA BACK side dikhayein (camera 1-2 sec me dobara khulega)…');
          setTimeout(function () {
            openAadhaarCamera('back');
          }, 1500);
          return;
        }
        if (dualScan.results.length < 2) {
          setStatus('Photo 1/2 ho gayi — doosri scan ho rahi hai…');
          if (dualScan.mode === 'gallery' && dualScan.queue && dualScan.queue.length) {
            processScanFile(dualScan.queue.shift(), 'aadhaar', 'back');
          }
          return;
        }
        finalizeDualScan();
        return;
      }
      var side = pendingAadhaarSides.length ? pendingAadhaarSides.shift() : null;
      if (!side && String(kind || '') === 'aadhaar') {
        try {
          var sc0 = scoreAadhaarSide(text0, qr0);
          if ((sc0.label === 'front' || sc0.label === 'back') && Math.abs(sc0.frontScore - sc0.backScore) >= 2) side = sc0.label;
        } catch (_) {}
      }
      try { enhanceAadhaarSecureQr(String(kind || 'pan'), obj && obj.qr ? String(obj.qr) : null); } catch (_) {}
      try { updateRawView(obj && obj.text ? String(obj.text) : '', obj && obj.qr ? String(obj.qr) : null); } catch (_) {}
      applyScanResult(String(kind || 'pan'), obj && obj.qr ? String(obj.qr) : null, obj && obj.text ? String(obj.text) : null, side);
    } catch (e) {
      setStatus('Scan parse fail — clear photo try karein.');
    }
  };

  window.__cgRegScanLoaded = function (json) {
    try { absorbLoadedPayload(JSON.parse(String(json || 'null'))); } catch (_) {}
  };
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('File read fail')); };
      reader.onload = function () {
        var s = String(reader.result || '');
        var comma = s.indexOf(',');
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      reader.readAsDataURL(file);
    });
  }

  function applyScanResult(kind, qr, text, side) {
    setPanelCollapsed(false);
    if (kind === 'aadhaar' && (side === 'front' || side === 'back')) {
      return applyAadhaarSideResult(side, qr, text);
    }

    // 1) QR structured parse try karo (Aadhaar XML ya PAN markers)
    var qrXml = null, qrPan = null;
    if (qr) {
      qrXml = parseAadhaarQrXml(qr);
      if (!qrXml) {
        var qp = parsePanQrPayload(qr);
        if (qp && (qp.panNo || qp.panFirst || qp.dob)) {
          // Signed-blob me bina marker wala stray pan OCR ke against trust nahi hoga
          if (qp.panAmbiguous && !qp.panByMarker && !qp.panFirst && !qp.dob) delete qp.panNo;
          if (qp.panNo || qp.panFirst || qp.dob) qrPan = qp;
        }
      }
    }

    // 2) OCR text parse (agar native ne diya)
    var textParsed = (text && text !== 'ERROR')
      ? (kind === 'pan' ? parsePanText(text) : parseAadhaarText(text))
      : null;

    // 3) Merge: Aadhaar XML (structured) strongest; phir OCR; phir QR-pan
    if (qrXml) {
      resetKindFields('aadhaar');
      applyParsed('aadhaar', qrXml);
      if (textParsed) applyParsedFillEmpty('aadhaar', textParsed);
      renderFields(); saveScan();
      var xs = kindFoundSummary('aadhaar');
      setStatus('QR se Aadhaar data mil gaya ✓ (' + xs.count + ' fields: ' + xs.text + ') — verify karke ⤵ se bharein.');
      return true;
    }

    var effKind = kind === 'pan' ? 'pan' : 'aadhaar';
    var merged = null;
    if (effKind === 'pan') {
      merged = mergePanParsed(qrPan, textParsed);
    } else if (textParsed) {
      merged = textParsed;
    }
    if (merged) {
      resetKindFields(effKind);
      applyParsed(effKind, merged);
      renderFields(); saveScan();
      var sum = kindFoundSummary(effKind);
      var via = (qr && !text) ? 'QR se' : (qr && text ? 'QR + OCR se' : 'Is scan se');
      if (sum.count > 0) {
        setStatus(via + ' ' + sum.count + ' fields mile: ' + sum.text + ' — verify karke ⤵ se bharein.');
      } else {
        setStatus('Card padha gaya par details nahi mile — clear, seedhi, poori card-photo try karein.');
      }
      return true;
    }
    setStatus('Card read nahi ho paya — clear, seedhi, poori photo try karein.');
    return false;
  }

  // Sirf ek side scan: uske key-group ke fields overwrite karo (dobara scan = refresh), doosri side chhu nahi jata.
  // QR (Aadhaar XML) side ke fields me strongest; OCR se khali rehne wale fill.
  var SIDE_LABEL = { front: 'Aadhaar FRONT (naam/DOB)', back: 'Aadhaar BACK (address)' };
  var SIDE_KEY_LABEL = {
    aadhaarNo: 'Aadhaar no', gender: 'Gender', dobAadhaar: 'DOB',
    aadhaarFirst: 'Naam', aadhaarMiddle: 'Naam', aadhaarLast: 'Naam',
    address: 'Address', pincode: 'PIN', state: 'State', district: 'District'
  };
  function sideGroupValue(side, parsed, qrXml, key) {
    var q = qrXml, t = parsed;
    var v = '';
    if (q) {
      if (key === 'dobAadhaar') v = q.dob || '';
      else v = q[key] || '';
    }
    if (!v && t) {
      if (key === 'dobAadhaar') v = t.dob || '';
      else v = t[key] || '';
    }
    return v || '';
  }
  // DOM-free core: side ke keys fill karo, { found:[labels], hadInput:bool } lautao
  function applySideValues(side, qr, text) {
    var keys = side === 'front' ? AADHAAR_FRONT_KEYS : AADHAAR_BACK_KEYS;
    var qrXml = qr ? parseAadhaarQrXml(qr) : null;
    var textParsed = (text && text !== 'ERROR') ? (side === 'back' ? parseAadhaarBackText(text) : parseAadhaarText(text)) : null;
    // Overwrite guard (v6.3.68): galat slot assignment par bhi BACK text se FRONT
    // fields (naam/DOB/gender) kabhi na bharo — aur FRONT text se BACK address nahi.
    // Confident classification (margin >= 3) hi gate lagata hai; QR (truth) par gate nahi.
    if (textParsed && !qrXml) {
      var sc = scoreAadhaarSide(text, null);
      if (side === 'front' && sc.label === 'back' && (sc.backScore - sc.frontScore) >= 3) textParsed = null;
      if (side === 'back' && sc.label === 'front' && (sc.frontScore - sc.backScore) >= 3) textParsed = null;
    }
    var got = [];
    keys.forEach(function (k) {
      var v = sideGroupValue(side, textParsed, qrXml, k);
      if (v) {
        scanData[k] = v;
        var lab = SIDE_KEY_LABEL[k] || k;
        if (got.indexOf(lab) < 0) got.push(lab);
      }
    });
    return { found: got, hadInput: !!(qr || (text && text !== 'ERROR')) };
  }
  function applyAadhaarSideResult(side, qr, text) {
    var r = applySideValues(side, qr, text);
    var got = r.found;
    renderFields(); saveScan();
    var tag = side === 'front' ? 'FRONT' : 'BACK';
    var via = (qr && text) ? 'QR + OCR se' : (qr ? 'QR se' : (text ? 'OCR se' : ''));
    if (got.length) {
      setStatus(tag + ' side scan ✓ ' + via + ': ' + got.join(', ') + ' mile' + (side === 'front' ? ' — ab 📷 Back scan karein (address ke liye).' : '.'));
      return true;
    }
    if (text === 'ERROR' || (!qr && !text)) {
      setStatus('Scan read nahi ho paya — clear, seedhi, poori ' + tag + ' photo try karein.');
      return false;
    }
    setStatus(tag + ' side padha gaya par is side ke fields nahi mile — sahi side ki photo hai? Clear, poori photo try karein.');
    return false;
  }
  // Dual scan ka result merge: dono images classify -> sahi side -> fields -> ek saath render
  function finalizeDualScan() {
    var res = dualScan.results.slice();
    resetDualScan();
    if (!res.length) { setStatus('Dono sides scan nahi ho payi — dobara try karein.'); return; }
    var assign = assignDualSides(res);
    var single = res.length === 1;
    var singleQr = single && res[0].qr && parseAadhaarQrXml(res[0].qr);
    if (singleQr) {
      assign = [{ side: 'front', idx: 0 }, { side: 'back', idx: 0 }];   // QR me poora data — dono sides bharo
    }
    if (assign.length >= 2) {
      resetKindFields('aadhaar');
    } else {
      assign.forEach(function (a) {      // sirf wahi side saaf karo jo ab scan hui; doosri side surakshit
        (a.side === 'front' ? AADHAAR_FRONT_KEYS : AADHAAR_BACK_KEYS).forEach(function (k) { scanData[k] = ''; });
      });
    }
    var parts = [];
    assign.forEach(function (a) {
      var r = applySideValues(a.side, res[a.idx].qr, res[a.idx].text);
      var tag = a.side === 'front' ? 'Front' : 'Back';
      parts.push(tag + ': ' + (r.found.length ? r.found.join(', ') : 'kuch nahi mila'));
    });
    if (assign.length < res.length) parts.push('(1 photo classify nahi hui — order se assign kiya)');
    renderFields(); saveScan();
    setPanelCollapsed(false);
    toast('Aadhaar front + back scan ho gaya ✓');
    setStatus('Dono sides merge ho gaya ✓ — ' + parts.join(' | ') + ' — verify karke ⤵ se bharein.');
  }
  // Aadhaar camera (re)open — module scope se callable (openScan sirf ensurePanel ke closure me hai)
  function openAadhaarCamera(side) {
    setPendingAadhaarSide(side);
    setPanelCollapsed(false);
    var label = side === 'back' ? 'CARD KA BACK side' : 'CARD KA FRONT side';
    setStatus('Camera khul raha hai — ' + label + ' ki photo lein…');
    try {
      if (window.CloudGSTNative && typeof window.CloudGSTNative.regScanCamera === 'function') {
        window.CloudGSTNative.regScanCamera('aadhaar');
        return;
      }
    } catch (_) { /* gallery/file pe gir jayein */ }
    var input = panelEl && panelEl.querySelector('#__cgRSAadDualFile');
    if (input) input.click();
  }
  // Safety net: native camera sequence ke 2nd result ke na aane par bhi flow dobhi na rahe
  function armNativeDualWatchdog() {
    try { if (window.__cgRSWatchdog) clearTimeout(window.__cgRSWatchdog); } catch (_) {}
    window.__cgRSWatchdog = setTimeout(function () {
      if (!dualScan.mode) return;
      if (dualScan.results.length >= 1) {
        setStatus('Back side scan timeout — jo photo mili wahi apply kar rahe hain…');
        finalizeDualScan();
      } else {
        resetDualScan();
        setStatus('Scan timeout — dobara try karein.');
      }
    }, 90000);
  }
  function startDualCameraScan() {
    var nativeCam = window.CloudGSTNative && typeof window.CloudGSTNative.regScanCamera === 'function';
    if (nativeCam) {
      dualScan.mode = 'camera';
      dualScan.results = [];
      dualScan.nativeSequence = true;   // native dono shots ek ke baad ek khud dikhayega
      setPendingAadhaarSide('front');
      setPanelCollapsed(false);
      setStatus('Camera khul raha hai — pehle FRONT photo lo, BACK wala camera khud khulega…');
      armNativeDualWatchdog();
      try { window.CloudGSTNative.regScanCamera('aadhaar_dual'); return; } catch (_) { resetDualScan(); /* gallery pe gir jayein */ }
    }
    var input = panelEl && panelEl.querySelector('#__cgRSAadDualFile');
    if (input) input.click();
  }
  function handleDualFiles(ev) {
    var files = Array.prototype.slice.call((ev && ev.target && ev.target.files) || []).slice(0, 2);
    try { if (ev && ev.target) ev.target.value = ''; } catch (_) {}
    if (!files.length) return;
    setPanelCollapsed(false);
    if (files.length === 1) {   // sirf ek chuni — side photo ke content se apne aap pehchani jayegi (front/back)
      setPendingAadhaarSide(null);
      setStatus('Ek photo chuni — Front ya Back apne aap pehchan rahe hain…');
      processScanFile(files[0], 'aadhaar', null);
      return;
    }
    dualScan.mode = 'gallery';
    dualScan.results = [];
    dualScan.nativeSequence = false;
    dualScan.queue = files.slice(1);      // doosri photo pehli ka result aane ke BAAD hi scan hogi
    setPendingAadhaarSide(null);
    setStatus('Photo 1/2 scan ho rahi hai…');
    processScanFile(files[0], 'aadhaar', 'front');
  }

  // QR-pan (structured) wins per-field; OCR fills baaki; weak QR panNo sirf tab jab OCR me panNo na ho
  function mergePanParsed(qrPan, ocr) {
    if (!qrPan && !ocr) return null;
    var base = ocr ? Object.assign({}, ocr) : {
      panNo: '', dob: '', panFirst: '', panMiddle: '', panLast: '', fatherFirst: '', fatherMiddle: '', fatherLast: ''
    };
    if (qrPan) {
      var strongPan = qrPan.panNo && !qrPan.panAmbiguous;
      if (strongPan || !base.panNo) base.panNo = qrPan.panNo || base.panNo;
      if (qrPan.dob && !base.dob) base.dob = qrPan.dob;
      if (qrPan.panFirst) { base.panFirst = qrPan.panFirst; base.panMiddle = qrPan.panMiddle; base.panLast = qrPan.panLast; }
      if (qrPan.fatherFirst) { base.fatherFirst = qrPan.fatherFirst; base.fatherMiddle = qrPan.fatherMiddle; base.fatherLast = qrPan.fatherLast; }
    }
    return base;
  }

  // QR ke saath OCR bhi use — sirf khali fields bharo
  function applyParsedFillEmpty(kind, parsed) {
    if (kind !== 'aadhaar' || !parsed) return;
    ['aadhaarNo', 'gender', 'address', 'pincode', 'state', 'district'].forEach(function (k) {
      if (parsed[k] && !scanData[k]) scanData[k] = parsed[k];
    });
    if (parsed.dob && !scanData.dobAadhaar) scanData.dobAadhaar = parsed.dob;
    if (parsed.aadhaarFirst && !scanData.aadhaarFirst) {
      scanData.aadhaarFirst = parsed.aadhaarFirst;
      scanData.aadhaarMiddle = parsed.aadhaarMiddle;
      scanData.aadhaarLast = parsed.aadhaarLast;
    }
  }

  function browserFallback(file, kind) {
    setStatus('QR scan try ho raha hai…');
    fileToImage(file).then(function (img) {
      var canvas = imageToCanvas(img, 1600);
      var qr = tryQrDecode(canvas);
      if (dualScan.mode === 'gallery') {          // browser me OCR bridge nahi — QR-only dual
        if (pendingAadhaarSides.length) pendingAadhaarSides.shift();
        dualScan.results.push({ qr: qr || null, text: null });
        if (dualScan.results.length < 2) {
          setStatus('Ek photo ho gayi — QR doosri se try ho raha hai…');
          if (dualScan.queue && dualScan.queue.length) processScanFile(dualScan.queue.shift(), 'aadhaar', 'back');
          return;
        }
        finalizeDualScan();
        return;
      }
      if (qr) {
        if (applyScanResult(kind, qr, null)) return;
        setStatus('QR mila par data samajh nahi aaya — app ke in-app window me try karein.');
        return;
      }
      setStatus('QR nahi mila; is browser me OCR bridge nahi hai — app ke in-app registration window me try karein.');
    }).catch(function () {
      setStatus('Image load fail — clear photo try karein.');
    });
  }

  function processScanFile(file, kind, side) {
    readFileAsBase64(file).then(function (b64) {
      var nativeProcess = window.CloudGSTNative && typeof window.CloudGSTNative.regScanProcess === 'function'
        ? window.CloudGSTNative.regScanProcess
        : null;
      if (nativeProcess) {
        try {
          nativeProcess.call(window.CloudGSTNative, kind, b64);
          setStatus('On-device scan chal raha hai…');
          try { if (window.__cgRSWatchdog) clearTimeout(window.__cgRSWatchdog); } catch (_) {}
          window.__cgRSWatchdog = setTimeout(function () {
            if (dualScan.mode) {
              if (dualScan.results.length >= 1) {
                setStatus('Doosri photo ka result nahi aaya — jo photo mili wahi apply kar rahe hain…');
                finalizeDualScan();
              } else {
                resetDualScan();
                setStatus('Scan timeout — clear/seedhi photo ke saath dobara try karein.');
              }
              return;
            }
            setStatus('Scan timeout — clear/seedhi photo ke saath dobara try karein.');
          }, 45000);
          return;
        } catch (_) { /* fall through to browser fallback */ }
      }
      browserFallback(file, kind);
    }).catch(function () {
      setStatus('File read fail — dobara try karein.');
    });
  }

  function handleFile(ev, kind, side) {
    var input = ev && ev.target;
    var file = input && input.files && input.files[0];
    try { if (input) input.value = ''; } catch (_) {}
    if (!file) return;
    setPendingAadhaarSide(kind === 'aadhaar' ? side || null : null);
    setStatus((side === 'front' ? 'Aadhaar FRONT' : side === 'back' ? 'Aadhaar BACK' : 'Document') + ' padh raha hai (on-device)…');
    setPanelCollapsed(false);
    processScanFile(file, kind, side);
  }

  function installUI() {
    try {
      var host = String((window.location && window.location.hostname) || '').toLowerCase();
      if (!/(^|\.)gst\.gov\.in$/.test(host)) return;
      if (window.__cgRegScanInstalled) return;
      window.__cgRegScanInstalled = 1;
      trackFocus();
      if (!document.body) {
        document.addEventListener('DOMContentLoaded', installUI, { once: true });
        return;
      }
      ensurePanel();
    } catch (e) { /* never break the page */ }
  }

  return {
    splitName: splitName,
    formatAadhaar: formatAadhaar,
    normGender: normGender,
    findPan: findPan,
    parsePanText: parsePanText,
    parsePanQrPayload: parsePanQrPayload,
    parseAadhaarQrXml: parseAadhaarQrXml,
    looksLikeSecureQr: looksLikeSecureQr,
    decodeSecureAadhaarQr: decodeSecureAadhaarQr,
    gunzipBytes: gunzipBytes,
    inflateRawBytes: inflateRawBytes,
    parseAadhaarText: parseAadhaarText,
    pickAadhaarName: pickAadhaarName,
    cleanAadhaarAddress: cleanAadhaarAddress,
    applySideValues: applySideValues,
    parseAadhaarBackText: parseAadhaarBackText,
    scoreAadhaarSide: scoreAadhaarSide,
    classifyAadhaarSide: classifyAadhaarSide,
    assignDualSides: assignDualSides,
    emptyScanData: emptyScanData,
    buildScanEnvelope: buildScanEnvelope,
    parseScanEnvelope: parseScanEnvelope,
    recordLabelFromData: recordLabelFromData,
    normalizeSavedRecords: normalizeSavedRecords,
    recordToScanData: recordToScanData,
    installUI: installUI
  };
});
