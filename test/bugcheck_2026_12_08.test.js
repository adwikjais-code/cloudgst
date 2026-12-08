/**
 * Bug-check 2026-12-08 regression tests (asli execution — sirf claim nahi):
 *
 * BUG 1: validateGstr1Json multi-rate credit/debit notes (CDNR/CDNUR) ko falsely
 *        "Note number do baar aaya hai" error deta tha (builder unhe merge karta hai).
 * BUG 2: CDNUR JSON me nt_dt raw jaata tha (DD/MM/YYYY normalize nahi hota tha) aur
 *        multi-rate note ke duplicate cdnur[] entries bante the (CDNR merge karta hai).
 * BUG 3: B2CL-typed CDNUR note ka POS hardcoded "96" tha (buyer ka state chahiye) aur
 *        "96" GST_VALID_STATE_CODES me tha hi nahi.
 * BUG 4: addMonthsToPtDate source day bhool jata tha ("15-Jun-2026" + 6M = "30-Dec-2026").
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const jsonGenSrc = fs.readFileSync(path.join(ROOT, "web", "js", "json-generator.js"), "utf8");
const feeSrc = fs.readFileSync(path.join(ROOT, "web", "js", "fee-module.js"), "utf8");

// Source se poora function body nikalo (brace-matching) — repo ke doosre tests jaisa hi tareeka
function grabFunction(src, name) {
  const m = src.match(new RegExp("function\\s+" + name + "\\s*\\([^)]*\\)\\s*\\{"));
  assert.ok(m, `function ${name} source me hona chahiye`);
  let depth = 0;
  for (let j = src.indexOf("{", m.index); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (!depth) return src.slice(m.index, j + 1); }
  }
  assert.fail(`${name} ka brace balance nahi mila`);
}

function grabConst(src, re, label) {
  const m = src.match(re);
  assert.ok(m, `${label} source me hona chahiye`);
  return m[0];
}

const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Check-digit-VALID test GSTINs (app ke gstinCheckDigitOk se verify kiye hue)
const SUP_GSTIN_09 = "09AAACR5055K1Z5"; // supplier (UP)
const SUP_GSTIN_27 = "27AAACR5055K1Z7"; // supplier (MH)
const REC_GSTIN_09 = "09ABCDE1234F1ZY"; // receiver (UP)
const REC_GSTIN_27 = "27ABCDE1234F1Z0"; // receiver (MH)

// JSON generator ke helper + validator + builder ko stub DOM ke saath load karo
function loadJsonGenHarness(jsonStateOverrides, formValues) {
  const code = [
    grabConst(jsonGenSrc, /const GST_VALID_STATE_CODES = new Set\(\[[\s\S]*?\]\);/, "GST_VALID_STATE_CODES"),
    grabConst(jsonGenSrc, /const GST_DOC_NUM_RE = [^;]+;/, "GST_DOC_NUM_RE"),
    grabFunction(jsonGenSrc, "gstinCheckDigitOk"),
    grabFunction(jsonGenSrc, "gstinProblem"),
    grabFunction(jsonGenSrc, "parseGstDate"),
    grabFunction(jsonGenSrc, "cleanGstDocNum"),
    grabFunction(jsonGenSrc, "toGstPortalDateStr"),
    grabFunction(jsonGenSrc, "getEtsyTcsGstinForState"),
    grabFunction(jsonGenSrc, "getEffectiveTable14Etin"),
    grabFunction(jsonGenSrc, "computeQuickSupecoTaxes"),
    grabFunction(jsonGenSrc, "validateGstr1Json"),
    grabFunction(jsonGenSrc, "buildGstPortalJsonObject"),
    `globalThis.__out = { validateGstr1Json, buildGstPortalJsonObject, gstinCheckDigitOk };`
  ].join("\n");

  const vals = Object.assign({
    jsonGstinInput: SUP_GSTIN_09,
    jsonMonthSelect: "10",
    jsonYearSelect: "2026"
  }, formValues || {});
  const fakeEl = id => ({ value: vals[id] !== undefined ? vals[id] : "", checked: false });
  const sandbox = {
    r2,
    PT_MON_NAMES: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    clients: [],
    document: { getElementById: fakeEl, querySelectorAll: () => [], querySelector: () => null },
    jsonState: Object.assign({
      selectedSr: 1, gstin: SUP_GSTIN_09,
      selectedTables: {
        b2b: false, b2cl: false, exp: false, b2cs: false, nil: false,
        cdnr: true, cdnur: true, at: false, txpd: false, hsn: false,
        doc_issue: false, supeco: false, eco: false
      },
      b2b: [], b2cl: [], exp: [], b2cs: [], cdnr: [], cdnur: [], at: [], txpd: [],
      hsn: [], supecoRows: [], amendRows: [], isNilReturn: false, tcsTotal: 0, tdsTotal: 0
    }, jsonStateOverrides || {})
  };
  vm.runInNewContext(code, sandbox);
  return { out: sandbox.__out, sandbox };
}

const ONLY_NOTES = {
  b2b: false, b2cl: false, exp: false, b2cs: false, nil: false,
  cdnr: true, cdnur: true, at: false, txpd: false, hsn: false,
  doc_issue: false, supeco: false, eco: false
};

/* ======================= BUG 1: multi-rate notes false duplicate ======================= */
test("validateGstr1Json: multi-rate CDNR note (same nt_num, alag-alag rate) duplicate NAHI hai", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnur: false }),
    cdnr: [
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 },
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 12, txval: 2000, iamt: 0, camt: 120, samt: 120 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_09, fp: "102026" });
  const dupErrs = Array.from(v.errors).filter(e => /Note number.*do baar/.test(e));
  assert.deepEqual(dupErrs, [], `multi-rate note par duplicate error nahi aana chahiye — mile: ${v.errors.join(" | ")}`);
});

