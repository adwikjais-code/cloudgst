import SwiftUI
import UIKit
import VisionKit
import UniformTypeIdentifiers

/// Native Apple Document Camera wrapper for scanning physical PAN / Aadhaar / Electricity Bill directly on iPad.
struct Reg01CameraScanSheet: UIViewControllerRepresentable {
    var onScanned: ([UIImage]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onScanned: onScanned) }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let vc = VNDocumentCameraViewController()
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ uiViewController: VNDocumentCameraViewController, context: Context) {}

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let onScanned: ([UIImage]) -> Void
        init(onScanned: @escaping ([UIImage]) -> Void) { self.onScanned = onScanned }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            var imgs: [UIImage] = []
            for i in 0..<scan.pageCount { imgs.append(scan.imageOfPage(at: i)) }
            controller.dismiss(animated: true) { self.onScanned(imgs) }
        }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
            controller.dismiss(animated: true)
        }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            controller.dismiss(animated: true)
        }
    }
}

struct SmartDocIntakeView: View {
    @Binding var draft: Reg01Draft
    var onSave: () -> Void
    var onFillPortal: () -> Void
    var onOpenFullForm: () -> Void

    @State private var activeDocKind: Reg01KycDocKind = .pan
    @State private var showPhotoPicker: Bool = false
    @State private var showFilePicker: Bool = false
    @State private var showCameraScanner: Bool = false
    @State private var isProcessing: Bool = false
    @State private var bannerMessage: String? = nil
    @State private var lastRawOcrText: String = ""
    @State private var showRawOcr: Bool = false
    @State private var showAutoFilledReview: Bool = true
    @State private var shareNocURL: URL? = nil

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                // Header explainer
                VStack(alignment: .leading, spacing: 4) {
                    Label("Step 1 · Documents Upload → Auto-Fill", systemImage: "doc.viewfinder.fill")
                        .font(.subheadline.weight(.bold))
                        .foregroundColor(Color(red: 0.07, green: 0.15, blue: 0.36))
                    Text("PAN, Aadhaar aur Electricity Bill upload karein — offline OCR saari details khud bhar dega + GST-ready ≤ 100 KB files bhi save kar dega. Fir sirf bachi hui details bharein!")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(.systemBackground))
                .cornerRadius(12)

