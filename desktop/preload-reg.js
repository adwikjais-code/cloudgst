// Preload for the New GST Registration in-app window only.
// Page context me window.CloudGSTNative.* expose karta hai — image/data kabhi kisi server pe nahi jati.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("CloudGSTNative", {
  toast: (msg) => { try { ipcRenderer.send("cg:regToast", String(msg || "")); } catch (e) {} },
  regBasketSave: json => ipcRenderer.send('cg:basketReturn',String(json)),
  regScanSave: (json) => { try { ipcRenderer.send("cg:regScanStore", { action: "save", json: String(json || "") }); } catch (e) {} },
  regScanLoad: () => { try { ipcRenderer.send("cg:regScanStore", { action: "load" }); } catch (e) {} },
  regScanClear: () => { try { ipcRenderer.send("cg:regScanStore", { action: "clear" }); } catch (e) {} },
  regScanProcess: (kind, b64) => { try { ipcRenderer.send("cg:regScanProcess", { kind: String(kind || ""), b64: String(b64 || "") }); } catch (e) {} }
});
