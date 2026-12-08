// v6.3.64 — iPad par Aadhaar scan ka NAAM gibberish (ARERA / FAFERSZ YEGIA) aa raha tha.
//
// Do root causes:
//  1) Native OCR pass selection: gibberish-Latin pass (Hindi lines Latin me padhi gayi) me
//     "latin words" zyada hote hain, isliye wo pass jeet jata tha — usme DOB/gender kuch nahi hota.
//  2) JS naam picker "sabse lambi Latin line" chunta tha → wahi gibberish naam ban jata tha.
// Fix: (a) Aadhaar me Devanagari + DOB/gender markers ka weight badhaya, latin-word score cap kiya,
//      (b) naam pehle Hindi naam ke turant baad wali line se leta hai (card ka printed layout),
//      (c) secure QR ab pure-JS inflate se decode hota hai (iOS 15+ bhi) — QR hi ground truth hai.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.join(__dirname, "..");
const scan = require(path.join(ROOT, "web", "js", "reg-scan.js"));
const L = (a) => a.join("\n");

// User ke asli card (screenshot) jaisa back-side QR XML
const QR_XML =
  '<PrintLetterBarcodeData uid="440304579105" name="Adwik Jaiswal" gender="M" dob="19/12/1996" ' +
  'co="C/O Krishna Chand Jaiswal" house="" street="G T ROAD, THANE KE BAGAL, NEAR INDUSIND BANK" ' +
  'lm="" loc="GOPIGANJ" vtc="Gopi Ganj" po="" dist="Sant Ravidas Nagar" subdist="" ' +
  'state="Uttar Pradesh" pc="221303"/>';

test("secure QR: pure-JS inflate gzip / zlib / raw-deflate teeno handle karta hai", () => {
  const payload = Buffer.from(QR_XML, "utf8");
  for (const [name, buf] of Object.entries({
    gzip: zlib.gzipSync(payload),
    zlib: zlib.deflateSync(payload),
    raw: zlib.deflateRawSync(payload)
  })) {
    const out = Buffer.from(scan.gunzipBytes(new Uint8Array(buf))).toString("utf8");
    assert.ok(out.startsWith("<PrintLetterBarcodeData"), name + " decode fail: " + out.slice(0, 40));
  }
});

test("secure QR: bada payload (dynamic huffman block) bhi decode hota hai", () => {
  const big = QR_XML + " " + "Aadhaar secure QR ".repeat(120);
  const out = Buffer.from(scan.gunzipBytes(new Uint8Array(zlib.gzipSync(Buffer.from(big, "utf8"))))).toString("utf8");
  assert.ok(out.startsWith("<PrintLetterBarcodeData"));
  assert.ok(out.length > 2000, "poora payload aana chahiye");
});

test("secure QR e2e: naam/DOB/gender/address/state/district ground truth se aate hain", async () => {
  const b64 = zlib.gzipSync(Buffer.from(QR_XML, "utf8")).toString("base64");
  const parsed = await scan.decodeSecureAadhaarQr(b64);
  assert.ok(parsed, "QR decode hona chahiye");
  assert.equal(parsed.aadhaarFirst, "ADWIK");
  assert.equal(parsed.aadhaarLast, "JAISWAL");
  assert.equal(parsed.gender, "Male");
  assert.equal(parsed.dob, "19/12/1996");
  assert.equal(parsed.pincode, "221303");
  assert.equal(parsed.state, "Uttar Pradesh");
  assert.equal(parsed.district, "Sant Ravidas Nagar");
  assert.ok(/Krishna Chand Jaiswal/.test(parsed.address));
});

test("aadhaar name: user ke card par ADWIK JAISWAL milta hai (gibberish lines hote hue bhi)", () => {
  // Vision ka sahi pass — beech me gibberish lines bhi hain jo "lambi line" rule se jeet jati thin
  const front = L([
    "भारत सरकार",
    "Government of India",
    "अद्विक जायसवाल",
    "Adwik Jaiswal",
    "जन्म तिथि / DOB : 19/12/1996",
    "पुरुष / Male",
    "Issue Date: 13/04/2013",
    "आधार पहचान का प्रमाण है, नागरिकता का नहीं।",
    "Aadhaar is a proof of identity, not of citizenship.",
    "ARERA FAFERSZ YEGIA",
    "SNFEAUR MFEAUR",
    "4403 0457 9105",
    "मेरा आधार, मेरी पहचान"
  ]);
  const out = scan.parseAadhaarText(front);
  assert.equal(out.aadhaarFirst, "ADWIK", "gibberish line naam nahi banni chahiye");
  assert.equal(out.aadhaarLast, "JAISWAL");
  assert.equal(out.dob, "19/12/1996");
  assert.equal(out.gender, "Male");
  assert.equal(out.aadhaarNo, "4403 0457 9105");
});

test("aadhaar name: Hindi naam ke baad wali line ko priority — lambi gibberish line se nahi harti", () => {
  const out = scan.parseAadhaarText(L([
    "अद्विक जायसवाल",
    "Adwik Jaiswal",
    "ARERA FAFERSZ YEGIA SNFEAUR",
    "जन्म तिथि / DOB : 19/12/1996"
  ]));
  assert.equal(out.aadhaarFirst, "ADWIK");
  assert.equal(out.aadhaarLast, "JAISWAL");
});

test("iOS OCR pass scoring: Devanagari + DOB/gender strong signal, latin-word cap (gibberish pass haar jaye)", () => {
  const swift = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "RegBrowserViewController.swift"), "utf8");
  assert.match(swift, /kind == "pan" \? latinWords : min\(latinWords, 22\)/,
    "Aadhaar me latin-word score cap hona chahiye (warna gibberish pass jeet jata hai)");
  assert.match(swift, /\{ score \+= 12 \}/, "Devanagari text ka weight 12 hona chahiye");
  assert.match(swift, /numberOfMatches\(in: t, range: range\) \* 5, 20\)/,
    "DOB/gender/address markers ka weight 5 each (max 20) hona chahiye");
});

test("Android OCR pass scoring: bhi wahi guard (latin cap + Aadhaar markers)", () => {
  const java = fs.readFileSync(
    path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "RegBrowserActivity.java"),
    "utf8"
  );
  assert.match(java, /if \(w > 22\) w = 22;/, "Android me bhi latin-word cap");
  assert.match(java, /DOB\|MALE\|FEMALE\|GOVERNMENT\|UIDAI\|AADHAAR\|ADDRESS/,
    "Android scoring me Aadhaar markers ka weight");
});

test("built bundle me bhi QR inflate + naya name picker hai", () => {
  const built = fs.readFileSync(
    path.join(ROOT, "android", "app", "src", "main", "assets", "app", "js", "reg-scan.js"),
    "utf8"
  );
  assert.match(built, /function gunzipBytes/);
  assert.match(built, /function inflateRawBytes/);
  assert.match(built, /function pickAadhaarName/);
});
