// Synthetic registration page, real file menu/PDF renderer/record storage, stubbed native OCR.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 1050 }, hasTouch: true });
    page.setDefaultTimeout(5000);
    page.on('pageerror', console.error);
    await page.route('**/*', r => r.fulfill({ contentType:'text/html', body:'<body></body>' }));
    await page.goto('https://reg.gst.gov.in/registration/');
    await page.addScriptTag({ path: path.resolve(__dirname,'../web/js/reg-scan.js') });
    assert.equal(await page.locator('#__cgRSPanBtn, #__cgRSAadDualBtn').count(), 0);
    await page.evaluate(() => {
      window.calls = [];
      window.CloudGSTNative = {
        regScanProcess(kind,b64) { window.calls.push({kind,b64}); },
        regScanSave(json) { window.saved = JSON.parse(json); }
      };
      const cv = document.createElement('canvas');
      const pages = ['red','blue'].map(color => {
        cv.width = cv.height = 64;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = color; ctx.fillRect(0,0,64,64);
        const jpeg = Uint8Array.from(atob(cv.toDataURL('image/jpeg').split(',')[1]), c => c.charCodeAt(0));
        return {jpeg,w:64,h:64,wpt:64,hpt:64};
      });
      const pdf = window.CloudGSTRegScan.buildImagePdf(pages);
      window.__cgRegShareImport('aadhaar.pdf','application/pdf', btoa(String.fromCharCode(...pdf)));
      window.__cgRegShareImport('pan.jpg','image/jpeg', btoa(String.fromCharCode(...pages[0].jpeg)));
    });
    const op = name => page.locator(`#__cgDocumentView [data-op="${name}"]`);
    await page.tap('button[data-act=view][data-i="0"]');
    await op('next').tap();
    await page.waitForFunction(() => document.querySelector('#__cgDocumentView [role=status]').textContent.includes('2 / 2'));
    assert.equal(await op('crop').count(),0);
    await op('close').tap();
    const jpg = page.locator('#__cgRSShareBox img');
    const original = await jpg.getAttribute('src');
    await page.tap('button[data-act=view][data-i="1"]');
    await op('crop').tap();
    await op('rotate').tap();
    await op('close').tap();
    assert.equal(await jpg.getAttribute('src'),original);
    await page.tap('button[data-act=addto][data-i="1"]');
    await page.tap('button[data-act=cropdoc]');
    const frame = page.locator('#__cgDocumentView [data-frame]');
    const bounds = await frame.boundingBox();
    const handles = frame.locator('button.corner');
    assert.equal(await handles.count(),4);
    for (const [i,[x,y]] of [[0.11,0.22],[0.93,0.3],[0.87,0.71],[0.18,0.76]].entries()) {
      const b = await handles.nth(i).boundingBox();
      await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
      await page.mouse.down();
      await page.mouse.move(bounds.x+x*bounds.width,bounds.y+y*bounds.height,{steps:4});
      await page.mouse.up();
    }
    await op('review').tap();
    const dims = await frame.locator('canvas').evaluate(c=>[c.width,c.height]);
    assert.ok(dims[0]>dims[1] && dims[0]<64 && dims[1]<40, String(dims));
    await op('apply').tap();
    await page.waitForSelector('#__cgDocumentView',{state:'detached'});
    const cropped = await jpg.getAttribute('src');
    assert.notEqual(cropped,original);
    await page.tap('button[data-act=addto][data-i="1"]'); // collapse reopened type menu
    await page.fill('input[data-cgkey=mobile]','9876543210');
    await page.fill('input[data-cgkey=firmName]','Test & Co');
    const assign = async (i, attr) => {
      await page.click(`button[data-act=addto][data-i="${i}"]`);
      await page.click(`button[data-act=toscan][${attr}]`);
    };
    await assign(0,'data-s=front');
    await assign(0,'data-s=back');
    await assign(1,'data-k=pan');
    const respond = async (n, text) => {
      await page.waitForFunction(n => window.calls.length >= n,n);
      assert.equal(await page.evaluate(() => window.calls.length),n);
      await page.evaluate(text => window.__cgRegScanProcessed(window.calls.at(-1).kind, JSON.stringify({text})),text);
    };
    await respond(1,'GOVERNMENT OF INDIA\nName\nAvinash Kumar\nDOB : 12/08/1998\nMale\n1234 5678 9012');
    await respond(2,'Address: Avinash Kumar, House No. 12, Makrana, Nagaur, Rajasthan - 341505\nUnique Identification Authority of India');
    await respond(3,'INCOME TAX DEPARTMENT\nAVINASH KUMAR\nABCDE1234F');
    await page.waitForFunction(() => document.querySelector('#__cgRSShareBox').textContent.includes('✓ PAN'));
    assert.deepEqual(await page.evaluate(() => window.calls.map(c => c.kind)),['aadhaar','aadhaar','pan']);
    assert.ok(await page.evaluate(() => window.calls[0].b64 !== window.calls[1].b64));
    await page.fill('#__cgRSRecName','Test client');
    await page.click('#__cgRSRecSave');
    const saved = await page.evaluate(() => window.saved.records[0].data);
    assert.equal(await page.evaluate(() => window.calls[2].b64),cropped.split(',')[1]);
    assert.equal(saved.panNo,'ABCDE1234F');
    assert.equal(saved.pincode,'341505');
    assert.equal(saved.aadhaarNo.replace(/\s/g,''),'123456789012');
    await page.click('#__cgRSNewBtn');
    assert.equal(await page.inputValue('input[data-cgkey=mobile]'),'');
    await page.click('.__cgRSRecOpen');
    await page.waitForFunction(() => document.querySelector('#__cgRSShareBox').textContent.includes('✓ Aadhaar Back'));
    assert.equal(await page.inputValue('input[data-cgkey=panNo]'),saved.panNo);
    assert.equal(await page.inputValue('input[data-cgkey=pincode]'),saved.pincode);
    assert.equal(await page.inputValue('input[data-cgkey=mobile]'),'9876543210');
    assert.equal(await page.inputValue('input[data-cgkey=firmName]'),'Test & Co');
    assert.equal(await jpg.getAttribute('src'),cropped);
    await page.evaluate(() => document.body.insertAdjacentHTML('afterbegin','<input id=target>'));
    await page.focus('#target');
    await page.click('button[data-cgkey=firmName]');
    assert.equal(await page.inputValue('#target'),'Test & Co');
    console.log('PDF preview, document crop, mobile and firm passed.');
    console.log('Shared PDF front/back, JPG PAN, queued OCR, saved record and reopen passed.');
  } finally { await browser.close(); }
})();
