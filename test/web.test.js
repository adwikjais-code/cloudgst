const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");
const ASSETS_APP_DIR = path.join(ROOT, "android", "app", "src", "main", "assets", "app");

const gstr2bParser = require(path.join(WEB_DIR, "js", "gstr2b-parser.js"));
const { escapeHtmlText } = require(path.join(ROOT, "scripts", "build-web.js"));

test("web/js/*.js: every modular client script has valid JavaScript syntax", () => {
  const jsDir = path.join(WEB_DIR, "js");
  const files = fs.readdirSync(jsDir).filter(f => f.endsWith(".js")).sort();
  assert.ok(files.length >= 10, "expected at least 10 JS modules in web/js");
  for (const file of files) {
    const src = fs.readFileSync(path.join(jsDir, file), "utf8");
    assert.doesNotThrow(
      () => new vm.Script(src, { filename: file }),
      `${file} should parse cleanly`
    );
  }
});

test("Windows relaunch safely handles destroyed main windows", () => {
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  const secondInstance = main.match(/app\.on\("second-instance", \(\) => \{([\s\S]*?)\n  \}\);/);
  assert.ok(secondInstance, "desktop must register its single-instance handler");
  assert.match(secondInstance[1], /mainWin && !mainWin\.isDestroyed\(\)/);
  assert.match(secondInstance[1], /appIsQuitting/);
  assert.match(main, /win\.once\("closed", \(\) => \{[\s\S]*?mainWin = null/);
  assert.match(main, /mainWinCreation/);
});

test("portal serial-list TCS skipped status is declared in the row scope", () => {
  const portalSrc = fs.readFileSync(path.join(WEB_DIR, "js", "portal-module.js"), "utf8");
  const rowScope = portalSrc.match(/tbody\.innerHTML = list\.length \? list\.map\(c => \{([\s\S]*?)\n\s*const _errLog = gpErrLogGet/);
  assert.ok(rowScope, "portal serial-list row renderer should be present");
  assert.match(rowScope[1], /const isTcsSkipped = .*pd\.gstr2bStatus \|\| st\.gstr2bStatus/);
  assert.match(rowScope[1], /isTcsSkipped \? "E-Com \/ TCS is fetch me select nahi tha"/);
});

test("gstr2b-parser: extracts GST Portal iamt/camt/samt/csamt (fixes Phone-mode ₹0 tax bug)", () => {
  const portal2b = {
    data: {
      rtnprd: "102026",
      docdata: {
        b2b: [
          {
            ctin: "09ABCDE1234F1Z5",
            trdnm: "ALPHA EXPORTS LLP",
            inv: [
              {
                inum: "INV-001",
                dt: "05-10-2026",
                val: 11800,
                pos: "09",
                rchrg: "N",
                itms: [
                  { num: 1, itm_det: { txval: 10000, iamt: 1800, camt: 0, samt: 0, csamt: 0 } }
                ]
              },
              {
                inum: "INV-002",
                dt: "11-10-2026",
                val: 23600,
                pos: "09",
                rchrg: "N",
                itms: [
                  { num: 1, itm_det: { txval: 10000, iamt: 0, camt: 900, samt: 900, csamt: 50 } },
                  { num: 2, itm_det: { txval: 10000, iamt: 0, camt: 900, samt: 900, csamt: 0 } }
                ]
              }
            ]
          },
          {
            ctin: "27ZZZZZ9999Z1Z1",
            trdnm: "BRIDGE LEGACY TRADERS",
            inv: [
              {
                inum: "BL-99",
                dt: "20-10-2026",
                val: 5900,
                items: [
                  { txval: "5000", igst: "900", cgst: "0", sgst: "0", cess: "0" }
                ]
              }
            ]
          }
        ],
        ecom: [
          {
            ctin: "07AAACE1234F1Z2",
            trdnm: "ETSY SELLER SERVICES",
            inv: [
              {
                itms: [{ itm_det: { txval: 42000, iamt: 2100, camt: 0, samt: 0, csamt: 0 } }]
              }
            ]
          }
        ]
      }
    }
  };

  const b64 = "data:application/json;base64," + Buffer.from(JSON.stringify(portal2b), "utf8").toString("base64");
  const sellers = gstr2bParser.gpExtractB2bSellersFromData({
    gstr2b: { jsonBase64: b64, b2bSellers: [] }
  });
  assert.equal(sellers.length, 2);
  const alpha = sellers.find(s => s.gstin === "09ABCDE1234F1Z5");
  assert.ok(alpha);
  assert.equal(alpha.name, "ALPHA EXPORTS LLP");
  assert.equal(alpha.invCount, 2);
  assert.equal(alpha.taxable, 30000);
  assert.equal(alpha.igst, 1800);
  assert.equal(alpha.cgst, 1800);
  assert.equal(alpha.sgst, 1800);
  assert.equal(alpha.cess, 50);
  assert.equal(alpha.invoices.length, 2);
  assert.equal(alpha.invoices[1].cgst, 1800);
  assert.equal(alpha.invoices[1].sgst, 1800);
  assert.equal(alpha.invoices[1].cess, 50);

  // Also test UTF-8 BOM inside base64 payload + direct obj extraction
  const b64Bom = "data:application/json;base64," + Buffer.from("\uFEFF" + JSON.stringify(portal2b), "utf8").toString("base64");
  assert.equal(gstr2bParser.gpExtractB2bSellersFromData({ gstr2b: { jsonBase64: b64Bom } }).length, 2);
  assert.equal(gstr2bParser.gpExtractB2bSellersFromObj(portal2b).length, 2);

  const summary = gstr2bParser.gpB2bSummaryFromSellers(sellers);
  assert.equal(summary.igst, 2700);
  assert.equal(summary.cgst, 1800);
  assert.equal(summary.sgst, 1800);
  assert.equal(summary.cess, 50);
  assert.equal(summary.b2bSuppliersCount, 2);

  const eco = gstr2bParser.gpExtractEcoList({
    ecommerceTcs: {
      rows: [{ ecoName: "ETSY SELLER SERVICES", ecoGstin: "07AAACE1234F1Z2", grossTaxableAmount: 42000, tcsIgst: 210, tcsCgst: 0, tcsSgst: 0 }]
    }
  });
  assert.equal(eco.length, 1);
  assert.equal(eco[0].gross, 42000);
  assert.equal(eco[0].tcs, 210);
});

test("gstr2b-parser: gpPackB2bJson respects 48k cell limit cleanly", () => {
  const many = Array.from({ length: 800 }, (_, i) => ({
    name: "SUPPLIER " + i,
    gstin: "09ABCDE" + String(1000 + i) + "1Z5",
    invCount: 1,
    taxable: i + 100,
    igst: 18,
    cgst: 0,
    sgst: 0,
    cess: 0,
    invoices: [{ num: "INV-" + i, dt: "01-10-2026", txval: i + 100, igst: 18, cgst: 0, sgst: 0, cess: 0, val: i + 118 }]
  }));
  const packed = gstr2bParser.gpPackB2bJson(many);
  assert.ok(packed.note.length > 0);
  assert.ok(packed.json.length <= 48000);
  const parsed = JSON.parse(packed.json);
  assert.ok(Array.isArray(parsed) && parsed.length < many.length && parsed.length > 0);
});

test("built assets/app matches web/ sources, embeds APPS_SCRIPT_AppSync.gs, and removes external CDNs/secrets", () => {
  const builtIndex = fs.readFileSync(path.join(ASSETS_APP_DIR, "index.html"), "utf8");
  const webIndex = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const gsRaw = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_AppSync.gs"), "utf8");
  const gmailGsRaw = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_GmailNoticeScanner.gs"), "utf8");

  assert.equal(builtIndex.includes("<!-- __APPS_SCRIPT_CODE_BLOCK__ -->"), false);
  assert.equal(builtIndex.includes("<!-- __GMAIL_NOTICE_SCANNER_CODE_BLOCK__ -->"), false);
  assert.equal(
    builtIndex,
    webIndex
      .replace("<!-- __APPS_SCRIPT_CODE_BLOCK__ -->", escapeHtmlText(gsRaw))
      .replace("<!-- __GMAIL_NOTICE_SCANNER_CODE_BLOCK__ -->", escapeHtmlText(gmailGsRaw))
  );
  assert.equal(/cdn\.tailwindcss\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com/i.test(builtIndex), false);

  // Verify no hardcoded bridge secret or default PIN literals remain
  assert.equal(/AdwikGst2026/.test(builtIndex), false);
  assert.equal(/type="password"[^>]*id="gpBridgeSecInp"|id="gpBridgeSecInp"[^>]*type="password"/.test(builtIndex), true);
  assert.ok(builtIndex.includes('id="syncSecretInput"'), "Sync Setup modal must expose optional SYNC_SECRET input");

  // Verify modular JS sync + offline vendor bundles exist
  for (const rel of ["vendor/tailwind.min.css", "vendor/pdf.min.js", "vendor/pdf.worker.min.js", "css/design-system.css"]) {
    const p = path.join(ASSETS_APP_DIR, rel);
    assert.ok(fs.existsSync(p) && fs.statSync(p).size > 0, `Missing or empty ${rel}`);
  }
  const webJsFiles = fs.readdirSync(path.join(WEB_DIR, "js")).filter(f => f.endsWith(".js"));
  for (const f of webJsFiles) {
    const src = fs.readFileSync(path.join(WEB_DIR, "js", f), "utf8");
    const dest = f.startsWith('reg-') ? path.join(ROOT, 'build/registration') : ASSETS_APP_DIR;
    const dst = fs.readFileSync(path.join(dest, "js", f), "utf8");
    assert.equal(dst, src, `${f} in built assets must match web/js/${f}`);
  }

  const trackerJs = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");
  assert.equal(/"947183"/.test(trackerJs), false, "Default weak PIN 947183 must be removed");
  assert.equal(/AdwikGst2026/.test(trackerJs), false, "Default bridge secret literal must be removed");
  assert.ok(trackerJs.includes("vendor/pdf.worker.min.js"), "PDF.js worker must load locally");
});

test("Client Directory: GSTIN & Portal ID swipe toggle (default hidden, choice saved)", () => {
  const webIndex = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const trackerJs = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");
  const css = fs.readFileSync(path.join(WEB_DIR, "css", "design-system.css"), "utf8");

  // User: "Client Directory" ke bagal swipe button — ON karo to GSTIN & Portal ID column visible
  assert.ok(webIndex.includes('id="gstinColToggleBtn"'), "Client Directory header must have the swipe toggle next to the title");
  assert.ok(webIndex.includes('id="gstinColToggleKnob"'), "toggle must have the sliding knob");
  assert.ok(webIndex.includes('class="col-gstin py-3 px-2">GSTIN &amp; Portal ID'), "GSTIN & Portal ID column header must keep its col-gstin class");

  // Default hidden + localStorage me save
  assert.match(trackerJs, /cd_gstin_col_v1";\s*\n\s*let vis = false;/, "toggle must default to hidden (vis=false)");
  assert.match(trackerJs, /gstinColToggleBtn/, "toggle button must be wired in tracker-and-sync.js");
  assert.ok(trackerJs.includes('classList.toggle("gstin-col-off", !vis)'), "JS must flip the column-off class");
  assert.match(trackerJs, /localStorage\.setItem\(K, vis \? "1" : "0"\)/, "choice must persist across reloads");

  // CSS dono layouts me hide kare (desktop table + tablet grid) aur grid me hole na chhode
  assert.match(css, /#clientDirectoryTable\.gstin-col-off \.col-gstin\s*\{\s*display:\s*none/, "CSS must hide .col-gstin (th + td) when toggle is off");
  assert.match(css, /#clientDirectoryTable\.gstin-col-off tbody tr\.client-dir-row\s*\{[^}]*grid-template-areas/, "tablet grid must reflow without the gstin area (no empty hole)");
});

test("APK: portal-page Stop (Android-only) + GSTR-1 download par share option", () => {
  const webIndex = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const portalJs = fs.readFileSync(path.join(WEB_DIR, "js", "portal-module.js"), "utf8");
  const jsonGen = fs.readFileSync(path.join(WEB_DIR, "js", "json-generator.js"), "utf8");

  // Stop button wapas web portal page par (APK), lekin visibility sirf Android — iOS/EXE ka UI na badle
  assert.ok(webIndex.includes('id="gpStopAllBtn"'), "portal page must show the Stop button for the APK");
  assert.match(portalJs, /getElementById\("gpStopAllBtn"\)/, "portal module must wire the portal-page Stop button");
  assert.match(portalJs, /\/Android\/i\.test\(navigator\.userAgent/, "Stop visibility must be Android-only (iOS/EXE untouched)");

  // GSTR-1 JSON download ke baad APK me native share sheet (WhatsApp) — sirf Android par
  assert.match(jsonGen, /shareBase64\(fileName, btoa\(bin\)/, "GSTR-1 download must open the native share sheet on APK");
  assert.match(jsonGen, /\/Android\/i\.test\(navigator\.userAgent/, "GSTR-1 share must be Android-only so iOS/EXE behavior stays unchanged");
});

test("gstr2b-parser: gpMergePortalSaveData keeps failed/NOT_GENERATED flags accurately across retries", () => {
  const period = "2026-27 / 11";

  // 1. Fresh client: GSTR-2B failed, TCS succeeded -> missing.gstr2b=true, gstr2bStatus="2B_FAILED" (not false ₹0 synced!)
  const partialFail = {
    fy: "2026-27",
    month: "11",
    status: { gstr2b: { state: "failed", message: "Access Denied" }, tcs: { state: "ok", message: "1 row" } },
    partial: { gstr2b: true, tcs: false, text: "Adhoora fetch — GSTR-2B: Access Denied" },
    ecommerceTcs: {
      totalGrossTaxable: 787849,
      totalReturned: 0,
      totalNetValue: 787849,
      totalTcs: 3939,
      rows: [{ ecoName: "ETSY", ecoGstin: "9921USA29004OSP", grossTaxableAmount: 787849, tcsIgst: 3939, tcsCgst: 0, tcsSgst: 0 }]
    }
  };
  const m1 = gstr2bParser.gpMergePortalSaveData(null, partialFail, period);
  assert.equal(m1.localPortalObj.missing.gstr2b, true);
  assert.equal(m1.localPortalObj.missing.tcs, false);
  assert.equal(m1.localPortalObj.gstr2bNotGenerated, false);
  assert.equal(m1.gstr2bStatus, "2B_FAILED");
  assert.equal(m1.localPortalObj.ecomGross, 787849);
  assert.equal(m1.localPortalObj.ecomTcs, 3939);

  // 2. Retrying client whose previous same-period attempt ALSO failed 2B -> missing.gstr2b stays true!
  const m2 = gstr2bParser.gpMergePortalSaveData(m1.localPortalObj, partialFail, period);
  assert.equal(m2.localPortalObj.missing.gstr2b, true);
  assert.equal(m2.gstr2bStatus, "2B_FAILED");

  // 3. Client with prior NOT_GENERATED whose 2B fetch fails later -> NOT_GENERATED preserved (not wiped to "")!
  const prevNotGen = {
    period,
    igst: 0, cgst: 0, sgst: 0, cess: 0, ineligible: 0, suppliers: 0,
    b2bSellers: [],
    ecomGross: 0, ecomNet: 0, ecomTcs: 0, ecomPlatforms: "", ecoList: [],
    gstr2bNotGenerated: true,
    missing: { gstr2b: false, tcs: false }
  };
  const m3 = gstr2bParser.gpMergePortalSaveData(prevNotGen, partialFail, period);
  assert.equal(m3.localPortalObj.gstr2bNotGenerated, true);
  assert.equal(m3.localPortalObj.missing.gstr2b, false);
  assert.equal(m3.gstr2bStatus, "NOT_GENERATED");
  assert.equal(m3.localPortalObj.ecomGross, 787849);

  // 4. Client with valid prior 2B whose 2B retry fails -> preserves valid ITC numbers without overwriting with 0!
  const prevValid2b = {
    period,
    igst: 1200, cgst: 600, sgst: 600, cess: 0, ineligible: 0, suppliers: 2,
    b2bSellers: [{ name: "SUP", gstin: "09ABCDE1234F1Z5", taxable: 10000 }],
    gstr2bNotGenerated: false,
    missing: { gstr2b: false, tcs: false }
  };
  const m4 = gstr2bParser.gpMergePortalSaveData(prevValid2b, partialFail, period);
  assert.equal(m4.localPortalObj.igst, 1200);
  assert.equal(m4.localPortalObj.suppliers, 2);
  assert.equal(m4.localPortalObj.missing.gstr2b, false);
  assert.equal(m4.gstr2bStatus, "");

  // 5. Status token parse/build round-trip
  assert.deepEqual(gstr2bParser.gpParseGstr2bStatusFlags("NOT_GENERATED|TCS_FAILED"), {
    gstr2bStatus: "NOT_GENERATED|TCS_FAILED",
    gstr2bNotGenerated: true,
    missing: { gstr2b: false, tcs: true },
    partialNote: "Adhoora fetch — E-Com / TCS portal se fetch nahi hua"
  });
  assert.deepEqual(gstr2bParser.gpParseGstr2bStatusFlags("2B_FAILED"), {
    gstr2bStatus: "2B_FAILED",
    gstr2bNotGenerated: false,
    missing: { gstr2b: true, tcs: false },
    partialNote: "Adhoora fetch — GSTR-2B portal se fetch nahi hua"
  });
});

test("android & portal-module: 100% hidden phone mode preserves security/stability guards", () => {
  const androidJavaDir = path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app");
  const mainAct = fs.readFileSync(path.join(androidJavaDir, "MainActivity.java"), "utf8");
  const phoneLogin = fs.readFileSync(path.join(androidJavaDir, "PhoneLogin.java"), "utf8");
  const phoneFetch = fs.readFileSync(path.join(androidJavaDir, "PhoneFetch.java"), "utf8");
  const portalJs = fs.readFileSync(path.join(WEB_DIR, "js", "portal-module.js"), "utf8");

  // MainActivity: never surfaces loginOverlay / visible WebView, preserves BuildConfig version + separate payload locks
  assert.match(mainAct, /BuildConfig\.VERSION_NAME/);
  assert.match(mainAct, /public void phoneLoginVisible\(final boolean show\)/);
  assert.match(mainAct, /public void clearPhonePayload\(final String id\)/);
  assert.match(mainAct, /wv\.setAlpha\(0f\)/);
  assert.doesNotMatch(mainAct, /wv\.setAlpha\(1f\)/);
  assert.doesNotMatch(mainAct, /rootView\.addView\(loginOverlay/);

  // PhoneLogin: canvas capture + CAPWAIT + cookie cleanup on switch + preserves awaitingUserInput / wrongCapPending
  assert.match(phoneLogin, /imgToDataUrl/);
  assert.match(phoneLogin, /CAPWAIT/);
  assert.match(phoneLogin, /lastLoggedInUser/);
  assert.match(phoneLogin, /removeAllCookies/);
  assert.match(phoneLogin, /awaitingUserInput/);
  assert.match(phoneLogin, /wrongCapPending/);
  assert.doesNotMatch(phoneLogin, /setLoginOverlayVisible\(true\)/);

  // PhoneFetch: hidden WebView + 25MB download guard + HTML guard + chunk retry limit
  assert.match(phoneFetch, /wv\.setAlpha\(0f\)/);
  assert.match(phoneFetch, /MAX_DOWNLOAD_BYTES/);
  assert.match(phoneFetch, /startsWith\("<"\)/);

  // portal-module: never opens native portal login overlay
  assert.doesNotMatch(portalJs, /phoneLoginVisible\(true\)/);

  // 5-Tab Multi-Profile Phone Mode + Phone TCS guards (v6.0.0)
  assert.match(mainAct, /phoneMaxParallel/);
  assert.match(mainAct, /phoneLoginStartSlot/);
  assert.match(mainAct, /phoneFetch2bSlot/);
  assert.match(phoneLogin, /WebViewCompat\.setProfile/);
  assert.match(phoneLogin, /gst_slot_/);
  assert.match(phoneFetch, /WebViewCompat\.setProfile/);
  assert.match(phoneFetch, /TCS\|/);
  assert.match(portalJs, /gpAllocPhoneSlot/);
  assert.match(portalJs, /gpPhoneLoginOtp\(otp,\s*st\.phoneSlot/);
  assert.equal(portalJs.includes("\x08"), false, "portal-module.js must not contain raw backspace bytes in regexes");

  const gradle = fs.readFileSync(path.join(ROOT, "android", "app", "build.gradle"), "utf8");
  const vcMatch = gradle.match(/versionCode\s+(\d+)/);
  assert.ok(vcMatch && Number(vcMatch[1]) >= 120, "versionCode must be >= 120 to upgrade cleanly over v6.3.31 (119)");
  assert.match(gradle, /versionName\s+'6\.6\.4'/);

  // Portal checkboxes default OFF (GSTR-2B, E-Com) & no auto-expand dropdown on fetch completion.
  // Auto-Next Serial Captcha & Drive-save options are REMOVED from the UI; Fetched Progress
  // (GSTR-2B / E-Com ticks samet) ab filter bar ke end me hai (upar se hataya gaya).
  const webHtml = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  for (const id of ["gpOpt2b", "gpOptTcs"]) {
    const tagMatch = webHtml.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
    assert.ok(tagMatch, `expected checkbox #${id} in web/index.html`);
    assert.equal(/\bchecked\b/i.test(tagMatch[0]), false, `#${id} must NOT be pre-checked by default`);
  }
  for (const id of ["gpAutoNextChk", "gpAutoDriveChk"]) {
    assert.ok(!webHtml.includes(`id="${id}"`), `checkbox #${id} must be removed from web/index.html`);
  }
  assert.ok(webHtml.indexOf('id="gpKpiFetchedCount"') > webHtml.indexOf('id="gpSearchInp"'), "Fetched Progress must sit inside the filter bar (not at the top)");
  assert.ok(webHtml.indexOf('id="gpOpt2b"') > webHtml.indexOf('id="gpSearchInp"'), "GSTR-2B tick must stay with Fetched Progress in the filter bar");
  assert.doesNotMatch(portalJs, /nextChk\.checked\s*=\s*true/, "Auto-Next must not auto-check itself");
  assert.doesNotMatch(portalJs, /gpExpanded\.add\(c\.clientKey\)/, "Fetched client details must not auto-expand");

  // GST Portal: default sirf Active clients; Inactive ke liye alag option (Clients page jaise)
  assert.match(portalJs, /gpCategoryFilter === "INACTIVE"/, "portal must support an INACTIVE-only filter view");
  assert.match(portalJs, /function gpIsInactiveClient/, "portal must detect inactive clients like the Clients page");
  assert.match(webHtml, /data-gp-cat="INACTIVE"/, "portal must show a separate 🚫 Inactive option");

  // Fee page: 5 KPI boxes ek swipe toggle se show/hide, default hidden
  const feeKpiJs = fs.readFileSync(path.join(WEB_DIR, "js", "fee-module.js"), "utf8");
  assert.match(feeKpiJs, /setupFeeKpiToggle/, "fee module must wire the KPI summary swipe toggle");
  assert.match(webHtml, /id="feeKpiGridWrap" class="hidden"/, "5 KPI boxes must be hidden by default");
  assert.match(webHtml, /id="feeKpiToggleBtn"/, "swipe toggle button must exist on Fee page");

  // Fee view swipe switch: left = 👥 Clients list, right = 🧾 Receipts ledger (default Clients)
  const feeViewJs = fs.readFileSync(path.join(WEB_DIR, "js", "fee-module.js"), "utf8");
  assert.match(webHtml, /id="feeViewSwitch"/, "fee view swipe switch must exist in header");
  assert.match(webHtml, /id="feeClientListCard"/, "client fee list card must be toggleable");
  assert.match(webHtml, /id="feeLedgerSection" class="hidden/, "receipts ledger hidden by default (Clients view)");
  assert.match(feeViewJs, /setupFeeViewSwitch/, "fee module must wire the view swipe switch");

  // iOS GSTR-2B: json wait me live "portal processing" step surface ho (stuck na lage)
  assert.match(portalJs, /json_wait/, "portal module must surface iOS json_wait progress step");

  // Stop: EXE portal-window toolbar (Windows) + web portal page (APK, Android-only visibility) — dono jagah
  assert.match(portalJs, /__cgStopAllBotRuns/, "portal module must expose stop-all for the EXE toolbar Stop");
  assert.match(portalJs, /onBotStopped/, "portal module must listen for EXE portal-window Stop");
  assert.match(portalJs, /gpBotStopped/, "stop must also halt the auto-next queue");
  assert.equal(webHtml.includes('id="gpStopAllBtn"'), true, "Stop must be back on the web portal page for the APK");

  // v6.0.2/v6.0.3: External physical keyboard blocks soft IME natively & Spacebar triggers next Fetch/Re-Fetch on Portal
  const manifest = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "AndroidManifest.xml"), "utf8");
  assert.match(manifest, /android:configChanges="[^"]*\bkeyboard\b[^"]*"/, "AndroidManifest must handle keyboard configChanges without recreating Activity");
  assert.match(mainAct, /detectExternalKeyboard/, "MainActivity must detect connected external keyboards");
  assert.match(mainAct, /isPhysicalKeyboardDevice/, "MainActivity must detect physical keyboards including USB/BT dongles via hasTypingKeys");
  assert.match(mainAct, /InputDeviceListener/, "MainActivity must react dynamically to external keyboard connect/disconnect");
  assert.match(mainAct, /onCreateInputConnection/, "MainActivity WebView must block soft IME InputConnection when external keyboard is connected");
  assert.match(mainAct, /onCheckIsTextEditor/, "MainActivity WebView must return false from onCheckIsTextEditor when external keyboard is connected");
  assert.match(mainAct, /FLAG_ALT_FOCUSABLE_IM/, "MainActivity must set FLAG_ALT_FOCUSABLE_IM when external keyboard is connected");
  assert.match(mainAct, /WindowInsets\.Type\.ime\(\)/, "MainActivity must hide IME via WindowInsetsController on Android 11+");
  assert.match(mainAct, /SOFT_INPUT_STATE_ALWAYS_HIDDEN/, "MainActivity must suppress soft keyboard when external keyboard is connected");
  assert.match(mainAct, /injectExternalKeyboardGuard/, "MainActivity must inject inputmode=none guard into WebView");
  assert.match(mainAct, /HTMLElement\.prototype\.focus/, "MainActivity guard must apply inputmode=none synchronously before focus()");
  assert.match(mainAct, /public boolean hasExternalKeyboard\(\)/, "CloudGSTNative must expose hasExternalKeyboard()");
  assert.match(mainAct, /public void hideSoftKeyboard\(\)/, "CloudGSTNative must expose hideSoftKeyboard()");
  assert.match(portalJs, /let gpLastFetchKey\s*=\s*null;/, "portal-module must track gpLastFetchKey for Spacebar next Fetch/Re-Fetch");
  assert.match(portalJs, /function gpTriggerNextFetchBySpace\(\)/, "portal-module must define gpTriggerNextFetchBySpace()");
  assert.match(portalJs, /e\.code !== "Space"/, "portal-module must bind Space keydown shortcut on Portal");

  // v6.1.0: Phone Mode GSTR-1 JSON Upload + APK-only hides PC/Cloud options while Web App keeps them
  assert.match(phoneFetch, /public void startUploadGstr1\(/, "PhoneFetch must implement startUploadGstr1()");
  assert.match(phoneFetch, /buildUploadTickScript/, "PhoneFetch must implement buildUploadTickScript() for GSTR-1 PREPARE OFFLINE");
  assert.match(phoneFetch, /PREPARE\\\\s\+OFFLINE/, "PhoneFetch upload script must target GSTR-1 PREPARE OFFLINE");
  assert.match(phoneFetch, /DataTransfer/, "PhoneFetch upload script must attach JSON file via DataTransfer");
  assert.match(mainAct, /public String phoneUploadGstr1Slot\(/, "CloudGSTNative must expose phoneUploadGstr1Slot()");
  assert.match(mainAct, /public boolean phoneUploadInit\(/, "CloudGSTNative must expose chunked phoneUploadInit()");
  assert.match(mainAct, /public boolean phoneUploadAppend\(/, "CloudGSTNative must expose chunked phoneUploadAppend()");
  assert.match(portalJs, /function gpPhoneUploadGstr1\(/, "portal-module must implement gpPhoneUploadGstr1()");
  assert.match(portalJs, /if \(!gpPhoneAvailable\(\)\) gpBridgeHealth\(6000\);/, "APK must not ping Cloud Bridge on startup");
  assert.match(portalJs, /if \(!isApk\) return;/, "Web App must keep PC/Cloud options visible while APK hides them");

  // v6.2.0: Android Share Sheet (ACTION_SEND / ACTION_SEND_MULTIPLE) -> Client Document OR Etsy CSV (Master + Doc)
  assert.match(manifest, /android\.intent\.action\.SEND"/, "AndroidManifest must accept ACTION_SEND shares");
  assert.match(manifest, /android\.intent\.action\.SEND_MULTIPLE"/, "AndroidManifest must accept ACTION_SEND_MULTIPLE shares");
  assert.match(manifest, /android:launchMode="singleTask"/, "MainActivity should use singleTask for clean incoming share handling");
  assert.match(mainAct, /captureSharedIntent/, "MainActivity must capture incoming shared files");
  assert.match(mainAct, /public String getPendingShareMeta\(\)/, "CloudGSTNative must expose getPendingShareMeta()");
  assert.match(mainAct, /public String getPendingShareChunk\(/, "CloudGSTNative must expose chunked getPendingShareChunk()");
  assert.match(mainAct, /public void clearPendingShare\(\)/, "CloudGSTNative must expose clearPendingShare()");
  const etsyJs = fs.readFileSync(path.join(WEB_DIR, "js", "etsy-parser.js"), "utf8");
  assert.match(etsyJs, /window\.cloudGstHandleSharedFiles\s*=/, "etsy-parser must register window.cloudGstHandleSharedFiles");
  assert.match(etsyJs, /ov\.id = "shareInboxSheetWrap"/, "etsy-parser must render the share sheet");
  assert.match(etsyJs, /shareInboxDocBtn/, "Share inbox modal must provide Client Document Upload option");
  assert.match(etsyJs, /shareInboxEtsyBtn/, "Share inbox modal must provide Etsy CSV (Master + Doc) upload option");
  assert.match(etsyJs, /shareInboxAddClientBtn/, "Share inbox modal must provide Add New Client from GST Paper option");
  assert.match(etsyJs, /runShareAddNewClient/, "Share inbox must parse shared GST PDF and open pre-filled Add Client modal");
  // v6.3.75: WhatsApp share photos -> New Registration "upload hone wale photos"
  const inbox = fs.readFileSync(path.join(ROOT,'registration/inbox.js'),'utf8');
  assert.doesNotMatch(etsyJs, /shareInboxRegBtn|openRegWithFiles|regBasket/);
  assert.match(inbox, /shareInboxRegBtn/, "Share inbox must provide New Registration photos upload option");
  assert.match(inbox, /openRegWithFiles/, "Share inbox must route shared photos via CloudGSTNative.openRegWithFiles");
  // v6.3.75: GST Registration workbench — WhatsApp Quick Import + Part A/B + sticky autofill bar
  assert.doesNotMatch(inbox, /shareInboxRegDataBtn|runShareRegData/, "Share inbox must not offer a separate registration data-fill action");
  const regWorkbenchJs = fs.readFileSync(path.join(WEB_DIR, "js", "reg-workbench.js"), "utf8");
  assert.match(regWorkbenchJs, /extractFromText/, "reg-workbench must provide Smart Extract parser");
  assert.match(regWorkbenchJs, /regSmartExtractBtn/, "reg-workbench must wire the Smart Extract button");
  assert.match(regWorkbenchJs, /regReadyPill/, "reg-workbench must show the N/14 fields readiness pill");
  assert.match(regWorkbenchJs, /regRunPartABtn/, "reg-workbench must provide Run Part A Autofill");
  assert.match(regWorkbenchJs, /regRunPartBBtn/, "reg-workbench must provide Run Part B Autofill");
  assert.match(regWorkbenchJs, /regRule14AYes/, "reg-workbench must provide the Rule 14A (Aadhaar auth) toggle");
  assert.match(regWorkbenchJs, /openRegWithData/, "reg-workbench must trigger portal autofill via openRegWithData");
  const regAutofillJsSrc = fs.readFileSync(path.join(WEB_DIR, "js", "reg-autofill.js"), "utf8");
  assert.match(regAutofillJsSrc, /__cgRegApplyRegDataRaw/, "reg-autofill must expose __cgRegApplyRegDataRaw for workbench payloads");
  assert.match(regAutofillJsSrc, /PART_A_MATCHERS/, "reg-autofill must fill Part A portal fields");
  assert.match(regAutofillJsSrc, /PART_B_MATCHERS/, "reg-autofill must fill Part B portal fields");
  assert.match(regAutofillJsSrc, /applyRule14a/, "reg-autofill must apply the Rule 14A toggle to the portal");
  const idxHtmlV6375 = fs.readFileSync(path.join(ROOT,'build/registration/index.html'), 'utf8');
  assert.doesNotMatch(fs.readFileSync(path.join(ASSETS_APP_DIR, 'index.html'),'utf8'), /pageNewRegMain|navPageNewRegBtn|src="js\/reg-/);
  assert.doesNotMatch(idxHtmlV6375, /pageTrackerMain|tracker-and-sync|portal-module|initial-data/);
  assert.match(idxHtmlV6375, /id="pageNewRegMain"/, "index.html must keep pageNewRegMain");
  assert.match(idxHtmlV6375, /regImportText/, "New Registration page must have the WhatsApp Quick Import box");
  assert.match(idxHtmlV6375, /regPartB/, "New Registration page must have collapsible Part B");

  // v6.3.76: Smart Extract bug-check regressions (false mobile/name/address) — behavioral
  const { extractFromText: smartExtract } = require(path.join(WEB_DIR, "js", "reg-workbench.js"));
  const exBug1 = smartExtract("Name: RAMESH KUMAR\nBank A/c: 1234567890123456\nIFSC: SBIN0001234\nAddress: 12 Nehru Nagar\nPincode: 341304");
  assert.strictEqual(exBug1.mobile, undefined, "bank A/c digit run must NOT become mobile (v6.3.76 bug1)");
  assert.strictEqual(exBug1.legalName, "RAMESH KUMAR", "plain Name: must still extract");
  assert.strictEqual(exBug1.pincode, "341304", "pincode must still extract");
  const exBug2 = smartExtract("Filename: bill_march.pdf\nFirm name: Sharma Traders\nMobile: 9876543210");
  assert.strictEqual(exBug2.legalName, undefined, "Filename: must NOT become legalName (v6.3.76 bug2)");
  assert.strictEqual(exBug2.tradeName, "Sharma Traders", "Firm name: must map to tradeName (v6.3.76 gap)");
  const exBug3 = smartExtract("Name: PRIYA\nEmail address: priya@gmail.com\nAddress: 45 Station Road, Jaipur\nPincode: 302001");
  assert.strictEqual(exBug3.addr1, "45 Station Road, Jaipur", "Email address: must NOT steal the real address (v6.3.76 bug3)");
  assert.strictEqual(exBug3.email, "priya@gmail.com", "email must still extract");
  const exReg = smartExtract("Name: ADWIK JAISWAL\nPAN: ABCDE1234F\nMobile: +91 98765 43210\nEmail: test@gmail.com\nAddress: 12 Gandhi Nagar, Makrana\nPincode: 341304");
  assert.strictEqual(exReg.legalName, "ADWIK JAISWAL", "Name: must still extract");
  assert.strictEqual(exReg.panNo, "ABCDE1234F", "PAN must still extract");
  assert.strictEqual(exReg.mobile, "9876543210", "+91 spaced mobile must normalize to 10 digits");
  assert.strictEqual(exReg.addr1, "12 Gandhi Nagar, Makrana", "address must still extract");
  const regScanJsSrc = fs.readFileSync(path.join(WEB_DIR, "js", "reg-scan.js"), "utf8");
  assert.match(regScanJsSrc, /__cgRegShareImport/, "reg-scan must expose __cgRegShareImport for shared photos");
  assert.match(regScanJsSrc, /__cgRSShareBox/, "reg-scan panel must render the Shared Photos (upload hone wale) box");
  assert.match(regScanJsSrc, /__cgCancelGuardBar/, "reg-scan must guard accidental Cancel clicks with a Yes/No prompt");
  const uiHelpersJs = fs.readFileSync(path.join(WEB_DIR, "js", "ui-helpers.js"), "utf8");
  assert.match(uiHelpersJs, /__cgCancelGuardInstalled/, "ui-helpers must guard accidental Cancel clicks in app modals");
  assert.match(mainAct, /public void openRegWithFiles\(/, "Android MainActivity must expose openRegWithFiles bridge");
  assert.match(mainAct, /public void openRegWithData\(/, "Android MainActivity must expose openRegWithData bridge");
  const trackerSyncJs = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");
  assert.match(trackerSyncJs, /__cloudGstPendingNewClientDocs/, "Adding a client from shared GST paper must also upload the paper to Drive Documents");

  // iOS / iPadOS native wrapper structural integrity
  const iosYml = fs.readFileSync(path.join(ROOT, "ios", "project.yml"), "utf8");
  const iosPlist = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "Info.plist"), "utf8");
  const iosMain = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "MainViewController.swift"), "utf8");
  const iosFetch = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "PhoneFetch.swift"), "utf8");
  assert.match(iosYml, /PRODUCT_BUNDLE_IDENTIFIER:\s*com\.cloudgst\.app/);
  assert.match(iosPlist, /CFBundleDocumentTypes/, "iOS Info.plist must declare CFBundleDocumentTypes for Share/Open-In");
  assert.match(iosPlist, /NSAllowsLocalNetworking/, "iOS Info.plist must allow 127.0.0.1 loopback asset server");
  assert.match(iosMain, /window\.CloudGSTNative\s*=/, "iOS MainViewController must inject synchronous window.CloudGSTNative bridge");
  assert.match(iosMain, /WKWebsiteDataStore\.nonPersistent\(\)/, "iOS MainViewController must isolate 5 parallel slots via nonPersistent WKWebsiteDataStore");
  assert.match(iosFetch, /startUploadGstr1/, "iOS PhoneFetch must support GSTR-1 JSON direct upload");

  // v6.3.0 UX & keyboard shortcut regression checks
  const portalJsV63 = fs.readFileSync(path.join(WEB_DIR, "js", "portal-module.js"), "utf8");
  const iosPortal = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "PortalLoginViewController.swift"), "utf8");
  const androidPortal = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "PortalLoginActivity.java"), "utf8");
  assert.match(portalJsV63, /function gpFocusCaptchaEl\(/, "Portal must reliably auto-focus active captcha input");
  assert.match(portalJsV63, /gpKbFocusKeeper/, "Portal must keep a persistent focus keeper across captcha transitions");
  assert.match(portalJsV63, /gpLastSpaceTriggerTs/, "Spacebar fetch must enforce cooldown so 1 tap never opens 2 captchas");
  assert.match(portalJsV63, /_loadingCapStart/, "gpLoadCaptchaForClient must synchronously guard against double-trigger before await");
  assert.match(portalJsV63, /__cgLastBackTs/, "Escape/Back must enforce cooldown so 1 Esc tap never skips 2 steps");
  assert.match(portalJsV63, /window\.cloudGstHandleNativeKey\s*=/, "Portal must expose native key capture hook for iPadOS pressesBegan");
  assert.match(portalJsV63, /window\.cloudGstHandleShortcut\s*=/, "Global keyboard shortcut handler must be registered");
  assert.match(portalJsV63, /cgFocusActiveSearch/, "Ctrl+S must focus the active page search input");
  assert.match(portalJsV63, /e\.key === "Escape"/, "Escape key must trigger back/close navigation");
  assert.doesNotMatch(portalJsV63, /btn\.id\s*=\s*"gpNativeBioBtn"/, "Top header must not inject gpNativeBioBtn fingerprint toggle");
  assert.match(trackerSyncJs, /window\.CloudGSTNative\.openPortal\(/, "Direct Portal Login must use CloudGSTNative.openPortal for auto-fill");
  assert.match(trackerSyncJs, /Would you like to use Fingerprint/, "First password save must prompt user for Fingerprint / Touch ID");
  assert.match(iosMain, /override var keyCommands/, "iOS MainViewController must expose hardware keyboard UIKeyCommands");
  assert.match(iosMain, /override func pressesBegan/, "iOS MainViewController must forward hardware keyboard pressesBegan to active captcha");
  assert.match(iosPortal, /UIKeyCommand\.inputEscape/, "iOS PortalLoginViewController must close on Escape");
  assert.match(iosPortal, /angular\.element\(el\)\.scope/, "iOS PortalLoginViewController must trigger Angular scope apply on auto-fill");
  assert.match(androidPortal, /KEYCODE_ESCAPE/, "Android PortalLoginActivity must close on Escape");

  // v6.3.3: PhoneLogin must never skip captcha via stale DOM or false 'dashboard' match on /services/login
  const iosPhoneLogin = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "PhoneLogin.swift"), "utf8");
  const androidPhoneLogin = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "PhoneLogin.java"), "utf8");
  const androidPhoneFetch = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "PhoneFetch.java"), "utf8");
  assert.match(iosPhoneLogin, /reset-stale-in/, "iOS PhoneLogin must reject IN during captcha discovery phase");
  assert.match(iosPhoneLogin, /isAuthUrl/, "iOS PhoneLogin must require /auth/ URL before declaring loggedIn");
  assert.match(androidPhoneLogin, /reset-stale-in/, "Android PhoneLogin must reject IN during captcha discovery phase");
  assert.match(androidPhoneLogin, /isAuthUrl/, "Android PhoneLogin must require /auth/ URL before declaring loggedIn");

  // v6.3.4: Full audit fixes across iOS + Android + Web
  assert.match(iosMain, /C\.staging\[id\]/, "iOS MainViewController must stage multi-chunk payloads atomically before committing");
  assert.match(iosMain, /HTMLAnchorElement\.prototype\.click/, "iOS MainViewController must bridge detached a.click() blob/data downloads");
  assert.match(iosMain, /phoneCancelSlot/, "iOS MainViewController must expose phoneCancelSlot()");
  // v6.3.75: share-inbox photos -> reg panel (upload hone wale photos) + Cancel Yes/No guard
  assert.match(iosMain, /openRegWithFiles/, "iOS MainViewController must expose openRegWithFiles bridge");
  assert.match(iosMain, /openRegWithData/, "iOS MainViewController must expose openRegWithData bridge");
  const iosRegBc = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "RegBrowserViewController.swift"), "utf8");
  assert.match(iosRegBc, /flushRegImports/, "iOS RegBrowserViewController must flush shared imports into the reg panel");
  assert.match(iosRegBc, /__cgRegShareImport/, "iOS RegBrowserViewController must inject __cgRegShareImport calls");
  assert.match(iosRegBc, /applyRegData/, "iOS RegBrowserViewController must apply workbench Part A/B data");
  assert.match(iosFetch, /WKUIDelegate/, "iOS PhoneFetch must implement WKUIDelegate for target=_blank / window.open");
  assert.match(iosFetch, /loadFreshDashboard/, "iOS PhoneFetch must wipe stale DOM before loading authDashboard");
  assert.match(iosFetch, /runSeq/, "iOS PhoneFetch must guard async callbacks with runSeq");
  assert.match(iosPhoneLogin, /runSeq/, "iOS PhoneLogin must guard async callbacks with runSeq");
  assert.match(mainAct, /public void phoneCancelSlot\(/, "Android MainActivity must expose phoneCancelSlot()");
  assert.match(androidPhoneLogin, /runSeq/, "Android PhoneLogin must guard async callbacks with runSeq");
  assert.match(androidPhoneFetch, /loadFreshDashboard/, "Android PhoneFetch must wipe stale DOM before loading AUTH_DASHBOARD");
  assert.match(androidPhoneFetch, /runSeq/, "Android PhoneFetch must guard async callbacks with runSeq");
  assert.match(androidPortal, /u\.contains\("\/login"\)/, "Android PortalLoginActivity must only auto-fill on /login pages");

  // Windows Desktop App (Electron) parity + zip-extract unit tests
  const zlib = require("zlib");
  const { extractJson } = require(path.join(ROOT, "desktop", "zip-extract.js"));
  const rawSample = '{"data":{"b2b":[{"ctin":"27AAAAA0000A1Z5"}]}}';
  assert.equal(extractJson(Buffer.from(rawSample, "utf8")), rawSample);
  assert.equal(extractJson(Buffer.from("not-json-or-zip", "utf8")), null);

  function buildTestZip(name, contentBuf, deflate) {
    const nameBuf = Buffer.from(name, "utf8");
    const compBuf = deflate ? zlib.deflateRawSync(contentBuf) : contentBuf;
    const method = deflate ? 8 : 0;
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(contentBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    const localPart = Buffer.concat([lfh, nameBuf, compBuf]);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(contentBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(0, 42);
    const cdPart = Buffer.concat([cdh, nameBuf]);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cdPart.length, 12);
    eocd.writeUInt32LE(localPart.length, 16);
    return Buffer.concat([localPart, cdPart, eocd]);
  }
  assert.equal(extractJson(buildTestZip("returns_2b.json", Buffer.from(rawSample, "utf8"), false)), rawSample);
  assert.equal(extractJson(buildTestZip("returns_2b.json", Buffer.from(rawSample, "utf8"), true)), rawSample);

  const deskPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop", "package.json"), "utf8"));
  assert.equal(deskPkg.build.nsis.artifactName, "CloudGST-Setup.exe");
  assert.equal(deskPkg.build.portable.artifactName, "CloudGST-Portable.exe");
  const deskPreload = fs.readFileSync(path.join(ROOT, "desktop", "preload.js"), "utf8");
  const deskLogin = fs.readFileSync(path.join(ROOT, "desktop", "phone-login.js"), "utf8");
  const deskFetch = fs.readFileSync(path.join(ROOT, "desktop", "phone-fetch.js"), "utf8");
  const deskMain = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  const winYml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "windows.yml"), "utf8");
  assert.match(deskPreload, /exposeInMainWorld\("CloudGSTNative"/, "desktop preload must expose CloudGSTNative");
  assert.match(deskPreload, /phoneUploadGstr1Slot/, "desktop preload must expose phoneUploadGstr1Slot");
  assert.match(deskPreload, /phoneCancelSlot/, "desktop preload must expose phoneCancelSlot");
  assert.match(deskPreload, /openRegWithFiles/, "desktop preload must expose openRegWithFiles");
  assert.match(deskMain, /cg:openRegWithFiles/, "desktop main must handle cg:openRegWithFiles and flush shared photos into reg panel");
  assert.match(deskPreload, /openRegWithData/, "desktop preload must expose openRegWithData");
  assert.match(deskMain, /cg:openRegWithData/, "desktop main must handle cg:openRegWithData workbench payloads");
  assert.match(deskLogin, /gst_slot_/, "desktop login must isolate slots via gst_slot_ partitions");
  assert.match(deskLogin, /reset-stale-in/, "desktop login must reject stale IN outside Phase 2");
  assert.match(deskFetch, /loadFreshDashboard/, "desktop fetch must blank stale DOM before dashboard load");
  assert.match(deskFetch, /startUploadGstr1/, "desktop fetch must support direct GSTR-1 JSON upload");
  assert.match(deskMain, /HTMLAnchorElement\.prototype\.click/, "desktop main must bridge blob/data downloads");
  assert.match(winYml, /runs-on:\s*windows-latest/, "windows workflow must build on windows-latest");
  assert.match(winYml, /CloudGST-Setup\.exe/, "windows workflow must publish CloudGST-Setup.exe");
  assert.match(portalJsV63, /PC Native/, "portal-module must show PC Native badge when running on Windows Desktop App");
  assert.doesNotMatch(portalJsV63, /PC Native \(/, "PC Native badge must be a single icon (no text / tab count)");
  const hdrMoreHtml = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  assert.match(hdrMoreHtml, /id="headerMoreMenu"[\s\S]{0,600}id="openChangePinModalBtn"/, "PIN button must live inside the header dropdown");
  assert.match(hdrMoreHtml, /id="headerMoreMenu"[\s\S]{0,600}id="lockAppBtn"/, "Lock button must live inside the header dropdown");
  assert.match(portalJsV63, /CloudGSTNative\.phoneCancelSlot/, "Portal cancel buttons must cancel active native Phone slots");
  assert.match(portalJsV63, /CloudGSTNative\.clearPhonePayload\(String\(id\)\)/, "gpNativePoll must clear native payload after reading to avoid RAM leaks");

  // v6.3.17: Second-report Dashboard <-> Access Denied loop fix across iOS, Android, and Windows
  const iosPortalVc = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "PortalLoginViewController.swift"), "utf8");
  const andPortalAct = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "java", "com", "cloudgst", "app", "PortalLoginActivity.java"), "utf8");
  const deskPortalWin = fs.readFileSync(path.join(ROOT, "desktop", "portal-window.js"), "utf8");
  for (const [label, src] of [["iOS", iosPortalVc], ["Android", andPortalAct], ["Desktop", deskPortalWin]]) {
    assert.match(src, /WAIT_NAV/, `${label} portal automation must support WAIT_NAV while page is navigating`);
    assert.match(src, /__cgRetDashKey/, `${label} portal automation must guard RETURN DASHBOARD against double-clicks`);
    assert.match(src, /__cgNavDashKey/, `${label} portal automation must guard Dashboard navigation against double-fires`);
    assert.match(src, /USER\\\\s\+SERVICES/, `${label} cert download must use visible Services -> User Services -> View/Download Certificates flow`);
    assert.doesNotMatch(src, /\.breadcrumb a,\s*ol a,\s*a/, `${label} breadcrumb lookup must not include bare 'a' (would match navbar dropdown # links)`);
    assert.match(src, /!sli\.classList\.contains\('open'\)/, `${label} cert menu must add .open AFTER click so Bootstrap does not toggle closed`);
  }
  assert.match(iosPortalVc, /webView\.isLoading/, "iOS portal automation must wait while WKWebView isLoading");
  assert.match(andPortalAct, /pageLoading/, "Android portal automation must track pageLoading via onPageStarted/onPageFinished");
  assert.match(deskPortalWin, /webContents\.isLoading\(\)/, "Desktop portal automation must wait while webContents.isLoading()");
});

test("Gmail Notice Scanner (v6.3.19): classifies real GST notices, extracts GSTIN, rejects OTPs/receipts", () => {
  const vm = require("node:vm");
  const scannerSrc = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_GmailNoticeScanner.gs"), "utf8");
  const ctx = {};
  vm.runInNewContext(scannerSrc, ctx);

  // Real GST notices must match & extract GSTIN
  const reg17 = ctx.classifyGstNoticeEmail_(
    "Show Cause Notice for Cancellation of Registration - REG-17",
    "Dear Taxpayer, GSTIN: 09GGLPA9149F1Z2 Trade Name: ZARA RUGS. A Show Cause Notice in FORM GST REG-17 has been issued.",
    "donotreply@gst.gov.in"
  );
  assert.ok(reg17, "REG-17 Show Cause Notice must be detected");
  assert.equal(reg17.gstin, "09GGLPA9149F1Z2");
  assert.match(reg17.noticeType, /REG-17/);

  const gstr3a = ctx.classifyGstNoticeEmail_(
    "Notice to return defaulter u/s 46 - GSTR-3A",
    "GSTIN 09ABCDE1234F1Z5 has not filed return for Oct 2026.",
    "notices@gst.gov.in"
  );
  assert.ok(gstr3a, "GSTR-3A defaulter notice must be detected");
  assert.equal(gstr3a.gstin, "09ABCDE1234F1Z5");
  assert.match(gstr3a.noticeType, /GSTR-3A/);

  const drc01c = ctx.classifyGstNoticeEmail_(
    "Intimation of difference in ITC (DRC-01C)",
    "Dear Taxpayer (09AAACR5055K1Z1), please reply to DRC-01C.",
    "donotreply@gst.gov.in"
  );
  assert.ok(drc01c && /DRC-01C/.test(drc01c.noticeType), "DRC-01C must be detected");

  // Non-notice transactional emails MUST be rejected
  assert.equal(ctx.classifyGstNoticeEmail_(
    "OTP for GST Portal Login",
    "Your One Time Password (OTP) is 482910 for GSTIN 09GGLPA9149F1Z2.",
    "donotreply@gst.gov.in"
  ), null, "OTP email must never trigger Notice alert");

  assert.equal(ctx.classifyGstNoticeEmail_(
    "GSTR-1 successfully filed",
    "Return GSTR-1 for GSTIN 09GGLPA9149F1Z2 has been successfully filed. ARN: AA0911260012345.",
    "donotreply@gst.gov.in"
  ), null, "Return filing receipt must never trigger Notice alert");

  // Verify AppSync.gs supports reportGstNotices & updateNoticeStatus, and web build embeds scanner
  const appSyncSrc = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_AppSync.gs"), "utf8");
  assert.match(appSyncSrc, /reportGstNotices/, "APPS_SCRIPT_AppSync.gs must handle reportGstNotices");
  assert.match(appSyncSrc, /updateNoticeStatus/, "APPS_SCRIPT_AppSync.gs must handle updateNoticeStatus");
  assert.match(appSyncSrc, /Notice_Log/, "APPS_SCRIPT_AppSync.gs must keep Notice_Log for deduplication");
  const builtIndex = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "app", "index.html"), "utf8");
  assert.match(builtIndex, /scanGmailForGstNotices/, "Built index.html must embed APPS_SCRIPT_GmailNoticeScanner.gs");
});

test("Client Page Bell Notice Center & Closed Notify (v6.3.20): full details, Notice_Log sync, 1-tap Closed + WhatsApp Notify & iPad clipboard", () => {
  const html = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const trackerJs = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");
  const appSyncSrc = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_AppSync.gs"), "utf8");
  const iosMain = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "MainViewController.swift"), "utf8");
  const builtIndex = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "app", "index.html"), "utf8");

  for (const id of [
    "filterNoticesBtn", "noticeCenterModalOverlay", "noticeCenterList",
    "noticeCenterTabActive", "noticeCenterTabClosed", "noticeCenterSyncBtn",
    "noticeModalStatePill", "noticeModalDesc", "noticeModalAge",
    "noticeModalSubjectWrap", "noticeModalCloseNoticeBtn", "noticeModalCloseNotifyBtn"
  ]) {
    assert.ok(html.includes(`id="${id}"`), `web/index.html must include #${id}`);
    assert.ok(builtIndex.includes(`id="${id}"`), `built index.html must include #${id}`);
  }

  for (const sym of [
    "describeNoticeType", "formatNoticeAge", "findLatestNoticeLogForClient",
    "getNoticeCenterItems", "openNoticeCenterModal", "renderNoticeCenterModal",
    "closeNoticeLogEntry", "sendNoticeClosedWhatsApp", "copyTextSafe"
  ]) {
    assert.ok(trackerJs.includes(sym), `tracker-and-sync.js must define ${sym}`);
  }

  assert.match(appSyncSrc, /function readNoticeLog_\(/, "APPS_SCRIPT_AppSync.gs must read Notice_Log in doGet");
  assert.match(appSyncSrc, /noticeLog:\s*noticeLog/, "doGet must return noticeLog array");
  assert.match(appSyncSrc, /Closed_At/, "Notice_Log must track Closed_At timestamp");
  assert.match(appSyncSrc, /data\.logOnly/, "updateNoticeStatus must support closing unmatched Notice_Log entries");
  assert.match(iosMain, /case "copyText":[\s\S]*UIPasteboard\.general\.string/, "iOS MainViewController must bridge copyText to UIPasteboard");

  // v6.3.21: Prevent stale 24h WKWebView JS/CSS cache across iPad IPA updates
  const localSrv = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "LocalAssetServer.swift"), "utf8");
  assert.equal(/max-age=86400/.test(localSrv), false, "LocalAssetServer must never cache local JS/CSS for 24 hours");
  assert.match(localSrv, /no-store, no-cache, must-revalidate/, "LocalAssetServer must send no-store/no-cache for local assets");
  assert.match(iosMain, /WKWebsiteDataTypeDiskCache/, "MainViewController must clear HTTP disk/memory cache on IPA build upgrade");
  assert.match(html, /tracker-and-sync\.js\?v=6\.6\.6/, "index.html must cache-bust tracker-and-sync.js with current version");
  assert.match(html, /meta name="theme-color" content="#12265C"/, "index.html must declare #12265C theme-color matching opening splash blue");
  const cssSrc = fs.readFileSync(path.join(ROOT, "web", "css", "design-system.css"), "utf8");
  assert.match(cssSrc, /--brand-navy:\s*#12265C/, "design-system.css must define unified #12265C brand navy theme");

  // v6.3.22 + v6.3.23 full-app audit regressions
  const scannerSrc = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_GmailNoticeScanner.gs"), "utf8");
  const etsySrc = fs.readFileSync(path.join(ROOT, "web", "js", "etsy-parser.js"), "utf8");
  const portalSrc = fs.readFileSync(path.join(ROOT, "web", "js", "portal-module.js"), "utf8");
  assert.match(scannerSrc, /payload\.syncSecret\s*=\s*CLOUDGST_SYNC_SECRET/, "Gmail scanner must send syncSecret matching AppSync.gs");
  assert.match(scannerSrc, /arr\.slice\(-350\)/, "Gmail scanner processed IDs cap must stay safely below 9 KB PropertiesService limit");
  assert.match(appSyncSrc, /data\.secret\s*!==\s*undefined/, "AppSync.gs must accept legacy secret field alongside syncSecret");
  assert.match(appSyncSrc, /if\s*\(data\.logOnly\s*&&\s*\(wantMsgId\s*\|\|\s*wantLogRow\s*>=\s*2\)\)\s*break;/, "Closing a client must close all open Notice_Log rows for that client");
  assert.match(appSyncSrc, /data\.explicitNoticeEdit\s*===\s*true/, "Stale client updates must not overwrite a newly arrived active notice on the Sheet");
  assert.match(trackerJs, /keepalive:\s*true/, "Notice status Sheet sync must use keepalive so switching to WhatsApp never aborts it");
  assert.match(etsySrc, /openedBlank\s*&&\s*openedBlank\s*!==\s*window/, "openEtsyMasterCurrentMonth must never write to window itself on Android WebView");
  assert.match(portalSrc, /cmd:\s*"copyText"/, "gpCopyText must bridge to iOS native UIPasteboard");
});

