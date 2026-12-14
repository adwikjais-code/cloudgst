// Stage isolated projects from the shared native WebView, OCR and share bridges.
// Never mutate CloudGST's signed IDs, assets or build output.
const fs = require('node:fs');
const path = require('node:path');
const product = require('../registration/product.json');
const root = path.resolve(__dirname,'..');
const assets = path.join(root,'build/registration');
function stage(platform, base=path.join(root,'build')) {
  if (!['ios','android','desktop'].includes(platform)) throw Error('Choose ios, android or desktop');
  const out = path.join(base,'registration-'+platform);
  const file = rel=>path.join(out,rel);
  const copy = (src,dst)=>fs.cpSync(path.join(root,src),file(dst),{recursive:true});
  function edit(rel, changes) {
    let text=fs.readFileSync(file(rel),'utf8');
    for (const [from,to] of changes) {
      if (!(typeof from === 'string' ? text.includes(from) : text.match(from))) throw Error(`${rel}: missing ${from}`);
      text=text.replaceAll(from,to);
    }
    fs.writeFileSync(file(rel),text);
  }
  if (!fs.existsSync(path.join(assets,'js/reg-scan.js'))) throw Error('Run npm run build:web first');
  fs.rmSync(out,{recursive:true,force:true});
  fs.cpSync(path.join(root,platform),out,{recursive:true,filter:src=>{
    const rel=path.relative(path.join(root,platform),src).split(path.sep).join('/');
    return !['build','app/build','app/src/main/assets/app','CloudGST/app','app/.gradle','node_modules','dist','prebuilt','.gradle','local.properties','CloudGST.xcodeproj'].includes(rel) && !(platform==='desktop' && rel==='app');
  }});
  const {name,id,version,build}=product;
  if (platform==='android') {
    fs.cpSync(assets,file('app/src/main/assets/app'),{recursive:true});
    // Java namespace stays the same; Android app data and provider authority use applicationId.
    edit('app/build.gradle',[["applicationId 'com.cloudgst.app'",`applicationId '${id}'`],[/versionCode \d+/g,`versionCode ${build}`],[/versionName '[^']+'/g,`versionName '${version}'`]]);
    edit('app/src/main/AndroidManifest.xml', [['android:label="CloudGST"',`android:label="${name}"`],['<data android:mimeType="*/*" />','<data android:mimeType="image/*" />\n                <data android:mimeType="application/pdf" />']]);
    edit('app/src/main/res/values/strings.xml',[['>CloudGST<',`>${name}<`]]);
    copy('registration/icon.png','app/src/main/res/drawable-nodpi/splash_logo.png');
    for(const density of ['mdpi','hdpi','xhdpi','xxhdpi','xxxhdpi']) {
      for(const suffix of ['','_fg','_round'])copy('registration/icon.png',`app/src/main/res/mipmap-${density}/ic_launcher${suffix}.png`);
    }
  } else if(platform==='ios') {
    fs.cpSync(assets,file('CloudGST/app'),{recursive:true});
    copy('registration/icon.png','CloudGST/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png');
    const ids=['com.cloudgst.app',id];
    edit('project.yml',[ids,[/MARKETING_VERSION: "[^"]+"/g,`MARKETING_VERSION: "${version}"`],[/CURRENT_PROJECT_VERSION: "\d+"/g,`CURRENT_PROJECT_VERSION: "${build}"`]]);
    for(const rel of ['ShareGroup.entitlements','Shared/RegistrationShareGroup.swift','CloudGST/GstOtpEngine.swift','Tests/ShareGroupCheck.swift']) edit(rel,[ids]);
    edit('CloudGST/Info.plist',[ids,['CloudGST',name],['<key>CFBundleDisplayName</key>','<key>RegistrationApp</key><true/>\n  <key>CFBundleDisplayName</key>']]);
    edit('CloudGST/LocalAssetServer.swift',[['18472','18473']]);
    edit('CloudGST/MainViewController.swift',[['"CloudGST"',`"${name}"`]]);
    edit('CloudGSTShare/Info.plist',[['CloudGST Share',name]]);
    edit('CloudGSTShare/ShareViewController.swift',[['CloudGST.ipa','GST-Registration.ipa'],['CloudGST',name]]);
  } else {
    fs.cpSync(assets,file('app'),{recursive:true});
    for (const icon of ['icon.png','icon.ico']) copy('registration/'+icon,icon);
    const pkg=JSON.parse(fs.readFileSync(file('package.json'),'utf8'));
    Object.assign(pkg,{name:'gst-registration',productName:name,version,description:'GST registration workbench, document scanner and encrypted client files'});
    Object.assign(pkg.build,{appId:id,productName:name});
    Object.assign(pkg.build.nsis,{shortcutName:name,artifactName:'GST-Registration-Setup.exe'});
    pkg.build.portable.artifactName='GST-Registration-Portable.exe';
    fs.writeFileSync(file('package.json'),JSON.stringify(pkg,null,2));
  }
  return out;
}
if(require.main===module)console.log(stage(process.argv[2]));
module.exports={stage};
