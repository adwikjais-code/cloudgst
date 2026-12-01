import SwiftUI
import UIKit
import PhotosUI
import UniformTypeIdentifiers
import PDFKit

enum GstDocLimitPreset: String, CaseIterable, Identifiable {
    case photo100KB = "Passport Photo (≤ 100 KB JPEG)"
    case billNoc100KB = "Electricity Bill / NOC (≤ 100 KB JPEG)"
    case billNocPdf100KB = "Electricity Bill / NOC (≤ 100 KB PDF)"
    case rent1MB = "Rent Agreement / Proof (≤ 1 MB PDF)"

    var id: String { rawValue }

    var maxBytes: Int {
        switch self {
        case .photo100KB, .billNoc100KB, .billNocPdf100KB: return 95 * 1024 // safe margin under 100 KB
        case .rent1MB: return 950 * 1024 // safe margin under 1 MB
        }
    }

    var isPdfOutput: Bool {
        self == .billNocPdf100KB || self == .rent1MB
    }

    var maxDimension: CGFloat {
        switch self {
        case .photo100KB: return 600
        case .billNoc100KB, .billNocPdf100KB: return 1100
        case .rent1MB: return 1400
        }
    }
}

struct CompressedDocResult: Identifiable {
    let id = UUID()
    let url: URL
    let originalBytes: Int
    let finalBytes: Int
    let preset: GstDocLimitPreset
}

enum GstDocumentCompressor {
    static func compress(image: UIImage, preset: GstDocLimitPreset, clientPrefix: String) throws -> CompressedDocResult {
        let origBytes = image.jpegData(compressionQuality: 0.92)?.count ?? 0
        var scaleDim = preset.maxDimension
        var jpegData = Data()
        let targetJpegBytes = preset.isPdfOutput ? Int(Double(preset.maxBytes) * 0.90) : preset.maxBytes

        // Iteratively scale & binary-search JPEG quality until safely under GST Portal limit
        for _ in 0..<5 {
            let resized = resizeImage(image, maxDimension: scaleDim)
            var lo: CGFloat = 0.12
            var hi: CGFloat = 0.88
            var best: Data?
            for _ in 0..<6 {
                let mid = (lo + hi) / 2.0
                if let d = resized.jpegData(compressionQuality: mid) {
                    if d.count <= targetJpegBytes {
                        best = d
                        lo = mid
                    } else {
                        hi = mid
                    }
                }
            }
            if let b = best {
                jpegData = b
                break
            }
            jpegData = resized.jpegData(compressionQuality: 0.12) ?? Data()
            scaleDim *= 0.72
        }

        let safePrefix = clientPrefix
            .replacingOccurrences(of: "[^A-Za-z0-9]+", with: "_", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        let tag = preset == .photo100KB ? "Photo" : (preset == .rent1MB ? "RentProof" : "Doc100KB")
        let stamp = Int(Date().timeIntervalSince1970) % 10000

        let outURL: URL
        let finalData: Data

        if preset.isPdfOutput {
            let img = UIImage(data: jpegData) ?? image
            let pageRect = CGRect(x: 0, y: 0, width: 595, height: 842)
            let renderer = UIGraphicsPDFRenderer(bounds: pageRect)
            finalData = renderer.pdfData { ctx in
                ctx.beginPage()
                let pad: CGFloat = 20
                let avail = CGRect(x: pad, y: pad, width: pageRect.width - pad * 2, height: pageRect.height - pad * 2)
                let fit = aspectFitRect(imageSize: img.size, in: avail)
                img.draw(in: fit)
            }
            outURL = DraftStore.docsFolderURL().appendingPathComponent("\(safePrefix.isEmpty ? "GST" : safePrefix)_\(tag)_\(stamp).pdf")
        } else {
            finalData = jpegData
            outURL = DraftStore.docsFolderURL().appendingPathComponent("\(safePrefix.isEmpty ? "GST" : safePrefix)_\(tag)_\(stamp).jpg")
        }

        try finalData.write(to: outURL, options: .atomic)
        return CompressedDocResult(url: outURL, originalBytes: max(origBytes, finalData.count), finalBytes: finalData.count, preset: preset)
    }

    static func imageFromPdf(url: URL) -> UIImage? {
        guard let doc = PDFDocument(url: url), let page = doc.page(at: 0) else { return nil }
        let bounds = page.bounds(for: .mediaBox)
        let scale: CGFloat = min(1400.0 / max(bounds.width, 1), 1400.0 / max(bounds.height, 1), 2.0)
        let size = CGSize(width: bounds.width * scale, height: bounds.height * scale)
        let renderer = UIGraphicsImageRenderer(size: size)
        return renderer.image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            ctx.cgContext.translateBy(x: 0, y: size.height)
            ctx.cgContext.scaleBy(x: scale, y: -scale)
            page.draw(with: .mediaBox, to: ctx.cgContext)
        }
    }

