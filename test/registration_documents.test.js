const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

test('iOS collects all attachment providers and appends separate URL callbacks before unlock', () => {
  const ext = read('ios/CloudGSTShare/ShareViewController.swift');
  const app = read('ios/CloudGST/MainViewController.swift');
  assert.match(ext, /items\.flatMap \{ \$0\.attachments/);
  assert.match(ext, /self\.load\(index \+ 1, into: temp\)/);
  assert.match(app, /pendingShares\.append\(contentsOf: loaded\)/);
  assert.doesNotMatch(app, /case "clearPendingShare":\s*pendingShares.removeAll/);
  for (const src of [app, ext]) assert.match(src, /RegistrationShareGroup\.container/);
  const resolver = read('ios/Shared/RegistrationShareGroup.swift');
  assert.equal(read('ios/project.yml').split('Shared/RegistrationShareGroup.swift').length - 1, 2);
  for (const src of [resolver, read('ios/ShareGroup.entitlements')]) assert.ok(src.includes('group.com.cloudgst.app'));
});

test('Android checks additional ClipData even when EXTRA_STREAM only supplies one file', () => {
  const dir = 'android/app/src/main/java/com/cloudgst/app/';
  const main = read(dir + 'MainActivity.java');
  assert.match(main, /if \(intent.getClipData\(\) != null\)/);
  assert.doesNotMatch(main, /pendingShares\.clear\(\);\s*pendingShares\.addAll/);
  for (const src of [main, read(dir + 'RegBrowserActivity.java')]) assert.match(src, /putExtra\(Intent.EXTRA_ALLOW_MULTIPLE, true\)/);
});

test('partial Android acknowledgement retains a subsequent batch, even with matching filenames', () => {
  const queue = ['YWJj', 'ZGVm'];
  const native = {
    getPendingShareMeta: () => JSON.stringify(queue.map((b64, idx) => ({ idx, size: 3, name: 'photo.jpg', b64Len: b64.length }))),
    getPendingShareChunk: idx => queue[idx],
    clearPendingShareCount(n) { queue.push('Z2hp'); queue.splice(0, n); }
  };
  const src = read('web/js/etsy-parser.js');
  const code = src.slice(src.indexOf('function readNativeSharedFiles('), src.indexOf('let shareWaitTimer'));
  const batch = vm.runInNewContext(code + '\nreadNativeSharedFiles()', { window: { CloudGSTNative: native } });
  assert.deepEqual(Array.from(batch, f => f.b64), ['YWJj', 'ZGVm']);
  assert.deepEqual(queue, ['Z2hp']);
});
