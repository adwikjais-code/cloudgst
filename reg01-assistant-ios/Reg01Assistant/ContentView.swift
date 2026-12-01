import SwiftUI
import UIKit
import UniformTypeIdentifiers

enum LeftPaneTab: String, CaseIterable, Identifiable {
    case smartDocs = "Smart Docs"
    case form = "Full Form"
    case docs = "Files & NOC"
    case drafts = "Drafts"

    var id: String { rawValue }
}

struct ContentView: View {
    @StateObject private var store = DraftStore()
    @StateObject private var portal = PortalController()

    @Environment(\.horizontalSizeClass) private var hSizeClass
    @State private var leftTab: LeftPaneTab = .smartDocs
    @State private var compactShowPortal: Bool = false
    @State private var portalFullscreen: Bool = false
    @State private var searchQuery: String = ""
    @State private var showExportShare: URL?
    @State private var showImportBackup = false
    @State private var backupMessage: String?

    var body: some View {
        Group {
            if hSizeClass == .regular {
                iPadSplitWorkspace
            } else {
                compactWorkspace
            }
        }
        .sheet(item: Binding(
            get: { showExportShare.map { ExportURLItem(url: $0) } },
            set: { if $0 == nil { showExportShare = nil } }
        )) { item in
            ShareSheet(items: [item.url])
        }
        .sheet(isPresented: $showImportBackup) {
            FileImportSheet(types: [.json]) { url in
                if let data = try? Data(contentsOf: url) {
                    let count = store.importBackupJSON(data)
                    backupMessage = count > 0 ? "✅ Imported \(count) client drafts!" : "ℹ️ No new drafts found in JSON."
                }
            }
        }
    }

    // MARK: - iPad Side-by-Side Split Workspace
    private var iPadSplitWorkspace: some View {
        HStack(spacing: 0) {
            if !portalFullscreen {
                leftWorkspacePane
                    .frame(width: 430)
                Divider()
            }
            portalPane
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea(.keyboard, edges: .bottom)
    }

    // MARK: - Compact (Portrait / iPhone) Workspace
    private var compactWorkspace: some View {
        VStack(spacing: 0) {
            Picker("Mode", selection: $compactShowPortal) {
                Text("Form & Docs").tag(false)
                Text("GST Portal ⚡").tag(true)
            }
            .pickerStyle(.segmented)
            .padding(8)
            .background(Color(.secondarySystemBackground))

            if compactShowPortal {
                portalPane
            } else {
                leftWorkspacePane
            }
        }
    }

    // MARK: - Left Pane (Drafts / Form / Docs & NOC)
    private var leftWorkspacePane: some View {
        VStack(spacing: 0) {
            // Brand Header
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    Text("GST REG-01 Assistant")
                        .font(.headline.weight(.bold))
                        .foregroundColor(.white)
                    if let cur = store.selectedDraft {
                        Text("Active: \(cur.displayTitle) · \(cur.status.rawValue)")
                            .font(.caption2)
                            .foregroundColor(.white.opacity(0.85))
                            .lineLimit(1)
                    }
                }
                Spacer()
                Button {
                    _ = store.createNewEtsyCarpetDraft()
                    leftTab = .smartDocs
                } label: {
                    Label("New", systemImage: "plus.circle.fill")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color.green)
                        .foregroundColor(.white)
                        .cornerRadius(8)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Color(red: 0.07, green: 0.15, blue: 0.36))

            Picker("Section", selection: $leftTab) {
                ForEach(LeftPaneTab.allCases) { t in
                    Text(t.rawValue).tag(t)
                }
            }
            .pickerStyle(.segmented)
            .padding(8)
            .background(Color(.secondarySystemBackground))

            if let msg = backupMessage {
                Text(msg)
                    .font(.caption.weight(.semibold))
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.green.opacity(0.15))
            }

