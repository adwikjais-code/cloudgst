// Build a separate frontend; do not copy the tracker, sample clients, Apps Script
// source, bookkeeping or filing modules into a registration installation.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root,'build/registration');
function buildRegistration() {
  fs.rmSync(out,{recursive:true,force:true});
  function copy(src, dest) {
    const target = path.join(out,dest);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(root,src),target);
  }
  for (const file of ['app.js','inbox.js','icon.png','registration.css']) copy('registration/'+file,file);
  for (const file of ['reg-workbench','reg-scan','reg-autofill','reg-cloud','reg-basket','share-queue']) {
    copy(`web/js/${file}.js`,`js/${file}.js`);
  }
  for (const file of ['vendor/jsQR.js','vendor/pdf.min.js','vendor/pdf.worker.min.js','vendor/tailwind.min.css','css/design-system.css']) {
    copy('android/app/src/main/assets/app/'+file,file);
  }
  const html = fs.readFileSync(path.join(root,'registration/index.html'),'utf8');
  const tracker = fs.readFileSync(path.join(root,'web/index.html'),'utf8');
  const bridge = tracker.match(/<script>\s*\/\/ CloudGST: iOS[^]*?<\/script>/)?.[0];
  if (!bridge?.includes('__iosPushShareMeta')) throw Error('Missing iOS share bridge');
  fs.writeFileSync(path.join(out,'index.html'),html.replace('<!-- IOS_SHARE_BRIDGE -->',()=>bridge));
}
if (require.main === module) buildRegistration();
module.exports = {buildRegistration};
