import UIKit
import WebKit
import QuickLook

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
/// - In-app PDF / Challan / Ack / JSON / Blob download -> iOS Quick Look "view mode" (v6.3.39)
final class PortalLoginViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, QLPreviewControllerDataSource {
    private enum PortalAction: Equatable {
        case prepareGstr1
        case prepareGstr3b
        case downloadGstr1
        case downloadGstr3b
        case downloadCert

        var label: String {
            switch self {
            case .prepareGstr1: return "GSTR-1"
            case .prepareGstr3b: return "GSTR-3B"
            case .downloadGstr1: return "GSTR-1 PDF"
            case .downloadGstr3b: return "GSTR-3B PDF"
            case .downloadCert: return "GST Certificate"
            }
        }
    }

    private struct TargetPeriod {
        let fyLabel: String      // e.g. "2026-27"
        let monFull: String      // e.g. "OCTOBER"
        let monShort: String     // e.g. "OCT"
        let monTitle: String     // e.g. "Oct"
        let year: Int            // e.g. 2026
        let displayLabel: String // e.g. "October (2026-27)"
        let fp: String           // e.g. "102026"

        var shortMonthYear: String { "\(monTitle) \(year)" }

        private static let monthNames = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ]

        static func previousCalendarMonth() -> TargetPeriod {
            let cal = Calendar(identifier: .gregorian)
            let prev = cal.date(byAdding: .month, value: -1, to: Date()) ?? Date()
            let comps = cal.dateComponents([.year, .month], from: prev)
            return build(month: comps.month ?? 10, year: comps.year ?? 2026)
        }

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
            return previousCalendarMonth()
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
                year: year,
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
    private let prevMonthPeriod: TargetPeriod

    private var webView: WKWebView!
    private var statusBarView: UIView!
    private var statusLabel: UILabel!
    private var statusBarHeightConstraint: NSLayoutConstraint!
    private var fullScreenBtn: UIButton?
    private var otpBarBtn: UIButton?
    private var otpBannerView: UIView?
    private var otpBannerLabel: UILabel?
    private var otpBannerFillBtn: UIButton?
    private var otpBannerCopyBtn: UIButton?
    private var otpBannerHeightConstraint: NSLayoutConstraint?
    private var latestBannerOtp: GstOtpEntry?
    private var otpWatchWork: DispatchWorkItem?
    private var otpArrivedObserver: NSObjectProtocol?
    private var otpStateObserver: NSObjectProtocol?

    private var didFill = false
    private var fillTries = 0

    private var prepTarget: PortalAction?
    private var prepRunSeq = 0
    private var prepTicks = 0
    private var prepNoneTicks = 0
    private var dlOpenedView = false
    private var dlOpenedSummary = false
    private var accessDeniedCount = 0
    private var prepWork: DispatchWorkItem?
    private var activeDownloadDestinations: [ObjectIdentifier: URL] = [:]
    private var activeDownloadSources: [ObjectIdentifier: WKWebView] = [:]
    private var popupWebViews: [WKWebView] = []
    private var previewURL: URL?
    private var backBarItem: UIBarButtonItem?
    private var fwdBarItem: UIBarButtonItem?
    private var canGoBackObs: NSKeyValueObservation?
    private var canGoForwardObs: NSKeyValueObservation?

