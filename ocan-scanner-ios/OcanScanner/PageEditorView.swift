import SwiftUI
import UIKit

enum PageEditTool: String, CaseIterable, Identifiable {
    case filter = "Filter"
    case adjust = "Adjust"
    case signature = "Signature"
    case text = "Add Text"
    case ocr = "OCR Text"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .filter: return "wand.and.stars"
        case .adjust: return "slider.horizontal.3"
        case .signature: return "signature"
        case .text: return "textformat"
        case .ocr: return "doc.text.viewfinder"
        }
    }
}

struct PageEditorView: View {
    @Binding var page: ScanPage
    @ObservedObject var store: OcanStore
    var onApplyFilterToAll: ((ScanFilter) -> Void)? = nil
    var onChanged: () -> Void

    @Environment(\.presentationMode) private var presentationMode

    @State private var activeTool: PageEditTool = .filter
    @State private var previewImage: UIImage? = nil
    @State private var selectedSigId: UUID? = nil
    @State private var selectedTextId: UUID? = nil
    @State private var showSignaturePicker: Bool = false
    @State private var showTextEditorSheet: Bool = false
    @State private var editingTextDraft: TextAnnotation = TextAnnotation(text: "")
    @State private var isEditingExistingText: Bool = false
    @State private var isRunningOcr: Bool = false
    @State private var ocrBanner: String? = nil

