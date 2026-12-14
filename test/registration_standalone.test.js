const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {stage}=require('../scripts/stage-registration');
const product=require('../registration/product.json');
for(const [platform,dir] of [['ios','CloudGST/app'],['android','app/src/main/assets/app'],['desktop','app']]) {
  test(`${platform}: GST Registration has its own identity and offline assets`,t=>{
    const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'gst-test-'));
    t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
    const out=stage(platform,tmp);
    const read=name=>fs.readFileSync(path.join(out,name),'utf8');
    const html=read(dir+'/index.html');
    assert.match(html,/__iosPushShareMeta/);
    for(const [,file] of html.matchAll(/(?:src|href)="(?!https?:)([^"]+)"/g)){
      assert.ok(fs.existsSync(path.join(out,dir,file)),file);
    }
    assert.deepEqual(fs.readdirSync(path.join(out,dir,'js')).sort(),['reg-autofill.js','reg-basket.js','reg-cloud.js','reg-scan.js','reg-workbench.js','share-queue.js']);
    if(platform==='ios') {
      assert.ok(read('project.yml').includes(product.id+'.share'));
      assert.ok(read('ShareGroup.entitlements').includes('group.'+product.id));
      assert.ok(read('Shared/RegistrationShareGroup.swift').includes('group.'+product.id));
      assert.match(read('CloudGST/Info.plist'),/RegistrationApp<\/key><true\/>/);
      assert.match(read('CloudGST/LocalAssetServer.swift'),/preferredPort: UInt16 = 18473/);
    } else if(platform==='desktop') {
      const pkg=JSON.parse(read('package.json'));
      assert.equal(pkg.build.appId,product.id);assert.equal(pkg.productName,product.name);
      assert.equal(pkg.name,'gst-registration');
    } else {
      assert.ok(read('app/build.gradle').includes(`applicationId '${product.id}'`));
      assert.match(read('app/src/main/AndroidManifest.xml'),/\$\{applicationId\}\.fileprovider/);
    }
  });
}