            switch leftTab {
            case .smartDocs:
                if let idx = store.index(of: store.selectedDraftId) {
                    SmartDocIntakeView(
                        draft: $store.drafts[idx],
                        onSave: { store.save() },
                        onFillPortal: {
                            if let active = store.selectedDraft {
                                if hSizeClass != .regular { compactShowPortal = true }
                                portal.fill(draft: active, target: .auto)
                            }
                        },
                        onOpenFullForm: { leftTab = .form }
                    )
                } else {
                    Text("Tap + New to create a client draft.")
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            case .drafts:
                draftsListView
            case .form:
                if let idx = store.index(of: store.selectedDraftId) {
                    DraftFormView(
                        draft: $store.drafts[idx],
                        onSave: { store.save() },
                        onGenerateNoc: { leftTab = .docs }
                    )
                } else {
                    Text("Tap + New to create a client draft.")
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            case .docs:
                if let active = store.selectedDraft {
                    DocsAndNocToolsView(draft: active)
                }
            }
        }
    }

    private var draftsListView: some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "magnifyingglass").foregroundColor(.secondary)
                TextField("Search client, PAN, TRN...", text: $searchQuery)
                    .textFieldStyle(.plain)
            }
            .padding(8)
            .background(Color(.systemBackground))
            .cornerRadius(8)
            .padding(10)

            List {
                ForEach(filteredDrafts) { d in
                    let isSel = d.id == store.selectedDraftId
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(d.displayTitle)
                                .font(.subheadline.weight(.bold))
                            Spacer()
                            Text(d.status.rawValue)
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(statusColor(d.status).opacity(0.16))
                                .foregroundColor(statusColor(d.status))
                                .cornerRadius(6)
                        }
                        HStack(spacing: 8) {
                            if !d.pan.isEmpty { Text("PAN: \(d.pan)").font(.caption2).foregroundColor(.secondary) }
                            if !d.trn.isEmpty { Text("TRN: \(d.trn)").font(.caption2).foregroundColor(.blue) }
                            Text("\(d.state)").font(.caption2).foregroundColor(.secondary)
                        }
                        HStack(spacing: 8) {
                            Button("Edit") {
                                store.selectedDraftId = d.id
                                leftTab = .form
                            }
                            .buttonStyle(.bordered)
                            .font(.caption2)

                            Button("Clone Preset") {
                                _ = store.cloneAsTemplate(from: d)
                                leftTab = .smartDocs
                            }
                            .buttonStyle(.bordered)
                            .font(.caption2)

                            Spacer()
                            Button(role: .destructive) {
                                store.delete(id: d.id)
                            } label: {
                                Image(systemName: "trash")
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                    .padding(.vertical, 4)
                    .listRowBackground(isSel ? Color.blue.opacity(0.08) : Color(.systemBackground))
                    .onTapGesture {
                        store.selectedDraftId = d.id
                    }
                }
            }
            .listStyle(.plain)

            // Backup / Restore JSON Footer (for future CloudGST migration too!)
            HStack(spacing: 10) {
                Button {
                    if let data = store.exportBackupJSON() {
                        let url = DraftStore.docsFolderURL().appendingPathComponent("GST_REG01_Drafts_Backup.json")
                        try? data.write(to: url, options: .atomic)
                        showExportShare = url
                    }
                } label: {
                    Label("Export Backup JSON", systemImage: "square.and.arrow.up")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)

                Button {
                    showImportBackup = true
                } label: {
                    Label("Import JSON", systemImage: "square.and.arrow.down")
                        .font(.caption.weight(.semibold))
                }
                .buttonStyle(.bordered)
            }
            .padding(10)
            .frame(maxWidth: .infinity)
            .background(Color(.secondarySystemBackground))
        }
    }

    // MARK: - Right Pane (Live GST Portal + 1-Click Auto-Fill Toolbar)
    private var portalPane: some View {
        VStack(spacing: 0) {
            // Top Action Bar
            HStack(spacing: 6) {
                if hSizeClass == .regular {
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) { portalFullscreen.toggle() }
                    } label: {
                        Image(systemName: portalFullscreen ? "sidebar.left" : "arrow.up.left.and.arrow.down.right")
                            .padding(7)
                            .background(Color.white.opacity(0.16))
                            .foregroundColor(.white)
                            .cornerRadius(8)
                    }
                }

                Button { portal.goBack() } label: {
                    Image(systemName: "chevron.left")
                        .padding(7)
                        .background(Color.white.opacity(0.14))
                        .foregroundColor(.white)
                        .cornerRadius(8)
                }

                Button { portal.reload() } label: {
                    Image(systemName: portal.isLoading ? "hourglass" : "arrow.clockwise")
                        .padding(7)
                        .background(Color.white.opacity(0.14))
                        .foregroundColor(.white)
                        .cornerRadius(8)
                }

                Button { portal.loadRegHome() } label: {
                    Text("REG-01")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 7)
                        .background(Color.white.opacity(0.14))
                        .foregroundColor(.white)
                        .cornerRadius(8)
                }

                Spacer()

                // GIANT 1-Click Smart Fill Button
                Button {
                    if let active = store.selectedDraft {
                        portal.fill(draft: active, target: .auto)
                    }
                } label: {
                    Label("Fill This Tab", systemImage: "bolt.fill")
                        .font(.subheadline.weight(.bold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(Color(red: 0.09, green: 0.64, blue: 0.29))
                        .foregroundColor(.white)
                        .cornerRadius(9)
                }

                // Explicit Tab Picker Menu
                Menu {
                    ForEach(Reg01TargetTab.allCases) { t in
                        Button(t.rawValue) {
                            if let active = store.selectedDraft {
                                portal.fill(draft: active, target: t)
                            }
                        }
                    }
                } label: {
                    Label("Tab", systemImage: "list.bullet")
                        .font(.caption.weight(.bold))
                        .padding(.horizontal, 9)
                        .padding(.vertical, 7)
                        .background(Color.blue)
                        .foregroundColor(.white)
                        .cornerRadius(8)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Color(red: 0.06, green: 0.11, blue: 0.24))

            // Quick Copy Reference Strip (1-tap copy PAN, Email, Mobile, TRN, PIN)
            if let active = store.selectedDraft {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        quickCopyPill("PAN", active.pan)
                        quickCopyPill("Email", active.email)
                        quickCopyPill("Mobile", active.mobile)
                        quickCopyPill("TRN", active.trn)
                        quickCopyPill("PIN", active.ppobPinCode)
                        quickCopyPill("HSN", active.hsnCodes.map(\.code).joined(separator: ","))
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                }
                .background(Color(.secondarySystemBackground))
            }

            // Fill Status Toast Banner
            if let banner = portal.lastFillBanner {
                HStack {
                    Text(banner)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(.white)
                        .lineLimit(2)
                    Spacer()
                    Button {
                        portal.lastFillBanner = nil
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundColor(.white.opacity(0.85))
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(banner.hasPrefix("✅") ? Color(red: 0.02, green: 0.45, blue: 0.30) : Color(red: 0.14, green: 0.28, blue: 0.56))
            }

            // Live GST REG-01 Portal WebView
            PortalWebView(controller: portal)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder
    private func quickCopyPill(_ label: String, _ value: String) -> some View {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            Button {
                UIPasteboard.general.string = trimmed
                portal.lastFillBanner = "📋 Copied \(label): \(trimmed)"
            } label: {
                Text("\(label): \(trimmed)")
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Color(.systemBackground))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color.gray.opacity(0.3)))
                    .cornerRadius(6)
            }
            .buttonStyle(.plain)
        }
    }

    private var filteredDrafts: [Reg01Draft] {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if q.isEmpty { return store.drafts }
        return store.drafts.filter { d in
            d.displayTitle.lowercased().contains(q)
            || d.legalName.lowercased().contains(q)
            || d.pan.lowercased().contains(q)
            || d.trn.lowercased().contains(q)
            || d.district.lowercased().contains(q)
        }
    }

    private func statusColor(_ status: Reg01Status) -> Color {
        switch status {
        case .draft: return .gray
        case .trnGenerated: return .orange
        case .submitted: return .blue
        case .approved: return .green
        }
    }
}

private struct ExportURLItem: Identifiable {
    let id = UUID()
    let url: URL
}
