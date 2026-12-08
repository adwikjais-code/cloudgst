"use strict";

/**
 * Regression tests for the iOS + Android bug-fix round (v6.3.62 / iOS + APK).
 * Ye tests source-level invariants check karte hain — agar koi fix dobara
 * hataya gaya (ya refactor me gum ho gaya) to `npm test` fail hoga aur
 * usi push par iOS/Android build bhi ruk jayega.
 *
 * Fixes covered:
 *  1. Portal/Reg WKWebView me JS alert/confirm/prompt native dialogs (confirm false never again)
 *  2. Portal OTP auto-fill popup webviews me bhi (dead `isHidden` filter hataya)
 *  3. BGAppRefreshTask me single `setTaskCompleted`
 *  4. Local asset server: adhoori request par bhi poora header padho + UInt16 port overflow guard
 *  5. "Test OTP" se clipboard/portal auto-fill skip
 *  6. Doosra download Quick Look me khule (pehle preview dismiss karke) + no force unwrap
 *  7. Blob capture page load par reset na ho (iOS + Android PhoneFetch)
 *  8. Naya navigation shuru hote hi pageFinished=false (iOS + Android)
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const portalVC = read("ios/CloudGST/PortalLoginViewController.swift");
const regVC = read("ios/CloudGST/RegBrowserViewController.swift");
const mainVC = read("ios/CloudGST/MainViewController.swift");
const engine = read("ios/CloudGST/GstOtpEngine.swift");
const server = read("ios/CloudGST/LocalAssetServer.swift");
const otpSettings = read("ios/CloudGST/OtpSettingsViewController.swift");
const phoneFetchSwift = read("ios/CloudGST/PhoneFetch.swift");
const mainActivity = read("android/app/src/main/java/com/cloudgst/app/MainActivity.java");
const phoneFetchJava = read("android/app/src/main/java/com/cloudgst/app/PhoneFetch.java");

test("iOS: GST Portal webview me JS alert/confirm/prompt native dialogs (confirm() ab false nahi)", () => {
  for (const src of [portalVC, regVC]) {
    assert.match(src, /func webView\(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String/);
    assert.match(src, /func webView\(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String/);
    assert.match(src, /func webView\(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String/);
    // JS ko hamesha resolve karo — warna page "pending" reh jata hai
    assert.match(src, /onFailure: @escaping \(\) -> Void/);
    assert.match(src, /completionHandler\(false\)/);
  }
  // Reg browser me uiDelegate set hona chahiye
  assert.match(regVC, /final class RegBrowserViewController: UIViewController, WKNavigationDelegate, WKUIDelegate,/);
  assert.match(regVC, /webView\.uiDelegate = self/);
  assert.match(portalVC, /webView\.uiDelegate = self/);
});

test("iOS: Portal OTP auto-fill popup webviews me bhi chalta hai (isHidden dead filter hataya)", () => {
  assert.doesNotMatch(portalVC, /popupWebViews\.filter \{ !\$0\.isHidden \}/);
  assert.match(portalVC, /popupWebViews\.filter \{ \$0 !== webView \}/);
});

test("iOS: BGAppRefreshTask me setTaskCompleted sirf ek baar (double completion crash se bachao)", () => {
  assert.match(engine, /let complete: \(Bool\) -> Void = \{ success in/);
  assert.match(engine, /if isFirst \{ refreshTask\.setTaskCompleted\(success: success\) \}/);
  assert.doesNotMatch(engine, /refreshTask\.expirationHandler = \{\s*refreshTask\.setTaskCompleted/);
  assert.doesNotMatch(engine, /\n\s*refreshTask\.setTaskCompleted\(success: true\)/);
});

test("iOS: Local asset server adhoori TCP read par bhi poora header padhta hai + port overflow safe", () => {
  assert.match(server, /private func receiveRequest\(_ conn: NWConnection, accumulated: Data, packets: Int\)/);
  assert.match(server, /let headerComplete = buffer\.range\(of: Data\("\\r\\n\\r\\n"\.utf8\)\) != nil/);
  assert.match(server, /receiveRequest\(conn, accumulated: buffer, packets: packets \+ 1\)/);
  assert.match(server, /private static func nextPort\(after port: UInt16\) -> UInt16/);
  assert.doesNotMatch(server, /startOnPort\(targetPort \+ 1/);
});

test("iOS: Test OTP clipboard/portal auto-fill skip (autoActions: false)", () => {
  assert.match(engine, /func dispatchOtpArrival\(_ entry: GstOtpEntry, autoActions: Bool = true\)/);
  assert.match(engine, /let autoCopy = store\.isAutoCopyEnabled && autoActions/);
  assert.match(engine, /if autoActions \{\s*DispatchQueue\.main\.async \{\s*NotificationCenter\.default\.post\(name: \.cloudGstOtpArrived/);
  assert.match(otpSettings, /dispatchOtpArrival\(demo, autoActions: false\)/);
});

test("iOS: doosra download Quick Look me khulta hai + previewURL force unwrap hataya", () => {
  assert.match(portalVC, /if let presented = presentedViewController, !presented\.isBeingDismissed \{/);
  assert.match(portalVC, /presented\.dismiss\(animated: false\) \{ \[weak self\] in\s*self\?\.present\(ql, animated: true\)/);
  assert.doesNotMatch(portalVC, /\(previewURL! as NSURL\) as QLPreviewItem/);
  assert.match(portalVC, /\(previewURL \?\? FileManager\.default\.temporaryDirectory\) as NSURL/);
});

test("Blob capture page load par reset nahi hota (iOS + Android PhoneFetch)", () => {
  // Dono me peekle unconditional clear hat gaya hone chahiye
  assert.doesNotMatch(phoneFetchSwift, /^\s*window\.__cgBlobB64='';\s*$/m);
  assert.doesNotMatch(phoneFetchJava, /\+ "window\.__cgBlobB64='';"/);
  // Aur guarded init maujood ho
  assert.match(phoneFetchSwift, /if\(typeof window\.__cgBlobB64!=='string'\)window\.__cgBlobB64='';/);
  assert.match(phoneFetchJava, /"if\(typeof window\.__cgBlobB64!=='string'\)window\.__cgBlobB64='';"/);
});

test("Naya navigation shuru hote hi pageFinished=false (iOS + Android)", () => {
  assert.match(mainVC, /func webView\(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!\) \{\s*[^}]*pageFinished = false/);
  assert.match(mainActivity, /public void onPageStarted\(WebView view, String url, android\.graphics\.Bitmap favicon\) \{\s*[^}]*pageFinished = false/);
});
