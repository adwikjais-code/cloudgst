import SwiftUI
import UIKit

struct InkStroke: Identifiable {
    let id = UUID()
    var points: [CGPoint]
    var color: AnnotationColor
    var lineWidth: CGFloat
}

/// Draw or Import Transparent Signatures & Manage Reusable Signature Vault
struct SignatureStudioView: View {
    @ObservedObject var store: OcanStore
    var onSelectSignature: ((SavedSignature) -> Void)? = nil

    @Environment(\.presentationMode) private var presentationMode
    @State private var strokes: [InkStroke] = []
    @State private var currentPoints: [CGPoint] = []
    @State private var selectedInk: AnnotationColor = .navy
    @State private var lineWidth: CGFloat = 3.5
    @State private var signatureName: String = ""
    @State private var canvasSize: CGSize = CGSize(width: 600, height: 240)
    @State private var showPhotoImporter: Bool = false
    @State private var statusBanner: String? = nil

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let msg = statusBanner {
                        Text(msg)
                            .font(.caption.weight(.semibold))
                            .foregroundColor(.green)
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.green.opacity(0.12))
                            .cornerRadius(10)
                    }

                    // 1. Saved Signatures Library
                    if !store.savedSignatures.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(onSelectSignature != nil ? "Tap a Saved Signature to Place on Page" : "Saved Signatures (\(store.savedSignatures.count))")
                                .font(.headline)

                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 10)], spacing: 10) {
                                ForEach(store.savedSignatures) { sig in
                                    VStack(spacing: 6) {
                                        ZStack {
                                            RoundedRectangle(cornerRadius: 10)
                                                .fill(Color.white)
                                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.gray.opacity(0.28)))
                                            if let img = store.loadSignatureImage(id: sig.id) {
                                                Image(uiImage: img)
                                                    .resizable()
                                                    .scaledToFit()
                                                    .padding(8)
                                            }
                                        }
                                        .frame(height: 76)
                                        .onTapGesture {
                                            if let cb = onSelectSignature {
                                                cb(sig)
                                                presentationMode.wrappedValue.dismiss()
                                            }
                                        }

                                        HStack {
                                            Text(sig.name)
                                                .font(.caption.weight(.semibold))
                                                .lineLimit(1)
                                            Spacer()
                                            if onSelectSignature != nil {
                                                Button("Use") {
                                                    onSelectSignature?(sig)
                                                    presentationMode.wrappedValue.dismiss()
                                                }
                                                .font(.caption2.weight(.bold))
                                                .buttonStyle(.borderedProminent)
                                            }
                                            Button(role: .destructive) {
                                                store.deleteSignature(id: sig.id)
                                            } label: {
                                                Image(systemName: "trash")
                                                    .font(.caption)
                                            }
                                            .buttonStyle(.borderless)
                                        }
                                    }
                                    .padding(8)
                                    .background(Color(.secondarySystemBackground))
                                    .cornerRadius(12)
                                }
                            }
                        }
                    }

                    // 2. Draw New Signature Pad
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Label("Draw New Signature (Finger / Apple Pencil)", systemImage: "signature")
                                .font(.headline)
                            Spacer()
                            Button {
                                showPhotoImporter = true
                            } label: {
                                Label("Scan Sign from Photo", systemImage: "photo")
                                    .font(.caption.weight(.semibold))
                            }
                            .buttonStyle(.bordered)
                        }

                        // Ink color & stroke thickness
                        HStack(spacing: 12) {
                            ForEach([AnnotationColor.black, .navy, .blue, .green], id: \.self) { ink in
                                Circle()
                                    .fill(ink.swiftColor)
                                    .frame(width: 28, height: 28)
                                    .overlay(
                                        Circle()
                                            .stroke(selectedInk == ink ? Color.orange : Color.clear, lineWidth: 3)
                                    )
                                    .onTapGesture { selectedInk = ink }
                            }
                            Spacer()
                            Text("Pen")
                                .font(.caption)
                                .foregroundColor(.secondary)
                            Slider(value: $lineWidth, in: 1.5...8.0, step: 0.5)
                                .frame(width: 120)
                        }

                        // Interactive Drawing Pad
                        GeometryReader { geo in
                            ZStack {
                                RoundedRectangle(cornerRadius: 14)
                                    .fill(Color.white)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 14)
                                            .stroke(Color(red: 0.08, green: 0.24, blue: 0.48).opacity(0.45), style: StrokeStyle(lineWidth: 2, dash: [6]))
                                    )

                                if strokes.isEmpty && currentPoints.isEmpty {
                                    Text("Sign here with Apple Pencil or finger")
                                        .font(.subheadline)
                                        .foregroundColor(.gray.opacity(0.55))
                                }

                                // Completed strokes
                                ForEach(strokes) { stroke in
                                    Path { path in
                                        addSmoothPoints(stroke.points, to: &path)
                                    }
                                    .stroke(stroke.color.swiftColor, style: StrokeStyle(lineWidth: stroke.lineWidth, lineCap: .round, lineJoin: .round))
                                }

                                // Active stroke
                                Path { path in
                                    addSmoothPoints(currentPoints, to: &path)
                                }
                                .stroke(selectedInk.swiftColor, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
                            }
                            .contentShape(Rectangle())
                            .gesture(
                                DragGesture(minimumDistance: 0)
                                    .onChanged { val in
                                        canvasSize = geo.size
                                        let p = val.location
                                        if p.x >= 0 && p.y >= 0 && p.x <= geo.size.width && p.y <= geo.size.height {
                                            currentPoints.append(p)
                                        }
                                    }
                                    .onEnded { _ in
                                        if !currentPoints.isEmpty {
                                            strokes.append(InkStroke(points: currentPoints, color: selectedInk, lineWidth: lineWidth))
                                            currentPoints = []
                                        }
                                    }
                            )
                            .onAppear { canvasSize = geo.size }
                        }
                        .frame(height: 230)

                        HStack(spacing: 10) {
                            TextField("Signature label (e.g. My Sign / Stamp)", text: $signatureName)
                                .textFieldStyle(.roundedBorder)
                                .disableAutocorrection(true)

                            Button("Undo") {
                                if !strokes.isEmpty { strokes.removeLast() }
                            }
                            .buttonStyle(.bordered)
                            .disabled(strokes.isEmpty)

                            Button("Clear") {
                                strokes.removeAll()
                                currentPoints.removeAll()
                            }
                            .buttonStyle(.bordered)
                            .disabled(strokes.isEmpty)
                        }

                        Button {
                            saveDrawnSignature()
                        } label: {
                            Label(onSelectSignature != nil ? "Save & Place Signature on Page" : "Save Signature to Vault", systemImage: "checkmark.seal.fill")
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.06, green: 0.24, blue: 0.45))
                        .disabled(strokes.isEmpty)
                    }
                    .padding(14)
                    .background(Color(.systemBackground))
                    .cornerRadius(14)
                    .shadow(color: .black.opacity(0.05), radius: 4, y: 2)
                }
                .padding(14)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Signature Studio")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { presentationMode.wrappedValue.dismiss() }
                }
            }
            .sheet(isPresented: $showPhotoImporter) {
                MultiPhotoPickerSheet(selectionLimit: 1) { imgs in
                    if let first = imgs.first {
                        let cleanSig = ImageFilterEngine.extractTransparentSignature(from: first)
                        let saved = store.saveSignatureImage(cleanSig, name: signatureName.isEmpty ? "Photo Signature" : signatureName)
                        signatureName = ""
                        statusBanner = "✅ Imported signature with transparent background!"
                        if let cb = onSelectSignature {
                            cb(saved)
                            presentationMode.wrappedValue.dismiss()
                        }
                    }
                }
            }
        }
        .navigationViewStyle(.stack)
    }

    private func addSmoothPoints(_ pts: [CGPoint], to path: inout Path) {
        guard let first = pts.first else { return }
        if pts.count == 1 {
            path.addEllipse(in: CGRect(x: first.x - 1.5, y: first.y - 1.5, width: 3, height: 3))
            return
        }
        path.move(to: first)
        for i in 1..<pts.count {
            let prev = pts[i - 1]
            let curr = pts[i]
            let mid = CGPoint(x: (prev.x + curr.x) / 2.0, y: (prev.y + curr.y) / 2.0)
            path.addQuadCurve(to: mid, control: prev)
        }
        if let last = pts.last {
            path.addLine(to: last)
        }
    }

    private func saveDrawnSignature() {
        guard let rendered = renderStrokesToTransparentImage() else { return }
        let saved = store.saveSignatureImage(rendered, name: signatureName)
        strokes.removeAll()
        signatureName = ""
        statusBanner = "✅ Saved '\(saved.name)' to Signature Vault!"
        if let cb = onSelectSignature {
            cb(saved)
            presentationMode.wrappedValue.dismiss()
        }
    }

    private func renderStrokesToTransparentImage() -> UIImage? {
        let allPts = strokes.flatMap { $0.points }
        guard !allPts.isEmpty else { return nil }

        let minX = (allPts.map { $0.x }.min() ?? 0) - 18
        let maxX = (allPts.map { $0.x }.max() ?? canvasSize.width) + 18
        let minY = (allPts.map { $0.y }.min() ?? 0) - 18
        let maxY = (allPts.map { $0.y }.max() ?? canvasSize.height) + 18

        let cropW = max(60, maxX - minX)
        let cropH = max(40, maxY - minY)
        let scale: CGFloat = 2.5
        let outSize = CGSize(width: cropW * scale, height: cropH * scale)

        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: outSize, format: format)

        return renderer.image { ctx in
            ctx.cgContext.scaleBy(x: scale, y: scale)
            ctx.cgContext.translateBy(x: -minX, y: -minY)

            for stroke in strokes {
                guard let first = stroke.points.first else { continue }
                let bez = UIBezierPath()
                bez.lineWidth = stroke.lineWidth
                bez.lineCapStyle = .round
                bez.lineJoinStyle = .round
                if stroke.points.count == 1 {
                    bez.addArc(withCenter: first, radius: stroke.lineWidth / 2.0, startAngle: 0, endAngle: .pi * 2, clockwise: true)
                    stroke.color.uiColor.setFill()
                    bez.fill()
                } else {
                    bez.move(to: first)
                    for i in 1..<stroke.points.count {
                        let prev = stroke.points[i - 1]
                        let curr = stroke.points[i]
                        let mid = CGPoint(x: (prev.x + curr.x) / 2.0, y: (prev.y + curr.y) / 2.0)
                        bez.addQuadCurve(to: mid, controlPoint: prev)
                    }
                    if let last = stroke.points.last {
                        bez.addLine(to: last)
                    }
                    stroke.color.uiColor.setStroke()
                    bez.stroke()
                }
            }
        }
    }
}
