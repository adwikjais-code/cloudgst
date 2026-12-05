import Foundation
import Combine

enum Reg01Status: String, Codable, CaseIterable, Identifiable {
    case draft = "Draft"
    case trnGenerated = "TRN Generated"
    case submitted = "Submitted (ARN)"
    case approved = "Approved (GSTIN)"

    var id: String { rawValue }
}

struct HsnItem: Codable, Identifiable, Equatable, Hashable {
    var id: UUID = UUID()
    var code: String
    var description: String
}

enum Reg01Preset: String, CaseIterable, Identifiable {
    case etsyCarpet = "Etsy Carpets & Rugs"
    case handloomHome = "Handloom & Home Decor"
    case handicraftWood = "Handicrafts & Wood"
    case customEmpty = "Blank / Custom"

    var id: String { rawValue }

    var hsnCodes: [HsnItem] {
        switch self {
        case .etsyCarpet:
            return [
                HsnItem(code: "5701", description: "Carpets & textile floor coverings, knotted"),
                HsnItem(code: "5702", description: "Carpets & textile floor coverings, woven (Kilims/Dhurries)"),
                HsnItem(code: "5703", description: "Carpets & textile floor coverings, tufted"),
                HsnItem(code: "5705", description: "Other carpets & textile floor coverings"),
                HsnItem(code: "5704", description: "Carpets & floor coverings of felt")
            ]
        case .handloomHome:
            return [
                HsnItem(code: "6304", description: "Furnishing articles, cushion covers & throws"),
                HsnItem(code: "6302", description: "Bed linen, table linen & kitchen linen"),
                HsnItem(code: "5702", description: "Woven rugs & dhurries"),
                HsnItem(code: "5805", description: "Hand-woven tapestries & wall hangings")
            ]
        case .handicraftWood:
            return [
                HsnItem(code: "4420", description: "Wood marquetry, inlaid wood & decorative articles"),
                HsnItem(code: "8306", description: "Statuettes & ornaments of base metal / brass"),
                HsnItem(code: "6913", description: "Ceramic & pottery ornamental articles"),
                HsnItem(code: "5701", description: "Hand-knotted carpets & rugs")
            ]
        case .customEmpty:
            return []
        }
    }

    var natureOfBusiness: [String] {
        switch self {
        case .etsyCarpet, .handloomHome, .handicraftWood:
            return ["Export", "Retail Business", "Wholesale Business", "Factory / Manufacturing"]
        case .customEmpty:
            return ["Retail Business"]
        }
    }
}

enum IndianStates {
    /// Exact state/UT names as displayed on reg.gst.gov.in
    static let all: [String] = [
        "Andaman and Nicobar Islands",
        "Andhra Pradesh",
        "Arunachal Pradesh",
        "Assam",
        "Bihar",
        "Chandigarh",
        "Chhattisgarh",
        "Dadra and Nagar Haveli and Daman and Diu",
        "Delhi",
        "Goa",
        "Gujarat",
        "Haryana",
        "Himachal Pradesh",
        "Jammu and Kashmir",
        "Jharkhand",
        "Karnataka",
        "Kerala",
        "Ladakh",
        "Lakshadweep",
        "Madhya Pradesh",
        "Maharashtra",
        "Manipur",
        "Meghalaya",
        "Mizoram",
        "Nagaland",
        "Odisha",
        "Puducherry",
        "Punjab",
        "Rajasthan",
        "Sikkim",
        "Tamil Nadu",
        "Telangana",
        "Tripura",
        "Uttar Pradesh",
        "Uttarakhand",
        "West Bengal"
    ]

    static let constitutions: [String] = [
        "Proprietorship",
        "Partnership",
        "Limited Liability Partnership",
        "Private Limited Company",
        "Hindu Undivided Family",
        "Public Limited Company",
        "Others"
    ]

    static let reasonsToRegister: [String] = [
        "Voluntary Basis",
        "Selling through E-commerce operator",
        "Inter-State supply",
        "Crossing the threshold",
        "E-commerce operator",
        "Others"
    ]

