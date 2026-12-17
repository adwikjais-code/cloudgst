"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  classifyPreviewType,
  formatBytes,
  readTextPreview,
  buildFileClipboardCommand
} = require("../desktop/preview-helpers");

const ROOT = path.resolve(__dirname, "..");

describe("Desktop file preview helpers", () => {
  it("classifies preview types accurately", () => {
    assert.equal(classifyPreviewType("GSTR3B_Nov.PDF"), "pdf");
    assert.equal(classifyPreviewType("bill.png"), "image");
    assert.equal(classifyPreviewType("photo.JPEG"), "image");
    assert.equal(classifyPreviewType("data.csv"), "text");
    assert.equal(classifyPreviewType("ret.json"), "text");
    assert.equal(classifyPreviewType("archive.zip"), "other");
    assert.equal(classifyPreviewType("sheet.xlsx"), "other");
  });

  it("formats byte sizes cleanly", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatBytes(200 * 1024), "200 KB");
    assert.equal(formatBytes(2 * 1024 * 1024), "2.00 MB");
  });

  it("pretty-prints small JSON and truncates large text previews", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-prev-"));
    try {
      const jsonFile = path.join(dir, "sample.json");
      fs.writeFileSync(jsonFile, '{"a":1,"b":"ok"}', "utf8");
      const j = readTextPreview(jsonFile);
      assert.equal(j.truncated, false);
      assert.equal(j.prettyJson, true);
      assert.ok(j.text.includes('\n  "a": 1'));

      const bigFile = path.join(dir, "big.csv");
      fs.writeFileSync(bigFile, "a,b\n".repeat(1000), "utf8");
      const b = readTextPreview(bigFile, 1024);
      assert.equal(b.truncated, true);
      assert.ok(b.text.length <= 1024);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes file path via env var (zero shell interpolation) for Windows clipboard copy", () => {
    const tricky = "C:\\Users\\Test\\Downloads\\Bill $'100' [Nov].pdf";
    const spec = buildFileClipboardCommand(tricky);
    assert.equal(spec.command, "powershell.exe");
    assert.ok(spec.args.includes("-STA"));
    assert.ok(spec.args.some((a) => a.includes("SetFileDropList") && a.includes("$env:CG_CLIP_FILE")));
    assert.ok(!spec.args.join(" ").includes("Bill $"), "filename must never be interpolated into PowerShell command");
    assert.equal(spec.env.CG_CLIP_FILE, path.resolve(tricky));
  });

  it("packages all preview files and wires portal-window + main.js download previews", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/package.json"), "utf8"));
    for (const f of ["preview-helpers.js", "preview-window.js", "preview.html", "preload-preview.js"]) {
      assert.ok(pkg.build.files.includes(f), `missing ${f} in build.files`);
    }
    const main = fs.readFileSync(path.join(ROOT, "desktop/main.js"), "utf8");
    const portal = fs.readFileSync(path.join(ROOT, "desktop/portal-window.js"), "utf8");
    const previewWin = fs.readFileSync(path.join(ROOT, "desktop/preview-window.js"), "utf8");
    const previewHtml = fs.readFileSync(path.join(ROOT, "desktop/preview.html"), "utf8");

    assert.ok(main.includes("openPreviewWindow"));
    assert.ok(main.includes("onFileDownloaded"));
    assert.ok(portal.includes("onFileDownloaded"));
    assert.ok(portal.includes('item.once("done"'));
    assert.ok(previewWin.includes("WebContentsView"));
    assert.ok(previewWin.includes("copyFileToClipboard"));
    assert.ok(previewHtml.includes("Share on WhatsApp"));
    assert.ok(previewHtml.includes("window.CloudGSTPreview"));
  });
});
