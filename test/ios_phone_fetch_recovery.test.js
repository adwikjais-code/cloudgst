const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const phoneFetch = fs.readFileSync(path.join(root, 'ios/CloudGST/PhoneFetch.swift'), 'utf8');

test('iOS GSTR-2B inspects successful fetches even when GST Portal MIME headers are nonstandard', () => {
  const driver = phoneFetch.slice(
    phoneFetch.indexOf('private func buildTickScript() -> String {'),
    phoneFetch.indexOf('    // MARK: - Helpers'),
  );
  assert.match(driver, /function arm2b\(\)/);
  assert.match(driver, /if\(r\.status===200\)return r\.clone\(\)\.blob\(\)\.then\(capture\)/);
  assert.match(driver, /function capture\(blob\)/);
  assert.match(driver, /function click2b\(e\)\{arm2b\(\);e\.click\(\)/);
});