test("validateGstr1Json: same note + SAME rate dobara = ab bhi duplicate error (asli dup)", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnur: false }),
    cdnr: [
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 },
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 5, txval: 500, iamt: 0, camt: 12.5, samt: 12.5 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_09, fp: "102026" });
  assert.ok(v.errors.some(e => /Note number.*do baar.*ek hi rate/.test(e)), "same rate dobara = duplicate error chahiye");
});

test("validateGstr1Json: do suppliers ka same note number duplicate NAHI (alag-alag ctin)", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnur: false }),
    cdnr: [
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 },
      { ctin: REC_GSTIN_27, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "27", rt: 5, txval: 2000, iamt: 0, camt: 50, samt: 50 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_27, fp: "102026" });
  const dupErrs = Array.from(v.errors).filter(e => /Note number.*do baar/.test(e));
  assert.deepEqual(dupErrs, [], `alag suppliers ka same note number duplicate nahi — mile: ${v.errors.join(" | ")}`);
});

test("validateGstr1Json: CDNR aur CDNUR dono me same note number = ab bhi duplicate error", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: ONLY_NOTES,
    cdnr: [
      { ctin: REC_GSTIN_09, ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "09", rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 }
    ],
    cdnur: [
      { typ: "EXPWOP", ntty: "C", nt_num: "CN/001", nt_dt: "31-10-2026", pos: "96", rt: 0, txval: 5000, iamt: 0 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_09, fp: "102026" });
  assert.ok(v.errors.some(e => /Note number.*do baar.*CDNR.*CDNUR|Note number.*do baar.*CDNUR.*CDNR/.test(e)), "cross-table duplicate pakadna chahiye");
});

/* ======================= BUG 2: CDNUR date normalize + multi-rate merge ======================= */
test("buildGstPortalJsonObject: CDNUR nt_dt DD/MM/YYYY se normalize hokar DD-MM-YYYY me jaata hai", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnr: false }),
    cdnur: [
      { typ: "EXPWOP", ntty: "C", nt_num: "CNU/26-27/01", nt_dt: "31/10/2026", pos: "96", rt: 0, txval: 5000, iamt: 0 }
    ]
  });
  const payload = out.buildGstPortalJsonObject();
  assert.equal(payload.cdnur.length, 1);
  assert.equal(payload.cdnur[0].nt_dt, "31-10-2026", "nt_dt DD-MM-YYYY me jaana chahiye (pehle raw 31/10/2026 jaata tha)");
  assert.equal(payload.cdnur[0].nt_num, "CNU/26-27/01");
  assert.equal(payload.cdnur[0].pos, "96");
  assert.equal(payload.cdnur[0].val, 5000);
});

test("buildGstPortalJsonObject: multi-rate CDNUR note merge hokar ek entry + do itms deta hai", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnr: false }),
    cdnur: [
      { typ: "B2CL", ntty: "C", nt_num: "CNU-9", nt_dt: "15-10-2026", pos: "08", rt: 5, txval: 1000, iamt: 50 },
      { typ: "B2CL", ntty: "C", nt_num: "CNU-9", nt_dt: "15-10-2026", pos: "08", rt: 12, txval: 2000, iamt: 240 }
    ]
  });
  const payload = out.buildGstPortalJsonObject();
  assert.equal(payload.cdnur.length, 1, "same note number = ek hi entry (pehle 2 duplicate entries banti thi)");
  assert.equal(payload.cdnur[0].val, 3290);
  assert.equal(payload.cdnur[0].itms.length, 2, "do alag-alag rates ke liye 2 itms");
  const rates = Array.from(payload.cdnur[0].itms).map(it => it.itm_det.rt).sort((a, b) => a - b);
  assert.deepEqual(rates, [5, 12]);
  const nums = Array.from(payload.cdnur[0].itms).map(it => it.num);
  assert.deepEqual(nums, [1, 2], "itms[].num ab sequential 1..n hona chahiye (offline-tool convention)");
  assert.equal(payload.cdnur[0].pos, "08");
});

