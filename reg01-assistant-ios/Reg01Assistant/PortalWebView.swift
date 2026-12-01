import SwiftUI
import WebKit

final class PortalController: ObservableObject {
    @Published var currentUrlString: String = "https://reg.gst.gov.in/registration/"
    @Published var isLoading: Bool = false
    @Published var lastFillBanner: String?

    weak var webView: WKWebView?

    static let regHomeURL = URL(string: "https://reg.gst.gov.in/registration/")!

    func loadRegHome() {
        webView?.load(URLRequest(url: Self.regHomeURL))
    }

    func goBack() {
        if webView?.canGoBack == true { webView?.goBack() }
    }

    func reload() {
        webView?.reload()
    }

    func fill(draft: Reg01Draft, target: Reg01TargetTab) {
        guard let wv = webView else {
            lastFillBanner = "⚠️ Portal is still loading..."
            return
        }
        let js = Reg01AutoFillEngine.buildFillJS(draft: draft, target: target)
        wv.evaluateJavaScript(js) { [weak self] result, err in
            DispatchQueue.main.async {
                if let err = err {
                    self?.lastFillBanner = "⚠️ Fill error: \(err.localizedDescription)"
                    return
                }
                guard let str = result as? String,
                      let data = str.data(using: .utf8),
                      let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                    self?.lastFillBanner = "⚡ Fill script ran on page"
                    return
                }
                let tab = obj["tab"] as? String ?? target.rawValue
                let count = obj["count"] as? Int ?? 0
                let items = obj["filled"] as? [String] ?? []
                if count > 0 {
                    let preview = items.prefix(4).joined(separator: ", ")
                    self?.lastFillBanner = "✅ \(tab): Filled \(count) (\(preview))"
                } else {
                    self?.lastFillBanner = "ℹ️ \(tab): No matching inputs found on current page (open the tab first or pick exact tab from Tab ▾)"
                }
            }
        }
    }
}

struct PortalWebView: UIViewRepresentable {
    @ObservedObject var controller: PortalController

    func makeCoordinator() -> Coordinator {
        Coordinator(controller: controller)
    }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.allowsInlineMediaPlayback = true
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = true

        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = context.coordinator
        wv.uiDelegate = context.coordinator
        wv.allowsBackForwardNavigationGestures = true
        // Desktop-class Safari UA ensures GST Portal renders full REG-01 tables cleanly on iPad
        wv.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15"

        controller.webView = wv
        wv.load(URLRequest(url: PortalController.regHomeURL))
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if controller.webView !== uiView {
            controller.webView = uiView
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let controller: PortalController
        init(controller: PortalController) { self.controller = controller }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.controller.isLoading = true
                if let u = webView.url?.absoluteString {
                    self.controller.currentUrlString = u
                }
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.controller.isLoading = false
                if let u = webView.url?.absoluteString {
                    self.controller.currentUrlString = u
                }
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            DispatchQueue.main.async { self.controller.isLoading = false }
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
                webView.load(URLRequest(url: url))
            }
            return nil
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            DispatchQueue.main.async {
                self.controller.lastFillBanner = "🔔 Portal: \(message)"
                completionHandler()
            }
        }
    }
}
