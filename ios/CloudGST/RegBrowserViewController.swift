import UIKit
import WebKit
import CoreImage
import Vision

/// Lightweight in-app browser for reg.gst.gov.in (naya GST registration).
/// KHUD-KI DEFAULTS: "I am a" -> Taxpayer, State -> Uttar Pradesh, Email -> pre-filled
/// (user chahe to clear karke apni values bhar sakta hai — script sirf khali fields
/// hi bharati hai, dobara overwrite nahi karti).
/// Koi login nahi chahiye; gst.gov.in host hi allow hai andar, baaki links system browser me.
/// PAN/Aadhaar scanner: data sirf device pe (UserDefaults), OCR iOS Vision se on-device.
final class RegBrowserViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIImagePickerControllerDelegate, UINavigationControllerDelegate {

    static let regURL = URL(string: "https://reg.gst.gov.in/registration/")!
    private static let scanStoreKey = "cgRegScanData"

    static func resetSavedScans() {
        UserDefaults.standard.removeObject(forKey: scanStoreKey)
    }

    weak var basketHost: MainViewController?
    private let topBar = UIView()
    private let webView: WKWebView
    /// Share inbox (WhatsApp) se aaye photos — page load ke baad panel me inject hote hain
    private var importFiles: [[String: String]]
    /// Workbench (pageNewRegMain) se Part A/B autofill payload — page load par inject hota hai
    private var pendingRegData: String?

