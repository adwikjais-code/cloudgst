// Playwright smoke test. All pages are synthetic, and no network requests leave the browser.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const web = path.join(__dirname, '../web');
const js = name => fs.readFileSync(path.join(web, 'js', name), 'utf8');
const files = ['bill', 'khatauni', 'noc', 'passbook'].map(name => ({
  name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + name)
}));

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 1050 }, hasTouch: true });
    page.setDefaultTimeout(4000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<html><body><button id="regPickDocuments" hidden>Pick</button></body></html>' }));
    await page.goto('https://app.test/');
    await page.evaluate(() => {
      window.clients = [];
      window.CloudGSTNative = { openRegWithFiles: json => { window.sent = JSON.parse(json); } };
    });
    const source = js('etsy-parser.js');
    const inbox = source.slice(source.indexOf('(function initShareInbox()'), source.indexOf('// MULTI-PAGE ROUTER'));
    await page.addScriptTag({ content: inbox });
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.tap('#regPickDocuments')]);
    assert.ok(picker.isMultiple());
    await picker.setFiles(files.slice(0, 2));
    await page.waitForSelector('[data-remove-share="1"]');
    await page.setInputFiles('#shareInboxPicker', files.slice(2));
    await page.waitForSelector('[data-remove-share="3"]');
    await page.tap('#shareInboxRegBtn');
    const batch = await page.evaluate(() => window.sent);
    assert.deepEqual(batch.map(f => f.b64), files.map(f => f.buffer.toString('base64')));
    // iOS may deliver separate batches using index 0 every time, including after the modal opens.
    await page.evaluate(() => { window.__iosBridgeCache = {}; });
    const index = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
    const shim = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m => m[1].includes('__iosPushShareMeta'))[1];
    await page.addScriptTag({ content: shim });
    for (const [i, f] of batch.entries()) {
      await page.evaluate(f => {
        window.__iosClearShares();
        window.__iosPushShareMeta(0, f.name, f.mime, atob(f.b64).length);
        window.__iosAppendShareChunk(0, f.b64);
        window.cloudGstHandleSharedFiles();
      }, f);
      if (i === 0) await page.waitForSelector('[data-remove-share="0"]');
    }
    await page.waitForSelector('[data-remove-share="3"]');
    await page.tap('#shareInboxRegBtn');
    assert.deepEqual(await page.evaluate(() => window.sent), batch);
    await page.goto('https://reg.gst.gov.in/registration/');
    await page.addScriptTag({ path: path.join(web, 'js/reg-scan.js') });
    await page.evaluate(batch => batch.forEach(f => window.__cgRegShareImport(f.name, f.mime, f.b64)), batch);
    const count = () => page.locator('#__cgRSShareBox button[data-act=addto]').count();
    assert.equal(await count(), 4);
    for (const [i, type] of ['light', 'khatauni', 'consent', 'bank'].entries()) {
      await page.locator('#__cgRSShareBox button[data-act=addto]').first().click();
      await page.click(`#__cgRSShareBox [data-act=addtype][data-t=${type}]`);
      await page.waitForFunction(n => document.querySelectorAll('#__cgRSShareBox button[data-act=addto]').length === n, 3 - i);
    }
    const saved = await page.evaluate(() => new Promise(resolve => {
      const db = indexedDB.open('cgRegVault');
      db.onsuccess = () => {
        const req = db.result.transaction('docs').objectStore('docs').getAll();
        req.onsuccess = () => resolve(Object.fromEntries(req.result.map(r => [r.type, r.name])));
      };
    }));
    assert.deepEqual([saved.light, saved.khatauni, saved.consent, saved.bank], files.map(f => f.name));
    await page.setInputFiles('#__cgRSShareFile', files);
    await page.waitForFunction(() => document.querySelectorAll('#__cgRSShareBox button[data-act=addto]').length === 4);
    console.log('Four files sent, separately classified, verified in local storage. Direct multi-picker passed.');
  } finally { await browser.close(); }
})();