                if isProcessing {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Reading \(activeDocKind.rawValue) offline & compressing for GST...")
                            .font(.caption.weight(.semibold))
                    }
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.blue.opacity(0.10))
                    .cornerRadius(10)
                }

                if let msg = bannerMessage {
                    Text(msg)
                        .font(.caption.weight(.semibold))
                        .foregroundColor(msg.hasPrefix("❌") ? .red : Color(red: 0.02, green: 0.42, blue: 0.28))
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(msg.hasPrefix("❌") ? Color.red.opacity(0.10) : Color(red: 0.90, green: 0.98, blue: 0.94))
                        .cornerRadius(10)
                }

                // 1. PAN Card Upload Card
                docIntakeCard(
                    kind: .pan,
                    icon: "creditcard.fill",
                    accent: Color(red: 0.07, green: 0.25, blue: 0.56),
                    subtitle: "Extracts: PAN No, Legal Name, Father Name, DOB, Gender",
                    isDone: draft.isPanScanned,
                    doneSummary: draft.pan.isEmpty ? nil : "\(draft.pan) · \(draft.legalName)"
                )

                // 2. Aadhaar Card Upload Card
                docIntakeCard(
                    kind: .aadhaar,
                    icon: "person.text.rectangle.fill",
                    accent: Color(red: 0.04, green: 0.46, blue: 0.36),
                    subtitle: "Front / Back / e-PDF → Gender, DOB, Father/Husband, Full Address, State, District, PIN",
                    isDone: draft.isAadhaarScanned,
                    doneSummary: draft.resPinCode.isEmpty ? (draft.isAadhaarScanned ? "Gender: \(draft.gender)" : nil) : "\(draft.gender) · \(draft.state) · PIN \(draft.resPinCode)"
                )

                // 3. Electricity Bill / Property Proof Card
                docIntakeCard(
                    kind: .electricityBill,
                    icon: "bolt.house.fill",
                    accent: Color(red: 0.72, green: 0.36, blue: 0.04),
                    subtitle: "Extracts Owner Name (for NOC) + PPOB Address & saves ≤ 100 KB PDF",
                    isDone: draft.isBillScanned,
                    doneSummary: draft.ownerName.isEmpty ? nil : "Owner: \(draft.ownerName)"
                )

                // 4. Passport Photo Card
                docIntakeCard(
                    kind: .passportPhoto,
                    icon: "person.crop.square.fill",
                    accent: .purple,
                    subtitle: "Auto-compresses Promoter Photo to ≤ 100 KB JPEG for GST Portal upload",
                    isDone: draft.isPhotoReady,
                    doneSummary: draft.isPhotoReady ? "Compressed ≤ 100 KB JPEG saved in REG01_Docs" : nil
                )

                // ---- STEP 2: REMAINING DETAILS ONLY (BACHI HUI DETAILS) ----
                remainingDetailsSection

                // ---- AUTO-FILLED SUMMARY (REVIEW / VERIFY) ----
                autoFilledSummarySection

                // ---- QUICK ACTIONS: GENERATE NOC + FILL PORTAL ----
                VStack(spacing: 8) {
                    Button {
                        generateNocNow()
                    } label: {
                        Label("Generate NOC Consent Letter PDF (≤ 100 KB)", systemImage: "doc.richtext.fill")
                            .font(.subheadline.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color(red: 0.07, green: 0.15, blue: 0.36))

                    HStack(spacing: 8) {
                        Button {
                            onSave()
                            onFillPortal()
                        } label: {
                            Label("Fill Live GST Portal ⚡", systemImage: "bolt.fill")
                                .font(.subheadline.weight(.bold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.09, green: 0.64, blue: 0.29))

                        Button {
                            onOpenFullForm()
                        } label: {
                            Label("Full Form", systemImage: "list.bullet.rectangle")
                                .font(.caption.weight(.bold))
                                .padding(.vertical, 9)
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .padding(12)
                .background(Color(.systemBackground))
                .cornerRadius(12)

                // Optional Raw OCR Preview for verification
                if !lastRawOcrText.isEmpty {
                    DisclosureGroup("View Last OCR Raw Text", isExpanded: $showRawOcr) {
                        Text(lastRawOcrText)
                            .font(.system(.caption2, design: .monospaced))
                            .foregroundColor(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.top, 4)
                    }
                    .font(.caption.weight(.semibold))
                    .padding(10)
                    .background(Color(.systemBackground))
                    .cornerRadius(10)
                }
            }
            .padding(10)
        }
        .background(Color(.systemGroupedBackground))
        .sheet(isPresented: $showPhotoPicker) {
            PhotoPickerSheet { img in
                processImages([img], for: activeDocKind)
            }
        }
        .sheet(isPresented: $showFilePicker) {
            FileImportSheet(types: [.image, .pdf]) { url in
                if url.pathExtension.lowercased() == "pdf" {
                    let imgs = Reg01DocumentExtractor.imagesFromPDF(url: url, maxPages: 2)
                    if imgs.isEmpty {
                        bannerMessage = "❌ Could not read pages from selected PDF."
                    } else {
                        processImages(imgs, for: activeDocKind)
                    }
                } else if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
                    processImages([img], for: activeDocKind)
                }
            }
        }
        .sheet(isPresented: $showCameraScanner) {
            Reg01CameraScanSheet { imgs in
                if !imgs.isEmpty {
                    processImages(imgs, for: activeDocKind)
                }
            }
        }
        .sheet(isPresented: Binding(
            get: { shareNocURL != nil },
            set: { if !$0 { shareNocURL = nil } }
        )) {
            if let u = shareNocURL {
                ShareSheet(items: [u])
            }
        }
    }

    // MARK: - Document Upload Card Builder
    private func docIntakeCard(kind: Reg01KycDocKind, icon: String, accent: Color, subtitle: String, isDone: Bool, doneSummary: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: icon)
                    .foregroundColor(accent)
                    .font(.title3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(kind.rawValue)
                        .font(.subheadline.weight(.bold))
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundColor(.secondary)
                }
                Spacer()
                if isDone {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundColor(.green)
                        .font(.title3)
                }
            }

            if let summary = doneSummary, !summary.isEmpty {
                Text("✅ \(summary)")
                    .font(.caption2.weight(.semibold))
                    .foregroundColor(Color(red: 0.02, green: 0.44, blue: 0.28))
                    .lineLimit(2)
            }

            HStack(spacing: 8) {
                if VNDocumentCameraViewController.isSupported {
                    Button {
                        activeDocKind = kind
                        showCameraScanner = true
                    } label: {
                        Label("Camera", systemImage: "camera.viewfinder")
                            .font(.caption.weight(.bold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(accent)
                }

                Button {
                    activeDocKind = kind
                    showPhotoPicker = true
                } label: {
                    Label("Photo", systemImage: "photo")
                        .font(.caption.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.bordered)

                if kind != .passportPhoto {
                    Button {
                        activeDocKind = kind
                        showFilePicker = true
                    } label: {
                        Label("PDF / File", systemImage: "doc.fill")
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .padding(12)
        .background(Color(.systemBackground))
        .cornerRadius(12)
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(isDone ? Color.green.opacity(0.45) : Color.gray.opacity(0.15), lineWidth: 1.2)
        )
    }

    // MARK: - Step 2: Bachi Hui Details (Only Missing Fields Shown Inline!)
    private var remainingDetailsSection: some View {
        let missing = missingFieldCount
        let total = 13
        let done = total - missing

        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Step 2 · Bachi Hui Details", systemImage: "checklist")
                    .font(.subheadline.weight(.bold))
                    .foregroundColor(Color(red: 0.07, green: 0.15, blue: 0.36))
                Spacer()
                Text(missing == 0 ? "✅ Sab Ready!" : "\(done)/\(total) Ready · \(missing) bachi")
                    .font(.caption2.weight(.bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(missing == 0 ? Color.green.opacity(0.18) : Color.orange.opacity(0.18))
                    .foregroundColor(missing == 0 ? .green : .orange)
                    .cornerRadius(8)
            }

            // Always show the 3 key business/contact fields that are NEVER on PAN/Aadhaar
            if draft.tradeName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Trade Name (Firm / Etsy Shop Name)") {
                    TextField("e.g. Royal Carpet Exports", text: $draft.tradeName)
                        .textFieldStyle(.roundedBorder)
                        .disableAutocorrection(true)
                        .onChange(of: draft.tradeName) { _ in onSave() }
                }
            }
            if draft.email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Email Address (for GST OTP)") {
                    TextField("client@gmail.com", text: $draft.email)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .disableAutocorrection(true)
                        .onChange(of: draft.email) { _ in onSave() }
                }
            }
            if draft.mobile.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Mobile Number (10-digit for GST OTP)") {
                    TextField("98XXXXXXXX", text: $draft.mobile)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.numberPad)
                        .onChange(of: draft.mobile) { _ in onSave() }
                }
            }

            // Show any document field that is STILL missing after OCR
            if draft.pan.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("PAN Number (upload PAN or type)") {
                    TextField("ABCDE1234F", text: $draft.pan)
                        .textFieldStyle(.roundedBorder)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                        .onChange(of: draft.pan) { _ in onSave() }
                }
            }
            if draft.legalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Legal Name (as per PAN)") {
                    TextField("Full Legal Name", text: $draft.legalName)
                        .textFieldStyle(.roundedBorder)
                        .textInputAutocapitalization(.characters)
                        .disableAutocorrection(true)
                        .onChange(of: draft.legalName) { _ in
                            draft.splitLegalNameToPromoter()
                            onSave()
                        }
                }
            }
            if draft.fullFatherName.isEmpty {
                inlineFieldRow("Father's Name") {
                    TextField("Father Full Name", text: Binding(
                        get: { draft.fullFatherName },
                        set: { draft.splitFatherName($0); onSave() }
                    ))
                    .textFieldStyle(.roundedBorder)
                    .disableAutocorrection(true)
                }
            }
            if draft.dob.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Date of Birth (DD/MM/YYYY)") {
                    TextField("DD/MM/YYYY", text: $draft.dob)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.numbersAndPunctuation)
                        .onChange(of: draft.dob) { _ in onSave() }
                }
            }
            if draft.district.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("District (e.g. Bhadohi / Mirzapur / Jaipur)") {
                    TextField("District Name", text: $draft.district)
                        .textFieldStyle(.roundedBorder)
                        .disableAutocorrection(true)
                        .onChange(of: draft.district) { v in
                            draft.ppobDistrict = v
                            draft.resDistrict = v
                            onSave()
                        }
                }
            }
            if draft.ppobPinCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Business PIN Code (6-digit)") {
                    TextField("221401", text: $draft.ppobPinCode)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.numberPad)
                        .onChange(of: draft.ppobPinCode) { v in
                            if draft.resPinCode.isEmpty { draft.resPinCode = v }
                            onSave()
                        }
                }
            }
            if draft.ppobBuildingNo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && draft.ppobLocality.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Business Address (Building / Locality)") {
                    TextField("House No. / Street / Village", text: $draft.ppobLocality)
                        .textFieldStyle(.roundedBorder)
                        .onChange(of: draft.ppobLocality) { _ in onSave() }
                }
            }
            if draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                inlineFieldRow("Property Owner Name (for Consent NOC)") {
                    TextField("Owner Full Name", text: $draft.ownerName)
                        .textFieldStyle(.roundedBorder)
                        .onChange(of: draft.ownerName) { _ in onSave() }
                }
            }

            // Quick Gender + State verification row (compact)
            HStack(spacing: 8) {
                Picker("Gender", selection: $draft.gender) {
                    Text("Male").tag("Male")
                    Text("Female").tag("Female")
                    Text("Others").tag("Others")
                }
                .pickerStyle(.segmented)
                .onChange(of: draft.gender) { _ in onSave() }
            }

            HStack {
                Text("State:").font(.caption.weight(.semibold)).foregroundColor(.secondary)
                Picker("State", selection: $draft.state) {
                    ForEach(IndianStates.all, id: \.self) { st in
                        Text(st).tag(st)
                    }
                }
                .pickerStyle(.menu)
                .onChange(of: draft.state) { v in
                    draft.ppobState = v
                    draft.resState = v
                    onSave()
                }
                Spacer()
                Text("HSN: \(draft.hsnCodes.map(\.code).joined(separator: ", "))")
                    .font(.caption2.weight(.semibold))
                    .foregroundColor(.blue)
                    .lineLimit(1)
            }
        }
        .padding(12)
        .background(Color(.systemBackground))
        .cornerRadius(12)
    }

    // MARK: - Auto-Filled Fields Summary
    private var autoFilledSummarySection: some View {
        DisclosureGroup("✅ Filled Details Summary (Verify)", isExpanded: $showAutoFilledReview) {
            VStack(alignment: .leading, spacing: 5) {
                summaryLine("PAN", draft.pan)
                summaryLine("Legal Name", draft.legalName)
                summaryLine("Trade Name", draft.tradeName)
                summaryLine("Father Name", draft.fullFatherName)
                summaryLine("DOB · Gender", [draft.dob, draft.gender].filter { !$0.isEmpty }.joined(separator: " · "))
                summaryLine("Email · Mobile", [draft.email, draft.mobile].filter { !$0.isEmpty }.joined(separator: " · "))
                summaryLine("State · District", [draft.state, draft.district].filter { !$0.isEmpty }.joined(separator: " · "))
                summaryLine("PPOB Address", draft.formattedPpobAddress)
                summaryLine("NOC Owner", draft.ownerName.isEmpty ? "" : "\(draft.ownerName) (\(draft.ownerRelation))")
            }
            .padding(.top, 6)
        }
        .font(.caption.weight(.bold))
        .padding(12)
        .background(Color(.systemBackground))
        .cornerRadius(12)
    }

    private func inlineFieldRow<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.caption2.weight(.bold))
                .foregroundColor(.orange)
            content()
        }
    }

    @ViewBuilder
    private func summaryLine(_ k: String, _ v: String) -> some View {
        let clean = v.trimmingCharacters(in: .whitespacesAndNewlines)
        if !clean.isEmpty {
            HStack(alignment: .top, spacing: 6) {
                Text("\(k):")
                    .font(.caption2.weight(.bold))
                    .foregroundColor(.secondary)
                    .frame(width: 92, alignment: .leading)
                Text(clean)
                    .font(.caption2.weight(.semibold))
                    .foregroundColor(.primary)
                Spacer()
            }
        }
    }

    private var missingFieldCount: Int {
        var m = 0
        if draft.pan.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.legalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.fullFatherName.isEmpty { m += 1 }
        if draft.dob.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.tradeName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.mobile.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.state.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.district.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.ppobPinCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.ppobBuildingNo.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && draft.ppobLocality.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m += 1 }
        if draft.hsnCodes.isEmpty { m += 1 }
        return m
    }

    // MARK: - OCR + Auto-Compression Execution
    private func processImages(_ images: [UIImage], for kind: Reg01KycDocKind) {
        guard let firstImg = images.first else { return }
        isProcessing = true
        bannerMessage = nil

        if kind == .passportPhoto {
            DispatchQueue.global(qos: .userInitiated).async {
                let res = try? GstDocumentCompressor.compress(image: firstImg, preset: .photo100KB, clientPrefix: draft.displayTitle)
                DispatchQueue.main.async {
                    self.isProcessing = false
                    self.draft.isPhotoReady = true
                    self.onSave()
                    if let r = res {
                        let kb = max(1, r.finalBytes / 1024)
                        self.bannerMessage = "✅ Passport Photo compressed to \(kb) KB (≤ 100 KB) & saved in REG01_Docs!"
                    } else {
                        self.bannerMessage = "✅ Passport Photo marked ready."
                    }
                }
            }
            return
        }

        Reg01DocumentExtractor.recognizeLines(in: images) { lines in
            var updatedDraft = self.draft
            let filled = Reg01DocumentExtractor.applyExtraction(kind: kind, lines: lines, to: &updatedDraft)
            self.draft = updatedDraft
            self.lastRawOcrText = lines.joined(separator: "\n")

            // Also auto-save GST-ready compressed copy (≤ 100 KB PDF for Bill, ≤ 100 KB JPEG for KYC)
            let preset: GstDocLimitPreset = (kind == .electricityBill) ? .billNocPdf100KB : .billNoc100KB
            let prefix = "\(updatedDraft.displayTitle)_\(kind == .pan ? "PAN" : (kind == .aadhaar ? "Aadhaar" : "Bill"))"
            DispatchQueue.global(qos: .userInitiated).async {
                let compressed = try? GstDocumentCompressor.compress(image: firstImg, preset: preset, clientPrefix: prefix)
                DispatchQueue.main.async {
                    self.isProcessing = false
                    self.onSave()
                    let kbText = compressed.map { " · Saved \(max(1, $0.finalBytes / 1024)) KB file" } ?? ""
                    if filled.isEmpty {
                        self.bannerMessage = "⚠️ \(kind.rawValue) scanned, but text was blurry. Tap 'View Last OCR Raw Text' or try a clearer photo\(kbText)."
                    } else {
                        self.bannerMessage = "✅ \(kind.rawValue) Auto-Filled: \(filled.joined(separator: " · "))\(kbText)"
                    }
                }
            }
        }
    }

    private func generateNocNow() {
        onSave()
        do {
            let res = try NocPdfGenerator.generate(for: draft)
            let kb = max(1, res.byteCount / 1024)
            bannerMessage = "✅ NOC Consent PDF created: \(res.url.lastPathComponent) (\(kb) KB — ≤ 100 KB GST Ready!)"
            shareNocURL = res.url
        } catch {
            bannerMessage = "❌ NOC PDF error: \(error.localizedDescription)"
        }
    }
}