    init(importFiles: [[String: String]] = [], pendingRegData: String? = nil) {
        self.importFiles = importFiles
        self.pendingRegData = pendingRegData
        let cfg = WKWebViewConfiguration()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.websiteDataStore = .nonPersistent()
        // Auto-fill defaults (JS single source of truth: app bundle ke app/js/reg-autofill.js)
        if let js = Self.loadAutofillJS() {
            cfg.userContentController.addUserScript(
                WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
        }
        if let jsqr = Self.loadAppAsset("jsQR", subdirectory: "app/vendor") {
            cfg.userContentController.addUserScript(
                WKUserScript(source: jsqr, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
        }
        if let scan = Self.loadAppAsset("reg-scan", subdirectory: "app/js") {
            cfg.userContentController.addUserScript(
                WKUserScript(source: scan, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            )
        }
        // CloudGSTNative shim — page context me window.CloudGSTNative.* bridge (iOS nonPersistent store ke saath bhi kaam karta hai)
        let shim = """
        (function(){
          if (window.CloudGSTNative) return;
          window.CloudGSTNative = {
            toast: function (m) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'toast', message: String(m || '') }); } catch (e) {} },
            regBasketSave: function (json) { window.webkit.messageHandlers.regScanBridge.postMessage({action:'basket',json:json}); },
            regScanSave: function (json) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'save', json: String(json || '') }); } catch (e) {} },
            regScanLoad: function () { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'load' }); } catch (e) {} },
            regScanClear: function () { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'clear' }); } catch (e) {} },
            regScanProcess: function (kind, b64) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'process', kind: String(kind || ''), b64: String(b64 || '') }); } catch (e) {} }
          };
        })();
        """
        cfg.userContentController.addUserScript(
            WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.allowsBackForwardNavigationGestures = true
        super.init(nibName: nil, bundle: nil)
        // self super.init ke baad hi available hai — bridge handler yahin register karo
        webView.configuration.userContentController.add(self, name: "regScanBridge")
        modalPresentationStyle = .fullScreen
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private static func loadAutofillJS() -> String? {
        guard let path = Bundle.main.path(forResource: "reg-autofill", ofType: "js", inDirectory: "app/js"),
              let js = try? String(contentsOfFile: path, encoding: .utf8),
              !js.isEmpty else { return nil }
        return js
    }

    private static func loadAppAsset(_ name: String, subdirectory: String) -> String? {
        guard let path = Bundle.main.path(forResource: name, ofType: "js", inDirectory: subdirectory),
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
        guard presentedViewController == nil, !isBeingDismissed else { return }
        let alert = UIAlertController(
            title: "GST रजिस्ट्रेशन बंद करें?",
            message: "बिना सेव की गई जानकारी हट सकती है।",
            preferredStyle: .alert
        )
        let keepEditing = UIAlertAction(title: "No · नहीं", style: .cancel)
        alert.addAction(keepEditing)
        alert.preferredAction = keepEditing
        alert.addAction(UIAlertAction(title: "Yes · हाँ", style: .destructive) { [weak self] _ in
            guard let self = self, let presenter = self.presentingViewController else { return }
            // Keep the live WebView and its scanner bridge intact until Yes.
            self.webView.configuration.userContentController.removeScriptMessageHandler(forName: "regScanBridge")
            presenter.dismiss(animated: true)
        })
        present(alert, animated: true)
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
        if let jsqr = Self.loadAppAsset("jsQR", subdirectory: "app/vendor") {
            webView.evaluateJavaScript(jsqr, completionHandler: nil)
        }
        if let scan = Self.loadAppAsset("reg-scan", subdirectory: "app/js") {
            webView.evaluateJavaScript(scan, completionHandler: nil)
        }
        flushRegImports(webView)
        flushRegData(webView)
    }

    /// Workbench se aaya Part A/B autofill data — portal page ke fill engine ko do
    func applyRegData(_ json: String) {
        let js = "window.__cgRegApplyRegDataRaw&&window.__cgRegApplyRegDataRaw(\(jsQuote(json)));"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func flushRegData(_ webView: WKWebView) {
        guard let json = pendingRegData, !json.isEmpty else { return }
        pendingRegData = nil
        applyRegData(json)
    }

    /// Share-inbox se aaye photos panel ke "📥 Shared Photos" box me inject karta hai
    /// (bade base64 payloads 200k chunks me — main app ke share-push pattern jaisa)
    func appendDocuments(_ files: [[String: String]]) {
        importFiles.append(contentsOf: files)
        if !webView.isLoading { flushRegImports(webView) }
    }

    private func flushRegImports(_ webView: WKWebView) {
        guard !importFiles.isEmpty, webView.url?.scheme == "https", webView.url?.host == "reg.gst.gov.in" else { return }
        let files = importFiles
        importFiles.removeAll()
        let chunkSize = 200_000
        for f in files {
            let name = f["name"] ?? "document"
            let mime = f["mime"] ?? ""
            let b64 = f["b64"] ?? ""
            guard !b64.isEmpty else { continue }
            webView.evaluateJavaScript("window.__cgRegShareTmp='';", completionHandler: nil)
            var off = b64.startIndex
            while off < b64.endIndex {
                let end = b64.index(off, offsetBy: chunkSize, limitedBy: b64.endIndex) ?? b64.endIndex
                let chunk = String(b64[off..<end])
                webView.evaluateJavaScript("window.__cgRegShareTmp+=\(jsQuote(chunk));", completionHandler: nil)
                off = end
            }
            webView.evaluateJavaScript("window.__cgRegShareImport&&window.__cgRegShareImport(\(jsQuote(name)),\(jsQuote(mime)),window.__cgRegShareTmp||'');window.__cgRegShareTmp='';", completionHandler: nil)
        }
    }

    private func jsQuote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
              let arr = String(data: data, encoding: .utf8),
              arr.count >= 2 else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }

    // MARK: - WKUIDelegate JS dialogs (reg.gst.gov.in ke alert / confirm / prompt)

    // Pehle `uiDelegate` set hi nahi tha, isliye registration form ke validation alerts
    // (galat PAN/OTP/mobile etc.) bina dikhaye dismiss ho jate the aur `confirm()` hamesha
    // false return karta tha — user ko lagega button kaam nahi kar raha.

    private func dialogTopPresenter() -> UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        return top
    }

    private func presentRegDialog(_ ac: UIAlertController, onFailure: @escaping () -> Void) {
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
        let ac = UIAlertController(title: "GST Registration", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presentRegDialog(ac) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let ac = UIAlertController(title: "GST Registration", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presentRegDialog(ac) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let ac = UIAlertController(title: "GST Registration", message: prompt, preferredStyle: .alert)
        ac.addTextField { $0.text = defaultText }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(ac.textFields?.first?.text) })
        presentRegDialog(ac) { completionHandler(nil) }
    }

    // MARK: - WKScriptMessageHandler (PAN/Aadhaar scanner bridge)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "regScanBridge", let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "toast":
            let text = (body["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { showToast(text) }
        case "basket":
            guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "reg.gst.gov.in",
                  let json = body["json"] as? String else { return }
            basketHost?.receiveBasket(json)
        case "save":
            UserDefaults.standard.set((body["json"] as? String ?? ""), forKey: Self.scanStoreKey)
        case "clear":
            UserDefaults.standard.removeObject(forKey: Self.scanStoreKey)
        case "load":
            let json = UserDefaults.standard.string(forKey: Self.scanStoreKey) ?? ""
            deliverToPage("window.__cgRegScanLoaded && window.__cgRegScanLoaded(" + Self.jsString(json) + ")")
        case "process":
            let kind = (body["kind"] as? String ?? "").isEmpty ? "pan" : (body["kind"] as? String ?? "pan")
            let b64 = body["b64"] as? String ?? ""
            processImage(kind: kind, base64: b64)
        case "camera":
            let kind = (body["kind"] as? String ?? "").isEmpty ? "pan" : (body["kind"] as? String ?? "pan")
            presentCamera(kind: kind)
        default:
            break
        }
    }

    // MARK: - Native camera (PAN/Aadhaar photo seedha camera se)

    private var pendingCameraKind: String = "pan"
    // aadhaar_dual: FRONT shot ke turant baad BACK camera khud khulta hai (JS round-trip ka wait nahi)
    private var dualCameraStage: Int = 0        // 0 = normal, 1 = front intezaar, 2 = back intezaar
    private var dualFrontImage: UIImage? = nil

    private func presentCamera(kind: String, attempt: Int = 0) {
        // Camera scan sirf Android APK me hai — iOS par sirf file/gallery upload vikalp hai (user instruction)
        let normalized = (kind == "pan") ? "pan" : "aadhaar"
        if normalized == "aadhaar" {
            dualCameraStage = 0
            dualFrontImage = nil
        }
        deliverToPage("window.__cgRegScanCameraFallback && window.__cgRegScanCameraFallback(" + Self.jsString(normalized) + ")")
    }

    private func processCapturedImage(kind: String, image: UIImage?) {
        if kind == "aadhaar_dual" {
            handleDualCapture(image: image)
            return
        }
        if let image = image {
            scanCGImage(kind: kind, image: image)
        } else {
            deliverProcess(kind: kind, qr: nil, text: "ERROR")
        }
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        let kind = pendingCameraKind
        picker.dismiss(animated: true) { [weak self] in
            self?.processCapturedImage(kind: kind, image: info[.originalImage] as? UIImage)
        }
    }

    private func handleDualCapture(image: UIImage?) {
        guard let image = image else { handleDualCancel(); return }
        if dualCameraStage <= 1 {
            dualFrontImage = image
            dualCameraStage = 2
            // BACK ka camera turant dobara khulega — back-to-back capture
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                self?.presentCamera(kind: "aadhaar_dual")
            }
            return
        }
        let front = dualFrontImage
        dualCameraStage = 0
        dualFrontImage = nil
        guard let front = front else {
            scanCGImage(kind: "aadhaar", image: image)
            return
        }
        // Front pehle process hoke deliver ho, phir back — JS dono ko side hint ke saath merge karega
        scanCGImage(kind: "aadhaar", image: front, side: "front") { [weak self] in
            self?.scanCGImage(kind: "aadhaar", image: image, side: "back")
        }
    }

    private func handleDualCancel() {
        if dualCameraStage == 2, let front = dualFrontImage {
            // Back shot cancel — front process karo, phir cancel batao (JS front-only merge karega)
            dualCameraStage = 0
            dualFrontImage = nil
            scanCGImage(kind: "aadhaar", image: front, side: "front") { [weak self] in
                self?.deliverToPage("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()")
            }
            return
        }
        dualCameraStage = 0
        dualFrontImage = nil
        deliverToPage("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()")
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true) { [weak self] in
            self?.handleDualCancel()
        }
    }

    private func showToast(_ text: String) {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        present(alert, animated: true) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { alert.dismiss(animated: true) }
        }
    }

    private static func jsString(_ s: String) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: [s], options: [.fragmentsAllowed]),
           var str = String(data: data, encoding: .utf8) {
            str.removeFirst() // [
            str.removeLast()  // ]
            return str
        }
        return "\"\""
    }

