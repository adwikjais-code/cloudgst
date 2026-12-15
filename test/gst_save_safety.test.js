const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { gpMergePortalSaveData: merge } = require('../web/js/gstr2b-parser');
const source = name => fs.readFileSync(path.join(__dirname, '../web/js', name), 'utf8').replace(/\r\n/g, '\n');
const portal = source('portal-module.js');
const period = '2026-27 / 05';
const gstin = '27ABCDE1234F1Z5';
const identity = { gstin, rtnprd: '052026' };

function fetch2b(doc) {
  const json = JSON.stringify({ data: { ...doc, docdata: { b2b: [{ inv: [{ igst: 180 }] }] } } });
  return { gstr2b: { jsonBase64: Buffer.from(json).toString('base64') } };
}

test('2B rejects another period, missing or different GSTIN and malformed JSON before saving', () => {
  assert.equal(merge(null, fetch2b(identity), period, gstin).localPortalObj.igst, 180);
  assert.equal(merge(null, fetch2b({ gstin, rtnprd: '012027' }), '2026-27 / 01', gstin).localPortalObj.igst, 180);
  for (const doc of [{ gstin }, { rtnprd: '052026' }, { gstin, rtnprd: '042026' }, { ...identity, gstin: '09ABCDE1234F1Z5' }]) {
    assert.throws(() => merge(null, fetch2b(doc), period, gstin), /Save roka/);
  }
  assert.throws(() => merge(null, { gstr2b: { jsonBase64: 'bad' } }, period, gstin), /invalid/);
});

test('2B multi-file archive requires matching metadata for every member', () => {
  const save = fileIdentities => merge(null, { gstr2b: { jsonBase64: 'data:application/zip;base64,UEs=', fileIdentities, summary: identity } }, period, gstin);
  assert.throws(() => save([]), /ZIP/);
  assert.throws(() => save([identity, { gstin, rtnprd: '042026' }]), /period/);
  assert.doesNotThrow(() => save([identity, identity]));
});

test('ECM preserves values and missing marker across failures and skips until a verified refresh', () => {
  let prev = { ecomGross: 1200, ecomNet: 1100, ecomTcs: 12, ecoList: [{ gross: 1200 }] };
  for (const state of ['failed', 'failed', 'skipped']) {
    prev = merge(prev, { status: { tcs: { state } } }, period, gstin).localPortalObj;
    assert.equal(prev.ecomGross, 1200);
    assert.equal(prev.ecomNet, 1100);
    assert.equal(prev.ecomTcs, 12);
    assert.equal(prev.ecoList.length, 1);
    assert.equal(prev.missing.tcs, true);
  }
  const fresh = merge(prev, { status: { tcs: { state: 'empty' } }, ecommerceTcs: { rows: [] } }, period, gstin);
  assert.equal(fresh.localPortalObj.ecomGross, 0);
  assert.equal(fresh.localPortalObj.missing.tcs, false);
});

// Exercise the real promise handlers without opening a session or writing to a Sheet.
function handler(call, context) {
  const callback = portal.split(call + '\n          .then(')[1].split(')\n          .catch')[0];
  return vm.runInNewContext(`(${callback})`, { c: { clientName: 'Fixture' }, gpToast() {}, ...context });
}

test('GSTR-1 only verified, non-rejected uploads get the uploaded badge', () => {
  for (const res of [{}, { verified: false }, { verified: true, portalStatus: { latestRow: ['Rejected'] } }, { verified: true }]) {
    const st = {}, mj = {};
    handler('runUpload', { st, mj })(res);
    const ok = res.verified === true && !res.portalStatus;
    assert.equal(mj.uploaded, ok);
    assert.equal(st.phase, ok ? 'done' : 'error');
  }
});

