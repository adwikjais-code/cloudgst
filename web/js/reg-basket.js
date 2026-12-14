// One local working basket, separate from clients, Drive and the GST portal origin.
// Store metadata separately so listing documents never decodes the entire basket.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const button = $('regBasketOpen');
  if (!button || !window.CloudGSTNative?.openRegWithFiles) return;
  const lock = $('pinLockOverlay');
  const locked = () => lock && !lock.classList.contains('hidden');
  const supported = f => /^image\/|^application\/pdf$/i.test(f.mime) || /\.(pdf|png|jpe?g|webp|gif|heic|heif)$/i.test(f.name);
  const dbName = 'cgRegistrationBasket';
  const maxBytes = 20 * 1024 * 1024;
  let rows = [], selected = new Set(), busy = false, previewUrl, pdf, pageNo, generation = 0;

  // Do not keep the DB open: a device reset needs to delete it immediately.
  function transaction(mode, run) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 2);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('state');
        if (request.result.objectStoreNames.contains('items')) return;
        request.result.createObjectStore('items', {keyPath:'id', autoIncrement:true}).createIndex('hash','hash',{unique:true});
        request.result.createObjectStore('content');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['items','content','state'], mode);
        db.close();
        tx.onabort = () => reject(tx.error || new Error('Storage unavailable'));
        try {
          const result = run(tx.objectStore('items'), tx.objectStore('content'), tx.objectStore('state'));
          tx.oncomplete = () => resolve(result?.result);
        } catch (err) { tx.abort(); reject(err); }
      };
    });
  }

  // The scanner shares only the current working copy; saved records, sessions and
  // cloud keys never travel to the GST WebView. Replacing a copy invalidates old callbacks.
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
  const draft = () => transaction('readonly',(_,__,state) => state.get('active'));
  async function editDraft(change) {
    let updated;
    await transaction('readwrite',(_,__,state) => {
      const request = state.get('active');
      request.onsuccess = () => {
        const value = request.result || {token:randomId()};
        if (change(value) === false) return;
        updated = value;
        state.put(value,'active');
      };
    });
    return updated;
  }
  function base64(buffer) {
    const bytes = new Uint8Array(buffer), parts = [];
    for (let off=0; off<bytes.length; off+=24576) parts.push(btoa(String.fromCharCode(...bytes.subarray(off,off+24576))));
    return parts.join('');
  }
  const unbase64 = text => {
    const binary = atob(text), bytes = new Uint8Array(binary.length);
    for (let i=0; i<bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  };
  async function snapshot() {
    if (rows.reduce((sum,row)=>sum+row.size,0) > 144*1024*1024) throw new Error('Basket बहुत बड़ी है। अलग कॉपी बनाएँ।');
    let items, content, active;
    await transaction('readonly',(meta,files,state) => {
      items = meta.getAll(); content = files.getAll(); active = state.get('active');
    });
    const originals = items.result.map((row,i) => {
      const bytes = content.result[i];
      if (!bytes || bytes.byteLength !== row.size) throw new Error('Basket में अधूरी फ़ाइल है।');
      return {name:row.name,mime:row.mime,b64:base64(bytes)};
    });
    return {version:1, originals, form:window.regWorkbench.export(), scanner:active.result?.scanner || null};
  }
  async function replace(copy, link) {
    if (busy || locked() || copy.version !== 1 || !Array.isArray(copy.originals) || !copy.form?.fields) throw new Error('Basket बदल नहीं सके।');
    if (copy.scanner && (!copy.scanner.fields || !copy.scanner.docs || !Array.isArray(copy.scanner.shared))) throw new Error('Scanner डेटा अधूरा है।');
    const files = [];
    for (const file of copy.originals) {
      const bytes = unbase64(file.b64);
      if (!supported(file) || !bytes.length || bytes.length > maxBytes) throw new Error('Basket में गलत फ़ाइल है।');
      const hash = base64(await crypto.subtle.digest('SHA-256',bytes));
      files.push({meta:{name:file.name,mime:file.mime,size:bytes.length,hash},bytes});
    }
    if (locked()) throw new Error('Unlock करके फिर खोलें।');
    await transaction('readwrite',(items,content,state) => {
      items.clear(); content.clear();
      for (const file of files) {
        const put = items.add(file.meta);
        put.onsuccess = () => content.put(file.bytes.buffer,put.result);
      }
      state.put({token:randomId(),link,scanner:copy.scanner || null},'active');
    });
    window.regWorkbench.replace(copy.form);
    close(); await refresh();
  }
  async function launch(batch, part) {
    if (!window.CloudGSTNative.basketBridge) return window.CloudGSTNative.openRegWithFiles(JSON.stringify(batch));
    const active = await editDraft(value => { value.session = randomId(); });
    if (locked()) return;
    const message = {session:active.session, label:active.link?.name || '', scanner:active.scanner, part};
    const payload = base64(new TextEncoder().encode(JSON.stringify(message)));
    // Use the existing chunked attachment transport, never a URL/query string.
    window.CloudGSTNative.openRegWithFiles(JSON.stringify([
      {name:'basket.v1',mime:'application/x-cloudgst-basket',b64:payload}, ...batch
    ]));
  }
  let incoming = '';
  window.__cgBasketChunk = (chunk, first, last) => {
    incoming = first ? chunk : incoming + chunk;
    if (last) {
      const encoded = incoming; incoming = '';
      window.__cgBasketReceive(new TextDecoder().decode(unbase64(encoded)));
    }
  };
  window.__cgBasketReceive = async json => {
    try {
      const {session, scanner} = JSON.parse(json);
      if (!session || !scanner?.fields || !scanner.docs || !Array.isArray(scanner.shared)) return;
      const updated = await editDraft(value => {
        if (value.session !== session) return false;
        value.scanner = scanner;
      });
      if (updated) window.regCloud?.describe();
    } catch (_) { if (!locked()) alert('Scanner data Basket में नहीं आया। खाली जगह जाँचें।'); }
  };

  async function add(files) {
    const batch = new Map();
    for (const f of files) {
      if (!supported(f) || !f.size || f.size > maxBytes) throw new Error('हर Photo / PDF 20 MB तक होनी चाहिए।');
      const bytes = f.arrayBuffer ? await f.arrayBuffer() : Uint8Array.from(atob(f.b64), ch => ch.charCodeAt(0)).buffer;
      if (bytes.byteLength !== f.size) throw new Error('अधूरी फ़ाइल मिली। दोबारा शेयर करें।');
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hash = btoa(String.fromCharCode(...digest));
      if (!batch.has(hash)) batch.set(hash, {f, bytes});
    }
    let added = 0;
    await transaction('readwrite', (items, content) => {
      for (const [hash, {f, bytes}] of batch) {
        const check = items.index('hash').getKey(hash);
        check.onsuccess = () => {
          if (check.result !== undefined) return;
          const put = items.add({hash, name:f.name, mime:f.mime, size:f.size});
          put.onsuccess = () => { content.put(bytes, put.result); added++; };
        };
      }
    });
    await refresh();
    return `${added} जमा हुईं${files.length > added ? ` · ${files.length-added} Duplicate पहले से हैं` : ''} · कुल ${rows.length}`;
  }

  async function refresh() {
    rows = await transaction('readonly', items => items.getAll());
    button.textContent = `📥 Document Basket (${rows.length})`;
    const badge = $('shareBasketOpen');
    if (badge) badge.textContent = `📥 Basket देखें (${rows.length})`;
    $('regBasketCount').textContent = rows.length ? ` · 📥 ${rows.length}` : '';
    if (!panel.hidden) render();
  }

  const panel = document.createElement('div');
  panel.id = 'regBasket';
  panel.hidden = true;
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','true');
  panel.setAttribute('aria-label','Registration Document Basket');
  panel.innerHTML = `
    <div class="basket-card bg-white rounded-2xl shadow-xl">
      <header class="flex items-center justify-between gap-2 px-4 py-3 bg-slate-900 text-white">
        <div><h2 class="font-bold text-sm">📥 Document Basket <span id="basketTotal"></span></h2>
        <p id="basketActiveName" class="text-xs text-slate-300">New Registration · स्थानीय कॉपी</p></div>
        <button type="button" id="basketClose" aria-label="बंद करें" class="px-3 py-2 rounded-xl bg-slate-700">✕</button>
      </header>
      <button type="button" id="basketCloud" class="text-indigo-800 font-bold bg-indigo-50 py-2 text-xs">☁ Client Files · Save / Open</button>
      <div id="basketTools" class="flex items-center justify-between gap-2 px-4 py-2 text-xs font-bold border-b">
        <label class="flex items-center gap-2"><input id="basketAll" type="checkbox"> सभी चुनें</label>
        <input type="file" id="basketPicker" accept="image/*,application/pdf,.pdf" multiple hidden>
        <button type="button" id="basketMore" class="bg-violet-50 text-violet-800 rounded-xl px-3 py-2">＋ और जोड़ें</button>
      </div>
      <div id="basketList" class="divide-y divide-slate-100"></div>
      <div id="basketPreview" hidden>
        <div class="flex items-center gap-3 px-4 py-2 text-xs font-bold">
          <button type="button" id="basketBack">← वापस</button>
          <span id="basketTitle" class="truncate flex-1"></span>
          <button type="button" id="basketPrev" aria-label="पिछला पेज">◀</button>
          <span id="basketPage"></span>
          <button type="button" id="basketNext" aria-label="अगला पेज">▶</button>
        </div>
        <div id="basketMedia" class="bg-slate-100"></div>
      </div>
      <div id="basketStatus" role="status" class="px-4 py-2 text-xs font-semibold text-slate-700"></div>
      <footer id="basketActions" class="px-4 pb-4 space-y-2">
        <button type="button" id="basketSend" class="w-full bg-violet-600 text-white rounded-xl py-3 text-sm font-bold disabled:opacity-50"></button>
        <div class="flex items-center justify-between gap-2 text-xs"><span class="text-slate-500">अगले क्लाइंट से पहले खाली करें।</span>
        <button type="button" id="basketClear" class="text-rose-700 font-bold py-2">सभी हटाएँ</button></div>
      </footer>
    </div>`;
  document.body.appendChild(panel);
  const status = msg => { $('basketStatus').textContent = msg; };
  const storageError = 'फ़ाइलें नहीं पढ़ या जमा कर सके। डिवाइस में खाली जगह जाँचें।';
  function controls() {
    const count = selected.size;
    $('basketAll').checked = !!count && count === rows.length;
    $('basketAll').indeterminate = count > 0 && count < rows.length;
    $('basketSend').textContent = `🪪 ${count} फ़ाइलें New Registration में भेजें`;
    $('basketSend').disabled = busy || !count;
    $('basketAll').disabled = $('basketClear').disabled = busy || !rows.length;
    $('basketMore').disabled = busy;
    panel.querySelectorAll('#basketList input, #basketList button').forEach(el => { el.disabled = busy; });
  }
  function render() {
    const list = $('basketList');
    list.replaceChildren();
    $('basketTotal').textContent = `(${rows.length})`;
    selected = new Set(rows.filter(row => selected.has(row.id)).map(row => row.id));
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'px-5 py-8 text-center text-sm text-slate-600';
      empty.textContent = 'WhatsApp से GST Registration में शेयर करके “New Registration के लिए जमा करें” दबाएँ या यहाँ Photo / PDF जोड़ें।';
      list.appendChild(empty);
    }
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'flex items-center gap-2 px-4 py-2 text-xs';
      line.innerHTML = `<label class="flex items-center gap-2 flex-1 min-w-0"><input type="checkbox"><span class="min-w-0"><strong class="block truncate"></strong><small class="text-slate-500"></small></span></label>
        <button type="button" data-view class="px-3 py-2 font-bold rounded-lg bg-violet-50 text-violet-800">देखें</button>
        <button type="button" data-remove class="px-2 py-2 font-bold text-rose-700">हटाएँ</button>`;
      line.querySelector('strong').textContent = row.name;
      line.querySelector('small').textContent = `${Math.ceil(row.size/1024)} KB`;
      const check = line.querySelector('input');
      check.checked = selected.has(row.id);
      check.onchange = () => { if (check.checked) selected.add(row.id); else selected.delete(row.id); controls(); };
      line.querySelector('[data-view]').onclick = () => preview(row);
      line.querySelector('[data-remove]').onclick = () => remove(row);
      list.appendChild(line);
    }
    controls();
  }
  function back() {
    generation++;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (pdf) pdf.destroy();
    pdf = previewUrl = null;
    $('basketMedia').replaceChildren();
    $('basketPreview').hidden = true;
    for (const id of ['basketTools','basketList','basketActions']) $(id).hidden = false;
    status('');
  }
  function close() {
    back(); panel.hidden = true; selected.clear(); $('basketList').replaceChildren();
  }
  const contentFor = id => transaction('readonly', (_, content) => content.get(id));
  async function drawPage(n) {
    const token = ++generation;
    pageNo = n;
    $('basketPrev').disabled = n <= 1;
    $('basketNext').disabled = n >= pdf.numPages;
    $('basketPage').textContent = `${n}/${pdf.numPages}`;
    try {
      const page = await pdf.getPage(n);
      if (token !== generation) return;
      const size = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:1800 / Math.max(size.width,size.height)});
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width; canvas.height = viewport.height;
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      if (token === generation) { $('basketMedia').replaceChildren(canvas); status(''); }
    } catch (_) { if (token === generation) status('PDF पेज नहीं खुला।'); }
  }
  async function preview(row) {
    back();
    const token = generation;
    for (const id of ['basketTools','basketList','basketActions']) $(id).hidden = true;
    $('basketPreview').hidden = false;
    $('basketTitle').textContent = row.name;
    $('basketPage').textContent = '';
    $('basketPrev').hidden = $('basketNext').hidden = true;
    status('खोल रहे हैं…');
    try {
      const data = await contentFor(row.id);
      if (token !== generation) return;
      if (row.mime === 'application/pdf' || /\.pdf$/i.test(row.name)) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
        const doc = await pdfjsLib.getDocument({data:new Uint8Array(data),isEvalSupported:false}).promise;
        if (token !== generation) return doc.destroy();
        pdf = doc;
        $('basketPrev').hidden = $('basketNext').hidden = doc.numPages === 1;
        drawPage(1);
      } else {
        const img = new Image();
        img.alt = row.name;
        img.onload = () => { if (token === generation) status(''); };
        img.onerror = () => { if (token === generation) status('यह फोटो नहीं खुली।'); };
        previewUrl = URL.createObjectURL(new Blob([data], {type:row.mime}));
        img.src = previewUrl;
        $('basketMedia').replaceChildren(img);
      }
    } catch (_) { if (token === generation) status('Preview नहीं खुला।'); }
  }
  async function action(run) {
    if (busy || locked()) return;
    busy = true; controls(); status('कृपया रुकें…');
    try { await run(); } catch (err) { status(err.name === 'Error' ? err.message : storageError); }
    finally { busy = false; controls(); }
  }
  function remove(row) {
    if (!confirm(row ? `${row.name} Basket से हटाएँ?` : `Basket की सभी ${rows.length} फ़ाइलें हटाएँ?`)) return;
    action(async () => {
      await transaction('readwrite', (items,content) => {
        for (const {id} of row ? [row] : rows) { items.delete(id); content.delete(id); }
      });
      await refresh(); status('Basket से हटा दिया।');
    });
  }
  async function open() {
    if (locked()) return;
    back(); panel.hidden = false; selected.clear();
    try {
      const active = await draft();
      $('basketActiveName').textContent = (active?.link?.name || 'नई Basket') + ' · स्थानीय कॉपी';
      await refresh();
    } catch (_) { status(storageError); }
  }
  button.hidden = false;
  button.onclick = open;
  $('basketCloud').onclick = () => { if (!busy && window.regCloud) { close(); window.regCloud.menu(); } };
  $('basketAll').onchange = e => { selected = new Set(e.target.checked ? rows.map(r => r.id) : []); render(); };
  $('basketClose').onclick = close;
  $('basketClear').onclick = () => remove();
  $('basketBack').onclick = back;
  $('basketPrev').onclick = () => drawPage(pageNo-1);
  $('basketNext').onclick = () => drawPage(pageNo+1);
  $('basketMore').onclick = () => $('basketPicker').click();
  $('basketPicker').onchange = e => {
    const files = Array.from(e.target.files, f => ({name:f.name, mime:f.type, size:f.size, arrayBuffer:()=>f.arrayBuffer()}));
    e.target.value = '';
    if (files.length) action(async () => status(await add(files)));
  };
  $('basketSend').onclick = () => action(async () => {
    const files = rows.filter(row => selected.has(row.id));
    if (!files.length) return;
    const token = generation, batch = [];
    for (const row of files) {
      const data = await contentFor(row.id);
      if (token !== generation || locked()) return;
      if (!data || data.byteLength !== row.size) throw new Error('फ़ाइल अधूरी है। Basket दोबारा खोलें।');
      batch.push({name:row.name, mime:row.mime, b64:base64(data)});
    }
    await launch(batch);
    close(); // Keep originals until the user explicitly removes them.
  });
  if (lock) new MutationObserver(() => { if (locked()) close(); }).observe(lock,{attributes:true,attributeFilter:['class']});
  window.regBasket = {open, close, add, supported, refresh, count:()=>rows.length,
    draft, editDraft, launch, snapshot, replace, randomId, base64, unbase64, locked};
  refresh().catch(() => {});
})();
