// Aadhaar NAAM/address pick fixes (iPad Vision OCR) — source + behaviour tests.
//
// iPad par Aadhaar scan ke baad naam galat/khali aa raha tha kyunki naam sirf ek hi
// pattern se chuna jata tha ("Devanagari line ke agle 2 Latin lines"). iOS Vision ka
// output har card/photo pe alag hota hai:
//   - "Name: Avinash Kumar" (English-only card / label aur naam ek hi line me)
//   - "नाम / Name अविनाश कुमार Avinash Kumar" (label + dono naam ek hi line me)
//   - "नाम / Name" alag line, phir Hindi naam, phir English naam
//   - "पुरुष" (gender sirf Hindi me)
// Ye test in sab cases ko pin karte hain.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");
const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));

const lines = (arr) => arr.join("\n");

test("aadhaar name: English-only card — 'Name: Avinash Kumar' se naam milta hai", () => {
  const out = scan.parseAadhaarText(lines([
    "GOVERNMENT OF INDIA",
    "AADHAAR",
    "Name: Avinash Kumar",
    "DOB: 12/08/1998",
    "Male",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "AVINASH", "naam blank nahi hona chahiye");
  assert.equal(out.aadhaarLast, "KUMAR");
  assert.equal(out.gender, "Male");
  assert.equal(out.aadhaarNo, "1234 5678 9012");
});

test("aadhaar name: label + Hindi + English naam ek hi line me", () => {
  const out = scan.parseAadhaarText(lines([
    "भारत सरकार",
    "GOVERNMENT OF INDIA",
    "नाम / Name अविनाश कुमार Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "पुरुष / Male",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "AVINASH");
  assert.equal(out.aadhaarLast, "KUMAR");
});

test("aadhaar name: 'Name' label alag line par, phir Hindi, phir English naam", () => {
  const out = scan.parseAadhaarText(lines([
    "नाम / Name",
    "अविनाश कुमार",
    "Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "AVINASH");
  assert.equal(out.aadhaarLast, "KUMAR");
});

test("aadhaar name: OCR typo 'Narne' / 'Namo' label bhi chalta hai", () => {
  const out = scan.parseAadhaarText(lines([
    "भारत सरकार",
    "Narne : Avinash Kumar",
    "DOB : 12/08/1998",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "AVINASH");
});

test("aadhaar name: header/slogan/gender lines kabhi naam nahi bante", () => {
  const out = scan.parseAadhaarText(lines([
    "भारत सरकार",
    "GOVERNMENT OF INDIA",
    "Unique Identification Authority of India",
    "मेरा आधार, मेरी पहचान",
    "Mera Aadhaar Meri Pehchan",
    "पुरुष / Male",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "", "junk line ko naam nahi banana chahiye");
  assert.equal(out.aadhaarLast, "");
});

test("aadhaar name: naam DOB line ke upar hota hai — DOB ke baad ki line naam nahi banti", () => {
  const out = scan.parseAadhaarText(lines([
    "Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "S/O Ramesh Chand Verma",
    "1234 5678 9012"
  ]));
  assert.equal(out.aadhaarFirst, "AVINASH");
  assert.equal(out.aadhaarLast, "KUMAR");
});

test("aadhaar name: 4-shabd naam ka middle part bhi sahi split hota hai", () => {
  const out = scan.parseAadhaarText(lines([
    "अद्विक जायसवाल",
    "Adwik Kumar Jaiswal",
    "जन्म तिथि / DOB : 19/12/1996",
    "4403 0457 9105"
  ]));
  assert.equal(out.aadhaarFirst, "ADWIK");
  assert.equal(out.aadhaarMiddle, "KUMAR");
  assert.equal(out.aadhaarLast, "JAISWAL");
});

test("aadhaar gender: sirf Hindi 'पुरुष' / 'महिला' hone par bhi gender milta hai", () => {
  assert.equal(scan.parseAadhaarText(lines(["पुरुष", "1234 5678 9012"])).gender, "Male");
  assert.equal(scan.parseAadhaarText(lines(["महिला", "1234 5678 9012"])).gender, "Female");
});

test("aadhaar address: '/ Address:' junk prefix nahi rehta aur Hindi duplicate drop hota hai", () => {
  const out = scan.parseAadhaarBackText(
    "पता / Address: अविनाश कुमार, मकान नं. 12, मकराना, नागौर, राजस्थान - 341505 " +
    "Avinash Kumar, House No. 12, Makrana, Nagaur, Rajasthan - 341505"
  );
  assert.ok(!/^[\/|]/.test(out.address), "address '/ Address:' se shuru nahi hona chahiye");
  assert.ok(!/Address\s*:/i.test(out.address), "label address ke andar nahi aana chahiye");
  assert.ok(/Avinash Kumar/.test(out.address), "English naam address me rehna chahiye");
  assert.ok(!/अविनाश|मकराना/.test(out.address), "Hindi duplicate address me nahi aana chahiye");
  assert.equal(out.pincode, "341505");
  assert.equal(out.state, "Rajasthan");
  assert.equal(out.district, "Nagaur");
});

test("aadhaar name: pure Hindi address wale back-scan ka naam front scan se hi aata hai (kaam bigadta nahi)", () => {
  const back = scan.parseAadhaarBackText(lines([
    "पता: अविनाश कुमार, मकान नं. 12, मकराना, नागौर, राजस्थान - 341505",
    "1947 www.uidai.gov.in"
  ]));
  assert.equal(back.pincode, "341505");
  assert.ok(back.address.length > 0, "Hindi address preserve rehna chahiye jab English block nahi hai");
  assert.ok(!/1947|uidai/i.test(back.address), "footer address me nahi aana chahiye");
});

test("built assets: reg-scan.js (APK/web bundle) me bhi ye naam-picker fixes hain", () => {
  const built = fs.readFileSync(
    path.join(ROOT, "android", "app", "src", "main", "assets", "app", "js", "reg-scan.js"),
    "utf8"
  );
  assert.match(built, /function pickAadhaarName/, "built bundle me pickAadhaarName hona chahiye");
  assert.match(built, /function cleanAadhaarAddress/, "built bundle me cleanAadhaarAddress hona chahiye");
  const src = fs.readFileSync(path.join(WEB_DIR, "js", "reg-scan.js"), "utf8");
  assert.match(src, /AADHAAR_NAME_JUNK_WORD_RE/, "junk-word filter barqarar rahe");
});

test("aadhaar dual-scan e2e: front se naam/DOB/gender/aadhaar-no, back se address/PIN/state/district", () => {
  // iPad (Vision) jaisa front text — Devanagari label + Hindi naam + English naam alag lines
  const front = lines([
    "भारत सरकार",
    "GOVERNMENT OF INDIA",
    "आधार / AADHAAR",
    "नाम / Name",
    "अविनाश कुमार",
    "Avinash Kumar",
    "जन्म तिथि / DOB : 12/08/1998",
    "पुरुष / Male",
    "1234 5678 9012"
  ]);
  // iPad jaisa back text — Hindi block + English block + UIDAI footer (ek hi line me merged)
  const back = lines([
    "पता / Address: अविनाश कुमार, मकान नं. 12, मकराना, नागौर, राजस्थान - 341505 " +
      "Avinash Kumar, House No. 12, Makrana, Nagaur, Rajasthan - 341505",
    "Unique Identification Authority of India",
    "Print Date: 12/08/2023",
    "1947 help@uidai.gov.in www.uidai.gov.in"
  ]);

  const rf = scan.applySideValues("front", null, front);
  assert.ok(rf.found.includes("Naam"), "front se Naam milna chahiye: " + JSON.stringify(rf.found));
  assert.ok(rf.found.includes("DOB"));
  assert.ok(rf.found.includes("Gender"));
  assert.ok(rf.found.includes("Aadhaar no"));

  const rb = scan.applySideValues("back", null, back);
  assert.ok(rb.found.includes("Address"));
  assert.ok(rb.found.includes("PIN"));
  assert.ok(rb.found.includes("State"));
  assert.ok(rb.found.includes("District"));
});

test("pickAadhaarName/cleanAadhaarAddress module se testable hain (index.html bundle ke liye)", () => {
  assert.equal(typeof scan.pickAadhaarName, "function");
  assert.equal(typeof scan.cleanAadhaarAddress, "function");
  assert.equal(scan.cleanAadhaarAddress("/ Address: , 230 Naya Sarai, Lucknow"), "230 Naya Sarai, Lucknow");
});