test("v6.3.25 audit & Fast Smart Sync regressions: zero hardcoded PII, delete-reset fix, XSS cgEsc, offline .json download, WinAnsi PDF, encrypted localStorage passwords, fast login sync", () => {
  const html = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const initData = fs.readFileSync(path.join(WEB_DIR, "js", "initial-data.js"), "utf8");
  const trackerJs = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");
  const feeJs = fs.readFileSync(path.join(WEB_DIR, "js", "fee-module.js"), "utf8");
  const jsonJs = fs.readFileSync(path.join(WEB_DIR, "js", "json-generator.js"), "utf8");
  const masterJs = fs.readFileSync(path.join(WEB_DIR, "js", "master-etsy.js"), "utf8");
  const portalJs = fs.readFileSync(path.join(WEB_DIR, "js", "portal-module.js"), "utf8");
  const pdfJs = fs.readFileSync(path.join(WEB_DIR, "js", "jna-pdf.js"), "utf8");

  // 1. Delete-reset bug fixed: no hardcoded >= 78 reset guard
  assert.doesNotMatch(trackerJs, /parsed\.length\s*>=\s*78/, "loadClients must never reset localStorage when client count drops below 78");
  assert.match(trackerJs, /CLIENTS_INIT_KEY/, "loadClients/saveClients must track explicit initialization");

  // 2. Zero hardcoded client PII / contacts / Drive folder links in public frontend
  assert.match(initData, /const INITIAL_CLIENTS = \[\];/, "INITIAL_CLIENTS must be empty (no hardcoded client PII)");
  assert.match(initData, /const KNOWN_CLIENT_FOLDERS = \{\};/, "KNOWN_CLIENT_FOLDERS must be empty (no hardcoded Drive links)");
  assert.doesNotMatch(trackerJs, /CURRENT_ACTIVE_CLIENTS_FOLDER_ID/, "tracker-and-sync.js must not hardcode a private Drive folder ID");
  assert.doesNotMatch(trackerJs, /9335601360|8887777030/, "tracker-and-sync.js must not hardcode personal phone numbers");
  assert.doesNotMatch(html, /09GGLPA9149F1Z2/, "index.html must not contain real client GSTINs");

  // 3. Static #totalCount fixed to 0
  assert.match(html, /id="totalCount"[^>]*>0</, "#totalCount must default to 0, not static 77");

  // 4. Offline GSTR-1 .json download button present & wired
  assert.match(html, /id="downloadGstr1JsonBtn"/, "index.html must include offline #downloadGstr1JsonBtn");
  assert.match(jsonJs, /getElementById\("downloadGstr1JsonBtn"\)/, "json-generator.js must wire offline #downloadGstr1JsonBtn");
  assert.match(jsonJs, /URL\.createObjectURL/, "offline download must support Web Blob download");

  // 5. XSS escaping helper cgEsc defined and used across all dynamic innerHTML modules
  assert.match(trackerJs, /function cgEsc\(/, "tracker-and-sync.js must define cgEsc");
  assert.match(feeJs, /cgEsc\(/, "fee-module.js must escape dynamic fields with cgEsc");
  assert.match(jsonJs, /cgEsc\(/, "json-generator.js must escape dynamic fields with cgEsc");
  assert.match(masterJs, /cgEsc\(/, "master-etsy.js must escape dynamic fields with cgEsc");

  // 6. jna-pdf.js uses single-byte WinAnsi/Latin-1 encoding matching /WinAnsiEncoding (exact xref byte offsets!)
  assert.doesNotMatch(pdfJs, /new TextEncoder\(\)\.encode\(s\)/, "jna-pdf.js build() must not use UTF-8 TextEncoder for WinAnsi streams");
  const vm = require("vm");
  const sandbox = { window: {}, Blob: class FakeBlob { constructor(parts) { this.buf = Buffer.concat(parts.map(p => Buffer.from(p))); } } };
  vm.runInNewContext(pdfJs + "\nwindow.__JnaPdf = JnaPdf;", sandbox);
  const doc = new sandbox.window.__JnaPdf();
  doc.text(50, 700, "Fee ₹1,500 — Paid • J&A © 2026", 12);
  const bytes = doc.build();
  const pdfText = Buffer.from(bytes).toString("latin1");
  assert.ok(pdfText.startsWith("%PDF-1.4\n"), "Generated PDF must start with %PDF-1.4");
  const xrefIdx = pdfText.indexOf("\nxref\n");
  assert.ok(xrefIdx > 0, "Generated PDF must contain xref table");
  const startXrefMatch = pdfText.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(startXrefMatch, "Generated PDF must contain startxref");
  assert.equal(Number(startXrefMatch[1]), xrefIdx + 1, "startxref byte offset must match exact byte position of xref");

  // 7. Portal passwords encrypted at rest (enc:v1: / enc:d1:) — never downgraded to plaintext on unlock
  assert.match(trackerJs, /enc:d1:/, "tracker-and-sync.js must support non-extractable IndexedDB enc:d1: fallback");
  assert.match(trackerJs, /encryptAllClientPasswordsAtRest/, "unlockVault and sync must encrypt client passwords at rest");
  assert.match(portalJs, /enc:d1:/, "portal-module.js gpResolvePassword must decrypt both enc:v1: and enc:d1:");
  assert.doesNotMatch(portalJs, /c\._ref\.password\s*=\s*r\.pw/, "portal-module.js must not overwrite encrypted password with plaintext");

  // 8. Fast Smart Sync (instant post-sync login)
  assert.match(trackerJs, /LAST_SYNC_VER_KEY/, "tracker-and-sync.js must persist server dataVer for notModified fast sync");
  assert.match(trackerJs, /data\.notModified\s*===\s*true/, "syncFromGoogleSheet must short-circuit on server notModified");
  assert.match(trackerJs, /ageMs\s*<\s*180000/, "background sync must skip full pull during 3-minute cooldown");
  assert.match(masterJs, /ROV_AUTO_INTERVAL_MS\s*=\s*6\s*\*\s*60\s*\*\s*60\s*\*\s*1000/, "auto ROV pull must be throttled to >=6 hours");
  assert.match(masterJs, /180000/, "periodic background poll must use 3-minute interval");
});

test("Queue removed; standalone Dynamic UPI QR Fee Bill PDF still works", () => {
  const html = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const builtHtml = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "app", "index.html"), "utf8");
  const feeJs = fs.readFileSync(path.join(WEB_DIR, "js", "fee-module.js"), "utf8");
  const pdfJs = fs.readFileSync(path.join(WEB_DIR, "js", "jna-pdf.js"), "utf8");

  for (const page of [html, builtHtml]) assert.doesNotMatch(page, /waQueue|wa-queue|WA Queue/i);
  for (const id of [
    "toggleUpiSettingsBtn", "upiSettingsPanel", "upiIdInput",
    "upiPayeeNameInput", "upiQrLivePreview", "saveUpiConfigBtn"
  ]) {
    assert.ok(html.includes(`id="${id}"`), `web/index.html must include #${id}`);
    assert.ok(builtHtml.includes(`id="${id}"`), `built index.html must include #${id}`);
  }
  assert.match(feeJs, /openClientFeeBillQrPdf/, "fee-module.js must define openClientFeeBillQrPdf");
  assert.match(feeJs, /fee-bill-qr-btn/, "Fee table rows must include Bill+QR button");

  // 2. Verify ISO/IEC 18004 QR math, NPCI UPI URI literal @, SVG, and Fee Bill PDF xref accuracy
  const vm = require("vm");
  const sb = {
    window: {},
    Blob: class FakeBlob {
      constructor(parts, o) {
        this.buf = Buffer.concat(parts.map(p => Buffer.from(p)));
        this.type = o && o.type;
      }
    }
  };
  vm.runInNewContext(
    pdfJs + "\nwindow.__rs=_qrRsEncode;window.__mul=_qrGfMul;window.__exp=_QR_GF_EXP;window.__fmt=_qrFormatBitsM;window.__ver=_qrVersionBits;window.__bill=buildFeeBillPdf;",
    sb
  );

  // Reed-Solomon zero-syndrome check
  const sampleData = Uint8Array.from([0x40, 0xd2, 0x75, 0x47, 0x76, 0x17, 0x32, 0x06, 0x27, 0x26, 0x96, 0xc6, 0xc6, 0x96, 0x70, 0xec]);
  const ec = sb.window.__rs(sampleData, 10);
  const full = Uint8Array.from([...sampleData, ...ec]);
  for (let root = 0; root < 10; root++) {
    const x = sb.window.__exp[root];
    let val = 0;
    for (let i = 0; i < full.length; i++) val = sb.window.__mul(val, x) ^ full[i];
    assert.equal(val, 0, `RS syndrome at root ${root} must be 0`);
  }

  // ISO Table C.1 Format Info (Level M) & Table D.1 Version Info (V7..V10)
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(m => sb.window.__fmt(m)), [0x5412, 0x5125, 0x5E7C, 0x5B4B, 0x45F9, 0x40CE, 0x4F97, 0x4AA0]);
  assert.deepEqual([7, 8, 9, 10].map(v => sb.window.__ver(v)), [0x07C94, 0x085BC, 0x09A99, 0x0A4D3]);

  // NPCI UPI URI keeps literal @ in pa= and locks exact 2-decimal amount
  const uri = sb.window.buildUpiUri({ upiId: "adwik@okicici", payeeName: "J&A Tax Consultancy", amount: 1500, note: "GST Fee Rahul" });
  assert.ok(uri.startsWith("upi://pay?pa=adwik@okicici&"), "UPI URI must preserve literal @ in pa=");
  assert.ok(uri.includes("&am=1500.00&cu=INR"), "UPI URI must lock exact amount in INR");

  // SVG preview & Dynamic UPI QR Fee Bill PDF generation
  const svg = sb.window.renderQrSvg(uri, 150);
  assert.ok(svg.startsWith("<svg ") && svg.includes("<path d="), "renderQrSvg must return valid crisp SVG");

  const billPdf = sb.window.__bill({
    client: "RAHUL SHARMA", firm: "RAHUL EXPORTS", gstin: "09ABCDE1234F1Z5", mobile: "9876543210",
    ptDate: "31-Dec-2025", amount: 1500, billDate: "27-Nov-2026", billNo: "JNA-1-1234",
    upiId: "adwik@okicici", payeeName: "JAISWAL & ASSOCIATES",
    rows: [["6-Month Nil Package", "Rs. 1,200"], ["Active Sale Month (1 Mon)", "Rs. 300"]]
  });
  const txt = billPdf.buf.toString("latin1");
  assert.ok(txt.includes("SCAN & PAY INSTANTLY VIA UPI"), "Fee Bill PDF must include UPI QR payment section");
  const xrefIdx = txt.indexOf("\nxref\n");
  const startXref = Number(txt.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(startXref, xrefIdx + 1, "Fee Bill PDF startxref must match exact byte position of xref");
});

test("v6.3.31 Client Page 'W ROV' (Without ROV) independent filter layers on top of ANY active filter", () => {
  const html = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  const builtHtml = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "app", "index.html"), "utf8");
  const tracker = fs.readFileSync(path.join(ROOT, "web", "js", "tracker-and-sync.js"), "utf8");

  assert.match(html, /id="filterWithoutRovBtn"/);
  assert.match(html, /W ROV/);
  assert.match(html, /id="quickWithoutRovCount"/);
  assert.match(builtHtml, /id="filterWithoutRovBtn"/);
  assert.match(tracker, /let excludeRovFilter = false;/);
  assert.match(tracker, /if \(excludeRovFilter && Number\(c\.rov \|\| 0\) > 0\) return false;/);
  assert.match(tracker, /filterWithoutRovBtn\.addEventListener\("click"/);
});

test("v6.3.34 History quick-jump chips + 'Clear Old Month in Sheet' feature removed", () => {
  const html = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
  const portal = fs.readFileSync(path.join(ROOT, "web", "js", "portal-module.js"), "utf8");
  const builtHtml = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "app", "index.html"), "utf8");
  const gs = fs.readFileSync(path.join(ROOT, "APPS_SCRIPT_AppSync.gs"), "utf8");

  // History quick-jump chips UI present (row + container + delegated click handler)
  assert.match(html, /id="gpHistoryRow"/);
  assert.match(html, /id="gpHistoryChips"/);
  assert.match(builtHtml, /id="gpHistoryRow"/);
  assert.match(builtHtml, /id="gpHistoryChips"/);
  assert.match(portal, /function gpRenderHistoryChips\(\)/);
  assert.match(portal, /function gpSelectHistoryPeriod\(/);
  assert.match(portal, /document\.getElementById\("gpHistoryChips"\)\?\.addEventListener\("click"/);
  assert.match(portal, /gpRenderHistoryChips\(\);/);
  assert.match(portal, /data-gp-hist=/);

  // Clear Old Month feature fully removed (button, handler, Apps Script action)
  assert.doesNotMatch(html, /gpClearSheetMonthBtn/);
  assert.doesNotMatch(builtHtml, /gpClearSheetMonthBtn/);
  assert.doesNotMatch(portal, /gpClearOldMonthInSheet/);
  assert.doesNotMatch(portal, /gpClearSheetMonthBtn/);
  assert.doesNotMatch(portal, /clearPortalDataForNewMonth/);
  assert.doesNotMatch(gs, /clearPortalDataForNewMonth/);
  assert.doesNotMatch(gs, /portalUpdatedAt'\)\.clearContent/);
});

test("v6.3.35 iOS crash guards: camera/photo/local-network usage descriptions + LocalAssetServer port persisted", () => {
  const plist = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "Info.plist"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "ios", "CloudGST", "LocalAssetServer.swift"), "utf8");
  const proj = fs.readFileSync(path.join(ROOT, "ios", "project.yml"), "utf8");
  const wf = fs.readFileSync(path.join(ROOT, ".github", "workflows", "ios.yml"), "utf8");

  assert.match(plist, /NSCameraUsageDescription/);
  assert.match(plist, /NSPhotoLibraryUsageDescription/);
  assert.match(plist, /NSPhotoLibraryAddUsageDescription/);
  assert.match(plist, /NSLocalNetworkUsageDescription/);
  assert.match(server, /CloudGST\.LocalAssetServer\.Port/);
  assert.match(server, /persistBoundPort/);
  assert.match(proj, /MARKETING_VERSION:\s*"6\.6\.12"/);
  assert.match(proj, /CURRENT_PROJECT_VERSION:\s*"221"/);
  assert.match(wf, /RELEASE_TAG:\s*ios-v6\.6\.12/);
});

