import UIKit
import WebKit

/// 📱 Phone/iPad mode 100% hidden background fetch (GSTR-2B + E-Commerce/TCS) & GSTR-1 JSON Upload.
/// Uses the exact same per-slot WKWebsiteDataStore as PhoneLogin(slot) for 5 parallel isolated tabs.
final class PhoneFetch: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    typealias Callback = (_ requestId: String, _ payloadJson: String) -> Void

    private static let authDashboard = URL(string: "https://services.gst.gov.in/services/auth/dashboard")!
    private static let returnsDashboard = URL(string: "https://return.gst.gov.in/returns/auth/dashboard")!
    // v6.3.38: NO fake desktop UA — WebView uses its natural Safari-matching UA (portal WAF accepts it).
    private static let tickDelay: TimeInterval = 2.4
    private static let hardTimeoutSec: TimeInterval = 165
    private static let twoBTimeoutSec: TimeInterval = 300
    private static let twoBMaxWaitSec: TimeInterval = 600

    private let slot: Int
    private let dataStore: WKWebsiteDataStore
    private let callback: Callback

    private var webView: WKWebView?
    private var reqId: String?
    private var fyLabel: String = ""
    private var monFull: String = ""
    private var monShort: String = ""
    private var ticks: Int = 0
    private var clicked: Bool = false
    private var finished: Bool = false
    private var retriedDirect: Bool = false
    private var netRetried: Bool = false
    private var progressRank = 0
    private var lastStep = ""
    private var fetching2b: Bool { !uploadMode && !fyLabel.hasPrefix("TCS|") }
    var reportStep: ((String, String) -> Void)?
    private var lastToken: String = ""
    private var lastDiag: [String: Any]?
    private var uploadMode: Bool = false
    private var uploadFileName: String = "GSTR1.json"
    private var uploadJsonB64: String = ""
    private var downloadDestURL: URL?
    private var downloadDestURLs: [ObjectIdentifier: URL] = [:]
    private var downloadStartedAt: Date?
    private var readingBlob: Bool = false
    private var runSeq: Int = 0
    private var clearingDom: Bool = false
    private var tickWork: DispatchWorkItem?
    private var timeoutWork: DispatchWorkItem?
    private var fetchStartedAt: Date?
    private var reloaded2bWait: Bool = false
    private(set) var stage: String = "idle"

    var isBusy: Bool {
        reqId != nil && !finished
    }

    init(slot: Int, dataStore: WKWebsiteDataStore, callback: @escaping Callback) {
        self.slot = max(0, slot)
        self.dataStore = dataStore
        self.callback = callback
        super.init()
    }

    func cancel() {
        runSeq += 1
        finished = true
        clearingDom = false
        readingBlob = false
        for dest in downloadDestURLs.values { try? FileManager.default.removeItem(at: dest) }
        downloadDestURLs.removeAll()
        downloadDestURL = nil
        downloadStartedAt = nil
        uploadJsonB64 = ""
        stage = "idle"
        cancelTimers()
        webView?.stopLoading()
    }

    func start(id: String, fy: String, mon: String, host: UIView) {
        if isBusy {
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.callback(id, self.err(code: "busy", message: "Tab \(self.slot + 1) par fetch pehle se chal raha hai."))
            }
            return
        }
        resetState(id: id, fy: fy, mon: mon, upload: false)
        stage = "load"
        if fetching2b { record2bStep("dashboard") }
        ensureWebView(host: host)
        loadFreshDashboard()
        scheduleTimeout()
    }

    func startUploadGstr1(id: String, fy: String, mon: String, fileName: String, jsonBase64: String, host: UIView) {
        if isBusy {
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.callback(id, self.err(code: "busy", message: "Tab \(self.slot + 1) par kaam pehle se chal raha hai."))
            }
            return
        }
        let trimmed = jsonBase64.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.callback(id, self.err(code: "bad_json", message: "GSTR-1 JSON content missing hai."))
            }
            return
        }
        resetState(id: id, fy: fy, mon: mon, upload: true)
        uploadFileName = Self.sanitizeJsonName(fileName)
        uploadJsonB64 = trimmed
        stage = "upload_load"
        ensureWebView(host: host)
        loadFreshDashboard()
        scheduleTimeout()
    }

    private func loadFreshDashboard() {
        let seq = runSeq
        clearingDom = true
        webView?.stopLoading()
        webView?.loadHTMLString("<html></html>", baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self] in
            guard let self = self, !self.finished, self.runSeq == seq, let wv = self.webView else { return }
            self.clearingDom = false
            wv.load(URLRequest(url: Self.authDashboard, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
        }
    }

    func destroy() {
        runSeq += 1
        finished = true
        uploadJsonB64 = ""
        cancelTimers()
        webView?.stopLoading()
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        webView?.removeFromSuperview()
        webView = nil
    }

    private func resetState(id: String, fy: String, mon: String, upload: Bool) {
        runSeq += 1
        reqId = id
        fyLabel = fy.trimmingCharacters(in: .whitespacesAndNewlines)
        var m = mon.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if let cut = m.firstIndex(of: "(") {
            m = String(m[..<cut]).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        monFull = m
        monShort = m.count >= 3 ? String(m.prefix(3)) : m
        ticks = 0
        clicked = false
        finished = false
        clearingDom = false
        retriedDirect = false
        progressRank = 0
        reloaded2bWait = false
        lastStep = ""
        netRetried = false
        uploadMode = upload
        uploadFileName = "GSTR1.json"
        uploadJsonB64 = ""
        readingBlob = false
        for dest in downloadDestURLs.values { try? FileManager.default.removeItem(at: dest) }
        downloadDestURLs.removeAll()
        downloadDestURL = nil
        downloadStartedAt = nil
        lastToken = ""
        lastDiag = nil
        cancelTimers()
    }

    private func ensureWebView(host: UIView) {
        if let wv = webView {
            wv.alpha = 0.01
            wv.isUserInteractionEnabled = false
            return
        }
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = dataStore
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.userContentController.addUserScript(
            WKUserScript(source: Self.earlyCaptureShimScript(), injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: cfg)
        // default UA (Safari-matching) — v6.3.38
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.alpha = 0.01
        wv.isUserInteractionEnabled = false
        host.insertSubview(wv, at: 0)
        webView = wv
    }

    // MARK: - WKUIDelegate (keep target="_blank" / window.open inside this hidden slot)

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if !finished, navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            if url.scheme == "blob" {
                startBlobCapture()
            } else if !uploadMode, url.scheme == "data", let data = Self.extractDataUrlBytes(url) {
                if !fetching2b || Self.looksLike2bBytes(data) {
                    handleBytes(data)
                }
            } else if url.scheme == "http" || url.scheme == "https" {
                webView.load(navigationAction.request)
            }
        }
        return nil
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !finished, !clearingDom else { return }
        let urlStr = (webView.url?.absoluteString ?? "").lowercased()
        if urlStr.isEmpty || urlStr == "about:blank" { return }
        injectBlobShim(webView)
        scheduleTick(delay: 0.9)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard !finished else { return }
        let currentStep = lastStep.isEmpty ? stage : lastStep
        deliver(reqId, err(code: "web_content_terminated", message: "GST portal ka hidden WebView band ho gaya (step: \(currentStep)). App dobara khol kar fetch karein."))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.code == NSURLErrorCancelled || nsErr.code == 102 || clearingDom { return }
        guard !finished else { return }
        let seq = runSeq
        if !netRetried {
            netRetried = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                guard let self = self, !self.finished, self.runSeq == seq else { return }
                self.webView?.load(URLRequest(url: Self.authDashboard))
            }
            return
        }
        deliver(reqId, err(code: "network", message: "Phone mode: portal ka server hi nahi mila (\(nsErr.localizedDescription)). Internet/DNS check karein.\(diagText())"))
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if !uploadMode, let url = navigationAction.request.url {
            if url.scheme == "blob" {
                decisionHandler(.cancel)
                startBlobCapture()
                return
            }
            if url.scheme == "data", let data = Self.extractDataUrlBytes(url) {
                decisionHandler(.cancel)
                if !fetching2b || Self.looksLike2bBytes(data) {
                    handleBytes(data)
                }
                return
            }
            if navigationAction.shouldPerformDownload {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !uploadMode {
            let httpResp = navigationResponse.response as? HTTPURLResponse
            let okStatus = httpResp == nil || (200...299).contains(httpResp!.statusCode)
            let disp = httpResp?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
            let mime = (navigationResponse.response.mimeType ?? "").lowercased()
            let isAttachment = okStatus && (
                disp.lowercased().contains("attachment")
                || mime.contains("zip")
                || mime.contains("octet-stream")
                // Main-frame JSON page = raw JSON download. Subframe (iframe) JSON
                // sirf portal ka API response hai — use file mat samjho.
                || (mime.contains("json") && navigationResponse.isForMainFrame)
                || !navigationResponse.canShowMIMEType
            )
            if isAttachment {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        record2bStep("download")
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        record2bStep("download")
        download.delegate = self
    }

    // MARK: - WKDownloadDelegate

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        stage = "download"
        record2bStep("download")
        let clean = suggestedFilename.replacingOccurrences(of: "/", with: "_")
        let uid = UUID().uuidString.prefix(8)
        let dest = FileManager.default.temporaryDirectory
            .appendingPathComponent("cg_dl_s\(slot)_\(Int(Date().timeIntervalSince1970))_\(uid)_\(clean)")
        try? FileManager.default.removeItem(at: dest)
        let key = ObjectIdentifier(download)
        if let old = downloadDestURLs[key] { try? FileManager.default.removeItem(at: old) }
        downloadDestURLs[key] = dest
        downloadDestURL = dest
        downloadStartedAt = Date()
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        guard let dest = downloadDestURLs.removeValue(forKey: key) else { return }
        downloadDestURL = downloadDestURLs.values.first
        if downloadDestURL == nil { downloadStartedAt = nil }
        defer { try? FileManager.default.removeItem(at: dest) }
        guard !finished else { return }
        guard let data = try? Data(contentsOf: dest) else {
            if downloadDestURLs.isEmpty {
                deliver(reqId, err(code: "download_failed", message: "Phone mode: downloaded file read nahi ho payi."))
            }
            return
        }
        handleBytes(data)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let key = ObjectIdentifier(download)
        if let dest = downloadDestURLs.removeValue(forKey: key) {
            try? FileManager.default.removeItem(at: dest)
        }
        downloadDestURL = downloadDestURLs.values.first
        if downloadDestURL == nil { downloadStartedAt = nil }
        guard !finished else { return }
        if downloadDestURLs.isEmpty {
            deliver(reqId, err(code: "download_failed", message: "Phone mode: download fail (\(error.localizedDescription)). Dobara try karein."))
        }
    }

    // MARK: - Blob Capture (TCS + client-side GSTR-2B blob downloads)

    private static func earlyCaptureShimScript() -> String {
        return #"""
        (function(){try{
          var W=window;
          function readBlob(b,is2b){
            if(!b||!b.size)return;
            if(!is2b&&W.__cg2bLocked)return;
            if(is2b)W.__cg2bLocked=1;
            try{
              var fr=new FileReader();
              fr.onload=function(){
                var res=String(fr.result||'').split(',')[1]||'';
                if(!res){if(is2b)W.__cg2bLocked=0;return;}
                W.__cgBlobB64=res;
              };
              fr.onerror=function(){if(is2b)W.__cg2bLocked=0;};
              fr.readAsDataURL(b);
            }catch(e){if(is2b)W.__cg2bLocked=0;}
          }
          function capture2b(blob){
            if(W.__cg2bCaptureOff||W.__cg2bLocked)return;
            // Returns dashboard/search APIs ka JSON 2B file nahi hai: sirf 2B offline
            // page (gstr2b.gst.gov.in) ya kisi 2B action (arm2b) ke baad, aur sirf
            // asli ZIP (PK\x03\x04) ya docdata/itcsumm wale JSON ko hi capture karo.
            if(!(W.__cg2bClick||/^https:\/\/gstr2b\.gst\.gov\.in\//i.test(String(location.href||''))))return;
            if(!blob||blob.size<40||blob.size>25*1024*1024)return;
            blob.slice(0,65536).arrayBuffer().then(function(buf){
              var bytes=new Uint8Array(buf),head=new TextDecoder().decode(bytes).replace(/^\uFEFF/,'');
              var zip=bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4;
              var is2bJson=/^\s*\{/.test(head)&&/"(?:docdata|itcsumm)"\s*:/i.test(head);
              if(!zip&&!is2bJson)return;
              if(!W.__cg2bLocked)readBlob(blob,true);
            }).catch(function(){});
          }
          function handleBlob(b){
            if(!b||!b.size)return;
            if(W.__cg2bCaptureOff){readBlob(b,false);return;}
            capture2b(b);
          }
          function readDataUrl(h){
            try{
              if(W.__cg2bLocked)return;
              var comma=h.indexOf(',');
              if(comma>0){
                var meta=h.slice(0,comma),body=h.slice(comma+1);
                var b64=/;base64/i.test(meta)?body:btoa(unescape(encodeURIComponent(decodeURIComponent(body))));
                if(!W.__cg2bCaptureOff){
                  if(!(W.__cg2bClick||/^https:\/\/gstr2b\.gst\.gov\.in\//i.test(String(location.href||''))))return;
                  var raw=atob(b64.slice(0,Math.min(b64.length,87384))).replace(/^\uFEFF/,'');
                  var zip=raw.length>=4&&raw.charCodeAt(0)===80&&raw.charCodeAt(1)===75&&raw.charCodeAt(2)===3&&raw.charCodeAt(3)===4;
                  var is2b=/^\s*\{/.test(raw)&&/"(?:docdata|itcsumm)"\s*:/i.test(raw);
                  if(!zip&&!is2b)return;
                  W.__cg2bLocked=1;
                }
                W.__cgBlobB64=b64;
              }
            }catch(e){}
          }
          if(!W.__cgBlobShim){
            W.__cgBlobShim=1;
            if(typeof window.__cgBlobB64!=='string')window.__cgBlobB64='';
            var map={};var origCreate=URL.createObjectURL;
            URL.createObjectURL=function(b){
              var u=origCreate.call(URL,b);
              try{if(b&&b.size){map[u]=b;handleBlob(b);}}catch(e){}
              return u;
            };
            var origClick=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){try{
              var h=this.getAttribute('href')||'';
              if(h.indexOf('blob:')===0){
                if(map[h])handleBlob(map[h]);
                else if(W.fetch){fetch(h).then(function(r){return r.blob();}).then(handleBlob).catch(function(){});}
              }else if(h.indexOf('data:')===0){
                readDataUrl(h);
              }
            }catch(e){}return origClick.call(this);};
            document.addEventListener('click',function(ev){try{
              var a=ev.target&&ev.target.closest?ev.target.closest('a[href^="blob:"],a[href^="data:"]'):null;
              if(!a)return;
              var h=a.getAttribute('href')||'';
              if(h.indexOf('blob:')===0){
                if(map[h])handleBlob(map[h]);
                else if(W.fetch){fetch(h).then(function(r){return r.blob();}).then(handleBlob).catch(function(){});}
              }else if(h.indexOf('data:')===0){
                readDataUrl(h);
              }
            }catch(e){}},true);
            var origOpen=W.open;
            if(typeof origOpen==='function'){
              W.open=function(u){
                var s=String(u||'');
                if(s.indexOf('blob:')===0){
                  if(map[s])handleBlob(map[s]);
                  else if(W.fetch){fetch(s).then(function(r){return r.blob();}).then(handleBlob).catch(function(){});}
                  return {close:function(){},focus:function(){}};
                }
                if(s.indexOf('data:')===0){
                  readDataUrl(s);
                  return {close:function(){},focus:function(){}};
                }
                if(!u||u==='about:blank'){
                  var fakeLoc={_h:''};
                  Object.defineProperty(fakeLoc,'href',{get:function(){return fakeLoc._h;},set:function(v){fakeLoc._h=v;if(v)location.href=v;}});
                  return {location:fakeLoc,document:{write:function(){},close:function(){}},close:function(){},focus:function(){}};
                }
                return origOpen.apply(W,arguments);
              };
            }
          }
          if(!W.__cg2bArmed){
            W.__cg2bArmed=true;
            if(W.XMLHttpRequest){
              var proto=W.XMLHttpRequest.prototype,send=proto.send;
              proto.send=function(){
                this.addEventListener('load',function(){try{
                  if(W.__cg2bCaptureOff||W.__cg2bLocked||this.status!==200)return;
                  if(this.responseType==='blob')capture2b(this.response);
                  if(this.responseType==='arraybuffer')capture2b(new Blob([this.response]));
                  if(this.responseType===''||this.responseType==='text'){
                    var rt=String(this.responseText||'').replace(/^\uFEFF/,'');
                    if(rt.length>=40&&/^\s*\{/.test(rt)&&/"(?:docdata|itcsumm)"\s*:/i.test(rt))
                      capture2b(new Blob([rt],{type:'application/json'}));
                  }
                  if(this.responseType==='json'&&this.response&&typeof this.response==='object'){
                    var ro=this.response,rd=(ro.data&&typeof ro.data==='object')?ro.data:null;
                    if(ro.docdata||ro.itcsumm||(rd&&(rd.docdata||rd.itcsumm)))
                      capture2b(new Blob([JSON.stringify(ro)],{type:'application/json'}));
                  }
                }catch(e){}},{once:true});
                return send.apply(this,arguments);
              };
            }
            if(W.fetch){
              var origFetch=W.fetch;
              W.fetch=function(){
                var result=origFetch.apply(this,arguments);
                result.then(function(r){
                  if(!W.__cg2bCaptureOff&&!W.__cg2bLocked&&r.status===200&&(W.__cg2bClick||/^https:\/\/gstr2b\.gst\.gov\.in\//i.test(String(location.href||'')))){
                    var ct=String((r.headers&&r.headers.get&&r.headers.get('content-type'))||'').toLowerCase();
                    if(!/^(?:image|font|audio|video)\/|text\/(?:css|html|javascript)|application\/(?:javascript|x-javascript)/i.test(ct)){
                      return r.clone().blob().then(capture2b);
                    }
                  }
                }).catch(function(){});
                return result;
              };
            }
          }
        }catch(e){}})()
        """#
    }

    private func injectBlobShim(_ view: WKWebView) {
        view.evaluateJavaScript(Self.earlyCaptureShimScript(), completionHandler: nil)
    }

    private func startBlobCapture() {
        guard !finished, !readingBlob else { return }
        readingBlob = true
        stage = "download"
        record2bStep("download")
        readBlobChunk(offset: 0, acc: "", retries: 0, seq: runSeq)
    }

    private func readBlobChunk(offset: Int, acc: String, retries: Int, seq: Int) {
        guard !finished, runSeq == seq, let wv = webView else { return }
        let ch = 200_000
        let js = "(function(){try{var s=window.__cgBlobB64||'';return s.slice(\(offset),\(offset + ch));}catch(e){return '';}})()"
        wv.evaluateJavaScript(js) { [weak self] value, _ in
            guard let self = self, !self.finished, self.runSeq == seq else { return }
            let chunk = (value as? String) ?? ""
            if chunk.isEmpty {
                if acc.count > 100, let data = Data(base64Encoded: acc, options: .ignoreUnknownCharacters) {
                    self.handleBytes(data, fromInlineBlob: true)
                } else if offset == 0 && retries < 15 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
                        self?.readBlobChunk(offset: 0, acc: acc, retries: retries + 1, seq: seq)
                    }
                } else {
                    self.resetInlineBlobCapture()
                    self.deliver(self.reqId, self.err(code: "download_failed", message: "Phone mode: portal blob download data padh nahi paye. Dobara try karein."))
                }
                return
            }
            let nextAcc = acc + chunk
            if chunk.count < ch {
                if let data = Data(base64Encoded: nextAcc, options: .ignoreUnknownCharacters) {
                    self.handleBytes(data, fromInlineBlob: true)
                } else if self.fetching2b {
                    self.resetInlineBlobCapture()
                } else {
                    self.deliver(self.reqId, self.err(code: "bad_file", message: "Phone mode: blob base64 invalid."))
                }
            } else {
                self.readBlobChunk(offset: offset + ch, acc: nextAcc, retries: retries, seq: seq)
            }
        }
    }

    private func checkInlineBlobIfReady() {
        guard !finished, !uploadMode, !readingBlob, let wv = webView else { return }
        let seq = runSeq
        wv.evaluateJavaScript("(function(){try{var s=window.__cgBlobB64||'';if(s.length<60)return false;var h=atob(s.slice(0,60)).replace(/^\\xEF\\xBB\\xBF/,'').trim();return h.startsWith('PK')||h.startsWith('{')||h.startsWith('[');}catch(e){return false;}})()") { [weak self] val, _ in
            guard let self = self, !self.finished, self.runSeq == seq, !self.readingBlob else { return }
            if (val as? Bool) == true {
                self.startBlobCapture()
            }
        }
    }

    // MARK: - Tick Loop

    private func scheduleTick(delay: TimeInterval) {
        tickWork?.cancel()
        let seq = runSeq
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, self.runSeq == seq else { return }
            self.runTick()
        }
        tickWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    // Report progress without redirecting an in-flight GST page.
    private func record2bStep(_ step: String) {
        let steps = ["dashboard", "returns", "period", "search", "card", "offline", "json", "json_wait", "retry_json", "file", "download"]
        guard fetching2b, !finished, let id = reqId,
              let index = steps.firstIndex(of: step), index + 1 > progressRank else { return }
        progressRank = index + 1
        lastStep = step
        reportStep?(id, step)
    }

    private func fail2bTimeout() {
        let step = lastStep.isEmpty ? "dashboard" : lastStep
        deliver(reqId, err(code: "timeout_" + step, message: "GSTR-2B timeout (step: \(step))\(diagText()). Re-Fetch karein."))
    }

    private func scheduleTimeout() {
        fetchStartedAt = Date()
        scheduleTimeoutWork(after: fetching2b ? Self.twoBTimeoutSec : Self.hardTimeoutSec)
    }

    private func scheduleTimeoutWork(after seconds: TimeInterval) {
        timeoutWork?.cancel()
        let seq = runSeq
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, !self.finished, self.runSeq == seq else { return }
            if self.uploadMode {
                if self.clicked {
                    self.deliver(self.reqId, self.err(code: "upload_timeout", message: "Phone mode: GSTR-1 JSON bhej di gayi par portal ka jawab nahi aaya. Portal par status check karein."))
                } else {
                    self.deliver(self.reqId, self.err(code: "timeout", message: "Phone mode: GSTR-1 upload page nahi khula (\(Int(Self.hardTimeoutSec))s)\(self.diagText())."))
                }
            } else if self.fetching2b {
                if !self.extend2bWaitDeadline() {
                    self.fail2bTimeout()
                }
            } else if self.clicked {
                self.deliver(self.reqId, self.err(code: "download_timeout", message: "Phone mode: download shuru hui par file nahi aayi. Dobara try karein."))
            } else {
                self.deliver(self.reqId, self.err(code: "timeout", message: "Phone mode: portal ne \(Int(Self.hardTimeoutSec))s me page nahi diya\(self.diagText())."))
            }
        }
        timeoutWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }

    /// Portal ki 2B generation slow ho sakti hai — active wait step par 300s par
    /// fail karne ke bajaye 600s cap tak deadline badhao (extension ek hi baar).
    private func extend2bWaitDeadline() -> Bool {
        guard let started = fetchStartedAt else { return false }
        let waitSteps = ["json", "json_wait", "retry_json", "file", "download"]
        guard waitSteps.contains(lastStep) else { return false }
        let capEnd = started.addingTimeInterval(Self.twoBMaxWaitSec)
        guard Date() < capEnd else { return false }
        scheduleTimeoutWork(after: max(0.5, capEnd.timeIntervalSinceNow))
        return true
    }

    private func cancelTimers() {
        tickWork?.cancel(); tickWork = nil
        timeoutWork?.cancel(); timeoutWork = nil
    }

    private func runTick() {
        guard !finished, let wv = webView else { return }
        if fetching2b && (readingBlob || (downloadDestURL != nil && Date().timeIntervalSince(downloadStartedAt ?? .distantPast) < 25)) {
            scheduleTick(delay: Self.tickDelay)
            return
        }
        let seq = runSeq
        ticks += 1
        // json_wait ke beech page reload NAHI karna (Android jaisa): reload se portal ka
        // 2B page aur script state mit jata hai aur fetch dobara shuru hokar fail hota hai.
        // (reloaded2bWait ab use nahi hota.)
        let script = uploadMode ? buildUploadTickScript() : buildTickScript()
        wv.evaluateJavaScript(script) { [weak self] value, _ in
            guard let self = self, !self.finished, self.runSeq == seq else { return }
            let raw = (value as? String) ?? ""
            let parsed = Self.parseJsonObject(raw)
            let tok = (parsed?["t"] as? String) ?? raw.replacingOccurrences(of: "\"", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
            if let p = parsed, (p["u"] != nil || p["b"] != nil) {
                self.lastDiag = p
            }
            if self.fetching2b, let step = parsed?["step"] as? String { self.record2bStep(step) }
            self.lastToken = tok
            self.stage = (self.uploadMode ? "up:" : "poll:") + tok

            if tok.hasPrefix("ERR:") {
                self.deliver(self.reqId, self.err(code: "script_error", message: "Phone mode: portal page par script error (\(tok.dropFirst(4)))\(self.diagText())"))
                return
            }
            if tok == "LOGIN" {
                self.deliver(self.reqId, self.err(code: "login_required", message: "Is client ka GST portal login expire ho gaya — dobara try karein."))
                return
            }
            if tok == "UP_ERR" {
                let msg = (parsed?["msg"] as? String) ?? ""
                self.deliver(self.reqId, self.err(code: "upload_failed", message: "Portal ne GSTR-1 upload me error diya: \(msg.isEmpty ? "Upload reject hua" : msg)"))
                return
            }
            if tok == "UP_OK" {
                let verified = (parsed?["verified"] as? Bool) ?? false
                let alertText = (parsed?["msg"] as? String) ?? ""
                let rowArr = (parsed?["row"] as? [Any]) ?? []
                let p: [String: Any] = [
                    "ok": true,
                    "source": "phone",
                    "uploaded": true,
                    "verified": verified,
                    "message": verified
                        ? "GSTR-1 JSON iPad se portal par upload ho gayi (portal ne confirm kiya). Ab portal par summary check karke Submit & File (EVC/DSC) karein."
                        : "⚠️ GSTR-1 JSON portal ko bhej di gayi, par portal ki taraf se confirmation message padh nahi paya. Portal par upload status zaroor check karein.",
                    "portalStatus": [
                        "alertText": alertText,
                        "latestRow": rowArr
                    ]
                ]
                self.deliver(self.reqId, Self.jsonString(p))
                return
            }
            if tok == "UPLOADED_FILE" {
                self.clicked = true
            }
            if tok == "NOTGEN" {
                // A download already handed to WebKit takes priority over a page notice.
                if self.readingBlob || self.downloadDestURL != nil { return }
                let p: [String: Any] = [
                    "ok": true,
                    "source": "phone",
                    "notGenerated2b": true,
                    "gstr2b": ["summary": NSNull()],
                    "warnings": ["GSTR-2B not generated this month"]
                ]
                self.deliver(self.reqId, Self.jsonString(p))
                return
            }
            if tok == "CLICKED" {
                self.clicked = true
                self.checkInlineBlobIfReady()
            } else if self.clicked && !self.uploadMode {
                self.checkInlineBlobIfReady()
            }
            if tok == "NONE" && self.ticks == 6 && !self.retriedDirect && !self.fyLabel.hasPrefix("TCS|") {
                self.retriedDirect = true
                if self.fetching2b, let id = self.reqId { self.reportStep?(id, "retry_returns") }
                wv.load(URLRequest(url: Self.authDashboard))
            }
            let waitSteps = ["json", "json_wait", "retry_json", "file", "download"]
            let tickCap = self.fetching2b ? (waitSteps.contains(self.lastStep) ? 250 : 120) : 60
            if self.ticks >= tickCap {
                if self.fetching2b { self.fail2bTimeout(); return }
                self.deliver(self.reqId, self.err(code: "timeout", message: "Phone mode: portal ne jawab nahi diya (aakhri: \(self.lastToken))\(self.diagText())"))
                return
            }
            self.scheduleTick(delay: Self.tickDelay)
        }
    }

    private func resetInlineBlobCapture() {
        readingBlob = false
        webView?.evaluateJavaScript("try{window.__cgBlobB64='';window.__cg2bLocked=0;}catch(e){}", completionHandler: nil)
    }

    private func handleBytes(_ data: Data, fromInlineBlob: Bool = false) {
        guard !finished else { return }
        let isZip = data.starts(with: [0x50, 0x4b])
        if !fyLabel.hasPrefix("TCS|"), isZip, Self.jsonEntryCount(data) > 1 {
            let archive: [String: Any] = ["zipBase64": data.base64EncodedString(), "bytes": data.count]
            deliver(reqId, Self.jsonString(["ok": true, "source": "phone", "warnings": [String](), "gstr2b": archive]))
            return
        }
        guard let json = ZipJsonExtractor.extractJson(from: data), json.count >= 40 else {
            if !fyLabel.hasPrefix("TCS|"), isZip {
                let archive: [String: Any] = ["zipBase64": data.base64EncodedString(), "bytes": data.count]
                deliver(reqId, Self.jsonString(["ok": true, "source": "phone", "warnings": [String](), "gstr2b": archive]))
                return
            }
            if fromInlineBlob && fetching2b {
                resetInlineBlobCapture()
                return
            }
            deliver(reqId, err(code: "bad_file", message: "Phone mode: download me valid JSON nahi mila."))
            return
        }
        if fetching2b && !Self.looksLike2bJson(json) {
            if fromInlineBlob {
                resetInlineBlobCapture()
                return
            }
            deliver(reqId, err(code: "bad_file", message: "Phone mode: download hui file valid GSTR-2B nahi hai (docdata/itcsumm nahi mila)."))
            return
        }
        let jsonData = Data(json.utf8)
        let p: [String: Any] = [
            "ok": true,
            "source": "phone",
            "gstr2b": [
                "jsonBase64": jsonData.base64EncodedString(),
                "bytes": jsonData.count
            ],
            "warnings": []
        ]
        deliver(reqId, Self.jsonString(p))
    }

    // MARK: - Portal Automation Scripts (exact parity with Android PhoneFetch.java)

    private func buildUploadTickScript() -> String {
        return """
        (function(){
        var out=function(t,extra){var b='';try{b=String((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').trim().slice(0,140);}catch(x){}
        var o={t:t,u:String(location.href||'').slice(0,120),b:b};if(extra)for(var k in extra)o[k]=extra[k];return JSON.stringify(o);};
        var vis=function(e){return !!(e&&e.offsetParent!==null);},
        flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();};
        try{var FY=\(jsQuote(fyLabel)),MONF=\(jsQuote(monFull)),MONS=\(jsQuote(monShort)),FNAME=\(jsQuote(uploadFileName)),B64=\(jsQuote(uploadJsonB64));
        var href=String(location.href||'').toLowerCase(),W=window,D=document,Q=(s,r)=>[...(r||D).querySelectorAll(s)],
        F=flat,V=vis,O=out,cl=e=>(e.click(),O('OPENING')),fv=(a,r)=>a.find(e=>V(e)&&r.test(F(e))),sv;
        W.__cg2bCaptureOff=true;
        if(href.indexOf('gst.gov.in')<0)return O('WAIT');
        if(href.includes('/login')||D.querySelector('[type=password]'))return O('LOGIN');
        var B=F(D.body);
        if(/access.?denied/i.test(href+B))return !W.__cA?(W.__cA=1,location.href='https://services.gst.gov.in/services/auth/dashboard',O('OPENING')):O('LOGIN');
        Q('.modal button').forEach(b=>V(b)&&/REMIND|SKIP|CLOSE/i.test(F(b))&&b.click());
        var fi=D.querySelector('input[type="file"]');
        if(fi && (W.__cgUpPo || /gstr-?1\\b/i.test(href) || (/gstr-?1\\b/i.test(B) && !/gstr-?1a\\b/i.test(B))) && !/gstr-?1a\\b/i.test(href)){
          var readAlerts=()=>Q('.alert-success,.alert-info,.alert-danger,.err,.text-danger,.alert-warning').filter(V).map(F).filter(Boolean);
          if(!W.__cgUpSent){
            var tr0=D.querySelector('table tbody tr');W.__cgUpPrevRow=tr0?F(tr0):'';W.__cgUpPrevAlerts=readAlerts();
            var bin=atob(B64),bytes=new Uint8Array(bin.length);
            for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
            var file=new File([bytes],FNAME,{type:'application/json'});
            var dt=new DataTransfer();dt.items.add(file);fi.files=dt.files;
            fi.dispatchEvent(new Event('input',{bubbles:true}));
            fi.dispatchEvent(new Event('change',{bubbles:true}));
            try{if(W.angular&&W.angular.element){var sc=W.angular.element(fi).scope&&W.angular.element(fi).scope();if(sc&&sc.$applyAsync)sc.$applyAsync();}}catch(_){}
            W.__cgUpSent=1;W.__cgUpTicks=0;return O('UPLOADED_FILE');
          }
          W.__cgUpTicks=(W.__cgUpTicks||0)+1;
          if(W.__cgUpTicks<2)return O('UP_WAIT');
          var alerts=readAlerts().filter(a=>!W.__cgUpPrevAlerts.includes(a));
          var alertText=alerts.join(' | ');
          var tr=D.querySelector('table tbody tr');
          var rowArr=tr?[...tr.querySelectorAll('td')].map(F):[];
          var rowStr=tr?F(tr):'';
          if(rowStr===W.__cgUpPrevRow){rowStr='';rowArr=[];}
          var comb=alertText+' '+rowStr;
          var ERR_RE=/\\b(errors?|failed|invalid|unable|reject(?:ed)?|corrupt|mismatch|unsuccessful|not\\s+(?:valid|uploaded|processed|accepted|successful)|already\\s+filed|cannot\\s+be\\s+uploaded|something\\s+went\\s+wrong)\\b/i;
          var OK_RE=/\\b(success(?:ful(?:ly)?)?|uploaded|processed|accepted)\\b/i;
          if(ERR_RE.test(comb))return O('UP_ERR',{msg:comb.trim(),row:rowArr});
          if(OK_RE.test(comb)&&!/\\b(in\\s+progress|pending|queued|processing)\\b/i.test(comb))return O('UP_OK',{verified:true,msg:alertText,row:rowArr});
          if(W.__cgUpTicks>=8)return O('UP_OK',{verified:false,msg:alertText,row:rowArr});
          return O('UP_WAIT');
        }
        var bs=Q('button,a'),al=Q('a,button,span,li');
        var P=ss=>{if(!ss.length)return '';var ch=0,qn=('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9|0)+1,
        qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>2?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):0;
        ss.forEach(sl=>{var ops=sl.options,at=F(sl).toUpperCase(),iF=/20\\d{2}/.test(at),iQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
        for(var o=0;o<ops.length;o++){var ot=ops[o].text.toUpperCase().trim();if(/^$|SELECT/.test(ot))continue;
        if((iF&&ot.includes(FY))||(iQ&&qn&&(ot.includes('QUARTER '+qn)||qR[qn].test(ot)))||(!iF&&!iQ&&(ot.includes(MONF)||(mR&&mR.test(ot))))){
        if(sl.selectedIndex-o)sl.selectedIndex=o,sl.dispatchEvent(new Event('change',{bubbles:1})),ch=1;break;}}});
        if(ch){W.__cgUpSearched=0;return O('SETTING');}
        if(!W.__cgUpSearched){sv=fv(bs,/^SEARCH$/i);if(sv){W.__cgUpSearched=1;sv.click();return O('SEARCHED');}}
        return '';};
        if(href.includes('/returns')){
          if(sv=P(Q('select')))return sv;
          if(W.__cgUpSearched){
            for(var b of bs){if(!V(b))continue;var t=F(b);
              if(/PREPARE\\s+OFFLINE/i.test(t)){
                for(var p=b.parentNode,h=0;p&&h<6;p=p.parentNode,h++){
                  var pt=F(p);if(pt.length>1200||/GSTR-?(?!1\\b)\\d/i.test(pt))break;
                  if(/GSTR-?1(?!A)\\b/i.test(pt)&&!/GSTR-?1A/i.test(pt))return !W.__cgUpPo?(W.__cgUpPo=1,b.click(),O('OPENING')):O('DASH');
                }
              }
            }
            var cards=Q('.card,.panel,.box,div').filter(e=>V(e)&&/GSTR-?1(?!A)\\b/i.test(F(e))&&!/GSTR-?1A/i.test(F(e))&&F(e).length<450);
            if(cards.some(e=>/\\bFILED\\b/i.test(F(e))&&!/PREPARE\\s+OFFLINE/i.test(F(e))))return O('UP_ERR',{msg:'Selected period ka GSTR-1 pehle se Filed hai.',row:[]});
          }
          return O('DASH');
        }
        if(sv=D.querySelector('a[href*="/returns/auth/dash"]'))return cl(sv);
        return (sv=fv(al,/^RETURNS? DASHBOARD$/i)||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');
        }catch(e){return O('ERR:'+e);}})()
        """
    }

    private func buildTickScript() -> String {
        return """
        (function(){
        var out=function(t){var b='';try{b=String((document.body&&document.body.innerText)||'').replace(/\\s+/g,' ').trim().slice(0,120);}catch(x){}
        var step=W&&W.__cgFile1?'file':W&&W.__cgJsonWait?'json_wait':W&&W.__cgRetryJson?'retry_json':W&&W.__cG?'json':offline2b?'offline':W&&W.__cgCard?'card':
          t==='SEARCHED'?'search':t==='SETTING'?'period':dashboard?'returns':'dashboard';
        return JSON.stringify({t:t,step:step,u:String(location.href||'').slice(0,120),b:b});};
        var vis=function(e){return !!(e&&e.offsetParent!==null);},
        flat=function(e){return String((e&&(e.innerText||e.textContent))||'').replace(/\\s+/g,' ').trim();},
        sendJ=function(o){if(window.__cTD)return out('CLICKED');window.__cTD=1;o.p='0'.repeat(120);
        var j=JSON.stringify(o);window.__cgBlobB64=btoa(unescape(encodeURIComponent(j)));
        location.href=URL.createObjectURL(new Blob([j],{type:'application/octet-stream'}));return out('CLICKED');};
        try{var FY=\(jsQuote(fyLabel)),MONF=\(jsQuote(monFull)),MONS=\(jsQuote(monShort));
        var href=String(location.href||'').toLowerCase(),W=window,D=document,Q=(s,r)=>[...(r||D).querySelectorAll(s)],
        F=flat,V=vis,O=out,cl=e=>(e.click(),O('OPENING')),fv=(a,r)=>a.find(e=>V(e)&&r.test(F(e))),sv;
        if(href.indexOf('gst.gov.in')<0)return O('WAIT');
        if(href.includes('/login')||D.querySelector('[type=password]'))return O('LOGIN');
        var B=F(D.body);
        if(/access.?denied/i.test(href+B))return !W.__cA?(W.__cA=1,location.href='https://services.gst.gov.in/services/auth/dashboard',O('OPENING')):O('LOGIN');
        if(FY.startsWith('TCS|')||(!W.__cG&&!href.includes('gstr2b.gst.gov.in')))Q('.modal button').forEach(b=>V(b)&&/REMIND|SKIP|CLOSE/i.test(F(b))&&b.click());
        var bs=Q('button,a'),al=Q('a,button,span,li');
        var P=(ss,checkOnly)=>{if(!ss.length)return '';var ch=0,qn=('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS)/9|0)+1,
        qR=[0,/APR/,/JUL/,/OCT/,/JAN/],mR=MONS.length>2?new RegExp('(^|[^A-Z])'+MONS+'([^A-Z]|$)'):0;
        ss.forEach(sl=>{var ops=sl.options,at=F(sl).toUpperCase(),iF=/20\\d{2}/.test(at),iQ=Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
        for(var o=0;o<ops.length;o++){var ot=ops[o].text.toUpperCase().trim();if(/^$|SELECT/.test(ot))continue;
        if((iF&&ot.includes(FY))||(iQ&&qn&&(ot.includes('QUARTER '+qn)||qR[qn].test(ot)))||(!iF&&!iQ&&(ot.includes(MONF)||(mR&&mR.test(ot))))){
        if(sl.selectedIndex-o)sl.selectedIndex=o,sl.dispatchEvent(new Event('change',{bubbles:1})),ch=1;break;}}});
        return ch?O('SETTING'):checkOnly?'':(sv=fv(bs,/^SEARCH$/i))?(sv.click(),O('SEARCHED')):O('DASH');};
        W.__cg2bCaptureOff=FY.startsWith('TCS|');
        if(FY.startsWith('TCS|')){FY=FY.slice(4);
        var si=B.search(/TCS Credit Received - Summary/i),sb2=si<0?'':B.slice(si,si+1500),
        hG=/\\d{2}[A-Z]{5}\\d{4}[A-Z]\\w{3}/i.test(sb2);
        if(si>=0){
        if(!hG&&(W.__w=(W.__w||0)+1)<5&&!/no record/i.test(sb2))return O('DASH');
        return sendJ({__cgTcs:1,b:sb2,context:B.slice(Math.max(0,si-500),si+1500),tables:Q('table').filter(V).map(t=>({
        head:Q('thead tr',t).filter(V).map(r=>[...r.cells].map(c=>({t:F(c),cs:c.colSpan||1,rs:c.rowSpan||1}))),
        body:Q('tbody tr',t).filter(V).map(r=>[...r.cells].map(F))}))});}
        var cr;if(sv=Q('div,span,p,h2,h3,h4,h5,a,button,li').find(e=>{if(V(e)&&/^TCS credit received$/i.test(F(e)))
        for(var t,p=e,k=0;p&&k<5;p=p.parentNode,k++)if((t=F(p)).length<500&&/records/i.test(t)&&!/amend/i.test(t))return cr=p;})){
        var m=(W.__m=(W.__m||0)+1)%3;
        return cl(m==1?sv:m==2?cr:Q('*',cr).find(x=>/records/i.test(F(x))&&!x.children.length)||cr);}
        if(/tdstcs|TDS and TCS/i.test(href+B)){if(sv=fv(bs,/PREPARE ONLINE|^VIEW\\b/i))return cl(sv);if(sv=P(Q('select')))return sv;}
        return (sv=Q('a').find(a=>/TDS and TCS|tdstcs/i.test(F(a)+a.href))||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');}
        var norm2b=s=>s.replace(/GSTR[\\s‐‑–-]*(\\d)/gi,'GSTR-$1'),body2b=norm2b(B);
        var offline2b=/^https:\\/\\/gstr2b\\.gst\\.gov\\.in\\//i.test(href)||/offline download for GSTR-2B/i.test(body2b);
        var dashboard=href.includes('/returns')&&fv(bs,/^SEARCH$/i),sels=Q('select');
        var usable=e=>V(e)&&!e.disabled&&!(e.getAttribute&&e.getAttribute('aria-disabled')==='true');
        var allBtns=bs.concat(Q('[role=button],input[type=button]'));
        // Only arm on a 2B action. Observe the portal's own binary response when
        // WebKit never sees a navigation or an object URL. Never replay the request.
        function arm2b(){
          W.__cg2bClick=1;
          if(W.__cg2bArmed)return;
          W.__cg2bArmed=true;
          function capture(blob){
            if(W.__cg2bCaptureOff||W.__cg2bLocked)return;
            if(!(W.__cg2bClick||/^https:\\/\\/gstr2b\\.gst\\.gov\\.in\\//i.test(String(location.href||''))))return;
            if(!blob||blob.size<40||blob.size>25*1024*1024)return;
            blob.slice(0,65536).arrayBuffer().then(buf=>{
              var bytes=new Uint8Array(buf),head=new TextDecoder().decode(bytes).replace(/^\\uFEFF/,'');
              var zip=bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4;
              var is2bJson=/^\\s*\\{/.test(head)&&/"(?:docdata|itcsumm)"\\s*:/i.test(head);
              if(!zip&&!is2bJson||W.__cg2bLocked)return;
              W.__cg2bLocked=1;
              var reader=new FileReader();
              reader.onload=()=>{var res=String(reader.result||'').split(',')[1]||'';if(res)W.__cgBlobB64=res;else W.__cg2bLocked=0;};
              reader.onerror=()=>{W.__cg2bLocked=0;};
              reader.readAsDataURL(blob);
            }).catch(()=>{});
          }
          if(W.XMLHttpRequest){
            var proto=W.XMLHttpRequest.prototype,send=proto.send;
            proto.send=function(){
              this.addEventListener('load',function(){try{
                if(W.__cg2bCaptureOff||W.__cg2bLocked||this.status!==200)return;
                if(this.responseType==='blob')capture(this.response);
                if(this.responseType==='arraybuffer')capture(new Blob([this.response]));
                if(this.responseType===''||this.responseType==='text'){
                  var rt=String(this.responseText||'').replace(/^\\uFEFF/,'');
                  if(rt.length>=40&&/^\\s*\\{/.test(rt)&&/"(?:docdata|itcsumm)"\\s*:/i.test(rt))
                    capture(new Blob([rt],{type:'application/json'}));
                }
                if(this.responseType==='json'&&this.response&&typeof this.response==='object'){
                  var ro=this.response,rd=(ro.data&&typeof ro.data==='object')?ro.data:null;
                  if(ro.docdata||ro.itcsumm||(rd&&(rd.docdata||rd.itcsumm)))
                    capture(new Blob([JSON.stringify(ro)],{type:'application/json'}));
                }
              }catch(e){}},{once:true});
              return send.apply(this,arguments);
            };
          }
          if(W.fetch){
            var orig=W.fetch;
            W.fetch=function(){
              var result=orig.apply(this,arguments);
              result.then(r=>{
                // GST 2B responses may omit or mislabel MIME/disposition headers.
                // capture() validates the payload signature and ignores unrelated bodies.
                if(!W.__cg2bCaptureOff&&r.status===200)return r.clone().blob().then(capture);
              }).catch(()=>{});
              return result;
            };
          }
        }
        function click2b(e){arm2b();e.click();return O('CLICKED');}
        if(!W.__cgBlobB64){
          var rawDoc=String((D.body&&(D.body.textContent||D.body.innerText))||'').replace(/^\\uFEFF/,'');
          if(rawDoc.length>=40&&rawDoc.length<=25*1024*1024&&/^\\s*\\{/.test(rawDoc)&&/"(?:docdata|itcsumm)"\\s*:/i.test(rawDoc)){
            W.__cg2bLocked=1;
            var docFr=new FileReader();
            docFr.onload=()=>{var res=String(docFr.result||'').split(',')[1]||'';if(res)W.__cgBlobB64=res;else W.__cg2bLocked=0;};
            docFr.onerror=()=>{W.__cg2bLocked=0;};
            docFr.readAsDataURL(new Blob([rawDoc],{type:'application/json'}));
            return O('CLICKED');
          }
        }
        if(W.__cgBlobB64&&W.__cgBlobB64.length>=60){
          try{if(/^(?:PK|(?:\\xEF\\xBB\\xBF)?\\s*[\\[{])/.test(atob(W.__cgBlobB64.slice(0,60))))return O('CLICKED');}catch(e){}
        }
        if(W.__cG||offline2b){
          var hasGenBtn=!!allBtns.find(e=>usable(e)&&/GENERATE JSON FILE TO DOWNLOAD|^GENERATE JSON(?: FILE)?(?: TO DOWNLOAD)?$/i.test(F(e)||String(e.value||'').trim()));
          var file=bs.find(e=>usable(e)&&/^(?:FILE\\s*1|CLICK HERE TO DOWNLOAD(?: JSON(?: FILE)?)?|DOWNLOAD JSON(?: FILE)?)$/i.test(F(e)))||bs.concat(Q('[role=button],input[type=button],span[ng-click],div[ng-click],li[ng-click]')).find(e=>{
            if(!usable(e)||/\\bdisabled\\b/i.test(e.className||''))return false;
            if(/^(?:SPAN|DIV|LI)$/i.test(e.tagName||'')&&F(e).length>=80)return false;
            var label=[F(e),e.value,e.title,e.getAttribute&&e.getAttribute('aria-label'),e.download].filter(Boolean).join(' ');
            if(/excel|xlsx?|pdf|\\bgenerate\\b|gstr[ -]?(?:2a|3b)|\\bfile\\s*[-:#]?\\s*(?!0*1\\b)\\d+/i.test(label))return false;
            var isStrongFile=/\\b(?:file\\s*[-:#]?\\s*0*1\\b|click here to download\\b)/i.test(label)||/\\.(?:zip|json)$/i.test(e.download||'');
            if(!W.__cG&&hasGenBtn&&!isStrongFile)return false;
            if(isStrongFile||/\\b(?:download json\\b|download file\\s*$)/i.test(label))return true;
            if(/^(?:click here|download)$/i.test(F(e))&&e.parentNode){
              var pt=F(e.parentNode);
              if(pt.length<220&&!/excel|xlsx?|pdf|\\bgenerate\\b|gstr[ -]?(?:2a|3b)/i.test(pt)&&/\\b(?:file\\s*[-:#]?\\s*0*1\\b|click here to download\\b|download json\\b)/i.test(pt))return true;
            }
            return false;
          });
          if(file&&(!W.__cgFile1||(!W.__cgRetryFile1&&Date.now()-W.__cgFile1>=20000&&!/in progress|under process|being generated|please wait|try after|processing|pending/i.test(body2b)))){
            if(W.__cgFile1)W.__cgRetryFile1=1;
            W.__cgFile1=Date.now();
            return click2b(file);
          }
        }
        if(W.__cgCard&&!offline2b&&Date.now()-W.__cgCard<12000&&!fv(allBtns,/GENERATE JSON/i))return O('DASH');
        var gen=false,generateButton=null;
        for(var b of allBtns){if(!V(b))continue;var t=F(b)||String(b.value||'').trim();
          if(/GENERATE JSON FILE TO DOWNLOAD|^GENERATE JSON(?: FILE)?(?: TO DOWNLOAD)?$/i.test(t)){
            gen=true;
            if(!W.__cG&&usable(b)){W.__cG=Date.now();return click2b(b);}
            if(usable(b))generateButton=b;
            continue;
          }
          if(!usable(b)||!/DOWNLOAD/i.test(t)||/EXCEL|PDF|GENERATE/i.test(t))continue;
          for(var p=b.parentNode,h=0;p&&h<5;p=p.parentNode,h++){
            var pt=norm2b(F(p)),first=pt.match(/GSTR-\\d+[A-Z]*/i);
            if(!first)continue;
            if(!/^GSTR-2B$/i.test(first[0])||/GSTR-(?:2A|3B)\\b/i.test(pt))break;
            if(dashboard&&sels.length){
              if(sv=P(sels,true)){W.__cgPeriodChanged=1;return sv;}
              if(W.__cgPeriodChanged){W.__cgPeriodChanged=0;return P(sels);}
            }
            if(offline2b)W.__cgFile1=Date.now();
            else W.__cgCard=Date.now();
            return offline2b?click2b(b):(arm2b(),b.click(),O('CLICKED'));
          }
        }
        if(offline2b||W.__cG){
          var unavailable=/no records? (?:for|to generate) GSTR-2B\\b|GSTR-2B (?:could not be|has not been) generated\\b|GSTR-2B (?:for (?:the )?current return period )?is not generated by (?:the )?system/i;
          var banner=Q('.alert-danger,.alert-error,[role=alert],.error-message').some(e=>V(e)&&unavailable.test(norm2b(F(e))));
          var direct=/^Error\\s*[!:.-]?\\s*(?:Either there (?:is|are) |There (?:is|are) )?(?:GSTR-2B|no records? (?:for|to generate) GSTR-2B)/i.test(body2b)&&unavailable.test(body2b.slice(0,240));
          W.__cgNo2b=(banner||direct)?(W.__cgNo2b||0)+1:0;
          if(W.__cgNo2b>=3)return O('NOTGEN');
          var proc=/in progress|under process|being generated|please wait|try after|processing|pending|will take|may take|has been received|been submitted|in queue/i.test(body2b);
          W.__cgJsonWait=(W.__cG&&proc)?1:0;
          if(W.__cG&&!W.__cgNo2b&&!proc&&(W.__cgRetryJson||0)<3&&Date.now()-W.__cG>=45000&&Date.now()-(W.__cgRetryJsonAt||0)>=60000&&generateButton){
            W.__cgRetryJson=(W.__cgRetryJson||0)+1;W.__cgRetryJsonAt=Date.now();return click2b(generateButton);
          }
          if(gen||W.__cG||W.__cgNo2b||/offline download for GSTR-2B/i.test(body2b))return O('DASH');
        }
        if(href.includes('/returns')&&(sv=P(Q('select'))))return sv;
        if(sv=D.querySelector('a[href*="/returns/auth/dash"]'))return cl(sv);
        return (sv=fv(al,/^RETURNS? DASHBOARD$/i)||fv(al,/^(RETURNS|SERVICES)$/i))?cl(sv):O('NONE');
        }catch(e){return O('ERR:'+e);}})()
        """
    }

    // MARK: - Helpers

    private func diagText() -> String {
        guard let d = lastDiag else { return "" }
        var out = ""
        if let u = d["u"] as? String, !u.isEmpty { out += " | page: \(u)" }
        if let b = d["b"] as? String, !b.isEmpty { out += " | text: \(b)" }
        return String(out.prefix(280))
    }

    private func err(code: String, message: String) -> String {
        Self.jsonString(["ok": false, "source": "phone", "code": code, "error": message])
    }

    private func deliver(_ id: String?, _ payload: String) {
        guard !finished else { return }
        finished = true
        uploadJsonB64 = ""
        cancelTimers()
        let rid = id ?? reqId ?? ""
        DispatchQueue.main.async { [weak self] in
            self?.callback(rid, payload)
        }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }

    private static func sanitizeJsonName(_ raw: String) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-")
        var n = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.map {
            allowed.contains($0) ? Character($0) : "_"
        })
        if n.isEmpty { n = "GSTR1.json" }
        if !n.lowercased().hasSuffix(".json") { n += ".json" }
        if n.count > 80 { n = String(n.suffix(80)) }
        return n
    }

    /// ZIP central directory me ".json" entries gin-ta hai.
    private static func jsonEntryCount(_ data: Data) -> Int {
        let b = [UInt8](data)
        var i = 0, n = 0
        while i + 46 <= b.count {
            if b[i] == 0x50, b[i+1] == 0x4b, b[i+2] == 1, b[i+3] == 2 {
                let len = Int(b[i+28]) | (Int(b[i+29]) << 8)
                if i + 46 + len <= b.count,
                   String(decoding: b[(i+46)..<(i+46+len)], as: UTF8.self).lowercased().hasSuffix(".json") { n += 1 }
                i += 46 + len
            } else { i += 1 }
        }
        return n
    }

    private static func looksLike2bJson(_ json: String) -> Bool {
        return json.range(of: #""(?:docdata|itcsumm)"\s*:"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private static func looksLike2bBytes(_ data: Data) -> Bool {
        if data.starts(with: [0x50, 0x4b, 0x03, 0x04]) { return true }
        guard let json = ZipJsonExtractor.extractJson(from: data), json.count >= 40 else { return false }
        return looksLike2bJson(json)
    }

    private static func extractDataUrlBytes(_ url: URL) -> Data? {
        let raw = url.absoluteString
        guard raw.lowercased().hasPrefix("data:"), let comma = raw.firstIndex(of: ",") else { return nil }
        let meta = raw[..<comma].lowercased()
        let body = String(raw[raw.index(after: comma)...])
        if meta.contains(";base64") {
            return Data(base64Encoded: body, options: .ignoreUnknownCharacters)
        }
        let decoded = body.removingPercentEncoding ?? body
        return decoded.data(using: .utf8)
    }

    private static func jsonString(_ obj: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let str = String(data: data, encoding: .utf8) else { return "{}" }
        return str
    }

    private static func parseJsonObject(_ raw: String) -> [String: Any]? {
        guard let data = raw.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return obj
    }
}
