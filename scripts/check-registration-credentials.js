// Reproduce the iPad portal masthead, inactive next step and late-rendered Part A controls.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport:{width:1254,height:880},hasTouch:true});
    page.setDefaultTimeout(4000);
    await page.route('**/*', r => r.fulfill({contentType:'text/html',body:`
      <h1>Goods and Services Tax</h1><h2>Government of India, States and Union Territories</h2>
      <nav><ul><li class="active">Services</li></ul></nav>
      <h4 class="step active">1 User Credentials</h4><h4>2 OTP Verification</h4>
      <main><h3>New Registration</h3><form>
        <label><input type=radio name=reg checked>New Registration</label>
        <label><input type=radio id=trn name=reg>Temporary Reference Number (TRN)</label>
        <div><label>I am a *</label><select id=role><option>Select</option><option>Taxpayer</option><option>Other</option></select></div>
        <div><label>State/UT *</label><select id=state><option>Select</option></select></div>
        <section></section></form></main>`}));
    await page.goto('https://reg.gst.gov.in/registration/');
    const section = `<div><label>Legal Name of the Business (As mentioned in PAN)</label><input id=lgnm></div>
        <div><label>Permanent Account Number (PAN)</label><input id=pan></div>
        <input id=em type=email><div><label>Mobile Number</label><input type=tel id=mobno></div>`;
    await page.evaluate(html=>{
      document.querySelector('section').innerHTML=html;
      document.querySelector('#state').add(new Option('Uttar Pradesh','UP'));
    },section);
    for (const file of ['reg-autofill','reg-scan']) await page.addScriptTag({path:path.resolve(__dirname,'../web/js/'+file+'.js')});
    const key = () => page.evaluate(()=>window.__cgRegistrationPage().key);
    assert.equal(await key(),'registration');
    const val = (id) => page.inputValue('#'+id);
    assert.equal(await val('role'),'Taxpayer'); assert.equal(await val('state'),'UP'); assert.ok((await val('em')).includes('@'));
    for (const [k,v] of Object.entries({panFirst:'Test',panLast:'Person',panNo:'ABCDE1234F',mobile:'9876543210'})) await page.fill(`input[data-cgkey=${k}]`,v);
    // Angular rebuilds the form and resets the defaults after the initial timer has completed.
    await page.evaluate(html=>{
      document.querySelector('section').innerHTML=html;
      document.querySelector('#role').selectedIndex=0;
      document.querySelector('#state').selectedIndex=0;
    },section);
    await page.tap('#__cgRSFillIdentity');
    assert.equal(await val('lgnm'),'Test Person'); assert.equal(await val('pan'),'ABCDE1234F'); assert.equal(await val('mobno'),'9876543210');
    assert.equal(await val('role'),'Taxpayer'); assert.equal(await val('state'),'UP'); assert.ok((await val('em')).includes('@'));
    await page.selectOption('#role','Other'); await page.fill('#em','manual@example.org'); await page.tap('#__cgRSFillIdentity');
    assert.equal(await val('role'),'Other'); assert.equal(await val('em'),'manual@example.org');
    await page.evaluate(()=>{
      document.querySelector('section').replaceChildren();
      document.querySelector('#state').id='dropdown2';
      document.querySelector('#dropdown2').previousElementSibling.remove();
    });
    assert.equal(await key(),'registration');
    await page.check('#trn'); assert.equal(await key(),'unsupported');
    await page.evaluate(()=>{document.querySelector('main').innerHTML='<h3>OTP Verification</h3><input id=mobileOtp>';});
    assert.equal(await key(),'unsupported'); await page.tap('#__cgRSFillIdentity'); assert.equal(await val('mobileOtp'),'');
    await page.evaluate(()=>{document.querySelector('main').innerHTML='<h3>Goods and Services</h3><input id=hsn>';document.querySelectorAll('.step,h4').forEach(e=>e.remove());});
    assert.equal(await key(),'goods');
    console.log('Portal header, credentials, re-rendered defaults, manual edits, TRN, OTP and goods passed.');
  } finally { await browser.close(); }
})();