test("v6.3.35 hotfix: gpHistoryKeySort orders chips by calendar year (Indian Apr–Mar FY)", () => {
  const src = fs.readFileSync(path.join(ROOT, "web", "js", "portal-module.js"), "utf8");
  const grab = (name) => {
    const m = src.match(new RegExp("function " + name + "\\([^)]*\\) \\{"));
    assert.ok(m, name + " must exist");
    const i = m.index;
    let depth = 0;
    for (let j = src.indexOf("{", i); j < src.length; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") { depth--; if (!depth) return src.slice(i, j + 1); }
    }
    assert.fail(name + " unbalanced");
  };
  const GP_MONTH_SHORT = src.match(/const GP_MONTH_SHORT = [^;]+;/)[0];
  const code = [GP_MONTH_SHORT, grab("gpNormPeriodKey"), grab("gpHistoryKeySort"), grab("gpHistoryLabel"), `
    const keys = ["2025-26 / 04","2025-26 / 12","2025-26 / 01","2025-26 / 03","2026-27 / 04"];
    const sorted = [...keys].sort((a,b) => gpHistoryKeySort(b) - gpHistoryKeySort(a));
    "sorted=" + sorted.join("|");
  `].join("\n");
  const vm = require("node:vm");
  const out = vm.runInNewContext(code);
  assert.equal(out, "sorted=2026-27 / 04|2025-26 / 03|2025-26 / 01|2025-26 / 12|2025-26 / 04");
  // Jan–Mar of a FY must rank newer than Dec of the same FY (calendar-year mapping, like gpHistoryLabel)
  assert.ok(true);
});

