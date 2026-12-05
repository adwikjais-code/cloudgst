import Foundation
import SwiftUI
import UIKit

final class DriveSyncManager: ObservableObject {
    @Published var scriptURL: String {
        didSet { UserDefaults.standard.set(scriptURL.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "ocan_drive_script_url") }
    }
    @Published var syncSecret: String {
        didSet { UserDefaults.standard.set(syncSecret.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "ocan_drive_sync_secret") }
    }
    @Published var autoSyncEnabled: Bool {
        didSet { UserDefaults.standard.set(autoSyncEnabled, forKey: "ocan_drive_auto_sync") }
    }
    @Published var isSyncing: Bool = false
    @Published var lastStatus: String = "Local 'ocan scaner' folder active. Paste Apps Script URL to sync directly with Google Drive."

    init() {
        self.scriptURL = UserDefaults.standard.string(forKey: "ocan_drive_script_url") ?? ""
        self.syncSecret = UserDefaults.standard.string(forKey: "ocan_drive_sync_secret") ?? ""
        self.autoSyncEnabled = UserDefaults.standard.object(forKey: "ocan_drive_auto_sync") as? Bool ?? true
    }

    var isConfigured: Bool {
        let u = scriptURL.trimmingCharacters(in: .whitespacesAndNewlines)
        return u.hasPrefix("https://script.google.com/") || u.hasPrefix("https://")
    }

    func testConnection(completion: ((Bool, String) -> Void)? = nil) {
        let trimmed = scriptURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, var comps = URLComponents(string: trimmed) else {
            let msg = "⚠️ Please paste your Google Apps Script Web App URL first."
            lastStatus = msg
            completion?(false, msg)
            return
        }
        var items = comps.queryItems ?? []
        items.append(URLQueryItem(name: "action", value: "ping"))
        if !syncSecret.isEmpty {
            items.append(URLQueryItem(name: "secret", value: syncSecret))
        }
        comps.queryItems = items
        guard let url = comps.url else { return }

        isSyncing = true
        URLSession.shared.dataTask(with: url) { data, _, err in
            DispatchQueue.main.async {
                self.isSyncing = false
                if let err = err {
                    let msg = "❌ Connection error: \(err.localizedDescription)"
                    self.lastStatus = msg
                    completion?(false, msg)
                    return
                }
                guard let data = data,
                      let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      let ok = obj["ok"] as? Bool, ok else {
                    let msg = "❌ Invalid response from Apps Script. Check Deploy -> Anyone access."
                    self.lastStatus = msg
                    completion?(false, msg)
                    return
                }
                let folderName = obj["folderName"] as? String ?? "ocan scaner"
                let msg = "✅ Connected to Google Drive folder '\(folderName)'!"
                self.lastStatus = msg
                completion?(true, msg)
            }
        }.resume()
    }

