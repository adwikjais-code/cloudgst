(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.Gstr2bParser = api;
    root.gpExtractB2bSellersFromData = api.gpExtractB2bSellersFromData;
    root.gpExtractEcoList = api.gpExtractEcoList;
    root.gpB2bSummaryFromSellers = api.gpB2bSummaryFromSellers;
    root.gpPackB2bJson = api.gpPackB2bJson;
    root.gpParseGstr2bStatusFlags = api.gpParseGstr2bStatusFlags;
    root.gpBuildGstr2bStatusToken = api.gpBuildGstr2bStatusToken;
    root.gpMergePortalSaveData = api.gpMergePortalSaveData;
    root.__gpExtractB2b = api.gpExtractB2bSellersFromData;
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : null), function () {
  "use strict";

  function decodeBase64Utf8(raw) {
    if (typeof Buffer === "function") {
      return Buffer.from(raw, "base64").toString("utf8");
    }
    var bytes = Uint8Array.from(atob(raw), function (ch) { return ch.charCodeAt(0); });
    return new TextDecoder("utf-8").decode(bytes);
  }

  function pickTax(obj, primaryKey, portalKey) {
    if (!obj || typeof obj !== "object") return 0;
    var v1 = obj[primaryKey];
    var v2 = obj[portalKey];
    if (v1 !== undefined && v1 !== null && v1 !== "" && (Number(v1) !== 0 || v2 === undefined || v2 === null)) {
      return Number(v1) || 0;
    }
    return Number(v2 || 0) || 0;
  }

  function gpExtractB2bSellersFromObj(parsed) {
    var docRoot = (parsed && parsed.data && parsed.data.docdata) || (parsed && parsed.docdata) || {};
    var b2b = Array.isArray(docRoot.b2b) ? docRoot.b2b : [];
    return b2b.map(function (sup) {
      var invs = Array.isArray(sup && sup.inv) ? sup.inv : [];
      var taxable = 0, igst = 0, cgst = 0, sgst = 0, cess = 0;
      var invoices = [];
      invs.forEach(function (inv) {
        var items = Array.isArray(inv && inv.items) ? inv.items : (Array.isArray(inv && inv.itms) ? inv.itms : []);
        var iTx = 0, iI = 0, iC = 0, iS = 0, iCs = 0;
        var rates = new Set();
        if (items.length) {
          items.forEach(function (it) {
            var d = (it && it.itm_det && typeof it.itm_det === "object") ? it.itm_det : it;
            iTx += Number((d && d.txval) || 0) || 0;
            iI += pickTax(d, "igst", "iamt");
            iC += pickTax(d, "cgst", "camt");
            iS += pickTax(d, "sgst", "samt");
            iCs += pickTax(d, "cess", "csamt");
            if (d && d.rt !== undefined && d.rt !== null && d.rt !== "") rates.add(String(d.rt) + "%");
          });
        } else {
          iTx = Number((inv && inv.txval) || 0) || 0;
          iI = pickTax(inv, "igst", "iamt");
          iC = pickTax(inv, "cgst", "camt");
          iS = pickTax(inv, "sgst", "samt");
          iCs = pickTax(inv, "cess", "csamt");
          if (inv && inv.rt !== undefined && inv.rt !== null && inv.rt !== "") rates.add(String(inv.rt) + "%");
        }
        taxable += iTx; igst += iI; cgst += iC; sgst += iS; cess += iCs;
        invoices.push({
          num: String((inv && (inv.inum || inv.invnum)) || "").trim(),
          dt: String((inv && (inv.dt || inv.idt || inv.inv_dt || inv.docdt || inv.irngendate)) || "").trim(),
          val: Math.round(Number((inv && inv.val) || (iTx + iI + iC + iS + iCs)) * 100) / 100,
          txval: Math.round(iTx * 100) / 100,
          igst: Math.round(iI * 100) / 100,
          cgst: Math.round(iC * 100) / 100,
          sgst: Math.round(iS * 100) / 100,
          cess: Math.round(iCs * 100) / 100,
          rate: Array.from(rates).join("/"),
          itcavl: String((inv && inv.itcavl) || "Y").trim().toUpperCase(),
          rev: String((inv && inv.rev) || "N").trim().toUpperCase()
        });
      });
      return {
        name: String((sup && (sup.trdnm || sup.ctin)) || "Supplier").trim(),
        gstin: String((sup && sup.ctin) || "").trim().toUpperCase(),
        supfildt: String((sup && sup.supfildt) || "").trim(),
        invCount: invs.length,
        taxable: Math.round(taxable * 100) / 100,
        igst: Math.round(igst * 100) / 100,
        cgst: Math.round(cgst * 100) / 100,
        sgst: Math.round(sgst * 100) / 100,
        cess: Math.round(cess * 100) / 100,
        invoices: invoices
      };
    });
  }

  function gpExtractB2bSellersFromData(data) {
    var g2b = data && data.gstr2b ? data.gstr2b : null;
    var srvSellers = (g2b && Array.isArray(g2b.b2bSellers)) ? g2b.b2bSellers : [];
    if (srvSellers.length && srvSellers.some(function (s) { return Array.isArray(s.invoices) && s.invoices.length; })) {
      return srvSellers;
    }
    var b64 = g2b && g2b.jsonBase64;
    if (!b64 || String(b64).indexOf("data:application/zip") === 0) return srvSellers;
    try {
      var str = String(b64);
      var raw = str.indexOf(",") >= 0 ? str.split(",")[1] : str;
      var text = decodeBase64Utf8(raw).replace(/^\uFEFF/, "");
      var parsed = JSON.parse(text);
      var parsedSellers = gpExtractB2bSellersFromObj(parsed);
      return parsedSellers.length ? parsedSellers : srvSellers;
    } catch (_) {
      return srvSellers;
    }
  }

  function gpExtractEcoList(data, fallbackPlatformsStr) {
    var rows = data && data.ecommerceTcs && data.ecommerceTcs.rows;
    if (Array.isArray(rows) && rows.length) {
      return rows.map(function (r) {
        return {
          name: String(r.ecoName || "E-Commerce Operator").trim(),
          gstin: String(r.ecoGstin || "").trim().toUpperCase(),
          gross: Number(r.grossTaxableAmount || 0),
          tcs: Number(r.tcsIgst || 0) + Number(r.tcsCgst || 0) + Number(r.tcsSgst || 0)
        };
      });
    }
    if (fallbackPlatformsStr) return [{ name: fallbackPlatformsStr, gstin: "", gross: 0, tcs: 0 }];
    return [];
  }

  function gpB2bSummaryFromSellers(list) {
    var arr = Array.isArray(list) ? list : [];
    var t = arr.reduce(function (a, s) {
      a.igst += Number((s && s.igst) || 0);
      a.cgst += Number((s && s.cgst) || 0);
      a.sgst += Number((s && s.sgst) || 0);
      a.cess += Number((s && s.cess) || 0);
      a.taxable += Number((s && s.taxable) || 0);
      return a;
    }, { igst: 0, cgst: 0, sgst: 0, cess: 0, taxable: 0 });
    return {
      igst: Math.round(t.igst * 100) / 100,
      cgst: Math.round(t.cgst * 100) / 100,
      sgst: Math.round(t.sgst * 100) / 100,
      cess: Math.round(t.cess * 100) / 100,
      taxable: Math.round(t.taxable * 100) / 100,
      b2bSuppliersCount: arr.length
    };
  }

  function gpPackB2bJson(sellers) {
    var LIMIT = 48000;
    var list = Array.isArray(sellers) ? sellers.slice() : [];
    var j = JSON.stringify(list);
    if (j.length <= LIMIT) return { json: j, note: "" };
    var stripInvoices = function (arr) {
      return arr.map(function (s) {
        return Object.assign({}, s, { invoices: [], invoiceDetailOmitted: true });
      });
    };
    var packed = stripInvoices(list);
    j = JSON.stringify(packed);
    if (j.length <= LIMIT) return { json: j, note: "B2B invoice detail sheet me nahi bheji (" + list.length + " suppliers ke totals bheje)" };
    var kept = list.slice().sort(function (a, b) { return Number(b.taxable || 0) - Number(a.taxable || 0); });
    while (j.length > LIMIT && kept.length > 1) {
      kept.pop();
      j = JSON.stringify(stripInvoices(kept));
    }
    return {
      json: j.length <= LIMIT ? j : "[]",
      note: "B2B JSON me sirf " + kept.length + "/" + list.length + " suppliers bheje (sheet cell limit) — kam value wale chhoot gaye"
    };
  }

  function gpParseGstr2bStatusFlags(rawStatus) {
    var s = String(rawStatus || "").trim().toUpperCase();
    var tokens = s ? s.split("|").map(function (x) { return x.trim(); }).filter(Boolean) : [];
    var hasNotGen = tokens.indexOf("NOT_GENERATED") >= 0 || s.indexOf("NOT") === 0;
    var has2bFail = tokens.indexOf("2B_FAILED") >= 0;
    var hasTcsFail = tokens.indexOf("TCS_FAILED") >= 0;
    var has2bSkipped = tokens.indexOf("2B_SKIPPED") >= 0;
    var hasTcsSkipped = tokens.indexOf("TCS_SKIPPED") >= 0;
    var parts = [];
    if (has2bFail) parts.push("GSTR-2B portal se fetch nahi hua");
    else if (has2bSkipped) parts.push("GSTR-2B is fetch me select nahi tha");
    if (hasTcsFail) parts.push("E-Com / TCS portal se fetch nahi hua");
    else if (hasTcsSkipped) parts.push("E-Com / TCS is fetch me select nahi tha");
    return {
      gstr2bStatus: s,
      gstr2bNotGenerated: hasNotGen,
      missing: { gstr2b: has2bFail || has2bSkipped, tcs: hasTcsFail || hasTcsSkipped },
      partialNote: parts.length ? ("Adhoora fetch — " + parts.join(" | ")) : ""
    };
  }

  // "Tax Period" cell ko mmYYYY (jaise "102026") me normalize — unparseable par "" (row drop NAHI karti)
  var __GP_MONTH_MAP = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
  function gpTcsTaxPeriodToFp(v) {
    var s = String(v == null ? "" : v).trim().toUpperCase();
    if (!s) return "";
    var pad2 = function (n) { return (n < 10 ? "0" : "") + n; };
    var m;
    // 6-digit mmYYYY (102026)
    if ((m = s.match(/^(\d{2})(\d{4})$/))) {
      var mmA = Number(m[1]);
      if (mmA >= 1 && mmA <= 12) return pad2(mmA) + m[2];
      return "";
    }
    // mm/yyyy ya mm-yyyy ya mm.yyyy (10/2026, 10-2026)
    if ((m = s.match(/^(\d{1,2})[\/\-.](\d{4})$/))) {
      var mmB = Number(m[1]);
      if (mmB >= 1 && mmB <= 12) return pad2(mmB) + m[2];
      return "";
    }
    // yyyy-mm (2026-10)
    if ((m = s.match(/^(\d{4})[\/\-.](\d{1,2})$/))) {
      var mmC = Number(m[2]);
      if (mmC >= 1 && mmC <= 12) return pad2(mmC) + m[1];
      return "";
    }
    // Month-name wala format: "October 2026", "Oct-26", "31 Oct, 2026", "NOV 2026"
    var tokens = s.match(/[A-Z]{3,9}/g) || [];
    var mi = 0;
    for (var i = 0; i < tokens.length; i++) {
      mi = __GP_MONTH_MAP[tokens[i]] || __GP_MONTH_MAP[tokens[i].slice(0, 3)] || 0;
      if (mi) break;
    }
    if (mi) {
      var ym = s.match(/\d{4}/);
      var yr = "";
      if (ym) yr = ym[0];
      else {
        var after = s.match(/[A-Z]{3,9}[^0-9]{0,5}(\d{2})/);
        if (after) { var yy = Number(after[1]); yr = (yy >= 50 ? "19" : "20") + after[1]; }
      }
      if (yr && yr.length === 4) return pad2(mi) + yr;
    }
    return "";
  }

  function gpTcsFindPeriodInCells(cells) {
    var arr = Array.isArray(cells) ? cells : [];
    for (var i = 0; i < arr.length; i++) {
      var value = String(arr[i] == null ? "" : arr[i]).trim();
      if (value && gpTcsTaxPeriodToFp(value)) return value;
    }
    return "";
  }

  // Extract only recognizable period-shaped substrings from the visible row text fallback.
  // A free-form chunk is never itself treated as a tax period.
  function gpTcsFindPeriodInText(text) {
    var s = String(text == null ? "" : text);
    var month = "(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)";
    var patterns = [
      new RegExp("\\b" + month + "[-\\s,]*\\d{2,4}\\b", "gi"),
      new RegExp("\\b\\d{1,2}[-\\s,]+" + month + "[-\\s,]+\\d{2,4}\\b", "gi"),
      /\b(?:0?[1-9]|1[0-2])[-/.]\d{4}\b/g,
      /\b\d{4}[-/.](?:0?[1-9]|1[0-2])\b/g,
      /\b(?:0[1-9]|1[0-2])\d{4}\b/g
    ];
    var foundFp = "", foundValue = "";
    for (var p = 0; p < patterns.length; p++) {
      var matches = s.match(patterns[p]) || [];
      for (var j = 0; j < matches.length; j++) {
        var candidate = String(matches[j]).trim();
        var fp = gpTcsTaxPeriodToFp(candidate);
        if (!fp) continue;
        if (foundFp && foundFp !== fp) return "";
        if (!foundFp) { foundFp = fp; foundValue = candidate; }
      }
    }
    return foundValue;
  }

  // TCS rows ko requested period (mmYYYY) par fail-closed filter — portal ka summary page kabhi FY-wide /
  // hidden tables ke rows de deta hai. Galat mahine ka ya period-unknown data kabhi save nahi karna.
  // - sirf requested period se match rows rakho
  // - doosre parsable periods ko dropped count karo
  // - missing/unparseable period ko unverified count karo aur poora result khaali rakho; caller failure maane
  function gpFilterTcsRowsByPeriod(rows, wantFp) {
    var arr = Array.isArray(rows) ? rows : [];
    var want = gpTcsTaxPeriodToFp(wantFp);
    var kept = [], dropped = 0, unverified = 0;
    if (!want) {
      return { rows: kept, kept: 0, dropped: 0, unverified: arr.length, mismatchAll: false, want: "" };
    }
    for (var i = 0; i < arr.length; i++) {
      var r = arr[i];
      var p = r && r.taxPeriod ? gpTcsTaxPeriodToFp(r.taxPeriod) : "";
      if (!p) unverified++;
      else if (p === want) kept.push(r);
      else dropped++;
    }
    return { rows: unverified ? [] : kept, kept: unverified ? 0 : kept.length, dropped: dropped, unverified: unverified, mismatchAll: dropped > 0 && kept.length === 0 && unverified === 0, want: want };
  }

  function gpBuildGstr2bStatusToken(flags) {
    var f = flags || {};
    var miss = f.missing || {};
    var tokens = [];
    var skipped = f.skipped || {};
    if (f.gstr2bNotGenerated) tokens.push("NOT_GENERATED");
    if (skipped.gstr2b) tokens.push("2B_SKIPPED");
    else if (!f.gstr2bNotGenerated && miss.gstr2b) tokens.push("2B_FAILED");
    if (skipped.tcs) tokens.push("TCS_SKIPPED");
    else if (miss.tcs) tokens.push("TCS_FAILED");
    return tokens.join("|");
  }

  // Native returns the original ZIP, not a silently truncated first JSON.
  // Bound inflation per entry and validate the CRC before any Sheet/Drive write.
  function read2bArchive(raw) {
    const limit = 25 * 1024 * 1024;
    if (raw.length > Math.ceil(limit / 3) * 4) throw new Error('ZIP > 25 MB');
    const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
    const dv = new DataView(bytes.buffer);
    const u16 = i => dv.getUint16(i, true), u32 = i => dv.getUint32(i, true);
    const decode = new TextDecoder('utf-8', {fatal:true});
    const zip = typeof require === 'function' ? require('fflate') : globalThis.fflate;
    const invalid = () => { throw new Error('GSTR-2B ZIP invalid, incomplete ya unsupported hai. Save roka gaya.'); };
    let end = bytes.length - 22;
    while (end >= 0 && end >= bytes.length - 65557 && u32(end) !== 0x06054b50) end--;
    if (end < 0 || u32(end) !== 0x06054b50 || end+22+u16(end+20) !== bytes.length || u32(end+4)) invalid();
    let pos = u32(end+16), total = 0;
    const count = u16(end+10), files = [], names = new Set();
    if (count > 512 || count !== u16(end+8) || pos+u32(end+12) !== end) invalid();
    const table = Uint32Array.from({length:256}, (_, n) => {
      for (let i=0; i<8; i++) n = (n>>>1) ^ ((n&1) ? 0xedb88320 : 0);
      return n;
    });
    for (let i=0; i<count; i++) {
      if (pos+46>end || u32(pos)!==0x02014b50) invalid();
      const entry = pos, nameEnd = pos+46+u16(pos+28);
      pos = nameEnd+u16(entry+30)+u16(entry+32);
      if (pos>end) invalid();
      const name = decode.decode(bytes.subarray(entry+46,nameEnd));
      if (!/\.json$/i.test(name)) continue;
      const method = u16(entry+10), size = u32(entry+24), offset = u32(entry+42);
      total += size;
      if (!size || total>limit || names.has(name) || (u16(entry+8)&1) || offset+30>end || u32(offset)!==0x04034b50) invalid();
      names.add(name);
      const start = offset+30+u16(offset+26)+u16(offset+28), stop = start+u32(entry+20);
      if (stop>u32(end+16) || (method!==0 && method!==8)) invalid();
      const compressed = bytes.subarray(start,stop);
      const content = method===0 ? compressed : zip.inflateSync(compressed,{out:new Uint8Array(size+1)});
      let crc = -1;
      for (const b of content) crc = (crc>>>8) ^ table[(crc^b)&255];
      if (content.length!==size || ((~crc)>>>0)!==u32(entry+16)) invalid();
      // IPA 30 returns JSON even when the archive also has a folder or README.
      // Retain the first member only until we know this is a multi-JSON archive.
      if (files.length === 1) files[0].bytes = null;
      files.push({doc: JSON.parse(decode.decode(content).replace(/^\uFEFF/, '')), bytes: files.length === 0 ? content : null});
    }
    if (!files.length || pos!==end) invalid();
    return files;
  }

  function prepareNative2b(g2b, periodLabel, gstin) {
    const files = read2bArchive(g2b.zipBase64);
    const suppliers = new Map(), invoices = new Set();
    const identities = files.map(({doc:file}) => {
      const doc = file?.data || file;
      const id = {gstin: doc?.gstin, rtnprd: doc?.rtnprd || doc?.fp};
      validate2b({summary:id}, periodLabel, gstin);
      if (!doc.docdata && !doc.itcsumm) throw new Error('GSTR-2B JSON incomplete. Save roka gaya.');
      for (const seller of gpExtractB2bSellersFromObj(doc)) {
        const key = seller.gstin || seller.name;
        for (const inv of seller.invoices) {
          if (!inv.num) continue;
          const invoiceKey = JSON.stringify([key,inv.num,inv.dt]);
          if (invoices.has(invoiceKey)) throw new Error('GSTR-2B ZIP me duplicate invoice hai. Save roka gaya.');
          invoices.add(invoiceKey);
        }
        const existing = suppliers.get(key);
        if (!existing) suppliers.set(key,seller);
        else {
          for (const field of ['taxable','igst','cgst','sgst','cess','invCount']) existing[field] = Math.round((existing[field]+seller[field])*100)/100;
          for (const inv of seller.invoices) existing.invoices.push(inv);
        }
      }
      return id;
    });
    // Keep the original single-JSON download contract for normal portal ZIPs.
    if (files.length === 1 && files[0].bytes) {
      const bytes = files[0].bytes, parts = [];
      for (let offset=0; offset<bytes.length; offset+=24576) {
        parts.push(btoa(String.fromCharCode(...bytes.subarray(offset,offset+24576))));
      }
      Object.assign(g2b,{jsonBase64:parts.join(''),fileName:'GSTR2B_'+gstin+'_'+identities[0].rtnprd+'.json',bytes:bytes.length});
      delete g2b.zipBase64;
      return;
    }
    const b2bSellers = Array.from(suppliers.values());
    // Preserve the portal archive and use the same invoice calculations as single JSON.
    // A repeated monthly ITC summary is not an amount to add once per part.
    Object.assign(g2b, {fileIdentities:identities, b2bSellers,
      fileName:'GSTR2B_'+gstin+'_'+identities[0].rtnprd+'.zip',
      jsonBase64:'data:application/zip;base64,'+g2b.zipBase64});
    delete g2b.zipBase64;
  }

  // The selected month is a request, not proof of what the portal returned.
  function validate2b(g2b, periodLabel, gstin) {
    if (!g2b || (!g2b.jsonBase64 && !g2b.summary)) return;
    const match = /^(\d{4})-\d{2}\s*\/\s*(0[1-9]|1[0-2])$/.exec(periodLabel);
    const fp = match && match[2] + (Number(match[1]) + (Number(match[2]) < 4 ? 1 : 0));
    const expected = String(gstin || "").trim().toUpperCase();
    function check(doc) {
      const actual = String(doc?.gstin || "").trim().toUpperCase();
      if (!expected || expected !== actual) throw new Error("GSTR-2B GSTIN missing ya client se alag hai. Save roka gaya.");
      if (!fp || gpTcsTaxPeriodToFp(doc.rtnprd || doc.fp) !== fp) {
        throw new Error("GSTR-2B period missing ya selected month se alag hai. Save roka gaya.");
      }
    }
    const raw = g2b.jsonBase64;
    if (!raw) return check(g2b.summary);
    if (raw.startsWith("data:application/zip")) {
      // The bridge reads each member; a single summary cannot verify a mixed ZIP.
      if (!Array.isArray(g2b.fileIdentities) || !g2b.fileIdentities.length) {
        throw new Error("GSTR-2B ZIP verify nahi hua. Cloud Bridge update karein.");
      }
      g2b.fileIdentities.forEach(check);
    } else {
      let json;
      try { json = JSON.parse(decodeBase64Utf8(raw.slice(raw.indexOf(",") + 1)).replace(/^\uFEFF/, "")); }
      catch (_) { throw new Error("GSTR-2B JSON adhoori ya invalid hai. Save roka gaya."); }
      const doc = json?.data || json;
      check(doc);
      if (!doc.docdata && !doc.itcsumm) throw new Error("GSTR-2B JSON incomplete. Save roka gaya.");
    }
    if (g2b.summary?.gstin || g2b.summary?.rtnprd) check(g2b.summary);
  }

  function gpMergePortalSaveData(prevPdSamePeriod, data, periodLabel, gstin) {
    var d = data || {};
    if (d.gstr2b?.zipBase64) prepareNative2b(d.gstr2b, periodLabel, gstin);
    validate2b(d.gstr2b, periodLabel, gstin);
    var prev = (prevPdSamePeriod && typeof prevPdSamePeriod === "object") ? prevPdSamePeriod : null;
    var s2 = (d.gstr2b && d.gstr2b.summary) ? d.gstr2b.summary : {};
    var ec = d.ecommerceTcs || {};
    var b2bSellers = gpExtractB2bSellersFromData(d);
    if ((!d.gstr2b || !d.gstr2b.summary) && b2bSellers.length) {
      s2 = gpB2bSummaryFromSellers(b2bSellers);
    }
    var ecoList = gpExtractEcoList(d, "");
    var ecoPlat = (ec.rows || []).map(function (r) {
      return (r.ecoName || r.ecoGstin) + " (" + (r.ecoGstin || "") + "): ₹" + (r.grossTaxableAmount || 0);
    }).join("; ");

    var pt = d.partial || {};
    var g2bSkipped = !!(d.status && d.status.gstr2b && d.status.gstr2b.state === "skipped");
    var tcsSkipped = !!(d.status && d.status.tcs && d.status.tcs.state === "skipped");
    var tcsFailed = !!(d.status && d.status.tcs && d.status.tcs.state === "failed");
    var tcsPeriodVerificationFailed = !!(
      ec.taxPeriodMismatch || ec.taxPeriodUnverified ||
      (d.status && d.status.tcs && d.status.tcs.periodVerificationFailed)
    );

    var prevStatusFlags = gpParseGstr2bStatusFlags(prev && prev.gstr2bStatus ? prev.gstr2bStatus : "");
    var prevStatusTokens = prevStatusFlags.gstr2bStatus ? prevStatusFlags.gstr2bStatus.split("|").filter(Boolean) : [];
    var prev2bTokenFailed = prevStatusTokens.indexOf("2B_FAILED") >= 0;
    var prevTcsTokenFailed = prevStatusTokens.indexOf("TCS_FAILED") >= 0;
    var prevHasValid2b = !!(prev && !(prev.missing && prev.missing.gstr2b));
    var prev2bMissing = !!(prev && prev.missing && prev.missing.gstr2b);
    var prev2bNotGen = !!(prev && prev.gstr2bNotGenerated);
    var prevTcsMissing = !!prev?.missing?.tcs;

    // A negative response is not a replacement for a downloaded same-period ITC statement.
    var retainStatement = !!(prevHasValid2b && !prev.gstr2bNotGenerated &&
      (d.notGenerated2b || d.status?.gstr2b?.code === 'gstr2b_not_generated') &&
      (prev.suppliers || prev.igst || prev.cgst || prev.sgst || prev.cess || prev.ineligible || prev.b2bSellers?.length));
    var keepPrev2b = !!(prev && (pt.gstr2b || g2bSkipped || retainStatement));
    // Failed fetch ka pichhla amount data-loss se bachane ke liye preserve hota hai;
    // failed refresh ko missing mark karte hain taaki UI purana amount fresh TCS ke roop me na dikhaye.
    // Skipped (checkbox OFF) fetch me pichhla section as-is preserve hota hai (valid data valid rehta hai).
    var keepPrevTcs = !!(prev && (pt.tcs || tcsFailed || tcsSkipped || tcsPeriodVerificationFailed));

    var gstr2bNotGenerated;
    var b2bJsonNoteOverride = "";
    if (keepPrev2b) {
      s2 = {
        igst: prev.igst,
        cgst: prev.cgst,
        sgst: prev.sgst,
        cess: prev.cess,
        ineligibleTotal: prev.ineligible,
        b2bSuppliersCount: prev.suppliers
      };
      b2bSellers = Array.isArray(prev.b2bSellers) ? prev.b2bSellers : [];
      gstr2bNotGenerated = !!prev.gstr2bNotGenerated;
      b2bJsonNoteOverride = prev.b2bJsonNote || "";
    } else if (pt.gstr2b) {
      gstr2bNotGenerated = false;
    } else {
      gstr2bNotGenerated = !!(
        (d.status && d.status.gstr2b && d.status.gstr2b.code === "gstr2b_not_generated") ||
        d.notGenerated2b === true
      );
    }

    if (keepPrevTcs) {
      ec = {
        totalGrossTaxable: prev.ecomGross,
        totalNetValue: prev.ecomNet,
        totalTcs: prev.ecomTcs,
        rows: []
      };
      ecoPlat = prev.ecomPlatforms || "";
      ecoList = Array.isArray(prev.ecoList) ? prev.ecoList : [];
    }

    var b2bPack = gpPackB2bJson(b2bSellers);
    var missingGstr2b = g2bSkipped
      ? (!prev || prev2bMissing)
      : !!(pt.gstr2b && (!prev || prev2bMissing));
    var missingTcs = tcsSkipped
      ? (!prev || prevTcsMissing)
      : !!(tcsPeriodVerificationFailed || tcsFailed || pt.tcs);
    var emit2bSkipped = !!(g2bSkipped && (!prev || (prev2bMissing && !prev2bTokenFailed && !prev2bNotGen)));
    var emitTcsSkipped = !!(tcsSkipped && (!prev || (prevTcsMissing && !prevTcsTokenFailed)));
    var partialNote = (d.partial && d.partial.text) ? String(d.partial.text) : "";
    if (!partialNote && ((g2bSkipped && missingGstr2b) || (tcsSkipped && missingTcs))) {
      partialNote = [
        (g2bSkipped && missingGstr2b) ? (emit2bSkipped ? "GSTR-2B इस fetch में select नहीं था" : "GSTR-2B portal se fetch nahi hua") : "",
        (tcsSkipped && missingTcs) ? (emitTcsSkipped ? "E-Com / TCS इस fetch में select नहीं था" : "E-Com / TCS portal se fetch nahi hua") : ""
      ].filter(Boolean).join(" • ");
    }
    if (retainStatement) partialNote = '2B refresh नहीं हुआ — पिछला डेटा दिखाया गया है। ' + partialNote;
    var gstr2bStatusToken = gpBuildGstr2bStatusToken({
      gstr2bNotGenerated: gstr2bNotGenerated,
      missing: { gstr2b: missingGstr2b, tcs: missingTcs },
      skipped: { gstr2b: emit2bSkipped, tcs: emitTcsSkipped }
    });

    return {
      localPortalObj: {
        period: periodLabel,
        noticesCount: 0,
        noticesSummary: "",
        igst: Number(s2.igst || 0),
        cgst: Number(s2.cgst || 0),
        sgst: Number(s2.sgst || 0),
        cess: Number(s2.cess || 0),
        ineligible: Number(s2.ineligibleTotal || 0),
        suppliers: Number(s2.b2bSuppliersCount || b2bSellers.length || 0),
        ecomGross: Number(ec.totalGrossTaxable || 0),
        ecomNet: Number(ec.totalNetValue !== undefined && ec.totalNetValue !== null && ec.totalNetValue !== ""
          ? ec.totalNetValue
          : (Number(ec.totalGrossTaxable || 0) - Number(ec.totalReturned || 0))),
        ecomTcs: Number(ec.totalTcs || 0),
        ecomPlatforms: ecoPlat,
        b2bSellers: b2bSellers,
        b2bJsonNote: b2bJsonNoteOverride || b2bPack.note || "",
        ecoList: ecoList,
        partialNote: partialNote,
        missing: {
          gstr2b: missingGstr2b,
          tcs: missingTcs
        },
        gstr2bNotGenerated: gstr2bNotGenerated,
        gstr2bStatus: gstr2bStatusToken,
        docCollected: prev ? !!prev.docCollected : false,
        driveLink: prev ? (prev.driveLink || "") : "",
        updatedAt: ""
      },
      b2bPack: {
        json: b2bPack.json,
        note: b2bJsonNoteOverride || b2bPack.note || ""
      },
      ecomPlatforms: ecoPlat,
      ecoList: ecoList,
      gstr2bStatus: gstr2bStatusToken
    };
  }

  return {
    pickTax: pickTax,
    gpExtractB2bSellersFromObj: gpExtractB2bSellersFromObj,
    gpExtractB2bSellersFromData: gpExtractB2bSellersFromData,
    gpExtractEcoList: gpExtractEcoList,
    gpB2bSummaryFromSellers: gpB2bSummaryFromSellers,
    gpPackB2bJson: gpPackB2bJson,
    gpParseGstr2bStatusFlags: gpParseGstr2bStatusFlags,
    gpBuildGstr2bStatusToken: gpBuildGstr2bStatusToken,
    gpMergePortalSaveData: gpMergePortalSaveData,
    gpTcsTaxPeriodToFp: gpTcsTaxPeriodToFp,
    gpTcsFindPeriodInCells: gpTcsFindPeriodInCells,
    gpTcsFindPeriodInText: gpTcsFindPeriodInText,
    gpFilterTcsRowsByPeriod: gpFilterTcsRowsByPeriod
  };
});
