// Client-side encryption only. The Apps Script deployment sees random IDs,
// version numbers, timestamps and ciphertext, not client names or documents.
(function () {
  'use strict';
  const b = window.regBasket, $ = id => document.getElementById(id);
  if (!b || !$('regCloud')) return;
  const panel = $('regCloud'), enc = new TextEncoder(), dec = new TextDecoder('utf-8',{fatal:true});
  let key, salt, proof, entries = [], mode, busy = false, epoch = 0, scope;
  const info = text => { $('cloudStatus').textContent = text; };
  const show = id => {
    for (const name of ['cloudUnlock','cloudNameForm','cloudChooser','cloudContinue']) $(name).hidden = name !== id;
  };
  function close() {
    panel.hidden = true; show('');
    $('cloudUnlock').reset(); $('cloudNameForm').reset(); $('cloudList').replaceChildren(); $('cloudSearch').value = '';
    info('');
  }
  function forget() {
    epoch++; key = salt = proof = scope = null; entries = [];
    close(); $('cloudCurrent').textContent = ''; $('cloudDetails').textContent = '';
  }
  async function describe() {
    const draft = await b.draft();
    if (b.locked()) return;
    $('cloudCurrent').textContent = draft?.link ? '📂 '+draft.link.name+' · '+draft.link.id.slice(-6) : '📄 नई Basket';
    const scanner = draft?.scanner;
    $('cloudDetails').textContent = (scanner ? `Scanner: ${Object.keys(scanner.docs).length} प्रकार · ${scanner.shared.length} Shared · ` : '') +
      (draft?.link ? 'पिछला Cloud Save: '+new Date(draft.link.updated).toLocaleString('en-IN') : 'सिर्फ़ इस डिवाइस पर');
  }
  async function task(run) {
    if (busy || b.locked()) return;
    busy = true;
    panel.querySelectorAll('button,input').forEach(el => el.disabled = true);
    try { await run(); }
    catch (err) { if (!b.locked()) info('⚠ '+(err.message || 'Cloud से कनेक्ट नहीं हो पाया।')); }
    finally { busy = false; panel.querySelectorAll('button,input').forEach(el => el.disabled = false); }
  }
  function guard() {
    if (b.locked() || !scope || scope.url !== scriptUrl || scope.secret !== getSyncSecret()) throw Error('Sync settings बदली हैं। दोबारा खोलें।');
  }
  async function call(action, fields) {
    guard();
    const start = epoch;
    // Unlike tracker writes, basket requests must never be queued or blind-retried.
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),90000);
    let result;
    try {
      const response = await fetch(scriptUrl, {signal:controller.signal,method:'POST',redirect:'follow',credentials:'omit',
      headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,...fields,syncSecret:scope.secret})});
    if (!response.ok) throw Error('Cloud उपलब्ध नहीं है। दोबारा कोशिश करें।');
      result = await response.json();
    } finally { clearTimeout(timeout); }
    if (epoch !== start) throw Error('Session बंद हुआ। फिर Sync करें।');
    guard();
    if (result.status !== 'ok') throw Error(result.message || 'Apps Script अपडेट करें।');
    return result;
  }
  const context = name => enc.encode(`CloudGST:registration:v1:${salt}:${name}`);
  async function seal(bytes, name) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(name)},key,bytes);
    const packet = new Uint8Array(data.byteLength+12);
    packet.set(iv);packet.set(new Uint8Array(data),12);
    return b.base64(packet);
  }
  async function unseal(text, name) {
    const packet = b.unbase64(text);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:packet.subarray(0,12),additionalData:context(name)},key,packet.subarray(12)));
    } catch (_) { throw Error('Basket Password गलत है या फ़ाइल अधूरी है।'); }
  }
  const tag = r => r.id+':'+r.rev+':'+r.parts;
  async function loadDirectory() {
    if (!window.crypto?.subtle) throw Error('इस डिवाइस में सुरक्षित encryption उपलब्ध नहीं है।');
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(scriptUrl) || !getSyncSecret()) throw Error('Sheet Sync में Web App URL और SYNC_SECRET सेट करें। नया AppSync script deploy होना चाहिए।');
    if (!scope || scope.url !== scriptUrl || scope.secret !== getSyncSecret()) {
      key = null; scope = {url:scriptUrl,secret:getSyncSecret()};
    }
    const data = await call('basketList');
    if (!data.salt || !Array.isArray(data.entries)) throw Error('नया Apps Script deploy करें।');
    if (salt !== data.salt || (!proof && data.proof)) key = null;
    salt = data.salt; proof = data.proof; entries = data.entries;
    if (!key) {
      info(proof ? 'इस session के लिए Basket Password डालें।' : 'पहली बार: 12 या अधिक अक्षरों का अलग Basket Password बनाएँ।');
      $('cloudRepeatRow').hidden = !!proof;
      show('cloudUnlock');return;
    }
    await proceed();
  }
  $('cloudUnlock').onsubmit = e => {
    e.preventDefault();
    const value = $('cloudPassword').value;
    if (value.length < 12 || (!proof && value !== $('cloudRepeat').value)) return info('कम से कम 12 अक्षर और दोनों passwords एक जैसे हों।');
    $('cloudUnlock').reset();
    task(async () => {
      const start = epoch;
      const material = await crypto.subtle.importKey('raw',enc.encode(value),'PBKDF2',false,['deriveKey']);
      const derived = await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:context('key')},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      if (epoch !== start) return;
      key = derived;
      await proceed();
    });
  };
  async function proceed() {
    try {
      if (proof && dec.decode(await unseal(proof,'proof')) !== 'CloudGST') throw Error('गलत पासवर्ड।');
      for (const entry of entries) entry.meta = JSON.parse(dec.decode(await unseal(entry.header,tag(entry)+':header')));
    } catch (err) { key = null; show('cloudUnlock'); throw err; }
    guard();
    if (mode === 'open' || mode === 'sync') {
      entries.sort((a,b) => b.updated-a.updated);
      info(entries.length ? 'नाम पर टैप करके खोलें। Sync से सिर्फ़ सूची बदलेगी।' : 'कोई Cloud Basket नहीं है। पहले Save As करें।');
      show('cloudChooser'); renderList(); return;
    }
    const active = await b.draft(), link = active?.link;
    const form = window.regWorkbench.export().fields, fields = active?.scanner?.fields || {};
    const scannedName = [fields.panFirst,fields.panMiddle,fields.panLast].filter(Boolean).join(' ');
    if (mode === 'save' && link) {
      if (link.salt !== salt) throw Error('यह दूसरे Sync account की Basket है। Save As इस्तेमाल करें।');
      const latest = entries.find(item => item.id === link.id);
      if (latest?.rev !== link.rev) throw Error('दूसरे डिवाइस पर बदलाव हुआ है। Open करें या Save As से अलग कॉपी रखें।');
      if (!confirm(`“${link.name}” में मौजूदा फ़ाइलें और विवरण अपडेट करें?`)) return close();
      return save(link.id,link.rev,{name:link.name,firm:form.tradeName || fields.firmName || link.firm,mobile:form.mobile || fields.mobile || link.mobile});
    }
    $('cloudName').value = form.legalName || scannedName || link?.name || '';
    $('cloudFirm').value = form.tradeName || fields.firmName || link?.firm || '';
    $('cloudMobile').value = form.mobile || fields.mobile || link?.mobile || '';
    info('Save As · नई अलग कॉपी'); show('cloudNameForm');
  }
  $('cloudNameForm').onsubmit = e => {
    e.preventDefault();
    const meta = {name:$('cloudName').value.trim(),firm:$('cloudFirm').value.trim(),mobile:$('cloudMobile').value.trim()};
    if (!meta.name) return info('Client Name ज़रूरी है।');
    if (entries.some(r => r.meta.name.toLowerCase() === meta.name.toLowerCase()) && !confirm('यह नाम पहले से है। अलग कॉपी बनाएँ?')) return;
    task(()=>save(b.randomId(),'',meta));
  };
  const linkFor = (record,meta) => ({...meta,salt,id:record.id,rev:record.rev,updated:record.updated});
  async function save(id,base,meta) {
    guard(); info('फ़ाइलें एन्क्रिप्ट हो रही हैं…');
    const active = await b.editDraft(()=>true), copy = await b.snapshot();
    if (active.session && !copy.scanner && !confirm('Scanner से कोई डेटा नहीं आया। सिर्फ़ फ़ॉर्म और मूल फ़ाइलें Save करें?')) return close();
    const pan = copy.form.fields.panNo, scanPan = copy.scanner?.fields.panNo;
    if (pan && scanPan && pan.trim().toUpperCase() !== scanPan.trim().toUpperCase()) throw Error('Form और Scanner का PAN अलग है। पहले सही क्लाइंट जाँचें।');
    const data = enc.encode(JSON.stringify(copy));
    const size = 3*1024*1024, parts = Math.ceil(data.length/size);
    if (parts > 64) throw Error('Basket बहुत बड़ी है। कुछ फ़ाइलें अलग Save करें।');
    const record = {id,rev:b.randomId(),parts};
    meta.count = copy.originals.length;
    meta.scans = copy.scanner ? copy.scanner.shared.length + Object.keys(copy.scanner.docs).length : 0;
    const header = await seal(enc.encode(JSON.stringify(meta)),tag(record)+':header');
    const check = proof || await seal(enc.encode('CloudGST'),'proof');
    await call('basketBegin',{...record,base});
    try {
      for (let index=0;index<parts;index++) {
        info(`Cloud Save · ${index+1}/${parts}`);
        const cipher = await seal(data.subarray(index*size,(index+1)*size),tag(record)+':'+index);
        await call('basketPart',{...record,index,cipher});
      }
      const result = await call('basketCommit',{...record,header,proof:check});
      if (result.record?.rev !== record.rev) throw Error('Cloud Save confirm नहीं हुआ। Sync करें।');
      proof = check;
      const changed = await b.editDraft(value => {
        if (value.token !== active.token) return false;
        value.link = linkFor(result.record,meta);
      });
      if (!changed) throw Error('Cloud Save हुआ, लेकिन डिवाइस की Basket बदल गई है। Open से जाँचें।');
      await describe(); show('cloudContinue'); info(`✓ ${meta.name} · ${meta.count} फ़ाइलें और registration data सेव हो गए।`);
    } catch (err) {
      await call('basketAbort',record).catch(()=>{}); throw err;
    }
  }
  async function restore(record) {
    if (!confirm(`“${record.meta.name}” खोलें? अभी के स्थानीय दस्तावेज़ और फ़ॉर्म बदलेंगे। पहले अपने बदलाव Save कर लें।`)) return;
    const decoder = new TextDecoder('utf-8',{fatal:true}), chunks = [];
    for (let index=0; index<record.parts; index++) {
      info(`खुल रहा है · ${index+1}/${record.parts}`);
      const response = await call('basketRead',{id:record.id,rev:record.rev,index});
      chunks.push(decoder.decode(await unseal(response.cipher,tag(record)+':'+index),{stream:true}));
    }
    chunks.push(decoder.decode());
    const copy = JSON.parse(chunks.join(''));
    if (copy.originals?.length !== record.meta.count) throw Error('Basket अधूरी है।');
    guard();
    await b.replace(copy,linkFor(record,record.meta));
    await describe(); close();
    if (typeof switchAppPage === 'function') switchAppPage('newreg');
    await b.open();
  }
  function renderList() {
    const term = $('cloudSearch').value.trim().toLowerCase(), list = $('cloudList');
    list.replaceChildren();
    for (const r of entries) {
      const m = r.meta;
      if (![m.name,m.firm,m.mobile].join(' ').toLowerCase().includes(term)) continue;
      const row = document.createElement('div'), open = document.createElement('button'), sub = document.createElement('small'), del = document.createElement('button');
      open.textContent = m.name;
      sub.textContent = [m.firm,m.mobile,`${m.count} files · ${m.scans || 0} scanner`,new Date(r.updated).toLocaleString('en-IN'),'#'+r.id.slice(-6)].filter(Boolean).join(' · ');
      open.appendChild(sub); open.onclick = () => task(()=>restore(r));
      del.textContent = 'हटाएँ';
      del.onclick = () => task(async () => {
        if (!confirm(`“${m.name}” #${r.id.slice(-6)} को Cloud से हटाएँ? सभी डिवाइस पर यह कॉपी हट जाएगी। स्थानीय फाइलें बचेंगी।`)) return;
        await call('basketDelete',{id:r.id,rev:r.rev});
        await b.editDraft(value => { if (value.link?.id !== r.id) return false; value.link = null; });
        entries = entries.filter(entry=>entry !== r); renderList(); await describe(); info('Cloud कॉपी हटाई गई।');
      });
      row.append(open,del); list.append(row);
    }
    if (!list.children.length) list.textContent = 'कोई फ़ाइल नहीं मिली।';
  }
  function menu(next) {
    if (busy || b.locked()) return;
    mode = next; panel.hidden = false; show(''); info('Cloud में Save या किसी Client की फ़ाइल Open करें।');
    $('cloudSearch').value = '';
    if (!mode) return;
    task(async () => {
      if (mode === 'new') {
        if (!confirm('नई खाली Basket शुरू करें? इस डिवाइस के मौजूदा फ़ॉर्म और दस्तावेज़ बदलेंगे। Cloud कॉपी नहीं हटेगी।')) return close();
        await b.replace({version:1,form:{fields:{}},originals:[]},null); await describe(); close();
        if (typeof switchAppPage === 'function') switchAppPage('newreg');
        return;
      }
      info('Cloud से सूची ला रहे हैं…'); await loadDirectory();
    });
  }
  document.querySelectorAll('[data-case]').forEach(btn => { btn.onclick = ()=>menu(btn.dataset.case); });
  $('cloudSearch').oninput = renderList;
  $('cloudClose').onclick = close;
  $('cloudContinue').onclick = () => {close(); b.open();};
  $('regCloudBar').hidden = false;
  window.regCloud = {menu, describe};
  new MutationObserver(()=>{ if (b.locked()) forget(); else describe(); }).observe($('pinLockOverlay'),{attributes:true,attributeFilter:['class']});
  describe().catch(()=>{});
})();