    /// Uploads BOTH the document's PDF AND the full ocan_scanner_data.json backup to Google Drive folder "ocan scaner".
    func syncDocumentAndJson(doc: ScanDocument, store: OcanStore, quality: PdfExportQuality = .balanced, completion: ((Bool, String) -> Void)? = nil) {
        let trimmed = scriptURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isConfigured, let url = URL(string: trimmed) else {
            // Still ensure local backup JSON & PDF exist cleanly in On My iPad -> Ocan Scanner -> ocan scaner
            _ = store.saveLocalBackupFile()
            let msg = "ℹ️ Saved locally in Files -> Ocan Scanner -> ocan scaner. Add Drive Sync URL for cloud backup."
            lastStatus = msg
            completion?(false, msg)
            return
        }

        isSyncing = true
        lastStatus = "☁️ Uploading '\(doc.title).pdf' + JSON backup to Drive ('ocan scaner')..."

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let pdfResult = try ImageFilterEngine.generatePDF(for: doc, store: store, quality: quality)
                let pdfBase64 = pdfResult.data.base64EncodedString()
                let jsonStr = store.buildBackupJSONData().flatMap { String(data: $0, encoding: .utf8) } ?? "{}"

                var payload: [String: Any] = [
                    "action": "uploadBoth",
                    "fileName": pdfResult.url.lastPathComponent,
                    "pdfBase64": pdfBase64,
                    "json": jsonStr
                ]
                if !self.syncSecret.isEmpty {
                    payload["secret"] = self.syncSecret
                }

                let bodyData = try JSONSerialization.data(withJSONObject: payload, options: [])
                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.timeoutInterval = 90
                req.httpBody = bodyData

                URLSession.shared.dataTask(with: req) { data, _, err in
                    DispatchQueue.main.async {
                        self.isSyncing = false
                        if let err = err {
                            let msg = "❌ Drive upload failed: \(err.localizedDescription)"
                            self.lastStatus = msg
                            completion?(false, msg)
                            return
                        }
                        guard let data = data,
                              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                              let ok = obj["ok"] as? Bool, ok else {
                            let raw = data.flatMap { String(data: $0, encoding: .utf8) } ?? "Unknown error"
                            let msg = "❌ Drive Sync rejected: \(raw.prefix(140))"
                            self.lastStatus = msg
                            completion?(false, msg)
                            return
                        }
                        let pdfInfo = obj["pdf"] as? [String: Any]
                        let pdfUrl = pdfInfo?["url"] as? String ?? ""
                        let kb = max(1, pdfResult.data.count / 1024)
                        store.markSynced(docId: doc.id, drivePdfUrl: pdfUrl)
                        let msg = "✅ Synced '\(pdfResult.url.lastPathComponent)' (\(kb) KB) + ocan_scanner_data.json to Drive -> ocan scaner!"
                        self.lastStatus = msg
                        completion?(true, msg)
                    }
                }.resume()
            } catch {
                DispatchQueue.main.async {
                    self.isSyncing = false
                    let msg = "❌ PDF generation error: \(error.localizedDescription)"
                    self.lastStatus = msg
                    completion?(false, msg)
                }
            }
        }
    }

    /// Uploads only the master JSON database (ocan_scanner_data.json) to Drive -> ocan scaner.
    func syncJsonOnly(store: OcanStore, completion: ((Bool, String) -> Void)? = nil) {
        let trimmed = scriptURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isConfigured, let url = URL(string: trimmed) else {
            let msg = "⚠️ Drive Sync URL not set."
            lastStatus = msg
            completion?(false, msg)
            return
        }
        guard let jsonData = store.buildBackupJSONData(), let jsonStr = String(data: jsonData, encoding: .utf8) else { return }

        isSyncing = true
        var payload: [String: Any] = ["action": "saveJson", "json": jsonStr]
        if !syncSecret.isEmpty { payload["secret"] = syncSecret }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload, options: [])

        URLSession.shared.dataTask(with: req) { data, _, err in
            DispatchQueue.main.async {
                self.isSyncing = false
                if let err = err {
                    let msg = "❌ JSON sync failed: \(err.localizedDescription)"
                    self.lastStatus = msg
                    completion?(false, msg)
                    return
                }
                if let data = data,
                   let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                   let ok = obj["ok"] as? Bool, ok {
                    let msg = "✅ Saved ocan_scanner_data.json (\(store.documents.count) docs) to Drive -> ocan scaner!"
                    self.lastStatus = msg
                    completion?(true, msg)
                } else {
                    let msg = "❌ Drive did not accept JSON backup."
                    self.lastStatus = msg
                    completion?(false, msg)
                }
            }
        }.resume()
    }

    /// Restores document metadata from Drive -> ocan scaner -> ocan_scanner_data.json.
    func restoreJsonFromDrive(store: OcanStore, completion: ((Bool, String) -> Void)? = nil) {
        let trimmed = scriptURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isConfigured, var comps = URLComponents(string: trimmed) else {
            let msg = "⚠️ Paste Drive Sync URL first."
            lastStatus = msg
            completion?(false, msg)
            return
        }
        var items = comps.queryItems ?? []
        items.append(URLQueryItem(name: "action", value: "loadJson"))
        if !syncSecret.isEmpty { items.append(URLQueryItem(name: "secret", value: syncSecret)) }
        comps.queryItems = items
        guard let url = comps.url else { return }

        isSyncing = true
        URLSession.shared.dataTask(with: url) { data, _, err in
            DispatchQueue.main.async {
                self.isSyncing = false
                if let err = err {
                    let msg = "❌ Restore failed: \(err.localizedDescription)"
                    self.lastStatus = msg
                    completion?(false, msg)
                    return
                }
                guard let data = data,
                      let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                      let ok = obj["ok"] as? Bool, ok else {
                    let msg = "❌ Could not read ocan_scanner_data.json from Drive."
                    self.lastStatus = msg
                    completion?(false, msg)
                    return
                }
                if let found = obj["found"] as? Bool, !found {
                    let msg = "ℹ️ No backup file found in 'ocan scaner' yet."
                    self.lastStatus = msg
                    completion?(true, msg)
                    return
                }
                if let payloadObj = obj["data"],
                   let payloadData = try? JSONSerialization.data(withJSONObject: payloadObj, options: []) {
                    let added = store.mergeFromBackupJSON(payloadData)
                    let msg = "✅ Restored from Drive ('ocan scaner'): \(added) new entries merged."
                    self.lastStatus = msg
                    completion?(true, msg)
                } else {
                    let msg = "ℹ️ Backup JSON parsed with 0 new records."
                    self.lastStatus = msg
                    completion?(true, msg)
                }
            }
        }.resume()
    }

    /// Complete Google Apps Script code ready to copy with 1 tap inside the iPad app.
    static let appsScriptTemplate: String = """
    var FOLDER_NAME = "ocan scaner";
    var DEFAULT_FOLDER_ID = "1XVTv9cv7zD6TJ_7AgkCTSRbv9zOL5vcE";
    var JSON_FILE_NAME = "ocan_scanner_data.json";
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
      if (it.hasNext()) { it.next().setTrashed(true); }
      return folder.createFile(blob.setName(fileName));
    }

    function jsonOut_(obj) {
      return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
    }

    function verifySecret_(s) { return !SYNC_SECRET || String(s || "") === String(SYNC_SECRET); }

    function doGet(e) {
      try {
        var p = (e && e.parameter) || {};
        if (!verifySecret_(p.secret)) return jsonOut_({ ok: false, error: "Invalid secret" });
        var folder = getOcanFolder_();
        if ((p.action || "ping") === "ping") {
          return jsonOut_({ ok: true, folderName: folder.getName(), folderId: folder.getId(), folderUrl: folder.getUrl() });
        }
        if (p.action === "loadJson") {
          var it = folder.getFilesByName(JSON_FILE_NAME);
          if (!it.hasNext()) return jsonOut_({ ok: true, found: false, data: null });
          var f = it.next();
          return jsonOut_({ ok: true, found: true, data: JSON.parse(f.getBlob().getDataAsString("UTF-8")) });
        }
        return jsonOut_({ ok: false, error: "Unknown action" });
      } catch (err) { return jsonOut_({ ok: false, error: String(err) }); }
    }

    function doPost(e) {
      try {
        var body = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");
        if (!verifySecret_(body.secret)) return jsonOut_({ ok: false, error: "Invalid secret" });
        var folder = getOcanFolder_();
        if (body.action === "saveJson") {
          var jStr = typeof body.json === "string" ? body.json : JSON.stringify(body.data || {}, null, 2);
          var saved = upsertFile_(folder, JSON_FILE_NAME, Utilities.newBlob(jStr, "application/json", JSON_FILE_NAME));
          return jsonOut_({ ok: true, fileId: saved.getId(), url: saved.getUrl() });
        }
        if (body.action === "uploadBoth" || body.action === "uploadPdf") {
          var pdfResult = null;
          if (body.pdfBase64 && body.fileName) {
            var fn = String(body.fileName).replace(/[\\/\\\\:*?"<>|]/g, "_");
            if (!/\\.pdf$/i.test(fn)) fn += ".pdf";
            var pf = upsertFile_(folder, fn, Utilities.newBlob(Utilities.base64Decode(body.pdfBase64), "application/pdf", fn));
            pdfResult = { fileId: pf.getId(), fileName: pf.getName(), url: pf.getUrl() };
          }
          if (body.json || body.data) {
            var js = typeof body.json === "string" ? body.json : JSON.stringify(body.data, null, 2);
            upsertFile_(folder, JSON_FILE_NAME, Utilities.newBlob(js, "application/json", JSON_FILE_NAME));
          }
          return jsonOut_({ ok: true, folderName: folder.getName(), pdf: pdfResult });
        }
        return jsonOut_({ ok: false, error: "Unknown action" });
      } catch (err) { return jsonOut_({ ok: false, error: String(err) }); }
    }
    """
}
