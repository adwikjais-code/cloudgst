"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  GstOtpStore,
  GstOtpParser,
  parseExistsLine,
  parseTrailingLiteralSize,
  parseUid,
  parseInternalDate
} = require("../desktop/otp-engine");

const ROOT = path.resolve(__dirname, "..");

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from("ENC:" + String(plain), "utf8"),
    decryptString: (buf) => {
      const s = Buffer.from(buf).toString("utf8");
      if (!s.startsWith("ENC:")) throw new Error("bad cipher");
      return s.slice(4);
    }
  };
}

describe("Desktop GST OTP Parser", () => {
  it("identifies likely GST OTP emails and rejects unrelated mail", () => {
    assert.equal(GstOtpParser.isLikelyGstOtpEmail("donotreply@gst.gov.in", "OTP for EVC Verification"), true);
    assert.equal(GstOtpParser.isLikelyGstOtpEmail("alerts@example.com", "GSTR-3B EVC OTP"), true);
    assert.equal(GstOtpParser.isLikelyGstOtpEmail("newsletter@shop.com", "Big Summer Sale"), false);
    assert.equal(GstOtpParser.isLikelyGstOtpEmail("donotreply@gst.gov.in", "Monthly Newsletter"), false);
  });

  it("extracts exact EVC OTP, client name (next line), and form ref", () => {
    const body = [
      "Dear Sir/Madam,",
      "SHARMA TRADERS",
      "",
      "OTP for Electronic Verification of your Form is 4K9P2Z in reference to GSTR-3B.",
      "Do not share."
    ].join("\n");
    const res = GstOtpParser.parse("donotreply@gst.gov.in", "OTP for EVC", body);
    assert.deepEqual(res, {
      otp: "4K9P2Z",
      clientName: "SHARMA TRADERS",
      formRef: "GSTR-3B"
    });
  });

  it("extracts general, colon, reverse, and hex-only OTP patterns", () => {
    const r1 = GstOtpParser.parse(
      "noreply@gstn.org.in",
      "GST Validation OTP",
      "Dear VERMA ENTERPRISES, Your One Time Password (OTP) for GST portal is 918273 for GSTR-1."
    );
    assert.equal(r1.otp, "918273");
    assert.equal(r1.clientName, "VERMA ENTERPRISES");
    assert.equal(r1.formRef, "GSTR-1");

    const r2 = GstOtpParser.parse("noreply@gst.gov.in", "GST OTP", "OTP: A1B2C3 for GST REG-01");
    assert.equal(r2.otp, "A1B2C3");
    assert.equal(r2.formRef, "GST REG-01");

    const r3 = GstOtpParser.parse("noreply@gst.gov.in", "GST EVC", "778899 is your One Time Password for GST filing.");
    assert.equal(r3.otp, "778899");

    const rHex = GstOtpParser.parse("noreply@gst.gov.in", "GST EVC", "OTP for GST Form is ABCDEF.");
    assert.equal(rHex.otp, "ABCDEF");
  });

  it("filters out common 6-letter English words instead of treating them as OTPs", () => {
    const res = GstOtpParser.parse(
      "noreply@gst.gov.in",
      "GST OTP",
      "One Time Password is PLEASE and also VERIFY. Later your OTP is 556677."
    );
    assert.equal(res.otp, "556677");

    const none = GstOtpParser.parse("noreply@gst.gov.in", "GST OTP", "One Time Password is FACADE");
    assert.equal(none, null);
  });

  it("decodes MIME multipart, quoted-printable, truncated base64, HTML, and RFC-2047 headers", () => {
    const qpMime = [
      "From: donotreply@gst.gov.in",
      "Subject: =?UTF-8?Q?GST_EVC_OTP_Alert?=",
      'Content-Type: multipart/alternative; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Dear Sir/Madam,=",
      "\nGUPTA STORE\nYour OTP is=20=31=32=33=34=35=36 for GSTR-3B.",
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<html><body>OTP is 999999</body></html>",
      "--b1--"
    ].join("\r\n");
    const hdr = GstOtpParser.parseHeaders(qpMime.split("\r\n\r\n")[0]);
    assert.equal(hdr.subject, "GST EVC OTP Alert");
    const body = GstOtpParser.extractBodyFromRawMime(qpMime);
    const parsed = GstOtpParser.parse(hdr.from, hdr.subject, body);
    assert.equal(parsed.otp, "123456");

    // Truncated base64 (<0.8192> mid-chunk) should align to 4 chars and still decode cleanly
    const plain = "Dear Sir/Madam,\nPATEL LLP\nOTP for Electronic Verification of Form is 654321 for GSTR-1.";
    const b64 = Buffer.from(plain, "utf8").toString("base64");
    const truncatedB64 = b64 + "A";
    const b64Mime = [
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      truncatedB64
    ].join("\r\n");
    const dec = GstOtpParser.extractBodyFromRawMime(b64Mime);
    const parsedB64 = GstOtpParser.parse("donotreply@gst.gov.in", "EVC OTP", dec);
    assert.equal(parsedB64.otp, "654321");
    assert.equal(parsedB64.clientName, "PATEL LLP");
  });
});

