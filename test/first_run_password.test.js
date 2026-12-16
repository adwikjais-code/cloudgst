const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'web/js/tracker-and-sync.js'), 'utf8');

test('fresh launch restores saved auth before choosing first-run setup', () => {
  const restore = source.slice(source.indexOf('async function restoreSecFromIdbOnBoot'), source.indexOf('const isEnc ='));
  assert.match(restore, /finally\s*\{[\s\S]*checkDeviceAndAuthenticate\(\)/);
});

test('first-run and migration hide the unlock layer before displaying password setup', () => {
  assert.match(source, /if \(!hasStrongPw\(\) && !appPin\) \{[\s\S]{0,220}pinLockOverlay.*?classList\.add\("hidden"\)[\s\S]{0,100}openPwModal\("migrate"\)/);
  assert.match(source, /if \(!isChange\) document\.getElementById\("pinLockOverlay"\)\.classList\.add\("hidden"\)/);
  assert.match(source, /if \(!hasStrongPw\(\) && !appPin\) \{[\s\S]{0,220}openPwModal\("migrate"\)/);
});
