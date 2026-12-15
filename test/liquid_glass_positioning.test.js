const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const stylesheets = [
  'web/css/liquid-glass.css',
  'android/app/src/main/assets/app/css/liquid-glass.css',
];

test('Client action menus retain the exact fixed-position placement model from CloudGST_30.ipa', () => {
  const actionCode = fs.readFileSync(path.join(root, 'web/js/etsy-parser.js'), 'utf8');
  const legacyTriggers = {
    openFilesMenu: /let left = Math\.min\(Math\.max\(8, rect\.right - mw\), window\.innerWidth - mw - 8\);\s*let top = rect\.bottom \+ 6;\s*if \(top \+ mh > window\.innerHeight - 8\) top = Math\.max\(8, rect\.top - mh - 6\);/,
    openContactMenu: /menu\.style\.left=Math\.min\(Math\.max\(8,rect\.left\),window\.innerWidth-mw-8\)\+"px";\s*menu\.style\.top=\(rect\.bottom\+mh\+8<window\.innerHeight\?rect\.bottom\+5:Math\.max\(8,rect\.top-mh-5\)\)\+"px";/,
    openWaMenu: /let left = Math\.min\(Math\.max\(8, rect\.right - mw\), window\.innerWidth - mw - 8\);\s*let top = rect\.bottom \+ 6;\s*if \(top \+ mh > window\.innerHeight - 8\) top = Math\.max\(8, rect\.top - mh - 6\);/,
  };

  for (const [name, placement] of Object.entries(legacyTriggers)) {
    const start = actionCode.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name}`);
    const body = actionCode.slice(start, start + 2600);
    assert.match(body, /menu\.className\s*=\s*["']fixed\b/, `${name}: match the known-working iOS menu positioning`);
    assert.match(body, /anchorBtn\.getBoundingClientRect\(\)/, `${name}: position from the tapped control`);
    assert.match(body, placement, `${name}: keep the CloudGST_30.ipa viewport placement behavior`);
    assert.doesNotMatch(body, /cgPlacePopover|popover-position\.js/);
  }
});

test('Liquid Glass styles do not make the body a containing block for fixed menus', () => {
  for (const relativePath of stylesheets) {
    const css = fs.readFileSync(path.join(root, relativePath), 'utf8');
    const bodyOverride = css.match(/body\.bg-slate-50\s*\{([^}]*)\}/);
    assert.ok(bodyOverride, `${relativePath}: missing root body override`);
    assert.match(bodyOverride[1], /-webkit-backdrop-filter\s*:\s*none\s*!important/i);
    assert.match(bodyOverride[1], /backdrop-filter\s*:\s*none\s*!important/i);
  }
});

test('Liquid Glass rounded utilities never override fixed menu positioning', () => {
  for (const relativePath of stylesheets) {
    const css = fs.readFileSync(path.join(root, relativePath), 'utf8');
    const roundedUtility = css.match(/\.rounded-2xl\s*,\s*\.rounded-xl\s*,\s*\.rounded-lg\s*\{([^}]*)\}/);
    if (!roundedUtility) continue;
    assert.doesNotMatch(
      roundedUtility[1],
      /(?:^|;)\s*position\s*:/i,
      `${relativePath}: generic rounded classes must not override fixed positioning`,
    );
  }
});
