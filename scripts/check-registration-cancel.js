// Run with node scripts/check-registration-cancel.js after installing Playwright Chromium.
// Synthetic portal only: this must never cancel a real GST application.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function check(browser, legacy) {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, hasTouch: true });
  await page.setContent(`<form onreset="window.resets++">
    <input id="company" value="old"><button type="reset" id="abort" onmousedown="window.early++" ontouchstart="window.early++"><span>Cancel</span></button>
    <button type="button" id="save" onclick="window.saved++">Save</button></form>
    <script>window.early=0;window.resets=0;window.saved=0;</script>`);
  if (legacy) await page.evaluate(() => { HTMLDialogElement.prototype.showModal = undefined; });
  await page.addScriptTag({ path: path.resolve(__dirname, '../web/js/reg-scan.js') });
  await page.fill('#company', 'unsaved');
  await page.tap('#abort span');
  assert.equal(await page.evaluate(() => document.activeElement.id), '__cgCancelNo');
  await page.tap('#__cgCancelNo');
  assert.equal(await page.inputValue('#company'), 'unsaved');
  await page.click('#abort');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.resets), 0);
  assert.equal(await page.evaluate(() => window.early), 0);
  await page.click('#save');
  assert.equal(await page.evaluate(() => window.saved), 1);
  await page.click('#abort span');
  await page.click('#__cgCancelYes');
  assert.equal(await page.evaluate(() => window.resets), 1);
  assert.equal(await page.inputValue('#company'), 'old');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<a id="late" aria-label="Cancel" onclick="window.resets++"><span>×</span></a>'));
  await page.click('#late span');
  await page.click('#__cgCancelNo');
  assert.equal(await page.evaluate(() => window.resets), 1);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    await check(browser, false);
    await check(browser, true);
    console.log('Registration confirmation passed: modal and legacy WebView fallback');
  } finally { await browser.close(); }
})();