    private static func resizeImage(_ image: UIImage, maxDimension: CGFloat) -> UIImage {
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

    private static func aspectFitRect(imageSize: CGSize, in container: CGRect) -> CGRect {
        guard imageSize.width > 0, imageSize.height > 0 else { return container }
        let ratio = min(container.width / imageSize.width, container.height / imageSize.height)
        let w = imageSize.width * ratio
        let h = imageSize.height * ratio
        return CGRect(
            x: container.minX + (container.width - w) / 2,
            y: container.minY + (container.height - h) / 2,
            width: w,
            height: h
        )
    }
}

struct PhotoPickerSheet: UIViewControllerRepresentable {
    var onImagePicked: (UIImage) -> Void

    func makeUIViewController(context: Context) -> PHPickerViewController {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 1
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: PHPickerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onImagePicked: onImagePicked) }

    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        let onImagePicked: (UIImage) -> Void
        init(onImagePicked: @escaping (UIImage) -> Void) { self.onImagePicked = onImagePicked }

        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            picker.dismiss(animated: true)
            guard let provider = results.first?.itemProvider, provider.canLoadObject(ofClass: UIImage.self) else { return }
            provider.loadObject(ofClass: UIImage.self) { obj, _ in
                if let img = obj as? UIImage {
                    DispatchQueue.main.async { self.onImagePicked(img) }
                }
            }
        }
    }
}

struct FileImportSheet: UIViewControllerRepresentable {
    var types: [UTType]
    var onPicked: (URL) -> Void

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onPicked: onPicked) }

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let onPicked: (URL) -> Void
        init(onPicked: @escaping (URL) -> Void) { self.onPicked = onPicked }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            if let first = urls.first { onPicked(first) }
        }
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    var items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

struct DocsAndNocToolsView: View {
    let draft: Reg01Draft

