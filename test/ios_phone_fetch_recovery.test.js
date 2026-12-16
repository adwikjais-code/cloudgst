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
  assert.match(driver, /function click2b\(e\)\{arm2b\(\);e\.click\(\)/);
  assert.match(driver, /return click2b\(b\)/, 'the Generate JSON action must arm capture before it is clicked');
});

test('iOS phone fetch returns a stage-specific failure before the JS bridge poll expires', () => {
  assert.match(phoneFetch, /hardTimeoutSec: TimeInterval = 165/);
  assert.match(phoneFetch, /twoBTimeoutSec: TimeInterval = 300/);
  assert.match(phoneFetch, /fetching2b \? Self\.twoBTimeoutSec : Self\.hardTimeoutSec/);
  assert.match(phoneFetch, /if self\.ticks >= \(self\.fetching2b \? 120 : 60\)/);
  assert.match(phoneFetch, /webViewWebContentProcessDidTerminate/);
  assert.match(portal, /330000, is2b \? progress : null/);
});