/* ----------------------------- TCS taxPeriod filter (history month-wise fix) ----------------------------- */
test("gstr2b-parser: gpTcsTaxPeriodToFp handles mmYYYY, separators, yyyy-mm and month names", () => {
  const { gpTcsTaxPeriodToFp } = gstr2bParser;
  assert.equal(gpTcsTaxPeriodToFp("102026"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("032027"), "032027");
  assert.equal(gpTcsTaxPeriodToFp("10/2026"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("10-2026"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("2026-10"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("2026/03"), "032026");
  assert.equal(gpTcsTaxPeriodToFp("October 2026"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("Oct-26"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("31 Oct, 2026"), "102026");
  assert.equal(gpTcsTaxPeriodToFp("NOV 2026"), "112026");
  assert.equal(gpTcsTaxPeriodToFp("March-2027"), "032027");
  assert.equal(gpTcsTaxPeriodToFp(""), "");
  assert.equal(gpTcsTaxPeriodToFp(""), "");
  assert.equal(gpTcsTaxPeriodToFp(null), "");
  assert.equal(gpTcsTaxPeriodToFp("132026"), "");
  assert.equal(gpTcsTaxPeriodToFp("Total"), "");
});

test("gstr2b-parser: gpFilterTcsRowsByPeriod fail-closed — unverified-period rows par poora result khaali (galat month kabhi save nahi)", () => {
  const { gpFilterTcsRowsByPeriod } = gstr2bParser;
  const mk = (taxPeriod) => ({ ecoGstin: "29AABCU9603R1ZM", taxPeriod, grossTaxableAmount: 100 });
  const rows = [mk("092026"), mk("112026"), mk("October 2026"), mk("Unknown"), mk(""), mk("112026")];
  const out = gpFilterTcsRowsByPeriod(rows, "112026");
  // "Unknown" + "" unverified hain → fail-closed: rows poora khaali (caller failure maane)
  assert.equal(out.rows.length, 0);
  assert.equal(out.kept, 0);
  assert.equal(out.dropped, 2);      // 092026 + October 2026
  assert.equal(out.unverified, 2);   // "Unknown" + ""
  assert.equal(out.mismatchAll, false); // unverified case mismatchAll nahi
  // Sab rows parseable + requested month ke hon to normal keep
  const clean = gpFilterTcsRowsByPeriod([mk("112026"), mk("Nov 2026"), mk("11/2026")], "112026");
  assert.equal(clean.rows.length, 3);
  assert.equal(clean.kept, 3);
  assert.equal(clean.unverified, 0);
});

test("gstr2b-parser: gpFilterTcsRowsByPeriod flags mismatchAll when everything belongs to other periods", () => {
  const { gpFilterTcsRowsByPeriod } = gstr2bParser;
  const rows = [{ taxPeriod: "092026" }, { taxPeriod: "082026" }];
  const out = gpFilterTcsRowsByPeriod(rows, "112026");
  assert.equal(out.rows.length, 0);
  assert.equal(out.dropped, 2);
  assert.equal(out.mismatchAll, true);
  // Sirf unparseable period wali rows → unverified count, fail-closed empty (pehle "keep all" hota tha)
  const keepAll = gpFilterTcsRowsByPeriod([{ taxPeriod: "" }], "112026");
  assert.equal(keepAll.rows.length, 0);
  assert.equal(keepAll.unverified, 1);
  assert.equal(keepAll.mismatchAll, false);
  // want hi missing ho to bhi fail-closed (sab rows unverified)
  const noWant = gpFilterTcsRowsByPeriod([{ taxPeriod: "112026" }, { taxPeriod: "" }], "");
  assert.equal(noWant.rows.length, 0);
  assert.equal(noWant.unverified, 2);
  assert.equal(noWant.want, "");
});

test("gstr2b-parser: gpTcsFindPeriodInCells/gpTcsFindPeriodInText — row se period detect (cells vs free text)", () => {
  const { gpTcsFindPeriodInCells, gpTcsFindPeriodInText } = gstr2bParser;
  assert.equal(gpTcsFindPeriodInCells(["29AABCU9603R1ZM", "Operator", "112026", "100"]), "112026");
  assert.equal(gpTcsFindPeriodInCells(["29AABCU9603R1ZM", "Operator", "100"]), ""); // koi period nahi
  assert.equal(gpTcsFindPeriodInText("Summary page for Nov 2026 — 2 rows"), "Nov 2026");
  assert.equal(gpTcsFindPeriodInText("some random chunk 100 200"), ""); // free-form chunk period NAHI
});

test("gstr2b-parser: FY-wide table rows are cut down to the requested month (identical-ecom regression)", () => {
  const { gpFilterTcsRowsByPeriod } = gstr2bParser;
  const rows = [];
  ["042026", "052026", "062026", "072026", "082026", "092026", "102026"].forEach(p => {
    rows.push({ ecoGstin: "29AABCU9603R1ZM", taxPeriod: p, grossTaxableAmount: 1000, tcsIgst: 10, tcsCgst: 0, tcsSgst: 0 });
    rows.push({ ecoGstin: "07AAACD1234A1Z5", taxPeriod: p, grossTaxableAmount: 500, tcsIgst: 0, tcsCgst: 5, tcsSgst: 5 });
  });
  const out = gpFilterTcsRowsByPeriod(rows, "102026");
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[0].grossTaxableAmount, 1000);
  assert.equal(out.dropped, 12);
  assert.equal(out.mismatchAll, false);
});

test("reg-scan: PAN/Aadhaar on-device parser — splitName / formatAadhaar / normGender", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  assert.deepEqual(scan.splitName("SHUBHAM KUMAR VERMA"), { first: "SHUBHAM", middle: "KUMAR", last: "VERMA" });
  assert.deepEqual(scan.splitName("SHUBHAM VERMA"), { first: "SHUBHAM", middle: "", last: "VERMA" });
  assert.deepEqual(scan.splitName("SHUBHAM"), { first: "SHUBHAM", middle: "", last: "" });
  assert.deepEqual(scan.splitName("SHRI RAJESH KUMAR VERMA"), { first: "SHRI", middle: "RAJESH KUMAR", last: "VERMA" });
  assert.equal(scan.formatAadhaar("123456789012"), "1234 5678 9012");
  assert.equal(scan.formatAadhaar("1234 5678 9012"), "1234 5678 9012");
  assert.equal(scan.normGender("M"), "Male");
  assert.equal(scan.normGender("MALE"), "Male");
  assert.equal(scan.normGender("FEMALE"), "Female");
  assert.equal(scan.normGender("महिला"), "Female");
  assert.equal(scan.normGender(""), "");
});

test("reg-scan: findPan — strict match + OCR-confusable repair (O<->0 etc.)", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  assert.equal(scan.findPan("pan no AFZPK4321L done"), "AFZPK4321L");
  // letter-position O misread as 0 -> repair to letter
  assert.equal(scan.findPan("AB0DE1234F"), "ABODE1234F");
  // digit-position misread (letter O in digit zone) -> repair to digit
  assert.equal(scan.findPan("ABCDEI234F".replace("I2", "12")), "ABCDE1234F");
  assert.equal(scan.findPan("no pan here"), "");
});

test("reg-scan: parsePanText — naam, pita ka naam (first/last alag), PAN no, DOB", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "INCOME TAX DEPARTMENT",
    "GOVT. OF INDIA",
    "",
    "SHUBHAM KUMAR VERMA",
    "RAJESH KUMAR VERMA",
    "",
    "DOB: 12/08/1998",
    "AFZPK4321L"
  ].join("\n");
  const out = scan.parsePanText(raw);
  assert.equal(out.panNo, "AFZPK4321L");
  assert.equal(out.dob, "12/08/1998");
  assert.equal(out.panFirst, "SHUBHAM");
  assert.equal(out.panMiddle, "KUMAR");
  assert.equal(out.panLast, "VERMA");
  assert.equal(out.fatherFirst, "RAJESH");
  assert.equal(out.fatherMiddle, "KUMAR");
  assert.equal(out.fatherLast, "VERMA");
});

test("reg-scan: parseAadhaarText — Aadhaar no, gender, DOB, address, PIN, state", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "Government of India",
    "Unique Identification Authority of India",
    "SHUBHAM KUMAR VERMA",
    "Male",
    "12/08/1998",
    "123 MG Road, Hazratganj, Lucknow, Lucknow, Uttar Pradesh - 226001",
    "1234 5678 9012"
  ].join("\n");
  const out = scan.parseAadhaarText(raw);
  assert.equal(out.aadhaarNo, "1234 5678 9012");
  assert.equal(out.gender, "Male");
  assert.equal(out.dob, "12/08/1998");
  assert.equal(out.aadhaarFirst, "SHUBHAM");
  assert.equal(out.aadhaarLast, "VERMA");
  assert.equal(out.pincode, "226001");
  assert.equal(out.state, "Uttar Pradesh");
  assert.ok(!/^12\/08\/1998/.test(out.address), "DOB line must not leak into address");
  assert.ok(/MG Road/.test(out.address));
});

