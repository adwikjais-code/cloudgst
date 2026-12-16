const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const stylesheets = [
  'web/css/liquid-glass.css',
  'android/app/src/main/assets/app/css/liquid-glass.css',
];

test('Client action menus measure and correct their rendered viewport placement', () => {
  const actionCode = fs.readFileSync(path.join(root, 'web/js/etsy-parser.js'), 'utf8');
  const menuNames = ['openFilesMenu', 'openContactMenu', 'openWaMenu'];
  for (const name of menuNames) {
    const start = actionCode.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name}`);
    const body = actionCode.slice(start, start + 3200);
    assert.match(body, /menu\.className\s*=\s*["']fixed\b/, `${name}: keep the action menu viewport-fixed`);
    assert.match(body, /anchorBtn\.getBoundingClientRect\(\)/, `${name}: place from the tapped control`);
    assert.match(body, /fixMenuToViewport\(/, `${name}: correct for the rendered viewport offset`);
  }

  const helper = actionCode.slice(actionCode.indexOf('function fixMenuToViewport('), actionCode.indexOf('function openFilesMenu('));
  assert.match(helper, /getBoundingClientRect\(\)/);
  assert.match(helper, /wantLeft - r\.left/);
  assert.match(helper, /wantTop - r\.top/);
  assert.doesNotMatch(actionCode, /cgPlacePopover|popover-position\.js/);
});

test('Liquid Glass styles do not make the body a containing block for fixed menus', () => {
  for (const relativePath of stylesheets) {
    const css = fs.readFileSync(path.join(root, relativePath), 'utf8');
    assert.match(css, /html,\s*body,\s*body\.bg-slate-50[\s\S]*?\{[^}]*-webkit-backdrop-filter\s*:\s*none\s*!important/i,
      `${relativePath}: keep the root canvas free of Liquid Glass backdrop filters`);
    assert.match(css, /html,\s*body,\s*body\.bg-slate-50[\s\S]*?\{[^}]*backdrop-filter\s*:\s*none\s*!important/i,
      `${relativePath}: keep the root canvas free of Liquid Glass backdrop filters`);
    assert.match(css, /\.bg-white,\s*\.bg-slate-50,\s*\.bg-slate-100,\s*details\s*\{[^}]*backdrop-filter\s*:\s*none/i,
      `${relativePath}: avoid blurred card stacking contexts below overlays`);
    assert.match(css, /\[id\$="Dropdown"\][\s\S]*?background:\s*#ffffff\s*!important/i,
      `${relativePath}: make dropdown surfaces opaque in light theme`);
    assert.match(css, /@media \(prefers-color-scheme:\s*dark\)[\s\S]*?\[id\$="Dropdown"\][\s\S]*?background:\s*#1c2030\s*!important/i,
      `${relativePath}: keep dropdowns opaque in dark theme`);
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
