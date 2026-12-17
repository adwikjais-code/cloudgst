"use strict";

const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { BrowserWindow, WebContentsView, ipcMain, shell, clipboard } = require("electron");
const {
  classifyPreviewType,
  formatBytes,
  readTextPreview,
  copyFileToClipboard
} = require("./preview-helpers");
const { buildWhatsAppProtocolUrl } = require("./whatsapp-link");

const BAR_HEIGHT = 52;
const previewEntries = new Map();
let ipcRegistered = false;
let activePreviewWin = null;

function registerPreviewIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  const entryFor = (ev) => previewEntries.get(ev.sender.id) || null;

  ipcMain.handle("cg:previewInfo", (ev) => {
    const entry = entryFor(ev);
    if (!entry) return null;
    const { filePath, type } = entry;
    let sizeBytes = 0;
    try { sizeBytes = fs.statSync(filePath).size; } catch (_) {}
    const info = {
      filePath,
      fileName: path.basename(filePath),
      ext: path.extname(filePath).toLowerCase(),
      type,
      sizeBytes,
      sizeLabel: formatBytes(sizeBytes),
      fileUrl: pathToFileURL(filePath).href,
      text: "",
      truncated: false
    };
    if (type === "text") {
      try {
        const res = readTextPreview(filePath);
        info.text = res.text;
        info.truncated = res.truncated;
      } catch (e) {
        info.text = `File read failed: ${e && e.message ? e.message : e}`;
      }
    }
    return info;
  });

  ipcMain.handle("cg:previewShareWhatsApp", async (ev) => {
    const entry = entryFor(ev);
    if (!entry) return { copied: false, openedApp: false };
    const { filePath, shareText } = entry;
    const clipRes = await copyFileToClipboard(filePath);
    if (!clipRes.ok) {
      if (shareText) {
        try { clipboard.writeText(String(shareText)); } catch (_) {}
      }
      try { shell.showItemInFolder(filePath); } catch (_) {}
    }
    const waProto = buildWhatsAppProtocolUrl("", shareText || "");
    let openedApp = false;
    try {
      await shell.openExternal(waProto);
      openedApp = true;
    } catch (_) {
      const webWa = shareText
        ? `https://wa.me/?text=${encodeURIComponent(shareText)}`
        : "https://web.whatsapp.com/";
      shell.openExternal(webWa).catch(() => {});
    }
    return { copied: clipRes.ok, openedApp };
  });

  ipcMain.handle("cg:previewShowInFolder", (ev) => {
    const entry = entryFor(ev);
    if (entry) {
      try { shell.showItemInFolder(entry.filePath); } catch (_) {}
    }
    return { ok: true };
  });

  ipcMain.handle("cg:previewOpenExternal", async (ev) => {
    const entry = entryFor(ev);
    if (!entry) return { ok: false, error: "File not found" };
    try {
      const err = await shell.openPath(entry.filePath);
      if (err) return { ok: false, error: err };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : "Open failed" };
    }
  });

  ipcMain.handle("cg:previewPrint", (ev) => {
    const entry = entryFor(ev);
    if (!entry) return { ok: false };
    if (entry.type === "pdf" && entry.pdfView && !entry.pdfView.webContents.isDestroyed()) {
      try {
        entry.pdfView.webContents.print();
        return { ok: true, mode: "pdf" };
      } catch (_) {}
    }
    return { ok: true, mode: "dom" };
  });

  ipcMain.on("cg:previewClose", (ev) => {
    const win = BrowserWindow.fromWebContents(ev.sender);
    if (win && !win.isDestroyed()) win.close();
  });
}

function openPreviewWindow({ filePath, shareText = "", parent = null, iconPath } = {}) {
  const abs = path.resolve(String(filePath || ""));
  if (!filePath || !fs.existsSync(abs)) return null;
  registerPreviewIpc();

  // iPad Quick Look parity: replace prior preview so windows don't stack up
  if (activePreviewWin && !activePreviewWin.isDestroyed()) {
    try { activePreviewWin.close(); } catch (_) {}
    activePreviewWin = null;
  }

  const type = classifyPreviewType(abs);
  const win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 720,
    minHeight: 500,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    title: `${path.basename(abs)} — CloudGST Preview`,
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: path.join(__dirname, "preload-preview.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  let pdfView = null;
  const wcId = win.webContents.id;
  const entry = { filePath: abs, type, shareText: String(shareText || ""), pdfView: null };
  previewEntries.set(wcId, entry);

  const layoutPdfView = () => {
    if (!pdfView || win.isDestroyed()) return;
    const [cw, ch] = win.getContentSize();
    pdfView.setBounds({
      x: 0,
      y: BAR_HEIGHT,
      width: Math.max(0, cw),
      height: Math.max(0, ch - BAR_HEIGHT)
    });
  };

  if (type === "pdf") {
    pdfView = new WebContentsView({
      webPreferences: {
        plugins: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    entry.pdfView = pdfView;
    win.contentView.addChildView(pdfView);
    layoutPdfView();
    win.on("resize", layoutPdfView);
    win.on("maximize", layoutPdfView);
    win.on("unmaximize", layoutPdfView);
    pdfView.webContents.setWindowOpenHandler(({ url }) => {
      if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
        shell.openExternal(url).catch(() => {});
      }
      return { action: "deny" };
    });
    pdfView.webContents.loadURL(pathToFileURL(abs).href).catch(() => {});
    pdfView.webContents.on("before-input-event", (_ev, input) => {
      if (input.type === "keyDown" && input.key === "Escape" && !win.isDestroyed()) {
        win.close();
      }
    });
  }

  win.loadFile(path.join(__dirname, "preview.html")).catch(() => {});
  activePreviewWin = win;

  win.once("closed", () => {
    previewEntries.delete(wcId);
    if (pdfView) {
      try {
        if (!pdfView.webContents.isDestroyed()) pdfView.webContents.close();
      } catch (_) {}
      pdfView = null;
    }
    if (activePreviewWin === win) activePreviewWin = null;
  });

  return win;
}

module.exports = { openPreviewWindow };