test("reg-scan: parseAadhaarQrXml — UIDAI signed QR XML fields", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const xml = '<PrintLetterBarcodeData uid="123456789012" name="SHUBHAM KUMAR VERMA" gender="M" yob="1998" co="S/O: RAJESH" house="123" street="MG Road" lm="Hazratganj" loc="" vtc="Lucknow" dist="Lucknow" state="Uttar Pradesh" pc="226001"/>';
  const out = scan.parseAadhaarQrXml(xml);
  assert.equal(out.aadhaarNo, "1234 5678 9012");
  assert.equal(out.aadhaarFirst, "SHUBHAM");
  assert.equal(out.aadhaarLast, "VERMA");
  assert.equal(out.gender, "Male");
  assert.equal(out.dob, "01/01/1998");
  assert.equal(out.pincode, "226001");
  assert.equal(out.state, "Uttar Pradesh");
  assert.ok(/MG Road/.test(out.address));
  assert.equal(scan.parseAadhaarQrXml("not xml at all"), null);
});

test("reg-scan: mixed-case PAN name lines are detected (ML Kit may not return ALL-CAPS)", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "INCOME TAX DEPARTMENT",
    "Shubham Kumar Verma",
    "Rajesh Kumar Verma",
    "DOB: 12/08/1998",
    "AFZPK4321L"
  ].join("\n");
  const out = scan.parsePanText(raw);
  assert.equal(out.panFirst, "SHUBHAM");
  assert.equal(out.panLast, "VERMA");
  assert.equal(out.fatherFirst, "RAJESH");
  assert.equal(out.fatherLast, "VERMA");
});

