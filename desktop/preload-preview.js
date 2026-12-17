"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("CloudGSTPreview", {
  getInfo: () => ipcRenderer.invoke("cg:previewInfo"),
  shareWhatsApp: () => ipcRenderer.invoke("cg:previewShareWhatsApp"),
  showInFolder: () => ipcRenderer.invoke("cg:previewShowInFolder"),
  openExternal: () => ipcRenderer.invoke("cg:previewOpenExternal"),
  print: () => ipcRenderer.invoke("cg:previewPrint"),
  close: () => ipcRenderer.send("cg:previewClose")
});
