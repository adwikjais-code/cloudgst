const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const stylesheets = [
  'web/css/liquid-glass.css',
  'android/app/src/main/assets/app/css/liquid-glass.css',
];

test('Client action popovers stay fixed when Liquid Glass styles are applied', () => {
  const actionCode = fs.readFileSync(path.join(root, 'web/js/etsy-parser.js'), 'utf8');
  for (const name of ['openFilesMenu', 'openContactMenu', 'openWaMenu']) {
    const start = actionCode.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name}`);
    const menuClass = actionCode.slice(start, start + 1800).match(/menu\.className\s*=\s*["']([^"']+)["']/);
    assert.ok(menuClass, `${name}: expected a styled menu`);
    assert.match(menuClass[1], /(?:^|\s)fixed(?:\s|$)/, `${name}: menu must use fixed positioning`);
    assert.match(menuClass[1], /(?:^|\s)rounded-xl(?:\s|$)/, `${name}: test must cover the rounded class that caused the regression`);
  }

  for (const relativePath of stylesheets) {
    const css = fs.readFileSync(path.join(root, relativePath), 'utf8');
    const roundedUtility = css.match(/\.rounded-2xl\s*,\s*\.rounded-xl\s*,\s*\.rounded-lg\s*\{([^}]*)\}/);
    if (!roundedUtility) continue;
    assert.doesNotMatch(
      roundedUtility[1],
      /(?:^|;)\s*position\s*:/i,
      `${relativePath}: generic rounded classes must not override .fixed/.absolute/.sticky positioning`,
    );
  }
});
