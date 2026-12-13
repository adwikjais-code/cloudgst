// 🪪 Saved Records (PAN/Aadhaar scan panel) — v6.3.67 behaviour + source pins.
//
// User flow: PAN/Aadhaar scan se bhaara box PAN-cardholder NAAM ke saath save ho,
// saved naam par tap se PURA data wapas aa jaye, "New Form" se nayi entry ho sake,
// aur current/saved data delete kiya ja sake.
//
// Storage design: records usi opaque store me rehte hain jise native shells
// (Android SharedPreferences, desktop userData file, iOS WKWebView) verbatim
// string ki tarah rakhte hain — isliye payload ek envelope hai:
//   v2  = {v:2, current:{...}, records:[{id,label,savedAt,data}]}
//   v1  = flat scanData (legacy) → load par migrate hota hai.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const scan = require(path.join(ROOT, "web", "js", "reg-scan.js"));
const SRC = fs.readFileSync(path.join(ROOT, "web", "js", "reg-scan.js"), "utf8");

// ── recordLabelFromData: record ka naam = PAN cardholder name ──────────────

test("label: naam + PAN dono → 'ADWIK JAISWAL (ABCDE1234F)' (PAN uppercase)", () => {
  const label = scan.recordLabelFromData({
    panFirst: "ADWIK", panLast: "JAISWAL", panNo: "abcde1234f",
    fatherFirst: "RAM", fatherLast: "JAISWAL"
  });
  assert.equal(label, "ADWIK JAISWAL (ABCDE1234F)");
});

test("label: Aadhaar-only naam → naam; father ka naam label me NAHI aata", () => {
  const label = scan.recordLabelFromData({
    aadhaarFirst: "SURESH", aadhaarLast: "KUMAR", fatherFirst: "MOHAN"
  });
  assert.equal(label, "SURESH KUMAR");
});

test("label: sirf PAN → 'PAN X'; sirf Aadhaar no → 'Aadhaar XXXX' (last 4)", () => {
  assert.equal(scan.recordLabelFromData({ panNo: "AAAAA0000A" }), "PAN AAAAA0000A");
  assert.equal(scan.recordLabelFromData({ aadhaarNo: "1234 5678 9012" }), "Aadhaar 9012");
});

test("label: kuch bhi nahi → 'Record'", () => {
  assert.equal(scan.recordLabelFromData({}), "Record");
});

// ── envelope: save/load round-trip + legacy migration ──────────────────────

test("envelope round-trip: current aur records dono wapas aate hain", () => {
  const current = scan.emptyScanData();
  current.panFirst = "ADWIK";
  const records = [
    { id: "r1", label: "ADWIK JAISWAL (ABCDE1234F)", savedAt: "2026-12-08T10:00:00.000Z", data: scan.emptyScanData() }
  ];
  const parsed = scan.parseScanEnvelope(scan.buildScanEnvelope(current, records));
  assert.equal(parsed.legacy, false);
  assert.equal(parsed.current.panFirst, "ADWIK");
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].id, "r1");
});

test("envelope parse: records/current missing ho to khaali, crash nahi", () => {
  const p1 = scan.parseScanEnvelope({ v: 2 });
  assert.equal(p1.legacy, false);
  assert.deepEqual(Object.keys(p1.current), []);
  assert.deepEqual(Array.from(p1.records), []);

  const p2 = scan.parseScanEnvelope({ v: 2, current: { panNo: "P" }, records: "garbage" });
  assert.equal(p2.current.panNo, "P");
  assert.deepEqual(Array.from(p2.records), []);
});

test("legacy v1 flat payload migrate hota hai (records empty, current = flat data)", () => {
  const parsed = scan.parseScanEnvelope({ panFirst: "RAMESH", panNo: "BBBBB1111B" });
  assert.equal(parsed.legacy, true);
  assert.equal(parsed.current.panFirst, "RAMESH");
  assert.deepEqual(Array.from(parsed.records), []);
});

test("parseScanEnvelope(null/garbage) → null", () => {
  assert.equal(scan.parseScanEnvelope(null), null);
  assert.equal(scan.parseScanEnvelope("str"), null);
});

// ── normalizeSavedRecords: kharab entries hat-ti hain, auto label/id bante hain ──

