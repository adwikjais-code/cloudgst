const unlockApp = require('./registration-test-unlock');
// Isolated app origin, local fixtures and a mocked mobile share bridge. No portal uploads.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const root = path.resolve(__dirname,'../build/registration');
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(5000);
    await page.route('**/*',r=>{
      const url=new URL(r.request().url()), file=path.resolve(root,'.'+url.pathname);
      if (url.host!=='app.test' || !file.startsWith(root+path.sep) || !fs.existsSync(file)) return r.abort();
      return r.fulfill({path:file});
    });
    await page.addInitScript(()=>{
      window.incoming=[];
      window.CloudGSTNative={appVersion:()=> '6.4.2', isBioLockEnabled:()=>true,
        openReg(){throw new Error('Premature portal launch');},
        openRegWithFiles(json){window.sent=JSON.parse(json);},
        getPendingShareMeta:()=>JSON.stringify(window.incoming.map(({name,mime,b64},idx)=>({name,mime,idx,b64Len:b64.length,size:atob(b64).length}))),
        getPendingShareChunk:(i,start,len)=>window.incoming[i].b64.slice(start,start+len),
        clearPendingShareCount:n=>window.incoming.splice(0,n),resetRegistration:()=>Promise.resolve(true)};
    });
    await page.goto('https://app.test/index.html');
    await unlockApp(page);
    assert.equal(await page.locator('#pageTrackerMain,#navPageJsonBtn').count(),0);
    await page.tap('#lockButton');
    await page.fill('#appPin','654321'); await page.tap('#unlockButton');
    await page.waitForSelector('#pinError:has-text("गलत")');
    assert.equal(await page.isVisible('#workspace'),false);
    await unlockApp(page);
    const image=await page.evaluate(()=>{
      const c=document.createElement('canvas'); c.width=c.height=32;
      return c.toDataURL('image/png').split(',')[1];
    });
    const pdf=await page.pdf({pageRanges:'1'});
    const share=async (name,mime,b64)=>{
      await page.evaluate(f=>{ incoming.push(f); window.cloudGstHandleSharedFiles(); },{name,mime,b64});
      await page.tap('#shareBasketSave');
      await page.waitForFunction(()=>document.getElementById('shareInboxStatus').textContent.includes('कुल'));
    };
    await share('photo.png','image/png',image);
    await page.tap('#shareInboxCloseBtn');
    await page.reload(); await unlockApp(page);
    await page.waitForFunction(()=>window.regBasket.count()===1);
    await share('renamed.png','image/png',image);
    assert.match(await page.innerText('#shareInboxStatus'),/Duplicate/);
    await share('bill.pdf','application/pdf',pdf.toString('base64'));
    await page.tap('#shareBasketOpen');
    await page.waitForSelector('#basketList [data-view]');
    assert.equal(await page.locator('#basketList [data-view]').count(),2);
    await page.locator('#basketList [data-view]').first().tap();
    await page.waitForSelector('#basketMedia img'); await page.tap('#basketBack');
    await page.locator('#basketList [data-view]').last().tap();
    await page.waitForSelector('#basketMedia canvas'); await page.tap('#basketBack');
    await page.locator('#basketList input').last().check(); await page.tap('#basketSend');
    await page.waitForFunction(()=>window.sent?.length===1);
    assert.equal(await page.evaluate(()=>window.sent[0].b64),pdf.toString('base64'));
    await page.reload(); await unlockApp(page); await page.tap('#regBasketOpen');
    await page.waitForFunction(()=>window.regBasket.count()===2);
    await page.setInputFiles('#basketPicker',{name:'photo.png',mimeType:'image/png',buffer:Buffer.from('other file')});
    await page.waitForFunction(()=>window.regBasket.count()===3);
    page.once('dialog',dialog=>dialog.accept()); await page.locator('#basketList [data-remove]').last().tap();
    await page.waitForFunction(()=>window.regBasket.count()===2);
    await page.check('#basketAll'); await page.tap('#basketSend');
    await page.waitForFunction(()=>window.sent?.length===2);
    assert.deepEqual(await page.evaluate(()=>window.sent.map(f=>f.name)),['photo.png','bill.pdf']);
    await page.tap('#regBasketOpen');
    page.once('dialog',dialog=>dialog.dismiss()); await page.tap('#basketClear');
    assert.equal(await page.evaluate(()=>window.regBasket.count()),2);
    page.once('dialog',dialog=>dialog.accept()); await page.tap('#basketClear');
    await page.waitForFunction(()=>window.regBasket.count()===0);
    await page.reload(); await unlockApp(page); await page.waitForSelector('#regBasketOpen:has-text("(0)")',{state:'attached'});
    assert.deepEqual(errors,[]);
    console.log('Basket: consecutive shares, restart, duplicate, JPG/PNG & PDF preview, picker, subset/all, removal and clear passed.');
  } finally { await browser.close(); }
})();