test('fetch result cannot change period or show Sheet success after a failed write', async () => {
  const st = {}, messages = [];
  let writes = 0;
  const save = handler('_runFetch()', {
    st, fy: '2026-27', month: '05', wantDrive: false, gpRenderSerialList() {}, gpErrLogAdd() {},
    gpToast: text => messages.push(text), gpSaveToGstDetailsSheet: async () => { writes++; return { ok: false, label: 'offline' }; }
  });
  await assert.rejects(save({ fy: '2026-27', month: '04' }), /period/);
  assert.equal(writes, 0);
  await save({ fy: '2026-27', month: '05' });
  assert.equal(st.phase, 'error');
  assert.match(messages[0], /offline/);
  assert.equal(writes, 1);
  assert.ok(portal.indexOf('const wantFp = gpGetSelectedFp();', portal.indexOf('gpActiveFetches++;')) < portal.indexOf('await gpPhoneFetch2b('));
});

test('share timeout and truncated chunks never clear a pending batch', () => {
  const parser = source('share-queue.js');
  const code = parser.slice(parser.indexOf('function readNativeSharedFiles('), parser.indexOf('return {peekNativeShare'));
  const meta = [{ idx: 0, size: 6, b64Len: 4 }];
  let cleared = 0, warning = '';
  const native = { getPendingShareMeta: () => JSON.stringify(meta), getPendingShareChunk: (_, offset) => offset ? '' : 'YWJj', clearPendingShare: () => cleared++ };
  const ctx = { window: { CloudGSTNative: native }, showStickyToast: t => warning = t, clearTimeout() {}, setTimeout() {} };
  vm.runInNewContext(code + '\nfor(let i=0;i<45;i++) openShareInboxFromNative();', ctx);
  assert.match(warning, /adhoori/);
  meta[0].b64Len = 8;
  assert.equal(ctx.readNativeSharedFiles().length, 0);
  assert.equal(cleared, 0);
});

test('Cloud upload: ignore pre-existing alerts and history, never confirm pending or failed processing', () => {
  const { uploadFeedback } = require('../server');
  const before = { alertText: 'Uploaded successfully', latestRow: ['Processed'] };
  for (const message of ['Please wait', 'Uploaded - processing', 'Queued', 'Processed with errors', 'Not processed', 'Unsuccessful']) {
    const result = uploadFeedback(before, {...before, alertText: before.alertText + ' | ' + message});
    assert.equal(result.verified, false, message);
  }
  assert.equal(uploadFeedback(before, {...before, latestRow: ['Processed with errors']}).error, true);
  assert.equal(uploadFeedback(before, {...before, latestRow: ['Processed successfully']}).verified, true);
});

test('November: recheck 2B once on the same slot; clear stale status and preserve E-Com when skipped',async()=>{
  const block=portal.slice(portal.indexOf('let res2b = null;'),portal.indexOf('if (options.tcs)',portal.indexOf('let res2b = null;')));
  const calls=[], ctx={options:{gstr2b:true},fy:'2026-27',month:'11',monDisp:'November (2026-27)',st:{phoneSlot:2},ctrl:{signal:{}},gpRenderSerialList(){},
    async gpPhoneFetch2b(...args){calls.push(args);return calls.length===1?{notGenerated2b:true}:fetch2b({gstin,rtnprd:'112026'});}};
  const data=await vm.runInNewContext(`(async()=>{${block}return res2b;})()`,ctx);
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  data.status.tcs={state:'skipped'};
  const prev={gstr2bNotGenerated:true,ecomGross:10000,ecomTcs:50,docCollected:true};
  const result=merge(prev,data,'2026-27 / 11',gstin).localPortalObj;
  assert.equal(result.igst,180);assert.equal(result.gstr2bNotGenerated,false);assert.equal(result.gstr2bStatus,'TCS_SKIPPED');
  assert.equal(result.ecomGross,10000);assert.equal(result.ecomTcs,50);assert.equal(result.docCollected,true);
  const next=merge(result,{notGenerated2b:true,ecommerceTcs:{totalGrossTaxable:12000}},'2026-27 / 11',gstin).localPortalObj;
  assert.equal(next.igst,180);assert.equal(next.ecomGross,12000);assert.match(next.partialNote,/refresh/);
});