    var body: some View {
        NavigationView {
            VStack(spacing: 0) {
                // Interactive Page Canvas with Draggable Signatures & Text
                GeometryReader { outer in
                    ZStack {
                        Color(red: 0.11, green: 0.13, blue: 0.17)

                        if let baseImg = previewImage {
                            let fit = aspectFitSize(imageSize: baseImg.size, container: CGSize(width: max(outer.size.width - 28, 100), height: max(outer.size.height - 28, 100)))
                            ZStack {
                                Image(uiImage: baseImg)
                                    .resizable()
                                    .frame(width: fit.width, height: fit.height)
                                    .shadow(color: .black.opacity(0.45), radius: 10, y: 4)

                                // Draggable Signature Overlays
                                ForEach($page.signatures) { $sig in
                                    DraggableSignatureOverlay(
                                        placement: $sig,
                                        image: store.loadSignatureImage(id: sig.signatureId),
                                        pageSize: fit,
                                        isSelected: selectedSigId == sig.id,
                                        onSelect: {
                                            selectedSigId = sig.id
                                            selectedTextId = nil
                                            activeTool = .signature
                                        },
                                        onEndDrag: { onChanged() }
                                    )
                                }

                                // Draggable Text Overlays
                                ForEach($page.textAnnotations) { $note in
                                    DraggableTextOverlay(
                                        note: $note,
                                        pageSize: fit,
                                        isSelected: selectedTextId == note.id,
                                        onSelect: {
                                            selectedTextId = note.id
                                            selectedSigId = nil
                                            activeTool = .text
                                        },
                                        onDoubleTap: {
                                            editingTextDraft = note
                                            isEditingExistingText = true
                                            showTextEditorSheet = true
                                        },
                                        onEndDrag: { onChanged() }
                                    )
                                }
                            }
                            .frame(width: fit.width, height: fit.height)
                            .clipped()
                            .onTapGesture {
                                selectedSigId = nil
                                selectedTextId = nil
                            }
                        } else {
                            ProgressView("Rendering page...")
                                .tint(.white)
                                .foregroundColor(.white)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }

                // Active Tool Control Panel
                VStack(spacing: 10) {
                    toolPanelContent
                        .padding(.horizontal, 14)
                        .padding(.top, 10)

                    Divider()

                    // Bottom Mode Selector Tabs
                    HStack(spacing: 4) {
                        ForEach(PageEditTool.allCases) { tool in
                            let isOn = activeTool == tool
                            Button {
                                activeTool = tool
                            } label: {
                                VStack(spacing: 3) {
                                    Image(systemName: tool.icon)
                                        .font(.system(size: 16, weight: .semibold))
                                    Text(tool.rawValue)
                                        .font(.caption2.weight(.semibold))
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                                .foregroundColor(isOn ? Color(red: 0.05, green: 0.34, blue: 0.65) : .secondary)
                                .background(isOn ? Color.blue.opacity(0.12) : Color.clear)
                                .cornerRadius(10)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.bottom, 8)
                }
                .background(Color(.systemBackground))
            }
            .navigationTitle("Edit Page")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarLeading) {
                    Button {
                        page.rotationDegrees = (page.rotationDegrees + 90) % 360
                        refreshPreview()
                        onChanged()
                    } label: {
                        Label("Rotate", systemImage: "rotate.right")
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save & Done") {
                        onChanged()
                        presentationMode.wrappedValue.dismiss()
                    }
                    .font(.body.weight(.bold))
                }
            }
            .onAppear { refreshPreview() }
            .sheet(isPresented: $showSignaturePicker) {
                SignatureStudioView(store: store) { pickedSig in
                    let placement = SignaturePlacement(signatureId: pickedSig.id, x: 0.72, y: 0.80, widthRatio: 0.28, rotationDegrees: 0)
                    page.signatures.append(placement)
                    selectedSigId = placement.id
                    selectedTextId = nil
                    onChanged()
                }
            }
            .sheet(isPresented: $showTextEditorSheet) {
                TextAnnotationComposerSheet(
                    draft: $editingTextDraft,
                    isEditing: isEditingExistingText,
                    onSave: { saved in
                        if isEditingExistingText, let idx = page.textAnnotations.firstIndex(where: { $0.id == saved.id }) {
                            page.textAnnotations[idx] = saved
                        } else {
                            page.textAnnotations.append(saved)
                        }
                        selectedTextId = saved.id
                        selectedSigId = nil
                        onChanged()
                    }
                )
            }
        }
        .navigationViewStyle(.stack)
    }

    // MARK: - Tool Panels
    @ViewBuilder
    private var toolPanelContent: some View {
        switch activeTool {
        case .filter:
            VStack(spacing: 8) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(ScanFilter.allCases) { f in
                            let on = page.filter == f
                            Button {
                                page.filter = f
                                refreshPreview()
                                onChanged()
                            } label: {
                                Text(f.rawValue)
                                    .font(.caption.weight(.bold))
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(on ? Color(red: 0.06, green: 0.24, blue: 0.48) : Color(.secondarySystemBackground))
                                    .foregroundColor(on ? .white : .primary)
                                    .cornerRadius(10)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if let applyAll = onApplyFilterToAll {
                    Button {
                        applyAll(page.filter)
                    } label: {
                        Label("Apply '\(page.filter.rawValue)' Filter to All Pages", systemImage: "rectangle.stack")
                            .font(.caption.weight(.semibold))
                    }
                    .buttonStyle(.bordered)
                }
            }

        case .adjust:
            VStack(spacing: 6) {
                HStack {
                    Text("Brightness").font(.caption).frame(width: 74, alignment: .leading)
                    Slider(value: $page.brightness, in: -0.25...0.25) { editing in
                        if !editing { refreshPreview(); onChanged() }
                    }
                    Button("Reset") {
                        page.brightness = 0.0
                        page.contrast = 1.0
                        refreshPreview()
                        onChanged()
                    }
                    .font(.caption2)
                    .buttonStyle(.bordered)
                }
                HStack {
                    Text("Contrast").font(.caption).frame(width: 74, alignment: .leading)
                    Slider(value: $page.contrast, in: 0.7...1.5) { editing in
                        if !editing { refreshPreview(); onChanged() }
                    }
                }
            }

        case .signature:
            VStack(spacing: 8) {
                HStack(spacing: 10) {
                    Button {
                        showSignaturePicker = true
                    } label: {
                        Label("Add / Draw Signature", systemImage: "plus.circle.fill")
                            .font(.subheadline.weight(.bold))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.06, green: 0.24, blue: 0.48))

                    if let selId = selectedSigId, let idx = page.signatures.firstIndex(where: { $0.id == selId }) {
                        Button(role: .destructive) {
                            page.signatures.remove(at: idx)
                            selectedSigId = nil
                            onChanged()
                        } label: {
                            Label("Remove", systemImage: "trash")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.bordered)
                    }
                    Spacer()
                }

                if let selId = selectedSigId, let idx = page.signatures.firstIndex(where: { $0.id == selId }) {
                    HStack(spacing: 12) {
                        Text("Size").font(.caption).foregroundColor(.secondary)
                        Slider(value: $page.signatures[idx].widthRatio, in: 0.10...0.75) { editing in
                            if !editing { onChanged() }
                        }
                        Text("Rotate").font(.caption).foregroundColor(.secondary)
                        Slider(value: $page.signatures[idx].rotationDegrees, in: -45...45) { editing in
                            if !editing { onChanged() }
                        }
                    }
                    Text("Drag the signature anywhere on the page to position it.")
                        .font(.caption2)
                        .foregroundColor(.secondary)
                } else {
                    Text(page.signatures.isEmpty ? "Tap 'Add / Draw Signature' to sign this page." : "Tap any signature on the page to resize, rotate, drag, or delete it.")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
            }

        case .text:
            VStack(spacing: 8) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        Button {
                            editingTextDraft = TextAnnotation(text: "", x: 0.5, y: 0.5, fontSize: 26, color: .navy, isBold: true, boxStyle: .transparent)
                            isEditingExistingText = false
                            showTextEditorSheet = true
                        } label: {
                            Label("+ Custom Text", systemImage: "plus.bubble.fill")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.06, green: 0.24, blue: 0.48))

                        // 1-Tap Office / GST Quick Stamps
                        quickStampButton("Self Attested", style: .stampBorder, color: .navy)
                        quickStampButton("True Copy", style: .stampBorder, color: .blue)
                        quickStampButton("Date: \(todayStamp())", style: .whiteCover, color: .black)
                        quickStampButton("PAID", style: .stampBorder, color: .green)
                        quickStampButton("VERIFIED", style: .stampBorder, color: .red)
                    }
                }

                if let selId = selectedTextId, let idx = page.textAnnotations.firstIndex(where: { $0.id == selId }) {
                    HStack(spacing: 8) {
                        Text("Size").font(.caption).foregroundColor(.secondary)
                        Slider(value: $page.textAnnotations[idx].fontSize, in: 12...54) { editing in
                            if !editing { onChanged() }
                        }
                        Button {
                            editingTextDraft = page.textAnnotations[idx]
                            isEditingExistingText = true
                            showTextEditorSheet = true
                        } label: {
                            Label("Edit", systemImage: "pencil")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.bordered)

                        Button(role: .destructive) {
                            page.textAnnotations.remove(at: idx)
                            selectedTextId = nil
                            onChanged()
                        } label: {
                            Image(systemName: "trash")
                        }
                        .buttonStyle(.bordered)
                    }
                } else {
                    Text("Tap '+ Custom Text' or a Quick Stamp above. Drag text anywhere on the page; double-tap to edit.")
                        .font(.caption2)
                        .foregroundColor(.secondary)
                }
            }

        case .ocr:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Button {
                        runOcrNow()
                    } label: {
                        Label(isRunningOcr ? "Reading Text..." : "Extract Text (OCR)", systemImage: "text.viewfinder")
                            .font(.subheadline.weight(.bold))
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(isRunningOcr)

                    if !page.ocrText.isEmpty {
                        Button {
                            UIPasteboard.general.string = page.ocrText
                            ocrBanner = "✅ Copied extracted text to clipboard!"
                        } label: {
                            Label("Copy All", systemImage: "doc.on.doc")
                                .font(.caption.weight(.bold))
                        }
                        .buttonStyle(.bordered)
                    }
                    Spacer()
                }
                if let banner = ocrBanner {
                    Text(banner).font(.caption2.weight(.semibold)).foregroundColor(.green)
                }
                if !page.ocrText.isEmpty {
                    ScrollView {
                        Text(page.ocrText)
                            .font(.caption)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(8)
                    }
                    .frame(height: 82)
                    .background(Color(.secondarySystemBackground))
                    .cornerRadius(8)
                }
            }
        }
    }

    private func quickStampButton(_ label: String, style: TextBoxStyle, color: AnnotationColor) -> some View {
        Button {
            let note = TextAnnotation(
                text: label,
                x: 0.50,
                y: 0.78,
                fontSize: 24,
                color: color,
                isBold: true,
                boxStyle: style,
                rotationDegrees: style == .stampBorder ? -6 : 0
            )
            page.textAnnotations.append(note)
            selectedTextId = note.id
            selectedSigId = nil
            onChanged()
        } label: {
            Text(label)
                .font(.caption2.weight(.bold))
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(color.swiftColor.opacity(0.12))
                .foregroundColor(color.swiftColor)
                .cornerRadius(8)
        }
        .buttonStyle(.plain)
    }

    private func todayStamp() -> String {
        let f = DateFormatter()
        f.dateFormat = "dd/MM/yyyy"
        return f.string(from: Date())
    }

    private func refreshPreview() {
        let currentPage = page
        DispatchQueue.global(qos: .userInitiated).async {
            guard let raw = store.loadRawPageImage(fileName: currentPage.imageFileName) else { return }
            let rendered = ImageFilterEngine.processBasePage(rawImage: raw, page: currentPage, maxPreviewDimension: 1400)
            DispatchQueue.main.async {
                self.previewImage = rendered
            }
        }
    }

    private func runOcrNow() {
        guard let img = previewImage else { return }
        isRunningOcr = true
        ocrBanner = nil
        ImageFilterEngine.recognizeText(in: img) { text in
            isRunningOcr = false
            if text.isEmpty {
                ocrBanner = "ℹ️ No readable text detected on this page."
            } else {
                page.ocrText = text
                ocrBanner = "✅ Extracted \(text.count) characters (offline)."
                onChanged()
            }
        }
    }

    private func aspectFitSize(imageSize: CGSize, container: CGSize) -> CGSize {
        guard imageSize.width > 0, imageSize.height > 0 else { return container }
        let ratio = min(container.width / imageSize.width, container.height / imageSize.height)
        return CGSize(width: imageSize.width * ratio, height: imageSize.height * ratio)
    }
}

