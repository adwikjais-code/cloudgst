const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {zipSync, strToU8} = require('fflate');
const read = file => fs.readFileSync(path.resolve(__dirname,'..',file),'utf8').replace(/\r\n/g,'\n');
const tracker = read('web/js/tracker-and-sync.js');
const section = (a,b) => tracker.slice(tracker.indexOf(a),tracker.indexOf(b,tracker.indexOf(a)));
const gstin = '27ABCDE1234F1Z5', other = '09ABCDE1234F1Z5';

test('Sheet update: GSTIN wins over display name; ambiguity or conflicting GSTIN cannot overwrite a client', () => {
  const src = read('APPS_SCRIPT_AppSync.gs');
  const context = {LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})}, getTabCols:()=>({client:1,gstin:2,docCollected:3}), ensurePortalColumns(){}, SpreadsheetApp:{flush(){}}};
  vm.runInNewContext(src.match(/function cleanClientName[^\n]+/)[0]+'\n'+src.slice(src.indexOf('function clientRow_'),src.indexOf('function findClientRow('))+'\n'+src.slice(src.indexOf('function handleSyncAction('),src.indexOf('\n}',src.indexOf('function handleSyncAction('))+2),context);
  const names = [['Test'],['Test']], ids = [[other],[gstin]];
  const resolve = id => context.clientRow_(names,ids,{client:'Test',gstin:id},2);
  assert.equal(resolve(gstin.toLowerCase()),3);
  assert.equal(resolve('unknown'),0);
  assert.throws(()=>resolve(''),/Multiple/);
  assert.equal(context.clientRow_([['*Test']],[],{client:'test'},2),2);
  const writes=[];
  const sheet={getLastRow:()=>3,getRange:(row,col)=>({getDisplayValues:()=>col===1?names:ids,insertCheckboxes(){},setValue(v){writes.push([row,col,v]);}})};
  const ss={getSheetByName:()=>sheet};
  const save = id => context.handleSyncAction(ss,{action:'saveDocCollected',client:'Test',category:'Apne',gstin:id,docCollected:true});
  assert.equal(save(gstin).row,3);
  assert.equal(save('unknown').status,'error');
  assert.deepEqual(writes,[[3,3,true]]);
  ids[0]=[gstin]; assert.throws(()=>resolve(gstin),/Multiple/);
});

function syncHarness(post) {
  const store = new Map();
  const ctx = {scriptUrl:'fixture',localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},getClientKey:c=>c.gstin,
    postVerifiedToAppsScript:post, setSyncHealth(){}, updateSyncBanner(){}};
  vm.runInNewContext(section('const PENDING_SYNC_QUEUE_KEY','function isFeeDirty')+section('const clientWrites','let feePushSeq')+section('let flushQueueInFlight','function overlayPendingQueueOnClients'),ctx);
  return {...ctx,save:(mobile,id=gstin)=>ctx.pushClientToSheet('update',{gstin:id,mobile},{silent:true})};
}

test('Offline: retry snapshot cannot undo a newer successful edit; other clients still flush',async()=>{
  const writes=[];
  const sync=syncHarness(async c=>{if(c.mobile==='offline')return {ok:false};writes.push(c.mobile);return {ok:true};});
  await sync.save('offline'); sync.queuePendingSheetSync('update',{gstin:other,mobile:'other'});
  await Promise.all([sync.save('new'),sync.flushPendingSheetQueue()]);
  assert.deepEqual(writes,['new','other']); assert.equal(sync.getPendingSyncQueue().length,0);
});

test('Offline: in-flight retry finishes before newer save; later failure stays queued',async()=>{
  const writes=[]; let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const sync=syncHarness(async c=>{if(c.mobile==='old')await wait; writes.push(c.mobile);return {ok:c.mobile!=='latest'};});
  sync.queuePendingSheetSync('update',{gstin,mobile:'old'});
  const pending=[sync.flushPendingSheetQueue(),sync.save('new'),sync.save('latest')];
  release(); await Promise.all(pending);
  assert.deepEqual(writes,['old','new','latest']);assert.equal(sync.getPendingSyncQueue()[0].clientObj.mobile,'latest');
});

