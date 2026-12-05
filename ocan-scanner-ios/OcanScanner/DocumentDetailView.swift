import SwiftUI
import UIKit
import VisionKit
import UniformTypeIdentifiers

struct DocumentDetailView: View {
    @Binding var document: ScanDocument
    @ObservedObject var store: OcanStore
    @ObservedObject var driveSync: DriveSyncManager

    @State private var editingPageIndex: Int? = nil
    @State private var showCameraAdd: Bool = false
    @State private var showPhotosAdd: Bool = false
    @State private var showPdfImportAdd: Bool = false
    @State private var selectedQuality: PdfExportQuality = .balanced
    @State private var shareItem: ShareItemWrapper? = nil
    @State private var statusMessage: String? = nil
    @State private var isExporting: Bool = false

    var body: some View {
        VStack(spacing: 0) {
            // Document Title, Category & Quick Export / Drive Sync Header
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    TextField("Document Name", text: $document.title)
                        .font(.title3.weight(.bold))
                        .textFieldStyle(.roundedBorder)
                        .disableAutocorrection(true)
                        .onChange(of: document.title) { _ in store.save() }

                    Picker("Folder", selection: $document.category) {
                        ForEach(DocCategory.assignable) { c in
                            Text(c.rawValue).tag(c)
                        }
                    }
                    .pickerStyle(.menu)
                    .onChange(of: document.category) { _ in store.save() }
                }

                // Export Quality + Share PDF + Sync to Google Drive (ocan scaner)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        Picker("PDF Quality", selection: $selectedQuality) {
                            ForEach(PdfExportQuality.allCases) { q in
                                Text(q.rawValue).tag(q)
                            }
                        }
                        .pickerStyle(.menu)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(Color(.secondarySystemBackground))
                        .cornerRadius(8)

