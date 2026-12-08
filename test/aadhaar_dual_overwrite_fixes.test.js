// 🪪 Aadhaar FRONT+BACK "ek saath select" — front par back overwrite fix (v6.3.68)
//
// Bug: dual photo select par back photo 'front' slot me chali jati thi (classification
// ambiguous hone par GALLERY PICKER ka order decide karta tha — order ≠ card side),
// aur back text se naam/DOB/gender fields bhar jate the = "front par back overwrite".
//
// Fix:
//   1. scoreAadhaarSide — strong/weak markers; letter-footer (uidai.gov.in/1947/citiz)
//      weak hain (ye letter ke DONO sides par milte hain).
//   2. assignDualSides — ambiguity (dono same label / dono null) par score-delta se
//      decide: sabse front-like → front slot, sabse back-like → back slot. Order
//      sirf tie-break. Label sirf tab jab UNIQUE ho.
//   3. applySideValues guard — confidently-back text se front fields NAHI bharte
//      (aur confidently-front text se back address nahi). QR truth par gate nahi.

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const scan = require(path.join(ROOT, "web", "js", "reg-scan.js"));

// ── scoreAadhaarSide: letter-footer weak markers ──────────────────────────

test("letter-ka-front (uidai.gov.in/1947 footer ke saath) 'back' NAHI banta", () => {
  // Real Aadhaar LETTER ka front — footer me uidai.gov.in/1947/citiz bhi hote hain
  const letterFront = [
    "Unique Identification Authority of India",
    "अद्विक जायसवाल",
    "Adwik Jaiswal",
    "जन्म तिथि / DOB : 19/12/1996",
    "पुरुष / Male",
    "4403 0457 9105",
    "1947 help@uidai.gov.in  www.uidai.gov.in"
  ].join("\n");
  const s = scan.scoreAadhaarSide(letterFront, null);
  assert.equal(s.label, "front", "footer markers ko front ko 'back' nahi banana chahiye");
  assert.ok(s.frontScore > s.backScore);
});

test("pura back text (पता + Address + Print Date) confident 'back' — margin >= 3", () => {
  const back = [
    "पता: C/O कृष्ण चन्द जायसवाल, जी टी रोड",
    "Address: C/O Krishna Chand Jaiswal, G T ROAD",
    "Sant Ravidas Nagar, Uttar Pradesh, 221303",
    "Print Date: 06/11/2023",
    "1947 help@uidai.gov.in"
  ].join("\n");
  const s = scan.scoreAadhaarSide(back, null);
  assert.equal(s.label, "back");
  assert.ok((s.backScore - s.frontScore) >= 3, "confident back hona chahiye (gate ke liye margin)");
});

test("QR wali image ka label 'both' (dono slots me kaam aata hai)", () => {
  const xml = '<PrintLetterBarcodeData uid="123456789012" name="SHUBHAM KUMAR VERMA" gender="M" yob="1998" pc="226001"/>';
  assert.equal(scan.classifyAadhaarSide("", xml), "both");
});

// ── assignDualSides: swap cases (asli bug scenarios) ──────────────────────

test("BUG CASE: letter-front (weak footer) + asli back, back pehle select ho — slots sahi", () => {
  // Pehle: dono 'back' classify hote the (front par footer markers) → pehla 'back'
  // back slot le leta tha → SWAP → back text se front fields bhar jate the.
  const letterFront = [
    "Unique Identification Authority of India",
    "अद्विक जायसवाल",
    "जन्म तिथि / DOB : 19/12/1996",
    "4403 0457 9105",
    "1947 help@uidai.gov.in"
  ].join("\n");
  const back = [
    "पता: C/O Krishna Chand, G T ROAD",
    "Address: C/O Krishna Chand, G T ROAD",
    "Sant Ravidas Nagar, Uttar Pradesh, 221303",
    "Print Date: 06/11/2023",
    "1947 help@uidai.gov.in"
  ].join("\n");
  // user ne BACK pehle, FRONT baad me select kiya (gallery order ka ulta)
  const out = scan.assignDualSides([{ text: back, qr: null }, { text: letterFront, qr: null }]);
  assert.equal(out.find(a => a.side === "front").idx, 1, "letter-front ko front slot chahiye");
  assert.equal(out.find(a => a.side === "back").idx, 0, "asli back ko back slot chahiye");
});

test("BUG CASE: garbled front (null classify) + back — back slot back ko milta hai", () => {
  const garbledFront = "ARERA FAFERSZ YEGIA\nSNFEAUR\n4403 0457 9105";
  const back = "Address: C/O X, Nagaur, Rajasthan - 341505\nPrint Date: 06/11/2023\n1947 www.uidai.gov.in";
  const out = scan.assignDualSides([{ text: garbledFront, qr: null }, { text: back, qr: null }]);
  assert.equal(out.find(a => a.side === "back").idx, 1);
  assert.equal(out.find(a => a.side === "front").idx, 0);
});

test("dono null classify (pure noise) — order fallback (stable, pehla front)", () => {
  const out = scan.assignDualSides([{ text: "zzz", qr: null }, { text: "yyy", qr: null }]);
  assert.equal(out.find(a => a.side === "front").idx, 0);
  assert.equal(out.find(a => a.side === "back").idx, 1);
});

test("native side hints ab bhi classification/score se upar (camera flow)", () => {
  const out = scan.assignDualSides([
    { text: "zzz", qr: null, side: "back" },
    { text: "yyy", qr: null, side: "front" }
  ]);
  assert.equal(out.find(a => a.side === "front").idx, 1);
  assert.equal(out.find(a => a.side === "back").idx, 0);
});