    @State private var selectedPreset: GstDocLimitPreset = .photo100KB
    @State private var showPhotoPicker = false
    @State private var showFilePicker = false
    @State private var shareURL: URL?
    @State private var statusBanner: String?
    @State private var recentFiles: [URL] = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let banner = statusBanner {
                    Text(banner)
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(Color(red: 0.02, green: 0.42, blue: 0.28))
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(red: 0.92, green: 0.99, blue: 0.95))
                        .cornerRadius(10)
                }

                // 1. 1-Click NOC / Consent Letter PDF Card
                VStack(alignment: .leading, spacing: 10) {
                    Label("1-Click NOC / Consent Letter PDF", systemImage: "doc.richtext.fill")
                        .font(.headline)
                        .foregroundColor(Color(red: 0.07, green: 0.15, blue: 0.36))

                    Text("Automatically creates an A4 Consent Letter PDF (~22 KB, well under GST Portal's 100 KB limit) using \(draft.displayTitle)'s Owner Name, Proprietor, PAN & Business Address.")
                        .font(.caption)
                        .foregroundColor(.secondary)

                    Button {
                        generateNoc()
                    } label: {
                        Label("Generate NOC Consent PDF (≤ 100 KB)", systemImage: "wand.and.stars")
                            .font(.subheadline.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.07, green: 0.15, blue: 0.36))
                }
                .padding(14)
                .background(Color(.systemBackground))
                .cornerRadius(14)
                .shadow(color: .black.opacity(0.05), radius: 4, y: 2)

                // 2. GST 100 KB / 1 MB Document & Photo Compressor Card
                VStack(alignment: .leading, spacing: 10) {
                    Label("GST Photo & Document Compressor", systemImage: "arrow.down.right.and.arrow.up.left.square.fill")
                        .font(.headline)
                        .foregroundColor(Color(red: 0.04, green: 0.45, blue: 0.32))

                    Picker("GST Size Limit", selection: $selectedPreset) {
                        ForEach(GstDocLimitPreset.allCases) { p in
                            Text(p.rawValue).tag(p)
                        }
                    }
                    .pickerStyle(.menu)
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(.secondarySystemBackground))
                    .cornerRadius(8)

                    HStack(spacing: 10) {
                        Button {
                            showPhotoPicker = true
                        } label: {
                            Label("Pick Photo", systemImage: "photo.on.rectangle")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.teal)

                        Button {
                            showFilePicker = true
                        } label: {
                            Label("Pick File / PDF", systemImage: "folder")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.bordered)
                    }

                    Text("Saved directly to On My iPad → GST REG-01 → REG01_Docs so GST Portal's 'Choose File' button finds them immediately!")
                        .font(.caption2)
                        .foregroundColor(.secondary)
                }
                .padding(14)
                .background(Color(.systemBackground))
                .cornerRadius(14)
                .shadow(color: .black.opacity(0.05), radius: 4, y: 2)

                // 3. Ready-to-Upload GST Files list
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Ready-to-Upload Files (\(recentFiles.count))")
                            .font(.subheadline.weight(.bold))
                        Spacer()
                        Button("Refresh") { loadRecentFiles() }
                            .font(.caption)
                    }

                    if recentFiles.isEmpty {
                        Text("No files yet. Generate NOC PDF or compress a Photo / Electricity Bill above.")
                            .font(.caption)
                            .foregroundColor(.secondary)
                            .padding(.vertical, 6)
                    } else {
                        ForEach(recentFiles, id: \.self) { url in
                            HStack {
                                Image(systemName: url.pathExtension.lowercased() == "pdf" ? "doc.fill" : "photo.fill")
                                    .foregroundColor(.blue)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(url.lastPathComponent)
                                        .font(.caption.weight(.semibold))
                                        .lineLimit(1)
                                    Text(formatSize(url))
                                        .font(.caption2)
                                        .foregroundColor(.secondary)
                                }
                                Spacer()
                                Button {
                                    shareURL = url
                                } label: {
                                    Image(systemName: "square.and.arrow.up")
                                }
                                .buttonStyle(.bordered)
                                Button(role: .destructive) {
                                    try? FileManager.default.removeItem(at: url)
                                    loadRecentFiles()
                                } label: {
                                    Image(systemName: "trash")
                                }
                                .buttonStyle(.borderless)
                            }
                            .padding(8)
                            .background(Color(.secondarySystemBackground))
                            .cornerRadius(8)
                        }
                    }
                }
                .padding(14)
                .background(Color(.systemBackground))
                .cornerRadius(14)
                .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
            }
            .padding(12)
        }
        .background(Color(.systemGroupedBackground))
        .onAppear { loadRecentFiles() }
        .sheet(isPresented: $showPhotoPicker) {
            PhotoPickerSheet { img in handleCompressImage(img) }
        }
        .sheet(isPresented: $showFilePicker) {
            FileImportSheet(types: [.image, .pdf]) { url in
                if url.pathExtension.lowercased() == "pdf" {
                    if let img = GstDocumentCompressor.imageFromPdf(url: url) {
                        handleCompressImage(img)
                    } else {
                        statusBanner = "Could not read PDF page."
                    }
                } else if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
                    handleCompressImage(img)
                }
            }
        }
        .sheet(item: Binding(
            get: { shareURL.map { IdentifiableURL(url: $0) } },
            set: { if $0 == nil { shareURL = nil } }
        )) { item in
            ShareSheet(items: [item.url])
        }
    }

    private func generateNoc() {
        do {
            let res = try NocPdfGenerator.generate(for: draft)
            let kb = max(1, res.byteCount / 1024)
            statusBanner = "✅ NOC Consent PDF created: \(res.url.lastPathComponent) (\(kb) KB — GST Ready!)"
            loadRecentFiles()
            shareURL = res.url
        } catch {
            statusBanner = "❌ NOC PDF error: \(error.localizedDescription)"
        }
    }

    private func handleCompressImage(_ image: UIImage) {
        do {
            let res = try GstDocumentCompressor.compress(image: image, preset: selectedPreset, clientPrefix: draft.displayTitle)
            let origKB = max(1, res.originalBytes / 1024)
            let finalKB = max(1, res.finalBytes / 1024)
            statusBanner = "✅ Compressed \(origKB) KB → \(finalKB) KB (\(res.url.lastPathComponent))"
            loadRecentFiles()
        } catch {
            statusBanner = "❌ Compression failed: \(error.localizedDescription)"
        }
    }

    private func loadRecentFiles() {
        let folder = DraftStore.docsFolderURL()
        let items = (try? FileManager.default.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey],
            options: [.skipsHiddenFiles]
        )) ?? []
        recentFiles = items.sorted { a, b in
            let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return da > db
        }
    }

    private func formatSize(_ url: URL) -> String {
        let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let kb = max(1, bytes / 1024)
        return kb <= 100 ? "\(kb) KB · ✅ ≤ 100 KB" : "\(kb) KB"
    }
}

private struct IdentifiableURL: Identifiable {
    let id = UUID()
    let url: URL
}