    static let possessions: [String] = [
        "Consent",
        "Owned",
        "Rented",
        "Leased",
        "Shared",
        "Others"
    ]

    static let natureOfBusinessOptions: [String] = [
        "Export",
        "Retail Business",
        "Wholesale Business",
        "Factory / Manufacturing",
        "Warehouse / Depot",
        "Office / Sale Office",
        "Supplier of Services",
        "Works Contract",
        "Bonded Warehouse",
        "Import",
        "Recipient of Goods or Services",
        "Others"
    ]

    static let ownerRelations: [String] = [
        "Father",
        "Mother",
        "Spouse",
        "Brother",
        "Son",
        "Property Owner"
    ]
}

struct Reg01Draft: Codable, Identifiable, Equatable {
    var id: UUID = UUID()
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    var status: Reg01Status = .draft

    // Tracking
    var trn: String = ""
    var arn: String = ""
    var gstin: String = ""
    var notes: String = ""

    // Part A — New Registration
    var iAmA: String = "Taxpayer"
    var state: String = "Uttar Pradesh"
    var district: String = ""
    var legalName: String = ""
    var pan: String = ""
    var email: String = ""
    var mobile: String = ""

    // Part B — Business Details
    var tradeName: String = ""
    var constitution: String = "Proprietorship"
    var reasonToObtain: String = "Voluntary Basis"
    var commencementDate: String = Reg01Draft.todayDDMMYYYY()

    // Part B — Promoter / Proprietor
    var firstName: String = ""
    var middleName: String = ""
    var lastName: String = ""
    var fatherFirstName: String = ""
    var fatherMiddleName: String = ""
    var fatherLastName: String = ""
    var dob: String = ""
    var gender: String = "Male"
    var designation: String = "Proprietor"
    var isAuthorizedSignatory: Bool = true

    // Promoter Residential Address
    var resBuildingNo: String = ""
    var resFloorNo: String = ""
    var resBuildingName: String = ""
    var resRoad: String = ""
    var resLocality: String = ""
    var resCity: String = ""
    var resState: String = "Uttar Pradesh"
    var resDistrict: String = ""
    var resPinCode: String = ""

    // Part B — Principal Place of Business (PPOB)
    var ppobBuildingNo: String = ""
    var ppobFloorNo: String = ""
    var ppobBuildingName: String = ""
    var ppobRoad: String = ""
    var ppobLocality: String = ""
    var ppobCity: String = ""
    var ppobState: String = "Uttar Pradesh"
    var ppobDistrict: String = ""
    var ppobPinCode: String = ""
    var ppobNatureOfPossession: String = "Consent"
    var ppobNatureOfBusiness: [String] = ["Export", "Retail Business"]

    // NOC / Consent Letter Owner Info
    var ownerName: String = ""
    var ownerFatherName: String = ""
    var ownerRelation: String = "Father"
    var consentDate: String = Reg01Draft.todayDDMMYYYY()

    // Part B — Goods & Services (Top 5 HSN)
    var hsnCodes: [HsnItem] = Reg01Preset.etsyCarpet.hsnCodes

    // Smart Document Intake Tracking (v1.1 — optional for v1.0 JSON backward compatibility)
    var panDocScanned: Bool? = false
    var aadhaarDocScanned: Bool? = false
    var billDocScanned: Bool? = false
    var photoDocCompressed: Bool? = false
    var lastOcrSummary: String? = ""

    var isPanScanned: Bool {
        get { panDocScanned ?? false }
        set { panDocScanned = newValue }
    }
    var isAadhaarScanned: Bool {
        get { aadhaarDocScanned ?? false }
        set { aadhaarDocScanned = newValue }
    }
    var isBillScanned: Bool {
        get { billDocScanned ?? false }
        set { billDocScanned = newValue }
    }
    var isPhotoReady: Bool {
        get { photoDocCompressed ?? false }
        set { photoDocCompressed = newValue }
    }

