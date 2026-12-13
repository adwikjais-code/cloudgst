// Synthetic data only: exercise actual compression, IndexedDB and file input handoff.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.route('**/*', r => r.fulfill({contentType:'text/html',body:'<input type="file" id="bankProof">'}));
    await page.goto('https://reg.gst.gov.in/registration/');
    await page.addScriptTag({path:path.resolve(__dirname,'../web/js/reg-scan.js')});
    const sizes = await page.evaluate(async () => {
      const cv = document.createElement('canvas');
      cv.width = 1200; cv.height = 850;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = 'white'; ctx.fillRect(0,0,1200,850);
      ctx.fillStyle = 'black'; ctx.font = '20px sans-serif';
      for (let y=30; y<850; y+=28) ctx.fillText('Sample bank passbook   0123456789   Sample branch   '.repeat(2), 16,y);
      const jpg = cv.toDataURL('image/jpeg',0.99).split(',')[1];
      const png = cv.toDataURL('image/png').split(',')[1];
      const jpeg = Uint8Array.from(atob(jpg), c=>c.charCodeAt(0));
      const sheet = {jpeg,w:1200,h:850,wpt:600,hpt:425};
      const pdf = window.CloudGSTRegScan.buildImagePdf([sheet,sheet]);
      const b64 = await new Promise(resolve => {
        const reader = new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(new Blob([pdf]));
      });
      window.samples = {jpg,png,pdf:b64};
      window.__cgRegShareImport('passbook.jpg','image/jpeg',jpg);
      return [jpeg.length,atob(png).length,pdf.length];
    });
    assert.ok(sizes[0] > 100000 && sizes[2] > 100000);
    const attach = async selector => {
      await page.setInputFiles('#bankProof',[]);
      await page.click(selector);
      await page.waitForFunction(()=>document.querySelector('#bankProof').files.length===1);
      const n = await page.evaluate(()=>document.querySelector('#bankProof').files[0].size);
      assert.ok(n > 0 && n < 100000, String(n));
      return n;
    };
    const bank = '#__cgRSVaultBox [data-act=use][data-t=bank]';
    const direct = await attach('#__cgRSShareBox [data-act=use]');
    await page.click('button[data-act=addto]');
    await page.click('[data-act=addtype][data-t=bank]');
    const jpg = await attach(bank);
    const put = ext => page.evaluate(ext=>window.__cgRegVaultImport('bank','proof.'+ext,ext==='pdf'?'application/pdf':'image/png',window.samples[ext]),ext);
    assert.ok(await put('png'));
    const png = await attach(bank);
    assert.ok(await put('pdf'));
    const pdf = await attach(bank);
    assert.equal(await page.evaluate(async () => {
      const data = await document.querySelector('#bankProof').files[0].arrayBuffer();
      return (await window.CloudGSTRegScan.ensurePdfLib().getDocument({data}).promise).numPages;
    }),2);
    assert.equal(await page.evaluate(async () => {
      const ok = await window.__cgRegVaultImport('bank','broken.pdf','application/pdf',btoa('0'.repeat(100000)));
      return ok;
    }),false);
    assert.equal(await attach(bank),pdf);
    // Simulate an older saved vault entry on reload, without changing the original file.
    await page.evaluate(async () => {
      await window.__cgRegVaultImport('light','bill.png','image/png',window.samples.png);
      const db = await new Promise(resolve => {
        const req = indexedDB.open('cgRegVault'); req.onsuccess = () => resolve(req.result);
      });
      const tx = db.transaction('docs','readwrite');
      const store = tx.objectStore('docs');
      const req = store.get('light');
      req.onsuccess = () => store.put({...req.result, type:'bank'});
      await new Promise(resolve => { tx.oncomplete = resolve; });
      db.close();
    });
    await page.reload();
    await page.addScriptTag({path:path.resolve(__dirname,'../web/js/reg-scan.js')});
    const legacy = await attach(bank);
    await page.click('#__cgRSVaultBox [data-act=use][data-t=light]');
    assert.equal(await page.evaluate(()=>document.querySelector('#bankProof').files[0].size),sizes[1]);
    console.log({sizes,direct,jpg,png,pdf,legacy});
  } finally { await browser.close(); }
})();