    private func deliverToPage(_ js: String, completion: (() -> Void)? = nil) {
        DispatchQueue.main.async { [weak self] in
            if let completion = completion {
                self?.webView.evaluateJavaScript(js) { _, _ in completion() }
            } else {
                self?.webView.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }
    private func deliverProcess(kind: String, qr: String?, text: String?, side: String? = nil, completion: (() -> Void)? = nil) {
        var obj: [String: Any] = [:]
        if let qr = qr, !qr.isEmpty { obj["qr"] = qr }
        if let text = text, !text.isEmpty { obj["text"] = text }
        if let side = side { obj["side"] = side }
        let data = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
        let jsonString = String(data: data, encoding: .utf8) ?? "{}"
        deliverToPage("window.__cgRegScanProcessed && window.__cgRegScanProcessed(" + Self.jsString(kind) + "," + Self.jsString(jsonString) + ")", completion: completion)
    }

    // On-device only: Vision framework, image kabhi device se bahar nahi jati
    private func processImage(kind: String, base64: String) {
        guard let data = Data(base64Encoded: base64, options: [.ignoreUnknownCharacters]),
              let image = UIImage(data: data) else {
            deliverProcess(kind: kind, qr: nil, text: "ERROR")
            return
        }
        scanCGImage(kind: kind, image: image)
    }

    /// Camera/gallery dono ke liye common pipeline: orientation fix -> QR(original) -> QR(enhanced) -> OCR(enhanced)
    private func scanCGImage(kind: String, image: UIImage, side: String? = nil, completion: (() -> Void)? = nil) {
        let normalized = Self.normalizeOrientation(image)
        guard let cgImage = normalized.cgImage else {
            deliverProcess(kind: kind, qr: nil, text: "ERROR", side: side, completion: completion)
            return
        }
        let enhanced = Self.enhanceForOCR(cgImage) ?? cgImage
        // Card ka rectangle detect karke OCR/QR ko card-filled frame bhi do (busy-background photos);
        // perspective-corrected card (de-skew) priority hai, axis-crop fallback.
        detectCardCGImage(in: cgImage) { axisCard in
            self.perspectiveCardCGImage(in: cgImage) { corrected in
                let card = corrected ?? axisCard
                var images: [CGImage] = [cgImage, enhanced]
                if let card = card {
                    images.append(card)
                    if let cardEnhanced = Self.enhanceForOCR(card) { images.append(cardEnhanced) }
                }
                self.detectQR(in: cgImage) { qr in
                    if let qr = qr { self.runOcrBatch(kind: kind, images: images, qr: qr, side: side, completion: completion); return }
                    self.detectQR(in: enhanced) { qr2 in
                        if let qr2 = qr2 { self.runOcrBatch(kind: kind, images: images, qr: qr2, side: side, completion: completion); return }
                        if let card = card {
                            self.detectQR(in: card) { qr3 in
                                if let qr3 = qr3 { self.runOcrBatch(kind: kind, images: images, qr: qr3, side: side, completion: completion); return }
                                if let cardEnhanced = Self.enhanceForOCR(card) {
                                    self.detectQR(in: cardEnhanced) { qr4 in
                                        self.runOcrBatch(kind: kind, images: images, qr: qr4, side: side, completion: completion)
                                    }
                                    return
                                }
                                self.runOcrBatch(kind: kind, images: images, qr: nil, side: side, completion: completion)
                            }
                            return
                        }
                        self.runOcrBatch(kind: kind, images: images, qr: nil, side: side, completion: completion)
                    }
                }
            }
        }
    }

    // Card rectangle -> TRUE perspective correction (de-skew). Angled photos me QR/OCR dono behtar hote hain.
    // Fail/absurd result pe nil (caller axis-crop ya full image pe gir jata hai).
    /// Card ka asli rectangle chuno — sabse bada + Aadhaar card ke aspect ratio (1.586) ke sabse kareeb.
    /// PEHLE `.first` observation li jati thi; camera frame me card ke PHOTO / QR / hologram ke bhi rectangle
    /// milte hain — agar photo ka crop utha liya jaye to us par OCR junk deta hai (naam "ARERA FAFERSZ YEGIA"
    /// jaisa, aur DOB/gender kuch nahi). Android me ye crop step hi nahi hai, isliye wahan ye bug nahi aata.
    private static func bestCardRect(_ obs: [VNRectangleObservation]) -> VNRectangleObservation? {
        guard !obs.isEmpty else { return nil }
        var best: VNRectangleObservation? = nil
        var bestScore = -Double.greatestFiniteMagnitude
        for o in obs {
            let bw = Double(o.boundingBox.width), bh = Double(o.boundingBox.height)
            let area = bw * bh
            if area < 0.15 { continue }                       // chhota crop (photo / QR / hologram) chhod do
            let longSide = max(bw, bh), shortSide = max(0.0001, min(bw, bh))
            let aspect = longSide / shortSide
            if aspect < 1.2 || aspect > 2.4 { continue }       // card jaisa hi shape
            let aspectPenalty = abs(aspect - 1.586)            // Aadhaar card ka asli ratio
            let score = area - aspectPenalty * 0.15
            if score > bestScore { bestScore = score; best = o }
        }
        return best
    }

    private func perspectiveCardCGImage(in cgImage: CGImage, completion: @escaping (CGImage?) -> Void) {
        let request = VNDetectRectanglesRequest { request, _ in
            let obs = (request.results as? [VNRectangleObservation]) ?? []
            guard let rect = Self.bestCardRect(obs) else { completion(nil); return }
            let w = CGFloat(cgImage.width), h = CGFloat(cgImage.height)
            guard w > 0, h > 0 else { completion(nil); return }
            let tl = CGPoint(x: rect.topLeft.x * w, y: rect.topLeft.y * h)
            let tr = CGPoint(x: rect.topRight.x * w, y: rect.topRight.y * h)
            let br = CGPoint(x: rect.bottomRight.x * w, y: rect.bottomRight.y * h)
            let bl = CGPoint(x: rect.bottomLeft.x * w, y: rect.bottomLeft.y * h)
            guard let filter = CIFilter(name: "CIPerspectiveCorrection") else { completion(nil); return }
            filter.setValue(CIImage(cgImage: cgImage), forKey: kCIInputImageKey)
            filter.setValue(CIVector(cgPoint: tl), forKey: "inputTopLeft")
            filter.setValue(CIVector(cgPoint: tr), forKey: "inputTopRight")
            filter.setValue(CIVector(cgPoint: br), forKey: "inputBottomRight")
            filter.setValue(CIVector(cgPoint: bl), forKey: "inputBottomLeft")
            guard let out = filter.outputImage else { completion(nil); return }
            let ext = out.extent
            let ratio = max(ext.width, ext.height) / max(1, min(ext.width, ext.height))
            guard ratio.isFinite, ratio >= 1.1, ratio <= 2.6,
                  ext.width * ext.height > CGFloat(cgImage.width * cgImage.height) * 0.12 else { completion(nil); return }
            var scaled = out
            let maxDim = max(ext.width, ext.height)
            if maxDim < 1600 {
                let f = min(3, 1600 / maxDim)
                scaled = out.transformed(by: CGAffineTransform(scaleX: f, y: f))
            }
            completion(Self.sharedCIContext.createCGImage(scaled, from: scaled.extent))
        }
        request.maximumObservations = 4          // card + photo + QR/hologram sab detect hote hain — best chunna zaroori
        request.minimumConfidence = 0.5
        request.minimumSize = 0.2
        request.minimumAspectRatio = 0.4
        request.maximumAspectRatio = 2.6
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        DispatchQueue.global(qos: .userInitiated).async {
            do { try handler.perform([request]) } catch { completion(nil) }
        }
    }

    // Card rectangle detect — fail hone pe nil (caller full-image pe gir jata hai)
    private func detectCardCGImage(in cgImage: CGImage, completion: @escaping (CGImage?) -> Void) {
        let request = VNDetectRectanglesRequest { request, _ in
            let obs = (request.results as? [VNRectangleObservation]) ?? []
            guard let rect = Self.bestCardRect(obs) else {
                completion(nil); return
            }
            let w = CGFloat(cgImage.width), h = CGFloat(cgImage.height)
            let box = rect.boundingBox
            var x = box.origin.x * w
            var y = (1.0 - box.origin.y - box.size.height) * h
            var rw = box.size.width * w
            var rh = box.size.height * h
            let pad = 0.05 * max(rw, rh)
            x = max(0, x - pad); y = max(0, y - pad)
            rw = min(w - x, rw + 2 * pad); rh = min(h - y, rh + 2 * pad)
            guard rw >= 120 && rh >= 80 else { completion(nil); return }
            completion(cgImage.cropping(to: CGRect(x: x, y: y, width: rw, height: rh)))
        }
        request.maximumObservations = 4
        request.minimumConfidence = 0.5
        request.minimumSize = 0.25
        request.minimumAspectRatio = 0.4
        request.maximumAspectRatio = 2.6
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        DispatchQueue.global(qos: .userInitiated).async {
            do { try handler.perform([request]) } catch { completion(nil) }
        }
    }

    private func detectQR(in cgImage: CGImage, completion: @escaping (String?) -> Void) {
        let qrRequest = VNDetectBarcodesRequest { request, _ in
            var qr: String? = nil
            if let observations = request.results as? [VNBarcodeObservation] {
                for obs in observations {
                    if obs.symbology == .qr, let payload = obs.payloadStringValue, !payload.isEmpty {
                        qr = payload
                        break
                    }
                }
                if qr == nil {
                    qr = observations.compactMap { $0.payloadStringValue }.first { !$0.isEmpty }
                }
            }
            completion(qr)
        }
        qrRequest.symbologies = [.qr]
        let qrHandler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try qrHandler.perform([qrRequest])
            } catch {
                completion(nil)
            }
        }
    }

