const unlockApp = require('./registration-test-unlock');
// Real app + scanner and Apps Script in isolated contexts. No external traffic.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const props = {}, folders = new Map();
const iterator = item => ({hasNext:()=>!!item,next:()=>item});
function folder(name) {
  const files = new Map();
  const dir = {getId:()=>name,isTrashed:()=>!folders.has(name),setTrashed:()=>folders.delete(name),
    createFolder:folder,getFoldersByName:k=>iterator(folders.get(k)),
    createFile:(k,v)=>files.set(k,v),getFilesByName:k=>iterator({getBlob:()=>({getDataAsString:()=>files.get(k)})})};
  folders.set(name,dir);return dir;
}
const server = vm.createContext({PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],getProperties:()=>({...props}),setProperty:(k,v)=>props[k]=v,deleteProperty:k=>delete props[k]})},
  SpreadsheetApp:{getActiveSpreadsheet:()=>({})},ContentService:{MimeType:{},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
  DriveApp:{createFolder:folder,getFolderById:k=>folders.get(k)},MimeType:{},Utilities:{getUuid:()=>require('crypto').randomUUID()},
  LockService:{getScriptLock:()=>({waitLock(){},hasLock:()=>true,releaseLock(){}})}});
vm.runInContext(fs.readFileSync('APPS_SCRIPT_AppSync.gs','utf8'),server);
const post = data=>server.doPost({postData:{contents:JSON.stringify(data)}});
assert.equal(post({action:'basketList'}).status,'error');
props.SYNC_SECRET='fixture';assert.equal(post({action:'basketList',syncSecret:'wrong'}).status,'error');
let corrupt = false;
const errors=[];
(async()=>{
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try {
  async function device(){
    const page=await browser.newPage();page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
    await page.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(url.host==='script.google.com' && r.request().method()==='POST') {
        const raw=r.request().postData();assert.doesNotMatch(raw,/Test Firm|secret words|ABCDE1234F|scanRoles/);
        const result=post(JSON.parse(raw));
        if(corrupt && result.cipher) result.cipher='AAAA'+result.cipher.slice(4);
        return r.fulfill({json:result,headers:{'Access-Control-Allow-Origin':'*'}});
      }
      if(url.host!=='app.test')return r.abort();
      return r.fulfill({path:path.join('build/registration',url.pathname)});
    });
    await page.addInitScript(()=>{window.CloudGSTNative={basketBridge:true,openRegWithFiles:s=>window.sent=JSON.parse(s),isBioLockEnabled:()=>true};});
    await page.goto('https://app.test/index.html');
    await unlockApp(page);
    await page.click('#settingsButton');
    await page.fill('#syncUrl','https://script.google.com/macros/s/test/exec');
    await page.fill('#syncSecret','fixture');await page.click('#syncSettings button.primary');
    await page.click('#settingsButton');
    return page;
  }
  const a=await device(), b=await device();
  const unlock=async(p,first)=>{
    const password='test secret words';await p.fill('#cloudPassword',password);
    if(first)await p.fill('#cloudRepeat',password);
    await p.click('#cloudUnlock button');
  };
  await a.evaluate(async()=>{
    regWorkbench.replace({fields:{panNo:'ABCDE1234F',tradeName:'Test Firm'},rule14a:false});
    await regBasket.add([{name:'original.pdf',mime:'application/pdf',size:2400000,b64:btoa('x'.repeat(2400000))}]);
    await regBasket.launch([]);
  });
  const portal=await browser.newPage();portal.setDefaultTimeout(4000);
  portal.on('pageerror',e=>errors.push(e.message));
  await portal.route('**/*',r=>r.fulfill({body:'<body>Fixture</body>',contentType:'text/html'}));
  await portal.goto('https://reg.gst.gov.in/registration/');
  await portal.evaluate(()=>window.CloudGSTNative={regBasketSave:s=>window.result=s});
  await portal.addScriptTag({path:'web/js/reg-scan.js'});
  const payload=await a.evaluate(()=>sent[0]);
  await portal.evaluate(f=>window.__cgRegShareImport(f.name,f.mime,f.b64),payload);
  await portal.waitForSelector('#__cgRSBasketSave:visible');
  await portal.fill('input[data-cgkey=panNo]','ABCDE1234F');
  await portal.click('#__cgRSBasketSave');
  const scan=await portal.evaluate(()=>JSON.parse(window.result));
  assert.equal(scan.scanner.fields.panNo,'ABCDE1234F');
  scan.scanner.fields.accountNo='000123';scan.scanner.fields.mobile='9999999999';
  scan.scanner.docs.bank={type:'bank',name:'bank.jpg',data:'data:image/jpeg;base64,YQ==',mime:'image/jpeg',size:1};
  scan.scanner.shared=[{name:'crop.jpg',mime:'image/jpeg',data:'Yg==',size:1,scanRoles:['pan']}];
  await a.evaluate(x=>__cgBasketReceive(JSON.stringify(x)),scan);
  await a.click('#regCloudBar [data-case=save]');await unlock(a,true);
  await a.fill('#cloudName','Client A');await a.click('#cloudNameForm button');await a.waitForSelector('#cloudContinue:visible');
  await a.click('#cloudClose');
  await b.click('#regCloudBar [data-case=open]');await b.fill('#cloudPassword','wrong password');await b.click('#cloudUnlock button');
  await b.waitForFunction(()=>cloudStatus.textContent.includes('गलत'));await unlock(b,false);
  await b.fill('#cloudSearch','9999999999');corrupt=true;await b.click('#cloudList button:first-child');
  await b.waitForFunction(()=>cloudStatus.textContent.includes('गलत'));assert.equal(await b.evaluate(()=>regBasket.count()),0);
  corrupt=false;await b.click('#cloudList button:first-child');await b.waitForFunction(()=>regBasket.count()===1);
  const copy=await b.evaluate(async()=>{regBasket.close();const v=await regBasket.snapshot();v.originals=v.originals[0].b64.length;await regBasket.launch([]);return v;});
  assert.equal(copy.originals,3200000);assert.equal(copy.form.rule14a,false);assert.equal(copy.form.fields.tradeName,'Test Firm');assert.deepEqual(copy.scanner,scan.scanner);
  await portal.evaluate(f=>window.__cgRegShareImport(f.name,f.mime,f.b64),await b.evaluate(()=>sent[0]));
  await portal.click('#__cgRSBasketSave');assert.deepEqual(await portal.evaluate(()=>JSON.parse(result).scanner),scan.scanner);
  await a.click('#regCloudBar [data-case=save]');await a.waitForSelector('#cloudContinue:visible');
  await b.click('#regCloudBar [data-case=save]');await b.waitForFunction(()=>cloudStatus.textContent.includes('दूसरे डिवाइस'));
  await b.click('#cloudMenu [data-case=new]');await b.waitForFunction(()=>regBasket.count()===0);
  await b.evaluate(x=>__cgBasketReceive(x),await portal.evaluate(()=>result));
  assert.equal(await b.evaluate(async()=>(await regBasket.snapshot()).scanner),null);
  assert.equal(post({action:'basketList',syncSecret:'fixture'}).entries.length,1);
  // Both devices started from the same revision. A stale writer cannot publish
  // even when its last upload succeeded before the winning commit.
  const request=(action,fields={})=>post({action,syncSecret:'fixture',...fields});
  const {entries:[current],proof}=request('basketList');
  const pending=['c','d'].map(c=>({id:current.id,base:current.rev,rev:c.repeat(32),parts:1}));
  for (const item of pending) {
    assert.equal(request('basketBegin',item).status,'ok');
    assert.equal(request('basketCommit',{...item,proof,header:current.header}).status,'error');
    assert.equal(request('basketPart',{...item,index:0,cipher:'a'.repeat(44)}).status,'ok');
  }
  assert.equal(request('basketCommit',{...pending[0],proof,header:current.header}).status,'ok');
  assert.equal(request('basketCommit',{...pending[1],proof,header:current.header}).status,'error');
  assert.equal(request('basketDelete',{id:current.id,rev:current.rev}).status,'error');
  assert.equal(request('basketList').entries[0].rev,pending[0].rev);
  assert.equal(request('basketDelete',pending[0]).deleted,true);
  assert.equal(request('basketList').entries.length,0);
  assert.deepEqual(errors,[]);console.log('Encrypted multipart cross-device restore, form, scanner, password, corruption, stale revision and New passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(errors,e);process.exitCode=1;});