test("validateGstr1Json: CDNUR flexible date (31/10/2026) ab error nahi, aur B2CL me POS 96 reject", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnr: false }),
    cdnur: [
      { typ: "EXPWOP", ntty: "C", nt_num: "CNU-1", nt_dt: "31/10/2026", pos: "96", rt: 0, txval: 5000, iamt: 0 },
      { typ: "B2CL", ntty: "C", nt_num: "CNU-2", nt_dt: "31-10-2026", pos: "96", rt: 5, txval: 1000000, iamt: 50000 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_09, fp: "102026" });
  assert.ok(!v.errors.some(e => /CDNUR row 1.*date/.test(e)), `flexible date ab normalize hoti hai — errors: ${v.errors.join(" | ")}`);
  assert.ok(v.errors.some(e => /CDNUR row 2.*place of supply/.test(e)), "B2CL note me POS 96 reject hona chahiye");
});

test("validateGstr1Json: multi-rate CDNUR note ab duplicate error nahi deta", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnr: false }),
    cdnur: [
      { typ: "B2CL", ntty: "C", nt_num: "CNU-9", nt_dt: "15-10-2026", pos: "08", rt: 5, txval: 1000, iamt: 50 },
      { typ: "B2CL", ntty: "C", nt_num: "CNU-9", nt_dt: "15-10-2026", pos: "08", rt: 12, txval: 2000, iamt: 240 }
    ]
  });
  const v = out.validateGstr1Json({ gstin: SUP_GSTIN_09, fp: "102026" });
  const dupErrs = Array.from(v.errors).filter(e => /Note number.*do baar/.test(e));
  assert.deepEqual(dupErrs, [], `multi-rate CDNUR duplicate nahi — mile: ${v.errors.join(" | ")}`);
});

/* ======================= BUG 4: addMonthsToPtDate day drift ======================= */
test("addMonthsToPtDate: asli din preserve hota hai (30-style PT convention ke saath)", () => {
  const code = [
    grabConst(feeSrc, /const ACTIVE_MON_ABBRS = \[[^\]]+\];/, "ACTIVE_MON_ABBRS"),
    grabConst(feeSrc, /const PT_MON_NAMES = \[[^\]]+\];/, "PT_MON_NAMES"),
    grabFunction(feeSrc, "parsePtDateObjStrict"),
    grabFunction(feeSrc, "parsePtDateObj"),
    grabFunction(feeSrc, "addMonthsToPtDate"),
    `globalThis.__fee = { addMonthsToPtDate };`
  ].join("\n");
  const sandbox = {};
  vm.runInNewContext(code, sandbox);
  const { addMonthsToPtDate } = sandbox.__fee;

  // Day-drift bug: pehle "15-Jun-2026" + 6M = "30-Dec-2026" aata tha
  assert.equal(addMonthsToPtDate("15-Jun-2026", 6), "15-Dec-2026");
  assert.equal(addMonthsToPtDate("05-Oct-2026", 1), "05-Nov-2026");
  // 30-style dates waise hi rehte hain (backwards compatible)
  assert.equal(addMonthsToPtDate("30-Oct-2026", 1), "30-Nov-2026");
  assert.equal(addMonthsToPtDate("30-Oct-2026", 6), "30-Apr-2027");
  // 31 wale din 30-style convention ke hisaab se clamp (unchanged behaviour)
  assert.equal(addMonthsToPtDate("31-Dec-2025", 1), "30-Jan-2026");
  // Feb = month-end jab day 28+ ho, warna asli din
  assert.equal(addMonthsToPtDate("30-Jan-2026", 1), "28-Feb-2026");
  assert.equal(addMonthsToPtDate("15-Jan-2026", 1), "15-Feb-2026");
});

/* ======================= Sanity: builder/validator still agree on B2B ======================= */
test("validateGstr1Json + buildGstPortalJsonObject: multi-rate B2B invoice me koi false duplicate nahi", () => {
  const { out } = loadJsonGenHarness({
    selectedTables: Object.assign({}, ONLY_NOTES, { cdnr: false, cdnur: false, b2b: true }),
    b2b: [
      { ctin: REC_GSTIN_09, inum: "INV-1", idt: "10-10-2026", pos: "09", rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 },
      { ctin: REC_GSTIN_09, inum: "INV-1", idt: "10-10-2026", pos: "09", rt: 12, txval: 2000, iamt: 0, camt: 120, samt: 120 }
    ]
  });
  const payload = out.buildGstPortalJsonObject();
  assert.equal(payload.b2b.length, 1);
  assert.equal(payload.b2b[0].inv.length, 1, "same invoice merge honi chahiye");
  assert.equal(payload.b2b[0].inv[0].itms.length, 2);
  const v = out.validateGstr1Json(payload);
  const dupErrs = Array.from(v.errors).filter(e => /do baar/.test(e));
  assert.deepEqual(dupErrs, [], `B2B multi-rate par false duplicate nahi — mile: ${v.errors.join(" | ")}`);
});
