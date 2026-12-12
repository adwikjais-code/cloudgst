const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const java = source('android/app/src/main/java/com/cloudgst/app/PhoneFetch.java');
const desktop = source('desktop/phone-fetch.js');
const months = 'April May June July August September October November December January February March'.split(' ');

// Exercise the actual injected scripts without loading Electron or starting a GST session.
function scripts(mode, month) {
  const method = mode === 'GSTR1' ? 'buildUploadTickScript' : 'buildTickScript';
  const args = {
    fyLabel: (mode === 'ECM' ? 'TCS|' : '') + '2026-27',
    monFull: month.toUpperCase(), monShort: month.slice(0, 3).toUpperCase(),
    uploadFileName: 'fixture.json', uploadJsonB64: 'e30='
  };
  const body = java.split(`private String ${method}() {`)[1].split('\n    }')[0];
  const android = vm.runInNewContext(`(function(){${body}})()`, {
    ...args, JSONObject: { quote: JSON.stringify }
  });
  const winBody = desktop.split(`  ${method}() {`)[1].split('\n  }')[0];
  const windows = vm.runInNewContext(`(function(){${winBody}}).call(args)`, { args });
  return { android, windows };
}

function select(labels) {
  return { options: labels.map(text => ({ text })), selectedIndex: 0,
    innerText: labels.join(' '), dispatchEvent() {} };
}

function run(script, body, elements) {
  const window = {};
  const document = { body: { innerText: body }, querySelector: () => null,
    querySelectorAll: selector => elements[selector] || [] };
  const location = { href: 'https://return.gst.gov.in/returns/auth/dashboard' };
  const result = vm.runInNewContext(script, { window, location, document, Event, Blob, btoa,
    URL: { createObjectURL: () => 'blob:fixture' } });
  return { token: JSON.parse(result).t, payload: window.__cgBlobB64 };
}

for (const mode of ['GSTR1', 'ECM', 'GSTR2B']) {
  test(`${mode}: Android and Windows select the requested month, not the quarter start`, () => {
    months.forEach((month, i) => {
      for (const [platform, script] of Object.entries(scripts(mode, month))) {
        const fy = select(['2025-26', '2026-27']);
        const quarter = select(['Select', 'Apr - Jun', 'Jul - Sep', 'Oct - Dec', 'Jan - Mar']);
        const period = select(['Select', ...months]);
        const { token } = run(script, 'TDS and TCS', { select: [fy, quarter, period] });
        assert.equal(token, 'SETTING');
        assert.equal(fy.selectedIndex, 1);
        assert.equal(quarter.selectedIndex, 1 + Math.floor(i / 3));
        assert.equal(period.selectedIndex, i + 1, `${platform}: ${month}`);
      }
    });
  });
}

test('ECM: both platforms retain the period above the summary and exclude hidden tables and rows', () => {
  const row = (text, visible) => ({ offsetParent: visible ? {} : null, cells: [{ innerText: text }] });
  const table = { offsetParent: {}, querySelectorAll: selector => selector === 'thead tr'
    ? [row('GSTIN', true), row('hidden header', false)]
    : [row('27ABCDE1234F1Z5', true), row('hidden row', false)] };
  for (const script of Object.values(scripts('ECM', 'May'))) {
    const { payload } = run(script, 'Tax Period: May 2026 TCS Credit Received - Summary 27ABCDE1234F1Z5',
      { table: [table, { offsetParent: null }] });
    const data = JSON.parse(Buffer.from(payload, 'base64').toString());
    assert.match(data.context, /May 2026/);
    assert.equal(data.tables.length, 1);
    assert.deepEqual(data.tables[0].head, [[{ t: 'GSTIN', cs: 1, rs: 1 }]]);
    assert.deepEqual(data.tables[0].body, [['27ABCDE1234F1Z5']]);
  }
});

test('Android and Windows use equivalent portal tick scripts including upload confirmation', () => {
  for (const mode of ['GSTR1', 'GSTR2B', 'ECM']) {
    const { android, windows } = scripts(mode, 'November');
    const compact = script => script.replace(/\s+/g, '');
    assert.equal(compact(android), compact(windows), mode);
  }
});

test('Windows: repeated page-ready events do not clear a captured 2B download', () => {
  const body = desktop.split('  injectBlobShim(win) {')[1].split('\n  }')[0];
  const context = vm.createContext({ window: {}, URL: {}, HTMLAnchorElement: { prototype: {} } });
  const win = { webContents: { executeJavaScript(script) {
    vm.runInContext(script, context);
    return Promise.resolve();
  } } };
  const inject = vm.runInNewContext(`(function(win){${body}})`);
  inject(win);
  assert.equal(context.window.__cgBlobB64, '');
  context.window.__cgBlobB64 = 'pending-file';
  inject(win);
  assert.equal(context.window.__cgBlobB64, 'pending-file');
});

test('Android inline fallback accepts JSON/ZIP, not unrelated image blobs', () => {
  const expression = java.split('private void checkInlineBlobIfReady')[1].split('wv.evaluateJavascript(')[1].split(', ready ->')[0];
  const script = vm.runInNewContext(expression);
  for (const [prefix, ready] of [['PK', true], ['\uFEFF {', true], ['[', true], ['PNG', false]]) {
    const window = { __cgBlobB64: Buffer.from(prefix + 'x'.repeat(60)).toString('base64') };
    assert.equal(vm.runInNewContext(script, { window, atob }), ready);
  }
});
