const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

test('iPad top-bar X preserves the scanner and form until the destructive action', () => {
  const src = read('ios/CloudGST/RegBrowserViewController.swift');
  assert.match(src, /closeBtn\.addTarget\(self, action: #selector\(closeTapped\)/);
  const handler = src.split('@objc private func closeTapped() {')[1].split('\n    }')[0];
  assert.match(handler, /keepEditing = UIAlertAction\(title: "No · नहीं", style: \.cancel\)/);
  assert.match(handler, /preferredAction = keepEditing/);
  const yes = handler.match(/title: "Yes · हाँ", style: \.destructive\) \{[\s\S]*?\n        \}\)/);
  assert.ok(yes);
  assert.match(yes[0], /removeScriptMessageHandler[\s\S]+presenter\.dismiss/);
  assert.doesNotMatch(handler.replace(yes[0], ''), /removeScriptMessageHandler|\.dismiss\(/);
  assert.match(handler, /present\(alert, animated: true\)/);
  const workflow = read('.github/workflows/ios.yml');
  assert.match(workflow, /xcodebuild/);
  assert.doesNotMatch(workflow, /cp ios\/prebuilt\/CloudGST_Latest\.ipa CloudGST\.ipa/);
});

test('Android registration only finishes on Yes, not X, Escape or final Back', () => {
  const src = read('android/app/src/main/java/com/cloudgst/app/RegBrowserActivity.java');
  assert.match(src, /close\.setOnClickListener\(v -> confirmClose\(\)\)/);
  assert.match(src, /KEYCODE_ESCAPE\) \{\s*confirmClose\(\)/);
  assert.match(src, /web\.goBack\(\);\s*\} else \{\s*confirmClose\(\)/);
  assert.match(src, /setNegativeButton\("No · नहीं", null\)/);
  assert.match(src, /setPositiveButton\("Yes · हाँ", \(dialog, which\) -> finish\(\)\)/);
  assert.equal(src.match(/\bfinish\(\)/g).length, 1);
});

test('Windows registration close is vetoed for No or dismissal, allowed for Yes', () => {
  const src = read('desktop/main.js');
  const body = src.split('regWin.on("close", event => {')[1].split('\n      });')[0];
  for (const answer of [0, -1, 1]) {
    let prevented = false;
    const dialog = { showMessageBoxSync(win, options) {
      assert.equal(options.cancelId, 0);
      assert.equal(options.defaultId, 0);
      return answer;
    } };
    vm.runInNewContext(body, { regWin: {}, dialog, event: { preventDefault() { prevented = true; } } });
    assert.equal(prevented, answer !== 1);
  }
});
