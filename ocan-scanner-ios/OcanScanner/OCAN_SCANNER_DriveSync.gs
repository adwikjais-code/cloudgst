/**
 * Ocan Scanner — Google Drive Auto-Sync Bridge (Apps Script Web App)
 * Saves BOTH:
 *   1. Scanned PDF files inside Google Drive folder "ocan scaner"
 *   2. Full metadata/backup JSON file "ocan_scanner_data.json" inside "ocan scaner"
 *
 * SETUP (1-time, 30 seconds):
 *   1. Open https://script.google.com -> New Project -> Paste this entire code -> Save.
 *   2. Click Deploy -> New deployment -> Select type: Web app.
 *   3. Execute as: Me | Who has access: Anyone -> Click Deploy -> Authorize once.
 *   4. Copy the Web App URL (ends with /exec) and paste it inside Ocan Scanner iPad app -> Drive Sync!
 */

var FOLDER_NAME = "ocan scaner";
var DEFAULT_FOLDER_ID = "1XVTv9cv7zD6TJ_7AgkCTSRbv9zOL5vcE";
var JSON_FILE_NAME = "ocan_scanner_data.json";
// Optional: set a shared secret string if you want extra protection (leave "" for open personal use)
var SYNC_SECRET = "";

function getOcanFolder_() {
  if (DEFAULT_FOLDER_ID) {
    try {
      var byId = DriveApp.getFolderById(DEFAULT_FOLDER_ID);
      if (byId && !byId.isTrashed()) return byId;
    } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(FOLDER_NAME);
}

function upsertFile_(folder, fileName, blob) {
  var it = folder.getFilesByName(fileName);
  if (it.hasNext()) {
    var existing = it.next();
    // Replace content via DriveApp trash + create (works without Advanced Drive API)
    existing.setTrashed(true);
  }
  return folder.createFile(blob.setName(fileName));
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function verifySecret_(reqSecret) {
  if (!SYNC_SECRET) return true;
  return String(reqSecret || "") === String(SYNC_SECRET);
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (!verifySecret_(p.secret)) return jsonOut_({ ok: false, error: "Invalid sync secret" });
    var action = p.action || "ping";
    var folder = getOcanFolder_();

    if (action === "ping") {
      return jsonOut_({
        ok: true,
        app: "Ocan Scanner Drive Sync",
        folderName: folder.getName(),
        folderId: folder.getId(),
        folderUrl: folder.getUrl()
      });
    }

    if (action === "loadJson") {
      var it = folder.getFilesByName(JSON_FILE_NAME);
      if (!it.hasNext()) {
        return jsonOut_({ ok: true, found: false, data: null });
      }
      var f = it.next();
      return jsonOut_({
        ok: true,
        found: true,
        fileId: f.getId(),
        updatedAt: f.getLastUpdated().toISOString(),
        data: JSON.parse(f.getBlob().getDataAsString("UTF-8"))
      });
    }

    if (action === "listFiles") {
      var files = [];
      var fit = folder.getFiles();
      while (fit.hasNext()) {
        var fl = fit.next();
        files.push({
          id: fl.getId(),
          name: fl.getName(),
          size: fl.getSize(),
          mimeType: fl.getMimeType(),
          url: fl.getUrl(),
          updatedAt: fl.getLastUpdated().toISOString()
        });
      }
      return jsonOut_({ ok: true, folderName: folder.getName(), files: files });
    }

    return jsonOut_({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var body = JSON.parse(raw);
    if (!verifySecret_(body.secret)) return jsonOut_({ ok: false, error: "Invalid sync secret" });

    var action = body.action || "saveJson";
    var folder = getOcanFolder_();

    if (action === "saveJson") {
      var jsonStr = typeof body.json === "string" ? body.json : JSON.stringify(body.data || {}, null, 2);
      var blob = Utilities.newBlob(jsonStr, "application/json", JSON_FILE_NAME);
      var saved = upsertFile_(folder, JSON_FILE_NAME, blob);
      return jsonOut_({
        ok: true,
        action: "saveJson",
        fileId: saved.getId(),
        fileName: saved.getName(),
        folderName: folder.getName(),
        url: saved.getUrl()
      });
    }

    if (action === "uploadPdf") {
      var fileName = String(body.fileName || "Ocan_Scan.pdf").replace(/[\/\\:*?"<>|]/g, "_");
      if (!/\.pdf$/i.test(fileName)) fileName += ".pdf";
      var bytes = Utilities.base64Decode(body.pdfBase64 || "");
      var pdfBlob = Utilities.newBlob(bytes, "application/pdf", fileName);
      var pdfFile = upsertFile_(folder, fileName, pdfBlob);
      return jsonOut_({
        ok: true,
        action: "uploadPdf",
        fileId: pdfFile.getId(),
        fileName: pdfFile.getName(),
        size: bytes.length,
        folderName: folder.getName(),
        url: pdfFile.getUrl()
      });
    }

    if (action === "uploadBoth") {
      var pdfResult = null;
      if (body.pdfBase64 && body.fileName) {
        var cleanName = String(body.fileName).replace(/[\/\\:*?"<>|]/g, "_");
        if (!/\.pdf$/i.test(cleanName)) cleanName += ".pdf";
        var pBytes = Utilities.base64Decode(body.pdfBase64);
        var pFile = upsertFile_(folder, cleanName, Utilities.newBlob(pBytes, "application/pdf", cleanName));
        pdfResult = { fileId: pFile.getId(), fileName: pFile.getName(), size: pBytes.length, url: pFile.getUrl() };
      }
      var jsonResult = null;
      if (body.json || body.data) {
        var jStr = typeof body.json === "string" ? body.json : JSON.stringify(body.data, null, 2);
        var jFile = upsertFile_(folder, JSON_FILE_NAME, Utilities.newBlob(jStr, "application/json", JSON_FILE_NAME));
        jsonResult = { fileId: jFile.getId(), fileName: jFile.getName(), url: jFile.getUrl() };
      }
      return jsonOut_({
        ok: true,
        action: "uploadBoth",
        folderName: folder.getName(),
        pdf: pdfResult,
        json: jsonResult
      });
    }

    return jsonOut_({ ok: false, error: "Unknown POST action: " + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}
