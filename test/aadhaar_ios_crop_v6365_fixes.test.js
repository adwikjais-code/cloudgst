// v6.3.65 — iOS par naam gibberish kyun barkarar tha (Android theek, iOS galat).
//
// iOS pipeline me ek extra step hai jo Android me NAHI hai: Vision se "card ka rectangle" detect
// karke us crop par OCR chalana. Wo rectangle `.first` observation se liya jata tha — camera frame
// me card ke PHOTO / QR / hologram ke rectangles bhi milte hain, to kabhi photo ka crop uth jata tha
// aur us par OCR junk deta tha (naam "ARERA FAFERSZ YEGIA", DOB/gender blank).
//
// Fix: sabse bada + card-aspect (1.586) wala rectangle chuno, chhote crops (area < 15%) chhod do,
// aur OCR observations ko position se sort karo taaki "DOB ke turant upar wali line" bharosemand ho.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const swift = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "RegBrowserViewController.swift"), "utf8");
const scan = require(path.join(ROOT, "web", "js", "reg-scan.js"));
const L = (a) => a.join("\n");

test("iOS card crop: bestCardRect se sabse bada + card-aspect rectangle chunta hai (pehla nahi)", () => {
  assert.match(swift, /private static func bestCardRect/, "bestCardRect helper hona chahiye");
  // Dono crop functions me bestCardRect use ho — `.first` wala purana code na ho
  assert.doesNotMatch(swift, /\(request\.results as\? \[VNRectangleObservation\]\)\?\.first/,
    "pehla rectangle lena band ho jana chahiye");
  const uses = swift.match(/Self\.bestCardRect\(obs\)/g) || [];
  assert.ok(uses.length >= 2, "perspective + axis crop dono me bestCardRect lagu ho");
});

test("iOS card crop: chhote crop (photo/QR) reject + card ratio 1.586 target", () => {
  assert.match(swift, /if area < 0\.15 \{ continue \}/, "area < 15% wale crop (photo/QR) reject hone chahiye");
  assert.match(swift, /if aspect < 1\.2 \|\| aspect > 2\.4 \{ continue \}/, "card jaisa shape filter");
  assert.match(swift, /abs\(aspect - 1\.586\)/, "Aadhaar card ka asli aspect ratio 1.586");
  assert.match(swift, /request\.maximumObservations = 4/, "ek se zyada rectangle dekhne chahiye");
});

test("iOS OCR reading order: observations position se sort hote hain (upar->neeche, left->right)", () => {
  assert.match(swift, /let ordered = observations\.sorted \{ a, b in/);
  assert.match(swift, /a\.boundingBox\.midY, by = b\.boundingBox\.midY/);
  assert.match(swift, /a\.boundingBox\.minX < b\.boundingBox\.minX/, "same line par left-to-right");
});

test("aadhaar name: DOB line ke turant upar wali line — Hindi gibberish hone par bhi sahi naam", () => {
  // Devanagari bilkul nahi (Vision ne Hindi ko Latin gibberish padha) — sirf layout bacha hai
  const out = scan.parseAadhaarText(L([
    "AHARA SARAKARA",
    "Government of India",
    "ARERA FAFERSZ YEGIA",
    "Adwik Jaiswal",
    "MERA AADHAR DOB : 19/12/1996",
    "SNFEAUR MFEAUR",
    "4403 0457 9105"
  ]));
  assert.equal(out.aadhaarFirst, "ADWIK", "DOB ke upar wali line hi naam honi chahiye");
  assert.equal(out.aadhaarLast, "JAISWAL");
});

test("aadhaar name: DOB ke upar label line ho to usse agla upar wali line li jati hai", () => {
  const out = scan.parseAadhaarText(L([
    "Government of India",
    "Adwik Jaiswal",
    "Name",
    "DOB : 19/12/1996",
    "4403 0457 9105"
  ]));
  assert.equal(out.aadhaarFirst, "ADWIK");
});

test("Android pipeline me card-crop step nahi hai (isliye wahan ye bug nahi aata) — parity note", () => {
  const java = fs.readFileSync(
    path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "RegBrowserActivity.java"),
    "utf8"
  );
  assert.doesNotMatch(java, /VNDetectRectangle|bestCardRect/i, "Android me rectangle crop nahi hota");
  assert.match(java, /runDualOcr\(k, InputImage\.fromBitmap\(original, rotation\)/, "Android poora frame OCR karta hai");
});

test("built bundle me DOB-above naam rule hai", () => {
  const built = fs.readFileSync(
    path.join(ROOT, "android", "app", "src", "main", "assets", "app", "js", "reg-scan.js"),
    "utf8"
  );
  assert.match(built, /DOB line ke TURANT UPAR wali line/, "naya rule bundle me hona chahiye");
});