    override var keyCommands: [UIKeyCommand]? {
        let esc = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(closeTapped))
        let back = UIKeyCommand(input: UIKeyCommand.inputLeftArrow, modifierFlags: .command, action: #selector(goBackTapped))
        let fwd = UIKeyCommand(input: UIKeyCommand.inputRightArrow, modifierFlags: .command, action: #selector(goForwardTapped))
        if #available(iOS 15.0, *) { esc.wantsPriorityOverSystemBehavior = true }
        return [esc, back, fwd]
    }

    init(username: String, password: String, gstin: String, fp: String, periodLabel: String) {
        self.username = username
        self.password = password
        self.gstin = gstin
        self.targetPeriod = TargetPeriod.resolve(fp: fp, periodLabel: periodLabel)
        self.prevMonthPeriod = TargetPeriod.previousCalendarMonth()
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit {
        canGoBackObs?.invalidate()
        canGoForwardObs?.invalidate()
        prepWork?.cancel()
        otpWatchWork?.cancel()
        if let obs = otpArrivedObserver { NotificationCenter.default.removeObserver(obs) }
        if let obs = otpStateObserver { NotificationCenter.default.removeObserver(obs) }
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "portalDownload")
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "portalOtpTrigger")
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
        let otpBtn = makePillButton(
            title: "🔑 OTP",
            bgColor: UIColor(red: 0x33 / 255.0, green: 0x41 / 255.0, blue: 0x55 / 255.0, alpha: 1.0),
            action: #selector(openOtpSettingsTapped)
        )
        otpBarBtn = otpBtn
        refreshOtpBarButtonStyle()

        let backItem = UIBarButtonItem(image: UIImage(systemName: "chevron.left"), style: .plain, target: self, action: #selector(goBackTapped))
        backItem.accessibilityLabel = "Back"
        backItem.isEnabled = false
        let fwdItem = UIBarButtonItem(image: UIImage(systemName: "chevron.right"), style: .plain, target: self, action: #selector(goForwardTapped))
        fwdItem.accessibilityLabel = "Forward"
        fwdItem.isEnabled = false
        backBarItem = backItem
        fwdBarItem = fwdItem

        if UIDevice.current.userInterfaceIdiom == .pad {
            let fsBtn = makePillButton(
                title: "⛶ Full",
                bgColor: UIColor(red: 0x1B / 255.0, green: 0x35 / 255.0, blue: 0x7A / 255.0, alpha: 1.0),
                action: #selector(fullScreenTapped)
            )
            fullScreenBtn = fsBtn
            refreshFullScreenButtonTitle()
            navigationItem.leftBarButtonItems = [
                backItem,
                fwdItem,
                closeItem,
                UIBarButtonItem(customView: fsBtn),
                UIBarButtonItem(customView: otpBtn)
            ]
        } else {
            navigationItem.leftBarButtonItems = [backItem, fwdItem, closeItem, UIBarButtonItem(customView: otpBtn)]
        }

        let isPhone = (UIDevice.current.userInterfaceIdiom == .phone)
        let g1Btn = makePillButton(
            title: isPhone ? "G1 (\(targetPeriod.monTitle))" : "GSTR-1 (\(targetPeriod.monTitle))",
            bgColor: UIColor(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0, alpha: 1.0),
            action: #selector(openGstr1Tapped)
        )
        let g3Btn = makePillButton(
            title: isPhone ? "G3B (\(targetPeriod.monTitle))" : "GSTR-3B (\(targetPeriod.monTitle))",
            bgColor: UIColor(red: 0x02 / 255.0, green: 0x84 / 255.0, blue: 0xC7 / 255.0, alpha: 1.0),
            action: #selector(openGstr3bTapped)
        )
        let dlBtn = makeDownloadMenuButton(isPhone: isPhone)
        let fillBtn = UIBarButtonItem(title: "Fill ID", style: .plain, target: self, action: #selector(fillCredentials))
        let refreshBtn = UIBarButtonItem(barButtonSystemItem: .refresh, target: self, action: #selector(reloadTapped))

        // rightBarButtonItems lays out right-to-left -> shows GSTR-1 | GSTR-3B | Download ▾ | Fill ID | Refresh
        navigationItem.rightBarButtonItems = [
            refreshBtn,
            fillBtn,
            UIBarButtonItem(customView: dlBtn),
            UIBarButtonItem(customView: g3Btn),
            UIBarButtonItem(customView: g1Btn)
        ]

        setupStatusBanner()
        setupOtpQuickFillBanner()
        setupOtpObservers()

        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        let ucc = WKUserContentController()
        let weakProxy = PortalScriptWeakProxy(self)
        ucc.add(weakProxy, name: "portalDownload")
        ucc.add(weakProxy, name: "portalOtpTrigger")
        let otpTriggerHookJS = """
        (function(){
          if (window.__cgOtpTriggerHook) return;
          window.__cgOtpTriggerHook = 1;
          var lastSent = 0;
          function notifyTurbo(reason) {
            var now = Date.now();
            if (now - lastSent < 2500) return;
            lastSent = now;
            try {
              if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.portalOtpTrigger) {
                window.webkit.messageHandlers.portalOtpTrigger.postMessage(String(reason || 'evc'));
              }
            } catch (_) {}
          }
          document.addEventListener('click', function(ev) {
            try {
              var el = ev.target && ev.target.closest ? ev.target.closest('button, a, input[type="button"], input[type="submit"], [role="button"]') : null;
              if (!el) return;
              var txt = ((el.innerText || el.value || el.getAttribute('aria-label') || el.id || el.name || '')).toLowerCase();
              if (
                txt.indexOf('file with evc') >= 0 ||
                txt.indexOf('verify with evc') >= 0 ||
                txt.indexOf('generate otp') >= 0 ||
                txt.indexOf('resend otp') >= 0 ||
                txt.indexOf('send otp') >= 0 ||
                txt.indexOf('get otp') >= 0 ||
                (txt.indexOf('evc') >= 0 && txt.length < 48)
              ) {
                notifyTurbo('evc_click');
              }
            } catch (_) {}
          }, true);
          document.addEventListener('focusin', function(ev) {
            try {
              var el = ev.target;
              if (!el || el.tagName !== 'INPUT') return;
              var meta = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('ng-model') || '')).toLowerCase();
              if (meta.indexOf('otp') >= 0 || meta.indexOf('evc') >= 0) {
                notifyTurbo('otp_focus');
              }
            } catch (_) {}
          }, true);
        })();
        """
        ucc.addUserScript(WKUserScript(source: otpTriggerHookJS, injectionTime: .atDocumentStart, forMainFrameOnly: false))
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
          document.addEventListener('click', function(ev) {
            try {
              var a = ev.target && ev.target.closest ? ev.target.closest('a[href^="blob:"]') : null;
              if (!a) return;
              var href = String(a.href || '');
              var fname = a.getAttribute('download') || a.download || '';
              if (blobs[href]) {
                ev.preventDefault();
                ev.stopPropagation();
                sendBlobToNative(blobs[href], fname);
              }
            } catch (_) {}
          }, true);
        })();
        """
        ucc.addUserScript(WKUserScript(source: blobHookJS, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        cfg.userContentController = ucc
        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        // Browser-style back/forward button enable-state driven by WKWebView history (KVO)
        canGoBackObs = webView.observe(\.canGoBack, options: [.initial, .new]) { [weak self] wv, _ in
            let enabled = wv.canGoBack
            DispatchQueue.main.async { self?.backBarItem?.isEnabled = enabled }
        }
        canGoForwardObs = webView.observe(\.canGoForward, options: [.initial, .new]) { [weak self] wv, _ in
            let enabled = wv.canGoForward
            DispatchQueue.main.async { self?.fwdBarItem?.isEnabled = enabled }
        }
        // NO customUserAgent — v6.3.38: GST portal WAF (30-11-2026 update) rejects a fake macOS-Safari UA
        // coming from an iPad/iPhone WKWebView. Default (natural) UA matches Safari and is accepted.
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: (otpBannerView ?? statusBarView).bottomAnchor),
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

    private func makeDownloadMenuButton(isPhone: Bool) -> UIButton {
        let btn = UIButton(type: .system)
        btn.setTitle(isPhone ? "⬇ DL ▾" : "⬇ Download ▾", for: .normal)
        btn.setTitleColor(.white, for: .normal)
        btn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        btn.backgroundColor = UIColor(red: 0x7C / 255.0, green: 0x3A / 255.0, blue: 0xED / 255.0, alpha: 1.0)
        btn.layer.cornerRadius = 8
        btn.contentEdgeInsets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)

        let mLabel = prevMonthPeriod.shortMonthYear
        let g1Action = UIAction(
            title: "GSTR-1 PDF (\(mLabel))",
            image: UIImage(systemName: "doc.text.fill")
        ) { [weak self] _ in
            self?.startAction(.downloadGstr1)
        }
        let g3Action = UIAction(
            title: "GSTR-3B PDF (\(mLabel))",
            image: UIImage(systemName: "doc.richtext.fill")
        ) { [weak self] _ in
            self?.startAction(.downloadGstr3b)
        }
        let certAction = UIAction(
            title: "GST Registration Certificate (PDF)",
            image: UIImage(systemName: "checkmark.seal.fill")
        ) { [weak self] _ in
            self?.startAction(.downloadCert)
        }
        btn.menu = UIMenu(title: "Download • \(mLabel)", children: [g1Action, g3Action, certAction])
        btn.showsMenuAsPrimaryAction = true
        return btn
    }

    private func setupStatusBanner() {
        statusBarView = UIView()
        statusBarView.translatesAutoresizingMaskIntoConstraints = false
        statusBarView.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x26 / 255.0, blue: 0x5C / 255.0, alpha: 1.0)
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

    @objc private func goBackTapped() {
        if webView?.canGoBack == true { webView?.goBack() }
    }

    @objc private func goForwardTapped() {
        if webView?.canGoForward == true { webView?.goForward() }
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
        startAction(.prepareGstr1)
    }

    @objc private func openGstr3bTapped() {
        startAction(.prepareGstr3b)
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
          // Captcha: zoom, auto-focus, 6 ank par auto Login, refresh button
          if(!document.getElementById('cg-cap-style')){
            var st=document.createElement('style');st.id='cg-cap-style';
            st.textContent='#imgCaptcha,img[src*="captcha" i]{height:80px!important;width:auto!important;max-width:100%!important}';
            document.head.appendChild(st);
          }
          if(!window.__cgCapAuto){
            window.__cgCapAuto=1;
            var lastSent='';
            document.addEventListener('input',function(ev){
              var el=ev.target,m=((el&&el.id)||'')+' '+((el&&el.name)||'');
              if(!/captcha/i.test(m))return;
              var v=String(el.value||'').trim();
              if(v.length<6){lastSent='';return;}
              if(!/^[0-9]{6}$/.test(v)||v===lastSent)return;
              lastSent=v;
              setTimeout(function(){
                var f=el.form||document,b=f.querySelector('button[type=submit],input[type=submit]');
                if(b&&!b.disabled&&el.value.trim()===v)b.click();
              },250);
            },true);
            var rb=document.createElement('button');
            rb.type='button';rb.textContent='🔄 Naya Captcha';
            rb.style.cssText='position:fixed;right:16px;bottom:24px;z-index:99999;padding:12px 18px;border-radius:24px;border:0;background:#12265c;color:#fff;font-size:16px';
            rb.onclick=function(){
              var img=document.querySelector('#imgCaptcha,img[src*="captcha" i]');
              var c=document.getElementById('captcha')||document.querySelector('input[name*=captcha i],input[id*=captcha i]');
              if(!img)return;
              img.src=img.src.split('?')[0]+'?rnd='+Math.random();
              if(c){set(c,' ');c.value='';c.dispatchEvent(new Event('input',{bubbles:true}));c.focus();}
              lastSent='';
            };
            document.body.appendChild(rb);
            setInterval(function(){rb.style.display=document.querySelector('input[type=password]')?'':'none';},1000);
          }
          if(cap){try{cap.setAttribute('inputmode','numeric');cap.scrollIntoView({block:'center'});cap.focus();}catch(_){}}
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
        dlOpenedView = false
        dlOpenedSummary = false
        accessDeniedCount = 0
        prepWork?.cancel()
        prepWork = nil
    }

    private func startAction(_ target: PortalAction) {
        let currentUrl = (webView.url?.absoluteString ?? "").lowercased()
        if currentUrl.contains("/login") {
            setStatusBanner("⚠️ Pehle Captcha daal kar Login dabayein — phir \(target.label) chalega", autoHideAfter: 3.5)
            return
        }

        cancelPrepare()
        prepTarget = target
        prepTicks = 0
        prepNoneTicks = 0
        let seq = prepRunSeq
        switch target {
        case .prepareGstr1, .prepareGstr3b:
            setStatusBanner("⏳ \(target.label) Prepare Online (\(targetPeriod.displayLabel)) khol rahe hain...")
        case .downloadGstr1, .downloadGstr3b:
            setStatusBanner("⬇️ \(target.label) (\(prevMonthPeriod.shortMonthYear)) download kar rahe hain...")
        case .downloadCert:
            setStatusBanner("⬇️ GST Registration Certificate (PDF) khol rahe hain...")
        }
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

    private func runPrepareStep(target: PortalAction, seq: Int) {
        guard prepRunSeq == seq, prepTarget == target else { return }
        if webView.isLoading {
            schedulePrepareStep(seq: seq, delay: 0.7)
            return
        }
        prepTicks += 1
        let js: String
        switch target {
        case .prepareGstr1:
            js = buildPrepareStepScript(is3b: false)
        case .prepareGstr3b:
            js = buildPrepareStepScript(is3b: true)
        case .downloadGstr1:
            js = buildDownloadReturnScript(is3b: false, period: prevMonthPeriod)
        case .downloadGstr3b:
            js = buildDownloadReturnScript(is3b: true, period: prevMonthPeriod)
        case .downloadCert:
            js = buildDownloadCertScript()
        }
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
                self.cancelPrepare()
                self.setStatusBanner("✅ \(target.label) Prepare Online khul raha hai • \(self.targetPeriod.displayLabel)", autoHideAfter: 3.2)
                return

            case "CLICKED_DOWNLOAD":
                self.cancelPrepare()
                let suffix = (target == .downloadCert) ? "" : " • \(self.prevMonthPeriod.shortMonthYear)"
                self.setStatusBanner("✅ \(target.label)\(suffix) download start ho gaya!", autoHideAfter: 3.8)
                return

            case "NOT_FILED":
                self.cancelPrepare()
                self.setStatusBanner("ℹ️ \(self.prevMonthPeriod.shortMonthYear) ka \(target.label) abhi Filed nahi hai", autoHideAfter: 4.5)
                return

            case "NO_CERT":
                self.cancelPrepare()
                self.setStatusBanner("ℹ️ Portal par abhi koi Certificate record nahi mila", autoHideAfter: 4.5)
                return

            case "OPENED_VIEW":
                self.prepNoneTicks = 0
                self.dlOpenedView = true
                self.setStatusBanner("⬇️ \(target.label) page khul raha hai — View Summary / PDF dhoondh rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 1.8)
                return

            case "OPENED_SUMMARY":
                self.prepNoneTicks = 0
                self.dlOpenedView = true
                self.dlOpenedSummary = true
                self.setStatusBanner("⬇️ Summary khul raha hai — DOWNLOAD (PDF) dhoondh rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 1.8)
                return

            case "ACCESS_DENIED":
                self.prepNoneTicks = 0
                self.dlOpenedView = false
                self.dlOpenedSummary = false
                self.accessDeniedCount += 1
                if self.accessDeniedCount >= 2 {
                    self.cancelPrepare()
                    self.setStatusBanner("⚠️ GST Portal ne Access Denied diya — Dashboard par 'Return Dashboard' khud tap karein", autoHideAfter: 6.0)
                    return
                }
                self.setStatusBanner("⏳ Portal session refresh ho raha hai (Dashboard)...")
                self.schedulePrepareStep(seq: seq, delay: 2.6)
                return

            case "GOTO_CERT":
                self.prepNoneTicks = 0
                self.setStatusBanner("⬇️ View/Download Certificates khol rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 2.0)
                return

            case "WAIT_CERT":
                self.prepNoneTicks = 0
                self.schedulePrepareStep(seq: seq, delay: 1.3)
                return

            case "SETTING":
                self.prepNoneTicks = 0
                let pLbl = (target == .downloadGstr1 || target == .downloadGstr3b) ? self.prevMonthPeriod.displayLabel : self.targetPeriod.displayLabel
                self.setStatusBanner("⏳ Month select ho raha hai: \(pLbl)...")
                self.schedulePrepareStep(seq: seq, delay: 1.0)
                return

            case "SEARCHED":
                self.prepNoneTicks = 0
                let pLbl = (target == .downloadGstr1 || target == .downloadGstr3b) ? self.prevMonthPeriod.displayLabel : self.targetPeriod.displayLabel
                self.setStatusBanner("⏳ \(pLbl) ke returns load ho rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 1.3)
                return

            case "WAIT_NAV":
                self.prepNoneTicks = 0
                self.schedulePrepareStep(seq: seq, delay: 1.0)
                return

            case "GOTO_DASH":
                self.prepNoneTicks = 0
                self.setStatusBanner("⏳ Dashboard se aage ja rahe hain...")
                self.schedulePrepareStep(seq: seq, delay: 2.0)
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

            if self.prepTicks >= 26 {
                self.cancelPrepare()
                if target == .downloadCert {
                    self.setStatusBanner("⚠️ Certificate auto-download nahi hua — Services → User Services → View/Download Certificates kholein", autoHideAfter: 5.0)
                } else {
                    let m = (target == .downloadGstr1 || target == .downloadGstr3b) ? self.prevMonthPeriod.shortMonthYear : self.targetPeriod.monTitle
                    self.setStatusBanner("⚠️ \(target.label) auto-open nahi hua — Returns Dashboard par \(m) select karein", autoHideAfter: 4.5)
                }
                return
            }
            self.schedulePrepareStep(seq: seq, delay: 1.25)
        }
    }

    private func buildPrepareStepScript(is3b: Bool) -> String {
        let targetKey = "PREP|\(prepRunSeq)|\(is3b ? "GSTR-3B" : "GSTR-1")|\(targetPeriod.fyLabel)|\(targetPeriod.monFull)"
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

            // 1) If GST WAF showed Access Denied (while user is still logged in) -> safely recover ONCE via Dashboard
            if (/ACCESS\\s+DENIED/i.test(bodyU)) {
              W.__cgPrepSearchedKey = '';
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'ACCESS_DENIED';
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
              href.indexOf('offline') >= 0 ||
              href.indexOf('cert') >= 0 ||
              href.indexOf('profile') >= 0
            );
            if (onOtherReturn) {
              W.__cgPrepSearchedKey = '';
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              if (String(location.hostname || '').toLowerCase() === 'return.gst.gov.in') {
                var br = Q('.breadcrumb a, ol.breadcrumb a').find(function(a){
                  var ah = String(a.getAttribute('href') || '').trim().toLowerCase();
                  if (!vis(a) || !ah || ah === '#' || ah.indexOf('javascript:') === 0) return false;
                  return /^RETURNS?$/i.test(flat(a)) || ah.indexOf('/returns/auth/dashboard') >= 0;
                });
                if (br) { br.click(); return 'GOTO_DASH'; }
              }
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
                  var isQ = Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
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

            // 5) On main post-login dashboard -> click VISIBLE RETURN DASHBOARD button ONCE (never double-click!)
            if (D.readyState !== 'complete') return 'WAIT_NAV';
            if (W.__cgRetDashKey === TKEY) return 'WAIT_NAV';
            var retBtn = Q('button, a').find(function(e){
              return vis(e) && /^RETURNS?\\s+DASHBOARD$/i.test(flat(e));
            });
            if (retBtn) {
              W.__cgRetDashKey = TKEY;
              retBtn.click();
              return 'GOTO_DASH';
            }
            var retLink = Q('a').find(function(a){
              return vis(a) && String(a.getAttribute('href') || '').indexOf('/returns/auth/dash') >= 0;
            });
            if (retLink) {
              W.__cgRetDashKey = TKEY;
              retLink.click();
              return 'GOTO_DASH';
            }

            return 'NONE';
          } catch (e) {
            return 'NONE';
          }
        })()
        """
    }

    private func buildDownloadReturnScript(is3b: Bool, period: TargetPeriod) -> String {
        let targetKey = "DL|\(prepRunSeq)|\(is3b ? "GSTR-3B" : "GSTR-1")|\(period.fyLabel)|\(period.monFull)"
        let openedViewJS = dlOpenedView ? "true" : "false"
        let openedSummaryJS = dlOpenedSummary ? "true" : "false"
        return """
        (function(){
          try {
            var IS3B = \(is3b ? "true" : "false");
            var OPENED_VIEW = \(openedViewJS);
            var OPENED_SUMMARY = \(openedSummaryJS);
            var FY = \(jsQuote(period.fyLabel));
            var MONF = \(jsQuote(period.monFull));
            var MONS = \(jsQuote(period.monShort));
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

            if (/ACCESS\\s+DENIED/i.test(bodyU)) {
              W.__cgDlSearchedKey = '';
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'ACCESS_DENIED';
            }

            // Dismiss informational modals
            Q('.modal button, .modal a').forEach(function(b){
              if (!vis(b)) return;
              var bt = flat(b).toUpperCase();
              if (/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(bt)) {
                try { b.click(); } catch (_) {}
              }
            });

            var bs = Q('button, a');
            var isEnabled = function(el) {
              try {
                if (el.disabled) return false;
                if (String(el.getAttribute('disabled') || '').toLowerCase() === 'disabled') return false;
                if (/\\bdisabled\\b/i.test(String(el.className || ''))) return false;
                return true;
              } catch (_) { return true; }
            };

            // 1) If we opened the Filed Return View/Summary page in this run (tracked in NATIVE state so full page loads never wipe it!) -> click Download (PDF) / View Summary
            var alreadyOnG1Summary = !IS3B && !isDash && bs.some(function(b){
              return vis(b) && isEnabled(b) && /^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$/i.test(flat(b));
            }) && (/GSTR-?1/i.test(bodyU) || /OUTWARD\\s+SUPPLIES/i.test(bodyU)) && (bodyU.indexOf(MONF) >= 0 || OPENED_VIEW);

            var onTargetView = alreadyOnG1Summary || (!isDash && OPENED_VIEW && (
              IS3B
                ? (href.indexOf('gstr3b') >= 0 || href.indexOf('return3b') >= 0 || /GSTR-?3B/i.test(bodyU))
                : (href.indexOf('gstr1') >= 0 || href.indexOf('returns2') >= 0 || href.indexOf('summary') >= 0 || /GSTR-?1|OUTWARD\\s+SUPPLIES/i.test(bodyU))
            ));
            if (onTargetView) {
              if (!IS3B) {
                // GSTR-1 Filed flow: MUST go through VIEW SUMMARY -> then click bottom "DOWNLOAD (PDF)" button!
                var g1PdfBtn = bs.find(function(b){
                  if (!vis(b) || !isEnabled(b)) return false;
                  var bt = flat(b).toUpperCase();
                  if (/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|E-INVOICE/.test(bt)) return false;
                  return /^DOWNLOAD\\s*\\(\\s*PDF\\s*\\)$|DOWNLOAD\\s+SUMMARY\\s*\\(\\s*PDF\\s*\\)|DOWNLOAD.*\\(\\s*PDF\\s*\\)/.test(bt);
                });
                if (g1PdfBtn) {
                  try { g1PdfBtn.scrollIntoView({ block: 'center' }); } catch (_) {}
                  g1PdfBtn.click();
                  return 'CLICKED_DOWNLOAD';
                }
                if (!OPENED_SUMMARY && W.__cgDlSummaryKey !== TKEY) {
                  var sumBtn = bs.find(function(b){
                    if (!vis(b) || !isEnabled(b)) return false;
                    return /^VIEW\\s+SUMMARY$/i.test(flat(b));
                  }) || bs.find(function(b){
                    if (!vis(b) || !isEnabled(b)) return false;
                    return /VIEW\\s+SUMMARY/i.test(flat(b)) && !/DOWNLOAD/i.test(flat(b));
                  });
                  if (sumBtn) {
                    W.__cgDlSummaryKey = TKEY;
                    try { sumBtn.scrollIntoView({ block: 'center' }); } catch (_) {}
                    sumBtn.click();
                    return 'OPENED_SUMMARY';
                  }
                }
                return OPENED_SUMMARY ? 'OPENED_SUMMARY' : 'OPENED_VIEW';
              } else {
                // GSTR-3B Filed View page: click DOWNLOAD FILED GSTR-3B / DOWNLOAD (PDF)
                var dl3b = bs.find(function(b){
                  if (!vis(b) || !isEnabled(b)) return false;
                  var bt = flat(b).toUpperCase();
                  if (/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|NIL|CHALLAN/.test(bt)) return false;
                  return /DOWNLOAD\\s+FILED\\s+GSTR-?3B|DOWNLOAD.*PDF|DOWNLOAD\\s+SUMMARY|SYSTEM\\s+GENERATED.*PDF/.test(bt);
                }) || bs.find(function(b){
                  if (!vis(b) || !isEnabled(b)) return false;
                  var bt = flat(b).toUpperCase();
                  if (/JSON|EXCEL|CSV|OFFLINE|BACK|CANCEL|DRAFT|CHALLAN/.test(bt)) return false;
                  return /^DOWNLOAD(\\s+GSTR-?3B)?$/.test(bt);
                });
                if (dl3b) {
                  try { dl3b.scrollIntoView({ block: 'center' }); } catch (_) {}
                  dl3b.click();
                  return 'CLICKED_DOWNLOAD';
                }
                return 'OPENED_VIEW';
              }
            }

            // 2) If currently on another page (different return, certificates, profile, offline) -> go via main Dashboard (NEVER direct cross-app /returns/auth/dash from /returns2/ which triggers WAF Access Denied!)
            var onOtherSubPage = !isDash && (
              href.indexOf('/returns/auth/gstr') >= 0 ||
              href.indexOf('/returns2/') >= 0 ||
              href.indexOf('/return3b') >= 0 ||
              href.indexOf('offline') >= 0 ||
              href.indexOf('cert') >= 0 ||
              href.indexOf('profile') >= 0
            );
            if (onOtherSubPage) {
              W.__cgDlSearchedKey = '';
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              if (String(location.hostname || '').toLowerCase() === 'return.gst.gov.in') {
                var br = Q('.breadcrumb a, ol.breadcrumb a').find(function(a){
                  var ah = String(a.getAttribute('href') || '').trim().toLowerCase();
                  if (!vis(a) || !ah || ah === '#' || ah.indexOf('javascript:') === 0) return false;
                  return /^RETURNS?$/i.test(flat(a)) || ah.indexOf('/returns/auth/dashboard') >= 0;
                });
                if (br) { br.click(); return 'GOTO_DASH'; }
              }
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'GOTO_DASH';
            }

            // 3) On Returns Dashboard -> select previous calendar month -> Search -> Download / View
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
                  var isQ = Array.from(ops).some(opt=>/QUARTER|APR.*JUN|JUL.*SEP|OCT.*DEC|JAN.*MAR/i.test(opt.text));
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
                        try { if (W.angular && W.angular.element) W.angular.element(sl).triggerHandler('change'); } catch (_) {}
                        changed = true;
                      }
                      break;
                    }
                  }
                });

                if (changed) {
                  W.__cgDlSearchedKey = '';
                  return 'SETTING';
                }

                if (W.__cgDlSearchedKey !== TKEY) {
                  var searchBtn = bs.find(function(b){ return vis(b) && /^SEARCH$/i.test(flat(b)); });
                  if (searchBtn) {
                    W.__cgDlSearchedKey = TKEY;
                    searchBtn.click();
                    return 'SEARCHED';
                  }
                }

                var matchCardFn = function(pt) {
                  return IS3B
                    ? /GSTR-?3B\\b/i.test(pt)
                    : (/GSTR-?1(?!A)\\b/i.test(pt) && !/GSTR-?1A/i.test(pt) && !/GSTR-?3B/i.test(pt));
                };

                // Priority A (ONLY for GSTR-3B!): Direct DOWNLOAD button on GSTR-3B Filed card downloads the GSTR-3B PDF.
                // NEVER click dashboard DOWNLOAD on GSTR-1 (that's Offline/JSON — GSTR-1 PDF is inside VIEW -> VIEW SUMMARY -> DOWNLOAD (PDF)!).
                if (IS3B) {
                  for (var i = 0; i < bs.length; i++) {
                    var b = bs[i];
                    if (!vis(b) || !isEnabled(b)) continue;
                    var bt = flat(b).toUpperCase();
                    if (/OFFLINE|JSON|EXCEL|CSV/.test(bt)) continue;
                    if (!/^DOWNLOAD(\\s*\\(PDF\\)|\\s+FILED|\\s+GSTR-?3B)?$/.test(bt)) continue;
                    for (var p = b.parentNode, h = 0; p && h < 6; p = p.parentNode, h++) {
                      var pt = flat(p);
                      if (pt.length > 1500) break;
                      if (matchCardFn(pt)) {
                        try { b.scrollIntoView({ block: 'center' }); } catch (_) {}
                        b.click();
                        return 'CLICKED_DOWNLOAD';
                      }
                    }
                  }
                }

                // Priority B: VIEW button on the Filed tile (GSTR-1 ALWAYS goes through VIEW -> VIEW SUMMARY -> DOWNLOAD (PDF))
                for (var j = 0; j < bs.length; j++) {
                  var vb = bs[j];
                  if (!vis(vb) || !isEnabled(vb)) continue;
                  if (!/^VIEW$/i.test(flat(vb))) continue;
                  for (var vp = vb.parentNode, vh = 0; vp && vh < 6; vp = vp.parentNode, vh++) {
                    var vpt = flat(vp);
                    if (vpt.length > 1500) break;
                    if (matchCardFn(vpt)) {
                      W.__cgDlOpenedViewKey = TKEY;
                      W.__cgDlSummaryKey = '';
                      try { vb.scrollIntoView({ block: 'center' }); } catch (_) {}
                      vb.click();
                      return 'OPENED_VIEW';
                    }
                  }
                }

                // Priority C: If only PREPARE ONLINE is shown, this month's return isn't filed yet
                for (var k = 0; k < bs.length; k++) {
                  var pb = bs[k];
                  if (!vis(pb)) continue;
                  if (!/PREPARE\\s+ONLINE/i.test(flat(pb))) continue;
                  for (var pp = pb.parentNode, ph = 0; pp && ph < 6; pp = pp.parentNode, ph++) {
                    var ppt = flat(pp);
                    if (ppt.length > 1500) break;
                    if (matchCardFn(ppt)) return 'NOT_FILED';
                  }
                }

                return 'WAIT_TILES';
              }
            }

            // 4) Main Dashboard -> click VISIBLE RETURN DASHBOARD button ONCE (never double-click!)
            if (D.readyState !== 'complete') return 'WAIT_NAV';
            if (W.__cgRetDashKey === TKEY) return 'WAIT_NAV';
            var retBtn = Q('button, a').find(function(e){ return vis(e) && /^RETURNS?\\s+DASHBOARD$/i.test(flat(e)); });
            if (retBtn) { W.__cgRetDashKey = TKEY; retBtn.click(); return 'GOTO_DASH'; }
            var retLink = Q('a').find(function(a){ return vis(a) && String(a.getAttribute('href') || '').indexOf('/returns/auth/dash') >= 0; });
            if (retLink) { W.__cgRetDashKey = TKEY; retLink.click(); return 'GOTO_DASH'; }

            return 'NONE';
          } catch (e) {
            return 'NONE';
          }
        })()
        """
    }

    private func buildDownloadCertScript() -> String {
        let targetKey = "CERT|\(prepRunSeq)"
        return """
        (function(){
          try {
            var TKEY = \(jsQuote(targetKey));
            var D = document, W = window;
            var Q = function(s, r){ return Array.prototype.slice.call((r || D).querySelectorAll(s)); };
            var vis = function(e){ try { return !!(e && e.offsetParent !== null); } catch (_) { return false; } };
            var flat = function(e){ return String((e && (e.innerText || e.textContent)) || '').replace(/\\s+/g, ' ').trim(); };

            var href = String(location.href || '').toLowerCase();
            if (href.indexOf('gst.gov.in') < 0) return 'NONE';
            if (href.indexOf('/login') >= 0 || D.querySelector('input[type="password"]')) return 'LOGIN';

            var bodyU = flat(D.body).toUpperCase();
            if (/ACCESS\\s+DENIED/i.test(bodyU)) {
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'ACCESS_DENIED';
            }

            // Dismiss modals
            Q('.modal button, .modal a').forEach(function(b){
              if (!vis(b)) return;
              if (/^(REMIND ME LATER|SKIP|CLOSE|LATER|NO THANKS|OK)$/i.test(flat(b).toUpperCase())) {
                try { b.click(); } catch (_) {}
              }
            });

            // 1) Already on View/Download Certificates page?
            var onCertPage = (href.indexOf('cert') >= 0 && href.indexOf('dsc') < 0)
              || (/VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?/i.test(bodyU) && /FORM\\s+DESCRIPTION|DATE\\s+OF\\s+ISSUE|REG-?06|REGISTRATION\\s+CERTIFICATE|NO\\s+RECORDS/i.test(bodyU));
            if (onCertPage) {
              var rows = Q('table tr').filter(function(tr){ return tr.querySelectorAll('td').length > 0; });
              var findDl = function(tr) {
                var cands = Q('a, button, i.fa-download, span.fa-download, .glyphicon-download, .glyphicon-download-alt, [title*="Download" i], [ng-click*="down" i], [ng-click*="cert" i]', tr);
                for (var i = 0; i < cands.length; i++) {
                  var el = cands[i];
                  if (!vis(el)) continue;
                  var clickTarget = el.closest ? (el.closest('a, button') || el) : el;
                  return clickTarget;
                }
                return null;
              };
              // Prefer Registration Certificate / REG-06 row
              for (var r = 0; r < rows.length; r++) {
                var rt = flat(rows[r]).toUpperCase();
                if (/REG-?06|REGISTRATION\\s+CERTIFICATE/.test(rt)) {
                  var btn = findDl(rows[r]);
                  if (btn) {
                    try { btn.scrollIntoView({ block: 'center' }); } catch (_) {}
                    btn.click();
                    return 'CLICKED_DOWNLOAD';
                  }
                }
              }
              // Fallback: first downloadable row in certificates table
              for (var r2 = 0; r2 < rows.length; r2++) {
                var btn2 = findDl(rows[r2]);
                if (btn2) {
                  try { btn2.scrollIntoView({ block: 'center' }); } catch (_) {}
                  btn2.click();
                  return 'CLICKED_DOWNLOAD';
                }
              }
              if (/NO\\s+RECORDS?\\s+FOUND|NO\\s+CERTIFICATES?\\s+AVAILABLE/i.test(bodyU)) return 'NO_CERT';
              return 'WAIT_CERT';
            }

            // 2) Must be on services.gst.gov.in BEFORE clicking Services -> User Services -> View/Download Certificates (avoid cross-subdomain /services/ relative link WAF Access Denied!)
            if (String(location.hostname || '').toLowerCase() !== 'services.gst.gov.in') {
              if (W.__cgNavDashKey === TKEY) return 'WAIT_NAV';
              W.__cgNavDashKey = TKEY;
              location.href = 'https://services.gst.gov.in/services/auth/dashboard';
              return 'GOTO_DASH';
            }
            if (D.readyState !== 'complete') return 'WAIT_NAV';
            if (W.__cgCertNavKey === TKEY) return 'WAIT_NAV';

            // 3) Click VISIBLE "View/Download Certificates" link first (human navbar flow -> zero WAF bypass!)
            var allLinks = Q('a');
            var visCertLink = allLinks.find(function(a){
              return vis(a) && /^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a));
            });
            if (visCertLink) {
              W.__cgCertNavKey = TKEY;
              visCertLink.click();
              return 'GOTO_CERT';
            }

            // 4) Open visible Services -> User Services menu step-by-step
            if (W.__cgCertUserKey !== TKEY) {
              var usvc = Q('a, button, span, li').find(function(e){ return vis(e) && /^USER\\s+SERVICES$/i.test(flat(e)); });
              if (usvc) {
                W.__cgCertUserKey = TKEY;
                try { usvc.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); } catch (_) {}
                try { usvc.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); } catch (_) {}
                usvc.click();
                try { var uli = usvc.closest('li'); if (uli && !uli.classList.contains('open')) uli.classList.add('open'); } catch (_) {}
                return 'GOTO_CERT';
              }
            }
            if (W.__cgCertSvcKey !== TKEY) {
              var svc = Q('a, button, span, li').find(function(e){ return vis(e) && /^SERVICES$/i.test(flat(e)); });
              if (svc) {
                W.__cgCertSvcKey = TKEY;
                try { svc.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); } catch (_) {}
                try { svc.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); } catch (_) {}
                svc.click();
                try { var sli = svc.closest('li'); if (sli && !sli.classList.contains('open')) sli.classList.add('open'); } catch (_) {}
                return 'GOTO_CERT';
              }
            }
            if (W.__cgCertMenuKey !== TKEY) {
              var mb = Q('button.navbar-toggle, .navbar-toggler').find(function(e){ return vis(e); });
              if (mb) {
                W.__cgCertMenuKey = TKEY;
                mb.click();
                return 'GOTO_CERT';
              }
            }

            // 5) Fallback after menu clicks: services.gst.gov.in cert anchor
            var safeCertLink = allLinks.find(function(a){
              var rh = String(a.href || '').toLowerCase();
              return rh.indexOf('https://services.gst.gov.in/services/auth/') === 0 && (/^VIEW\\s*\\/?\\s*DOWNLOAD\\s+CERTIFICATES?$/i.test(flat(a)) || (rh.indexOf('cert') >= 0 && rh.indexOf('dsc') < 0));
            });
            if (safeCertLink) {
              W.__cgCertNavKey = TKEY;
              safeCertLink.click();
              return 'GOTO_CERT';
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
        if message.name == "portalOtpTrigger" {
            if GstOtpStore.shared.isServiceEnabled && GstOtpStore.shared.hasCredentials {
                GstOtpImapMonitor.shared.triggerTurboBurst(seconds: 25)
                DispatchQueue.main.async { [weak self] in
                    self?.setStatusBanner("⚡ Turbo OTP Watch Active — Gmail se turant OTP aate hi auto-fill hoga...", autoHideAfter: 4.0)
                }
            }
            return
        }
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
        // v6.3.39: Safari-style "view mode" — pehle seedha iOS Quick Look preview kholo
        // (PDF/CSV/JSON/zip sab preview hote hain, upar share button bhi built-in hai).
        previewURL = url
        let ql = QLPreviewController()
        ql.dataSource = self
        ql.title = url.lastPathComponent
        // Pehla preview / alert already khula ho to seedha `present` fail ho jata tha — doosra
        // download "✅ ready" dikhta tha par Quick Look khulta hi nahi tha. Pehle hata ke phir kholo.
        if let presented = presentedViewController, !presented.isBeingDismissed {
            presented.dismiss(animated: false) { [weak self] in
                self?.present(ql, animated: true)
            }
        } else {
            present(ql, animated: true)
        }
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { previewURL == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        // Force unwrap hata diya — nil hone par crash ke bajaye temp folder preview hota hai
        (previewURL ?? FileManager.default.temporaryDirectory) as NSURL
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
        // popup uses default (natural) UA — v6.3.38
        view.addSubview(popup)
        popupWebViews.append(popup)
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView !== self.webView {
            cleanupPopup(webView)
        }
    }

    // MARK: - WKUIDelegate JS dialogs (portal ke alert / confirm / prompt)

    // WebKit ka default: agar ye methods implement nahi hon to `alert()` bina dikhaye dismiss ho jata hai
    // aur `confirm()` HAMESHA false return karta hai. Us se portal ke "Are you sure…?" wale
    // buttons dabane par kuch nahi hota tha (app atki hui lagti thi). Ab asli native dialog aata hai.

    private func dialogTopPresenter() -> UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        return top
    }

    /// Dialog present karo; agar koi doosra system dialog pehle se khula hai (ya present fail ho jaye)
    /// to JS ko turant resolve kar do — warna portal page hamesha ke liye "pending" reh jata hai.
    private func presentPortalDialog(_ ac: UIAlertController, onFailure: @escaping () -> Void) {
        let top = dialogTopPresenter()
        if top is UIAlertController {
            onFailure()
            return
        }
        top.present(ac, animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak ac] in
            guard let ac = ac else { return }
            if ac.presentingViewController == nil && ac.view.window == nil {
                onFailure()
            }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let ac = UIAlertController(title: "GST Portal", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presentPortalDialog(ac) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let ac = UIAlertController(title: "GST Portal", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presentPortalDialog(ac) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let ac = UIAlertController(title: "GST Portal", message: prompt, preferredStyle: .alert)
        ac.addTextField { $0.text = defaultText }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(ac.textFields?.first?.text) })
        presentPortalDialog(ac) { completionHandler(nil) }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }

    // MARK: - Built-in GST OTP Auto-Fill & Quick-Fill Bar (iPad / iOS)

    private func setupOtpQuickFillBanner() {
        let bar = UIView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.backgroundColor = UIColor(red: 0x06 / 255.0, green: 0x5F / 255.0, blue: 0x46 / 255.0, alpha: 1.0)
        bar.clipsToBounds = true
        view.addSubview(bar)

        let row = UIStackView()
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        bar.addSubview(row)

        let lbl = UILabel()
        lbl.textColor = .white
        lbl.font = .systemFont(ofSize: 13, weight: .bold)
        lbl.lineBreakMode = .byTruncatingTail
        lbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let fillBtn = UIButton(type: .system)
        fillBtn.setTitle("Fill Now", for: .normal)
        fillBtn.setTitleColor(UIColor(red: 0x06 / 255.0, green: 0x5F / 255.0, blue: 0x46 / 255.0, alpha: 1.0), for: .normal)
        fillBtn.backgroundColor = .white
        fillBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        fillBtn.layer.cornerRadius = 7
        fillBtn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
        fillBtn.addTarget(self, action: #selector(otpBannerFillTapped), for: .touchUpInside)

        let copyBtn = UIButton(type: .system)
        copyBtn.setTitle("Copy", for: .normal)
        copyBtn.setTitleColor(.white, for: .normal)
        copyBtn.backgroundColor = UIColor.white.withAlphaComponent(0.18)
        copyBtn.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
        copyBtn.layer.cornerRadius = 7
        copyBtn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
        copyBtn.addTarget(self, action: #selector(otpBannerCopyTapped), for: .touchUpInside)

        let closeBtn = UIButton(type: .system)
        closeBtn.setTitle("✕", for: .normal)
        closeBtn.setTitleColor(UIColor.white.withAlphaComponent(0.85), for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        closeBtn.contentEdgeInsets = UIEdgeInsets(top: 4, left: 6, bottom: 4, right: 6)
        closeBtn.addTarget(self, action: #selector(hideOtpBanner), for: .touchUpInside)

        row.addArrangedSubview(lbl)
        row.addArrangedSubview(fillBtn)
        row.addArrangedSubview(copyBtn)
        row.addArrangedSubview(closeBtn)

        let hConstraint = bar.heightAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: statusBarView.bottomAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            hConstraint,

            row.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 12),
            row.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -10),
            row.centerYAnchor.constraint(equalTo: bar.centerYAnchor)
        ])

        otpBannerView = bar
        otpBannerLabel = lbl
        otpBannerFillBtn = fillBtn
        otpBannerCopyBtn = copyBtn
        otpBannerHeightConstraint = hConstraint
    }

    private func setupOtpObservers() {
        GstOtpImapMonitor.shared.startIfEnabled()
        otpStateObserver = NotificationCenter.default.addObserver(
            forName: .cloudGstOtpStateChanged,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.refreshOtpBarButtonStyle()
        }
        otpArrivedObserver = NotificationCenter.default.addObserver(
            forName: .cloudGstOtpArrived,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let self = self, let entry = note.object as? GstOtpEntry else { return }
            self.handleIncomingOtp(entry)
        }
    }

    private func refreshOtpBarButtonStyle() {
        guard let btn = otpBarBtn else { return }
        let store = GstOtpStore.shared
        let st = store.status
        if st.hasPrefix("Listening") {
            btn.setTitle("● OTP", for: .normal)
            btn.backgroundColor = UIColor(red: 0x15 / 255.0, green: 0x80 / 255.0, blue: 0x3D / 255.0, alpha: 1.0)
        } else if st.hasPrefix("Login failed") {
            btn.setTitle("⚠ OTP", for: .normal)
            btn.backgroundColor = UIColor(red: 0xB9 / 255.0, green: 0x1C / 255.0, blue: 0x1C / 255.0, alpha: 1.0)
        } else if store.isServiceEnabled {
            btn.setTitle("⏳ OTP", for: .normal)
            btn.backgroundColor = UIColor(red: 0xB4 / 255.0, green: 0x53 / 255.0, blue: 0x09 / 255.0, alpha: 1.0)
        } else {
            btn.setTitle("🔑 OTP", for: .normal)
            btn.backgroundColor = UIColor(red: 0x33 / 255.0, green: 0x41 / 255.0, blue: 0x55 / 255.0, alpha: 1.0)
        }
    }

    @objc private func openOtpSettingsTapped() {
        let vc = OtpSettingsViewController()
        vc.onFillOtpInPortal = { [weak self] entry in
            self?.fillOtpInPortal(entry, isAuto: false, remainingWatchTicks: 0)
        }
        let nav = UINavigationController(rootViewController: vc)
        nav.modalPresentationStyle = .formSheet
        present(nav, animated: true)
    }

    private func handleIncomingOtp(_ entry: GstOtpEntry) {
        otpWatchWork?.cancel()
        latestBannerOtp = entry
        if GstOtpStore.shared.isAutoFillEnabled {
            // Try immediate fill, and watch up to ~12s (10 ticks x 1.2s) in case the EVC modal opens right after
            fillOtpInPortal(entry, isAuto: true, remainingWatchTicks: 10)
        } else {
            showOtpBanner(
                text: "🔑 OTP: \(entry.otp) · \(entry.clientName) (\(entry.formRef))",
                bgColor: UIColor(red: 0x1E / 255.0, green: 0x3A / 255.0, blue: 0x8A / 255.0, alpha: 1.0),
                showFillButton: true
            )
        }
    }

    private func fillOtpInPortal(_ entry: GstOtpEntry, isAuto: Bool, remainingWatchTicks: Int) {
        otpWatchWork?.cancel()
        latestBannerOtp = entry
        let js = buildOtpAutoFillJS(otp: entry.otp)

        // Evaluate in main portal webView first; if not found and a visible popup exists, check popups too
        // Popups hamesha hidden rehte hain (child WKWebView ko dikhane ki zaroorat nahi hoti),
        // isliye `isHidden` se filter karne par ye list hamesha khaali reh jati thi aur EVC OTP box
        // popup me ho to auto-fill kabhi wahan nahi pahunchta tha. Ab har popup me try karte hain
        // (field na mile to script turant 'not_found' return karti hai).
        let targets: [WKWebView] = [webView] + popupWebViews.filter { $0 !== webView }
        evaluateOtpFill(js: js, targets: targets, idx: 0) { [weak self] status in
            guard let self = self else { return }
            if status == "filled" || status == "filled_split" {
                if self.prepTarget == nil {
                    self.setStatusBanner(nil)
                }
                self.showOtpBanner(
                    text: "✅ OTP \(entry.otp) Auto-Filled · \(entry.clientName) — Tap VALIDATE",
                    bgColor: UIColor(red: 0x06 / 255.0, green: 0x5F / 255.0, blue: 0x46 / 255.0, alpha: 1.0),
                    showFillButton: false
                )
            } else {
                let copyNote = GstOtpStore.shared.isAutoCopyEnabled ? " (Copied)" : ""
                self.showOtpBanner(
                    text: "🔑 OTP: \(entry.otp) · \(entry.clientName)\(copyNote) — Open EVC box & tap Fill",
                    bgColor: UIColor(red: 0x1E / 255.0, green: 0x40 / 255.0, blue: 0xAF / 255.0, alpha: 1.0),
                    showFillButton: true
                )
                if isAuto && remainingWatchTicks > 0 {
                    let work = DispatchWorkItem { [weak self] in
                        guard let self = self, self.latestBannerOtp == entry else { return }
                        self.fillOtpInPortal(entry, isAuto: true, remainingWatchTicks: remainingWatchTicks - 1)
                    }
                    self.otpWatchWork = work
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
                }
            }
        }
    }

    private func evaluateOtpFill(js: String, targets: [WKWebView], idx: Int, completion: @escaping (String) -> Void) {
        guard idx < targets.count else {
            completion("not_found")
            return
        }
        targets[idx].evaluateJavaScript(js) { [weak self] res, _ in
            let s = (res as? String) ?? "not_found"
            if s == "filled" || s == "filled_split" {
                completion(s)
            } else {
                self?.evaluateOtpFill(js: js, targets: targets, idx: idx + 1, completion: completion)
            }
        }
    }

    private func buildOtpAutoFillJS(otp: String) -> String {
        let qOtp = jsQuote(otp)
        return """
        (function(){
          var code = \(qOtp);
          function isVis(el) {
            if (!el || el.disabled || el.readOnly) return false;
            var r = el.getBoundingClientRect();
            if (r.width < 12 || r.height < 12) return false;
            var st = window.getComputedStyle(el);
            return st && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
          }
          function isForbidden(el) {
            var meta = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('ng-model') || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
            var isOtpHint = meta.indexOf('otp') >= 0 || meta.indexOf('evc') >= 0 || meta.indexOf('one time') >= 0;
            if (meta.indexOf('captcha') >= 0 || meta.indexOf('user_pass') >= 0 || meta.indexOf('username') >= 0 || meta.indexOf('gstin') >= 0 || meta.indexOf('search') >= 0) return true;
            if (!isOtpHint && (/\\bpan\\b/.test(meta) || meta.indexOf('mobile') >= 0 || meta.indexOf('email') >= 0 || meta.indexOf('password') >= 0)) return true;
            return false;
          }
          function setVal(el, v) {
            try { el.focus(); } catch (_) {}
            var proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
            if (proto && proto.set) { proto.set.call(el, v); } else { el.value = v; }
            ['input', 'change', 'keyup'].forEach(function(evName) {
              try { el.dispatchEvent(new Event(evName, { bubbles: true, cancelable: true })); } catch (_) {}
            });
            try {
              if (window.angular && window.angular.element) {
                var aEl = window.angular.element(el);
                aEl.val(v);
                aEl.triggerHandler('input');
                aEl.triggerHandler('change');
                var sc = aEl.scope && aEl.scope();
                if (sc && sc.$apply && !sc.$$phase && !(sc.$root && sc.$root.$$phase)) {
                  sc.$apply();
                }
              }
            } catch (_) {}
            try {
              var oldOutline = el.style.outline;
              el.style.outline = '2.5px solid #16a34a';
              setTimeout(function(){ try { el.style.outline = oldOutline; } catch (_) {} }, 2200);
            } catch (_) {}
          }
          function collectDocs(rootDoc) {
            var docs = [rootDoc];
            try {
              var frames = rootDoc.querySelectorAll('iframe');
              for (var i = 0; i < frames.length; i++) {
                try {
                  if (frames[i].contentDocument) docs.push(frames[i].contentDocument);
                } catch (_) {}
              }
            } catch (_) {}
            return docs;
          }
          function tryDoc(doc) {
            var inputs = Array.prototype.slice.call(doc.querySelectorAll('input')).filter(function(el) {
              var t = (el.type || 'text').toLowerCase();
              if (t !== 'text' && t !== 'tel' && t !== 'number' && t !== 'password' && t !== '') return false;
              return isVis(el) && !isForbidden(el);
            });
            if (!inputs.length) return '';

            // 1. Check split 6-box OTP inputs (6 adjacent maxlength=1 inputs)
            var singleBoxes = inputs.filter(function(el) {
              return String(el.getAttribute('maxlength') || '') === '1';
            });
            if (singleBoxes.length === 6 && code.length === 6) {
              for (var k = 0; k < 6; k++) setVal(singleBoxes[k], code.charAt(k));
              return 'filled_split';
            }

            // 2. Score each visible candidate input for GST EVC / OTP cues
            var best = null;
            var bestScore = 0;
            for (var i = 0; i < inputs.length; i++) {
              var el = inputs[i];
              var score = 0;
              var meta = ((el.id || '') + ' ' + (el.name || '') + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('ng-model') || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.className || '')).toLowerCase();
              if (meta.indexOf('otp') >= 0) score += 60;
              if (meta.indexOf('evc') >= 0) score += 55;
              if (meta.indexOf('verification') >= 0 || meta.indexOf('one time') >= 0 || meta.indexOf('enter code') >= 0) score += 45;
              if (String(el.getAttribute('maxlength') || '') === '6') score += 20;

              // Check surrounding modal / container text for GST EVC / OTP context
              var box = el.closest && el.closest('.modal, [role="dialog"], form, .panel, .card, .form-group');
              var ctxText = box ? String(box.innerText || '').toLowerCase() : '';
              if (ctxText.indexOf('electronic verification') >= 0 || ctxText.indexOf('enter otp') >= 0 || ctxText.indexOf('validate otp') >= 0 || ctxText.indexOf('one time password') >= 0 || ctxText.indexOf('evc') >= 0) {
                score += 35;
              }
              if (el.closest && el.closest('.modal.in, .modal.show, [role="dialog"]')) score += 15;
              if (doc.activeElement === el && score > 0) score += 10;

              if (score > bestScore) {
                bestScore = score;
                best = el;
              }
            }
            if (best && bestScore >= 45) {
              setVal(best, code);
              return 'filled';
            }
            return '';
          }

          var docs = collectDocs(document);
          for (var d = 0; d < docs.length; d++) {
            var res = tryDoc(docs[d]);
            if (res) return res;
          }
          return 'not_found';
        })();
        """
    }

    private func showOtpBanner(text: String, bgColor: UIColor, showFillButton: Bool) {
        otpBannerLabel?.text = text
        otpBannerView?.backgroundColor = bgColor
        otpBannerFillBtn?.isHidden = !showFillButton
        otpBannerHeightConstraint?.constant = 40
        UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() }
    }

    @objc private func hideOtpBanner() {
        otpWatchWork?.cancel()
        otpBannerHeightConstraint?.constant = 0
        UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() }
    }

    @objc private func otpBannerFillTapped() {
        guard let entry = latestBannerOtp ?? GstOtpStore.shared.latestFreshOtp else { return }
        fillOtpInPortal(entry, isAuto: false, remainingWatchTicks: 0)
    }

    @objc private func otpBannerCopyTapped() {
        guard let entry = latestBannerOtp ?? GstOtpStore.shared.latestFreshOtp else { return }
        UIPasteboard.general.string = entry.otp
        otpBannerCopyBtn?.setTitle("Copied ✓", for: .normal)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [weak self] in
            self?.otpBannerCopyBtn?.setTitle("Copy", for: .normal)
        }
    }
}