                        Button {
                            exportPdfAndShare()
                        } label: {
                            Label(isExporting ? "Building..." : "Export / Share PDF", systemImage: "square.and.arrow.up")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.06, green: 0.24, blue: 0.48))
                        .disabled(document.pages.isEmpty || isExporting)

                        Button {
                            exportFirstPageAsJpeg()
                        } label: {
                            Label("Save JPEG", systemImage: "photo")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.bordered)
                        .disabled(document.pages.isEmpty)

                        Button {
                            syncNowToDrive()
                        } label: {
                            Label(driveSync.isSyncing ? "Syncing..." : "Save to Drive (ocan scaner)", systemImage: "icloud.and.arrow.up.fill")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.04, green: 0.50, blue: 0.30))
                        .disabled(document.pages.isEmpty || driveSync.isSyncing)
                    }
                }

                if let msg = statusMessage {
                    Text(msg)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(msg.hasPrefix("❌") ? .red : Color(red: 0.03, green: 0.44, blue: 0.27))
                        .padding(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(.secondarySystemBackground))
                        .cornerRadius(8)
                }
            }
            .padding(12)
            .background(Color(.systemBackground))

            Divider()

            // Pages Grid
            if document.pages.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "doc.viewfinder")
                        .font(.system(size: 46))
                        .foregroundColor(.secondary)
                    Text("No pages yet. Add pages using Camera, Photos, or PDF below.")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 14)], spacing: 14) {
                        ForEach(Array(document.pages.enumerated()), id: \.element.id) { idx, page in
                            PageThumbnailCard(
                                pageIndex: idx,
                                totalPages: document.pages.count,
                                page: page,
                                store: store,
                                onEdit: { editingPageIndex = idx },
                                onMoveLeft: {
                                    guard idx > 0 else { return }
                                    document.pages.swapAt(idx, idx - 1)
                                    store.save()
                                },
                                onMoveRight: {
                                    guard idx + 1 < document.pages.count else { return }
                                    document.pages.swapAt(idx, idx + 1)
                                    store.save()
                                },
                                onDelete: {
                                    store.deletePage(docId: document.id, pageId: page.id)
                                }
                            )
                        }
                    }
                    .padding(14)
                }
                .background(Color(.systemGroupedBackground))
            }

            // Bottom Add Pages Toolbar
            HStack(spacing: 10) {
                if VNDocumentCameraViewController.isSupported {
                    Button {
                        showCameraAdd = true
                    } label: {
                        Label("Scan More", systemImage: "camera.viewfinder")
                            .font(.caption.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 8)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.06, green: 0.24, blue: 0.48))
                }

                Button {
                    showPhotosAdd = true
                } label: {
                    Label("+ Photos", systemImage: "photo.on.rectangle.angled")
                        .font(.caption.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .buttonStyle(.bordered)

                Button {
                    showPdfImportAdd = true
                } label: {
                    Label("+ PDF", systemImage: "doc.badge.plus")
                        .font(.caption.weight(.bold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .buttonStyle(.bordered)
            }
            .padding(10)
            .background(Color(.systemBackground))
        }
        .sheet(isPresented: Binding(
            get: { editingPageIndex != nil && editingPageIndex! < document.pages.count },
            set: { if !$0 { editingPageIndex = nil } }
        )) {
            if let idx = editingPageIndex, idx < document.pages.count {
                PageEditorView(
                    page: $document.pages[idx],
                    store: store,
                    onApplyFilterToAll: { chosenFilter in
                        for i in document.pages.indices {
                            document.pages[i].filter = chosenFilter
                        }
                        store.save()
                        statusMessage = "✅ Applied '\(chosenFilter.rawValue)' filter to all \(document.pages.count) pages."
                    },
                    onChanged: {
                        document.updatedAt = Date()
                        if !document.pages[idx].signatures.isEmpty && document.category == .general {
                            document.category = .signed
                        }
                        store.save()
                    }
                )
            }
        }
        .sheet(isPresented: $showCameraAdd) {
            DocumentCameraSheet(
                onScanned: { imgs in
                    store.appendPages(to: document.id, images: imgs)
                    autoSyncIfEnabled()
                },
                onCancel: {}
            )
        }
        .sheet(isPresented: $showPhotosAdd) {
            MultiPhotoPickerSheet(selectionLimit: 20) { imgs in
                store.appendPages(to: document.id, images: imgs)
                autoSyncIfEnabled()
            }
        }
        .sheet(isPresented: $showPdfImportAdd) {
            FileImportPicker(types: [.pdf, .image]) { url in
                if url.pathExtension.lowercased() == "pdf" {
                    let imgs = ImageFilterEngine.renderImagesFromPDF(url: url)
                    if !imgs.isEmpty {
                        store.appendPages(to: document.id, images: imgs, filter: .original)
                        autoSyncIfEnabled()
                    }
                } else if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
                    store.appendPages(to: document.id, images: [img])
                    autoSyncIfEnabled()
                }
            }
        }
        .sheet(item: $shareItem) { item in
            ActivityShareSheet(items: item.items)
        }
    }

    private func exportPdfAndShare() {
        isExporting = true
        let docCopy = document
        let quality = selectedQuality
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let res = try ImageFilterEngine.generatePDF(for: docCopy, store: store, quality: quality)
                let kb = max(1, res.data.count / 1024)
                DispatchQueue.main.async {
                    self.isExporting = false
                    self.statusMessage = "✅ PDF ready: \(res.url.lastPathComponent) (\(kb) KB) — saved in Files -> Ocan Scanner -> ocan scaner"
                    self.shareItem = ShareItemWrapper(items: [res.url])
                }
            } catch {
                DispatchQueue.main.async {
                    self.isExporting = false
                    self.statusMessage = "❌ Export failed: \(error.localizedDescription)"
                }
            }
        }
    }

    private func exportFirstPageAsJpeg() {
        guard let page = document.pages.first, let raw = store.loadRawPageImage(fileName: page.imageFileName) else { return }
        let rendered = ImageFilterEngine.renderCompositePage(rawImage: raw, page: page, store: store, maxDimension: 1800)
        guard let jpeg = rendered.jpegData(compressionQuality: 0.85) else { return }
        let safe = document.title.replacingOccurrences(of: "[^A-Za-z0-9 _-]+", with: "_", options: .regularExpression)
        let out = OcanStore.exportedDocsFolderURL().appendingPathComponent("\(safe.isEmpty ? "Ocan_Page" : safe).jpg")
        try? jpeg.write(to: out, options: .atomic)
        statusMessage = "✅ Saved JPEG (\(max(1, jpeg.count / 1024)) KB)"
        shareItem = ShareItemWrapper(items: [out])
    }

    private func syncNowToDrive() {
        driveSync.syncDocumentAndJson(doc: document, store: store, quality: selectedQuality) { _, msg in
            statusMessage = msg
        }
    }

    private func autoSyncIfEnabled() {
        if driveSync.autoSyncEnabled && driveSync.isConfigured {
            driveSync.syncDocumentAndJson(doc: document, store: store, quality: selectedQuality) { _, msg in
                statusMessage = msg
            }
        }
    }
}

