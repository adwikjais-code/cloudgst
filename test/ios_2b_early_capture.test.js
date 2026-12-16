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

// Returns dashboard/search/status API ka asli shape: gstin + fp dono top-level JSON keys,
// lekin docdata/itcsumm nahi hai. capture2b ise "2B JSON" samajh kar capture NAHI karega.
const API_JSON = '{"gstin":"27ABCDE1234F1Z5","fp":"112026","status":"P","recordCount":0}';
const REAL_2B_JSON = '{"data":{"gstin":"27ABCDE1234F1Z5","rtnprd":"112026","docdata":{"b2b":[]}}}';
const REAL_2B_ITC_JSON = '{"data":{"gstin":"27ABCDE1234F1Z5","rtnprd":"112026","itcsumm":{"itcavl":{}}}}';
const REAL_2B_ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(60, 0x41)]);

async function flush(rounds = 4) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
}

// early shim ko ek portal-jaisi duniya me chalao, phir usi window par XHR/fetch/blob response do.
function shimWorld(href) {
  const window = {};
  class FakeXHR {
    constructor() {
      this._l = {};
      this.status = 0;
      this.responseType = '';
      this.response = null;
      this.responseText = '';
    }
    addEventListener(type, fn) {
      (this._l[type] = this._l[type] || []).push(fn);
    }
    send() {
      // Original portal request — shim iske upar apna load-listener lagata hai.
    }
  }
  window.XMLHttpRequest = FakeXHR;
  const fetchCalls = [];
  window.fetch = (url, opts) => {
    const entry = opts || {};
    fetchCalls.push({ url, cloned: false });
    const res = {
      status: entry.status || 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? (entry.contentType || '') : null) },
      clone() {
        fetchCalls[fetchCalls.length - 1].cloned = true;
        return {
          blob: async () => new Blob([entry.body || ''], { type: entry.contentType || 'application/json' })
        };
      }
    };
    return Promise.resolve(res);
  };
  class FakeFileReader {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((ab) => {
        this.result = 'data:application/json;base64,' + Buffer.from(ab).toString('base64');
        if (this.onload) this.onload();
      });
    }
  }
  const URLObj = { createObjectURL: () => 'blob:fixture' };
  const ctx = {
    window,
    location: { href },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    URL: URLObj,
    HTMLAnchorElement: { prototype: { click() {} } },
    FileReader: FakeFileReader,
    TextDecoder,
    Blob,
    btoa,
    atob,
    console
  };
  vm.runInNewContext(earlyShim, ctx);
  return {
    window,
    URL: URLObj,
    fetchCalls,
    async xhr(payload, type = 'blob') {
      const x = new window.XMLHttpRequest();
      x.send(); // shim ke wrapper ke andar load-listener register hota hai
      x.status = 200;
      x.responseType = type;
      if (type === 'blob') x.response = new Blob([payload], { type: 'application/json' });
      else if (type === 'text' || type === '') x.responseText = String(payload);
      else if (type === 'json') x.response = typeof payload === 'string' ? JSON.parse(payload) : payload;
      // Browser event listener me `this` = XHR target hota hai — waisa hi call karo.
      (x._l.load || []).forEach((fn) => fn.call(x));
      await flush();
    },
    async fetchResp(body, contentType = 'application/json') {
      await window.fetch('/api/test', { body, contentType });
      await flush();
    },
    async createObjectURL(payload, type = 'application/json') {
      URLObj.createObjectURL(new Blob([payload], { type }));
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

test('iOS early shim: status API JSON (gstin+fp bina docdata/itcsumm) kahin bhi capture nahi hota', async () => {
  const pre = shimWorld(DASHBOARD);
  await pre.xhr(API_JSON, 'blob');
  await pre.xhr(API_JSON, 'text');
  await pre.xhr(API_JSON, 'json');
  assert.equal(pre.window.__cgBlobB64 || '', '', 'dashboard pre-click API JSON capture nahi hona chahiye');

  const clicked = shimWorld(DASHBOARD);
  clicked.window.__cg2bClick = 1;
  await clicked.xhr(API_JSON, 'blob');
  await clicked.xhr(API_JSON, 'text');
  await clicked.xhr(API_JSON, 'json');
  await clicked.fetchResp(API_JSON);
  assert.equal(clicked.window.__cgBlobB64 || '', '', '2B click ke baad bhi status API JSON capture nahi hona chahiye');

  const offline = shimWorld(OFFLINE);
  await offline.xhr(API_JSON, 'blob');
  await offline.xhr(API_JSON, 'text');
  await offline.xhr(API_JSON, 'json');
  await offline.fetchResp(API_JSON);
  assert.equal(offline.window.__cgBlobB64 || '', '', 'gstr2b offline page par bhi status API JSON capture nahi hona chahiye');
});

test('iOS early shim: asli GSTR-2B JSON (docdata/itcsumm) aur ZIP capture hote hain', async () => {
  const pre = shimWorld(DASHBOARD);
  await pre.xhr(REAL_2B_JSON);
  assert.equal(pre.window.__cgBlobB64 || '', '', 'pre-click dashboard document par capture gate band rehna chahiye');

  const offlineDoc = shimWorld(OFFLINE);
  await offlineDoc.xhr(REAL_2B_JSON, 'blob');
  assert.equal(Buffer.from(offlineDoc.window.__cgBlobB64, 'base64').toString('utf8'), REAL_2B_JSON);

  const offlineItc = shimWorld(OFFLINE);
  await offlineItc.xhr(REAL_2B_ITC_JSON, 'text');
  assert.equal(Buffer.from(offlineItc.window.__cgBlobB64, 'base64').toString('utf8'), REAL_2B_ITC_JSON);

  const offlineJsonObj = shimWorld(OFFLINE);
  await offlineJsonObj.xhr(REAL_2B_JSON, 'json');
  assert.equal(Buffer.from(offlineJsonObj.window.__cgBlobB64, 'base64').toString('utf8'), REAL_2B_JSON);

  const clickedZip = shimWorld(DASHBOARD);
  clickedZip.window.__cg2bClick = 1;
  await clickedZip.xhr(REAL_2B_ZIP, 'blob');
  assert.deepEqual(Buffer.from(clickedZip.window.__cgBlobB64, 'base64'), REAL_2B_ZIP);
});

test('iOS early shim: URL.createObjectURL aur fetch static assets 2B blob ko poison/overwrite nahi karte', async () => {
  const w = shimWorld(OFFLINE);
  await w.createObjectURL(API_JSON, 'application/json');
  await w.createObjectURL('not-a-2b-pdf-content-at-all-1234567890-padding', 'application/pdf');
  assert.equal(w.window.__cgBlobB64 || '', '', 'non-2B createObjectURL blob ignore hona chahiye');

  await w.fetchResp('console.log(1)', 'application/javascript');
  await w.fetchResp('body{}', 'text/css');
  assert.equal(w.fetchCalls[0].cloned, false, 'JS fetch clone nahi hona chahiye');
  assert.equal(w.fetchCalls[1].cloned, false, 'CSS fetch clone nahi hona chahiye');

  await w.fetchResp(REAL_2B_JSON, 'application/json');
  const expected = Buffer.from(REAL_2B_JSON).toString('base64');
  assert.equal(w.window.__cgBlobB64, expected, 'asli 2B fetch response capture hona chahiye');

  // Lock lagne ke baad unrelated blob/itcsumm overwrite nahi kar sakta
  await w.createObjectURL(REAL_2B_ITC_JSON, 'application/json');
  await w.xhr(REAL_2B_ITC_JSON, 'text');
  assert.equal(w.window.__cgBlobB64, expected, 'captured 2B blob baad wale response se overwrite nahi hona chahiye');

  const preDash = shimWorld(DASHBOARD);
  await preDash.fetchResp(REAL_2B_JSON, 'application/json');
  assert.equal(preDash.fetchCalls[0].cloned, false, 'pre-click dashboard fetch clone nahi hona chahiye');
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

test('iOS source: navigationResponse sirf main-frame JSON ko download kare, case-insensitive header & 2xx check ho', () => {
  const block = swift.slice(
    swift.indexOf('decidePolicyFor navigationResponse'),
    swift.indexOf('func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download')
  );
  assert.match(block, /navigationResponse\.isForMainFrame/,
    'subframe (iframe) JSON response ko file mat samjho — warna wahi premature 2B delivery ban jayegi');
  assert.match(block, /value\(forHTTPHeaderField:\s*"Content-Disposition"\)/,
    'Content-Disposition lookup case-insensitive hona chahiye');
  assert.match(block, /\(200\.\.\.299\)\.contains/,
    'non-2xx error responses ko WKDownload me mat badlo');
  assert.match(swift, /downloadDestURLs:\s*\[ObjectIdentifier:\s*URL\]/,
    'concurrent WKDownload destinations ObjectIdentifier se keyed hone chahiye');
  assert.match(swift, /looksLike2bJson/,
    'handleBytes ko 2B mode me docdata/itcsumm verify karna chahiye');
  assert.match(swift, /resetInlineBlobCapture\(\)/,
    'invalid inline blob capture par lock aur buffer reset hona chahiye');
});

test('gstr2b-parser: plain JSON status payload (bina docdata/itcsumm) save nahi hota', () => {
  const { gpMergePortalSaveData } = require(path.join(root, 'web/js/gstr2b-parser.js'));
  const statusJson = JSON.stringify({ gstin: '27ABCDE1234F1Z5', rtnprd: '112026', status: 'P' });
  assert.throws(
    () => gpMergePortalSaveData(null, { gstr2b: { jsonBase64: Buffer.from(statusJson).toString('base64') } }, '2026-27 / 11', '27ABCDE1234F1Z5'),
    /incomplete/i
  );
});