test("reg-scan: PAN name prefers 2+ word lines over single-token OCR junk", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "INCOME TAX DEPARTMENT",
    "GOVT. OF INDIA",
    "ERAS",
    "SHUBHAM KUMAR VERMA",
    "RAJESH KUMAR VERMA",
    "DOB: 12/08/1998",
    "AFZPK4321L"
  ].join("\n");
  const out = scan.parsePanText(raw);
  assert.equal(out.panFirst, "SHUBHAM");
  assert.equal(out.fatherFirst, "RAJESH");
});

test("reg-scan: PAN card with anchors (naam / father / DOB markers) — signature junk ignored", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "INCOME TAX DEPARTMENT",
    "भारत सरकार",
    "Permanent Account Number Card",
    "BEDPJ7366E",
    "नाम / Name",
    "ARE TRA",
    "ADWIK JAISWAL",
    "पिता का नाम / Father's Name",
    "KRISHNA CHAND JAISWAL",
    "जन्म की तारीख /",
    "Date of Birth",
    "19/12/1996",
    "हस्ताक्षर / Signature"
  ].join("\n");
  const out = scan.parsePanText(raw);
  assert.equal(out.panNo, "BEDPJ7366E");
  assert.equal(out.dob, "19/12/1996");
  assert.equal(out.panFirst, "ADWIK");
  assert.equal(out.panMiddle, "");
  assert.equal(out.panLast, "JAISWAL");
  assert.equal(out.fatherFirst, "KRISHNA");
  assert.equal(out.fatherMiddle, "CHAND");
  assert.equal(out.fatherLast, "JAISWAL");
});

