const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try {
  const base=path.resolve(__dirname,'../android/app/src/main/assets/app');
  for(const width of [390,1024,1440]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{
    const u=new URL(r.request().url()),file=path.resolve(base,'.'+u.pathname);
    return u.hostname==='fixture.test'&&file.startsWith(base+path.sep)&&fs.existsSync(file)?r.fulfill({path:file}):r.abort();
   });
   await page.goto('https://fixture.test/index.html');
   assert.equal(await page.locator('[id*=waqueue i],script[src*="wa-queue"]').count(),0);
   assert.equal(await page.locator('#toggleUpiSettingsBtn').count(),1);
   const result=await page.evaluate(async()=>{
    const gstin='27ABCDE1234F1Z5';
    const part=inum=>fflate.strToU8(JSON.stringify({data:{gstin,rtnprd:'052026',docdata:{b2b:[{ctin:'Test',inv:[{inum,igst:12}]}]}}}));
    const zipBase64=btoa(String.fromCharCode(...fflate.zipSync({'one.json':part('a'),'two.json':part('b')})));
    const saved=gpMergePortalSaveData(null,{gstr2b:{zipBase64}},'2026-27 / 05',gstin);
    const db=await new Promise((resolve,reject)=>{
     const req=indexedDB.open('cgRegVault',1);
     req.onupgradeneeded=()=>req.result.createObjectStore('docs').put('fixture','pan');
     req.onsuccess=()=>resolve(req.result);req.onerror=reject;
    });
    db.close();localStorage.setItem('sample','test');
    window.CloudGSTNative={resetRegistration(){setTimeout(()=>window.__cgResetFinished(true),5);}};
    await resetLocalDevice();
    return [saved.localPortalObj.igst,localStorage.getItem('sample'),(await indexedDB.databases()).some(db=>db.name==='cgRegVault')];
   });
   assert.deepEqual(result,[24,null,false]);assert.deepEqual(errors,[]);await page.close();
   console.log(width,'px: no queue, UPI retained, ZIP totals and fixture IndexedDB reset passed.');
  }
 }finally{await browser.close();}
})();