// MARK: - Draggable Signature Overlay
private struct DraggableSignatureOverlay: View {
    @Binding var placement: SignaturePlacement
    let image: UIImage?
    let pageSize: CGSize
    let isSelected: Bool
    let onSelect: () -> Void
    let onEndDrag: () -> Void

    @State private var dragStart: CGPoint? = nil

    var body: some View {
        let w = max(36, pageSize.width * CGFloat(placement.widthRatio))
        let aspect: CGFloat = (image != nil && image!.size.width > 0) ? (image!.size.height / image!.size.width) : 0.4
        let h = w * aspect

        Group {
            if let img = image {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFit()
                    .frame(width: w, height: h)
            } else {
                Text("Signature")
                    .font(.caption)
                    .padding(6)
                    .background(Color.white.opacity(0.8))
            }
        }
        .padding(4)
        .overlay(
            RoundedRectangle(cornerRadius: 6)
                .stroke(isSelected ? Color.blue : Color.clear, style: StrokeStyle(lineWidth: 2, dash: [5]))
        )
        .rotationEffect(.degrees(placement.rotationDegrees))
        .position(x: pageSize.width * CGFloat(placement.x), y: pageSize.height * CGFloat(placement.y))
        .gesture(
            DragGesture(minimumDistance: 1)
                .onChanged { val in
                    onSelect()
                    if dragStart == nil {
                        dragStart = CGPoint(x: pageSize.width * CGFloat(placement.x), y: pageSize.height * CGFloat(placement.y))
                    }
                    if let start = dragStart {
                        let nx = min(max((start.x + val.translation.width) / max(pageSize.width, 1), 0.05), 0.95)
                        let ny = min(max((start.y + val.translation.height) / max(pageSize.height, 1), 0.05), 0.95)
                        placement.x = Double(nx)
                        placement.y = Double(ny)
                    }
                }
                .onEnded { _ in
                    dragStart = nil
                    onEndDrag()
                }
        )
        .onTapGesture { onSelect() }
    }
}

