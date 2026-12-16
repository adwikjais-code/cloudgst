const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'web/js/tracker-and-sync.js'), 'utf8');

test('fresh Windows/web launch opens password setup after IndexedDB auth restore', () => {
  const restore = source.slice(source.indexOf('async function restoreSecFromIdbOnBoot'), source.indexOf('const isEnc ='));
  assert.match(restore, /finally\s*\{[\s\S]*checkDeviceAndAuthenticate\(\)/);
  assert.match(source, /if \(!hasStrongPw\(\) && !appPin\) \{[\s\S]{0,160}openPwModal\("migrate"\)/);
});

test('first-run setup dialog appears above the protected lock screen', () => {
  assert.match(source, /ov\.style\.zIndex = isChange \? "" : "2147483648"/);
});
