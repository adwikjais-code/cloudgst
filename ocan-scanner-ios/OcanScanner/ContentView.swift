import SwiftUI
import UIKit
import VisionKit
import UniformTypeIdentifiers

struct ContentView: View {
    @StateObject private var store = OcanStore()
    @StateObject private var driveSync = DriveSyncManager()

    @Environment(\.horizontalSizeClass) private var hSizeClass

    @State private var selectedCategory: DocCategory = .all
    @State private var searchQuery: String = ""

    @State private var showCameraScan: Bool = false
    @State private var showPhotoImport: Bool = false
    @State private var showFileImport: Bool = false
    @State private var showIdCardComposer: Bool = false
    @State private var showSignatureVault: Bool = false
    @State private var showDriveSyncSheet: Bool = false
    @State private var compactDetailDocId: UUID? = nil

    var body: some View {
        Group {
            if hSizeClass == .regular {
                iPadWorkspace
            } else {
                compactWorkspace
            }
        }
        .sheet(isPresented: $showCameraScan) {
            DocumentCameraSheet(
                onScanned: { images in
                    guard !images.isEmpty else { return }
                    let doc = store.createDocument(images: images, defaultFilter: .magicColor)
                    compactDetailDocId = doc.id
                    triggerAutoSync(doc)
                },
                onCancel: {}
            )
        }
        .sheet(isPresented: $showPhotoImport) {
            MultiPhotoPickerSheet(selectionLimit: 25) { images in
                guard !images.isEmpty else { return }
                let doc = store.createDocument(images: images, defaultFilter: .magicColor)
                compactDetailDocId = doc.id
                triggerAutoSync(doc)
            }
        }
        .sheet(isPresented: $showFileImport) {
            FileImportPicker(types: [.pdf, .image]) { url in
                let name = url.deletingPathExtension().lastPathComponent
                if url.pathExtension.lowercased() == "pdf" {
                    let imgs = ImageFilterEngine.renderImagesFromPDF(url: url)
                    if !imgs.isEmpty {
                        let doc = store.createDocument(title: name, images: imgs, defaultFilter: .original)
                        compactDetailDocId = doc.id
                        triggerAutoSync(doc)
                    }
                } else if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
                    let doc = store.createDocument(title: name, images: [img], defaultFilter: .magicColor)
                    compactDetailDocId = doc.id
                    triggerAutoSync(doc)
                }
            }
        }
        .sheet(isPresented: $showIdCardComposer) {
            IdCardComposerSheet { composedImage, cardTitle in
                let doc = store.createDocument(title: cardTitle, category: .idCards, images: [composedImage], defaultFilter: .magicColor)
                compactDetailDocId = doc.id
                triggerAutoSync(doc)
            }
        }
        .sheet(isPresented: $showSignatureVault) {
            SignatureStudioView(store: store, onSelectSignature: nil)
        }
        .sheet(isPresented: $showDriveSyncSheet) {
            DriveSyncSettingsSheet(store: store, driveSync: driveSync)
        }
    }

    // MARK: - iPad Side-by-Side Split Workspace
    private var iPadWorkspace: some View {
        HStack(spacing: 0) {
            librarySidebar
                .frame(width: 370)
            Divider()
            if let selId = store.selectedDocumentId,
               let idx = store.documents.firstIndex(where: { $0.id == selId }) {
                DocumentDetailView(document: $store.documents[idx], store: store, driveSync: driveSync)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                welcomeEmptyDetail
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    // MARK: - Compact (iPhone / Split-Screen Narrow) Workspace
    private var compactWorkspace: some View {
        NavigationView {
            librarySidebar
                .navigationBarHidden(true)
        }
        .navigationViewStyle(.stack)
        .sheet(isPresented: Binding(
            get: { compactDetailDocId != nil && store.documents.contains(where: { $0.id == compactDetailDocId }) },
            set: { if !$0 { compactDetailDocId = nil } }
        )) {
            if let docId = compactDetailDocId,
               let idx = store.documents.firstIndex(where: { $0.id == docId }) {
                NavigationView {
                    DocumentDetailView(document: $store.documents[idx], store: store, driveSync: driveSync)
                        .navigationTitle(store.documents[idx].title)
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("Close") { compactDetailDocId = nil }
                            }
                        }
                }
                .navigationViewStyle(.stack)
            }
        }
    }

    // MARK: - Left Library Pane
    private var librarySidebar: some View {
        VStack(spacing: 0) {
            // Clean Brand Header (No Login, No Paywall, Direct Access)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Ocan Scanner")
                        .font(.title3.weight(.heavy))
                        .foregroundColor(.white)
                    Text("iPad Pro · Drive: ocan scaner · \(store.documents.count) docs")
                        .font(.caption2)
                        .foregroundColor(.white.opacity(0.84))
                }
                Spacer()
                Button {
                    showSignatureVault = true
                } label: {
                    Image(systemName: "signature")
                        .padding(8)
                        .background(Color.white.opacity(0.18))
                        .foregroundColor(.white)
                        .cornerRadius(9)
                }
                Button {
                    showDriveSyncSheet = true
                } label: {
                    Image(systemName: driveSync.isConfigured ? "icloud.fill" : "icloud.and.arrow.up")
                        .padding(8)
                        .background(driveSync.isConfigured ? Color.green.opacity(0.85) : Color.white.opacity(0.18))
                        .foregroundColor(.white)
                        .cornerRadius(9)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Color(red: 0.055, green: 0.24, blue: 0.31))

            // Big Quick Action Buttons
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    if VNDocumentCameraViewController.isSupported {
                        Button {
                            showCameraScan = true
                        } label: {
                            Label("Scan Camera", systemImage: "camera.viewfinder")
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.055, green: 0.36, blue: 0.44))
                    }

                    Button {
                        showPhotoImport = true
                    } label: {
                        Label("Photos", systemImage: "photo.on.rectangle")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.bordered)
                }

                HStack(spacing: 8) {
                    Button {
                        showIdCardComposer = true
                    } label: {
                        Label("ID Card 2-in-1", systemImage: "person.text.rectangle")
                            .font(.caption.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                    }
                    .buttonStyle(.bordered)

                    Button {
                        showFileImport = true
                    } label: {
                        Label("Import PDF", systemImage: "doc.badge.plus")
                            .font(.caption.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                    }
                    .buttonStyle(.bordered)
                }
            }
            .padding(10)
            .background(Color(.systemBackground))

            // Search Bar
            HStack {
                Image(systemName: "magnifyingglass").foregroundColor(.secondary)
                TextField("Search docs or OCR text...", text: $searchQuery)
                    .textFieldStyle(.plain)
                    .disableAutocorrection(true)
                if !searchQuery.isEmpty {
                    Button { searchQuery = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundColor(.secondary)
                    }
                }
            }
            .padding(8)
            .background(Color(.secondarySystemBackground))
            .cornerRadius(9)
            .padding(.horizontal, 10)
            .padding(.bottom, 8)

            // Category Filter Chips
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(DocCategory.allCases) { cat in
                        let on = selectedCategory == cat
                        Button {
                            selectedCategory = cat
                        } label: {
                            Text(cat.rawValue)
                                .font(.caption2.weight(.bold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .background(on ? Color(red: 0.055, green: 0.24, blue: 0.31) : Color(.secondarySystemBackground))
                                .foregroundColor(on ? .white : .primary)
                                .cornerRadius(14)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 10)
            }
            .padding(.bottom, 8)

            Divider()

            // Document List
            if filteredDocuments.isEmpty {
                VStack(spacing: 10) {
                    Image(systemName: "doc.text.magnifyingglass")
                        .font(.system(size: 36))
                        .foregroundColor(.secondary)
                    Text(store.documents.isEmpty ? "No scans yet.\nTap 'Scan Camera' or 'Import PDF' above!" : "No matching documents.")
                        .font(.caption)
                        .foregroundColor(.secondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding()
            } else {
                List {
                    ForEach(filteredDocuments) { doc in
                        let isSel = store.selectedDocumentId == doc.id
                        DocumentRowCard(doc: doc, store: store, isSelected: isSel)
                            .contentShape(Rectangle())
                            .onTapGesture {
                                store.selectedDocumentId = doc.id
                                if hSizeClass != .regular {
                                    compactDetailDocId = doc.id
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {
                                    store.deleteDocument(id: doc.id)
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                    }
                }
                .listStyle(.plain)
            }
        }
    }

    private var welcomeEmptyDetail: some View {
        VStack(spacing: 16) {
            Image(systemName: "doc.viewfinder.fill")
                .font(.system(size: 64))
                .foregroundColor(Color(red: 0.055, green: 0.36, blue: 0.44))
            Text("Ocan Scanner for iPad")
                .font(.title.weight(.bold))
            Text("No login · No watermark · Unlimited scans\nDraw & stamp signatures, add text anywhere, OCR, compress PDFs & auto-save to Google Drive ('ocan scaner').")
                .font(.subheadline)
                .foregroundColor(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 460)

            HStack(spacing: 12) {
                if VNDocumentCameraViewController.isSupported {
                    Button {
                        showCameraScan = true
                    } label: {
                        Label("Start Camera Scan", systemImage: "camera.viewfinder")
                            .font(.headline)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.055, green: 0.36, blue: 0.44))
                }
                Button {
                    showFileImport = true
                } label: {
                    Label("Import PDF / Image", systemImage: "doc.badge.plus")
                        .font(.headline)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(32)
        .background(Color(.systemGroupedBackground))
    }

    private var filteredDocuments: [ScanDocument] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return store.documents.filter { doc in
            let catOk = (selectedCategory == .all) || (doc.category == selectedCategory)
            if !catOk { return false }
            if q.isEmpty { return true }
            if doc.title.lowercased().contains(q) { return true }
            if doc.category.rawValue.lowercased().contains(q) { return true }
            return doc.pages.contains { $0.ocrText.lowercased().contains(q) }
        }
    }

    private func triggerAutoSync(_ doc: ScanDocument) {
        if driveSync.autoSyncEnabled && driveSync.isConfigured {
            driveSync.syncDocumentAndJson(doc: doc, store: store, quality: .balanced)
        }
    }
}

// MARK: - Document Row Card
private struct DocumentRowCard: View {
    let doc: ScanDocument
    @ObservedObject var store: OcanStore
    let isSelected: Bool

    var body: some View {
        HStack(spacing: 10) {
            if let first = doc.pages.first, let raw = store.loadRawPageImage(fileName: first.imageFileName) {
                Image(uiImage: ImageFilterEngine.downscaleIfHuge(raw, maxDimension: 180))
                    .resizable()
                    .scaledToFill()
                    .frame(width: 52, height: 68)
                    .clipped()
                    .cornerRadius(6)
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.gray.opacity(0.25)))
            } else {
                RoundedRectangle(cornerRadius: 6)
                    .fill(Color(.secondarySystemBackground))
                    .frame(width: 52, height: 68)
                    .overlay(Image(systemName: "doc").foregroundColor(.secondary))
            }

            VStack(alignment: .leading, spacing: 4) {
                Text(doc.title)
                    .font(.subheadline.weight(.bold))
                    .lineLimit(1)

                HStack(spacing: 6) {
                    Text("\(doc.pages.count) pg")
                        .font(.caption2.weight(.semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.blue.opacity(0.14))
                        .foregroundColor(.blue)
                        .cornerRadius(5)

                    Text(doc.category.rawValue)
                        .font(.caption2)
                        .foregroundColor(.secondary)

                    if doc.lastSyncedAt != nil {
                        Image(systemName: "checkmark.icloud.fill")
                            .font(.caption2)
                            .foregroundColor(.green)
                    }
                }

                Text(formatDate(doc.updatedAt))
                    .font(.caption2)
                    .foregroundColor(.secondary)
            }
            Spacer()
        }
        .padding(.vertical, 4)
        .listRowBackground(isSelected ? Color.blue.opacity(0.09) : Color(.systemBackground))
    }

    private func formatDate(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateStyle = .medium
        f.timeStyle = .short
        return f.string(from: date)
    }
}

// MARK: - ID Card 2-in-1 Composer Sheet
private struct IdCardComposerSheet: View {
    var onCreated: (UIImage, String) -> Void

    @Environment(\.presentationMode) private var presentationMode
    @State private var cardTitle: String = "ID Card (Front + Back)"
    @State private var frontImage: UIImage? = nil
    @State private var backImage: UIImage? = nil
    @State private var pickingFront: Bool = true
    @State private var showPhotoPicker: Bool = false
    @State private var showCameraPicker: Bool = false

    var body: some View {
        NavigationView {
            Form {
                Section(header: Text("ID Card Name")) {
                    TextField("e.g. Aadhaar Card / PAN Card", text: $cardTitle)
                        .disableAutocorrection(true)
                }

                Section(header: Text("1. Front Side")) {
                    if let f = frontImage {
                        Image(uiImage: f)
                            .resizable()
                            .scaledToFit()
                            .frame(maxHeight: 160)
                    }
                    HStack {
                        if VNDocumentCameraViewController.isSupported {
                            Button("Scan Front") {
                                pickingFront = true
                                showCameraPicker = true
                            }
                            .buttonStyle(.borderedProminent)
                        }
                        Button("Pick Photo") {
                            pickingFront = true
                            showPhotoPicker = true
                        }
                        .buttonStyle(.bordered)
                    }
                }

                Section(header: Text("2. Back Side")) {
                    if let b = backImage {
                        Image(uiImage: b)
                            .resizable()
                            .scaledToFit()
                            .frame(maxHeight: 160)
                    }
                    HStack {
                        if VNDocumentCameraViewController.isSupported {
                            Button("Scan Back") {
                                pickingFront = false
                                showCameraPicker = true
                            }
                            .buttonStyle(.borderedProminent)
                        }
                        Button("Pick Photo") {
                            pickingFront = false
                            showPhotoPicker = true
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            .navigationTitle("ID Card 2-in-1 A4")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { presentationMode.wrappedValue.dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Combine on A4") {
                        if let f = frontImage, let b = backImage {
                            let combined = ImageFilterEngine.composeIdCardPage(front: f, back: b)
                            onCreated(combined, cardTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "ID Card" : cardTitle)
                            presentationMode.wrappedValue.dismiss()
                        }
                    }
                    .disabled(frontImage == nil || backImage == nil)
                }
            }
            .sheet(isPresented: $showPhotoPicker) {
                MultiPhotoPickerSheet(selectionLimit: 1) { imgs in
                    if let img = imgs.first {
                        if pickingFront { frontImage = img } else { backImage = img }
                    }
                }
            }
            .sheet(isPresented: $showCameraPicker) {
                DocumentCameraSheet(
                    onScanned: { imgs in
                        if let img = imgs.first {
                            if pickingFront { frontImage = img } else { backImage = img }
                        }
                    },
                    onCancel: {}
                )
            }
        }
        .navigationViewStyle(.stack)
    }
}

// MARK: - Google Drive 'ocan scaner' Sync Settings Sheet
private struct DriveSyncSettingsSheet: View {
    @ObservedObject var store: OcanStore
    @ObservedObject var driveSync: DriveSyncManager

    @Environment(\.presentationMode) private var presentationMode
    @State private var copiedBanner: String? = nil
    @State private var exportJsonURL: URL? = nil

    var body: some View {
        NavigationView {
            Form {
                Section(header: Text("Google Drive Sync ('ocan scaner' Folder)")) {
                    Text(driveSync.lastStatus)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(driveSync.lastStatus.hasPrefix("✅") ? .green : .primary)

                    TextField("Paste Apps Script Web App URL (https://script.google.com/.../exec)", text: $driveSync.scriptURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .disableAutocorrection(true)

                    TextField("Optional Sync Secret (leave blank unless set in script)", text: $driveSync.syncSecret)
                        .textInputAutocapitalization(.never)
                        .disableAutocorrection(true)

                    Toggle("Auto-Sync PDF + JSON on every scan", isOn: $driveSync.autoSyncEnabled)

                    HStack(spacing: 10) {
                        Button {
                            driveSync.testConnection()
                        } label: {
                            Label("Test Drive Connection", systemImage: "checkmark.icloud")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(driveSync.isSyncing)

                        Button {
                            driveSync.syncJsonOnly(store: store)
                        } label: {
                            Label("Backup JSON Now", systemImage: "arrow.up.doc")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.bordered)
                        .disabled(driveSync.isSyncing)
                    }

                    Button {
                        driveSync.restoreJsonFromDrive(store: store)
                    } label: {
                        Label("Restore Metadata from Drive ('ocan scaner')", systemImage: "icloud.and.arrow.down")
                            .font(.caption.weight(.semibold))
                    }
                    .disabled(driveSync.isSyncing)
                }

                Section(header: Text("1-Time 30-Second Drive Setup (No App Login Needed!)")) {
                    Text("1. Tap 'Copy Apps Script Code' below.\n2. Open script.google.com -> New Project -> Paste -> Save.\n3. Click Deploy -> New deployment -> Web app -> Execute as: Me -> Access: Anyone -> Deploy.\n4. Copy the Web App URL and paste it above. Done forever — all PDFs + ocan_scanner_data.json will automatically save into your Google Drive folder 'ocan scaner'!")
                        .font(.caption)
                        .foregroundColor(.secondary)

                    Button {
                        UIPasteboard.general.string = DriveSyncManager.appsScriptTemplate
                        copiedBanner = "✅ Copied OCAN_SCANNER_DriveSync.gs code to clipboard!"
                    } label: {
                        Label("Copy Google Apps Script Code", systemImage: "doc.on.doc.fill")
                            .font(.subheadline.weight(.bold))
                    }

                    if let msg = copiedBanner {
                        Text(msg).font(.caption).foregroundColor(.green)
                    }
                }

                Section(header: Text("Local Files Backup (On My iPad -> Ocan Scanner -> ocan scaner)")) {
                    Button {
                        if let url = store.saveLocalBackupFile() {
                            exportJsonURL = url
                        }
                    } label: {
                        Label("Share / Export ocan_scanner_data.json", systemImage: "square.and.arrow.up")
                    }
                }
            }
            .navigationTitle("Drive Sync · ocan scaner")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { presentationMode.wrappedValue.dismiss() }
                }
            }
            .sheet(isPresented: Binding(
                get: { exportJsonURL != nil },
                set: { if !$0 { exportJsonURL = nil } }
            )) {
                if let u = exportJsonURL {
                    ActivityShareSheet(items: [u])
                }
            }
        }
        .navigationViewStyle(.stack)
    }
}