test('iPad 2B-only: no TCS request, per-request progress and named timeout, no portal content logged',async()=>{
  const calls=[],logs=[];let tick,now=0,step='dashboard',payload='';
  const native={phoneFetch2bSlot(slot,fy,mon){calls.push([slot,fy,mon]);return 'pf_test';},
    phoneStage:()=> 'idle',phonePayloadFor:()=>payload,clearPhonePayload(){},
    phoneFetchStageFor:id=>id==='pf_test'?step:'wrong_slot'};
  const ctx=vm.createContext({window:{CloudGSTNative:native},CloudGSTNative:native,Date:{now:()=>now},
    gpPhoneAvailable:()=>true,gpPhoneDbg:m=>logs.push(m),gpRenderSerialList(){},setInterval(fn){tick=fn;return 1;},clearInterval(){},
    fy:'2026-27',month:'11',monDisp:'November (2026-27)',options:{gstr2b:true,tcs:false},st:{phoneSlot:0},ctrl:new AbortController()});
  for(const [a,b] of [['gpPhoneDebugErrorCode','gpPhoneDebugStage'],['gpNativePoll','gpPhoneLoginStart'],['gpPhoneFetch2b','gpPhoneUploadAvailable']]){
    vm.runInContext(portal.slice(portal.indexOf('function '+a+'('),portal.indexOf('function '+b+'(')),ctx);
  }
  const start=portal.indexOf('let res2b = null;');
  const fetch=()=>vm.runInContext('(async()=>{'+portal.slice(start,portal.indexOf('return res2b;',start))+'return res2b;})()',ctx);
  const result=fetch();for(step of ['dashboard','secret text','search','retry_returns','json'])tick();
  payload=JSON.stringify({ok:true,gstr2b:{jsonBase64:'private'}});tick();
  assert.equal((await result).status.tcs.state,'skipped');assert.deepEqual(calls,[[0,'2026-27','November (2026-27)']]);
  assert.match(logs.join(' '),/retry_returns.*json.*JSON received/);assert.doesNotMatch(logs.join(' '),/private|secret|wrong_slot/);
  payload='';const late=fetch();now=201000;tick();await assert.rejects(late,{code:'bridge_timeout'});
  payload=JSON.stringify({ok:false,code:'timeout_search'});await assert.rejects(fetch(),{code:'timeout_search'});
  assert.equal(calls.length,3);
});

test('skipped portal sections are marked unavailable and preserve existing same-period values', () => {
  const skipped = merge(null, {
    status: { gstr2b: { state: 'skipped' }, tcs: { state: 'skipped' } },
    ecommerceTcs: { totalGrossTaxable: 999, totalTcs: 9 }
  }, period, gstin);
  assert.equal(skipped.localPortalObj.igst, 0);
  assert.equal(skipped.localPortalObj.ecomGross, 999);
  assert.deepEqual(skipped.localPortalObj.missing, { gstr2b: true, tcs: true });
  assert.equal(skipped.gstr2bStatus, '2B_SKIPPED|TCS_SKIPPED');

  const prior = { period, igst: 1200, cgst: 600, sgst: 600, cess: 0, ineligible: 12, suppliers: 4,
    b2bSellers: [{ gstin, invoices: [{ num: 'A1' }] }], b2bJsonNote: '',
    ecomGross: 3000, ecomNet: 2900, ecomTcs: 30, ecomPlatforms: 'ETSY', ecoList: [{ name: 'ETSY' }],
    missing: { gstr2b: false, tcs: false } };
  const kept = merge(prior, { status: { gstr2b: { state: 'skipped' }, tcs: { state: 'skipped' } } }, period, gstin).localPortalObj;
  assert.equal(kept.igst, 1200);
  assert.equal(kept.ecomTcs, 30);
  assert.equal(kept.missing.gstr2b, true);
  assert.equal(kept.missing.tcs, true);
});

