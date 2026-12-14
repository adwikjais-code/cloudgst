// The standalone app owns its settings. Never read the tracker's client store.
let scriptUrl = localStorage.getItem('registration.url') || '';
function getSyncSecret() { return localStorage.getItem('registration.secret') || ''; }
function openNewRegistration() {
  if (window.regBasket) return window.regBasket.launch([]).catch(()=>alert('Basket नहीं खुली।'));
  if (window.CloudGSTNative?.openReg) return window.CloudGSTNative.openReg();
  window.open('https://reg.gst.gov.in/registration/', '_blank', 'noopener,noreferrer');
}

(() => {
  const $ = id => document.getElementById(id);
  const lock = $('pinLockOverlay'), form = $('unlockForm'), settings = $('syncSettings');
  const key = 'registration.pin.v1';
  let busy = false, hiddenAt = 0;
  function protect() {
    $('workspace').hidden = true;
    settings.hidden = true;
    settings.reset();
    form.reset();
    const first = !localStorage.getItem(key);
    $('pinPrompt').textContent = first ? 'इस डिवाइस के लिए नया PIN बनाएँ' : 'ऐप PIN डालें';
    $('confirmPin').hidden = !first;
    $('unlockButton').textContent = first ? 'PIN बनाएँ' : 'Unlock';
    $('pinError').textContent = '';
    lock.classList.remove('hidden');
  }
  protect();
  $('lockButton').onclick = protect;
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now()-hiddenAt >= 60000) protect();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    try {
      const stored = JSON.parse(localStorage.getItem(key)||'null');
      const pin = $('appPin').value;
      if (!stored && pin !== $('confirmPin').value) return $('pinError').textContent='दोनों PIN मिलाएँ।';
      const salt = stored ? new Uint8Array(stored.salt) : crypto.getRandomValues(new Uint8Array(16));
      const material = await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
      const bits = await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,256);
      const hash = btoa(String.fromCharCode(...new Uint8Array(bits)));
      form.reset();
      if (stored && hash !== stored.hash) return $('pinError').textContent='गलत PIN।';
      if (!stored) localStorage.setItem(key,JSON.stringify({salt:[...salt],hash}));
      lock.classList.add('hidden');
      $('workspace').hidden = false;
      window.cloudGstHandleSharedFiles?.();
    } catch (_) { $('pinError').textContent='PIN नहीं खुला। डिवाइस की स्टोरेज जाँचें।'; }
    finally { busy=false; }
  };
  $('settingsButton').onclick = () => {
    settings.hidden = !settings.hidden;
    settings.reset();
    $('syncUrl').value = scriptUrl;
    $('syncStatus').textContent = scriptUrl ? 'Cloud सेटिंग सेव है। बदलने के लिए दोनों फ़ील्ड भरें।' : '';
    if (!settings.hidden) settings.scrollIntoView({block:'nearest'});
  };
  settings.onsubmit = event => {
    event.preventDefault();
    const url=$('syncUrl').value.trim(), secret=$('syncSecret').value.trim();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)||!secret) {
      $('syncStatus').textContent='Apps Script /exec URL और SYNC_SECRET जाँचें।'; return;
    }
    localStorage.setItem('registration.secret',secret);
    localStorage.setItem('registration.url',url);
    scriptUrl=url;
    $('syncSecret').value='';
    $('syncStatus').textContent='सेव हो गया। अब Open या Save चुनें।';
  };
  $('disconnect').onclick = () => {
    if (!confirm('Cloud सेटिंग हटाएँ? सेव की गई फ़ाइलें नहीं हटेंगी।')) return;
    localStorage.removeItem('registration.secret');
    localStorage.removeItem('registration.url');
    scriptUrl=''; protect();
  };
  window.cloudGstHandleBack = () => {
    if (!lock.classList.contains('hidden')) return false;
    for (const id of ['cloudClose','basketBack','basketClose','shareInboxCloseBtn','settingsButton']) {
      if (id==='settingsButton' && settings.hidden) break;
      if ($(id)?.getClientRects().length) { $(id).click(); return true; }
    }
    protect(); return true;
  };
})();
