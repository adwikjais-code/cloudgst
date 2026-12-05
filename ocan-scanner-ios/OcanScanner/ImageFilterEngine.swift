import UIKit
import CoreImage
import CoreImage.CIFilterBuiltins
import PDFKit
import Vision

enum ImageFilterEngine {
    private static let ciContext = CIContext(options: [.useSoftwareRenderer: false])

    /// Normalizes EXIF camera orientation into an upright CGImage.
    static func normalizeOrientation(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }

    static func downscaleIfHuge(_ image: UIImage, maxDimension: CGFloat) -> UIImage {
        let maxSide = max(image.size.width, image.size.height)
        guard maxSide > maxDimension, maxSide > 0 else { return image }
        let ratio = maxDimension / maxSide
        let newSize = CGSize(width: floor(image.size.width * ratio), height: floor(image.size.height * ratio))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: newSize, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: newSize))
        }
    }

    static func rotate(_ image: UIImage, degrees: Int) -> UIImage {
        let normDeg = ((degrees % 360) + 360) % 360
        if normDeg == 0 { return image }
        let radians = CGFloat(normDeg) * .pi / 180.0
        let swapped = (normDeg == 90 || normDeg == 270)
        let newSize = swapped ? CGSize(width: image.size.height, height: image.size.width) : image.size
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: newSize, format: format)
        return renderer.image { ctx in
            ctx.cgContext.translateBy(x: newSize.width / 2.0, y: newSize.height / 2.0)
            ctx.cgContext.rotate(by: radians)
            image.draw(in: CGRect(x: -image.size.width / 2.0, y: -image.size.height / 2.0, width: image.size.width, height: image.size.height))
        }
    }

    /// Applies selected document enhancement filter + brightness/contrast + rotation.
    static func processBasePage(rawImage: UIImage, page: ScanPage, maxPreviewDimension: CGFloat? = nil) -> UIImage {
        var working = normalizeOrientation(rawImage)
        if let maxDim = maxPreviewDimension {
            working = downscaleIfHuge(working, maxDimension: maxDim)
        }
        working = rotate(working, degrees: page.rotationDegrees)

        guard let ciInput = CIImage(image: working) else { return working }
        var output = ciInput

        switch page.filter {
        case .original:
            break
        case .magicColor:
            // Paper shadow lift + contrast boost + clean sharpness
            if let highlight = CIFilter(name: "CIHighlightShadowAdjust") {
                highlight.setValue(output, forKey: kCIInputImageKey)
                highlight.setValue(0.85, forKey: "inputHighlightAmount")
                highlight.setValue(0.35, forKey: "inputShadowAmount")
                if let res = highlight.outputImage { output = res }
            }
            if let cc = CIFilter(name: "CIColorControls") {
                cc.setValue(output, forKey: kCIInputImageKey)
                cc.setValue(1.18, forKey: kCIInputSaturationKey)
                cc.setValue(0.06, forKey: kCIInputBrightnessKey)
                cc.setValue(1.32, forKey: kCIInputContrastKey)
                if let res = cc.outputImage { output = res }
            }
            if let sharp = CIFilter(name: "CISharpenLuminance") {
                sharp.setValue(output, forKey: kCIInputImageKey)
                sharp.setValue(0.55, forKey: kCIInputSharpnessKey)
                if let res = sharp.outputImage { output = res }
            }
        case .blackWhite:
            if let mono = CIFilter(name: "CIColorControls") {
                mono.setValue(output, forKey: kCIInputImageKey)
                mono.setValue(0.0, forKey: kCIInputSaturationKey)
                mono.setValue(0.14, forKey: kCIInputBrightnessKey)
                mono.setValue(2.15, forKey: kCIInputContrastKey)
                if let res = mono.outputImage { output = res }
            }
            if let sharp = CIFilter(name: "CISharpenLuminance") {
                sharp.setValue(output, forKey: kCIInputImageKey)
                sharp.setValue(0.75, forKey: kCIInputSharpnessKey)
                if let res = sharp.outputImage { output = res }
            }
        case .grayscale:
            if let mono = CIFilter(name: "CIPhotoEffectMono") {
                mono.setValue(output, forKey: kCIInputImageKey)
                if let res = mono.outputImage { output = res }
            }
            if let cc = CIFilter(name: "CIColorControls") {
                cc.setValue(output, forKey: kCIInputImageKey)
                cc.setValue(0.04, forKey: kCIInputBrightnessKey)
                cc.setValue(1.18, forKey: kCIInputContrastKey)
                if let res = cc.outputImage { output = res }
            }
        case .vivid:
            if let cc = CIFilter(name: "CIColorControls") {
                cc.setValue(output, forKey: kCIInputImageKey)
                cc.setValue(1.35, forKey: kCIInputSaturationKey)
                cc.setValue(0.03, forKey: kCIInputBrightnessKey)
                cc.setValue(1.22, forKey: kCIInputContrastKey)
                if let res = cc.outputImage { output = res }
            }
        }

        // Apply user's manual Brightness & Contrast adjustments if changed
        if abs(page.brightness) > 0.005 || abs(page.contrast - 1.0) > 0.005 {
            if let cc = CIFilter(name: "CIColorControls") {
                cc.setValue(output, forKey: kCIInputImageKey)
                cc.setValue(page.brightness, forKey: kCIInputBrightnessKey)
                cc.setValue(page.contrast, forKey: kCIInputContrastKey)
                if let res = cc.outputImage { output = res }
            }
        }

        guard let cg = ciContext.createCGImage(output, from: output.extent) else { return working }
        return UIImage(cgImage: cg, scale: 1.0, orientation: .up)
    }

    /// Renders the complete page with Filter + ALL Placed Signatures + ALL Text Annotations baked cleanly at full resolution.
    static func renderCompositePage(rawImage: UIImage, page: ScanPage, store: OcanStore, maxDimension: CGFloat? = nil) -> UIImage {
        let base = processBasePage(rawImage: rawImage, page: page, maxPreviewDimension: maxDimension)
        if page.signatures.isEmpty && page.textAnnotations.isEmpty {
            return base
        }

        let size = base.size
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: size, format: format)

        return renderer.image { ctx in
            base.draw(in: CGRect(origin: .zero, size: size))

            // 1. Draw Signatures
            for sigPlace in page.signatures {
                guard let sigImg = store.loadSignatureImage(id: sigPlace.signatureId), sigImg.size.width > 0 else { continue }
                let targetW = size.width * CGFloat(sigPlace.widthRatio)
                let aspect = sigImg.size.height / sigImg.size.width
                let targetH = targetW * aspect
                let cx = size.width * CGFloat(sigPlace.x)
                let cy = size.height * CGFloat(sigPlace.y)

                ctx.cgContext.saveGState()
                ctx.cgContext.translateBy(x: cx, y: cy)
                ctx.cgContext.rotate(by: CGFloat(sigPlace.rotationDegrees) * .pi / 180.0)
                sigImg.draw(in: CGRect(x: -targetW / 2.0, y: -targetH / 2.0, width: targetW, height: targetH))
                ctx.cgContext.restoreGState()
            }

            // 2. Draw Text Annotations
            let scaleFactor = size.width / 1000.0
            for note in page.textAnnotations {
                let text = note.text.trimmingCharacters(in: .whitespacesAndNewlines)
                if text.isEmpty { continue }

                let scaledFontSize = max(10.0, CGFloat(note.fontSize) * scaleFactor)
                let font = note.isBold ? UIFont.boldSystemFont(ofSize: scaledFontSize) : UIFont.systemFont(ofSize: scaledFontSize)
                let pStyle = NSMutableParagraphStyle()
                pStyle.alignment = .center

                let attrs: [NSAttributedString.Key: Any] = [
                    .font: font,
                    .foregroundColor: note.color.uiColor,
                    .paragraphStyle: pStyle
                ]

                let maxTextW = size.width * 0.85
                let bounds = (text as NSString).boundingRect(
                    with: CGSize(width: maxTextW, height: size.height * 0.5),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    attributes: attrs,
                    context: nil
                )
                let padX = max(8.0, 12.0 * scaleFactor)
                let padY = max(4.0, 7.0 * scaleFactor)
                let boxW = ceil(bounds.width) + padX * 2
                let boxH = ceil(bounds.height) + padY * 2

                let cx = size.width * CGFloat(note.x)
                let cy = size.height * CGFloat(note.y)

                ctx.cgContext.saveGState()
                ctx.cgContext.translateBy(x: cx, y: cy)
                ctx.cgContext.rotate(by: CGFloat(note.rotationDegrees) * .pi / 180.0)

                let boxRect = CGRect(x: -boxW / 2.0, y: -boxH / 2.0, width: boxW, height: boxH)
                switch note.boxStyle {
                case .transparent:
                    break
                case .whiteCover:
                    UIColor.white.setFill()
                    UIBezierPath(roundedRect: boxRect, cornerRadius: 6 * scaleFactor).fill()
                case .highlight:
                    UIColor(red: 1.0, green: 0.96, blue: 0.65, alpha: 0.88).setFill()
                    UIBezierPath(roundedRect: boxRect, cornerRadius: 6 * scaleFactor).fill()
                case .stampBorder:
                    UIColor.white.withAlphaComponent(0.75).setFill()
                    let path = UIBezierPath(roundedRect: boxRect, cornerRadius: 8 * scaleFactor)
                    path.fill()
                    note.color.uiColor.setStroke()
                    path.lineWidth = max(2.0, 3.0 * scaleFactor)
                    path.stroke()
                }

                let textRect = CGRect(
                    x: -ceil(bounds.width) / 2.0,
                    y: -ceil(bounds.height) / 2.0,
                    width: ceil(bounds.width),
                    height: ceil(bounds.height)
                )
                (text as NSString).draw(in: textRect, withAttributes: attrs)
                ctx.cgContext.restoreGState()
            }
        }
    }

    /// Combines Front & Back of an ID card cleanly on a single A4 page.
    static func composeIdCardPage(front: UIImage, back: UIImage) -> UIImage {
        let a4Size = CGSize(width: 1240, height: 1754) // A4 @ 150 dpi
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: a4Size, format: format)
        return renderer.image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: a4Size))

            let margin: CGFloat = 110
            let gap: CGFloat = 90
            let slotW = a4Size.width - margin * 2
            let slotH = (a4Size.height - margin * 2 - gap) / 2.0

            let topSlot = CGRect(x: margin, y: margin, width: slotW, height: slotH)
            let botSlot = CGRect(x: margin, y: margin + slotH + gap, width: slotW, height: slotH)

            drawCard(normalizeOrientation(front), in: topSlot)
            drawCard(normalizeOrientation(back), in: botSlot)
        }
    }

    private static func drawCard(_ img: UIImage, in slot: CGRect) {
        guard img.size.width > 0, img.size.height > 0 else { return }
        let ratio = min(slot.width / img.size.width, slot.height / img.size.height)
        let w = img.size.width * ratio
        let h = img.size.height * ratio
        let rect = CGRect(x: slot.midX - w / 2.0, y: slot.midY - h / 2.0, width: w, height: h)
        img.draw(in: rect)
        UIColor(white: 0.78, alpha: 1.0).setStroke()
        let border = UIBezierPath(rect: rect)
        border.lineWidth = 2.0
        border.stroke()
    }

    /// Removes white paper background from a photographed signature so it overlays cleanly with transparent background!
    static func extractTransparentSignature(from photo: UIImage) -> UIImage {
        let upright = downscaleIfHuge(normalizeOrientation(photo), maxDimension: 900)
        guard let cg = upright.cgImage else { return upright }

        let width = cg.width
        let height = cg.height
        let bytesPerPixel = 4
        let bytesPerRow = bytesPerPixel * width
        var raw = [UInt8](repeating: 0, count: height * bytesPerRow)

        guard let ctx = CGContext(
            data: &raw,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return upright }

        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))

        var minX = width
        var maxX = 0
        var minY = height
        var maxY = 0

        for y in 0..<height {
            for x in 0..<width {
                let off = y * bytesPerRow + x * bytesPerPixel
                let r = Int(raw[off])
                let g = Int(raw[off + 1])
                let b = Int(raw[off + 2])
                let lum = (r * 299 + g * 587 + b * 114) / 1000
                if lum > 195 {
                    raw[off] = 0
                    raw[off + 1] = 0
                    raw[off + 2] = 0
                    raw[off + 3] = 0
                } else {
                    // Deepen ink crispness
                    let alpha = min(255, max(0, (215 - lum) * 3))
                    raw[off] = UInt8(max(0, r - 25))
                    raw[off + 1] = UInt8(max(0, g - 25))
                    raw[off + 2] = UInt8(max(0, b - 15))
                    raw[off + 3] = UInt8(alpha)
                    if alpha > 40 {
                        if x < minX { minX = x }
                        if x > maxX { maxX = x }
                        if y < minY { minY = y }
                        if y > maxY { maxY = y }
                    }
                }
            }
        }

        guard let outCg = ctx.makeImage() else { return upright }
        if maxX > minX + 10 && maxY > minY + 10 {
            let pad = 12
            let cropRect = CGRect(
                x: max(0, minX - pad),
                y: max(0, minY - pad),
                width: min(width - max(0, minX - pad), (maxX - minX) + pad * 2),
                height: min(height - max(0, minY - pad), (maxY - minY) + pad * 2)
            )
            if let cropped = outCg.cropping(to: cropRect) {
                return UIImage(cgImage: cropped, scale: 1.0, orientation: .up)
            }
        }
        return UIImage(cgImage: outCg, scale: 1.0, orientation: .up)
    }

    /// Imports every page of a PDF as crisp UIImages so you can sign, add text, filter, and re-export PDFs!
    static func renderImagesFromPDF(url: URL, maxPages: Int = 30) -> [UIImage] {
        guard let doc = PDFDocument(url: url) else { return [] }
        var images: [UIImage] = []
        let count = min(doc.pageCount, maxPages)
        for i in 0..<count {
            guard let page = doc.page(at: i) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let scale = min(1600.0 / max(bounds.width, 1), 1600.0 / max(bounds.height, 1), 2.2)
            let size = CGSize(width: bounds.width * scale, height: bounds.height * scale)
            let format = UIGraphicsImageRendererFormat.default()
            format.scale = 1.0
            let renderer = UIGraphicsImageRenderer(size: size, format: format)
            let img = renderer.image { ctx in
                UIColor.white.setFill()
                ctx.fill(CGRect(origin: .zero, size: size))
                ctx.cgContext.translateBy(x: 0, y: size.height)
                ctx.cgContext.scaleBy(x: scale, y: -scale)
                page.draw(with: .mediaBox, to: ctx.cgContext)
            }
            images.append(img)
        }
        return images
    }

    /// Exports multi-page PDF with all filters, signatures & text annotations applied, honoring size presets.
    static func generatePDF(for doc: ScanDocument, store: OcanStore, quality: PdfExportQuality) throws -> (url: URL, data: Data) {
        let renderedPages: [UIImage] = doc.pages.compactMap { page in
            guard let raw = store.loadRawPageImage(fileName: page.imageFileName) else { return nil }
            let capDim: CGFloat
            switch quality {
            case .high: capDim = 2000
            case .balanced: capDim = 1450
            case .under1MB: capDim = 1200
            case .under100KB: capDim = 850
            }
            return renderCompositePage(rawImage: raw, page: page, store: store, maxDimension: capDim)
        }

        let targetBytes: Int?
        let initialQ: CGFloat
        switch quality {
        case .high:
            targetBytes = nil
            initialQ = 0.86
        case .balanced:
            targetBytes = nil
            initialQ = 0.65
        case .under1MB:
            targetBytes = 940 * 1024
            initialQ = 0.65
        case .under100KB:
            targetBytes = 95 * 1024
            initialQ = 0.45
        }

        var jpegQuality = initialQ
        var scaleMult: CGFloat = 1.0
        var finalPdf = Data()

        let maxAttempts = (targetBytes == nil) ? 1 : 6
        for _ in 0..<maxAttempts {
            let compressedPages: [UIImage] = renderedPages.map { img in
                let scaled = (scaleMult < 0.99) ? downscaleIfHuge(img, maxDimension: max(img.size.width, img.size.height) * scaleMult) : img
                if let jd = scaled.jpegData(compressionQuality: jpegQuality), let re = UIImage(data: jd) {
                    return re
                }
                return scaled
            }
            finalPdf = buildA4PdfData(from: compressedPages)
            if let limit = targetBytes, finalPdf.count > limit {
                if jpegQuality > 0.20 {
                    jpegQuality = max(0.14, jpegQuality * 0.68)
                } else {
                    scaleMult *= 0.78
                }
            } else {
                break
            }
        }

        let safeTitle = doc.title
            .replacingOccurrences(of: "[^A-Za-z0-9 _-]+", with: "_", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let fileName = "\(safeTitle.isEmpty ? "Ocan_Scan" : safeTitle).pdf"
        let outURL = OcanStore.exportedDocsFolderURL().appendingPathComponent(fileName)
        try finalPdf.write(to: outURL, options: .atomic)
        return (outURL, finalPdf)
    }

    private static func buildA4PdfData(from images: [UIImage]) -> Data {
        let a4 = CGRect(x: 0, y: 0, width: 595, height: 842)
        let renderer = UIGraphicsPDFRenderer(bounds: a4)
        return renderer.pdfData { ctx in
            for img in images {
                // Match portrait vs landscape orientation automatically
                let pageRect = img.size.width > img.size.height
                    ? CGRect(x: 0, y: 0, width: 842, height: 595)
                    : a4
                ctx.beginPage(withBounds: pageRect, pageInfo: [:])
                let margin: CGFloat = 12
                let avail = pageRect.insetBy(dx: margin, dy: margin)
                let ratio = min(avail.width / max(img.size.width, 1), avail.height / max(img.size.height, 1))
                let w = img.size.width * ratio
                let h = img.size.height * ratio
                let drawRect = CGRect(x: avail.midX - w / 2.0, y: avail.midY - h / 2.0, width: w, height: h)
                img.draw(in: drawRect)
            }
        }
    }

    /// 100% offline on-device OCR using Apple Vision framework.
    static func recognizeText(in image: UIImage, completion: @escaping (String) -> Void) {
        guard let cg = image.cgImage else {
            DispatchQueue.main.async { completion("") }
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let req = VNRecognizeTextRequest { request, _ in
                let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
                let lines = observations.compactMap { $0.topCandidates(1).first?.string }
                DispatchQueue.main.async {
                    completion(lines.joined(separator: "\n"))
                }
            }
            req.recognitionLevel = .accurate
            req.usesLanguageCorrection = true
            let handler = VNImageRequestHandler(cgImage: cg, options: [:])
            do {
                try handler.perform([req])
            } catch {
                DispatchQueue.main.async { completion("") }
            }
        }
    }
}