test("reg-scan: parsePanQrPayload extracts structured PAN QR fields", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const xml = '<Barcode pan="BEDPJ7366E" name="ADWIK JAISWAL" dob="19/12/1996" fathername="KRISHNA CHAND JAISWAL" />';
  const out = scan.parsePanQrPayload(xml);
  assert.equal(out.panNo, "BEDPJ7366E");
  assert.equal(out.dob, "19/12/1996");
  assert.equal(out.panFirst, "ADWIK");
  assert.equal(out.panLast, "JAISWAL");
  assert.equal(out.fatherFirst, "KRISHNA");
  assert.equal(out.fatherLast, "JAISWAL");
});

test("reg-scan: parsePanQrPayload distrusts stray PAN-like strings in signed blobs (no marker)", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  // 2 PAN-pattern substrings in a long signed blob, no markers -> panNo must NOT be trusted
  const blob = ('A/Z000000000=BEDPJ7366E.' + 'x'.repeat(120) + '.OZSQO0000O.' + 'y'.repeat(80));
  const out = scan.parsePanQrPayload(blob);
  assert.equal(out, null);
});

test("reg-scan: parsePanQrPayload trusts compact payload with a single PAN", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const out = scan.parsePanQrPayload("BEDPJ7366E");
  assert.equal(out.panNo, "BEDPJ7366E");
  assert.equal(out.panAmbiguous, false);
});

test("reg-scan: parseAadhaarText — DOB marker line wins over earlier Issue Date line", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "Issue Date: 13/04/2013",
    "अद्विक जायसवाल",
    "Adwik Jaiswal",
    "जन्म तिथि / DOB : 19/12/1996",
    "पुरुष / Male",
    "4403 0457 9105",
    "मेरा आधार, मेरी पहचान"
  ].join("\n");
  const out = scan.parseAadhaarText(raw);
  assert.equal(out.dob, "19/12/1996", "DOB must come from the DOB/जन्म तिथि line, not the Issue Date line");
  assert.equal(out.aadhaarNo, "4403 0457 9105");
  assert.equal(out.aadhaarFirst, "ADWIK");
  assert.equal(out.aadhaarLast, "JAISWAL");
  assert.equal(out.gender, "Male");
});

test("reg-scan: parseAadhaarText — DOB falls back to non-Issue date when no marker exists", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "Government of India",
    "Issue Date: 13/04/2013",
    "SHUBHAM KUMAR VERMA",
    "Male",
    "12/08/1998",
    "1234 5678 9012"
  ].join("\n");
  const out = scan.parseAadhaarText(raw);
  assert.equal(out.dob, "12/08/1998", "Issue Date line must be excluded when no DOB marker is present");
});

