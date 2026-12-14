// Both apps receive native chunks. Each app owns its own inbox and storage.
window.createShareQueue = function(appendShareFiles, showStickyToast) {
  // Never clear the native queue until the entire batch has arrived and been read.
  function readNativeSharedFiles(snapshot = peekNativeShare()) {
    const native = window.CloudGSTNative;
    if (!snapshot.complete || !native?.getPendingShareChunk) return [];
    const out = [];
    for (const m of snapshot.meta) {
      const length = Number(m.b64Len);
      let b64 = "";
      while (b64.length < length) {
        const count = Math.min(200000, length - b64.length);
        const part = String(native.getPendingShareChunk(Number(m.idx), b64.length, count) || "");
        if (!part || part.length > count) return [];
        b64 += part;
      }
      const bytes = length / 4 * 3 - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
      if (bytes !== Number(m.size)) return [];
      out.push({ name: String(m.name || "Shared_File"), mime: String(m.mime || "application/octet-stream"), size: bytes, b64 });
    }
    if (peekNativeShare().sig !== snapshot.sig) return [];
    if (native.clearPendingShareCount) native.clearPendingShareCount(out.length);
    else native.clearPendingShare();
    return out;
  }

  function peekNativeShare() {
    let meta = [];
    try { meta = JSON.parse(window.CloudGSTNative?.getPendingShareMeta() || "[]"); } catch (_) {}
    if (!Array.isArray(meta)) meta = [];
    const complete = meta.length > 0 && meta.every(m => Number(m.size) > 0 &&
      Number(m.b64Len) === Math.ceil(Number(m.size) / 3) * 4);
    return { meta, complete, sig: JSON.stringify(meta) };
  }
  let shareWaitTimer = null, shareLastSig = "", shareStable = 0, shareWaitTries = 0;

  function openShareInboxFromNative() {
    clearTimeout(shareWaitTimer);
    const pk = peekNativeShare();
    if (!pk.meta.length) return false;
    shareStable = pk.complete && pk.sig === shareLastSig ? shareStable + 1 : 0;
    shareLastSig = pk.sig;
    let incoming = [];
    if (shareStable >= 2) {
      try { incoming = readNativeSharedFiles(pk); } catch (_) { /* retry without clearing */ }
    }
    if (!incoming.length && ++shareWaitTries < 45) {
      shareWaitTimer = setTimeout(openShareInboxFromNative, 350);
      return true;
    }
    shareWaitTries = 0; shareStable = 0; shareLastSig = "";
    if (!incoming.length) {
      showStickyToast("⚠️ Shared file adhoori hai. Import nahi hua. File transfer check karein.", 6000);
      return false;
    }
    return appendShareFiles(incoming);
  }

  return {peekNativeShare, openShareInboxFromNative};
};
