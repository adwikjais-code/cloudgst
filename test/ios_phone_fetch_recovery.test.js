const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const phoneFetch = fs.readFileSync(path.join(root, 'ios/CloudGST/PhoneFetch.swift'), 'utf8');
const portal = fs.readFileSync(path.join(root, 'web/js/portal-module.js'), 'utf8');

test('iOS GSTR-2B arms response capture before clicking the Generate JSON control', () => {
  const driver = phoneFetch.slice(
    phoneFetch.indexOf('private func buildTickScript() -> String {'),
    phoneFetch.indexOf('    // MARK: - Helpers'),
  );
  assert.match(driver, /function arm2b\(\)/);
  assert.match(driver, /responseType==='blob'/);
  assert.match(driver, /responseType==='arraybuffer'/);
  assert.match(driver, /W\.fetch/);
  assert.match(driver, /if\(!W\.__cg2bCaptureOff&&r\.status===200\)return r\.clone\(\)\.blob\(\)\.then\(capture\)/);
  assert.match(driver, /function click2b\(e\)\{arm2b\(\);e\.click\(\)/);
  assert.match(driver, /return click2b\(b\)/, 'the Generate JSON action must arm capture before it is clicked');
});

test('iOS GSTR-2B installs early document-start hooks and avoids File 1 lockout or stalled tick loops', () => {
  assert.match(phoneFetch, /WKUserScript\(source:\s*Self\.earlyCaptureShimScript\(\),\s*injectionTime:\s*\.atDocumentStart,\s*forMainFrameOnly:\s*false\)/);
  assert.match(phoneFetch, /extractDataUrlBytes/);
  assert.match(phoneFetch, /if fetching2b && \(readingBlob \|\| \(downloadDestURL != nil && Date\(\)\.timeIntervalSince/);
  assert.match(phoneFetch, /scheduleTick\(delay:\s*Self\.tickDelay\)\s+return/);

  const driver = phoneFetch.slice(
    phoneFetch.indexOf('private func buildTickScript() -> String {'),
    phoneFetch.indexOf('    // MARK: - Helpers'),
  );
  // Captured inline blob must be checked before file-link heuristics, and W.__cgFile1 must never permanently return DASH.
  assert.doesNotMatch(driver, /if\(W\.__cgFile1\)return O\('DASH'\)/);
  assert.ok(
    driver.indexOf("W.__cgBlobB64&&W.__cgBlobB64.length>=60") < driver.indexOf("var hasGenBtn="),
    "captured inline blob must take priority before clicking file/generate controls"
  );
  assert.match(driver, /if\(!W\.__cG&&hasGenBtn&&!isStrongFile\)return false/);
});

test('iOS phone fetch returns a stage-specific failure before the JS bridge poll expires', () => {
  assert.match(phoneFetch, /hardTimeoutSec: TimeInterval = 165/);
  assert.match(phoneFetch, /twoBTimeoutSec: TimeInterval = 300/);
  assert.match(phoneFetch, /fetching2b \? Self\.twoBTimeoutSec : Self\.hardTimeoutSec/);
  // Wait-step (json/file/download) par slow portal ko600s cap tak chance — uske baad hi fail.
  assert.match(phoneFetch, /twoBMaxWaitSec: TimeInterval = 600/);
  assert.match(phoneFetch, /extend2bWaitDeadline/);
  assert.match(phoneFetch, /tickCap = self\.fetching2b \? \(waitSteps\.contains\(self\.lastStep\) \? 250 : 120\) : 60/);
  assert.match(phoneFetch, /webViewWebContentProcessDidTerminate/);
  // JS poll backstop native ke600s cap se PEECHE (660s) — native hi pehle stage-specific error de.
  assert.match(portal, /660000, is2b \? progress : null/);
});

test('iOS GSTR-2B v2: honest json_wait label, Android-parity file matcher, one-shot refresh', () => {
  const driver = phoneFetch.slice(
    phoneFetch.indexOf('private func buildTickScript() -> String {'),
    phoneFetch.indexOf('    // MARK: - Helpers'),
  );
  // Portal ki asli waiting text par json_wait flip ho (labels parity contract ke saath intact).
  assert.match(driver, /W\.__cgJsonWait=\(W\.__cG&&proc\)\?1:0/, 'json_wait must flip on while portal reports processing');
  // Portal ki asli request-received messages proc me honi chahiye (retry gate ke liye).
  assert.match(driver, /has been received/, 'proc must recognize portal request-received messages');
  // Device-proven simple file matcher pehle, complex heuristic fallback me.
  assert.match(driver, /CLICK HERE TO DOWNLOAD/, 'Android-proven simple file matcher must be tried first');
  // Stuck json wait par ~180s ke baad ek baar page refresh (state fresh, file link mil sake).
  assert.match(phoneFetch, /reloaded2bWait/, 'one-shot page refresh during stuck json wait');
});