// MARK: - Draggable Text Annotation Overlay
private struct DraggableTextOverlay: View {
    @Binding var note: TextAnnotation
    let pageSize: CGSize
    let isSelected: Bool
    let onSelect: () -> Void
    let onDoubleTap: () -> Void
    let onEndDrag: () -> Void

    @State private var dragStart: CGPoint? = nil

    var body: some View {
        let scale = pageSize.width / 1000.0
        let fontSize = max(9.0, CGFloat(note.fontSize) * scale)
        let padX = max(5.0, 11.0 * scale)
        let padY = max(3.0, 6.0 * scale)

        Text(note.text)
            .font(.system(size: fontSize, weight: note.isBold ? .bold : .regular))
            .foregroundColor(note.color.swiftColor)
            .multilineTextAlignment(.center)
            .padding(.horizontal, padX)
            .padding(.vertical, padY)
            .background(backgroundFill)
            .overlay(borderStroke)
            .overlay(
                RoundedRectangle(cornerRadius: 5)
                    .stroke(isSelected ? Color.orange : Color.clear, style: StrokeStyle(lineWidth: 2, dash: [4]))
            )
            .rotationEffect(.degrees(note.rotationDegrees))
            .position(x: pageSize.width * CGFloat(note.x), y: pageSize.height * CGFloat(note.y))
            .gesture(
                DragGesture(minimumDistance: 1)
                    .onChanged { val in
                        onSelect()
                        if dragStart == nil {
                            dragStart = CGPoint(x: pageSize.width * CGFloat(note.x), y: pageSize.height * CGFloat(note.y))
                        }
                        if let start = dragStart {
                            let nx = min(max((start.x + val.translation.width) / max(pageSize.width, 1), 0.05), 0.95)
                            let ny = min(max((start.y + val.translation.height) / max(pageSize.height, 1), 0.05), 0.95)
                            note.x = Double(nx)
                            note.y = Double(ny)
                        }
                    }
                    .onEnded { _ in
                        dragStart = nil
                        onEndDrag()
                    }
            )
            .onTapGesture(count: 2) { onDoubleTap() }
            .onTapGesture(count: 1) { onSelect() }
    }

