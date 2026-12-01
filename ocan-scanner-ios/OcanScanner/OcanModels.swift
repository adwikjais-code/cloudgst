import Foundation
import UIKit
import SwiftUI
import Combine

enum ScanFilter: String, Codable, CaseIterable, Identifiable {
    case original = "Original"
    case magicColor = "Magic Color"
    case blackWhite = "Crisp B&W"
    case grayscale = "Grayscale"
    case vivid = "Vivid"

    var id: String { rawValue }
}

enum DocCategory: String, Codable, CaseIterable, Identifiable {
    case all = "All Docs"
    case general = "General"
    case gstBills = "GST & Bills"
    case idCards = "ID Cards"
    case signed = "Signed"
    case notes = "Notes"

    var id: String { rawValue }

    static var assignable: [DocCategory] {
        [.general, .gstBills, .idCards, .signed, .notes]
    }
}

enum AnnotationColor: String, Codable, CaseIterable, Identifiable {
    case black = "Black"
    case navy = "Navy"
    case blue = "Blue"
    case red = "Red"
    case green = "Green"

    var id: String { rawValue }

    var uiColor: UIColor {
        switch self {
        case .black: return UIColor(red: 0.08, green: 0.08, blue: 0.10, alpha: 1.0)
        case .navy:  return UIColor(red: 0.06, green: 0.16, blue: 0.42, alpha: 1.0)
        case .blue:  return UIColor(red: 0.06, green: 0.36, blue: 0.86, alpha: 1.0)
        case .red:   return UIColor(red: 0.78, green: 0.12, blue: 0.12, alpha: 1.0)
        case .green: return UIColor(red: 0.05, green: 0.48, blue: 0.24, alpha: 1.0)
        }
    }

    var swiftColor: Color {
        Color(uiColor)
    }
}

enum TextBoxStyle: String, Codable, CaseIterable, Identifiable {
    case transparent = "No Box"
    case whiteCover = "White Box"
    case highlight = "Highlight"
    case stampBorder = "Stamp Border"

    var id: String { rawValue }
}

struct TextAnnotation: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var text: String
    /// Normalized center coordinates (0.0 ... 1.0) relative to rendered page dimensions
    var x: Double = 0.5
    var y: Double = 0.5
    /// Font size in points on an A4-scaled 1000pt reference width
    var fontSize: Double = 24.0
    var color: AnnotationColor = .navy
    var isBold: Bool = true
    var boxStyle: TextBoxStyle = .transparent
    var rotationDegrees: Double = 0.0
}

struct SignaturePlacement: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var signatureId: UUID
    /// Normalized center coordinates (0.0 ... 1.0) relative to rendered page dimensions
    var x: Double = 0.72
    var y: Double = 0.82
    /// Width fraction relative to page width (0.08 ... 0.85)
    var widthRatio: Double = 0.28
    var rotationDegrees: Double = 0.0
}

struct SavedSignature: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var name: String
    var imageFileName: String
    var createdAt: Date = Date()
}

struct ScanPage: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var imageFileName: String
    var filter: ScanFilter = .magicColor
    /// Rotation in clockwise 90-degree increments (0, 90, 180, 270)
    var rotationDegrees: Int = 0
    /// Manual adjustments (-0.3 ... 0.3) and (0.7 ... 1.5)
    var brightness: Double = 0.0
    var contrast: Double = 1.0
    var textAnnotations: [TextAnnotation] = []
    var signatures: [SignaturePlacement] = []
    var ocrText: String = ""
}

struct ScanDocument: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var title: String
    var category: DocCategory = .general
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    var pages: [ScanPage] = []
    var lastSyncedAt: Date? = nil
    var drivePdfUrl: String = ""
}

enum PdfExportQuality: String, CaseIterable, Identifiable {
    case high = "High Quality (Sharp)"
    case balanced = "Balanced (Medium)"
    case under1MB = "Compact (≤ 1 MB)"
    case under100KB = "GST Ultra-Small (≤ 100 KB)"

    var id: String { rawValue }
}

