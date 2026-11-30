"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

test("GST OTP Notifier Android v1.4: Android 15 FGS safety, Keystore encryption, sessionGen lock, honest auto-copy & parser fixes", () => {
  const manifest = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/AndroidManifest.xml"), "utf8");
  const gradle = fs.readFileSync(path.join(ROOT, "otp-notifier/app/build.gradle"), "utf8");
  const svc = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/ImapMonitorService.java"), "utf8");
  const store = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/OtpStore.java"), "utf8");
  const parser = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/GstOtpParser.java"), "utf8");
  const boot = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/BootReceiver.java"), "utf8");
  const notif = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/NotificationHelper.java"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/MainActivity.java"), "utf8");

  assert.match(gradle, /versionCode\s+5/);
  assert.match(gradle, /versionName\s+"1\.4"/);
  assert.match(manifest, /FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(manifest, /PROPERTY_SPECIAL_USE_FGS_SUBTYPE/);

  // Android 15 FGS timeout + specialUse + sessionGen zombie-thread guard + honest auto-copy + socket error propagation
  assert.match(svc, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
  assert.match(svc, /public void onTimeout\(int startId, int fgsType\)/);
  assert.match(svc, /sessionGen\.incrementAndGet\(\)/);
  assert.match(svc, /!MainActivity\.isForeground\(\)/);
  assert.match(svc, /scanRecentMessages\(IMAPFolder inbox, boolean manualCheck\)\s+throws Exception/);
  assert.match(svc, /catch \(FolderClosedException \| StoreClosedException connEx\)/);

  // Android Keystore AES-256-GCM password encryption + seamless migration
  assert.match(store, /AndroidKeyStore/);
  assert.match(store, /AES\/GCM\/NoPadding/);
  assert.match(store, /ENC_PREFIX\s*=\s*"enc:v1:"/);

  // Parser loops all matches + uppercase hex EVC support + stronger client name filter
  assert.match(parser, /while\s*\(m\.find\(\)\)/);
  assert.match(parser, /isAllUppercaseHexLetters/);
  assert.match(parser, /startsWith\("thank you"\)/);

  // BootReceiver try/catch + action allowlist, NotificationHelper getForegroundService, clean MainActivity
  assert.match(boot, /ACTION_BOOT_COMPLETED/);
  assert.match(boot, /catch\s*\(Exception/);
  assert.match(notif, /getForegroundService/);
  assert.doesNotMatch(main, /btnNotifAccess/);
  assert.match(main, /public static boolean isForeground\(\)/);
});

test("GST OTP Notifier iOS / iPadOS v1.1: sessionGen lock, single DONE guard, checkNow toast callbacks, parser fixes & macos-15-intel runner", () => {
  const imap = fs.readFileSync(path.join(ROOT, "otp-notifier-ios/GstOtpNotifier/ImapClient.swift"), "utf8");
  const parser = fs.readFileSync(path.join(ROOT, "otp-notifier-ios/GstOtpNotifier/GstOtpParser.swift"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "otp-notifier-ios/GstOtpNotifier/GstOtpNotifierApp.swift"), "utf8");
  const proj = fs.readFileSync(path.join(ROOT, "otp-notifier-ios/project.yml"), "utf8");
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/otp-notifier-ios.yml"), "utf8");

  assert.match(proj, /MARKETING_VERSION:\s*"1\.1"/);
  assert.match(proj, /CURRENT_PROJECT_VERSION:\s*"2"/);
  assert.match(wf, /runs-on:\s*macos-15-intel/);
  assert.match(wf, /RELEASE_TAG:\s*otp-notifier-ios-v1\.1/);

  // No duplicate connections, lock-protected DONE, and real hits delivered to Check button completion
  assert.match(imap, /private var sessionGen:\s*UInt64\s*=\s*0/);
  assert.match(imap, /private var idleDoneSent\s*=\s*false/);
  assert.match(imap, /private func sendIdleDoneIfNeeded/);
  assert.match(imap, /manualCheckCompletions\.append\(cb\)/);
  assert.match(imap, /finishManualCallbacks\(with:/);
  assert.match(imap, /if !alreadyRunning \{\s*start\(\)\s*\}/);

  // Parser loops all matches + uppercase hex EVC + greeting filters
  assert.match(parser, /regex\.matches\(in:\s*text/);
  assert.match(parser, /unicodeScalars\.allSatisfy/);
  assert.match(parser, /hasPrefix\("thank you"\)/);

  // App only runs resume checkNow after returning from background
  assert.match(app, /wasBackgrounded/);
});

test("CloudGST iPad / iOS v6.3.30: Turbo Speed GST OTP Engine + No Repeat Old OTP on App Open + 10-Min Freshness Guard", () => {
  const engine = fs.readFileSync(path.join(ROOT, "ios/CloudGST/GstOtpEngine.swift"), "utf8");
  const settings = fs.readFileSync(path.join(ROOT, "ios/CloudGST/OtpSettingsViewController.swift"), "utf8");
  const portal = fs.readFileSync(path.join(ROOT, "ios/CloudGST/PortalLoginViewController.swift"), "utf8");
  const mainVc = fs.readFileSync(path.join(ROOT, "ios/CloudGST/MainViewController.swift"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "ios/CloudGST/LocalAssetServer.swift"), "utf8");
  const appDel = fs.readFileSync(path.join(ROOT, "ios/CloudGST/AppDelegate.swift"), "utf8");
  const plist = fs.readFileSync(path.join(ROOT, "ios/CloudGST/Info.plist"), "utf8");
  const proj = fs.readFileSync(path.join(ROOT, "ios/project.yml"), "utf8");
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/ios.yml"), "utf8");

  assert.match(proj, /MARKETING_VERSION:\s*"6\.3\.30"/);
  assert.match(proj, /CURRENT_PROJECT_VERSION:\s*"119"/);
  assert.match(proj, /UserNotifications\.framework/);
  assert.match(proj, /BackgroundTasks\.framework/);
  assert.match(proj, /Security\.framework/);
  assert.match(wf, /RELEASE_TAG:\s*ios-v6\.3\.30/);
  assert.match(wf, /runs-on:\s*macos-15-intel/);
  assert.match(plist, /com\.cloudgst\.app\.otp\.refresh/);

  // Engine: Keychain, continuous NSCondition receive pump, sessionGen guard, single DONE guard, Turbo Burst, Single-Packet 8KB fetch, skip NOOP on push, custom mailbox, trimmed INTERNALDATE, aligned base64 fallback, safe NSNumber lastSeenUid
  assert.match(engine, /kSecClassGenericPassword/);
  assert.match(engine, /private let cond = NSCondition\(\)/);
  assert.match(engine, /private func startReceiveLoop\(\)/);
  assert.doesNotMatch(engine, /private func fillBuffer\(/);
  assert.match(engine, /private var sessionGen:\s*UInt64\s*=\s*0/);
  assert.match(engine, /sendIdleDoneIfNeeded/);
  assert.match(engine, /cloudGstOtpArrived/);
  assert.match(engine, /func triggerTurboBurst/);
  assert.match(engine, /func wakeAndCheckNewMail\(\)/);
  assert.match(engine, /Date\(\)\.addingTimeInterval\(-600\)/);
  assert.doesNotMatch(engine, /if isNew \|\| manual/);
  assert.match(mainVc, /wakeAndCheckNewMail\(\)/);
  assert.doesNotMatch(mainVc, /GstOtpImapMonitor\.shared\.checkNow\(\)/);
  assert.match(engine, /BODY\.PEEK\[\]<0\.8192>/);
  assert.match(engine, /if !newMailSignaled/);
  assert.match(engine, /private func examineMailbox/);
  assert.match(engine, /String\(tail\[\.\.<endQ\]\)\.trimmingCharacters\(in:\s*\.whitespaces\)/);
  assert.match(engine, /let alignedLen = \(clean\.count \/ 4\) \* 4/);
  assert.match(engine, /as\? NSNumber\)\?\.uint64Value \?\? 0/);

  // Settings sheet: credentials, custom Gmail folder/label & 1-tap Fill in Portal
  assert.match(settings, /onFillOtpInPortal/);
  assert.match(settings, /Auto-fill OTP in GST Portal/);
  assert.match(settings, /mailboxField/);

  // PortalLoginViewController: OTP bar button, EVC click Turbo Trigger hook, Quick-Fill banner, Email/Mobile OTP exemption in isForbidden, safe AngularJS auto-fill
  assert.match(portal, /openOtpSettingsTapped/);
  assert.match(portal, /portalOtpTrigger/);
  assert.match(portal, /triggerTurboBurst\(seconds:\s*25\)/);
  assert.match(portal, /setupOtpQuickFillBanner/);
  assert.match(portal, /buildOtpAutoFillJS/);
  assert.match(portal, /var isOtpHint = meta\.indexOf\('otp'\) >= 0/);
  assert.match(portal, /\\\\bpan\\\\b/);
  assert.match(portal, /triggerHandler\('input'\)/);
  assert.match(portal, /Tap VALIDATE/);

  // MainViewController wires floating OTP pill + weak script proxy + lifecycle resume, LocalAssetServer path guard, AppDelegate configures notifications + BGTask
  assert.match(mainVc, /MainScriptWeakProxy/);
  assert.match(mainVc, /setupOtpFloatingPill/);
  assert.match(mainVc, /GstOtpImapMonitor\.shared\.startIfEnabled\(\)/);
  assert.match(server, /hasPrefix\(self\.rootURL\.path \+ "\/"\)/);
  assert.match(appDel, /GstOtpNotificationCenter\.shared\.configure\(\)/);
  assert.match(appDel, /GstOtpNotificationCenter\.shared\.registerBackgroundRefresh\(\)/);
});