test("normalize: bina data waale entries drop; label/id auto-bhar jaate hain", () => {
  const out = scan.normalizeSavedRecords([
    null,
    "junk",
    { id: "r9", label: "L9", savedAt: "2026-01-01", data: { panNo: "CCCCC2222C" } },
    { data: { panFirst: "GEETA", panLast: "DEVI", panNo: "DDDDD3333D" } }   // no id/label
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, "r9");
  assert.equal(out[1].label, "GEETA DEVI (DDDDD3333D)");
  assert.equal(typeof out[1].id, "string");
  assert.ok(out[1].id.length > 0);
});

test("normalize: non-array input → khaali list", () => {
  assert.deepEqual(Array.from(scan.normalizeSavedRecords(undefined)), []);
  assert.deepEqual(Array.from(scan.normalizeSavedRecords({})), []);
});

// ── recordToScanData: record kholne par FULL replace (merge nahi) ──────────

test("record kholne par pura data replace — purane current ke koi value nahi bachti", () => {
  // Saved record ka data
  const recData = scan.emptyScanData();
  recData.panFirst = "GEETA";
  recData.panLast = "DEVI";
  recData.panNo = "DDDDD3333D";
  recData.dob = "01-01-1990";

  const restored = scan.recordToScanData(recData);
  assert.equal(restored.panFirst, "GEETA");
  assert.equal(restored.panNo, "DDDDD3333D");

  // Record me jo field nahi tha wo blank hi rahega (current ka kachra nahi aayega)
  assert.equal(restored.address, "");
  assert.equal(restored.aadhaarNo, "");
});

test("recordToScanData: sirf string values hi lete hain (number/null/obj nahi)", () => {
  const out = scan.recordToScanData({ panNo: 123, dob: null, panFirst: "AA", address: { x: 1 } });
  assert.equal(out.panFirst, "AA");
  assert.equal(out.panNo, "");
  assert.equal(out.dob, "");
  assert.equal(out.address, "");
});

// ── acceptance flow: save → store → restart-load → wapas mil gaya ──────────

test("flow: save kiya record envelope ke raaste 'restart' ke baad bhi milta hai", () => {
  // 1) User ne PAN scan kiya + record save kiya
  const current = scan.emptyScanData();
  current.panFirst = "ADWIK"; current.panMiddle = ""; current.panLast = "JAISWAL";
  current.panNo = "ABCDE1234F"; current.fatherFirst = "RAM"; current.fatherLast = "JAISWAL";
  current.dob = "15-08-1991";
  const saved = [{ id: "r1", label: scan.recordLabelFromData(current), savedAt: "2026-12-08T10:00:00.000Z", data: current }];

  // 2) Native store me envelope gaya (opaque string)
  const stored = JSON.stringify(scan.buildScanEnvelope(current, saved));

  // 3) "Restart": load par payload wapas aaya
  const parsed = scan.parseScanEnvelope(JSON.parse(stored));
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].label, "ADWIK JAISWAL (ABCDE1234F)");

  // 4) User ne record par tap kiya → pura data wapas (full replace)
  const restored = scan.recordToScanData(parsed.records[0].data);
  assert.deepEqual(
    [restored.panFirst, restored.panLast, restored.panNo, restored.fatherFirst, restored.fatherLast, restored.dob],
    ["ADWIK", "JAISWAL", "ABCDE1234F", "RAM", "JAISWAL", "15-08-1991"]
  );
});

test("flow: multiple records saath rehte hain; delete list se sirf ek hat-ta hai", () => {
  const a = scan.emptyScanData(); a.panNo = "ABCDE1234F";
  const b = scan.emptyScanData(); b.panNo = "FGHIJ5678K";
  let saved = scan.normalizeSavedRecords([
    { id: "r1", label: "A", savedAt: "", data: a },
    { id: "r2", label: "B", savedAt: "", data: b }
  ]);
  assert.equal(saved.length, 2);
  // delete r1 (filter — openRecord/requestDeleteRecord ka core)
  saved = saved.filter((r) => r.id !== "r1");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, "r2");
});

// ── source pins: UI wiring + storage format + clear/restart semantics ──────

test("source: saveScan envelope likhta hai (records usi store me persist)", () => {
  const saveFn = SRC.slice(SRC.indexOf("function saveScan()"), SRC.indexOf("function loadScanFromStorage()"));
  assert.ok(saveFn.includes("buildScanEnvelope(scanData, savedRecords)"),
    "saveScan ko envelope (current+records) persist karna chahiye");
});