private struct PageThumbnailCard: View {
    let pageIndex: Int
    let totalPages: Int
    let page: ScanPage
    @ObservedObject var store: OcanStore
    let onEdit: () -> Void
    let onMoveLeft: () -> Void
    let onMoveRight: () -> Void
    let onDelete: () -> Void

    @State private var thumb: UIImage? = nil

    var body: some View {
        VStack(spacing: 8) {
            ZStack(alignment: .topTrailing) {
                Group {
                    if let img = thumb {
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFit()
                    } else {
                        Rectangle()
                            .fill(Color(.secondarySystemBackground))
                            .overlay(ProgressView())
                    }
                }
                .frame(height: 240)
                .frame(maxWidth: .infinity)
                .background(Color.white)
                .cornerRadius(10)
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.gray.opacity(0.25)))
                .onTapGesture { onEdit() }

                // Badges for Signature / Text count
                HStack(spacing: 4) {
                    if !page.signatures.isEmpty {
                        Label("\(page.signatures.count)", systemImage: "signature")
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(Color.blue)
                            .foregroundColor(.white)
                            .cornerRadius(6)
                    }
                    if !page.textAnnotations.isEmpty {
                        Label("\(page.textAnnotations.count)", systemImage: "textformat")
                            .font(.caption2.weight(.bold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(Color.purple)
                            .foregroundColor(.white)
                            .cornerRadius(6)
                    }
                }
                .padding(8)
            }

            HStack(spacing: 6) {
                Text("Page \(pageIndex + 1)")
                    .font(.caption.weight(.bold))
                Spacer()
                Button {
                    onEdit()
                } label: {
                    Label("Sign / Text / Edit", systemImage: "pencil.and.outline")
                        .font(.caption2.weight(.bold))
                }
                .buttonStyle(.borderedProminent)
                .tint(Color(red: 0.06, green: 0.24, blue: 0.48))
            }

            HStack(spacing: 8) {
                Button { onMoveLeft() } label: { Image(systemName: "arrow.left") }
                    .buttonStyle(.bordered)
                    .disabled(pageIndex == 0)

                Button { onMoveRight() } label: { Image(systemName: "arrow.right") }
                    .buttonStyle(.bordered)
                    .disabled(pageIndex + 1 >= totalPages)

                Spacer()
                Text(page.filter.rawValue)
                    .font(.caption2)
                    .foregroundColor(.secondary)

                Button(role: .destructive) { onDelete() } label: {
                    Image(systemName: "trash")
                }
                .buttonStyle(.borderless)
            }
        }
        .padding(10)
        .background(Color(.systemBackground))
        .cornerRadius(14)
        .shadow(color: .black.opacity(0.06), radius: 4, y: 2)
        .onAppear { loadThumb() }
        .onChange(of: page) { _ in loadThumb() }
    }

    private func loadThumb() {
        let p = page
        DispatchQueue.global(qos: .userInitiated).async {
            guard let raw = store.loadRawPageImage(fileName: p.imageFileName) else { return }
            let rendered = ImageFilterEngine.renderCompositePage(rawImage: raw, page: p, store: store, maxDimension: 520)
            DispatchQueue.main.async { self.thumb = rendered }
        }
    }
}

private struct ShareItemWrapper: Identifiable {
    let id = UUID()
    let items: [Any]
}
