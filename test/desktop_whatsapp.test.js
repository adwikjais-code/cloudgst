"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { toWhatsAppDesktopUrl, buildWhatsAppProtocolUrl } = require("../desktop/whatsapp-link");

const ROOT = path.resolve(__dirname, "..");

describe("Desktop WhatsApp link redirect", () => {
  it("converts wa.me links to whatsapp://send with %20 encoding", () => {
    assert.equal(
      toWhatsAppDesktopUrl("https://wa.me/919876543210?text=Hello%20world"),
      "whatsapp://send?phone=919876543210&text=Hello%20world"
    );
    assert.equal(
      toWhatsAppDesktopUrl("https://wa.me/+919876543210?text=Namaste%20ji%0ATotal%20%E2%82%B9500"),
      "whatsapp://send?phone=919876543210&text=" + encodeURIComponent("Namaste ji\nTotal ₹500")
    );
    assert.equal(
      toWhatsAppDesktopUrl("https://wa.me/919876543210"),
      "whatsapp://send?phone=919876543210"
    );
    assert.equal(
      toWhatsAppDesktopUrl("https://wa.me/?text=Due+List"),
      "whatsapp://send?text=Due%20List"
    );
    assert.equal(
      toWhatsAppDesktopUrl("https://www.wa.me/919876543210?text=Hi"),
      "whatsapp://send?phone=919876543210&text=Hi"
    );
    assert.equal(toWhatsAppDesktopUrl("https://wa.me/"), "whatsapp://send");
  });

  it("converts api.whatsapp.com and web.whatsapp.com send URLs and preserves whatsapp://", () => {
    assert.equal(
      toWhatsAppDesktopUrl("https://api.whatsapp.com/send?phone=+91%2098765-43210&text=Hi%20there"),
      "whatsapp://send?phone=919876543210&text=Hi%20there"
    );
    assert.equal(
      toWhatsAppDesktopUrl("https://web.whatsapp.com/send?phone=919876543210&text=Test"),
      "whatsapp://send?phone=919876543210&text=Test"
    );
    assert.equal(
      toWhatsAppDesktopUrl("whatsapp://send?phone=919876543210&text=Already"),
      "whatsapp://send?phone=919876543210&text=Already"
    );
  });

  it("returns null for non-WhatsApp or invalid URLs", () => {
    assert.equal(toWhatsAppDesktopUrl("https://services.gst.gov.in/services/login"), null);
    assert.equal(toWhatsAppDesktopUrl("mailto:test@example.com"), null);
    assert.equal(toWhatsAppDesktopUrl("tel:+919876543210"), null);
    assert.equal(toWhatsAppDesktopUrl(""), null);
    assert.equal(toWhatsAppDesktopUrl("not a url"), null);
  });

  it("buildWhatsAppProtocolUrl omits empty params cleanly", () => {
    assert.equal(buildWhatsAppProtocolUrl("", ""), "whatsapp://send");
    assert.equal(buildWhatsAppProtocolUrl("", "Hello ji"), "whatsapp://send?text=Hello%20ji");
  });

  it("packages whatsapp-link.js and wires openExternalSmart in main.js", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/package.json"), "utf8"));
    assert.ok(pkg.build.files.includes("whatsapp-link.js"));
    const main = fs.readFileSync(path.join(ROOT, "desktop/main.js"), "utf8");
    assert.ok(main.includes("openExternalSmart"));
    assert.ok(main.includes("toWhatsAppDesktopUrl"));
    assert.ok(main.includes("whatsapp://"));
    const previewWin = fs.readFileSync(path.join(ROOT, "desktop/preview-window.js"), "utf8");
    assert.ok(previewWin.includes("buildWhatsAppProtocolUrl"));
  });
});