test('explicit zero E-Com net total is not replaced by gross-minus-returns', () => {
  const result = merge(null, { ecommerceTcs: { totalGrossTaxable: 125, totalReturned: 125, totalNetValue: 0 } }, period, gstin);
  assert.equal(result.localPortalObj.ecomNet, 0);
});

test('Load All only applies the selected return period and never lets a sibling period replace it', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../web/js/portal-module.js'), 'utf8');
  const start = source.indexOf('      async function gpLoadAllSavedJson() {');
  assert.notEqual(start, -1);
  let open = source.indexOf('{', start), depth = 0, end = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const calls = [], applied = [], messages = [];
  const files = {
    nov: { name: 'nov.json', text: JSON.stringify({ fp: '112026', gstin, b2cs: [] }) },
    oct: { name: 'oct.json', text: JSON.stringify({ fp: '102026', gstin, b2cs: [] }) },
    other: { name: 'other.json', text: JSON.stringify({ fp: '112026', gstin: '09ABCDE1234F1Z5', b2cs: [] }) }
  };
  const select = { options: Object.keys(files).map(value => ({ value, textContent: value })) };
  const context = {
    document: { getElementById: id => id === 'gpSavedJsonSel' ? select : null },
    gpGetSelectedFp: () => '112026',
    postVerifiedToAppsScript: async data => { calls.push(data.id); return { ok: true, data: files[data.id] }; },
    gpApplyGstr1JsonObject: (name, obj) => { if (obj.gstin !== gstin) return false; applied.push(obj.fp); return true; },
    gpUpdateFolderBanner() {}, gpRenderSerialList() {}, gpToast: m => messages.push(m)
  };
  const run = vm.runInNewContext(`${source.slice(start, end)}; gpLoadAllSavedJson();`, context);
  await run;
  assert.deepEqual(applied, ['112026']);
  assert.deepEqual(calls, ['nov', 'oct', 'other']);
  assert.match(messages.at(-1), /1 JSON selected period/);
  assert.match(messages.at(-1), /1 dusre period ki skip/);
});

test('reported UI and Sheet safeguards are present in shared source', () => {
  const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const master = source('master-etsy.js');
  const tracker = source('tracker-and-sync.js');
  const script = fs.readFileSync(path.join(__dirname, '../APPS_SCRIPT_AppSync.gs'), 'utf8');
  assert.match(html, /id="pinLockOverlay"[^>]*z-index:2147483647/);
  assert.match(master, /IndexedDB backup me save hui/);
  assert.match(tracker, /Do not evict the Etsy Master Sheet/);
  assert.match(script, /driveLink = samePeriodRow \? existingDrive : historyDrive/);
  assert.match(script, /if \(rec\.gstr2bSkipped\)/);
  assert.match(script, /if \(rec\.tcsSkipped\)/);
});

