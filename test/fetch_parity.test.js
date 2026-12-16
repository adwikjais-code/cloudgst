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
  const ios = source('ios/CloudGST/PhoneFetch.swift').split(`private func ${method}() -> String {`)[1]
    .split('"""')[1].replace(/\\\(jsQuote\((\w+)\)\)/g, (_, key) => JSON.stringify(args[key])).replaceAll('\\\\', '\\');
  return { android, windows, ios };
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
  test(`${mode}: Android, iOS and Windows select the requested month, not the quarter start`, () => {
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

// Simulate consecutive ticks in the same WebView, including sibling return tiles.
function portal(script, globals={}) {
  const clicks = [], buttons = [], nodes = {}, lists = { 'button,a': buttons };
  const window = {}, document = { body: { innerText: '' }, querySelector: s => nodes[s], querySelectorAll: s => lists[s] || [] };
  const location = {href:'https://return.gst.gov.in/returns/auth/dashboard'};
  const tick = () => JSON.parse(vm.runInNewContext(script, {...globals, window, document, location, Event, atob,
    File: require('node:buffer').File, DataTransfer: class {items={add(){}}} }));
  const panel = {innerText:'GSTR-2A GSTR-2B GSTR-1 GSTR-1A GSTR-3B'};
  function button(title, text) {
    buttons.push({offsetParent:{},innerText:text,parentNode:{innerText:title+' '+text,parentNode:panel},click:()=>clicks.push(title)});
  }
  return {tick, clicks, button, lists, nodes, window, location, document};
}
for (const platform of ['ios','android','windows']) {
  test(`${platform}: search chosen period before opening 2B, skip neighbouring 2A and Excel`, () => {
    const p = portal(scripts('GSTR2B','May')[platform]);
    p.lists.select=[select(['2025-26','2026-27']),select(['April','May'])];
    p.button('Search','SEARCH'); p.button('GSTR-2A','DOWNLOAD'); p.button('GSTR-2B','DOWNLOAD');
    assert.equal(p.tick().t,'SETTING'); assert.equal(p.tick().t,'SEARCHED');
    if (platform === 'ios') p.window.__cgS = 1; // search ke baad ka wait
    assert.equal(p.tick().t,'CLICKED'); assert.deepEqual(p.clicks,['Search','GSTR-2B']);
    p.lists['button,a'].length=0; p.location.href='https://gstr2b.gst.gov.in/';
    p.button('GSTR-2B Excel','GENERATE EXCEL FILE TO DOWNLOAD'); p.button('GSTR-2B JSON','GENERATE JSON FILE TO DOWNLOAD');
    p.tick(); assert.equal(p.clicks.at(-1),'GSTR-2B JSON');
  });
  test(`${platform}: GSTR-1 not 1A, no stale success or processed-with-errors confirmation`, () => {
    const p = portal(scripts('GSTR1','May')[platform]);
    p.lists.select=[select(['2026-27']),select(['May'])]; p.button('Search','SEARCH');
    p.button('GSTR-1A','PREPARE OFFLINE'); p.button('GSTR-1','PREPARE OFFLINE');
    p.tick(); p.tick(); assert.deepEqual(p.clicks,['Search','GSTR-1']);
    p.location.href='https://return.gst.gov.in/returns/auth/gstr1/offline';
    p.document.body.innerText='GSTR-1 Upload';
    p.nodes['input[type="file"]']={dispatchEvent(){}};
    const alert={innerText:'Uploaded successfully',offsetParent:{}};
    p.lists['.alert-success,.alert-info,.alert-danger,.err,.text-danger,.alert-warning']=[alert];
    const tr=p.nodes['table tbody tr']={innerText:'Processed', querySelectorAll(){return [this]}};
    assert.equal(p.tick().t,'UPLOADED_FILE'); p.tick(); assert.equal(p.tick().t,'UP_WAIT');
    alert.innerText='Please wait'; assert.equal(p.tick().t,'UP_WAIT');
    tr.innerText='Processed with errors'; assert.equal(p.tick().t,'UP_ERR');
    tr.innerText='Processed successfully'; assert.equal(p.tick().verified,true);
  });
}

for (const platform of ['ios','android','windows']) {
  test(`${platform}: 2B handles spaced headings, sibling statuses and delayed JSON controls`, { skip: platform === 'ios' && '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, () => {
    const p = portal(scripts('GSTR2B','May')[platform]);
    p.lists.select=[select(['2026-27']),select(['May'])]; p.button('Search','SEARCH');
    assert.equal(p.tick().t,'SEARCHED');
    p.document.body.innerText='GSTR 2A DOWNLOAD GSTR - 2B DOWNLOAD GSTR-3B not generated';
    p.button('GSTR 2A','DOWNLOAD'); p.button('GSTR - 2B','DOWNLOAD');
    assert.equal(p.tick().t,'CLICKED'); assert.deepEqual(p.clicks,['Search','GSTR - 2B']);
    p.location.href='https://gstr2b.gst.gov.in/offline';p.lists.select=[];p.lists['button,a'].length=0;
    p.document.body.innerText='Offline Download for GSTR-2B. Note: If GSTR-2B is not generated, check IMS.';
    p.lists['a,button,span,li']=[{innerText:'Returns Dashboard',offsetParent:{},click(){throw Error('left 2B')}}];
    p.button('Excel','GENERATE EXCEL FILE TO DOWNLOAD'); p.button('JSON','GENERATE JSON FILE TO DOWNLOAD');
    const gen=p.lists['button,a'][1];gen.disabled=true;
    assert.equal(p.tick().t,'DASH');gen.disabled=false;
    assert.equal(p.tick().t,'CLICKED');assert.equal(p.clicks.at(-1),'JSON');
    p.button('JSON file','File 1');p.tick();p.tick();assert.deepEqual(p.clicks.slice(2),['JSON','JSON file']);
  });
  test(`${platform}: genuine 2B errors still stop download`, { skip: platform === 'ios' && '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, () => {
    const p=portal(scripts('GSTR2B','May')[platform]);p.location.href='https://gstr2b.gst.gov.in/';
    p.document.body.innerText='Error! GSTR-2B could not be generated by the System.';
    p.button('JSON','GENERATE JSON FILE TO DOWNLOAD');
    assert.equal(p.tick().t,'CLICKED');
    assert.equal(p.tick().t,'DASH');assert.equal(p.tick().t,'DASH');
    assert.equal(p.tick().t,'NOTGEN');assert.deepEqual(p.clicks,['JSON']);
  });
}

// CloudGST_30.ipa (6.3.72/160): an already rendered result takes precedence
// over SEARCH; search remains available when the first request yields no tile.
for (const platform of ['ios','android','windows']) {
  test(`${platform}: IPA 30 opens the ready return and accepts decorated JSON labels`,()=>{
    const p=portal(scripts('GSTR2B','May')[platform]);
    p.lists.select=[select(['2026-27']),select(['May'])];p.button('Search','SEARCH');
    p.button('GSTR-2B','DOWNLOAD');
    if (platform === 'ios') { assert.equal(p.tick().t,'SEARCHED'); p.window.__cgS = 1; p.clicks.length = 0; } // 6.6.0: pehle Search
    assert.equal(p.tick().t,'CLICKED');
    p.location.href='https://gstr2b.gst.gov.in/offline';p.lists['button,a'].length=0;
    p.button('JSON','↓ Generate JSON File To Download (1)');
    assert.equal(p.tick().t,'CLICKED');p.tick();assert.deepEqual(p.clicks,['GSTR-2B','JSON']);
  });
  test(`${platform}: IPA 30 retries missed Search, then follows Download on the offline page`,()=>{
    const p=portal(scripts('GSTR2B','May')[platform]);
    p.lists.select=[select(['2026-27']),select(['May'])];p.button('Search','SEARCH');
    for(let i=0;i<8 && p.clicks.length<2;i++)p.tick();
    assert.deepEqual(p.clicks,['Search','Search']);
    p.location.href='https://gstr2b.gst.gov.in/offline';p.lists['button,a'].length=0;
    p.button('GSTR-2B','DOWNLOAD');assert.equal(p.tick().t,'CLICKED');
    assert.equal(p.clicks.at(-1),'GSTR-2B');
  });
}

for (const platform of ['ios','android','windows']) {
  test(`${platform}: November 2B help text and stale dashboard notices cannot suppress a real download`, { skip: platform === 'ios' && '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, ()=>{
    const p=portal(scripts('GSTR2B','November')[platform]);
    p.lists.select=[select(['2026-27']),select(['November'])];p.button('Search','SEARCH');
    p.document.body.innerText='Error! There is no record for GSTR 2B for the previous return period';
    p.button('GSTR-2B','DOWNLOAD');
    if (platform === 'ios') { assert.equal(p.tick().t,'SEARCHED'); p.window.__cgS = 1; p.clicks.length = 0; } // 6.6.0: pehle Search
    assert.equal(p.tick().t,'CLICKED');
    p.location.href='https://gstr2b.gst.gov.in/offline';p.lists['button,a'].length=0;
    p.document.body.innerText='Offline Download for GSTR-2B. Help: If GSTR-2B has not been generated, check IMS.';
    p.button('JSON','GENERATE JSON FILE TO DOWNLOAD');assert.equal(p.tick().t,'CLICKED');
    for(let i=0;i<4;i++)assert.equal(p.tick().t,'DASH');
    p.document.body.innerText='Error! GSTR-2B could not be generated by the System.';
    p.button('Ready','File 1');assert.equal(p.tick().t,'CLICKED');
    p.window.__cgBlobB64='UEsD'.repeat(50);assert.notEqual(p.tick().t,'NOTGEN');
    assert.deepEqual(p.clicks,['GSTR-2B','JSON','Ready']);
  });
}

test('iPad: slow November 2B navigation is not interrupted by repeated Download clicks', { skip: '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, ()=>{
  const p=portal(scripts('GSTR2B','November').ios);
  p.lists.select=[select(['2026-27']),select(['October','November'])];p.button('Search','SEARCH');
  assert.equal(p.tick().step,'period');assert.equal(p.tick().step,'search');
  p.button('GSTR-2B','DOWNLOAD');assert.equal(p.tick().step,'card');
  for(let i=0;i<5;i++)assert.equal(p.tick().t,'DASH');
  assert.deepEqual(p.clicks,['Search','GSTR-2B']);
  p.lists['button,a'].length=0;p.location.href='https://gstr2b.gst.gov.in/offline';
  assert.equal(p.tick().step,'offline');p.button('JSON','GENERATE JSON FILE TO DOWNLOAD');
  assert.equal(p.tick().step,'json');p.tick();p.button('File','File 1');assert.equal(p.tick().step,'file');
  assert.deepEqual(p.clicks,['Search','GSTR-2B','JSON','File']);
});

// SHA-256 of the TCS branch in the reference v6.3.98 APK's classes.dex.
// Strip only indent/newlines introduced by Swift and Electron string literals.
for (const platform of ['android','ios','windows']) {
  test(`${platform}: E-Com navigation and table capture match the v6.3.98 APK`,()=>{
    const script=scripts('ECM','November')[platform];
    const start=script.indexOf("if(FY.startsWith('TCS|'))");
    const end="?cl(sv):O('NONE');}";
    const tcs=script.slice(start,script.indexOf(end,start)+end.length).split('\n').map(l=>l.trim()).join('');
    assert.equal(require('crypto').createHash('sha256').update(tcs).digest('hex'),
      '13ec5e05019138e3d3fd10dc597ae3adeb455d3cd832b34951b1a75eb817f17d');
  });
  test(`${platform}: v6.3.98 repeats Search on the next poll and accepts 2B with a GSTR-1 reference`, { skip: platform === 'ios' && '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, ()=>{
    const p=portal(scripts('GSTR2B','November')[platform]);
    p.lists.select=[select(['2026-27']),select(['November'])];p.button('Search','SEARCH');
    assert.equal(p.tick().t,'SEARCHED');assert.equal(p.tick().t,'SEARCHED');
    p.button('GSTR-2A','DOWNLOAD');p.button('GSTR-2B based on GSTR-1/IFF','DOWNLOAD');
    assert.equal(p.tick().t,'CLICKED');assert.equal(p.clicks.at(-1),'GSTR-2B based on GSTR-1/IFF');
  });
  test(`${platform}: v6.3.98 follows Returns Dashboard from a non-download 2B page`,()=>{
    const p=portal(scripts('GSTR2B','November')[platform]);
    p.location.href='https://gstr2b.gst.gov.in/';
    p.lists['a,button,span,li']=[{offsetParent:{},innerText:'Returns Dashboard',click:()=>p.clicks.push('Returns')}];
    assert.equal(p.tick().t,'OPENING');assert.deepEqual(p.clicks,['Returns']);
  });
}

test('iOS and Windows inline download filters match the APK JSON and ZIP check',()=>{
  const ios=source('ios/CloudGST/PhoneFetch.swift');
  const js=ios.split('private func checkInlineBlobIfReady()')[1].split('wv.evaluateJavaScript(')[1].split(') { [weak self]')[0];
  const win=desktop.split('  checkInlineBlobIfReady() {')[1].split('.executeJavaScript(')[1].split(', true)')[0];
  const android=java.split('private void checkInlineBlobIfReady')[1].split('wv.evaluateJavascript(')[1].split(', ready ->')[0];
  for(const expr of [js,win]) assert.equal(JSON.parse(expr),vm.runInNewContext(android));
});

function ipadJson(globals) {
  const p=portal(scripts('GSTR2B','November').ios,globals);
  p.location.href='https://gstr2b.gst.gov.in/offline';
  p.button('Generate','GENERATE JSON FILE TO DOWNLOAD');
  return p;
}

test('iPad: do not dismiss the JSON dialog before opening a delayed decorated link', { skip: '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, ()=>{
  const p=ipadJson();p.tick();
  p.lists['.modal button']=[{offsetParent:{},innerText:'Close',click(){throw Error('dismissed')}}];
  p.button('Excel','Click here to download Excel');p.button('Other','File 10 (1 MB)');
  p.button('November','File - 1 (245 KB)');
  assert.equal(p.tick().step,'file');p.tick();assert.deepEqual(p.clicks,['Generate','November']);
});
test('iPad: retry generation once when idle, not during processing or with a ready file', { skip: '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, ()=>{
  const p=ipadJson();p.tick();p.window.__cG=Date.now()-50000;
  p.document.body.innerText='File generation in progress';p.tick();assert.equal(p.clicks.length,1);
  p.document.body.innerText='';assert.equal(p.tick().step,'retry_json');p.tick();
  p.window.__cG=Date.now()-50000;p.tick();assert.deepEqual(p.clicks,['Generate','Generate']);
  p.button('Ready','Click here to download JSON file (0.5 MB)');p.tick();
  assert.equal(p.clicks.at(-1),'Ready');
  const q=ipadJson();q.tick();q.window.__cG=Date.now()-50000;q.window.__cgBlobB64='UEsD'.repeat(30);q.tick();assert.equal(q.clicks.length,1);
});

// No createObjectURL, anchor click or WebKit download event in these fixtures.
for (const transport of ['xhr','fetch']) {
  test(`iPad: capture direct ${transport} file without consuming the portal response`, { skip: '6.5.8: iOS 2B flow 30.ipa wale par wapas' }, async()=>{
    let resolveFile;
    const received=new Promise(resolve=>{resolveFile=resolve});
    class FileReader {
      async readAsDataURL(blob){
        this.result='data:;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();resolveFile();
      }
    }
    const p=ipadJson({TextDecoder,Blob,FileReader});
    const data=transport==='xhr'?Buffer.from(require('fflate').zipSync({'nov.json':Buffer.from('{"rtnprd":"112026"}')})):
      Buffer.from('{"gstin":"27ABCDE1234F1Z5","rtnprd":"112026","docdata":{}}');
    const reply=new Response(data,{headers:{'content-type':'application/json'}});
    p.window.fetch=()=>Promise.resolve(reply);
    p.window.XMLHttpRequest=class {
      addEventListener(type,handler){this.handler=handler}
      send(){this.status=200;this.responseType='arraybuffer';this.response=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);this.handler()}
    };
    let original;
    p.lists['button,a'][0].click=()=>{
      if(transport==='xhr')new p.window.XMLHttpRequest().send();
      else original=p.window.fetch('/file');
    };
    p.tick();await received;
    assert.equal(p.window.__cgBlobB64,data.toString('base64'));
    if(original)assert.equal(await (await original).text(),data.toString());
  });
}
