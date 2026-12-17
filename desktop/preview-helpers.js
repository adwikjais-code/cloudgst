"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const PDF_EXTS = new Set([".pdf"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const TEXT_EXTS = new Set([".csv", ".json", ".txt", ".xml", ".log"]);

const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

function classifyPreviewType(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (PDF_EXTS.has(ext)) return "pdf";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (TEXT_EXTS.has(ext)) return "text";
  return "other";
}

function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n >= 100 * 1024 ? 0 : 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function readTextPreview(filePath, maxBytes = MAX_TEXT_PREVIEW_BYTES) {
  const abs = path.resolve(String(filePath || ""));
  const stat = fs.statSync(abs);
  const readLen = Math.min(stat.size, Math.max(1024, maxBytes));
  const fd = fs.openSync(abs, "r");
  let buf;
  try {
    buf = Buffer.alloc(readLen);
    const bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
    buf = buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
  const truncated = stat.size > readLen;
  let text = buf.toString("utf8");
  let prettyJson = false;
  if (!truncated && path.extname(abs).toLowerCase() === ".json") {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
      prettyJson = true;
    } catch (_) {}
  }
  return { text, truncated, prettyJson, sizeBytes: stat.size };
}

function buildFileClipboardCommand(filePath) {
  return {
    command: "powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-Command",
      "Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; [void]$c.Add($env:CG_CLIP_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($c)"
    ],
    env: { CG_CLIP_FILE: path.resolve(String(filePath || "")) }
  };
}

function copyFileToClipboard(filePath) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve({ ok: false, reason: "unsupported_platform" });
      return;
    }
    const spec = buildFileClipboardCommand(filePath);
    execFile(
      spec.command,
      spec.args,
      {
        env: Object.assign({}, process.env, spec.env),
        windowsHide: true,
        timeout: 8000
      },
      (err) => {
        if (err) resolve({ ok: false, reason: err.message || "clipboard_error" });
        else resolve({ ok: true });
      }
    );
  });
}

module.exports = {
  classifyPreviewType,
  formatBytes,
  readTextPreview,
  buildFileClipboardCommand,
  copyFileToClipboard,
  MAX_TEXT_PREVIEW_BYTES
};
