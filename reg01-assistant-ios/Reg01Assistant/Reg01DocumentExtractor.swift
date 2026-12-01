import Foundation
import UIKit
import Vision
import PDFKit

enum Reg01KycDocKind: String, CaseIterable, Identifiable {
    case pan = "PAN Card"
    case aadhaar = "Aadhaar Card"
    case electricityBill = "Electricity Bill / Property Proof"
    case passportPhoto = "Passport Photo"

    var id: String { rawValue }
}

struct DocExtractionOutcome {
    let kind: Reg01KycDocKind
    let extractedFields: [String]
    let rawText: String
    let savedDocURL: URL?
    let savedDocKB: Int
}

enum Reg01DocumentExtractor {

    /// Renders up to `maxPages` pages from a PDF (e.g. e-PAN, e-Aadhaar, Electricity Bill PDF).
    static func imagesFromPDF(url: URL, maxPages: Int = 2) -> [UIImage] {
        guard let doc = PDFDocument(url: url) else { return [] }
        var out: [UIImage] = []
        let count = min(doc.pageCount, maxPages)
        for idx in 0..<count {
            guard let page = doc.page(at: idx) else { continue }
            let bounds = page.bounds(for: .mediaBox)
            let scale = min(1800.0 / max(bounds.width, 1), 1800.0 / max(bounds.height, 1), 2.5)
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
            out.append(img)
        }
        return out
    }

