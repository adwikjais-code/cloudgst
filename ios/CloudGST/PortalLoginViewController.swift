import UIKit
import WebKit

/// Container modal controller for iPad / iPhone that allows toggling between a centered sheet
/// and 100% edge-to-edge Full Screen WITHOUT reloading the WKWebView or losing the GST Portal session.
final class PortalHostViewController: UIViewController {
    private static let prefFullScreen = "cloudgst_portal_fullscreen"

    private let navController: UINavigationController
    private let portalVC: PortalLoginViewController
    private var isFullScreen: Bool
    private var fullConstraints: [NSLayoutConstraint] = []
    private var sheetConstraints: [NSLayoutConstraint] = []

    init(portalVC: PortalLoginViewController) {
        self.portalVC = portalVC
        self.navController = UINavigationController(rootViewController: portalVC)
        if UIDevice.current.userInterfaceIdiom == .phone {
            self.isFullScreen = true
        } else {
            self.isFullScreen = UserDefaults.standard.bool(forKey: Self.prefFullScreen)
        }
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
        modalTransitionStyle = .coverVertical
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.45)

        portalVC.isFullScreenProvider = { [weak self] in self?.isFullScreen ?? true }
        portalVC.onToggleFullScreen = { [weak self] in self?.toggleFullScreen() }
        portalVC.onRequestDismiss = { [weak self] in self?.dismiss(animated: true) }

        addChild(navController)
        let childView = navController.view!
        childView.translatesAutoresizingMaskIntoConstraints = false
        childView.clipsToBounds = true
        view.addSubview(childView)
        navController.didMove(toParent: self)

        fullConstraints = [
            childView.topAnchor.constraint(equalTo: view.topAnchor),
            childView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            childView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            childView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ]

        sheetConstraints = [
            childView.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            childView.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            childView.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.86),
            childView.heightAnchor.constraint(equalTo: view.heightAnchor, multiplier: 0.88)
        ]

        applySizeMode(animated: false)
    }

    private func toggleFullScreen() {
        isFullScreen.toggle()
        UserDefaults.standard.set(isFullScreen, forKey: Self.prefFullScreen)
        applySizeMode(animated: true)
        portalVC.refreshFullScreenButtonTitle()
    }

    private func applySizeMode(animated: Bool) {
        let childView = navController.view!
        if isFullScreen {
            NSLayoutConstraint.deactivate(sheetConstraints)
            NSLayoutConstraint.activate(fullConstraints)
        } else {
            NSLayoutConstraint.deactivate(fullConstraints)
            NSLayoutConstraint.activate(sheetConstraints)
        }
        let applyVisuals = {
            childView.layer.cornerRadius = self.isFullScreen ? 0 : 16
            self.view.backgroundColor = self.isFullScreen ? .systemBackground : UIColor.black.withAlphaComponent(0.45)
            self.view.layoutIfNeeded()
        }
        if animated {
            UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseInOut], animations: applyVisuals)
        } else {
            applyVisuals()
        }
    }
}

/// In-app GST Portal view with:
/// - Automatic username/password pre-fill on login
/// - Stays on normal GST Dashboard after login so user can do any manual action freely
/// - Top bar shortcut buttons for GSTR-1 & GSTR-3B Prepare Online (previous filing month) on click
private final class PortalScriptWeakProxy: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

/// - Full Screen / Normal screen-size toggle button for iPad
/// - In-app PDF / Challan / Ack / JSON / Blob download -> iOS Save to Files / Share sheet
final class PortalLoginViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private enum PrepareTarget {
        case gstr1
        case gstr3b

