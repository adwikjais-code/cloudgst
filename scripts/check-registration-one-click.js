// Offline form fixture; never submit anything to the GST portal.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport:{width:820,height:1050}, hasTouch:true});
    page.setDefaultTimeout(5000);
    await page.route('**/*', r => r.fulfill({contentType:'text/html',body:`<form>
      <label>I am a<select id="role"><option>Select</option><option>Taxpayer</option></select></label>
      <label>State<select id="state"><option>Select</option><option>Uttar Pradesh</option></select></label>
      <input id="email" type="email"><br>
      <input hidden placeholder="PAN"><input id="otp" placeholder="Mobile OTP">
      <label for="legal">Legal Name of the Business (As mentioned in PAN)</label><input id="legal"><br>
      <div><label>Permanent Account Number (PAN)</label><input id="identifier" maxlength="10"></div>
      <input id="phone" aria-label="Mobile Number" type="tel"><input id="tradeName"><input id="captcha">
      <button>Submit</button></form>`}));
    await page.goto('https://reg.gst.gov.in/registration/');
    await page.evaluate(()=>{
      window.changes=[]; window.submits=0;
      document.forms[0].onchange=e=>window.changes.push(e.target.id);
      document.forms[0].onsubmit=e=>{e.preventDefault();window.submits++;};
    });
    for (const file of ['reg-autofill','reg-scan']) await page.addScriptTag({path:path.resolve(__dirname,'../web/js/'+file+'.js')});
    const defaults = () => page.evaluate(()=>['role','state','email'].map(id=>document.getElementById(id).value));
    const before = await defaults();
    assert.deepEqual(before.slice(0,2),['Taxpayer','Uttar Pradesh']);
    assert.ok(before[2].includes('@'));
    const set = (key,v)=>page.fill(`input[data-cgkey=${key}]`,v);
    const tap = ()=>page.tap('#__cgRSFillIdentity');
    await set('fatherFirst','Father'); await set('firmName','Other name'); await set('aadhaarFirst','Aadhaar');
    await set('panNo','abcde1234f'); await set('mobile','+91 98765 43210'); await set('panFirst','  Ravi ');
    for (const id of ['legal','identifier','phone']) assert.equal(await page.inputValue('#'+id),'');
    await tap();
    assert.equal(await page.inputValue('#legal'),'Ravi');
    assert.equal(await page.inputValue('#identifier'),'ABCDE1234F');
    assert.equal(await page.inputValue('#phone'),'9876543210');
    assert.deepEqual(await page.evaluate(()=>window.changes.slice(-3)),['legal','identifier','phone']);
    await set('panLast',' Sharma '); await tap();
    assert.equal(await page.inputValue('#legal'),'Ravi Sharma');
    await set('panMiddle',' Kumar '); await tap();
    assert.equal(await page.inputValue('#legal'),'Ravi Kumar Sharma');
    assert.deepEqual(await defaults(),before);
    await page.fill('#phone','8888888888'); await tap();
    assert.equal(await page.inputValue('#phone'),'8888888888');
    for (const id of ['otp','tradeName','captcha']) assert.equal(await page.inputValue('#'+id),'');
    assert.equal(await page.evaluate(()=>window.submits),0);
    // A different PAN must block the entire identity fill, even on a previously autofilled form.
    await page.fill('#identifier','ZZZZZ9999Z');
    await page.fill('#phone',''); await page.fill('#legal',''); await tap();
    assert.equal(await page.inputValue('#identifier'),'ZZZZZ9999Z');
    assert.equal(await page.inputValue('#legal'),''); assert.equal(await page.inputValue('#phone'),'');
    assert.match(await page.textContent('#__cgRSStatus'),/PAN अलग/);
    await page.fill('#identifier','ABCDE1234F');
    await page.evaluate(()=>document.querySelector('#role').parentElement.outerHTML =
      '<label><input type=radio name=role value=taxpayer>Taxpayer</label><label><input type=radio name=role value=other checked>Other</label>');
    await tap();
    assert.equal(await page.inputValue('input[name=role]:checked'),'other');
    assert.equal(await page.inputValue('#phone'),'9876543210');
    await page.evaluate(()=>document.querySelector('input[name=role]:checked').checked=false);
    await tap(); assert.equal(await page.inputValue('input[name=role]:checked'),'taxpayer');
    console.log('Different PAN blocked; manual radio selection and empty role default passed.');
    console.log('One click: 1/2/3 PAN name parts, PAN, mobile, defaults, manual corrections and no submission passed.');
  } finally { await browser.close(); }
})();
