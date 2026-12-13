// Offline, SPA-style registration steps. No live taxpayer data or portal requests.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({viewport:{width:820,height:1050},hasTouch:true});
    page.setDefaultTimeout(4500);
    page.on('pageerror', e => { throw e; });
    await page.route('**/*',r => r.fulfill({contentType:'text/html',body:`<nav><a role="tab" aria-selected="true">Business Details</a></nav>
      <form><section></section><input placeholder="Mobile OTP" id="otp"><input type="checkbox" id="agree"><button>Submit</button></form>`}));
    await page.goto('https://reg.gst.gov.in/registration/');
    await page.evaluate(()=>{
      window.submitted=false;
      document.forms[0].onsubmit=e=>{e.preventDefault();window.submitted=true;};
    });
    for (const file of ['reg-autofill','reg-scan']) await page.addScriptTag({path:path.resolve(__dirname,'../web/js/'+file+'.js')});
    const tap = ()=>page.tap('#__cgRSFillIdentity');
    async function step(key,caption,html) {
      await page.evaluate(([title,html])=>{
        document.querySelector('nav a').textContent=title;
        document.querySelector('section').innerHTML=html;
      },[caption,html]);
      await page.waitForSelector(`#__cgRSFillIdentity[data-step=${key}]`);
    }
    const value = async (id,text)=>assert.equal(await page.inputValue('#'+id),text,id);
    await page.click('#__cgRSExtra summary');
    const data = {panFirst:'Ravi',panLast:'Kumar',fatherFirst:'Ram',gender:'Male',dob:'10/03/1990',panNo:'ABCDE1234F',
      mobile:'9876543210',aadhaarNo:'1234 5678 9012',address:'Residential only',pincode:'123456',firmName:'Test Firm',
      constitution:'Proprietorship',businessAddress:'Office',businessPin:'222222',hsn:'1234',sac:'997212',accountNo:'00123456',
      ifsc:'TEST0001234',signer:'Ravi Kumar',place:'Test City',email:'example@example.org'};
    for (const [key,v] of Object.entries(data)) await page.fill(`input[data-cgkey=${key}]`,v);
    await step('business','Business Details','<input id="tradeName"><label>Constitution of Business<select id="constitution"><option value="">Select</option><option value="p">Proprietorship</option></select></label><input id="pan">');
    await tap(); await value('tradeName','Test Firm'); await value('constitution','p'); await value('pan','');
    await step('promoter','Promoter / Partners',`<input id="firstName"><input id="lastName"><input id="fatherFirstName">
      <input type=date id="dob"><input id="man" type="radio" name="gender" value="M"><input type="radio" name="gender" value="F"><input id="pan"><input id="aadhaarNo"><textarea id="address"></textarea><input type=email placeholder="Email Address" id="email">`);
    await value('email',''); await tap();
    for (const [key,v] of Object.entries({firstName:'Ravi',lastName:'Kumar',fatherFirstName:'Ram',dob:'1990-03-10',pan:data.panNo,aadhaarNo:'123456789012',address:data.address,email:data.email})) await value(key,v);
    assert.equal(await page.isChecked('#man'),true);
    await step('signatory','Authorized Signatory','<input id="mobile"><input id="pan">');
    await tap(); await value('mobile',''); await page.check('#__cgRSSameSigner'); await tap(); await value('mobile',data.mobile);
    await step('promoter','Partners','<input id="pan" value="BBBBB1111B"><input id="firstName">');
    await tap(); await value('firstName','');
    await step('promoter','Partners','<input id="firstName"><input name="firstName"><input hidden id="pan">');
    await tap(); await value('firstName',''); await value('pan','');
    await page.evaluate(()=>window.__cgRegVaultImport('light','bill.pdf','application/pdf','YWJj'));
    await step('principal','Principal Place of Business','<input id="address"><input id="pinCode"><input id="electricityBill" type="file"><input id="proof" type="file">');
    await tap(); await value('address','Office'); await value('pinCode','222222');
    assert.equal(await page.$eval('#electricityBill',el=>el.files[0].name),'bill.pdf');
    assert.equal(await page.$eval('#proof',el=>el.files.length),0);
    await step('goods','Goods and Services','<input id="hsn"><input id="sac">');
    await tap(); await value('hsn',data.hsn); await value('sac',data.sac);
    await page.evaluate(()=>window.__cgRegVaultImport('bank','bank.pdf','application/pdf','YWJj'));
    await step('bank','Bank Accounts','<input id="accountNumber"><input id="ifsc"><input id="passbook" type="file"><input id="confirmAccountNumber">');
    await tap(); await value('accountNumber',data.accountNo); await value('ifsc',data.ifsc); await value('confirmAccountNumber','');
    assert.equal(await page.$eval('#passbook',el=>el.files[0].name),'bank.pdf');
    await step('verification','Verification','<input id="place"><label>Name of Authorized Signatory<select id="signer"><option value="">Select</option><option>Ravi Kumar</option></select></label>');
    await tap(); await value('place',data.place); await value('signer',data.signer);
    await step('unsupported','Additional Places of Business','<input id="address"><input id="pan">');
    await tap(); await value('address',''); await value('pan',''); await value('otp','');
    assert.equal(await page.isChecked('#agree'),false); assert.equal(await page.evaluate(()=>window.submitted),false);
    await page.click('#__cgRSRecSave'); await page.click('#__cgRSNewBtn'); await value('pan','');
    await page.click('.__cgRSRecOpen');
    assert.equal(await page.inputValue('input[data-cgkey=accountNo]'),data.accountNo);
    console.log('Seven Part B steps, unsupported page, saved fields, file placement and no submission passed.');
  } finally { await browser.close(); }
})();