test("source: panel me Saved Records UI maujood hai (save/list/new buttons)", () => {
  ['__cgRSRecName', '__cgRSRecSave', '__cgRSRecList', '__cgRSNewBtn'].forEach((id) => {
    assert.ok(SRC.includes('id="' + id + '"'), id + " panel HTML me hona chahiye");
    assert.ok(SRC.includes("querySelector('#" + id + "')"), id + " ka event wiring hona chahiye");
  });
});

test("source: clearScan sirf current data delete karta hai (records safe — regScanClear nahi)", () => {
  const clearFn = SRC.slice(SRC.indexOf("function clearScan()"), SRC.indexOf("function applyScanData("));
  assert.ok(!clearFn.includes("CloudGSTNative.regScanClear"),
    "clearScan ab native clear-store call NAHI karna chahiye (poori store, records bhi, mit jaati thi)");
  assert.ok(clearFn.includes("saveScan()"), "clearScan ko empty current + records wala envelope persist karna chahiye");
});

test("source: load path envelope-aware hai (legacy flat + v2 dono)", () => {
  const loadFn = SRC.slice(SRC.indexOf("function loadScanFromStorage()"), SRC.indexOf("function fileToImage"));
  assert.ok(SRC.includes("window.__cgRegScanLoaded = function (json)"), "native load callback hona chahiye");
  assert.ok(SRC.includes("absorbLoadedPayload(JSON.parse"), "load ko absorbLoadedPayload se parse karna chahiye");
  assert.ok(loadFn.includes("absorbLoadedPayload"), "localStorage load ko absorbLoadedPayload se guzarna chahiye");
});

test("source: record open full-replace hai (applyScanData merge-only ALAG cheez hai)", () => {
  const openFn = SRC.slice(SRC.indexOf("function openRecord("), SRC.indexOf("function requestDeleteRecord("));
  assert.ok(openFn.includes("recordToScanData(rec.data)"),
    "openRecord ko recordToScanData se FULL replace karna chahiye");
  assert.ok(!openFn.includes("applyScanData"),
    "openRecord ko merge-only applyScanData NAHI use karna chahiye");
});

test("source: stale-load race guard — local record writes ke baad load callback list nahi mitata", () => {
  const absorb = SRC.slice(SRC.indexOf("function absorbLoadedPayload("), SRC.indexOf("function loadScanFromStorage()"));
  assert.ok(absorb.includes("recordsLocalWrites"), "absorbLoadedPayload me race guard hona chahiye");
  assert.ok(absorb.includes("!recordsLocalWrites"), "local writes ke baad stale load records ko replace NAHI karna chahiye");
});

test('registration contact fields round-trip and remain blank on legacy records', () => {
  const record = scan.recordToScanData({mobile:'0987654321', firmName:'Test & Co'});
  assert.equal(record.mobile,'0987654321');
  assert.equal(record.firmName,'Test & Co');
  assert.equal(scan.recordToScanData({}).firmName,'');
  assert.equal(scan.recordToScanData({}).mobile,'');
});

test('document perspective transform aligns each corner, rejects crossed or flat crops', () => {
  const corners = [{x:.05,y:.13},{x:.93,y:.21},{x:.82,y:.76},{x:.21,y:.93}];
  const t = scan.documentTransform(corners);
  for (const [i,[u,v]] of [[0,0],[1,0],[1,1],[0,1]].entries()) {
    const z = 1+t.g*u+t.h*v;
    assert.ok(Math.abs((t.ax*u+t.bx*v+t.cx)/z-corners[i].x)<1e-8);
    assert.ok(Math.abs((t.ay*u+t.by*v+t.cy)/z-corners[i].y)<1e-8);
  }
  const [a,b,c,d] = corners;
  assert.equal(scan.documentTransform([a,c,b,d]),null);
  assert.equal(scan.documentTransform([a,a,c,d]),null);
});

test('Part B extra fields are restored separately from Aadhaar and cleared for legacy records', () => {
  const details = {businessAddress:'Office', address:'Home', businessPin:'234567', pincode:'123456',
    accountNo:'0012345678', ifsc:'TEST0001234', email:'test@example.org', hsn:'1234', sac:'997212',
    signer:'Example', place:'City', constitution:'Proprietorship'};
  const restored = scan.recordToScanData(details);
  const legacy = scan.recordToScanData({panFirst:'Ravi'});
  for (const [key,value] of Object.entries(details)) {
    assert.equal(restored[key],value);
    assert.equal(legacy[key],'');
  }
});
