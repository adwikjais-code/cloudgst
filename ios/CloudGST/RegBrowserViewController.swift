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
final class RegBrowserViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, UIImagePickerControllerDelegate, UINavigationControllerDelegate {

    static let regURL = URL(string: "https://reg.gst.gov.in/registration/")!
    private static let scanStoreKey = "cgRegScanData"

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
            regScanSave: function (json) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'save', json: String(json || '') }); } catch (e) {} },
            regScanLoad: function () { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'load' }); } catch (e) {} },
            regScanClear: function () { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'clear' }); } catch (e) {} },
            regScanProcess: function (kind, b64) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'process', kind: String(kind || ''), b64: String(b64 || '') }); } catch (e) {} },
            regScanCamera: function (kind) { try { window.webkit.messageHandlers.regScanBridge.postMessage({ action: 'camera', kind: String(kind || '') }); } catch (e) {} }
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
        // handler -> controller -> self cycle break karke dismiss
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "regScanBridge")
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
        if let jsqr = Self.loadAppAsset("jsQR", subdirectory: "app/vendor") {
            webView.evaluateJavaScript(jsqr, completionHandler: nil)
        }
        if let scan = Self.loadAppAsset("reg-scan", subdirectory: "app/js") {
            webView.evaluateJavaScript(scan, completionHandler: nil)
        }
    }

    // MARK: - WKScriptMessageHandler (PAN/Aadhaar scanner bridge)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "regScanBridge", let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "toast":
            let text = (body["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { showToast(text) }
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

    private func presentCamera(kind: String) {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            deliverToPage("window.__cgRegScanCameraFallback && window.__cgRegScanCameraFallback(" + Self.jsString(kind) + ")")
            return
        }
        pendingCameraKind = kind == "aadhaar" ? "aadhaar" : "pan"
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.allowsEditing = false
        picker.delegate = self
        present(picker, animated: true)
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        let kind = pendingCameraKind
        if let image = info[.originalImage] as? UIImage {
            scanCGImage(kind: kind, image: image)
        } else {
            deliverProcess(kind: kind, qr: nil, text: "ERROR")
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        deliverToPage("window.__cgRegScanCameraCancelled && window.__cgRegScanCameraCancelled()")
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

    private func deliverToPage(_ js: String) {
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
    private func deliverProcess(kind: String, qr: String?, text: String?) {
        var obj: [String: Any] = [:]
        if let qr = qr, !qr.isEmpty { obj["qr"] = qr }
        if let text = text, !text.isEmpty { obj["text"] = text }
        let data = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
        let jsonString = String(data: data, encoding: .utf8) ?? "{}"
        deliverToPage("window.__cgRegScanProcessed && window.__cgRegScanProcessed(" + Self.jsString(kind) + "," + Self.jsString(jsonString) + ")")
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
    private func scanCGImage(kind: String, image: UIImage) {
        let normalized = Self.normalizeOrientation(image)
        guard let cgImage = normalized.cgImage else {
            deliverProcess(kind: kind, qr: nil, text: "ERROR")
            return
        }
        let enhanced = Self.enhanceForOCR(cgImage) ?? cgImage
        detectQR(in: cgImage) { qr in
            if let qr = qr {
                self.runDualOcr(kind: kind, original: cgImage, enhanced: enhanced, qr: qr)
                return
            }
            self.detectQR(in: enhanced) { qr2 in
                self.runDualOcr(kind: kind, original: cgImage, enhanced: enhanced, qr: qr2)
            }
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
    private static func normalizeOrientation(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up { return image }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }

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
        controls?.setValue(NSNumber(value: 1.65), forKey: kCIInputContrastKey)
        controls?.setValue(NSNumber(value: 0.03), forKey: kCIInputBrightnessKey)
        var out = controls?.outputImage ?? scaled
        if let sharpen = CIFilter(name: "CISharpenLuminance") {
            sharpen.setValue(out, forKey: kCIInputImageKey)
            sharpen.setValue(NSNumber(value: 0.5), forKey: kCIInputSharpnessKey)
            out = sharpen.outputImage ?? out
        }
        let ctx = CIContext(options: nil)
        return ctx.createCGImage(out, from: out.extent)
    }

    // Original + enhanced dono pe OCR — jo zyada signal (PAN/DOB/naam words) de, wahi deliver karo.
    // qr bhi diya ho to {qr, bestText} dono deliver karo (page merge karta hai)
    private func runDualOcr(kind: String, original: CGImage, enhanced: CGImage, qr: String? = nil) {
        let lock = NSLock()
        var results: [String?] = [nil, nil]
        var doneCount = 0
        let finish = {
            lock.lock()
            doneCount += 1
            let count = doneCount
            let snapshot = results
            lock.unlock()
            guard count == 2 else { return }
            let t0 = snapshot[0] ?? "ERROR"
            let t1 = snapshot[1] ?? "ERROR"
            let best: String? = {
                let s0 = Self.ocrSignalScore(t0), s1 = Self.ocrSignalScore(t1)
                let b = s1 > s0 ? t1 : t0
                return (b == "ERROR") ? nil : b
            }()
            if let qr = qr {
                self.deliverProcess(kind: kind, qr: qr, text: best)
                return
            }
            self.deliverProcess(kind: kind, qr: nil, text: best ?? "ERROR")
        }
        recognizeText(cgImage: original) { text in
            lock.lock(); results[0] = text; lock.unlock(); finish()
        }
        recognizeText(cgImage: enhanced) { text in
            lock.lock(); results[1] = text; lock.unlock(); finish()
        }
    }

    private func recognizeText(cgImage: CGImage, completion: @escaping (String) -> Void) {
        let completionHandler: VNRequestCompletionHandler = { request, error in
            var text = "ERROR"
            if error == nil {
                let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
                let joined = observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
                if !joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    text = joined
                }
            }
            completion(text)
        }
        let request = VNRecognizeTextRequest(completionHandler: completionHandler)
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false   // ID-card text (naam/PAN/dates) dictionary-correction se garble hota hai
        request.recognitionLanguages = ["en-US", "hi-IN"]  // Hindi + English dono scripts padhne ke liye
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
    private static func ocrSignalScore(_ t: String) -> Int {
        if t == "ERROR" { return -1 }
        let range = NSRange(t.startIndex..., in: t)
        var score = 0
        if let re = try? NSRegularExpression(pattern: "[A-Za-z]{5}[0-9]{4}[A-Za-z]"),
           re.firstMatch(in: t, range: range) != nil { score += 6 }
        if let re = try? NSRegularExpression(pattern: "\\b\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{4}\\b") {
            score += min(re.numberOfMatches(in: t, range: range) * 3, 9)
        }
        if let re = try? NSRegularExpression(pattern: "[A-Za-z]{3,}") {
            score += min(re.numberOfMatches(in: t, range: range), 35)
        }
        return score
    }
}