    /// Gallery photos me aksar orientation metadata hota hai jo Vision use nahi karta — pixels rotate karke seedha karo
    /// Orientation seedha + bahut bade (12MP+) photo ko 3000px tak chhota (memory/OCR load kam; do shots back-to-back me crash/slow na ho)
    private static func normalizeOrientation(_ image: UIImage) -> UIImage {
        let maxDim = max(image.size.width, image.size.height)
        let cap: CGFloat = 3000
        let scale: CGFloat = maxDim > cap ? cap / maxDim : 1
        if image.imageOrientation == .up && scale == 1 { return image }
        let target = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: target, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }

    private static let sharedCIContext = CIContext(options: nil)

    /// QR/OCR ke liye enhance: grayscale + contrast + upscale (chhoti/blur photos fail hoti thin)
    private static func enhanceForOCR(_ cgImage: CGImage) -> CGImage? {
        let ci = CIImage(cgImage: cgImage)
        let maxDim = max(ci.extent.width, ci.extent.height)
        var scale: CGFloat = 1
        if maxDim < 1800 { scale = min(3, 1800 / maxDim) }
        else if maxDim > 3000 { scale = 3000 / maxDim }
        let scaled = scale == 1 ? ci : ci.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let controls = CIFilter(name: "CIColorControls")
        controls?.setValue(scaled, forKey: kCIInputImageKey)
        controls?.setValue(NSNumber(value: 0.0), forKey: kCIInputSaturationKey)
        controls?.setValue(NSNumber(value: 1.4), forKey: kCIInputContrastKey)
        controls?.setValue(NSNumber(value: 0.02), forKey: kCIInputBrightnessKey)
        let out = controls?.outputImage ?? scaled
        return sharedCIContext.createCGImage(out, from: out.extent)
    }