    var fullFatherName: String {
        [fatherFirstName, fatherMiddleName, fatherLastName]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    mutating func splitFatherName(_ fullName: String) {
        let tokens = fullName
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
        guard !tokens.isEmpty else { return }
        if tokens.count == 1 {
            fatherFirstName = tokens[0]
            fatherMiddleName = ""
            fatherLastName = ""
        } else if tokens.count == 2 {
            fatherFirstName = tokens[0]
            fatherMiddleName = ""
            fatherLastName = tokens[1]
        } else {
            fatherFirstName = tokens[0]
            fatherLastName = tokens.last ?? ""
            fatherMiddleName = tokens.dropFirst().dropLast().joined(separator: " ")
        }
    }

    static func todayDDMMYYYY() -> String {
        let f = DateFormatter()
        f.dateFormat = "dd/MM/yyyy"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: Date())
    }

    static func newEtsyCarpet(state: String = "Uttar Pradesh", district: String = "") -> Reg01Draft {
        var d = Reg01Draft()
        d.state = state
        d.district = district
        d.ppobState = state
        d.ppobDistrict = district
        d.resState = state
        d.resDistrict = district
        d.constitution = "Proprietorship"
        d.reasonToObtain = "Voluntary Basis"
        d.ppobNatureOfPossession = "Consent"
        d.ppobNatureOfBusiness = ["Export", "Retail Business", "Wholesale Business"]
        d.hsnCodes = Reg01Preset.etsyCarpet.hsnCodes
        return d
    }

    var displayTitle: String {
        let tn = tradeName.trimmingCharacters(in: .whitespacesAndNewlines)
        let ln = legalName.trimmingCharacters(in: .whitespacesAndNewlines)
        if !tn.isEmpty { return tn }
        if !ln.isEmpty { return ln }
        return "Untitled Client"
    }

    var formattedPpobAddress: String {
        let parts = [
            ppobBuildingNo,
            ppobFloorNo.isEmpty ? "" : "Floor \(ppobFloorNo)",
            ppobBuildingName,
            ppobRoad,
            ppobLocality,
            ppobCity,
            ppobDistrict,
            ppobState,
            ppobPinCode.isEmpty ? "" : "PIN - \(ppobPinCode)"
        ].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        return parts.joined(separator: ", ")
    }

    var isPanValid: Bool {
        let p = pan.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        return p.range(of: "^[A-Z]{5}[0-9]{4}[A-Z]$", options: .regularExpression) != nil
    }

    mutating func splitLegalNameToPromoter() {
        let tokens = legalName
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
        guard !tokens.isEmpty else { return }
        if tokens.count == 1 {
            firstName = tokens[0]
            middleName = ""
            lastName = ""
        } else if tokens.count == 2 {
            firstName = tokens[0]
            middleName = ""
            lastName = tokens[1]
        } else {
            firstName = tokens[0]
            lastName = tokens.last ?? ""
            middleName = tokens.dropFirst().dropLast().joined(separator: " ")
        }
    }

    mutating func copyPpobToResidential() {
        resBuildingNo = ppobBuildingNo
        resFloorNo = ppobFloorNo
        resBuildingName = ppobBuildingName
        resRoad = ppobRoad
        resLocality = ppobLocality
        resCity = ppobCity
        resState = ppobState
        resDistrict = ppobDistrict
        resPinCode = ppobPinCode
    }

    mutating func syncStateDistrictFromPartA() {
        if ppobState.isEmpty || ppobState == "Uttar Pradesh" { ppobState = state }
        if ppobDistrict.isEmpty { ppobDistrict = district }
        if resState.isEmpty || resState == "Uttar Pradesh" { resState = state }
        if resDistrict.isEmpty { resDistrict = district }
    }
}

final class DraftStore: ObservableObject {
    @Published var drafts: [Reg01Draft] = []
    @Published var selectedDraftId: UUID?
    @Published var defaultState: String {
        didSet { UserDefaults.standard.set(defaultState, forKey: "reg01_default_state") }
    }
    @Published var defaultDistrict: String {
        didSet { UserDefaults.standard.set(defaultDistrict, forKey: "reg01_default_district") }
    }

