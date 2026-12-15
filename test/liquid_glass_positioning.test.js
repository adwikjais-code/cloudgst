const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const placePopover = require('../web/js/popover-position');

const root = path.resolve(__dirname, '..');
const stylesheets = [
  'web/css/liquid-glass.css',
  'android/app/src/main/assets/app/css/liquid-glass.css',
];

function mockPopover(width, height) {
  return {
    offsetWidth: width,
    offsetHeight: height,
    style: {},
    getBoundingClientRect() { return { width, height }; },
  };
}

test('Client action menus are anchored through the visual-viewport-aware popover helper', () => {
  const actionCode = fs.readFileSync(path.join(root, 'web/js/etsy-parser.js'), 'utf8');
  for (const name of ['openFilesMenu', 'openContactMenu', 'openWaMenu']) {
    const start = actionCode.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `Missing ${name}`);
    const body = actionCode.slice(start, start + 2400);
    assert.match(body, /menu\.className\s*=\s*["']absolute\b/, `${name}: use document-coordinate positioning`);
    assert.match(body, /cgPlacePopover\(menu,\s*anchorBtn/, `${name}: place relative to the tapped button`);
  }
});

test('popover uses visible visual viewport rather than stale iOS innerHeight', () => {
  const popover = mockPopover(200, 180);
  const anchor = { getBoundingClientRect: () => ({ left: 300, right: 380, top: 200, bottom: 240 }) };
  const win = {
    innerWidth: 390,
    innerHeight: 420, // Can be stale in WKWebView/Safari after viewport resizing.
    scrollX: 0,
    scrollY: 0,
    document: { documentElement: { clientWidth: 390, clientHeight: 420 } },
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 390, height: 800 },
  };

  const placed = placePopover(popover, anchor, { align: 'right', gap: 6 }, win);
  assert.equal(placed.side, 'below');
  assert.equal(placed.top, 246);
  assert.equal(popover.style.position, 'absolute');
  assert.equal(popover.style.left, '180px');
  assert.equal(popover.style.top, '246px');
});

test('popover clamps to the visible viewport and flips only when the anchor is near its edge', () => {
  const popover = mockPopover(200, 180);
  const anchor = { getBoundingClientRect: () => ({ left: 240, right: 300, top: 380, bottom: 420 }) };
  const win = {
    innerWidth: 390,
    innerHeight: 500,
    scrollX: 100,
    scrollY: 300,
    document: { documentElement: { clientWidth: 390, clientHeight: 500 } },
    visualViewport: { offsetLeft: 10, offsetTop: 100, width: 300, height: 500 },
  };

  const placed = placePopover(popover, anchor, { align: 'right', gap: 6 }, win);
  assert.equal(placed.side, 'above');
  assert.equal(placed.top, 494);
  assert.ok(placed.left >= 118); // scrollX + visualViewport.offsetLeft + margin
  assert.ok(placed.left + 200 <= 410 - 8);
});

test('Liquid Glass rounded utilities never override menu positioning', () => {
  for (const relativePath of stylesheets) {
    const css = fs.readFileSync(path.join(root, relativePath), 'utf8');
    const roundedUtility = css.match(/\.rounded-2xl\s*,\s*\.rounded-xl\s*,\s*\.rounded-lg\s*\{([^}]*)\}/);
    if (!roundedUtility) continue;
    assert.doesNotMatch(
      roundedUtility[1],
      /(?:^|;)\s*position\s*:/i,
      `${relativePath}: generic rounded classes must preserve popover positioning`,
    );
  }
});
