const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const swift = fs.readFileSync(path.join(root, 'ios/CloudGST/PhoneFetch.swift'), 'utf8');

// earlyCaptureShimScript ek Swift RAW string (#""" ... """#) hai — file ka text hi final JS hai.
const earlyShim = swift.split('return #"""')[1].split('"""#')[0];
assert.ok(earlyShim && earlyShim.includes('capture2b'), 'earlyCaptureShimScript extract hona chahiye');

const DASHBOARD = 'https://return.gst.gov.in/returns/auth/dashboard';
const OFFLINE = 'https://gstr2b.gst.gov.in/offline';

// Returns dashboard/search API ka asli shape: gstin + fp dono top-level JSON keys.
// capture2b ise "2B JSON" samajh kar __cgBlobB64 me bhar deta hai.
const API_JSON = '{"gstin":"27ABCDE1234F1Z5","fp":"112026","status":"P","recordCount":0}';

async function flush(rounds = 4) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
}

// early shim ko ek portal-jaisi duniya me chalao, phir usi window par XHR response do.
function shimWorld(href) {
  const window = {};
  class FakeXHR {
    constructor() {
      this._l = {};
      this.status = 0;
      this.responseType = '';
      this.response = null;
    }
    addEventListener(type, fn) {
      (this._l[type] = this._l[type] || []).push(fn);
    }
    send() {
      // Original portal request — shim iske upar apna load-listener lagata hai.
    }
  }
  window.XMLHttpRequest = FakeXHR;
  class FakeFileReader {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((ab) => {
        this.result = 'data:application/json;base64,' + Buffer.from(ab).toString('base64');
        if (this.onload) this.onload();
      });
    }
  }
  const ctx = {
    window,
    location: { href },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    URL: { createObjectURL: () => 'blob:fixture' },
    HTMLAnchorElement: { prototype: { click() {} } },
    FileReader: FakeFileReader,
    TextDecoder,
    Blob,
    btoa,
    console
  };
  vm.runInNewContext(earlyShim, ctx);
  return {
    window,
    async xhr(payload) {
      const x = new window.XMLHttpRequest();
      x.send(); // shim ke wrapper ke andar load-listener register hota hai
      x.status = 200;
      x.responseType = 'blob';
      x.response = new Blob([payload], { type: 'application/json' });
      // Browser event listener me `this` = XHR target hota hai — waisa hi call karo.
      (x._l.load || []).forEach((fn) => fn.call(x));
      await flush();
    }
  };
}

// iOS buildTickScript (fetch_parity.test.js wahi extraction use karta hai).
const tickIos = swift
  .split('private func buildTickScript() -> String {')[1]
  .split('"""')[1]
  .replace(/\\\((?:jsQuote\()?(\w+)\)?\)/g, (_, key) =>
    JSON.stringify({ fyLabel: '2026-27', monFull: 'NOVEMBER', monShort: 'NOV' }[key])
  )
  .replaceAll('\\\\', '\\');

function runIosTick(window, href) {
  const document = {
    body: { innerText: '' },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const location = { href };
  const out = vm.runInNewContext(tickIos, {
    window,
    location,
    document,
    Event,
    Blob,
    FileReader: class {},
    btoa,
    atob,
    URL: { createObjectURL: () => 'blob:x' }
  });
  return JSON.parse(out);
}

function select(labels) {
  return {
    options: labels.map((text) => ({ text })),
    selectedIndex: 0,
    innerText: labels.join(' '),
    dispatchEvent() {}
  };
}

test('iOS early shim: returns dashboard/search API ka JSON 2B file capture me nahi aata', async () => {
  const w = shimWorld(DASHBOARD);
  await w.xhr(API_JSON);
  // Agar dashboard API ka JSON yahan aa gaya, to tick script use hi "file" maan lega.
  assert.equal(w.window.__cgBlobB64 || '', '',
    'dashboard document me XHR JSON capture hua — yahi premature 2B delivery ka source hai');
});

test('iOS early shim: gstr2b offline page par file response ab bhi capture hoti hai (regression)', async () => {
  const w = shimWorld(OFFLINE);
  await w.xhr(API_JSON);
  assert.ok(w.window.__cgBlobB64 && w.window.__cgBlobB64.length > 0,
    'gstr2b.gst.gov.in page ka response capture hona chahiye');
});

test('iOS early shim: 2B action (arm2b) ke baad dashboard document me bhi capture allowed hai', async () => {
  const w = shimWorld(DASHBOARD);
  w.window.__cg2bClick = 1; // arm2b() 2B click par set karta hai
  await w.xhr(API_JSON);
  assert.ok(w.window.__cgBlobB64 && w.window.__cgBlobB64.length > 0,
    '2B click ke baad ka capture block nahi hona chahiye');
});

test('iOS integration: dashboard API pollution tick ko CLICKED nahi bana sakti', async () => {
  const w = shimWorld(DASHBOARD);
  await w.xhr(API_JSON);
  const res = runIosTick(w.window, DASHBOARD);
  assert.notEqual(res.t, 'CLICKED',
    'premature CLICKED matlab native side garbage JSON ko GSTR-2B samajh kar deliver kar degi');
  assert.equal(res.t, 'NONE');
});

test('iOS tick: GSTR-2B card click par capture gate arm hota hai (__cg2bClick)', () => {
  const window = {};
  const buttons = [];
  const clicks = [];
  const panel = { innerText: 'GSTR-2A GSTR-2B GSTR-1 GSTR-1A GSTR-3B' };
  function button(title, text) {
    buttons.push({
      offsetParent: {},
      innerText: text,
      parentNode: { innerText: title + ' ' + text, parentNode: panel },
      click: () => clicks.push(title)
    });
  }
  const document = {
    body: { innerText: '' },
    querySelector: () => null,
    querySelectorAll: (s) => (s === 'button,a' ? buttons : s === 'select' ? [fy, months] : [])
  };
  const location = { href: DASHBOARD };
  const fy = select(['2025-26', '2026-27']);
  const months = select(['April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December', 'January', 'February', 'March']);
  button('Search', 'SEARCH');
  button('GSTR-2A', 'DOWNLOAD');
  button('GSTR-2B', 'DOWNLOAD');
  const tick = () =>
    JSON.parse(
      vm.runInNewContext(tickIos, {
        window,
        location,
        document,
        Event,
        Blob,
        FileReader: class {},
        btoa,
        atob,
        URL: { createObjectURL: () => 'blob:x' }
      })
    );
  assert.equal(tick().t, 'SETTING');
  assert.equal(tick().t, 'SEARCHED');
  const third = tick();
  assert.equal(third.t, 'CLICKED');
  assert.deepEqual(clicks, ['Search', 'GSTR-2B']);
  assert.equal(window.__cg2bClick, 1,
    'card click par capture gate arm honi chahiye taaki us document ka aage ka capture ho sake');
});

test('iOS source: navigationResponse sirf main-frame JSON ko download kare', () => {
  const block = swift.slice(
    swift.indexOf('decidePolicyFor navigationResponse'),
    swift.indexOf('func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download')
  );
  assert.match(block, /navigationResponse\.isForMainFrame/,
    'subframe (iframe) JSON response ko file mat samjho — warna wahi premature 2B delivery ban jayegi');
});