test('Apps Script Portal_History preserves only the explicitly skipped same-period section', () => {
  const source = fs.readFileSync(path.join(__dirname, '../APPS_SCRIPT_AppSync.gs'), 'utf8');
  const start = source.indexOf('function upsertPortalHistory_(ss, rec) {');
  assert.notEqual(start, -1);
  const open = source.indexOf('{', start); let depth = 0, end = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const rows = [Array(20).fill('')];
  rows.push(['PAID CLINTS', 'Fixture', gstin, '2026-27 / 05', 100, 20, 20, 0, 5, 1, 300, 275, 3, 'old platform', 'old b2b', 'old eco', 'old drive', 'old time', true, '']);
  const sheet = {
    getLastRow: () => rows.length,
    getRange(row, col, nRows = 1, nCols = 1) {
      return {
        getDisplayValues: () => rows.slice(row - 1, row - 1 + nRows).map(r => r.slice(col - 1, col - 1 + nCols).map(v => String(v ?? ''))),
        getValues: () => rows.slice(row - 1, row - 1 + nRows).map(r => r.slice(col - 1, col - 1 + nCols)),
        getValue: () => rows[row - 1][col - 1],
        setValues: values => values.forEach((r, idx) => { rows[row - 1 + idx].splice(col - 1, r.length, ...r); }),
        setValue: value => { rows[row - 1][col - 1] = value; },
        insertCheckboxes() {}
      };
    },
    appendRow: row => rows.push(row)
  };
  const context = {
    ensurePortalHistorySheet_: () => sheet,
    normPortalPeriod_: value => String(value || '').replace(/\s+/g, '').toUpperCase(),
    cleanClientName: value => String(value || '').trim().toLowerCase(),
    console
  };
  vm.runInNewContext(`${source.slice(start, end)}; upsertPortalHistory_`, context);
  const upsert = context.upsertPortalHistory_;
  upsert({}, { category: 'PAID CLINTS', client: 'Fixture', gstin, period, igst: 0, cgst: 0, sgst: 0, cess: 0,
    ineligible: 0, suppliers: 0, ecomGross: 500, ecomNet: 450, ecomTcs: 5, ecomPlatforms: 'new',
    b2bSellersJson: 'new-b2b', ecoListJson: 'new-eco', driveLink: 'new-drive', updatedAt: 'new-time',
    gstr2bStatus: '2B_SKIPPED', gstr2bSkipped: true, tcsSkipped: false });
  assert.deepEqual(rows[1].slice(4, 10), [100, 20, 20, 0, 5, 1]);
  assert.equal(rows[1][10], 500);
  assert.equal(rows[1][13], 'new');
  assert.equal(rows[1][14], 'old b2b');
  assert.equal(rows[1][15], 'new-eco');
  assert.equal(rows[1][16], 'old drive');
  assert.equal(rows[1][18], true);

  upsert({}, { category: 'PAID CLINTS', client: 'Fixture', gstin, period, igst: 900, cgst: 0, sgst: 0, cess: 0,
    ineligible: 0, suppliers: 2, ecomGross: 0, ecomNet: 0, ecomTcs: 0, ecomPlatforms: '',
    b2bSellersJson: 'newer-b2b', ecoListJson: '', driveLink: 'newer-drive', updatedAt: 'newer-time',
    gstr2bStatus: 'TCS_SKIPPED', gstr2bSkipped: false, tcsSkipped: true });
  assert.deepEqual(rows[1].slice(4, 10), [900, 0, 0, 0, 0, 2]);
  assert.equal(rows[1][10], 500);
  assert.equal(rows[1][13], 'new');
  assert.equal(rows[1][14], 'newer-b2b');
  assert.equal(rows[1][15], 'new-eco');
  assert.equal(rows[1][16], 'newer-drive');
});


test('skipped section status survives Sheet token parsing and client history reload', () => {
  const { gpParseGstr2bStatusFlags: parse } = require('../web/js/gstr2b-parser');
  const flags = parse('NOT_GENERATED|2B_SKIPPED|TCS_SKIPPED');
  assert.equal(flags.gstr2bNotGenerated, true);
  assert.deepEqual(flags.missing, { gstr2b: true, tcs: true });
  assert.match(flags.partialNote, /select nahi tha/);
});

test('Apps Script client summary never overwrites a skipped section with zero', () => {
  const source = fs.readFileSync(path.join(__dirname, '../APPS_SCRIPT_AppSync.gs'), 'utf8');
  const start = source.indexOf('function writePortalClientDataValue_(');
  assert.notEqual(start, -1);
  const open = source.indexOf('{', start); let depth = 0, end = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const values = new Map([[3, 1200]]);
  const sheet = { getRange: (_row, col) => ({ setValue: value => values.set(col, value) }) };
  const write = vm.runInNewContext(`${source.slice(start, end)}; writePortalClientDataValue_`, {});
  write(sheet, 2, 3, 0, true, true); // skipped, same period -> preserve
  assert.equal(values.get(3), 1200);
  write(sheet, 2, 4, 0, true, false); // skipped, new period -> blank, not a misleading zero
  assert.equal(values.get(4), '');
  write(sheet, 2, 5, 75, false, false); // fetched section still writes its amount
  assert.equal(values.get(5), 75);
});