    private let fileURL: URL

    init() {
        self.defaultState = UserDefaults.standard.string(forKey: "reg01_default_state") ?? "Uttar Pradesh"
        self.defaultDistrict = UserDefaults.standard.string(forKey: "reg01_default_district") ?? ""
        let fm = FileManager.default
        let appSup = (try? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.fileURL = appSup.appendingPathComponent("reg01_drafts_v1.json")
        load()
        if drafts.isEmpty {
            let starter = Reg01Draft.newEtsyCarpet(state: defaultState, district: defaultDistrict)
            drafts = [starter]
            selectedDraftId = starter.id
            save()
        } else {
            selectedDraftId = drafts.first?.id
        }
    }

    var selectedDraft: Reg01Draft? {
        guard let id = selectedDraftId else { return drafts.first }
        return drafts.first(where: { $0.id == id }) ?? drafts.first
    }

    func index(of id: UUID?) -> Int? {
        guard let id = id else { return nil }
        return drafts.firstIndex(where: { $0.id == id })
    }

    @discardableResult
    func createNewEtsyCarpetDraft() -> Reg01Draft {
        let d = Reg01Draft.newEtsyCarpet(state: defaultState, district: defaultDistrict)
        drafts.insert(d, at: 0)
        selectedDraftId = d.id
        save()
        return d
    }

    @discardableResult
    func cloneAsTemplate(from source: Reg01Draft) -> Reg01Draft {
        var copy = source
        copy.id = UUID()
        copy.createdAt = Date()
        copy.updatedAt = Date()
        copy.status = .draft
        copy.trn = ""
        copy.arn = ""
        copy.gstin = ""
        copy.legalName = ""
        copy.tradeName = ""
        copy.pan = ""
        copy.email = ""
        copy.mobile = ""
        copy.firstName = ""
        copy.middleName = ""
        copy.lastName = ""
        copy.fatherFirstName = ""
        copy.fatherMiddleName = ""
        copy.fatherLastName = ""
        copy.dob = ""
        copy.ownerName = ""
        copy.ownerFatherName = ""
        copy.commencementDate = Reg01Draft.todayDDMMYYYY()
        copy.consentDate = Reg01Draft.todayDDMMYYYY()
        drafts.insert(copy, at: 0)
        selectedDraftId = copy.id
        save()
        return copy
    }

    func update(_ draft: Reg01Draft) {
        var updated = draft
        updated.updatedAt = Date()
        if let idx = drafts.firstIndex(where: { $0.id == draft.id }) {
            drafts[idx] = updated
        } else {
            drafts.insert(updated, at: 0)
        }
        save()
    }

    func delete(id: UUID) {
        drafts.removeAll(where: { $0.id == id })
        if selectedDraftId == id {
            selectedDraftId = drafts.first?.id
        }
        if drafts.isEmpty {
            _ = createNewEtsyCarpetDraft()
        } else {
            save()
        }
    }

    func exportBackupJSON() -> Data? {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.dateEncodingStrategy = .iso8601
        return try? enc.encode(drafts)
    }

    func importBackupJSON(_ data: Data) -> Int {
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        guard let imported = try? dec.decode([Reg01Draft].self, from: data) else { return 0 }
        var added = 0
        let existingIds = Set(drafts.map { $0.id })
        for item in imported where !existingIds.contains(item.id) {
            drafts.append(item)
            added += 1
        }
        if added > 0 {
            drafts.sort { $0.updatedAt > $1.updatedAt }
            save()
        }
        return added
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL) else { return }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let list = try? dec.decode([Reg01Draft].self, from: data) {
            self.drafts = list.sorted { $0.updatedAt > $1.updatedAt }
        }
    }

    func save() {
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(drafts) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }

    static func docsFolderURL() -> URL {
        let fm = FileManager.default
        let docs = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let folder = docs.appendingPathComponent("REG01_Docs", isDirectory: true)
        if !fm.fileExists(atPath: folder.path) {
            try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        return folder
    }
}
