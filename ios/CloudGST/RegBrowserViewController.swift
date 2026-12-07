import UIKit
import WebKit

/// Lightweight in-app browser for reg.gst.gov.in (naya GST registration).
/// KHUD-KI DEFAULTS: "I am a" -> Taxpayer, State -> Uttar Pradesh, Email -> pre-filled
/// (user chahe to clear karke apni values bhar sakta hai — script sirf khali fields
/// hi bharati hai, dobara overwrite nahi karti).
/// Koi login nahi chahiye; gst.gov.in host hi allow hai andar, baaki links system browser me.
final class RegBrowserViewController: UIViewController, WKNavigationDelegate {

    static let regURL = URL(string: "https://reg.gst.gov.in/registration/")!

    private let topBar = UIView()
    private let webView: WKWebView

    init() {
        let cfg = WKWebViewConfiguration()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.websiteDataStore = .nonPersistent()
        // Auto-fill defaults (JS single source of truth: app bundle ke app/js/reg-autofill.js)
        if let js = Self.loadAutofillJS() {
            cfg.userContentController.addUserScript(
                WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
        }
        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.allowsBackForwardNavigationGestures = true
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        webView.navigationDelegate = self
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private static func loadAutofillJS() -> String? {
        guard let path = Bundle.main.path(forResource: "reg-autofill", ofType: "js", inDirectory: "app/js"),
              let js = try? String(contentsOfFile: path, encoding: .utf8),
              !js.isEmpty else { return nil }
        return js
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        // ---- top bar (dark navy, matching app shells) ----
        topBar.translatesAutoresizingMaskIntoConstraints = false
        topBar.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x26 / 255.0, blue: 0x5C / 255.0, alpha: 1)
        view.addSubview(topBar)

        let title = UILabel()
        title.translatesAutoresizingMaskIntoConstraints = false
        title.text = "📝 New GST Registration"
        title.textColor = .white
        title.font = .systemFont(ofSize: 15, weight: .bold)
        title.numberOfLines = 1
        title.adjustsFontSizeToFitWidth = true
        title.minimumScaleFactor = 0.7
        topBar.addSubview(title)

        let closeBtn = UIButton(type: .system)
        closeBtn.translatesAutoresizingMaskIntoConstraints = false
        closeBtn.setTitle("✕", for: .normal)
        closeBtn.setTitleColor(.white, for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 17, weight: .bold)
        closeBtn.accessibilityLabel = "Close"
        closeBtn.backgroundColor = UIColor(red: 0x33 / 255.0, green: 0x41 / 255.0, blue: 0x55 / 255.0, alpha: 1)
        closeBtn.layer.cornerRadius = 8
        closeBtn.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        topBar.addSubview(closeBtn)

        view.addSubview(webView)

        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            topBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            topBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            topBar.heightAnchor.constraint(equalToConstant: 52),

            title.leadingAnchor.constraint(equalTo: topBar.leadingAnchor, constant: 14),
            title.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),

            closeBtn.trailingAnchor.constraint(equalTo: topBar.trailingAnchor, constant: -8),
            closeBtn.centerYAnchor.constraint(equalTo: topBar.centerYAnchor),
            closeBtn.widthAnchor.constraint(equalToConstant: 40),
            closeBtn.heightAnchor.constraint(equalToConstant: 36),

            title.trailingAnchor.constraint(equalTo: closeBtn.leadingAnchor, constant: -10),

            webView.topAnchor.constraint(equalTo: topBar.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        webView.load(URLRequest(url: Self.regURL))
    }

    @objc private func closeTapped() {
        dismiss(animated: true)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let scheme = (url.scheme ?? "").lowercased()
        let host = (url.host ?? "").lowercased()
        let isGst = host == "gst.gov.in" || host.hasSuffix(".gst.gov.in")
        if scheme == "https" || scheme == "http" {
            if isGst {
                decisionHandler(.allow)
            } else {
                // GST page se bahar ke links system browser (Safari) me hi khulenge
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            }
            return
        }
        // tel: / mailto: / blob: / about: / data: / file: — app ke andar hi allow
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // SPA step changes par bhi inject (script idempotent hai)
        if let js = Self.loadAutofillJS() {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