test("reg-scan: parseAadhaarBackText — back side address/PIN/state/district, UIDAI junk filtered", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "Address: Adwik Jaiswal",
    "S/O Krishna Chand Jaiswal",
    "230, Naya Sarai, Near Bnn Chauraha",
    "Aliganj, Lucknow",
    "Uttar Pradesh - 226024",
    "Unique Identification Authority of India",
    "Toll Free 1947 | www.uidai.gov.in"
  ].join("\n");
  const out = scan.parseAadhaarBackText(raw);
  assert.equal(out.pincode, "226024");
  assert.equal(out.state, "Uttar Pradesh");
  assert.equal(out.district, "Lucknow");
  assert.ok(/Krishna Chand Jaiswal/.test(out.address));
  assert.ok(!/uidai|1947|Identification/i.test(out.address), "UIDAI footer must not leak into address");
});

test("reg-scan: parseAadhaarBackText — 12-digit Aadhaar number is never picked as PIN", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "Address: SHUBHAM KUMAR VERMA",
    "12, MG Road, Lucknow",
    "Uttar Pradesh - 226001",
    "1234 5678 9012"
  ].join("\n");
  const out = scan.parseAadhaarBackText(raw);
  assert.equal(out.pincode, "226001");
});

test("reg-scan: parseAadhaarBackText — Vision-style merged line (address + footer ek hi line)", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = 'Address: C/O Krishna Chand Jaiswal, G T ROAD, THANE KE BAGAL, NEAR INDUSIND BANK, GOPIGANJ, Gopi Ganj, Sant Ravidas Nagar, Uttar Pradesh, 221303 1947 help@uidai.gov.in www.uidai.gov.in';
  const out = scan.parseAadhaarBackText(raw);
  assert.equal(out.pincode, "221303");
  assert.equal(out.state, "Uttar Pradesh");
  assert.equal(out.district, "Sant Ravidas Nagar");
  assert.ok(!/1947|uidai|help@|www\./i.test(out.address), "footer must be truncated, address must survive");
  assert.ok(out.address.trim().endsWith("221303"));
});

test("reg-scan: parseAadhaarBackText — English Address block wins over Hindi block, Print Date dropped", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const raw = [
    "पता: C/O कृष्ण चन्द जायसवाल, जी टी रोड,",
    "गोपी गंज, संत रविदास नगर, उत्तर प्रदेश,",
    "221303",
    "Address: C/O Krishna Chand Jaiswal, G T",
    "ROAD, THANE KE BAGAL, NEAR INDUSIND BANK",
    "Sant Ravidas Nagar, Uttar Pradesh, 221303",
    "Print Date: 06/11/2023",
    "1947 help@uidai.gov.in"
  ].join("\n");
  const out = scan.parseAadhaarBackText(raw);
  assert.equal(out.pincode, "221303");
  assert.equal(out.state, "Uttar Pradesh");
  assert.equal(out.district, "Sant Ravidas Nagar");
  assert.ok(/Krishna Chand Jaiswal/.test(out.address), "english block present");
  assert.ok(!/पता|Krishna Chand.*कृष्ण/.test(out.address) || out.address.indexOf("पता") === -1, "hindi block not duplicated into address");
  assert.ok(!/Print|1947|uidai/i.test(out.address), "print-date/footer not in address");
});

test("reg-scan: parseAadhaarText — Print Date is never used as DOB", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  // Back-side scan se sirf Print Date mile to DOB khali rehna chahiye (galat DOB se behtar)
  const backOnly = [
    "Address: C/O Krishna Chand Jaiswal, G T ROAD",
    "Sant Ravidas Nagar, Uttar Pradesh, 221303",
    "4403 0457 9105",
    "Print Date: 06/11/2023"
  ].join("\n");
  assert.equal(scan.parseAadhaarText(backOnly).dob, "");
  // Issue Date + Print Date dono hon, plain DOB bhi ho (marker nahi) — DOB line hi select honi chahiye
  const mixed = [
    "Issue Date: 13/04/2013",
    "Print Date: 06/11/2023",
    "SHUBHAM KUMAR VERMA",
    "Male",
    "12/08/1998",
    "1234 5678 9012"
  ].join("\n");
  assert.equal(scan.parseAadhaarText(mixed).dob, "12/08/1998");
});

test("reg-scan: classifyAadhaarSide — content-based front/back detection", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const frontText = [
    "Issue Date: 13/04/2013",
    "अद्विक जायसवाल",
    "Adwik Jaiswal",
    "जन्म तिथि / DOB : 19/12/1996",
    "पुरुष / Male",
    "4403 0457 9105"
  ].join("\n");
  const backText = [
    "पता: C/O कृष्ण चन्द जायसवाल, जी टी रोड",
    "Address: C/O Krishna Chand Jaiswal, G T ROAD",
    "Sant Ravidas Nagar, Uttar Pradesh, 221303",
    "Print Date: 06/11/2023",
    "1947 help@uidai.gov.in"
  ].join("\n");
  assert.equal(scan.classifyAadhaarSide(frontText, null), "front");
  assert.equal(scan.classifyAadhaarSide(backText, null), "back");
  const xml = '<PrintLetterBarcodeData uid="123456789012" name="SHUBHAM KUMAR VERMA" gender="M" yob="1998" pc="226001"/>';
  assert.equal(scan.classifyAadhaarSide("", xml), "both");
});

test("reg-scan: assignDualSides — swapped selection order bhi sahi assign ho", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  const frontText = "जन्म तिथि / DOB : 19/12/1996\nपुरुष / Male\n4403 0457 9105";
  const backText = "Address: C/O X\nUttar Pradesh, 221303\nPrint Date: 06/11/2023\n1947 www.uidai.gov.in";
  // user ne BACK pehle select kiya, FRONT baad me — assign ko sahi swap karna chahiye
  const out = scan.assignDualSides([{ text: backText, qr: null }, { text: frontText, qr: null }]);
  const front = out.find(a => a.side === "front");
  const back = out.find(a => a.side === "back");
  assert.equal(front.idx, 1);
  assert.equal(back.idx, 0);
  // dono unknown -> order se front, back
  const out2 = scan.assignDualSides([{ text: "zzz", qr: null }, { text: "yyy", qr: null }]);
  assert.equal(out2.find(a => a.side === "front").idx, 0);
  assert.equal(out2.find(a => a.side === "back").idx, 1);
});

test("reg-scan: assignDualSides — native side hints classification se upar chalte hain", () => {
  const scan = require(path.join(WEB_DIR, "js", "reg-scan.js"));
  // hints reverse order me bhi hon — hint ke hisaab se assign ho
  const out = scan.assignDualSides([
    { text: "zzz", qr: null, side: "back" },
    { text: "yyy", qr: null, side: "front" }
  ]);
  assert.equal(out.find(a => a.side === "front").idx, 1);
  assert.equal(out.find(a => a.side === "back").idx, 0);
  // hint + ek unknown — unknown dusre slot me chala jaye
  const out2 = scan.assignDualSides([
    { text: "जन्म तिथि DOB 19/12/1996", qr: null, side: "back" },   // hint back, content front — hint jeetna chahiye
    { text: "random noise", qr: null }
  ]);
  assert.equal(out2.find(a => a.side === "back").idx, 0);
  assert.equal(out2.find(a => a.side === "front").idx, 1);
});

function loadShareBridge(window) {
  const html = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .find(match => match[1].includes("__iosPushShareMeta"));
  assert.ok(script, "iOS multi-file bridge must be present");
  vm.runInNewContext(script[1], { window, setInterval: () => 1 });
}

test("iOS share batches can reuse slot zero without losing the first file", () => {
  let cleared = 0;
  const native = { clearPendingShare() { cleared++; } };
  const window = { __iosBridgeCache: {}, CloudGSTNative: native };
  loadShareBridge(window);
  for (const [name, data] of [["a.pdf", "YWJj"], ["b.pdf", "ZGVm"]]) {
    window.__iosClearShares();
    window.__iosPushShareMeta(0, name, "application/pdf", 3);
    window.__iosAppendShareChunk(0, data.slice(0, 2));
    window.__iosAppendShareChunk(0, data.slice(2));
  }
  const parser = fs.readFileSync(path.join(WEB_DIR, "js", "share-queue.js"), "utf8");
  const reader = parser.slice(parser.indexOf("function readNativeSharedFiles("), parser.indexOf("let shareWaitTimer"));
  const files = vm.runInNewContext(reader + "\nreadNativeSharedFiles()", { window });
  assert.deepEqual(Array.from(files, f => [f.name, f.b64]), [["a.pdf", "YWJj"], ["b.pdf", "ZGVm"]]);
  assert.equal(cleared, 1);
  assert.equal(native.getPendingShareMeta(), "[]");
});

test("iOS share patch leaves non-iOS upload and fetch methods untouched", () => {
  const native = {
    getPendingShareMeta() {}, getPendingShareChunk() {}, clearPendingShare() {}, phoneFetch2bSlot() {}
  };
  const original = { ...native };
  const window = { CloudGSTNative: native };
  loadShareBridge(window);
  assert.deepEqual(window.CloudGSTNative, original);
  assert.equal(window.__iosPushShareMeta, undefined);
});

test("Client Directory table stays inside PC and iPad viewport without horizontal overflow", () => {
  const indexHtml = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const builtHtml = fs.readFileSync(path.join(ASSETS_APP_DIR, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(WEB_DIR, "css", "design-system.css"), "utf8");
  const tracker = fs.readFileSync(path.join(WEB_DIR, "js", "tracker-and-sync.js"), "utf8");

  for (const html of [indexHtml, builtHtml]) {
    assert.match(html, /id="clientDirectoryTable"/);
    assert.doesNotMatch(html, /min-w-\[290px\]/, "Quick Actions hardcoded 290px min-width pushes table off-screen");
    for (const cls of ["col-sr", "col-client", "col-gstin", "col-ref", "col-due", "col-rov", "col-status", "col-actions"]) {
      assert.match(html, new RegExp(`th class="${cls}\\b`));
    }
  }
  assert.match(tracker, /tr class="client-dir-row\b/);
  for (const cls of ["col-sr", "col-client", "col-gstin", "col-ref", "col-due", "col-rov", "col-status", "col-actions"]) {
    assert.match(tracker, new RegExp(`td class="${cls}\\b`));
  }
  assert.match(css, /#clientDirectoryTable\s*\{\s*table-layout:\s*fixed;/);
  assert.match(css, /@media\s*\(min-width:\s*640px\)\s*and\s*\(max-width:\s*1023px\)/, "iPad portrait grid layout required");
  const phoneIdx = css.search(/@media\s*\(max-width:\s*639px\)/);
  assert.ok(phoneIdx !== -1, "Phone media query required");
  const phoneBlock = css.slice(phoneIdx, phoneIdx + 700);
  assert.match(phoneBlock, /overflow-x:\s*auto/, "Phone client table must scroll sideways (side-scroll restored)");
  assert.match(phoneBlock, /#clientDirectoryTable\s*\{\s*min-width:\s*\d+px/, "Phone client table needs min-width so columns don't cramp into one frame");
  assert.doesNotMatch(phoneBlock, /grid-template-areas/, "Phone must not squeeze rows into stacked card frames");

  // Desktop column percentages must add up to exactly 100%
  const widths = [...css.matchAll(/#clientDirectoryTable \.col-\w+\s*\{\s*width:\s*([\d.]+)%/g)].map(m => Number(m[1]));
  assert.equal(widths.length, 8);
  assert.equal(Math.round(widths.reduce((a, b) => a + b, 0) * 100) / 100, 100);
});

test("Search boxes across all pages are clearly highlighted in light & dark modes", () => {
  const glassCss = fs.readFileSync(path.join(WEB_DIR, "css", "liquid-glass.css"), "utf8");
  const indexHtml = fs.readFileSync(path.join(WEB_DIR, "index.html"), "utf8");
  const builtGlass = fs.readFileSync(path.join(ASSETS_APP_DIR, "css", "liquid-glass.css"), "utf8");

  assert.equal(glassCss, builtGlass, "liquid-glass.css must stay synced with android assets");
  for (const id of [
    "#searchInput",
    "#feeSearchInput",
    "#jsonClientSearchInput",
    "#gpSearchInp",
    "#gpB2bSearchInp",
    "#shareInboxSearchInp",
    "#masterClientSearchInput"
  ]) {
    assert.ok(glassCss.includes(id), `missing spotlight rule for ${id}`);
  }
  assert.match(glassCss, /\.cg-search-icon\s*\{/);
  assert.match(glassCss, /\.cg-search-icon-amber\s*\{/);
  // Balanced braces in liquid-glass.css
  const opens = (glassCss.match(/\{/g) || []).length;
  const closes = (glassCss.match(/\}/g) || []).length;
  assert.equal(opens, closes, "liquid-glass.css braces must be balanced");
  // No duplicate emoji inside search placeholders that already have inline SVG icons
  assert.doesNotMatch(indexHtml, /id="jsonClientSearchInput"[^>]*placeholder="🔍/);
  assert.doesNotMatch(indexHtml, /id="masterClientSearchInput"[^>]*placeholder="🔍/);
  assert.equal((indexHtml.match(/class="cg-search-icon\b/g) || []).length, 6);
});
