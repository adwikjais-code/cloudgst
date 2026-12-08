import UIKit
import AVFoundation
import Vision

/// ATM-jaisa auto-capture: card frame me aate hi (QR ya card-rectangle detect hote hi) photo khud
/// le jaata hai, phir existing pipeline chalti hai (QR -> OCR -> autofill) aur camera khud band ho jata hai.
/// Neeche safed shutter button hamesha manual capture ke liye maujood hai.
final class AutoCaptureCameraViewController: UIViewController, AVCapturePhotoCaptureDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {

    private let kind: String
    private let onCapture: (UIImage?) -> Void
    private let onClose: () -> Void

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "cg.autocapture.session")
    private let analysisQueue = DispatchQueue(label: "cg.autocapture.analysis")

    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var photoOutput: AVCapturePhotoOutput?
    private var sessionConfigured = false

    private var detectionCount = 0
    private var capturing = false
    private var lastAnalysis = Date.distantPast

    private let hintLabel = UILabel()
    private let statusLabel = UILabel()

    init(kind: String, onCapture: @escaping (UIImage?) -> Void, onClose: @escaping () -> Void) {
        self.kind = kind
        self.onCapture = onCapture
        self.onClose = onClose
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) not supported")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        buildUI()
        configureAndStart()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        capturing = true
        sessionQueue.async { [weak self] in self?.session.stopRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    // MARK: - UI

    private func makePill(_ text: String, fontSize: CGFloat = 13, bold: Bool = true) -> UILabel {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.numberOfLines = 2
        label.textAlignment = .center
        label.textColor = .white
        label.font = .systemFont(ofSize: fontSize, weight: bold ? .bold : .medium)
        label.backgroundColor = UIColor(white: 0, alpha: 0.62)
        label.layer.cornerRadius = 14
        label.layer.masksToBounds = true
        label.text = text
        return label
    }

    private func buildUI() {
        let isPan = (kind == "pan")
        let hintText = isPan
            ? "PAN card ko frame me rakhein — scan auto hoga"
            : "Aadhaar card ko frame me rakhein — scan auto hoga"

        let hint = makePill(hintText + "\n(ya neeche button se capture karein)")
        hint.layer.cornerRadius = 12
        hint.textAlignment = .center

        let closeButton = UIButton(type: .system)
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.setTitle("✕", for: .normal)
        closeButton.setTitleColor(.white, for: .normal)
        closeButton.backgroundColor = UIColor(white: 0, alpha: 0.62)
        closeButton.layer.cornerRadius = 18
        closeButton.titleLabel?.font = .systemFont(ofSize: 17, weight: .bold)
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)

        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.numberOfLines = 1
        statusLabel.textAlignment = .center
        statusLabel.textColor = UIColor.white.withAlphaComponent(0.92)
        statusLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        statusLabel.text = "Card frame ke andar laayein"

        let shutter = UIButton(type: .system)
        shutter.translatesAutoresizingMaskIntoConstraints = false
        shutter.backgroundColor = .white
        shutter.layer.cornerRadius = 38
        shutter.layer.borderWidth = 5
        shutter.layer.borderColor = UIColor(white: 0.75, alpha: 1).cgColor
        shutter.accessibilityLabel = "Photo lo"
        shutter.addTarget(self, action: #selector(shutterTapped), for: .touchUpInside)

        [hint, closeButton, statusLabel, shutter].forEach { view.addSubview($0) }

        NSLayoutConstraint.activate([
            hint.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 14),
            hint.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 54),
            hint.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -54),
            hint.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),

            closeButton.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            closeButton.centerYAnchor.constraint(equalTo: hint.centerYAnchor),
            closeButton.widthAnchor.constraint(equalToConstant: 36),
            closeButton.heightAnchor.constraint(equalToConstant: 36),

            statusLabel.bottomAnchor.constraint(equalTo: shutter.topAnchor, constant: -16),
            statusLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            statusLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),

            shutter.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -26),
            shutter.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            shutter.widthAnchor.constraint(equalToConstant: 76),
            shutter.heightAnchor.constraint(equalToConstant: 76),
        ])

        hint.layoutMargins = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
    }

    // MARK: - Session

    private func configureAndStart() {
        session.beginConfiguration()
        session.sessionPreset = .photo

        var inputOK = false
        if let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(for: .video) {
            do {
                let input = try AVCaptureDeviceInput(device: device)
                if session.canAddInput(input) {
                    session.addInput(input)
                    inputOK = true
                }
            } catch {
                inputOK = false
            }
        }

        let photo = AVCapturePhotoOutput()
        if session.canAddOutput(photo) {
            session.addOutput(photo)
            photoOutput = photo
        }

        let video = AVCaptureVideoDataOutput()
        video.alwaysDiscardsLateVideoFrames = true
        video.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        video.setSampleBufferDelegate(self, queue: analysisQueue)
        if session.canAddOutput(video) {
            session.addOutput(video)
        }
        session.commitConfiguration()

        guard inputOK else {
            statusLabel.text = "Camera nahi khula — band ho raha hai"
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in self?.failClose() }
            return
        }

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.videoGravity = .resizeAspectFill
        previewLayer = preview
        view.layer.insertSublayer(preview, at: 0)
        preview.frame = view.bounds

        sessionConfigured = true
        sessionQueue.async { [weak self] in self?.session.startRunning() }
    }

    private func failClose() {
        capturing = true
        sessionQueue.async { [weak self] in self?.session.stopRunning() }
        dismiss(animated: true) { [weak self] in self?.onClose() }
    }

    @objc private func closeTapped() {
        failClose()
    }

    @objc private func shutterTapped() {
        triggerCapture()
    }

    // MARK: - Auto-detection (QR / card rectangle)

    private func registerDetection(_ hit: Bool) {
        if capturing { return }
        if hit {
            detectionCount += 1
        } else if detectionCount > 0 {
            detectionCount -= 1
        }
        if detectionCount >= 2 {
            triggerCapture()
            return
        }
        statusLabel.text = detectionCount == 1 ? "Card detect ho raha hai… steady rakhein" : "Card frame ke andar laayein"
    }

    private func triggerCapture() {
        guard !capturing, let photoOutput = photoOutput else { return }
        capturing = true
        statusLabel.text = "Scan ho raha hai…"
        let settings = AVCapturePhotoSettings()
        photoOutput.capturePhoto(with: settings, delegate: self)
    }

    // MARK: - Delegates

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = Date()
        guard now.timeIntervalSince(lastAnalysis) > 0.22, !capturing else { return }
        lastAnalysis = now
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

        let barcodes = VNDetectBarcodesRequest()
        let rectangles = VNDetectRectanglesRequest()
        rectangles.minimumSize = 0.45
        rectangles.minimumConfidence = 0.6
        rectangles.maximumObservations = 1

        let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .right, options: [:])
        try? handler.perform([barcodes, rectangles])

        var hit = false
        if let barcodeResults = barcodes.results {
            // results ka element type iOS SDK ke hisaab se VNBarcodeObservation ya VNObservation hota hai —
            // dono cases me upcast valid hai
            for obs in barcodeResults.map({ $0 as VNObservation }) {
                guard let barcode = obs as? VNBarcodeObservation else { continue }
                if barcode.symbology == VNBarcodeSymbology.qr,
                   let payload = barcode.payloadStringValue, !payload.isEmpty { hit = true; break }
            }
        }
        if !hit, let rects = rectangles.results, !rects.isEmpty {
            hit = true
        }
        DispatchQueue.main.async { [weak self] in self?.registerDetection(hit) }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let image = photo.fileDataRepresentation().flatMap(UIImage.init(data:))
        sessionQueue.async { [weak self] in self?.session.stopRunning() }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.dismiss(animated: true) { self.onCapture(image) }
        }
    }
}