test("exact front/back label pair ab bhi seedha decide karta hai", () => {
  const front = "जन्म तिथि / DOB : 19/12/1996\nपुरुष / Male\n4403 0457 9105";
  const back = "Address: C/O X\nUttar Pradesh, 221303\nPrint Date: 06/11/2023\n1947 www.uidai.gov.in";
  const out = scan.assignDualSides([{ text: back, qr: null }, { text: front, qr: null }]);
  assert.equal(out.find(a => a.side === "front").idx, 1);
  assert.equal(out.find(a => a.side === "back").idx, 0);
});

// ── applySideValues overwrite guard: "front par back overwrite" nahi ──────

test("GUARD: confidently-back text 'front' slot me naam/DOB/gender NAHI bharta", () => {
  const backText = [
    "पता / Address: S/O: कृष्ण चन्द जायसवाल, मकान नं. 12, मकराना, नागौर, राजस्थान - 341505",
    "Address: S/O: Krishna Chand Jaiswal, House No. 12, Makrana, Nagaur, Rajasthan - 341505",
    "Print Date: 12/08/2023",
    "1947 help@uidai.gov.in"
  ].join("\n");
  const r = scan.applySideValues("front", null, backText);
  assert.ok(!r.found.includes("Naam"), "back text se Naam NAHI aana chahiye: " + JSON.stringify(r.found));
  assert.ok(!r.found.includes("DOB"), "back text se DOB NAHI aana chahiye");
  assert.ok(!r.found.includes("Gender"), "back text se Gender NAHI aana chahiye");
});

test("GUARD: confidently-front text 'back' slot me address NAHI bharta", () => {
  const frontText = [
    "नाम / Name",
    "अविनाश कुमार",
    "Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "पुरुष / Male",
    "1234 5678 9012"
  ].join("\n");
  const r = scan.applySideValues("back", null, frontText);
  assert.ok(!r.found.includes("Address"), "front text se Address NAHI aana chahiye: " + JSON.stringify(r.found));
  assert.ok(!r.found.includes("PIN"), "front text se PIN NAHI aana chahiye");
});

test("sahi side ka text ab bhi pehle ki tarah fill hota hai (gate nahi lagta)", () => {
  const front = [
    "आधार / AADHAAR",
    "नाम / Name",
    "अविनाश कुमार",
    "Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "पुरुष / Male",
    "1234 5678 9012"
  ].join("\n");
  const back = [
    "पता / Address: अविनाश कुमार, मकान नं. 12, मकराना, नागौर, राजस्थान - 341505 " +
      "Avinash Kumar, House No. 12, Makrana, Nagaur, Rajasthan - 341505",
    "Unique Identification Authority of India",
    "Print Date: 12/08/2023",
    "1947 help@uidai.gov.in www.uidai.gov.in"
  ].join("\n");
  const rf = scan.applySideValues("front", null, front);
  assert.ok(rf.found.includes("Naam"));
  assert.ok(rf.found.includes("DOB"));
  assert.ok(rf.found.includes("Gender"));
  assert.ok(rf.found.includes("Aadhaar no"));
  const rb = scan.applySideValues("back", null, back);
  assert.ok(rb.found.includes("Address"));
  assert.ok(rb.found.includes("PIN"));
});

test("GUARD: QR (truth) par gate NAHI lagta — XML QR back text ke saath front slot me kaam karta hai", () => {
  const xml = '<PrintLetterBarcodeData uid="123456789012" name="SHUBHAM KUMAR VERMA" gender="M" yob="1998" pc="226001"/>';
  const backText = "पता: C/O X, Jaipur, Rajasthan - 302001\nPrint Date: 12/08/2023\n1947 www.uidai.gov.in";
  // galat slot assign hua bhi ho — QR truth hai, usse naam/DOB milne chahiye
  const r = scan.applySideValues("front", xml, backText);
  assert.ok(r.found.includes("Naam"), "QR se naam milna chahiye: " + JSON.stringify(r.found));
  assert.ok(r.found.includes("Aadhaar no"));
});

// ── end-to-end: dual finalize jaisa flow — back par front overwrite nahi ──

test("flow: [back, front] dual select ke baad front fields back se kharab NAHI hote", () => {
  const front = "अद्विक जायसवाल\nAdwik Jaiswal\nजन्म तिथि / DOB : 19/12/1996\nपुरुष / Male\n4403 0457 9105";
  const back = "पता: C/O Krishna, Nagaur, Rajasthan - 341505\nAddress: C/O Krishna, Nagaur, Rajasthan - 341505\nPrint Date: 06/11/2023\n1947 www.uidai.gov.in";
  const res = [{ text: back, qr: null }, { text: front, qr: null }];
  const assign = scan.assignDualSides(res);
  // finalizeDualScan jaisa hi apply (per slot)
  const state = scan.emptyScanData();
  assign.forEach((a) => {
    const r = scan.applySideValues(a.side, res[a.idx].qr, res[a.idx].text);
    r.found.forEach(() => {});
  });
  // Front slot ke values asli front text se aane chahiye
  const frontApply = scan.applySideValues(assign.find(a => a.side === "front").side, null, res[assign.find(a => a.side === "front").idx].text);
  assert.ok(frontApply.found.includes("Naam"), "front slot me front text se Naam");
  // Aur back text ko front slot mila bhi to guard kheench deta
  const guarded = scan.applySideValues("front", null, back);
  assert.ok(!guarded.found.includes("Naam"), "back text front slot me Naam nahi de sakta");
});