describe("Desktop IMAP helpers", () => {
  it("parses EXISTS, trailing literal size, UID, and INTERNALDATE", () => {
    assert.equal(parseExistsLine("* 42 EXISTS"), 42);
    assert.equal(parseExistsLine("* 1 RECENT"), null);
    assert.equal(parseTrailingLiteralSize("* 12 FETCH (UID 99 BODY[]<0> {8192}"), 8192);
    assert.equal(parseTrailingLiteralSize("* 12 FETCH (UID 99)"), null);
    assert.equal(parseUid('* 12 FETCH (UID 7654 INTERNALDATE "16-Dec-2026 12:00:00 +0530")'), 7654);
    const ts = parseInternalDate('* 12 FETCH (UID 1 INTERNALDATE "16-Dec-2026 12:00:00 +0000")');
    assert.equal(ts, Date.parse("16-Dec-2026 12:00:00 +0000"));
  });
});

describe("Desktop GstOtpStore", () => {
  it("encrypts App Password with safeStorage, avoids plaintext on disk, and persists settings", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-otp-test-"));
    try {
      const store = new GstOtpStore({ userDataDir: dir, safeStorage: createMockSafeStorage() });
      store.saveCredentials({ email: "ca@example.com", appPassword: "abcd efgh ijkl mnop" });
      store.setMailbox("GST OTP");
      store.lastSeenUid = 500;
      store.setAutoFillEnabled(true);
      store.setAutoCopyEnabled(false);

      const diskText = fs.readFileSync(path.join(dir, "gst_otp_store.json"), "utf8");
      assert.ok(!diskText.includes("abcdefghijklmnop"), "plaintext App Password must never be written to disk");
      assert.ok(diskText.includes("dpapi:"), "encrypted prefix should be stored");

      const reloaded = new GstOtpStore({ userDataDir: dir, safeStorage: createMockSafeStorage() });
      assert.equal(reloaded.email, "ca@example.com");
      assert.equal(reloaded.appPassword, "abcdefghijklmnop");
      assert.equal(reloaded.hasCredentials, true);
      assert.equal(reloaded.mailbox, "GST OTP");
      assert.equal(reloaded.lastSeenUid, 500);
      assert.equal(reloaded.isAutoCopyEnabled, false);

      // Changing mailbox or email resets lastSeenUid
      reloaded.setMailbox("INBOX");
      assert.equal(reloaded.lastSeenUid, 0);
      reloaded.lastSeenUid = 42;
      reloaded.saveCredentials({ email: "other@example.com" });
      assert.equal(reloaded.lastSeenUid, 0);
      // Blank password keeps previous encrypted password intact
      assert.equal(reloaded.appPassword, "abcdefghijklmnop");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("deduplicates OTPs, caps history at 20, and enforces 10-min freshness", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-otp-hist-"));
    try {
      const store = new GstOtpStore({ userDataDir: dir, safeStorage: createMockSafeStorage() });
      const now = Date.now();
      assert.equal(store.addOtpIfNew({ otp: "111222", clientName: "A", formRef: "GSTR-1", timestampMs: now, emailUid: 10 }), true);
      // Duplicate UID
      assert.equal(store.addOtpIfNew({ otp: "999888", clientName: "A", formRef: "GSTR-1", timestampMs: now, emailUid: 10 }), false);
      // Duplicate OTP within 120s
      assert.equal(store.addOtpIfNew({ otp: "111222", clientName: "A", formRef: "GSTR-1", timestampMs: now + 30000, emailUid: 11 }), false);
      // Stale OTP > 10 min
      store.clearHistory();
      store.addOtpIfNew({ otp: "333444", clientName: "OLD", formRef: "GSTR-3B", timestampMs: now - 11 * 60 * 1000, emailUid: 12 });
      assert.equal(store.latestFreshOtp, null);

      // Cap at 20 entries
      store.clearHistory();
      for (let i = 1; i <= 25; i++) {
        store.addOtpIfNew({ otp: String(100000 + i), clientName: `C${i}`, formRef: "GSTR-1", timestampMs: now + i * 1000, emailUid: 100 + i });
      }
      assert.equal(store.getHistory().length, 20);
      assert.equal(store.getHistory()[0].otp, "100025");
      assert.equal(store.latestFreshOtp.otp, "100025");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Desktop OTP packaging & IPC wiring", () => {
  it("packages all OTP files in desktop/package.json build.files", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/package.json"), "utf8"));
    const files = pkg.build.files;
    for (const f of ["otp-engine.js", "otp-settings-window.js", "otp-settings.html", "preload-otp.js"]) {
      assert.ok(files.includes(f), `missing ${f} in desktop/package.json build.files`);
    }
  });

  it("wires OTP bridge in preload.js, main.js, and portal-window.js", () => {
    const preload = fs.readFileSync(path.join(ROOT, "desktop/preload.js"), "utf8");
    const main = fs.readFileSync(path.join(ROOT, "desktop/main.js"), "utf8");
    const portal = fs.readFileSync(path.join(ROOT, "desktop/portal-window.js"), "utf8");
    const settingsHtml = fs.readFileSync(path.join(ROOT, "desktop/otp-settings.html"), "utf8");

    assert.ok(preload.includes("openOtpSettings"));
    assert.ok(preload.includes("onOtpStatus"));
    assert.ok(main.includes("initOtpSystem"));
    assert.ok(main.includes("setAppUserModelId"));
    assert.ok(main.includes("autoActions: false"));
    assert.ok(main.includes("otpMonitor.stop(false)"));
    assert.ok(main.includes("otpBridge"));
    assert.ok(main.includes("__cgMainOtpPill"));
    assert.ok(portal.includes("__cgOtpBurst"));
    assert.ok(portal.includes("__cgBtnOtp"));
    assert.ok(portal.includes("__cgOtpBanner"));
    assert.ok(portal.includes("buildOtpAutoFillJS"));
    assert.ok(portal.includes("__cgBtnFillId"));
    assert.ok(portal.includes("FILL_ID"));
    assert.ok(portal.includes("fillCredentialsNow"));
    assert.ok(portal.includes("buildFillCredentialsJS"));
    assert.ok(settingsHtml.includes("window.CloudGSTOtp"));
  });

  it("EXE portal toolbar exposes Stop (user placement) that halts bot runs", () => {
    const portal = fs.readFileSync(path.join(ROOT, "desktop/portal-window.js"), "utf8");
    const main = fs.readFileSync(path.join(ROOT, "desktop/main.js"), "utf8");
    const preload = fs.readFileSync(path.join(ROOT, "desktop/preload.js"), "utf8");
    assert.ok(portal.includes("__cgBtnStop"), "toolbar must show Stop where the user pointed (CloudGST label ke baad)");
    assert.ok(portal.includes("STOP_BOT"), "Stop click must dispatch STOP_BOT command");
    assert.ok(portal.includes("onStopBot"), "portal window must accept the stop callback");
    assert.ok(main.includes("onStopBot"), "main must cancel busy DesktopFetches on STOP_BOT");
    assert.ok(main.includes("cg:bot-stopped"), "main must notify the app renderer to abort JS polls");
    assert.ok(preload.includes("onBotStopped"), "preload must expose onBotStopped to the renderer");
  });

  it("Windows Hello fingerprint unlock gate (EXE)", () => {
    const preload = fs.readFileSync(path.join(ROOT, "desktop/preload.js"), "utf8");
    const main = fs.readFileSync(path.join(ROOT, "desktop/main.js"), "utf8");
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/package.json"), "utf8"));
    const lockPage = fs.readFileSync(path.join(ROOT, "desktop/bio-lock.html"), "utf8");

    // preload: stubs hata kar asli bio API — WebAuthn availability + IPC flag
    assert.ok(preload.includes("isUserVerifyingPlatformAuthenticatorAvailable"), "preload must probe Windows Hello availability via WebAuthn");
    assert.ok(preload.includes('sendSync("cg:bioLockEnabled")'), "isBioLockEnabled must read the main-process flag");
    assert.ok(preload.includes('send("cg:setBioLock"'), "setBioLock must persist the flag via IPC");
    assert.ok(preload.includes('send("cg:bioUnlocked"'), "lock page must be able to signal unlock to main");
    assert.equal(/bioStatus:\s*\(\)\s*=>\s*"none"/.test(preload), false, "bioStatus stub must be replaced with the real availability cache");

    // main: flag persist + IPC + startup gate + lock route
    assert.ok(main.includes("cg:bioLockEnabled"), "main must answer the bioLockEnabled sendSync");
    assert.ok(main.includes("cg:setBioLock"), "main must persist setBioLock to userData");
    assert.ok(main.includes("cg:bioUnlocked"), "main must load the app after a successful unlock");
    assert.ok(main.includes("__biolock.html"), "main window must start on the lock page when bio lock is ON");
    assert.ok(main.includes('reqPath === "__biolock.html"'), "asset server must serve the lock page");
    assert.ok(main.includes("createBioLockWindow"), "locked startup must open a separate always-on-top lock window while the app loads behind");
    assert.ok(main.includes("show: !bioLockEnabled"), "main window must load hidden while locked (instant reveal after unlock)");
    assert.ok(main.includes("bioUnlockedFlag = true"), "unlock must flip the flag (reveal main + close lock)");
    assert.ok(main.includes("!bioUnlockedFlag && !appIsQuitting"), "closing the lock window without unlock must quit — no bypass");

    // lock page: WebAuthn create (pehli baar — guaranteed prompt) + get (stored cred) + never-brick
    assert.ok(lockPage.includes("credentials.create"), "lock page must enroll via create() on first use so the Hello prompt is guaranteed");
    assert.ok(lockPage.includes("credentials.get"), "lock page must unlock via WebAuthn get() with the stored Hello credential");
    assert.ok(lockPage.includes("allowCredentials"), "subsequent unlocks must present the stored credential id");
    assert.ok(lockPage.includes('userVerification: "required"'), "lock page must require user verification (fingerprint/Hello)");
    assert.ok(lockPage.includes("bioUnlockDone"), "lock page must call the unlock bridge on success");
    assert.ok(lockPage.includes("isUserVerifyingPlatformAuthenticatorAvailable"), "lock page must auto-open when Hello is unavailable (never brick)");
    assert.ok(lockPage.includes('location.hostname !== "localhost"'), "IP-origin (degraded) page must auto-unlock instead of failing on rpId");
    assert.ok(lockPage.includes("autoVerify"), "lock page must auto-trigger the Hello prompt on load (mobile-jaisa zero-click unlock)");
    assert.ok(lockPage.includes('verify(true)'), "auto path must run verify in auto mode (silent fallback to button)");
    assert.ok(lockPage.includes('addEventListener("focus"'), "auto-verify must re-fire on window focus so the prompt is never left behind");
    assert.equal(main.includes("alwaysOnTop: true"), false, "lock window must NOT be topmost — Windows Hello prompt ko upar aane dena hai");

    // server dono loopback par bind ho — localhost (WebAuthn rpId) hamesha load ho
    assert.ok(main.includes('"::1"'), "asset server must also listen on IPv6 loopback (::1) so localhost loads reliably");

    // electron-builder package kare lock page ko (config "build.files" me hoti hai)
    assert.ok(((pkg.build && pkg.build.files) || []).includes("bio-lock.html"), "electron-builder build.files must include bio-lock.html");
  });
});