struct OcanBackupPayload: Codable {
    var app: String = "Ocan Scanner iPad"
    var version: String = "1.0"
    var exportedAt: Date = Date()
    var documents: [ScanDocument]
    var signatures: [SavedSignature]
}

final class OcanStore: ObservableObject {
    @Published var documents: [ScanDocument] = []
    @Published var savedSignatures: [SavedSignature] = []
    @Published var selectedDocumentId: UUID? = nil

    private let fm = FileManager.default
    private let stateURL: URL

    init() {
        let appSup = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.stateURL = appSup.appendingPathComponent("ocan_scanner_state_v1.json")
        ensureFoldersExist()
        load()
    }

    // MARK: - Folders
    static func appSupportFolder() -> URL {
        let fm = FileManager.default
        let base = (try? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return base
    }

    static func pagesFolderURL() -> URL {
        let dir = appSupportFolder().appendingPathComponent("OcanPages", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    static func signaturesFolderURL() -> URL {
        let dir = appSupportFolder().appendingPathComponent("OcanSignatures", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    /// Exposed in iPad Files app under "On My iPad -> Ocan Scanner -> ocan scaner"
    static func exportedDocsFolderURL() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let folder = docs.appendingPathComponent("ocan scaner", isDirectory: true)
        if !FileManager.default.fileExists(atPath: folder.path) {
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        return folder
    }

    private func ensureFoldersExist() {
        _ = Self.pagesFolderURL()
        _ = Self.signaturesFolderURL()
        _ = Self.exportedDocsFolderURL()
    }

    // MARK: - Image Storage Helpers
    func saveRawPageImage(_ image: UIImage) -> String {
        let normalized = ImageFilterEngine.normalizeOrientation(image)
        let name = "page_\(UUID().uuidString).jpg"
        let url = Self.pagesFolderURL().appendingPathComponent(name)
        let resized = ImageFilterEngine.downscaleIfHuge(normalized, maxDimension: 2200)
        if let data = resized.jpegData(compressionQuality: 0.90) {
            try? data.write(to: url, options: .atomic)
        }
        return name
    }

    func loadRawPageImage(fileName: String) -> UIImage? {
        let url = Self.pagesFolderURL().appendingPathComponent(fileName)
        guard let data = try? Data(contentsOf: url) else { return nil }
        return UIImage(data: data)
    }

    func saveSignatureImage(_ image: UIImage, name: String) -> SavedSignature {
        let fileName = "sig_\(UUID().uuidString).png"
        let url = Self.signaturesFolderURL().appendingPathComponent(fileName)
        if let png = image.pngData() {
            try? png.write(to: url, options: .atomic)
        }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let sig = SavedSignature(name: cleanName.isEmpty ? "Signature \(savedSignatures.count + 1)" : cleanName, imageFileName: fileName)
        savedSignatures.insert(sig, at: 0)
        save()
        return sig
    }

    func loadSignatureImage(id: UUID) -> UIImage? {
        guard let sig = savedSignatures.first(where: { $0.id == id }) else { return nil }
        let url = Self.signaturesFolderURL().appendingPathComponent(sig.imageFileName)
        guard let data = try? Data(contentsOf: url) else { return nil }
        return UIImage(data: data)
    }

    func deleteSignature(id: UUID) {
        if let sig = savedSignatures.first(where: { $0.id == id }) {
            let url = Self.signaturesFolderURL().appendingPathComponent(sig.imageFileName)
            try? fm.removeItem(at: url)
        }
        savedSignatures.removeAll(where: { $0.id == id })
        save()
    }

    // MARK: - Document CRUD
    @discardableResult
    func createDocument(title: String? = nil, category: DocCategory = .general, images: [UIImage], defaultFilter: ScanFilter = .magicColor) -> ScanDocument {
        let formatter = DateFormatter()
        formatter.dateFormat = "dd-MMM-yyyy HH:mm"
        let autoTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let finalTitle = (autoTitle?.isEmpty == false) ? autoTitle! : "Scan \(formatter.string(from: Date()))"

        let pages = images.map { img -> ScanPage in
            let file = saveRawPageImage(img)
            return ScanPage(imageFileName: file, filter: defaultFilter)
        }

        let doc = ScanDocument(title: finalTitle, category: category, pages: pages)
        documents.insert(doc, at: 0)
        selectedDocumentId = doc.id
        save()
        return doc
    }

    func appendPages(to docId: UUID, images: [UIImage], filter: ScanFilter = .magicColor) {
        guard let idx = documents.firstIndex(where: { $0.id == docId }) else { return }
        let newPages = images.map { img in
            ScanPage(imageFileName: saveRawPageImage(img), filter: filter)
        }
        documents[idx].pages.append(contentsOf: newPages)
        documents[idx].updatedAt = Date()
        save()
    }

    func updateDocument(_ doc: ScanDocument) {
        var copy = doc
        copy.updatedAt = Date()
        if let idx = documents.firstIndex(where: { $0.id == doc.id }) {
            documents[idx] = copy
        } else {
            documents.insert(copy, at: 0)
        }
        save()
    }

    func deletePage(docId: UUID, pageId: UUID) {
        guard let idx = documents.firstIndex(where: { $0.id == docId }) else { return }
        if let p = documents[idx].pages.first(where: { $0.id == pageId }) {
            let url = Self.pagesFolderURL().appendingPathComponent(p.imageFileName)
            try? fm.removeItem(at: url)
        }
        documents[idx].pages.removeAll(where: { $0.id == pageId })
        documents[idx].updatedAt = Date()
        save()
    }

    func deleteDocument(id: UUID) {
        if let doc = documents.first(where: { $0.id == id }) {
            for p in doc.pages {
                let url = Self.pagesFolderURL().appendingPathComponent(p.imageFileName)
                try? fm.removeItem(at: url)
            }
        }
        documents.removeAll(where: { $0.id == id })
        if selectedDocumentId == id {
            selectedDocumentId = documents.first?.id
        }
        save()
    }

    func markSynced(docId: UUID, drivePdfUrl: String) {
        guard let idx = documents.firstIndex(where: { $0.id == docId }) else { return }
        documents[idx].lastSyncedAt = Date()
        if !drivePdfUrl.isEmpty {
            documents[idx].drivePdfUrl = drivePdfUrl
        }
        save()
    }

    // MARK: - Persistence & JSON Export
    func buildBackupJSONData() -> Data? {
        let payload = OcanBackupPayload(documents: documents, signatures: savedSignatures)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.dateEncodingStrategy = .iso8601
        return try? enc.encode(payload)
    }

    /// Always writes an up-to-date local copy in "On My iPad -> Ocan Scanner -> ocan scaner -> ocan_scanner_data.json"
    func saveLocalBackupFile() -> URL? {
        guard let data = buildBackupJSONData() else { return nil }
        let out = Self.exportedDocsFolderURL().appendingPathComponent("ocan_scanner_data.json")
        try? data.write(to: out, options: .atomic)
        return out
    }

    func mergeFromBackupJSON(_ data: Data) -> Int {
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        guard let payload = try? dec.decode(OcanBackupPayload.self, from: data) else { return 0 }
        var added = 0
        let existingDocIds = Set(documents.map { $0.id })
        for doc in payload.documents where !existingDocIds.contains(doc.id) {
            documents.append(doc)
            added += 1
        }
        let existingSigIds = Set(savedSignatures.map { $0.id })
        for sig in payload.signatures where !existingSigIds.contains(sig.id) {
            savedSignatures.append(sig)
        }
        if added > 0 {
            documents.sort { $0.updatedAt > $1.updatedAt }
            save()
        }
        return added
    }

    func save() {
        let payload = OcanBackupPayload(documents: documents, signatures: savedSignatures)
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(payload) {
            try? data.write(to: stateURL, options: .atomic)
        }
        _ = saveLocalBackupFile()
    }

    private func load() {
        guard let data = try? Data(contentsOf: stateURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let payload = try? dec.decode(OcanBackupPayload.self, from: data) {
            self.documents = payload.documents.sorted { $0.updatedAt > $1.updatedAt }
            self.savedSignatures = payload.signatures
            self.selectedDocumentId = self.documents.first?.id
        }
    }
}