        var label: String {
            switch self {
            case .gstr1: return "GSTR-1"
            case .gstr3b: return "GSTR-3B"
            }
        }
    }

    private struct TargetPeriod {
        let fyLabel: String      // e.g. "2026-27"
        let monFull: String      // e.g. "OCTOBER"
        let monShort: String     // e.g. "OCT"
        let monTitle: String     // e.g. "Oct"
        let displayLabel: String // e.g. "October (2026-27)"
        let fp: String           // e.g. "102026"

        private static let monthNames = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ]

        static func resolve(fp rawFp: String, periodLabel rawLabel: String) -> TargetPeriod {
            let trimmedFp = rawFp.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmedFp.count == 6,
               let mm = Int(trimmedFp.prefix(2)), (1...12).contains(mm),
               let yyyy = Int(trimmedFp.suffix(4)), yyyy >= 2017 {
                return build(month: mm, year: yyyy)
            }

            let trimmedLabel = rawLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedLabel.isEmpty {
                let upper = trimmedLabel.uppercased()
                if let mIdx = monthNames.firstIndex(where: { upper.contains($0.uppercased()) }) {
                    let mm = mIdx + 1
                    if let fyRange = trimmedLabel.range(of: #"20\d{2}-\d{2}"#, options: .regularExpression) {
                        let fyStr = String(trimmedLabel[fyRange])
                        if let startYr = Int(fyStr.prefix(4)) {
                            let yyyy = mm >= 4 ? startYr : startYr + 1
                            return build(month: mm, year: yyyy)
                        }
                    }
                }
            }

            // Default: previous calendar month (current month me pichhle month ki filing hoti hai)
            let cal = Calendar(identifier: .gregorian)
            let prev = cal.date(byAdding: .month, value: -1, to: Date()) ?? Date()
            let comps = cal.dateComponents([.year, .month], from: prev)
            return build(month: comps.month ?? 10, year: comps.year ?? 2026)
        }

        private static func build(month: Int, year: Int) -> TargetPeriod {
            let idx = max(1, min(12, month)) - 1
            let name = monthNames[idx]
            let fyStart = month >= 4 ? year : year - 1
            let fyEndShort = String(format: "%02d", (fyStart + 1) % 100)
            let fy = "\(fyStart)-\(fyEndShort)"
            let shortTitle = String(name.prefix(3))
            let fp = String(format: "%02d%04d", month, year)
            return TargetPeriod(
                fyLabel: fy,
                monFull: name.uppercased(),
                monShort: shortTitle.uppercased(),
                monTitle: shortTitle,
                displayLabel: "\(name) (\(fy))",
                fp: fp
            )
        }
    }

    private static let loginURL = URL(string: "https://services.gst.gov.in/services/login")!
    private static let authDashboardURL = URL(string: "https://services.gst.gov.in/services/auth/dashboard")!

    var isFullScreenProvider: (() -> Bool)?
    var onToggleFullScreen: (() -> Void)?
    var onRequestDismiss: (() -> Void)?

    private let username: String
    private let password: String
    private let gstin: String
    private let targetPeriod: TargetPeriod

    private var webView: WKWebView!
    private var statusBarView: UIView!
    private var statusLabel: UILabel!
    private var statusBarHeightConstraint: NSLayoutConstraint!
    private var fullScreenBtn: UIButton?

    private var didFill = false
    private var fillTries = 0

    private var prepTarget: PrepareTarget?
    private var prepRunSeq = 0
    private var prepTicks = 0
    private var prepNoneTicks = 0
    private var prepWork: DispatchWorkItem?
    private var activeDownloadDestinations: [ObjectIdentifier: URL] = [:]
    private var activeDownloadSources: [ObjectIdentifier: WKWebView] = [:]
    private var popupWebViews: [WKWebView] = []

    override var keyCommands: [UIKeyCommand]? {
        let esc = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(closeTapped))
        if #available(iOS 15.0, *) { esc.wantsPriorityOverSystemBehavior = true }
        return [esc]
    }

    init(username: String, password: String, gstin: String, fp: String, periodLabel: String) {
        self.username = username
        self.password = password
        self.gstin = gstin
        self.targetPeriod = TargetPeriod.resolve(fp: fp, periodLabel: periodLabel)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit {
        prepWork?.cancel()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "portalDownload")
        for pw in popupWebViews {
            pw.stopLoading()
            pw.removeFromSuperview()
        }
        popupWebViews.removeAll()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let titleParts = [gstin, targetPeriod.displayLabel].filter { !$0.isEmpty }
        title = titleParts.isEmpty ? "GST Portal" : titleParts.joined(separator: " • ")

        let closeItem = UIBarButtonItem(title: "Close", style: .done, target: self, action: #selector(closeTapped))
        if UIDevice.current.userInterfaceIdiom == .pad {
            let fsBtn = makePillButton(
                title: "⛶ Full",
                bgColor: UIColor(red: 0x33 / 255.0, green: 0x41 / 255.0, blue: 0x55 / 255.0, alpha: 1.0),
                action: #selector(fullScreenTapped)
            )
            fullScreenBtn = fsBtn
            refreshFullScreenButtonTitle()
            navigationItem.leftBarButtonItems = [closeItem, UIBarButtonItem(customView: fsBtn)]
        } else {
            navigationItem.leftBarButtonItem = closeItem
        }

        let g1Btn = makePillButton(
            title: "GSTR-1 (\(targetPeriod.monTitle))",
            bgColor: UIColor(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0, alpha: 1.0),
            action: #selector(openGstr1Tapped)
        )
        let g3Btn = makePillButton(
            title: "GSTR-3B (\(targetPeriod.monTitle))",
            bgColor: UIColor(red: 0x02 / 255.0, green: 0x84 / 255.0, blue: 0xC7 / 255.0, alpha: 1.0),
            action: #selector(openGstr3bTapped)
        )
        let fillBtn = UIBarButtonItem(title: "Fill ID", style: .plain, target: self, action: #selector(fillCredentials))
        let refreshBtn = UIBarButtonItem(barButtonSystemItem: .refresh, target: self, action: #selector(reloadTapped))

        // rightBarButtonItems lays out right-to-left -> shows GSTR-1 | GSTR-3B | Fill ID | Refresh
        navigationItem.rightBarButtonItems = [
            refreshBtn,
            fillBtn,
            UIBarButtonItem(customView: g3Btn),
            UIBarButtonItem(customView: g1Btn)
        ]

        setupStatusBanner()

        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        let ucc = WKUserContentController()
        ucc.add(PortalScriptWeakProxy(self), name: "portalDownload")
        let blobHookJS = """
        (function(){
          if (window.__cgPortalBlobHook) return;
          window.__cgPortalBlobHook = 1;
          var blobs = window.__cgBlobs = window.__cgBlobs || Object.create(null);
          var origCreate = URL.createObjectURL;
          var origRevoke = URL.revokeObjectURL;
          if (typeof origCreate === 'function') {
            URL.createObjectURL = function(obj) {
              var u = origCreate.apply(this, arguments);
              try { if (u && obj instanceof Blob) blobs[u] = obj; } catch (_) {}
              return u;
            };
          }
          if (typeof origRevoke === 'function') {
            URL.revokeObjectURL = function(u) {
              if (u && blobs[u]) {
                setTimeout(function(){
                  try { delete blobs[u]; } catch (_) {}
                  try { origRevoke.call(URL, u); } catch (_) {}
                }, 15000);
                return;
              }
              return origRevoke.apply(this, arguments);
            };
          }
          function sendBlobToNative(blob, rawName) {
            try {
              var fname = String(rawName || '').trim();
              if (!fname || fname === 'undefined' || fname === 'null') fname = 'GST_Download';
              var fr = new FileReader();
              fr.onload = function(){
                var res = String(fr.result || '');
                var cut = res.indexOf(',');
                var b64 = cut >= 0 ? res.slice(cut + 1) : '';
                if (b64 && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.portalDownload) {
                  window.webkit.messageHandlers.portalDownload.postMessage({ name: fname, mime: String((blob && blob.type) || ''), b64: b64 });
                }
              };
              fr.readAsDataURL(blob);
            } catch (_) {}
          }
          var origClick = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function() {
            try {
              var href = String(this.href || '');
              if (href.indexOf('blob:') === 0) {
                var fname = this.getAttribute('download') || this.download || '';
                if (blobs[href]) {
                  sendBlobToNative(blobs[href], fname);
                  return;
                }
                if (this.hasAttribute('download') || this.download) {
                  fetch(href).then(function(r){ return r.blob(); }).then(function(b){
                    sendBlobToNative(b, fname);
                  }).catch(function(){});
                  return;
                }
              }
            } catch (_) {}
            return origClick.apply(this, arguments);
          };
        })();
        """
        ucc.addUserScript(WKUserScript(source: blobHookJS, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        cfg.userContentController = ucc
        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15"
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: statusBarView.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        webView.load(URLRequest(url: Self.loginURL))
    }

    func refreshFullScreenButtonTitle() {
        guard let btn = fullScreenBtn else { return }
        let full = isFullScreenProvider?() ?? false
        btn.setTitle(full ? "❐ Normal" : "⛶ Full", for: .normal)
    }

    private func makePillButton(title: String, bgColor: UIColor, action: Selector) -> UIButton {
        let btn = UIButton(type: .system)
        btn.setTitle(title, for: .normal)
        btn.setTitleColor(.white, for: .normal)
        btn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        btn.backgroundColor = bgColor
        btn.layer.cornerRadius = 8
        btn.contentEdgeInsets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
        btn.addTarget(self, action: action, for: .touchUpInside)
        return btn
    }

    private func setupStatusBanner() {
        statusBarView = UIView()
        statusBarView.translatesAutoresizingMaskIntoConstraints = false
        statusBarView.backgroundColor = UIColor(red: 0x0F / 255.0, green: 0x17 / 255.0, blue: 0x2A / 255.0, alpha: 1.0)
        statusBarView.clipsToBounds = true

        statusLabel = UILabel()
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        statusLabel.textColor = .white
        statusLabel.lineBreakMode = .byTruncatingTail

        let stopBtn = UIButton(type: .system)
        stopBtn.translatesAutoresizingMaskIntoConstraints = false
        stopBtn.setTitle("Stop", for: .normal)
        stopBtn.setTitleColor(UIColor(red: 0xFD / 255.0, green: 0xE0 / 255.0, blue: 0x47 / 255.0, alpha: 1.0), for: .normal)
        stopBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        stopBtn.addTarget(self, action: #selector(stopPrepareTapped), for: .touchUpInside)

        statusBarView.addSubview(statusLabel)
        statusBarView.addSubview(stopBtn)
        view.addSubview(statusBarView)

        statusBarHeightConstraint = statusBarView.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            statusBarView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            statusBarView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            statusBarView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            statusBarHeightConstraint,

            statusLabel.leadingAnchor.constraint(equalTo: statusBarView.leadingAnchor, constant: 12),
            statusLabel.centerYAnchor.constraint(equalTo: statusBarView.centerYAnchor),
            statusLabel.trailingAnchor.constraint(lessThanOrEqualTo: stopBtn.leadingAnchor, constant: -8),

            stopBtn.trailingAnchor.constraint(equalTo: statusBarView.trailingAnchor, constant: -12),
            stopBtn.centerYAnchor.constraint(equalTo: statusBarView.centerYAnchor)
        ])
    }

    private func setStatusBanner(_ text: String?, autoHideAfter: TimeInterval? = nil) {
        if let msg = text, !msg.isEmpty {
            statusLabel.text = msg
            statusBarHeightConstraint.constant = 34
        } else {
            statusBarHeightConstraint.constant = 0
        }
        UIView.animate(withDuration: 0.18) {
            self.view.layoutIfNeeded()
        }
        if let delay = autoHideAfter {
            let seq = prepRunSeq
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self = self, self.prepRunSeq == seq, self.prepTarget == nil else { return }
                self.setStatusBanner(nil)
            }
        }
    }

    // MARK: - Actions

    @objc private func closeTapped() {
        cancelPrepare()
        if let onDismiss = onRequestDismiss {
            onDismiss()
        } else {
            dismiss(animated: true)
        }
    }

    @objc private func fullScreenTapped() {
        onToggleFullScreen?()
    }

    @objc private func reloadTapped() {
        cancelPrepare()
        didFill = false
        fillTries = 0
        webView.reload()
    }

    @objc private func stopPrepareTapped() {
        cancelPrepare()
        setStatusBanner(nil)
    }

    @objc private func openGstr1Tapped() {
        startPrepare(target: .gstr1)
    }

    @objc private func openGstr3bTapped() {
        startPrepare(target: .gstr3b)
    }

    @objc private func fillCredentials() {
        guard !username.isEmpty || !password.isEmpty else { return }
        let js = """
        (function(){try{
          function set(el,v){
            if(!el||!v)return false;
            try{var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(el,v);}catch(e){el.value=v;}
            ['input','keyup','change','blur'].forEach(function(n){try{el.dispatchEvent(new Event(n,{bubbles:true}));}catch(_){}});
            try{if(window.angular&&angular.element(el).scope){var sc=angular.element(el).scope();if(sc&&sc.$apply)sc.$apply();}}catch(_){}
            return true;
          }
          var u=document.getElementById('username')||document.querySelector('input[name*=user i],input[id*=user i]');
          var p=document.getElementById('user_pass')||document.querySelector('input[type=password]');
          if(!u||!p)return 'WAIT';
          set(u,\(jsQuote(username)));
          set(p,\(jsQuote(password)));
          var cap=document.getElementById('captcha')||document.querySelector('input[name*=captcha i],input[id*=captcha i]');
          if(cap){try{cap.focus();}catch(_){}}
          return 'OK';
        }catch(e){return 'ERR';}})()
        """
        webView.evaluateJavaScript(js) { [weak self] res, _ in
            guard let self = self else { return }
            if (res as? String) == "OK" {
                self.didFill = true
            } else if !self.didFill && self.fillTries < 20 {
                self.fillTries += 1
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                    self?.fillCredentials()
                }
            }
        }
    }

    // MARK: - On-Click GSTR-1 / GSTR-3B Prepare Online Navigator

    private func cancelPrepare() {
        prepRunSeq += 1
        prepTarget = nil
        prepTicks = 0
        prepNoneTicks = 0
        prepWork?.cancel()
        prepWork = nil
    }

    private func startPrepare(target: PrepareTarget) {
        let currentUrl = (webView.url?.absoluteString ?? "").lowercased()
        if currentUrl.contains("/login") {
            setStatusBanner("⚠️ Pehle Captcha daal kar Login dabayein — phir \(target.label) button chalega", autoHideAfter: 3.5)
            return
        }

        cancelPrepare()
        prepTarget = target
        prepTicks = 0
        prepNoneTicks = 0
        let seq = prepRunSeq
        setStatusBanner("⏳ \(target.label) Prepare Online (\(targetPeriod.displayLabel)) khol rahe hain...")
        schedulePrepareStep(seq: seq, delay: 0.35)
    }

    private func schedulePrepareStep(seq: Int, delay: TimeInterval) {
        prepWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, self.prepRunSeq == seq, let target = self.prepTarget else { return }
            self.runPrepareStep(target: target, seq: seq)
        }
        prepWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func runPrepareStep(target: PrepareTarget, seq: Int) {
        guard prepRunSeq == seq, prepTarget == target else { return }
        prepTicks += 1
        let js = buildPrepareStepScript(target: target)
        webView.evaluateJavaScript(js) { [weak self] value, _ in
            guard let self = self, self.prepRunSeq == seq, self.prepTarget == target else { return }
            let token = ((value as? String) ?? "NONE").trimmingCharacters(in: .whitespacesAndNewlines)

            switch token {
            case "LOGIN":
                self.cancelPrepare()
                self.setStatusBanner("⚠️ Pehle Captcha daal kar Login karein", autoHideAfter: 3.5)
                return

            case "DONE":
                self.cancelPrepare()
                self.setStatusBanner("✅ \(target.label) Prepare Online khul gaya • \(self.targetPeriod.displayLabel)", autoHideAfter: 3.2)
                return

            case "ALREADY_FILED":
                self.cancelPrepare()
                self.setStatusBanner("ℹ️ \(self.targetPeriod.displayLabel) ka \(target.label) pehle se Filed hai (View option available)", autoHideAfter: 4.5)
                return

            case "CLICKED_PREPARE":
                // Stop immediately once PREPARE ONLINE has been clicked — never keep polling or risk WAF redirect!
                self.cancelPrepare()
                self.setStatusBanner("✅ \(target.label) Prepare Online khul raha hai • \(self.targetPeriod.displayLabel)", autoHideAfter: 3.2)
                return

            case "SETTING":
                self.prepNoneTicks = 0
                self.setStatusBanner("⏳ Month select ho raha hai: \(self.targetPeriod.displayLabel)...")
                self.schedulePrepareStep(seq: seq, delay: 1.0)
                return

            case "SEARCHED":
                self.prepNoneTicks = 0
                self.setStatusBanner("⏳ \(self.targetPeriod.displayLabel) ke returns load ho rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 1.3)
                return

            case "GOTO_DASH":
                self.prepNoneTicks = 0
                self.setStatusBanner("⏳ Dashboard se Returns khol rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 1.5)
                return

            case "WAIT_TILES":
                self.prepNoneTicks = 0
                break

            default:
                self.prepNoneTicks += 1
                // Safe fallback ONLY to services auth dashboard (NEVER direct return.gst.gov.in URL which triggers GST WAF Access Denied)
                if self.prepNoneTicks == 3 {
                    self.setStatusBanner("⏳ Dashboard par ja rahe hain...")
                    self.webView.load(URLRequest(url: Self.authDashboardURL))
                    self.schedulePrepareStep(seq: seq, delay: 1.8)
                    return
                }
            }

            if self.prepTicks >= 24 {
                self.cancelPrepare()
                self.setStatusBanner("⚠️ \(target.label) page auto-open nahi hua — Returns Dashboard par \(self.targetPeriod.monTitle) select karein", autoHideAfter: 4.5)
                return
            }
            self.schedulePrepareStep(seq: seq, delay: 1.25)
        }
    }

    private func buildPrepareStepScript(target: PrepareTarget) -> String {
        let is3b = (target == .gstr3b)
        let targetKey = "\(target.label)|\(targetPeriod.fyLabel)|\(targetPeriod.monFull)"
        return """
        (function(){
          try {
            var IS3B = \(is3b ? "true" : "false");
            var FY = \(jsQuote(targetPeriod.fyLabel));
            var MONF = \(jsQuote(targetPeriod.monFull));
            var MONS = \(jsQuote(targetPeriod.monShort));
            var TKEY = \(jsQuote(targetKey));
            var D = document, W = window;
            var Q = function(s, r){ return Array.prototype.slice.call((r || D).querySelectorAll(s)); };
            var vis = function(e){ try { return !!(e && e.offsetParent !== null); } catch (_) { return false; } };
            var flat = function(e){ return String((e && (e.innerText || e.textContent)) || '').replace(/\\s+/g, ' ').trim(); };

            var href = String(location.href || '').toLowerCase();
            if (href.indexOf('gst.gov.in') < 0) return 'NONE';
            if (href.indexOf('/login') >= 0 || D.querySelector('input[type="password"]')) return 'LOGIN';

            var bodyU = flat(D.body).toUpperCase();
            var isDash = href.indexOf('/dashboard') >= 0;

            // 1) If GST WAF showed Access Denied (while user is still logged in) -> safely recover via Dashboard tab / auth dashboard
            if (/ACCESS\\s+DENIED/i.test(bodyU)) {
              W.__cgPrepSearchedKey = '';
              var dashNav = D.querySelector('a[href*="/services/auth/dashboard"]') || Q('a, button').find(function(e){ return vis(e) && /^DASHBOARD$/i.test(flat(e)); });
              if (dashNav) { dashNav.click(); return 'GOTO_DASH'; }
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'GOTO_DASH';
            }

            // 2) Check if already on TARGET Prepare Online page
            if (IS3B) {
              var on3bUrl = (href.indexOf('gstr3b') >= 0 || href.indexOf('return3b') >= 0) && !isDash;
              var on3bDom = /DO YOU WANT TO FILE NIL RETURN|3\\.1\\s*\\(?[A-Z]?\\)?\\s*DETAILS OF OUTWARD|SAVE GSTR-?3B|SYSTEM GENERATED SUMMARY FOR GSTR-?3B/i.test(bodyU);
              if (on3bUrl || on3bDom) return 'DONE';
            } else {
              var on1Url = href.indexOf('gstr1') >= 0 && href.indexOf('gstr1a') < 0 && href.indexOf('offline') < 0 && !isDash;
              var on1Dom = /B2B,\\s*SEZ,\\s*DE|ADD RECORD DETAILS|GENERATE SUMMARY|SAVE GSTR-?1|GSTR-?1\\s*\\/\\s*IFF/i.test(bodyU) && !/GSTR-?3B/i.test(bodyU);
              if (on1Url || on1Dom) return 'DONE';
            }

            // 3) If currently on the OTHER return page (switching GSTR-1 <-> GSTR-3B) or offline upload page -> click Dashboard link (NEVER direct return.gst.gov.in URL -> avoids WAF Access Denied!)
            var onOtherReturn = !isDash && (
              href.indexOf('/returns/auth/gstr') >= 0 ||
              href.indexOf('/returns2/') >= 0 ||
              href.indexOf('/return3b') >= 0 ||
              href.indexOf('offline') >= 0
            );
            if (onOtherReturn) {
              W.__cgPrepSearchedKey = '';
              var retDashLink = D.querySelector('a[href*="/returns/auth/dash"]');
              if (retDashLink && vis(retDashLink)) { retDashLink.click(); return 'GOTO_DASH'; }
              var mainDash = D.querySelector('a[href*="/services/auth/dashboard"]') || Q('a, button').find(function(e){ return vis(e) && /^DASHBOARD$/i.test(flat(e)); });
              if (mainDash) { mainDash.click(); return 'GOTO_DASH'; }
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'GOTO_DASH';
            }

            // 3) Dismiss post-login advisory / reminder popups
            Q('.modal button, .modal a').forEach(function(b){
              if (!vis(b)) return;
              var bt = flat(b).toUpperCase();
              if (/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(bt)) {
                try { b.click(); } catch (_) {}
              }
            });

            var bs = Q('button, a');

            // 4) On Returns Dashboard -> set Financial Year, Quarter, Period -> Search -> Click target card's PREPARE ONLINE
            if (href.indexOf('/returns') >= 0) {
              var sels = Q('select').filter(vis);
              if (sels.length) {
                var changed = false;
                var qn = (Math.floor('APRMAYJUNJULAUGSEPOCTNOVDECJANFEBMAR'.indexOf(MONS) / 9)) + 1;
                var qR = [0, /APR/, /JUL/, /OCT/, /JAN/];
                var mR = MONS.length >= 3 ? new RegExp('(^|[^A-Z])' + MONS + '([^A-Z]|$)') : null;

                sels.forEach(function(sl){
                  var ops = sl.options || [];
                  var allTxt = flat(sl).toUpperCase();
                  var isFY = /20\\d{2}/.test(allTxt);
                  var isQ = /QUARTER|APR.*JUN/.test(allTxt);
                  for (var o = 0; o < ops.length; o++) {
                    var ot = String(ops[o].text || '').toUpperCase().trim();
                    if (!ot || /^SELECT/.test(ot)) continue;
                    var hit = (isFY && ot.indexOf(FY) >= 0)
                      || (isQ && qn > 0 && (ot.indexOf('QUARTER ' + qn) >= 0 || (qR[qn] && qR[qn].test(ot))))
                      || (!isFY && !isQ && (ot.indexOf(MONF) >= 0 || (mR && mR.test(ot))));
                    if (hit) {
                      if (sl.selectedIndex !== o) {
                        sl.selectedIndex = o;
                        sl.dispatchEvent(new Event('change', { bubbles: true }));
                        try {
                          if (W.angular && W.angular.element) {
                            W.angular.element(sl).triggerHandler('change');
                          }
                        } catch (_) {}
                        changed = true;
                      }
                      break;
                    }
                  }
                });

                if (changed) {
                  W.__cgPrepSearchedKey = '';
                  return 'SETTING';
                }

                if (W.__cgPrepSearchedKey !== TKEY) {
                  var searchBtn = bs.find(function(b){ return vis(b) && /^SEARCH$/i.test(flat(b)); });
                  if (searchBtn) {
                    W.__cgPrepSearchedKey = TKEY;
                    searchBtn.click();
                    return 'SEARCHED';
                  }
                }

                for (var i = 0; i < bs.length; i++) {
                  var b = bs[i];
                  if (!vis(b)) continue;
                  var bt = flat(b);
                  if (!/PREPARE\\s+ONLINE/i.test(bt)) continue;
                  for (var p = b.parentNode, h = 0; p && h < 6; p = p.parentNode, h++) {
                    var pt = flat(p);
                    if (pt.length > 1500) break;
                    var matchCard = IS3B
                      ? /GSTR-?3B\\b/i.test(pt)
                      : (/GSTR-?1(?!A)\\b/i.test(pt) && !/GSTR-?1A/i.test(pt) && !/GSTR-?3B/i.test(pt));
                    if (matchCard) {
                      W.__cgPrepSearchedKey = '';
                      try { b.scrollIntoView({ block: 'center' }); } catch (_) {}
                      b.click();
                      return 'CLICKED_PREPARE';
                    }
                  }
                }

                for (var j = 0; j < bs.length; j++) {
                  var vb = bs[j];
                  if (!vis(vb)) continue;
                  if (!/^VIEW$/i.test(flat(vb))) continue;
                  for (var vp = vb.parentNode, vh = 0; vp && vh < 6; vp = vp.parentNode, vh++) {
                    var vpt = flat(vp);
                    if (vpt.length > 1500) break;
                    var matchFiled = IS3B
                      ? (/GSTR-?3B\\b/i.test(vpt) && /FILED/i.test(vpt))
                      : (/GSTR-?1(?!A)\\b/i.test(vpt) && !/GSTR-?1A/i.test(vpt) && !/GSTR-?3B/i.test(vpt) && /FILED/i.test(vpt));
                    if (matchFiled) return 'ALREADY_FILED';
                  }
                }

                return 'WAIT_TILES';
              }
            }

            // 5) On main post-login dashboard -> click Return Dashboard
            var retLink = D.querySelector('a[href*="/returns/auth/dash"]');
            if (retLink && vis(retLink)) {
              retLink.click();
              return 'GOTO_DASH';
            }
            var retBtn = Q('a, button, span, li').find(function(e){
              return vis(e) && /^RETURNS?\\s+DASHBOARD$/i.test(flat(e));
            });
            if (retBtn) {
              retBtn.click();
              return 'GOTO_DASH';
            }

            return 'NONE';
          } catch (e) {
            return 'NONE';
          }
        })()
        """
    }

    // MARK: - WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate & WKScriptMessageHandler

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let urlStr = (webView.url?.absoluteString ?? "").lowercased()
        if webView !== self.webView {
            // Popup window (e.g. target="_blank" form/link). Wait briefly in case it starts a download.
            if !urlStr.isEmpty && urlStr != "about:blank" {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self, weak webView] in
                    guard let self = self, let pw = webView, self.popupWebViews.contains(pw) else { return }
                    let isDownloading = self.activeDownloadSources.values.contains(where: { $0 === pw })
                    if !isDownloading, let u = pw.url, let scheme = u.scheme?.lowercased(), (scheme == "https" || scheme == "http") {
                        self.webView.load(URLRequest(url: u))
                        self.cleanupPopup(pw)
                    }
                }
            }
            return
        }
        if urlStr.contains("/login") && !didFill {
            fillTries = 0
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
                self?.fillCredentials()
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if #available(iOS 14.5, *), navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if #available(iOS 14.5, *) {
            let mime = (navigationResponse.response.mimeType ?? "").lowercased()
            let httpResp = navigationResponse.response as? HTTPURLResponse
            let disp = (httpResp?.value(forHTTPHeaderField: "Content-Disposition") ?? "").lowercased()
            let urlStr = (navigationResponse.response.url?.absoluteString ?? "").lowercased()
            let sug = (navigationResponse.response.suggestedFilename ?? "").lowercased()
            let isAttachment = disp.contains("attachment")
            let isJsonMime = mime == "application/json" || mime == "text/json"
            let isPdfOrArchiveMime = mime == "application/pdf"
                || mime == "application/zip"
                || mime == "application/x-zip-compressed"
                || mime == "application/octet-stream"
                || mime == "text/csv"
                || mime.contains("spreadsheet")
                || mime.contains("excel")

            // Never turn an inline API JSON response into a .json file download unless it's truly a JSON attachment/export
            if isJsonMime {
                let explicitJsonDownload = isAttachment
                    || sug.hasSuffix(".json")
                    || urlStr.contains(".json")
                    || urlStr.contains("offline")
                    || urlStr.contains("gstr2b")
                if explicitJsonDownload {
                    decisionHandler(.download)
                    return
                }
                if webView !== self.webView {
                    cleanupPopup(webView)
                    setStatusBanner("⚠️ Portal ne PDF ke bajaye JSON response diya — dobara try karein", autoHideAfter: 4.0)
                    decisionHandler(.cancel)
                    return
                }
                decisionHandler(.allow)
                return
            }

            if !navigationResponse.canShowMIMEType || isAttachment || (navigationResponse.isForMainFrame && isPdfOrArchiveMime) {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    @available(iOS 14.5, *)
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloadSources[ObjectIdentifier(download)] = webView
    }

    @available(iOS 14.5, *)
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloadSources[ObjectIdentifier(download)] = webView
    }

    @available(iOS 14.5, *)
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let mime = (response.mimeType ?? "").lowercased()
        let urlStr = (response.url?.absoluteString ?? "").lowercased()
        let baseName = suggestedFilename.isEmpty
            ? (urlStr.contains("cert") ? "GST_Certificate.pdf" : "GST_File")
            : suggestedFilename
        let clean = normalizeFileExtension(name: sanitizeFileName(baseName), mime: mime, data: nil)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal_downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970))_\(clean)")
        try? FileManager.default.removeItem(at: dest)
        activeDownloadDestinations[ObjectIdentifier(download)] = dest
        setStatusBanner("⬇️ Download ho raha hai: \(clean)…")
        completionHandler(dest)
    }

    @available(iOS 14.5, *)
    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        let dest = activeDownloadDestinations.removeValue(forKey: key)
        if let src = activeDownloadSources.removeValue(forKey: key), src !== webView {
            DispatchQueue.main.async { [weak self] in self?.cleanupPopup(src) }
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let fileURL = dest else { return }
            self.finalizeAndPresentDownloadedFile(at: fileURL, mime: "")
        }
    }

    @available(iOS 14.5, *)
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let key = ObjectIdentifier(download)
        activeDownloadDestinations.removeValue(forKey: key)
        if let src = activeDownloadSources.removeValue(forKey: key), src !== webView {
            DispatchQueue.main.async { [weak self] in self?.cleanupPopup(src) }
        }
        DispatchQueue.main.async { [weak self] in
            self?.setStatusBanner("❌ Download fail: \(error.localizedDescription)", autoHideAfter: 4.5)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "portalDownload",
              let dict = message.body as? [String: Any],
              let b64 = dict["b64"] as? String,
              let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return }
        let rawName = (dict["name"] as? String) ?? "GST_Download"
        let mime = ((dict["mime"] as? String) ?? "").lowercased()
        let clean = normalizeFileExtension(name: sanitizeFileName(rawName), mime: mime, data: data)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("portal_downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970))_\(clean)")
        do {
            try data.write(to: dest, options: .atomic)
            DispatchQueue.main.async { [weak self] in
                self?.finalizeAndPresentDownloadedFile(at: dest, mime: mime)
            }
        } catch {
            DispatchQueue.main.async { [weak self] in
                self?.setStatusBanner("❌ File save nahi hui: \(error.localizedDescription)", autoHideAfter: 4.0)
            }
        }
    }

    private func finalizeAndPresentDownloadedFile(at fileURL: URL, mime: String) {
        let data = (try? Data(contentsOf: fileURL)) ?? Data()
        // Detect portal API JSON error/status response (e.g. 51-byte JSON on My Registration Certificate)
        if let errMsg = portalErrorJsonMessage(data) {
            try? FileManager.default.removeItem(at: fileURL)
            setStatusBanner("⚠️ Portal ne PDF nahi bheja: \(errMsg)", autoHideAfter: 6.0)
            let ac = UIAlertController(
                title: "GST Portal ne PDF nahi bheja",
                message: "Portal ka jawab:\n\(errMsg)\n\nTip: Certificate PDF ke liye upar menu se Services → User Services → View/Download Certificates khol kar Download icon dabayein.",
                preferredStyle: .alert
            )
            ac.addAction(UIAlertAction(title: "OK", style: .default))
            present(ac, animated: true)
            return
        }
        // Fix extension based on real magic bytes (%PDF- -> .pdf, PK -> .zip, real JSON -> .json)
        let oldName = fileURL.lastPathComponent
        let fixedName = normalizeFileExtension(name: oldName, mime: mime, data: data)
        var finalURL = fileURL
        if fixedName != oldName {
            let renamed = fileURL.deletingLastPathComponent().appendingPathComponent(fixedName)
            try? FileManager.default.removeItem(at: renamed)
            if (try? FileManager.default.moveItem(at: fileURL, to: renamed)) != nil {
                finalURL = renamed
            }
        }
        setStatusBanner("✅ Download ready: \(finalURL.lastPathComponent)", autoHideAfter: 3.5)
        presentDownloadedFile(finalURL)
    }

    private func portalErrorJsonMessage(_ data: Data) -> String? {
        guard !data.isEmpty, data.count < 8192,
              let txt = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
              txt.hasPrefix("{"), txt.hasSuffix("}") else { return nil }
        let lower = txt.lowercased()
        let looksLikeReturn = lower.contains("\"gstin\"")
            || lower.contains("\"b2b\"")
            || lower.contains("\"b2cs\"")
            || lower.contains("\"exp\"")
            || lower.contains("\"docdata\"")
            || lower.contains("\"fp\"")
            || lower.contains("\"sup_details\"")
            || lower.contains("\"itc_elg\"")
            || lower.contains("\"hsn\"")
            || lower.contains("\"ctin\"")
        if looksLikeReturn { return nil }
        if let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            if let err = obj["error"] as? [String: Any] {
                if let m = err["message"] as? String, !m.isEmpty { return m }
                if let m = err["desc"] as? String, !m.isEmpty { return m }
            }
            for key in ["message", "msg", "error", "errorMessage", "desc", "status"] {
                if let s = obj[key] as? String, !s.isEmpty { return s }
            }
        }
        return String(txt.prefix(160))
    }

    private func normalizeFileExtension(name: String, mime: String, data: Data?) -> String {
        let lower = name.lowercased()
        let m = mime.lowercased()
        // 1) Magic bytes are ground truth
        if let d = data, d.count >= 5 {
            let prefix = [UInt8](d.prefix(5))
            if prefix == [0x25, 0x50, 0x44, 0x46, 0x2D] { // %PDF-
                return replaceOrAppendExt(name, ext: "pdf", badExts: ["json", "txt", "bin", "download", "html", "htm"])
            }
            if prefix[0] == 0x50 && prefix[1] == 0x4B && prefix[2] == 0x03 && prefix[3] == 0x04 { // PK.. (ZIP/XLSX)
                if lower.hasSuffix(".xlsx") || lower.hasSuffix(".docx") || lower.hasSuffix(".zip") { return name }
                return replaceOrAppendExt(name, ext: "zip", badExts: ["json", "txt", "bin", "download"])
            }
        }
        // 2) MIME type fallback
        if m.contains("pdf") {
            return replaceOrAppendExt(name, ext: "pdf", badExts: ["json", "txt", "bin", "download", "html", "htm"])
        }
        if m.contains("zip") {
            return replaceOrAppendExt(name, ext: "zip", badExts: ["json", "txt", "bin", "download"])
        }
        if m.contains("csv") {
            return replaceOrAppendExt(name, ext: "csv", badExts: ["txt", "bin", "download"])
        }
        if m.contains("json") {
            return replaceOrAppendExt(name, ext: "json", badExts: ["txt", "bin", "download"])
        }
        return name
    }

    private func replaceOrAppendExt(_ name: String, ext: String, badExts: [String]) -> String {
        let lower = name.lowercased()
        if lower.hasSuffix(".\(ext)") { return name }
        for bad in badExts {
            if lower.hasSuffix(".\(bad)") {
                let stem = String(name.dropLast(bad.count + 1))
                return "\(stem).\(ext)"
            }
        }
        let hasExt = (name as NSString).pathExtension.count >= 2 && (name as NSString).pathExtension.count <= 5
        return hasExt ? name : "\(name).\(ext)"
    }

    private func cleanupPopup(_ pw: WKWebView) {
        pw.stopLoading()
        pw.removeFromSuperview()
        popupWebViews.removeAll { $0 === pw }
    }

    private func presentDownloadedFile(_ url: URL) {
        let av = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = av.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.safeAreaInsets.top + 44, width: 1, height: 1)
            pop.permittedArrowDirections = [.up]
        }
        present(av, animated: true)
    }

    private func sanitizeFileName(_ name: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:?%*|\"<>")
        let cleaned = name.components(separatedBy: bad).joined(separator: "_").trimmingCharacters(in: .whitespacesAndNewlines)
        let low = cleaned.lowercased()
        if cleaned.isEmpty || low == "undefined" || low == "null" || low.hasPrefix("undefined.") || low.hasPrefix("null.") {
            return "GST_File"
        }
        return cleaned
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // Return a real hidden child WKWebView using WebKit's exact configuration so target="_blank" POST forms
        // (GST Registration Certificate PDF, Payment Challan PDF, Filed Return PDF) preserve their POST body!
        let popup = WKWebView(frame: .zero, configuration: configuration)
        popup.isHidden = true
        popup.navigationDelegate = self
        popup.uiDelegate = self
        popup.customUserAgent = self.webView.customUserAgent
        view.addSubview(popup)
        popupWebViews.append(popup)
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView !== self.webView {
            cleanupPopup(webView)
        }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }
}
