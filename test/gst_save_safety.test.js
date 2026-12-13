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
  const parser = source('etsy-parser.js');
  const code = parser.slice(parser.indexOf('function readNativeSharedFiles('), parser.indexOf('window.cloudGstHandleSharedFiles ='));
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