    @ViewBuilder
    private var backgroundFill: some View {
        switch note.boxStyle {
        case .transparent:
            Color.clear
        case .whiteCover:
            RoundedRectangle(cornerRadius: 4).fill(Color.white)
        case .highlight:
            RoundedRectangle(cornerRadius: 4).fill(Color(red: 1.0, green: 0.96, blue: 0.65).opacity(0.88))
        case .stampBorder:
            RoundedRectangle(cornerRadius: 5).fill(Color.white.opacity(0.75))
        }
    }

    @ViewBuilder
    private var borderStroke: some View {
        if note.boxStyle == .stampBorder {
            RoundedRectangle(cornerRadius: 5).stroke(note.color.swiftColor, lineWidth: 1.8)
        } else {
            EmptyView()
        }
    }
}

// MARK: - Custom Text & Stamp Composer Sheet
private struct TextAnnotationComposerSheet: View {
    @Binding var draft: TextAnnotation
    let isEditing: Bool
    let onSave: (TextAnnotation) -> Void

    @Environment(\.presentationMode) private var presentationMode

    var body: some View {
        NavigationView {
            Form {
                Section(header: Text("Text to Add on Document")) {
                    TextEditor(text: $draft.text)
                        .frame(minHeight: 80)
                        .disableAutocorrection(true)
                }

                Section(header: Text("Style & Formatting")) {
                    HStack {
                        Text("Font Size: \(Int(draft.fontSize)) pt")
                        Slider(value: $draft.fontSize, in: 12...54, step: 1)
                    }
                    Toggle("Bold Text", isOn: $draft.isBold)

                    HStack(spacing: 12) {
                        Text("Color")
                        Spacer()
                        ForEach(AnnotationColor.allCases) { col in
                            Circle()
                                .fill(col.swiftColor)
                                .frame(width: 26, height: 26)
                                .overlay(Circle().stroke(draft.color == col ? Color.orange : Color.clear, lineWidth: 3))
                                .onTapGesture { draft.color = col }
                        }
                    }

                    Picker("Background Style", selection: $draft.boxStyle) {
                        ForEach(TextBoxStyle.allCases) { style in
                            Text(style.rawValue).tag(style)
                        }
                    }
                    .pickerStyle(.segmented)

                    HStack {
                        Text("Tilt: \(Int(draft.rotationDegrees))°")
                        Slider(value: $draft.rotationDegrees, in: -35...35, step: 1)
                    }
                }
            }
            .navigationTitle(isEditing ? "Edit Text" : "Add Text to Page")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { presentationMode.wrappedValue.dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply") {
                        let clean = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !clean.isEmpty else { return }
                        var copy = draft
                        copy.text = clean
                        onSave(copy)
                        presentationMode.wrappedValue.dismiss()
                    }
                    .disabled(draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .navigationViewStyle(.stack)
    }
}
