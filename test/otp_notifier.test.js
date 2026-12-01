"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

test("GST OTP Notifier Android v1.5: Battery-Saver Open/Minimized Only (No Boot Auto-Start, START_NOT_STICKY, stopWithTask, Screen-Off Auto-Pause, 14-min Minimized IDLE)", () => {
  const manifest = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/AndroidManifest.xml"), "utf8");
  const gradle = fs.readFileSync(path.join(ROOT, "otp-notifier/app/build.gradle"), "utf8");
  const svc = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/ImapMonitorService.java"), "utf8");
  const store = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/OtpStore.java"), "utf8");
  const parser = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/GstOtpParser.java"), "utf8");
  const notif = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/NotificationHelper.java"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "otp-notifier/app/src/main/java/com/adwik/gstotp/MainActivity.java"), "utf8");

  assert.match(gradle, /versionCode\s+6/);
  assert.match(gradle, /versionName\s+"1\.5"/);
  assert.match(manifest, /FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(manifest, /PROPERTY_SPECIAL_USE_FGS_SUBTYPE/);
  assert.match(manifest, /android:stopWithTask="true"/);
  assert.doesNotMatch(manifest, /RECEIVE_BOOT_COMPLETED/);
  assert.doesNotMatch(manifest, /REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/);
  assert.doesNotMatch(manifest, /WAKE_LOCK/);
  assert.doesNotMatch(manifest, /BootReceiver/);

  // Battery-saver lifecycle: START_NOT_STICKY, onTaskRemoved, ACTION_APP_EXIT, Screen-Off auto-pause, 4m/14m keepalive, no wake lock, 10-min freshness, isNew-only
  assert.match(svc, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
  assert.match(svc, /public void onTimeout\(int startId, int fgsType\)/);
  assert.match(svc, /public void onTaskRemoved\(Intent rootIntent\)/);
  assert.match(svc, /ACTION_APP_EXIT/);
  assert.doesNotMatch(svc, /return START_STICKY;/);
  assert.match(svc, /KEEPALIVE_FOREGROUND_SECONDS\s*=\s*240L/);
  assert.match(svc, /KEEPALIVE_MINIMIZED_SECONDS\s*=\s*840L/);
  assert.match(svc, /Intent\.ACTION_SCREEN_OFF/);
  assert.match(svc, /Intent\.ACTION_SCREEN_ON/);
  assert.match(svc, /OTP_FRESHNESS_MS\s*=\s*10L \* 60_000L/);
  assert.doesNotMatch(svc, /PARTIAL_WAKE_LOCK/);
  assert.match(svc, /if \(isNew\)/);
  assert.doesNotMatch(svc, /if \(isNew \|\| manualCheck\)/);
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

  // NotificationHelper & MainActivity clean Back-exit shutdown + no battery exemption nag
  assert.match(notif, /getForegroundService/);
  assert.doesNotMatch(main, /btnNotifAccess/);
  assert.doesNotMatch(main, /requestBatteryExemption/);
  assert.match(main, /ACTION_APP_EXIT/);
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

test("CloudGST iPad / iOS v6.3.31: Turbo Speed GST OTP Engine + No Repeat Old OTP on App Open + 10-Min Freshness Guard", () => {
  const engine = fs.readFileSync(path.join(ROOT, "ios/CloudGST/GstOtpEngine.swift"), "utf8");
  const settings = fs.readFileSync(path.join(ROOT, "ios/CloudGST/OtpSettingsViewController.swift"), "utf8");
  const portal = fs.readFileSync(path.join(ROOT, "ios/CloudGST/PortalLoginViewController.swift"), "utf8");
  const mainVc = fs.readFileSync(path.join(ROOT, "ios/CloudGST/MainViewController.swift"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "ios/CloudGST/LocalAssetServer.swift"), "utf8");
  const appDel = fs.readFileSync(path.join(ROOT, "ios/CloudGST/AppDelegate.swift"), "utf8");
  const plist = fs.readFileSync(path.join(ROOT, "ios/CloudGST/Info.plist"), "utf8");
  const proj = fs.readFileSync(path.join(ROOT, "ios/project.yml"), "utf8");
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/ios.yml"), "utf8");

  assert.match(proj, /MARKETING_VERSION:\s*"6\.3\.31"/);
  assert.match(proj, /CURRENT_PROJECT_VERSION:\s*"120"/);
  assert.match(proj, /UserNotifications\.framework/);
  assert.match(proj, /BackgroundTasks\.framework/);
  assert.match(proj, /Security\.framework/);
  assert.match(wf, /RELEASE_TAG:\s*ios-v6\.3\.31/);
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

test("CloudGST Android v6.3.32: Battery-Saver Built-in Turbo GST OTP (Open/Minimized Only, 0% When Closed, 14-min Minimized IDLE, Screen-Off Auto-Pause)", () => {
  const engine = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/GstOtpEngine.java"), "utf8");
  const svc = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/GstOtpService.java"), "utf8");
  const rx = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/GstOtpCopyReceiver.java"), "utf8");
  const dlg = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/GstOtpSettingsDialog.java"), "utf8");
  const mainAct = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/MainActivity.java"), "utf8");
  const portalAct = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/cloudgst/app/PortalLoginActivity.java"), "utf8");
  const manifest = fs.readFileSync(path.join(ROOT, "android/app/src/main/AndroidManifest.xml"), "utf8");
  const gradle = fs.readFileSync(path.join(ROOT, "android/app/build.gradle"), "utf8");
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/android.yml"), "utf8");

  assert.match(gradle, /versionCode\s+120/);
  assert.match(gradle, /versionName\s+'6\.3\.32'/);
  assert.match(wf, /RELEASE_TAG:\s*android-v6\.3\.32/);

  // Manifest: Android 13+ notifications + Android 14/15 specialUse FGS + stopWithTask="true" + Copy Receiver
  assert.match(manifest, /POST_NOTIFICATIONS/);
  assert.match(manifest, /FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(manifest, /android:name="\.GstOtpService"/);
  assert.match(manifest, /android:stopWithTask="true"/);
  assert.match(manifest, /android:name="\.GstOtpCopyReceiver"/);

  // Engine: Keystore AES-256-GCM, Adaptive IDLE (4m FG / 14m Minimized / 1.5s Turbo), Screen-Off Pause, App-Exit Stop, 10-min freshness, isNew-only dispatch
  assert.match(engine, /AndroidKeyStore/);
  assert.match(engine, /AES\/GCM\/NoPadding/);
  assert.match(engine, /BODY\.PEEK\[\]<0\.8192>/);
  assert.match(engine, /IDLE_WINDOW_FOREGROUND_MS\s*=\s*240_000L/);
  assert.match(engine, /IDLE_WINDOW_MINIMIZED_MS\s*=\s*840_000L/);
  assert.match(engine, /public void stopForAppExit\(\)/);
  assert.match(engine, /public void pauseForScreenOff\(\)/);
  assert.match(engine, /public void resumeFromScreenOn\(\)/);
  assert.match(engine, /public void triggerTurboBurst\(int seconds\)/);
  assert.match(engine, /public void wakeAndCheckNewMail\(\)/);
  assert.match(engine, /OTP_FRESHNESS_MS\s*=\s*10L \* 60L \* 1000L/);
  assert.match(engine, /if \(isNew\)/);
  assert.doesNotMatch(engine, /if \(isNew \|\| manual\)/);

  // Service: START_NOT_STICKY (never resurrects after close), onTaskRemoved -> stopForAppExit, ACTION_SCREEN_OFF/ON receiver
  assert.match(svc, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
  assert.match(svc, /return START_NOT_STICKY;/);
  assert.doesNotMatch(svc, /return START_STICKY;/);
  assert.match(svc, /public void onTaskRemoved\(Intent rootIntent\)/);
  assert.match(svc, /Intent\.ACTION_SCREEN_OFF/);
  assert.match(svc, /Intent\.ACTION_SCREEN_ON/);
  assert.match(svc, /public void onTimeout\(int startId\)/);
  assert.match(rx, /copyToClipboard/);
  assert.match(dlg, /Auto-fill OTP in GST Portal/);
  assert.match(dlg, /Battery-Saver Active/);
  assert.match(dlg, /onFillOtpInPortal/);

  // MainActivity: floating pill + silent resume + stopForAppExit on Back exit; PortalLoginActivity: EVC hook + auto-fill banner
  assert.match(mainAct, /addFloatingOtpPill\(\)/);
  assert.match(mainAct, /wakeAndCheckNewMail\(\)/);
  assert.match(mainAct, /stopForAppExit\(\)/);
  assert.match(portalAct, /CloudGSTPortalOtp/);
  assert.match(portalAct, /triggerTurboBurst\(25\)/);
  assert.match(portalAct, /autoFillOtpInPortal/);
  assert.match(portalAct, /injectOtpDetectorHook/);
});