function part(num,tax,overrides={}) {
  return strToU8(JSON.stringify({data:{gstin,rtnprd:'052026',docdata:{b2b:[{ctin:'Supplier',inv:[{inum:num,igst:tax}]}]},...overrides}}));
}
const archive=(second,level=6)=>Buffer.from(zipSync({'a.json':part('A',20),'sub/b.JSON':second,'readme.txt':strToU8('test')},{level})).toString('base64');
const merge = require('../web/js/gstr2b-parser').gpMergePortalSaveData;
const save = zipBase64=>merge(null,{gstr2b:{zipBase64}},'2026-27 / 05',gstin);
test('Native ZIP: stored and compressed members merge by supplier; archive retained for Drive',()=>{
  for(const level of [0,6]){
    const bytes=archive(part('B',30),level), data={gstr2b:{zipBase64:bytes}};
    for(let i=0;i<2;i++) {
      const result=merge(null,data,'2026-27 / 05',gstin).localPortalObj;
      assert.equal(result.igst,50);assert.equal(result.suppliers,1);assert.equal(result.b2bSellers[0].invCount,2);
      assert.equal(data.gstr2b.jsonBase64,'data:application/zip;base64,'+bytes);
    }
  }
});
test('Native ZIP: mixed client, period, broken member, duplicate invoice and corrupt CRC block the entire save',()=>{
  assert.throws(()=>save(archive(part('B',20,{gstin:other}))),/GSTIN/);
  assert.throws(()=>save(archive(part('B',20,{rtnprd:'042026'}))),/period/);
  assert.throws(()=>save(archive(part('A',20))),/duplicate/);
  assert.throws(()=>save(archive(strToU8('{'))));
  const broken=Buffer.from(archive(part('B',30),0),'base64');broken[broken.indexOf('Supplier')]^=1;
  assert.throws(()=>save(broken.toString('base64')),/ZIP/);
});
test('Reset: wait for native completion, clear both local databases and do not signal success on native error',async()=>{
  for (const ok of [false,true]) {
    const calls=[]; const window={CloudGSTNative:{resetRegistration(){queueMicrotask(()=>window.__cgResetFinished(ok));}}};
    const indexedDB=window.indexedDB={deleteDatabase(name){calls.push(name);const req={};queueMicrotask(()=>req.onsuccess());return req;}};
    const ctx={window,indexedDB,document:{cookie:''},SEC_IDB_NAME:'gst_tracker_sec_v1',localStorage:{clear(){calls.push('local')}},sessionStorage:{clear(){calls.push('session')}},setTimeout,clearTimeout};
    vm.runInNewContext(section('function deleteLocalDb','function readAuthRaw'),ctx);
    if(!ok){await assert.rejects(ctx.resetLocalDevice());assert.deepEqual(calls,[]);}
    else {await ctx.resetLocalDevice();assert.deepEqual(calls,['cgRegistrationBasket','cgRegVault','gst_tracker_sec_v1','local','session']);}
  }
});

test('Sheet refresh and receipts never reuse a namesake’s password or portal history',()=>{
  const a={client:'Fixture',gstin,category:'Apne'}, b={...a,gstin:other};
  const ctx={clients:[{...a,password:'fixture-password',portalData:{period:'2026-27 / 05',igst:70}}],
    data:{clients:[b,a]},overlayPendingQueueOnClients:c=>c,_normPer:k=>k};
  vm.runInNewContext(section('function cleanClientKeyName','// Delete/clear')+section('const duplicateKeys = new Set();','migrateLegacySrKeys();'),ctx);
  assert.equal(b.password,undefined); assert.equal(Object.keys(b.portalHistory).length,0);
  assert.equal(a.password,'fixture-password'); assert.equal(a.portalHistory['2026-27 / 05'].igst,70);
  assert.equal(ctx.findClientByReceipt({client:'Fixture'}),null);
  assert.equal(ctx.findClientByReceipt({client:'Fixture',gstin}),a);
});

test('Single JSON archives keep the existing native JSON download format',()=>{
  const original=part('INV1',18);
  const data={gstr2b:{zipBase64:Buffer.from(zipSync({'report.json':original})).toString('base64')}};
  const saved=merge(null,data,'2026-27 / 05',gstin);
  assert.equal(saved.localPortalObj.igst,18);
  assert.equal(data.gstr2b.fileName,`GSTR2B_${gstin}_052026.json`);
  assert.deepEqual(Buffer.from(data.gstr2b.jsonBase64,'base64'),Buffer.from(original));
});

test('IPA 30: a directory and README do not turn one 2B JSON into a multi-file download',()=>{
  const original=part('INV2',27);
  const bytes=zipSync({'report/':new Uint8Array(),'report/data.json':original,'README.txt':strToU8('fixture')});
  const data={gstr2b:{zipBase64:Buffer.from(bytes).toString('base64')}};
  assert.equal(merge(null,data,'2026-27 / 05',gstin).localPortalObj.igst,27);
  assert.equal(data.gstr2b.fileName,`GSTR2B_${gstin}_052026.json`);
  assert.deepEqual(Buffer.from(data.gstr2b.jsonBase64,'base64'),Buffer.from(original));
});
