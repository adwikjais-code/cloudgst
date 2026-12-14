import UIKit
import WebKit
import LocalAuthentication
import UniformTypeIdentifiers

private final class MainScriptWeakProxy: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class MainViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private static let maxSlots = 5
    private static let prefBioLock = "cloudgst_bio_lock"
    private static let maxShareBytes = 20 * 1024 * 1024
    private static let maxShareFiles = 10

    private struct PendingShareFile {
        let name: String
        let mime: String
        let size: Int
        let b64: String
    }

    private var server: LocalAssetServer?
    private var webView: WKWebView!
    private var lockView: UIView?
    private var bioUnlocked = false
    private var pageFinished = false
    private var lastAutoRecoverAt: TimeInterval = 0
    private var navRetryCount = 0
    private var wasBackgrounded = false

    private var otpPillBtn: UIButton?
    private var otpPillDot: UIView?
    private var otpStateObserver: NSObjectProtocol?
    private var otpArrivedObserver: NSObjectProtocol?

    private let slotDataStores: [WKWebsiteDataStore] = (0..<maxSlots).map { _ in WKWebsiteDataStore.nonPersistent() }
    private var phoneLogins: [PhoneLogin?] = Array(repeating: nil, count: maxSlots)
    private var phoneFetches: [PhoneFetch?] = Array(repeating: nil, count: maxSlots)
    private var uploadBuffers: [String] = Array(repeating: "", count: maxSlots)
    private var pendingShares: [PendingShareFile] = []
    private let shareReader = DispatchQueue(label: "CloudGST.ShareReader", qos: .userInitiated)
    private var shareFlush: DispatchWorkItem?

    deinit {
        if let obs = otpStateObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = otpArrivedObserver { NotificationCenter.default.removeObserver(obs) }
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "cloudgst")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x26 / 255.0, blue: 0x5C / 255.0, alpha: 1.0)
        setupWebView()
        setupOtpFloatingPill()
        setupOtpObservers()
        if needsLock() {
            showLockScreen()
        } else {
            startServerAndLoad()
            GstOtpImapMonitor.shared.startIfEnabled()
        }
    }

    func onAppDidEnterBackground() {
        wasBackgrounded = true
        if needsLock() {
            // Lock turant wapas lagao: background snapshot me koi private data na dikhe,
            // aur foreground par Face ID / Touch ID / Passcode dobaara maange bina kuch unlock na ho
            bioUnlocked = false
            if lockView == nil {
                showLockScreen(autoAsk: false)
            }
        }
        server?.pauseForBackground()
        GstOtpNotificationCenter.shared.scheduleBackgroundRefresh()
    }

    func onAppWillEnterForeground() {
        if lockView != nil {
            // Re-prompt after background — askBiometric() success par hi data load hoga
            askBiometric()
            return
        }
        server?.ensureRunning(forceRestart: true) { [weak self] indexURL in
            self?.verifyWebViewHealth(indexURL: indexURL)
        }
        GstOtpImapMonitor.shared.startIfEnabled()
    }

    func onAppDidBecomeActive() {
        guard lockView == nil else { return }
        receiveExtensionBatches()
        server?.ensureRunning(forceRestart: false) { [weak self] indexURL in
            self?.verifyWebViewHealth(indexURL: indexURL)
            // Re-check shortly after activation in case WKWebView was mid-reload on foreground transition
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                self?.verifyWebViewHealth(indexURL: indexURL)
            }
        }
        GstOtpImapMonitor.shared.startIfEnabled()
        if wasBackgrounded && GstOtpStore.shared.isServiceEnabled && GstOtpStore.shared.hasCredentials {
            wasBackgrounded = false
            GstOtpImapMonitor.shared.wakeAndCheckNewMail()
        }
    }

    private func verifyWebViewHealth(indexURL: URL) {
        guard lockView == nil, webView != nil else { return }
        if webView.url == nil {
            if !webView.isLoading {
                webView.load(URLRequest(url: indexURL))
            }
            return
        }
        guard !webView.isLoading else { return }
        let healthJS = """
        (function(){
          try {
            if (!document.body || !document.body.children.length) return 'empty-dom';
            var links = document.querySelectorAll('link[rel="stylesheet"]');
            if (!links.length) return 'no-links';
            for (var i = 0; i < links.length; i++) {
              if (!links[i].sheet) return 'missing-sheet';
              try {
                if (!links[i].sheet.cssRules || !links[i].sheet.cssRules.length) return 'empty-sheet';
              } catch (e) {}
            }
            var m = document.getElementById('addClientMenu');
            if (m && m.classList.contains('hidden') && getComputedStyle(m).display !== 'none') return 'css-unapplied';
            return 'ok';
          } catch (e) { return 'err'; }
        })()
        """
        webView.evaluateJavaScript(healthJS) { [weak self] result, error in
            guard let self = self, self.lockView == nil else { return }
            let status = (result as? String) ?? "err"
            guard error != nil || status != "ok" else { return }
            let t = Date().timeIntervalSince1970
            guard t - self.lastAutoRecoverAt >= 2.5 else { return }
            self.lastAutoRecoverAt = t
            self.server?.ensureRunning(forceRestart: true) { [weak self] freshURL in
                guard let self = self, self.lockView == nil else { return }
                self.webView.load(URLRequest(url: freshURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
            }
        }
    }

    // MARK: - WebView Setup & Synchronous JS Bridge Shim

    /// Kaam chal raha reg.gst.gov.in window — openRegWithData seedha isme inject karta hai
    private weak var activeRegBrowser: RegBrowserViewController?

    private func setupWebView() {
        let ucc = WKUserContentController()
        ucc.add(MainScriptWeakProxy(self), name: "cloudgst")

        let bridgeScript = WKUserScript(
            source: buildNativeBridgeShimScript(),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        ucc.addUserScript(bridgeScript)

        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        webView.backgroundColor = .systemBackground

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    private func startServerAndLoad() {
        guard let appFolder = Bundle.main.url(forResource: "app", withExtension: nil) else {
            showToast("❌ App web bundle missing in IPA")
            return
        }
        if server == nil {
            server = LocalAssetServer(rootURL: appFolder)
        }
        let currentBuild = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "") + ":" + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "")
        let lastBuildKey = "cloudgst_last_asset_build"
        let prevBuild = UserDefaults.standard.string(forKey: lastBuildKey) ?? ""
        let loadIndex = { [weak self] in
            guard let self = self else { return }
            self.server?.start { [weak self] indexURL in
                guard let self = self else { return }
                if self.webView.url == nil {
                    self.webView.load(URLRequest(url: indexURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
                }
            }
        }
        if prevBuild != currentBuild {
            UserDefaults.standard.set(currentBuild, forKey: lastBuildKey)
            let cacheOnly: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
            WKWebsiteDataStore.default().removeData(ofTypes: cacheOnly, modifiedSince: Date(timeIntervalSince1970: 0)) {
                loadIndex()
            }
        } else {
            loadIndex()
        }
    }

    private func buildNativeBridgeShimScript() -> String {
        let appVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "6.2.1"
        let bioStat = bioStatusText()
        let bioEnabled = UserDefaults.standard.bool(forKey: Self.prefBioLock)
        return """
        (function(){
          if (window.CloudGSTNative) return;
          var C = window.__iosBridgeCache = {
            payloads: Object.create(null),
            staging: Object.create(null),
            fetchSteps: Object.create(null),
            stage: 'idle',
            bioStatus: \(jsQuote(bioStat)),
            bioEnabled: \(bioEnabled ? "true" : "false"),
            pendingShares: []
          };
          function post(obj) {
            try { window.webkit.messageHandlers.cloudgst.postMessage(obj); } catch (e) {}
          }
          function mkId(prefix, slot) {
            return prefix + '_' + slot + '_' + Date.now() + '_' + Math.floor(Math.random() * 9000 + 1000);
          }
          window.__iosSetPayloadChunk = function(id, chunk, append, done) {
            var next = append ? ((C.staging[id] || '') + chunk) : chunk;
            if (done === false) {
              C.staging[id] = next;
            } else {
              delete C.staging[id];
              C.payloads[id] = next;
            }
          };
          window.__iosFetchStep = function(id, step) {
            if (Object.prototype.hasOwnProperty.call(C.fetchSteps,id)) C.fetchSteps[id] = step;
          };
          window.__iosSetStage = function(st) { C.stage = String(st || 'idle'); };
          window.__iosSetBio = function(st, en) { C.bioStatus = String(st || 'none'); C.bioEnabled = !!en; };
          window.__iosClearShares = function() { C.pendingShares = []; };
          window.__iosPushShareMeta = function(idx, name, mime, size) {
            C.pendingShares[idx] = { idx: idx, name: name, mime: mime, size: size, b64: '' };
          };
          window.__iosAppendShareChunk = function(idx, chunk) {
            if (C.pendingShares[idx]) C.pendingShares[idx].b64 += chunk;
          };

          window.CloudGSTNative = {
            appVersion: function() { return \(jsQuote(appVer)); },
            hasBiometric: function() { return C.bioStatus !== 'none'; },
            bioStatus: function() { return C.bioStatus; },
            isBioLockEnabled: function() { return !!C.bioEnabled; },
            resetRegistration: function() { post({ cmd: 'resetRegistration' }); },
            setBioLock: function(en) { C.bioEnabled = !!en; post({ cmd: 'setBioLock', enable: !!en }); },
            saveBase64: function(name, b64) { post({ cmd: 'saveBase64', name: String(name || 'file'), b64: String(b64 || '') }); },
            shareBase64: function(name, b64, text) { post({ cmd: 'shareBase64', name: String(name || 'file'), b64: String(b64 || ''), text: String(text || '') }); },
            shareText: function(text, title) { post({ cmd: 'shareText', text: String(text || ''), title: String(title || 'Share') }); },
            openPortal: function(u, p, g, fp, per) {
              post({ cmd: 'openPortal', u: String(u || ''), p: String(p || ''), g: String(g || ''), fp: String(fp || ''), per: String(per || '') });
            },
            openReg: function() { post({ cmd: 'openReg' }); },
            basketBridge: true,
            openRegWithFiles: function(filesJson) { post({ cmd: 'openRegWithFiles', files: String(filesJson || '[]') }); },
            openRegWithData: function(dataJson) { post({ cmd: 'openRegWithData', data: String(dataJson || '{}') }); },
            phoneMaxParallel: function() { return \(Self.maxSlots); },
            phoneLoginAvailable: function() { return true; },
            phoneFetchAvailable: function() { return true; },
            phoneUploadAvailable: function() { return true; },
            phoneLoginVisible: function(show) {},
            phoneLoginStartSlot: function(slot, user, pass) {
              var s = Math.max(0, Math.min(\(Self.maxSlots - 1), Number(slot) || 0));
              var id = mkId('pl', s);
              delete C.payloads[id];
              delete C.staging[id];
              post({ cmd: 'phoneLoginStartSlot', slot: s, id: id, user: String(user || ''), pass: String(pass || '') });
              return id;
            },
            phoneLoginStart: function(user, pass) { return this.phoneLoginStartSlot(0, user, pass); },
            phoneLoginCaptchaSlot: function(slot, captcha) {
              post({ cmd: 'phoneLoginCaptchaSlot', slot: Number(slot) || 0, captcha: String(captcha || '') });
            },
            phoneLoginCaptcha: function(captcha) { this.phoneLoginCaptchaSlot(0, captcha); },
            phoneLoginOtpSlot: function(slot, otp) {
              post({ cmd: 'phoneLoginOtpSlot', slot: Number(slot) || 0, otp: String(otp || '') });
            },
            phoneLoginOtp: function(otp) { this.phoneLoginOtpSlot(0, otp); },
            phoneCancelSlot: function(slot) {
              post({ cmd: 'phoneCancelSlot', slot: Number(slot) || 0 });
            },
            phoneFetch2bSlot: function(slot, fyLabel, monLabel) {
              var s = Math.max(0, Math.min(\(Self.maxSlots - 1), Number(slot) || 0));
              var id = mkId('pf', s);
              C.fetchSteps[id] = 'starting';
              delete C.payloads[id];
              delete C.staging[id];
              post({ cmd: 'phoneFetch2bSlot', slot: s, id: id, fy: String(fyLabel || ''), mon: String(monLabel || '') });
              return id;
            },
            phoneFetch2b: function(fyLabel, monLabel) { return this.phoneFetch2bSlot(0, fyLabel, monLabel); },
            phoneUploadInit: function(slot) {
              post({ cmd: 'phoneUploadInit', slot: Number(slot) || 0 });
              return true;
            },
            phoneUploadAppend: function(slot, chunk) {
              post({ cmd: 'phoneUploadAppend', slot: Number(slot) || 0, chunk: String(chunk || '') });
              return true;
            },
            phoneUploadGstr1Slot: function(slot, fyLabel, monLabel, fileName) {
              var s = Math.max(0, Math.min(\(Self.maxSlots - 1), Number(slot) || 0));
              var id = mkId('pu', s);
              delete C.payloads[id];
              delete C.staging[id];
              post({ cmd: 'phoneUploadGstr1Slot', slot: s, id: id, fy: String(fyLabel || ''), mon: String(monLabel || ''), fileName: String(fileName || 'GSTR1.json') });
              return id;
            },
            phonePayloadFor: function(id) {
              var v = C.payloads[String(id || '')];
              return typeof v === 'string' ? v : '';
            },
            phoneFetchChunk: function(id, offset, len) {
              var p = C.payloads[String(id || '')];
              if (!p) return '';
              var off = Math.max(0, Number(offset) || 0);
              var L = Math.max(1, Math.min(Number(len) || 200000, 400000));
              return p.slice(off, off + L);
            },
            clearPhonePayload: function(id) {
              var k = String(id || '');
              delete C.payloads[k];
              delete C.staging[k];
              delete C.fetchSteps[k];
            },
            phoneFetchStageFor: function(id) { return C.fetchSteps[id] || ''; },
            phoneStage: function() { return C.stage || 'idle'; },
            hasExternalKeyboard: function() { return false; },
            hideSoftKeyboard: function() {},
            getPendingShareMeta: function() {
              var arr = (C.pendingShares || []).filter(Boolean).map(function(f, i) {
                return { idx: i, name: f.name, mime: f.mime, size: f.size, b64Len: (f.b64 || '').length };
              });
              return JSON.stringify(arr);
            },
            getPendingShareChunk: function(idx, offset, len) {
              var list = (C.pendingShares || []).filter(Boolean);
              var f = list[Number(idx) || 0];
              if (!f || !f.b64) return '';
              var off = Math.max(0, Number(offset) || 0);
              var L = Math.max(1, Number(len) || 200000);
              return f.b64.slice(off, off + L);
            },
            clearPendingShare: function() { C.pendingShares = []; post({ cmd: 'clearPendingShare' }); },
            toast: function(msg) { post({ cmd: 'toast', msg: String(msg || '') }); }
          };

          // Bridge <a download> blob:/data: downloads (including detached a.click() elements!) to native iOS share/save sheet
          function bridgeAnchorDownload(a) {
            try {
              var h = (a && a.getAttribute && a.getAttribute('href')) || (a && a.href) || '';
              if (h.indexOf('blob:') !== 0 && h.indexOf('data:') !== 0) return false;
              var fname = (a.getAttribute && a.getAttribute('download')) || ('CloudGST_' + Date.now());
              fetch(h).then(function(r){ return r.blob(); }).then(function(b){
                var fr = new FileReader();
                fr.onload = function() {
                  var b64 = String(fr.result || '').split(',')[1] || '';
                  if (b64) window.CloudGSTNative.saveBase64(fname, b64);
                };
                fr.readAsDataURL(b);
              }).catch(function(){});
              return true;
            } catch (e) { return false; }
          }
          try {
            var origAnchorClick = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function() {
              if (bridgeAnchorDownload(this)) return;
              return origAnchorClick.apply(this, arguments);
            };
          } catch (e) {}
          document.addEventListener('click', function(ev) {
            var a = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
            if (!a) return;
            if (bridgeAnchorDownload(a)) ev.preventDefault();
          }, true);
        })();
        """
    }

    // MARK: - WKNavigationDelegate & WKUIDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        // Naya document load ho raha hai: purana DOM ab valid nahi — share-in files
        // sirf naye page ke ready hone par hi push honi chahiye (warna wo gum ho jati hain)
        pageFinished = false
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageFinished = true
        navRetryCount = 0
        webView.evaluateJavaScript("document.documentElement.classList.add('native-app');", completionHandler: nil)
        if bioUnlocked {
            webView.evaluateJavaScript("(window.cloudGstNativeUnlocked&&window.cloudGstNativeUnlocked())", completionHandler: nil)
        }
        flushPendingSharesToWeb()
        if let url = server?.baseURL {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                self?.verifyWebViewHealth(indexURL: url)
            }
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageFinished = false
        server?.ensureRunning(forceRestart: true) { [weak self] indexURL in
            guard let self = self, self.lockView == nil else { return }
            self.webView.load(URLRequest(url: indexURL))
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        recoverFromLocalLoadError(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        recoverFromLocalLoadError(error)
    }

    private func recoverFromLocalLoadError(_ error: Error) {
        let nsErr = error as NSError
        guard nsErr.code != NSURLErrorCancelled, navRetryCount < 3 else { return }
        navRetryCount += 1
        server?.ensureRunning(forceRestart: true) { [weak self] indexURL in
            guard let self = self, self.lockView == nil else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                self?.webView.load(URLRequest(url: indexURL))
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.allow); return }
        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()
        if scheme == "http" && host == "127.0.0.1" {
            decisionHandler(.allow)
            return
        }
        if scheme == "tel" || scheme == "mailto" || scheme == "whatsapp" || host == "wa.me" || host == "api.whatsapp.com" || scheme == "https" || scheme == "http" {
            if navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            let scheme = (url.scheme ?? "").lowercased()
            if scheme == "http" || scheme == "https" || scheme == "tel" || scheme == "mailto" || scheme == "whatsapp" {
                UIApplication.shared.open(url)
            }
        }
        return nil
    }

    private func topMostPresenter() -> UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        return top
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let ac = UIAlertController(title: "CloudGST", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        topMostPresenter().present(ac, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let ac = UIAlertController(title: "CloudGST", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        topMostPresenter().present(ac, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let ac = UIAlertController(title: "CloudGST", message: prompt, preferredStyle: .alert)
        ac.addTextField { $0.text = defaultText }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(ac.textFields?.first?.text) })
        topMostPresenter().present(ac, animated: true)
    }

    // MARK: - WKScriptMessageHandler (JS -> Native)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let cmd = body["cmd"] as? String else { return }

        switch cmd {
        case "phoneLoginStartSlot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let id = body["id"] as? String ?? ""
            let user = body["user"] as? String ?? ""
            let pass = body["pass"] as? String ?? ""
            startPhoneLoginSlot(slot: slot, id: id, user: user, pass: pass)

        case "phoneLoginCaptchaSlot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let cap = body["captcha"] as? String ?? ""
            phoneLogins[slot]?.submitCaptcha(cap)

        case "phoneLoginOtpSlot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let otp = body["otp"] as? String ?? ""
            phoneLogins[slot]?.submitOtp(otp)

        case "phoneCancelSlot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            phoneLogins[slot]?.cancel()
            phoneFetches[slot]?.cancel()
            uploadBuffers[slot] = ""
            pushStageToWeb()

        case "phoneFetch2bSlot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let id = body["id"] as? String ?? ""
            let fy = body["fy"] as? String ?? ""
            let mon = body["mon"] as? String ?? ""
            startPhoneFetchSlot(slot: slot, id: id, fy: fy, mon: mon)

        case "phoneUploadInit":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            uploadBuffers[slot] = ""

        case "phoneUploadAppend":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let chunk = body["chunk"] as? String ?? ""
            uploadBuffers[slot].append(chunk)

        case "phoneUploadGstr1Slot":
            let slot = clampSlot(body["slot"] as? Int ?? 0)
            let id = body["id"] as? String ?? ""
            let fy = body["fy"] as? String ?? ""
            let mon = body["mon"] as? String ?? ""
            let fileName = body["fileName"] as? String ?? "GSTR1.json"
            startPhoneUploadSlot(slot: slot, id: id, fy: fy, mon: mon, fileName: fileName)

        case "openPortal":
            let vc = PortalLoginViewController(
                username: body["u"] as? String ?? "",
                password: body["p"] as? String ?? "",
                gstin: body["g"] as? String ?? "",
                fp: body["fp"] as? String ?? "",
                periodLabel: body["per"] as? String ?? ""
            )
            let host = PortalHostViewController(portalVC: vc)
            topMostPresenter().present(host, animated: true)

        case "openReg":
            guard Bundle.main.object(forInfoDictionaryKey: "RegistrationApp") as? Bool == true else { return }
            // In-app browser (WKWebView): reg.gst.gov.in andar hi khulta hai,
            // "I am a" -> Taxpayer, State -> Uttar Pradesh, Email pre-filled (user badal sakta hai)
            let reg = RegBrowserViewController()
            activeRegBrowser = reg
            topMostPresenter().present(reg, animated: true)

        case "openRegWithFiles":
            guard Bundle.main.object(forInfoDictionaryKey: "RegistrationApp") as? Bool == true else { return }
            // Share inbox (WhatsApp photos) -> New Registration panel: photos "upload hone wale" box me
            var importFiles: [[String: String]] = []
            if let s = body["files"] as? String, let data = s.data(using: .utf8),
               let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: String]] {
                importFiles = arr
            }
            if let active = activeRegBrowser, active.viewIfLoaded?.window != nil {
                active.basketHost = self
                active.appendDocuments(importFiles)
                return
            }
            let regWithFiles = RegBrowserViewController(importFiles: importFiles)
            regWithFiles.basketHost = self
            activeRegBrowser = regWithFiles
            topMostPresenter().present(regWithFiles, animated: true)

        case "openRegWithData":
            guard Bundle.main.object(forInfoDictionaryKey: "RegistrationApp") as? Bool == true else { return }
            // Workbench (pageNewRegMain) -> Part A/B autofill: data portal page me inject
            let dataStr = body["data"] as? String ?? "{}"
            if let active = activeRegBrowser, active.view.window != nil {
                active.applyRegData(dataStr)
            } else {
                let regData = RegBrowserViewController(importFiles: [], pendingRegData: dataStr)
                activeRegBrowser = regData
                topMostPresenter().present(regData, animated: true)
            }

        case "saveBase64":
            presentShareFile(name: body["name"] as? String ?? "CloudGST_file", b64: body["b64"] as? String ?? "", text: nil)

        case "shareBase64":
            presentShareFile(name: body["name"] as? String ?? "CloudGST_file", b64: body["b64"] as? String ?? "", text: body["text"] as? String)

        case "shareText":
            let txt = body["text"] as? String ?? ""
            let av = UIActivityViewController(activityItems: [txt], applicationActivities: nil)
            configurePopover(av)
            topMostPresenter().present(av, animated: true)

        case "copyText":
            let txt = body["text"] as? String ?? ""
            UIPasteboard.general.string = txt

        case "resetRegistration":
            guard message.frameInfo.isMainFrame, message.webView === webView else { return }
            // Registration uses a nonpersistent WKWebsiteDataStore. Remove its
            // separate native backup and queued share batches before acknowledging.
            var cleared = activeRegBrowser?.viewIfLoaded?.window == nil
            if cleared {
                do {
                    if let root = RegistrationShareGroup.container {
                        let fm = FileManager.default
                        for url in try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) {
                            if url.lastPathComponent.hasPrefix("incoming-") || url.lastPathComponent.hasPrefix(".import-") {
                                try fm.removeItem(at: url)
                            }
                        }
                    }
                    pendingShares.removeAll()
                    RegBrowserViewController.resetSavedScans()
                    UserDefaults.standard.removeObject(forKey: Self.prefBioLock)
                    bioUnlocked = false
                } catch { cleared = false }
            }
            let result = cleared ? "true" : "false"
            webView?.evaluateJavaScript("window.__cgResetFinished && window.__cgResetFinished(\(result))", completionHandler: nil)

        case "setBioLock":
            let en = body["enable"] as? Bool ?? false
            setBioLock(en)

        case "clearPendingShare":
            // JS already cleared its delivered snapshot. New files may be waiting for unlock.
            break

        case "toast":
            if let msg = body["msg"] as? String, !msg.isEmpty {
                showToast(msg)
            }

        default:
            break
        }
    }

    // MARK: - 5-Slot Parallel Phone Mode Orchestration

    private func clampSlot(_ slot: Int) -> Int {
        max(0, min(Self.maxSlots - 1, slot))
    }

    private func startPhoneLoginSlot(slot: Int, id: String, user: String, pass: String) {
        if phoneLogins[slot] == nil {
            phoneLogins[slot] = PhoneLogin(slot: slot, dataStore: slotDataStores[slot]) { [weak self] reqId, payload in
                self?.pushPayloadToWeb(id: reqId, payload: payload)
            }
        }
        if phoneLogins[slot]?.isBusy == true {
            pushPayloadToWeb(id: id, payload: "{\"ok\":false,\"source\":\"phone\",\"code\":\"busy\",\"error\":\"Tab \(slot + 1) par login pehle se chal raha hai.\"}")
            return
        }
        phoneLogins[slot]?.start(id: id, user: user, pass: pass, host: view)
    }

    private func startPhoneFetchSlot(slot: Int, id: String, fy: String, mon: String) {
        if phoneFetches[slot] == nil {
            phoneFetches[slot] = PhoneFetch(slot: slot, dataStore: slotDataStores[slot]) { [weak self] reqId, payload in
                self?.pushPayloadToWeb(id: reqId, payload: payload)
            }
        }
        phoneFetches[slot]?.reportStep = { [weak self] reqId, step in
            guard let self = self else { return }
            let js = "window.__iosFetchStep&&window.__iosFetchStep(\(self.jsQuote(reqId)),\(self.jsQuote(step)));"
            self.webView.evaluateJavaScript(js, completionHandler: nil)
        }
        phoneFetches[slot]?.start(id: id, fy: fy, mon: mon, host: view)
    }

    private func startPhoneUploadSlot(slot: Int, id: String, fy: String, mon: String, fileName: String) {
        let jsonB64 = uploadBuffers[slot]
        uploadBuffers[slot] = ""
        if phoneFetches[slot] == nil {
            phoneFetches[slot] = PhoneFetch(slot: slot, dataStore: slotDataStores[slot]) { [weak self] reqId, payload in
                self?.pushPayloadToWeb(id: reqId, payload: payload)
            }
        }
        phoneFetches[slot]?.startUploadGstr1(id: id, fy: fy, mon: mon, fileName: fileName, jsonBase64: jsonB64, host: view)
    }

    private func pushPayloadToWeb(id: String, payload: String) {
        guard !id.isEmpty else { return }
        let chunkSize = 200_000
        var offset = payload.startIndex
        var isFirst = true
        while offset < payload.endIndex {
            let end = payload.index(offset, offsetBy: chunkSize, limitedBy: payload.endIndex) ?? payload.endIndex
            let chunk = String(payload[offset..<end])
            let isLast = (end == payload.endIndex)
            let js = "window.__iosSetPayloadChunk&&window.__iosSetPayloadChunk(\(jsQuote(id)),\(jsQuote(chunk)),\(isFirst ? "false" : "true"),\(isLast ? "true" : "false"));"
            webView.evaluateJavaScript(js, completionHandler: nil)
            isFirst = false
            offset = end
        }
        if isFirst {
            let js = "window.__iosSetPayloadChunk&&window.__iosSetPayloadChunk(\(jsQuote(id)),'',false,true);"
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
        pushStageToWeb()
    }

    private func pushStageToWeb() {
        var parts: [String] = []
        for i in 0..<Self.maxSlots {
            if let l = phoneLogins[i], l.isBusy {
                parts.append("T\(i + 1):login:\(l.stage)")
            } else if let f = phoneFetches[i], f.isBusy {
                parts.append("T\(i + 1):fetch:\(f.stage)")
            }
        }
        let st = parts.isEmpty ? "idle" : parts.joined(separator: " | ")
        webView.evaluateJavaScript("window.__iosSetStage&&window.__iosSetStage(\(jsQuote(st)));", completionHandler: nil)
    }

    // MARK: - Incoming Shared / Open-In Files (WhatsApp / Files / Mail / Safari -> CloudGST)

    private func receiveExtensionBatches() {
        guard let root = RegistrationShareGroup.container else { return }
        shareReader.async { [weak self] in
            let fm = FileManager.default
            let batches = (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
            for batch in batches {
                let name = batch.lastPathComponent
                guard name.hasPrefix("incoming-") || name.hasPrefix(".import-") else { continue }
                if let date = try? batch.resourceValues(forKeys: [.creationDateKey]).creationDate,
                   date.timeIntervalSinceNow < -86400 {
                    try? fm.removeItem(at: batch)
                    continue
                }
                guard name.hasPrefix("incoming-"), let files = try? fm.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil),
                      (1...Self.maxShareFiles).contains(files.count) else { continue }
                let claimed = root.appendingPathComponent(".import-" + UUID().uuidString)
                do { try fm.moveItem(at: batch, to: claimed) } catch { continue }
                let urls = files.map { claimed.appendingPathComponent($0.lastPathComponent) }.sorted { $0.lastPathComponent < $1.lastPathComponent }
                DispatchQueue.main.async { self?.handleIncomingShareURLs(urls, importedFolder: claimed) }
            }
        }
    }

    func handleIncomingShareURLs(_ urls: [URL], importedFolder: URL? = nil) {
        guard !urls.isEmpty else { return }
        let limited = Array(urls.prefix(Self.maxShareFiles))
        if limited.count < urls.count { showToast("एक बार में 10 फाइलें। बाकी अगली बार जोड़ें।") }
        shareReader.async { [weak self] in
            guard let self = self else { return }
            defer { if let folder = importedFolder { try? FileManager.default.removeItem(at: folder) } }
            var loaded: [PendingShareFile] = []
            var skippedLarge = 0
            for url in limited {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url), !data.isEmpty else { continue }
                if data.count > Self.maxShareBytes {
                    skippedLarge += 1
                    continue
                }
                let filename = importedFolder == nil ? url.lastPathComponent : String(url.lastPathComponent.dropFirst(3))
                let name = filename.isEmpty ? "Shared_\(Int(Date().timeIntervalSince1970))" : filename
                let mime = Self.guessMime(fileName: name)
                loaded.append(PendingShareFile(name: name, mime: mime, size: data.count, b64: data.base64EncodedString()))
            }
            DispatchQueue.main.async {
                if loaded.isEmpty {
                    self.showToast(skippedLarge > 0 ? "⚠️ Shared file 20 MB se badi hai — upload nahi ho sakti." : "⚠️ Shared file padh nahi paye.")
                    return
                }
                self.pendingShares.append(contentsOf: loaded)
                if skippedLarge > 0 {
                    self.showToast("⚠️ \(skippedLarge) file 20 MB se badi thi, skip kar di gayi.")
                }
                // WhatsApp may open each attachment in a separate URL callback.
                self.shareFlush?.cancel()
                let flush = DispatchWorkItem { [weak self] in self?.flushPendingSharesToWeb() }
                self.shareFlush = flush
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.65, execute: flush)
            }
        }
    }

    private func flushPendingSharesToWeb() {
        guard lockView == nil, pageFinished, !pendingShares.isEmpty else { return }
        let files = pendingShares
        pendingShares.removeAll()

        webView.evaluateJavaScript("window.__iosClearShares&&window.__iosClearShares();", completionHandler: nil)
        let chunkSize = 200_000
        for (idx, f) in files.enumerated() {
            let metaJs = "window.__iosPushShareMeta&&window.__iosPushShareMeta(\(idx),\(jsQuote(f.name)),\(jsQuote(f.mime)),\(f.size));"
            webView.evaluateJavaScript(metaJs, completionHandler: nil)
            var off = f.b64.startIndex
            while off < f.b64.endIndex {
                let end = f.b64.index(off, offsetBy: chunkSize, limitedBy: f.b64.endIndex) ?? f.b64.endIndex
                let chunk = String(f.b64[off..<end])
                let chunkJs = "window.__iosAppendShareChunk&&window.__iosAppendShareChunk(\(idx),\(jsQuote(chunk)));"
                webView.evaluateJavaScript(chunkJs, completionHandler: nil)
                off = end
            }
        }
        webView.evaluateJavaScript("(function(){try{if(window.cloudGstHandleSharedFiles)window.cloudGstHandleSharedFiles();}catch(e){}})()", completionHandler: nil)
    }

    // MARK: - File Export / Share Sheet (PDF, CSV, JSON)

    private func presentShareFile(name: String, b64: String, text: String?) {
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            showToast("❌ File decode nahi ho payi")
            return
        }
        let cleanName = name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "\\", with: "_")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(cleanName.isEmpty ? "CloudGST_file" : cleanName)
        do {
            try data.write(to: url, options: .atomic)
            var items: [Any] = [url]
            if let t = text, !t.isEmpty { items.append(t) }
            let av = UIActivityViewController(activityItems: items, applicationActivities: nil)
            configurePopover(av)
            topMostPresenter().present(av, animated: true)
        } catch {
            showToast("❌ Save fail: \(error.localizedDescription)")
        }
    }

    private func configurePopover(_ av: UIActivityViewController) {
        if let pop = av.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
    }

    // MARK: - Touch ID / Face ID / Passcode Lock

    private func bioStatusText() -> String {
        let ctx = LAContext()
        var err: NSError?
        if ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) {
            return "fingerprint"
        }
        if ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) {
            return "device_pin"
        }
        return "none"
    }

    private func needsLock() -> Bool {
        bioStatusText() != "none" && UserDefaults.standard.bool(forKey: Self.prefBioLock)
    }

    private func syncBioStateToWeb() {
        let st = bioStatusText()
        let en = UserDefaults.standard.bool(forKey: Self.prefBioLock)
        webView?.evaluateJavaScript("window.__iosSetBio&&window.__iosSetBio(\(jsQuote(st)),\(en ? "true" : "false"));", completionHandler: nil)
    }

    private func setBioLock(_ enable: Bool) {
        if !enable {
            UserDefaults.standard.set(false, forKey: Self.prefBioLock)
            bioUnlocked = false
            syncBioStateToWeb()
            showToast("Touch ID / Face ID lock OFF")
            return
        }
        if bioStatusText() == "none" {
            UserDefaults.standard.set(false, forKey: Self.prefBioLock)
            syncBioStateToWeb()
            showToast("iPad Settings me pehle Touch ID / Passcode set karein")
            return
        }
        UserDefaults.standard.set(true, forKey: Self.prefBioLock)
        syncBioStateToWeb()
        showToast("Touch ID / Passcode lock ON")
    }

    private func showLockScreen(autoAsk: Bool = true) {
        let overlay = UIView(frame: view.bounds)
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x26 / 255.0, blue: 0x5C / 255.0, alpha: 1.0)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false

        let titleLbl = UILabel()
        titleLbl.text = "CloudGST"
        titleLbl.font = .boldSystemFont(ofSize: 28)
        titleLbl.textColor = .white

        let subLbl = UILabel()
        subLbl.text = "Touch ID / Face ID ya Passcode se kholein"
        subLbl.font = .systemFont(ofSize: 15)
        subLbl.textColor = UIColor(red: 0xC1 / 255.0, green: 0x9A / 255.0, blue: 0x38 / 255.0, alpha: 1.0)

        let btn = UIButton(type: .system)
        btn.setTitle("👆 Unlock", for: .normal)
        btn.titleLabel?.font = .boldSystemFont(ofSize: 17)
        btn.backgroundColor = UIColor(red: 0xC1 / 255.0, green: 0x9A / 255.0, blue: 0x38 / 255.0, alpha: 1.0)
        btn.setTitleColor(UIColor(red: 0x12 / 255.0, green: 0x26 / 255.0, blue: 0x5C / 255.0, alpha: 1.0), for: .normal)
        btn.layer.cornerRadius = 12
        btn.contentEdgeInsets = UIEdgeInsets(top: 12, left: 32, bottom: 12, right: 32)
        btn.addTarget(self, action: #selector(unlockTapped), for: .touchUpInside)

        stack.addArrangedSubview(titleLbl)
        stack.addArrangedSubview(subLbl)
        stack.addArrangedSubview(btn)
        overlay.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: overlay.centerYAnchor)
        ])

        view.addSubview(overlay)
        lockView = overlay
        if autoAsk { askBiometric() }
    }

    @objc private func unlockTapped() { askBiometric() }

    private func askBiometric() {
        let ctx = LAContext()
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "CloudGST unlock karein") { [weak self] ok, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if ok {
                    self.bioUnlocked = true
                    self.lockView?.removeFromSuperview()
                    self.lockView = nil
                    self.receiveExtensionBatches()
                    self.startServerAndLoad()
                    GstOtpImapMonitor.shared.startIfEnabled()
                    if self.pageFinished {
                        self.webView.evaluateJavaScript("(window.cloudGstNativeUnlocked&&window.cloudGstNativeUnlocked())", completionHandler: nil)
                        self.flushPendingSharesToWeb()
                    }
                }
            }
        }
    }

    // MARK: - iPad Hardware Keyboard Shortcuts (Ctrl+1..5, Ctrl+S, Esc)

    override var keyCommands: [UIKeyCommand]? {
        func mk(_ input: String, _ mods: UIKeyModifierFlags, _ sel: Selector, _ title: String) -> UIKeyCommand {
            let cmd = UIKeyCommand(input: input, modifierFlags: mods, action: sel)
            cmd.discoverabilityTitle = title
            if #available(iOS 15.0, *) { cmd.wantsPriorityOverSystemBehavior = true }
            return cmd
        }
        return [
            mk("1", .control, #selector(kbPage1), "Clients"),
            mk("2", .control, #selector(kbPage2), "Fees"),
            mk("3", .control, #selector(kbPage3), "Etsy Master"),
            mk("4", .control, #selector(kbPage4), "GSTR-1 JSON"),
            mk("5", .control, #selector(kbPage5), "GST Portal"),
            mk("s", .control, #selector(kbSearch), "Search"),
            mk(UIKeyCommand.inputEscape, [], #selector(kbBack), "Back")
        ]
    }

    private func sendShortcut(_ cmd: String) {
        guard pageFinished, lockView == nil else { return }
        webView.evaluateJavaScript("(window.cloudGstHandleShortcut&&window.cloudGstHandleShortcut(\(jsQuote(cmd))))", completionHandler: nil)
    }

    @objc private func kbPage1() { sendShortcut("page:1") }
    @objc private func kbPage2() { sendShortcut("page:2") }
    @objc private func kbPage3() { sendShortcut("page:3") }
    @objc private func kbPage4() { sendShortcut("page:4") }
    @objc private func kbPage5() { sendShortcut("page:5") }
    @objc private func kbSearch() { sendShortcut("search") }
    @objc private func kbBack() { sendShortcut("back") }

    // Catch hardware keyboard keys even when WKWebView dropped input focus (e.g. between Captcha #1 and Captcha #2)
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if pageFinished, lockView == nil {
            for press in presses {
                guard let key = press.key else { continue }
                let blockedMods: UIKeyModifierFlags = [.control, .command, .alternate]
                if !key.modifierFlags.intersection(blockedMods).isEmpty { continue }
                var mapped: String? = nil
                let hid = key.keyCode.rawValue
                let ch = key.characters
                if hid == 0x2A || ch == "\u{8}" || ch == "\u{7f}" {
                    mapped = "Backspace"
                } else if hid == 0x28 || hid == 0x58 || hid == 0x9E || ch == "\r" || ch == "\n" {
                    mapped = "Enter"
                } else if hid == 0x2C || ch == " " {
                    mapped = "Space"
                } else if ch.count == 1, let scalar = ch.unicodeScalars.first, CharacterSet.alphanumerics.contains(scalar) {
                    mapped = ch
                }
                if let k = mapped {
                    webView.evaluateJavaScript("(window.cloudGstHandleNativeKey&&window.cloudGstHandleNativeKey(\(jsQuote(k))))", completionHandler: nil)
                }
            }
        }
        super.pressesBegan(presses, with: event)
    }

    // MARK: - Toast & Utils

    private func showToast(_ message: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let lbl = UILabel()
            lbl.text = "  \(message)  "
            lbl.textColor = .white
            lbl.backgroundColor = UIColor.black.withAlphaComponent(0.84)
            lbl.font = .systemFont(ofSize: 13, weight: .medium)
            lbl.numberOfLines = 3
            lbl.textAlignment = .center
            lbl.layer.cornerRadius = 10
            lbl.clipsToBounds = true
            lbl.translatesAutoresizingMaskIntoConstraints = false
            self.view.addSubview(lbl)
            NSLayoutConstraint.activate([
                lbl.centerXAnchor.constraint(equalTo: self.view.centerXAnchor),
                lbl.bottomAnchor.constraint(equalTo: self.view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
                lbl.widthAnchor.constraint(lessThanOrEqualTo: self.view.widthAnchor, multiplier: 0.85),
                lbl.heightAnchor.constraint(greaterThanOrEqualToConstant: 36)
            ])
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.6) {
                UIView.animate(withDuration: 0.25, animations: { lbl.alpha = 0 }) { _ in lbl.removeFromSuperview() }
            }
        }
    }

    func receiveBasket(_ json: String) {
        let encoded = Data(json.utf8).base64EncodedString()
        var offset = encoded.startIndex
        while offset < encoded.endIndex {
            let end = encoded.index(offset, offsetBy: 200000, limitedBy: encoded.endIndex) ?? encoded.endIndex
            let chunk = String(encoded[offset..<end])
            let call = "window.__cgBasketChunk && window.__cgBasketChunk('\(chunk)',\(offset == encoded.startIndex),\(end == encoded.endIndex))"
            webView?.evaluateJavaScript(call, completionHandler: nil)
            offset = end
        }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }

    private static func guessMime(fileName: String) -> String {
        let ext = (fileName as NSString).pathExtension.lowercased()
        switch ext {
        case "pdf": return "application/pdf"
        case "csv": return "text/csv"
        case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        case "xls": return "application/vnd.ms-excel"
        case "json": return "application/json"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "heic": return "image/heic"
        default:
            if let ut = UTType(filenameExtension: ext), let mime = ut.preferredMIMEType {
                return mime
            }
            return "application/octet-stream"
        }
    }

    // MARK: - Built-in GST OTP Floating Pill & Settings Sheet (iPad / iOS)

    private func setupOtpFloatingPill() {
        let btn = UIButton(type: .system)
        btn.translatesAutoresizingMaskIntoConstraints = false
        btn.backgroundColor = UIColor(red: 0x0F / 255.0, green: 0x17 / 255.0, blue: 0x2A / 255.0, alpha: 0.90)
        btn.setTitle("   🔑 OTP", for: .normal)
        btn.setTitleColor(.white, for: .normal)
        btn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        btn.layer.cornerRadius = 16
        btn.layer.borderWidth = 1
        btn.layer.borderColor = UIColor.white.withAlphaComponent(0.18).cgColor
        btn.layer.shadowColor = UIColor.black.cgColor
        btn.layer.shadowOpacity = 0.22
        btn.layer.shadowOffset = CGSize(width: 0, height: 2)
        btn.layer.shadowRadius = 6
        btn.contentEdgeInsets = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
        btn.addTarget(self, action: #selector(openOtpSettingsTapped), for: .touchUpInside)

        let dot = UIView()
        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.layer.cornerRadius = 4
        dot.isUserInteractionEnabled = false
        btn.addSubview(dot)
        NSLayoutConstraint.activate([
            dot.widthAnchor.constraint(equalToConstant: 8),
            dot.heightAnchor.constraint(equalToConstant: 8),
            dot.leadingAnchor.constraint(equalTo: btn.leadingAnchor, constant: 10),
            dot.centerYAnchor.constraint(equalTo: btn.centerYAnchor)
        ])

        view.addSubview(btn)
        NSLayoutConstraint.activate([
            btn.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            btn.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -14),
            btn.heightAnchor.constraint(equalToConstant: 32)
        ])

        otpPillBtn = btn
        otpPillDot = dot
        refreshOtpPillStyle()
    }

    private func setupOtpObservers() {
        otpStateObserver = NotificationCenter.default.addObserver(
            forName: .cloudGstOtpStateChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.refreshOtpPillStyle()
        }

        otpArrivedObserver = NotificationCenter.default.addObserver(
            forName: .cloudGstOtpArrived,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let self = self, let entry = note.object as? GstOtpEntry else { return }
            // Only show main-screen toast if GST Portal modal isn't currently presented on top
            if self.presentedViewController == nil {
                let suffix = GstOtpStore.shared.isAutoCopyEnabled ? " (Copied!)" : ""
                self.showToast("🔑 GST OTP: \(entry.otp) · \(entry.clientName)\(suffix)")
            }
        }
    }

    private func refreshOtpPillStyle() {
        let store = GstOtpStore.shared
        let st = store.status
        if st.hasPrefix("Listening") {
            otpPillDot?.backgroundColor = UIColor(red: 0x22 / 255.0, green: 0xC5 / 255.0, blue: 0x5E / 255.0, alpha: 1.0)
        } else if st.hasPrefix("Login failed") {
            otpPillDot?.backgroundColor = UIColor(red: 0xEF / 255.0, green: 0x44 / 255.0, blue: 0x44 / 255.0, alpha: 1.0)
        } else if store.isServiceEnabled {
            otpPillDot?.backgroundColor = UIColor(red: 0xF5 / 255.0, green: 0x9E / 255.0, blue: 0x0B / 255.0, alpha: 1.0)
        } else {
            otpPillDot?.backgroundColor = UIColor(red: 0x94 / 255.0, green: 0xA3 / 255.0, blue: 0xB8 / 255.0, alpha: 1.0)
        }
    }

    @objc private func openOtpSettingsTapped() {
        let vc = OtpSettingsViewController()
        let nav = UINavigationController(rootViewController: vc)
        nav.modalPresentationStyle = .formSheet
        present(nav, animated: true)
    }
}