    // Multiple OCR passes (original/enhanced/card-crop) — jo zyada signal (PAN/DOB/naam words) de, wahi deliver karo.
    // Har candidate ka ek usesLanguageCorrection=true twin bhi chalta hai — dictionary reading se chhote Latin
    // lines (naam/address) sahi padhe jaate hain; best pass hamesha score jitta hua chuna jaata hai.
    // qr bhi diya ho to {qr, bestText} dono deliver karo (page merge karta hai)
    private func runOcrBatch(kind: String, images: [CGImage], qr: String? = nil, side: String? = nil, completion: (() -> Void)? = nil) {
        var jobs: [(CGImage, Bool)] = images.map { ($0, false) }
        jobs.append((images[0], true))
        if images.count > 1 { jobs.append((images[1], true)) }
        let total = jobs.count
        guard total > 0 else { deliverProcess(kind: kind, qr: qr, text: nil, side: side, completion: completion); return }
        let lock = NSLock()
        var results = [String?](repeating: nil, count: total)
        var doneCount = 0
        let finish = {
            lock.lock()
            doneCount += 1
            let count = doneCount
            let snapshot = results
            lock.unlock()
            guard count == total else { return }
            var bestScore = Int.min
            var best: String? = nil
            for t in snapshot {
                let tt = t ?? "ERROR"
                let sc = Self.ocrSignalScore(tt, kind: kind)
                if sc > bestScore { bestScore = sc; best = (tt == "ERROR") ? nil : tt }
            }
            if let qr = qr {
                self.deliverProcess(kind: kind, qr: qr, text: best, side: side, completion: completion)
                return
            }
            self.deliverProcess(kind: kind, qr: nil, text: best ?? "ERROR", side: side, completion: completion)
        }
        for (i, job) in jobs.enumerated() {
            recognizeText(cgImage: job.0, correction: job.1) { text in
                lock.lock(); results[i] = text; lock.unlock(); finish()
            }
        }
    }