    /// Runs 100% offline Apple Vision OCR across one or more images and returns top-to-bottom ordered lines.
    static func recognizeLines(in images: [UIImage], completion: @escaping ([String]) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            var allLines: [String] = []
            for img in images {
                let upright = normalizeUp(img)
                guard let cg = upright.cgImage else { continue }
                let req = VNRecognizeTextRequest()
                req.recognitionLevel = .accurate
                req.usesLanguageCorrection = false
                req.recognitionLanguages = ["en-IN", "en-US"]
                let handler = VNImageRequestHandler(cgImage: cg, options: [:])
                do {
                    try handler.perform([req])
                    let obs = (req.results ?? [])
                    // Sort visually top-to-bottom, then left-to-right (Vision origin is bottom-left)
                    let sorted = obs.sorted { a, b in
                        let dy = abs(a.boundingBox.midY - b.boundingBox.midY)
                        if dy > 0.018 { return a.boundingBox.midY > b.boundingBox.midY }
                        return a.boundingBox.minX < b.boundingBox.minX
                    }
                    for item in sorted {
                        if let str = item.topCandidates(1).first?.string {
                            let clean = str.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !clean.isEmpty { allLines.append(clean) }
                        }
                    }
                } catch {
                    continue
                }
            }
            DispatchQueue.main.async {
                completion(allLines)
            }
        }
    }

    /// Extracts details from the document lines and pre-fills `draft`, returning exact list of fields filled!
    static func applyExtraction(kind: Reg01KycDocKind, lines: [String], to draft: inout Reg01Draft) -> [String] {
        switch kind {
        case .pan:
            return applyPan(lines: lines, to: &draft)
        case .aadhaar:
            return applyAadhaar(lines: lines, to: &draft)
        case .electricityBill:
            return applyElectricityBill(lines: lines, to: &draft)
        case .passportPhoto:
            draft.isPhotoReady = true
            return ["Passport Photo ≤ 100 KB"]
        }
    }

    // MARK: - 1. INDIAN PAN CARD PARSER
    private static func applyPan(lines: [String], to draft: inout Reg01Draft) -> [String] {
        var filled: [String] = []
        let joined = lines.joined(separator: "\n")

        // 1) PAN Number (with position-aware OCR repair: 5 letters + 4 digits + 1 letter)
        if let pan = extractPanNumber(from: lines) {
            draft.pan = pan
            filled.append("PAN (\(pan))")
        }

        // 2) Date of Birth (DD/MM/YYYY)
        if let dob = extractDateDDMMYYYY(from: joined) {
            draft.dob = dob
            filled.append("DOB (\(dob))")
        }

        // 3) Name & Father's Name (supports both labelled new PAN & unlabelled old PAN)
        var foundName: String? = nil
        var foundFather: String? = nil

        for (i, line) in lines.enumerated() {
            let low = line.lowercased()
            if foundFather == nil && (low.contains("father") || low.contains("पिता")) {
                if let inlineVal = extractAfterColon(line), isPlausiblePersonName(inlineVal) {
                    foundFather = cleanName(inlineVal)
                } else if i + 1 < lines.count && isPlausiblePersonName(lines[i + 1]) {
                    foundFather = cleanName(lines[i + 1])
                }
            } else if foundName == nil && (low == "name" || low.hasPrefix("name ") || low.hasPrefix("name:") || low.hasPrefix("name/") || low.contains("/ name")) && !low.contains("father") {
                if let inlineVal = extractAfterColon(line), isPlausiblePersonName(inlineVal) {
                    foundName = cleanName(inlineVal)
                } else if i + 1 < lines.count && isPlausiblePersonName(lines[i + 1]) {
                    foundName = cleanName(lines[i + 1])
                }
            }
        }

        // Fallback for older PAN cards without explicit "Name" / "Father's Name" labels
        if foundName == nil || foundFather == nil {
            let candidateNames = lines.filter { line in
                isPlausiblePersonName(line) && !isPanHeaderNoise(line)
            }
            if foundName == nil, let first = candidateNames.first {
                foundName = cleanName(first)
            }
            if foundFather == nil {
                let remaining = candidateNames.filter { cleanName($0) != foundName }
                if let second = remaining.first {
                    foundFather = cleanName(second)
                }
            }
        }

        if let name = foundName, !name.isEmpty {
            draft.legalName = name.uppercased()
            draft.splitLegalNameToPromoter()
            filled.append("Name (\(name.uppercased()))")
        }

        if let father = foundFather, !father.isEmpty {
            draft.splitFatherName(father.uppercased())
            if draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                draft.ownerName = father.uppercased()
                draft.ownerRelation = "Father"
            }
            filled.append("Father Name (\(father.uppercased()))")
        }

        // 4) Gender (if explicitly printed or clearly indicated by Indian female/male cues on PAN)
        if let g = extractGender(from: joined, nameHint: foundName ?? draft.legalName) {
            draft.gender = g
            filled.append("Gender (\(g))")
        }

        draft.isPanScanned = true
        return filled
    }

    // MARK: - 2. INDIAN AADHAAR CARD PARSER (Front + Back + e-Aadhaar PDF)
    private static func applyAadhaar(lines: [String], to draft: inout Reg01Draft) -> [String] {
        var filled: [String] = []
        let joined = lines.joined(separator: "\n")

        // 1) Gender (always printed clearly on Aadhaar Front)
        if let g = extractGender(from: joined, nameHint: nil) {
            draft.gender = g
            filled.append("Gender (\(g))")
        }

        // 2) DOB (DD/MM/YYYY or Year of Birth)
        if let dob = extractDateDDMMYYYY(from: joined) {
            if draft.dob.isEmpty {
                draft.dob = dob
                filled.append("DOB (\(dob))")
            }
        }

        // 3) Name (line immediately above DOB / Year of Birth / Gender, if Legal Name still empty)
        if draft.legalName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            for (i, line) in lines.enumerated() {
                let low = line.lowercased()
                if low.contains("dob") || low.contains("birth") || low.contains("male") || low.contains("female") {
                    for back in stride(from: i - 1, through: max(0, i - 3), by: -1) {
                        let cand = lines[back]
                        if isPlausiblePersonName(cand) && !isAadhaarNoise(cand) {
                            let clean = cleanName(cand).uppercased()
                            draft.legalName = clean
                            draft.splitLegalNameToPromoter()
                            filled.append("Name (\(clean))")
                            break
                        }
                    }
                    if !draft.legalName.isEmpty { break }
                }
            }
        }

        // 4) Father / Husband Name from S/O, D/O, W/O, C/O
        if let rel = extractRelationName(from: joined) {
            if draft.fullFatherName.isEmpty {
                draft.splitFatherName(rel.name)
                filled.append("Father/Rel (\(rel.name))")
            }
            if draft.ownerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                draft.ownerName = rel.name
                draft.ownerRelation = rel.relation
            }
        }

        // 5) Mobile number (present on e-Aadhaar PDF)
        if draft.mobile.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let mob = extractIndianMobile(from: joined) {
            draft.mobile = mob
            filled.append("Mobile (\(mob))")
        }

        // 6) Full Address Parsing (PIN, State, District, City, Locality, Building No.)
        let addr = parseIndianAddress(lines: lines, joined: joined)
        var addrPartsFilled: [String] = []

        if !addr.pin.isEmpty {
            draft.resPinCode = addr.pin
            if draft.ppobPinCode.isEmpty { draft.ppobPinCode = addr.pin }
            addrPartsFilled.append("PIN \(addr.pin)")
        }
        if !addr.state.isEmpty {
            draft.resState = addr.state
            draft.state = addr.state
            if draft.ppobState.isEmpty || draft.ppobState == "Uttar Pradesh" {
                draft.ppobState = addr.state
            }
            addrPartsFilled.append(addr.state)
        }
        if !addr.district.isEmpty {
            draft.resDistrict = addr.district
            if draft.district.isEmpty { draft.district = addr.district }
            if draft.ppobDistrict.isEmpty { draft.ppobDistrict = addr.district }
            addrPartsFilled.append("Dist: \(addr.district)")
        }
        if !addr.buildingNo.isEmpty {
            draft.resBuildingNo = addr.buildingNo
            if draft.ppobBuildingNo.isEmpty { draft.ppobBuildingNo = addr.buildingNo }
        }
        if !addr.road.isEmpty {
            draft.resRoad = addr.road
            if draft.ppobRoad.isEmpty { draft.ppobRoad = addr.road }
        }
        if !addr.locality.isEmpty {
            draft.resLocality = addr.locality
            if draft.ppobLocality.isEmpty { draft.ppobLocality = addr.locality }
        }
        if !addr.city.isEmpty {
            draft.resCity = addr.city
            if draft.ppobCity.isEmpty { draft.ppobCity = addr.city }
        }
        if !addrPartsFilled.isEmpty {
            filled.append("Address (\(addrPartsFilled.joined(separator: ", ")))")
        }

        draft.isAadhaarScanned = true
        return filled
    }

    // MARK: - 3. ELECTRICITY BILL / PROPERTY PROOF PARSER
    private static func applyElectricityBill(lines: [String], to draft: inout Reg01Draft) -> [String] {
        var filled: [String] = []
        let joined = lines.joined(separator: "\n")

        // 1) Consumer / Property Owner Name (for NOC Consent Letter!)
        for (i, line) in lines.enumerated() {
            let low = line.lowercased()
            if low.contains("consumer name") || low.contains("customer name") || low.contains("account holder") || low.contains("billing name") || low.hasPrefix("name:") || low.hasPrefix("name ") {
                if let val = extractAfterColon(line), isPlausiblePersonName(val) {
                    let clean = cleanName(val).uppercased()
                    draft.ownerName = clean
                    filled.append("Property Owner (\(clean))")
                    break
                } else if i + 1 < lines.count && isPlausiblePersonName(lines[i + 1]) {
                    let clean = cleanName(lines[i + 1]).uppercased()
                    draft.ownerName = clean
                    filled.append("Property Owner (\(clean))")
                    break
                }
            }
        }

        // 2) Business (PPOB) Address from Electricity Bill
        let addr = parseIndianAddress(lines: lines, joined: joined)
        var hit: [String] = []
        if !addr.buildingNo.isEmpty { draft.ppobBuildingNo = addr.buildingNo; hit.append("Bldg") }
        if !addr.road.isEmpty { draft.ppobRoad = addr.road }
        if !addr.locality.isEmpty { draft.ppobLocality = addr.locality; hit.append("Locality") }
        if !addr.city.isEmpty { draft.ppobCity = addr.city; hit.append(addr.city) }
        if !addr.district.isEmpty {
            draft.ppobDistrict = addr.district
            if draft.district.isEmpty { draft.district = addr.district }
            hit.append(addr.district)
        }
        if !addr.state.isEmpty {
            draft.ppobState = addr.state
            draft.state = addr.state
            hit.append(addr.state)
        }
        if !addr.pin.isEmpty {
            draft.ppobPinCode = addr.pin
            hit.append("PIN \(addr.pin)")
        }
        if !hit.isEmpty {
            filled.append("PPOB Address (\(hit.joined(separator: ", ")))")
        }

        // 3) Mobile & Email if printed on bill
        if draft.mobile.isEmpty, let mob = extractIndianMobile(from: joined) {
            draft.mobile = mob
            filled.append("Mobile (\(mob))")
        }
        if draft.email.isEmpty, let email = extractEmail(from: joined) {
            draft.email = email
            filled.append("Email")
        }

        draft.isBillScanned = true
        return filled
    }

    // MARK: - Regex & Indian Field Extractors

    private static func extractPanNumber(from lines: [String]) -> String? {
        // Strict regex first across whole tokens
        let strict = try? NSRegularExpression(pattern: "\\b[A-Z]{5}[0-9]{4}[A-Z]\\b")
        for line in lines {
            let up = line.uppercased()
            let ns = up as NSString
            if let m = strict?.firstMatch(in: up, range: NSRange(location: 0, length: ns.length)) {
                return ns.substring(with: m.range)
            }
        }
        // Position-aware OCR repair for 10-char alphanumeric tokens
        for line in lines {
            let tokens = line.uppercased()
                .replacingOccurrences(of: "[^A-Z0-9]", with: " ", options: .regularExpression)
                .split(separator: " ")
                .map(String.init)
            for tok in tokens where tok.count == 10 {
                let chars = Array(tok)
                var fixed = ""
                var valid = true
                for (idx, ch) in chars.enumerated() {
                    if idx < 5 || idx == 9 {
                        let mapped: Character
                        switch ch {
                        case "0": mapped = "O"
                        case "1": mapped = "I"
                        case "5": mapped = "S"
                        case "8": mapped = "B"
                        default: mapped = ch
                        }
                        if mapped.isLetter { fixed.append(mapped) } else { valid = false; break }
                    } else {
                        let mapped: Character
                        switch ch {
                        case "O", "D", "Q": mapped = "0"
                        case "I", "L": mapped = "1"
                        case "Z": mapped = "2"
                        case "S": mapped = "5"
                        case "B": mapped = "8"
                        default: mapped = ch
                        }
                        if mapped.isNumber { fixed.append(mapped) } else { valid = false; break }
                    }
                }
                // 4th char of Indian PAN is entity type (P=Person, F=Firm, C=Company, H=HUF, A=AOP, T=Trust)
                if valid && fixed.count == 10 {
                    let fourth = Array(fixed)[3]
                    if "PFCHATBLJG".contains(fourth) {
                        return fixed
                    }
                }
            }
        }
        return nil
    }

    private static func extractDateDDMMYYYY(from text: String) -> String? {
        let pattern = "\\b([0-3]?[0-9])[\\/\\-\\.\\s]([0-1]?[0-9])[\\/\\-\\.\\s]((?:19|20)[0-9]{2})\\b"
        guard let re = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        let matches = re.matches(in: text, range: NSRange(location: 0, length: ns.length))
        for m in matches {
            let d = Int(ns.substring(with: m.range(at: 1))) ?? 0
            let mo = Int(ns.substring(with: m.range(at: 2))) ?? 0
            let yr = Int(ns.substring(with: m.range(at: 3))) ?? 0
            if d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && yr >= 1935 && yr <= 2015 {
                return String(format: "%02d/%02d/%04d", d, mo, yr)
            }
        }
        return nil
    }

    private static func extractGender(from text: String, nameHint: String?) -> String? {
        let low = text.lowercased()
        if low.range(of: "\\bfemale\\b", options: .regularExpression) != nil || text.contains("महिला") || text.contains("स्त्री") {
            return "Female"
        }
        if low.range(of: "\\bmale\\b", options: .regularExpression) != nil || text.contains("पुरुष") {
            return "Male"
        }
        if low.contains("transgender") {
            return "Others"
        }
        // Subtle cue only if explicit Indian honorifics/suffixes are printed
        if let name = nameHint?.uppercased() {
            let words = Set(name.split(whereSeparator: { !$0.isLetter }).map(String.init))
            if !words.isDisjoint(with: ["SMT", "MRS", "MISS", "MS", "KUMARI", "DEVI", "BEGUM", "KHATOON", "BIBI", "KAUR", "BEN", "BAI"]) {
                return "Female"
            }
            if !words.isDisjoint(with: ["SHRI", "MR", "KUMAR", "MOHD", "MOHAMMAD", "MD", "SINGH"]) && !words.contains("KUMARI") && !words.contains("DEVI") {
                return "Male"
            }
        }
        return nil
    }

    private static func extractRelationName(from text: String) -> (name: String, relation: String)? {
        let pattern = "(?i)\\b(S\\/O|D\\/O|W\\/O|C\\/O|S\\.O\\.?|D\\.O\\.?|W\\.O\\.?|Son of|Daughter of|Wife of)[:\\s\\-,]+([A-Za-z][A-Za-z\\.\\s]{2,42})"
        guard let re = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let tag = ns.substring(with: m.range(at: 1)).uppercased()
        var rawName = ns.substring(with: m.range(at: 2))
        // Stop at comma or newline or address keywords
        if let cut = rawName.range(of: "[,\\n]|\\b(?:HOUSE|H\\.NO|VILL|POST|DIST|NEAR|ROAD|WARD|MOHALLA|STREET|SECTOR|PLOT|FLAT)\\b", options: [.regularExpression, .caseInsensitive]) {
            rawName = String(rawName[..<cut.lowerBound])
        }
        let clean = cleanName(rawName).uppercased()
        guard clean.count >= 3 else { return nil }
        let relation = tag.hasPrefix("W") ? "Spouse" : "Father"
        return (clean, relation)
    }

    private static func extractIndianMobile(from text: String) -> String? {
        let pattern = "(?<!\\d)(?:\\+91[\\-\\s]?)?([6-9][0-9]{9})(?!\\d)"
        guard let re = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return ns.substring(with: m.range(at: 1))
    }

    private static func extractEmail(from text: String) -> String? {
        let pattern = "[A-Z0-9a-z._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}"
        guard let re = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let found = ns.substring(with: m.range)
        if found.lowercased().contains("uidai") || found.lowercased().contains("help@") { return nil }
        return found.lowercased()
    }

    private struct ParsedAddress {
        var buildingNo = ""
        var road = ""
        var locality = ""
        var city = ""
        var district = ""
        var state = ""
        var pin = ""
    }

    private static func parseIndianAddress(lines: [String], joined: String) -> ParsedAddress {
        var out = ParsedAddress()

        // 1) 6-digit Indian PIN code (avoid matching 12-digit Aadhaar numbers or 4-digit chunks)
        let pinPattern = "(?<!\\d)([1-9][0-9]{5})(?!\\d)"
        if let re = try? NSRegularExpression(pattern: pinPattern) {
            let ns = joined as NSString
            let matches = re.matches(in: joined, range: NSRange(location: 0, length: ns.length))
            if let last = matches.last {
                out.pin = ns.substring(with: last.range(at: 1))
            }
        }

        // 2) Exact State match across all 36 Indian States/UTs + abbreviations
        let lowAll = joined.lowercased()
        for st in IndianStates.all {
            if lowAll.contains(st.lowercased()) {
                out.state = st
                break
            }
        }
        if out.state.isEmpty {
            let abbrev: [(String, String)] = [
                ("u.p.", "Uttar Pradesh"), ("up-", "Uttar Pradesh"), ("m.p.", "Madhya Pradesh"),
                ("nct of delhi", "Delhi"), ("new delhi", "Delhi"), ("j&k", "Jammu and Kashmir"),
                ("w.b.", "West Bengal"), ("t.n.", "Tamil Nadu"), ("a.p.", "Andhra Pradesh"),
                ("h.p.", "Himachal Pradesh"), ("orissa", "Odisha")
            ]
            for (k, v) in abbrev {
                if lowAll.contains(k) { out.state = v; break }
            }
        }

        // 3) Explicit District label (`DIST:`, `District:`)
        if let re = try? NSRegularExpression(pattern: "(?i)\\b(?:DIST(?:RICT)?)[\\.:\\s\\-]+([A-Za-z][A-Za-z\\s]{2,28})") {
            let ns = joined as NSString
            if let m = re.firstMatch(in: joined, range: NSRange(location: 0, length: ns.length)) {
                var d = ns.substring(with: m.range(at: 1))
                if let cut = d.range(of: "[,\\n\\-]|\\b(?:\(out.state.isEmpty ? "INDIA" : out.state)|PIN|STATE)\\b", options: [.regularExpression, .caseInsensitive]) {
                    d = String(d[..<cut.lowerBound])
                }
                out.district = cleanName(d)
            }
        }

        // 4) Address block extraction (from "Address:" or relation line down to PIN)
        var addrLines: [String] = []
        var capturing = false
        for line in lines {
            let low = line.lowercased()
            if low.contains("address") || low.range(of: "\\b(s/o|d/o|w/o|c/o)\\b", options: .regularExpression) != nil {
                capturing = true
                let stripped = line.replacingOccurrences(of: "(?i)^.*address[:\\s]*", with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !stripped.isEmpty { addrLines.append(stripped) }
                continue
            }
            if capturing {
                if low.contains("www.uidai") || low.contains("help@uidai") || low.contains("1947") { break }
                addrLines.append(line)
                if !out.pin.isEmpty && line.contains(out.pin) { break }
                if addrLines.count >= 6 { break }
            }
        }

        let addrJoined = addrLines.joined(separator: ", ")
        // Strip leading S/O ... name segment before parsing street/house/locality
        let withoutRel = addrJoined.replacingOccurrences(
            of: "(?i)\\b(?:S\\/O|D\\/O|W\\/O|C\\/O)[:\\s\\-]*[A-Za-z\\.\\s]{2,35},?\\s*",
            with: "",
            options: .regularExpression
        )

        let rawParts = withoutRel
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

        // Remove state/PIN/India from tail to isolate Building, Locality, City, District
        var cleanParts: [String] = []
        for part in rawParts {
            var p = part
            if !out.pin.isEmpty { p = p.replacingOccurrences(of: out.pin, with: "") }
            if !out.state.isEmpty {
                p = p.replacingOccurrences(of: out.state, with: "", options: .caseInsensitive)
            }
            p = p.replacingOccurrences(of: "(?i)\\b(india|pin|code|dist|district|state|p\\.o\\.|po|vtc)\\b[:\\-\\s]*", with: "", options: .regularExpression)
                .trimmingCharacters(in: CharacterSet(charactersIn: " ,.-:"))
            if !p.isEmpty { cleanParts.append(p) }
        }

        if let first = cleanParts.first {
            // Check if first segment looks like House/Plot/Flat/Building No.
            if first.range(of: "[0-9]", options: .regularExpression) != nil || first.lowercased().hasPrefix("h") || first.lowercased().hasPrefix("plot") || first.lowercased().hasPrefix("flat") {
                out.buildingNo = first
                if cleanParts.count >= 2 { out.locality = cleanParts[1] }
                if cleanParts.count >= 3 { out.road = cleanParts[2] }
            } else {
                out.locality = first
                if cleanParts.count >= 2 { out.road = cleanParts[1] }
            }
        }

        if cleanParts.count >= 2 {
            if out.district.isEmpty {
                out.district = cleanParts.last ?? ""
            }
            if cleanParts.count >= 3 {
                out.city = cleanParts[cleanParts.count - 2]
            } else {
                out.city = cleanParts.last ?? ""
            }
        }

        return out
    }

    // MARK: - String Hygiene Helpers
    private static func extractAfterColon(_ line: String) -> String? {
        guard let idx = line.firstIndex(of: ":") else { return nil }
        let after = String(line[line.index(after: idx)...]).trimmingCharacters(in: .whitespacesAndNewlines)
        return after.isEmpty ? nil : after
    }

    private static func cleanName(_ raw: String) -> String {
        let stripped = raw
            .replacingOccurrences(of: "(?i)^(mr\\.?|mrs\\.?|ms\\.?|shri|smt\\.?|dr\\.?|kumari)\\s+", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[^A-Za-z\\s\\.]", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return stripped
    }

    private static func isPlausiblePersonName(_ raw: String) -> Bool {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.count < 3 || s.count > 48 { return false }
        if s.range(of: "[0-9]", options: .regularExpression) != nil { return false }
        let letters = s.filter { $0.isLetter }.count
        if Double(letters) / Double(max(s.count, 1)) < 0.72 { return false }
        return true
    }

    private static func isPanHeaderNoise(_ raw: String) -> Bool {
        let low = raw.lowercased()
        let banned = [
            "income tax", "department", "govt", "government", "india",
            "permanent account", "number card", "account number", "signature",
            "date of birth", "father", "name", "verified", "digital", "e-pan", "pan"
        ]
        return banned.contains { low.contains($0) }
    }

    private static func isAadhaarNoise(_ raw: String) -> Bool {
        let low = raw.lowercased()
        let banned = [
            "government", "govt", "india", "unique", "identification", "authority",
            "aadhaar", "mera", "meri", "pehchan", "enrolment", "download", "issue date", "help"
        ]
        return banned.contains { low.contains($0) }
    }

    private static func normalizeUp(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: image.size))
        }
    }
}