    private func recognizeText(cgImage: CGImage, correction: Bool = false, completion: @escaping (String) -> Void) {
        let completionHandler: VNRequestCompletionHandler = { request, error in
            var text = "ERROR"
            if error == nil {
                let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
                // Reading order pakka karo (Vision ka array order guaranteed nahi hota): upar se neeche,
                // phir left se right. Isse "DOB line ke turant upar" wala naam rule bhi bharosemand rehta hai.
                let ordered = observations.sorted { a, b in
                    let ay = a.boundingBox.midY, by = b.boundingBox.midY
                    if abs(ay - by) > 0.012 { return ay > by }      // Vision origin bottom-left -> bada y = upar
                    return a.boundingBox.minX < b.boundingBox.minX
                }
                let joined = ordered.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
                if !joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    text = joined
                }
            }
            completion(text)
        }
        let request = VNRecognizeTextRequest(completionHandler: completionHandler)
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = correction   // false = raw tokens (naam/PAN safe); true = dictionary read (de-jumbled English lines)
        // Hindi + English; lekin sirf wahi languages jo is iOS version par supported hain (unsupported hone par poora OCR ERROR ho sakta tha)
        var langs = ["en-US", "hi-IN"]
        if #available(iOS 15.0, *), let supported = try? request.supportedRecognitionLanguages() {
            let filtered = langs.filter { supported.contains($0) }
            langs = filtered.isEmpty ? ["en-US"] : filtered
        }
        request.recognitionLanguages = langs
        request.minimumTextHeight = 0.008        // chhoti Aadhaar card text bhi pakdo (default 1/32 se kaafi chhota)
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try handler.perform([request])
            } catch {
                completion("ERROR")
            }
        }
    }

    /// PAN/DOB/naam signal — kaunsa OCR pass behtar hai decide karne ke liye
    private static func ocrSignalScore(_ t: String, kind: String) -> Int {
        if t == "ERROR" { return -1 }
        let range = NSRange(t.startIndex..., in: t)
        var score = 0
        if let re = try? NSRegularExpression(pattern: "[A-Za-z]{5}[0-9]{4}[A-Za-z]"),
           re.firstMatch(in: t, range: range) != nil { score += (kind == "pan" ? 20 : 6) }   // PAN scan me sahi PAN wala pass hamesha jeete
        if let re = try? NSRegularExpression(pattern: "\\b\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{4}\\b") {
            score += min(re.numberOfMatches(in: t, range: range) * 3, 9)
        }
        if let re = try? NSRegularExpression(pattern: "[A-Za-z]{3,}") {
            let latinWords = min(re.numberOfMatches(in: t, range: range), 35)
            // Aadhaar par Hindi lines kabhi Latin gibberish me padhi jati hain — us pass me "latin words"
            // zyada hote hain aur wo jeet jata tha (naam ARERA / FAFERSZ YEGIA jaisa aa jata tha).
            // Isliye Aadhaar me latin-word score cap chhota hai; asli signal Devanagari + DOB/gender hai.
            score += kind == "pan" ? latinWords : min(latinWords, 22)
        }
        if kind == "pan" { return score }    // PAN scoring pehle jaisi — neeche ke Aadhaar signals sirf Aadhaar ke liye
        // Aadhaar signals: 12-digit number (XXXX XXXX XXXX), Devanagari text, front/back keywords
        if let re = try? NSRegularExpression(pattern: "(?<!\\d)\\d{4}\\s?\\d{4}\\s?\\d{4}(?!\\d)"),
           re.firstMatch(in: t, range: range) != nil { score += 10 }
        if let re = try? NSRegularExpression(pattern: "[\\u0900-\\u097F]"),
           re.firstMatch(in: t, range: range) != nil { score += 12 }     // Devanagari = asli Hindi text (gibberish-Latin pass se jeetna)
        if let re = try? NSRegularExpression(pattern: "(?i)\\b(DOB|MALE|FEMALE|ADDRESS|UIDAI|AADHAAR|GOVERNMENT\\s+OF\\s+INDIA|पता|जन्म|पुरुष|महिला)\\b") {
            score += min(re.numberOfMatches(in: t, range: range) * 5, 20)
        }
        return score
    }
}
