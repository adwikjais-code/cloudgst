import Foundation

struct ParsedOtp {
    let otp: String
    let clientName: String
    let formRef: String
}

enum GstOtpParser {
    private static let pEvcExact = try! NSRegularExpression(
        pattern: "Electronic\\s+Verification.{0,60}?Form\\s+is\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
        options: [.caseInsensitive, .dotMatchesLineSeparators]
    )
    private static let pOtpGeneral = try! NSRegularExpression(
        pattern: "(?:One\\s+Time\\s+Password\\s*(?:\\(OTP\\))?|EVC\\s*OTP|Email\\s*OTP|Verification\\s*Code|\\bOTP\\b).{0,120}?\\bis\\s*[:\\-]?\\s*([A-Za-z0-9]{6})\\b",
        options: [.caseInsensitive, .dotMatchesLineSeparators]
    )
    private static let pOtpColon = try! NSRegularExpression(
        pattern: "(?:\\bOTP\\b|Verification\\s*Code|One\\s+Time\\s+Password(?:\\s*\\(OTP\\))?)\\s*[:\\-]\\s*([A-Za-z0-9]{6})\\b",
        options: [.caseInsensitive, .dotMatchesLineSeparators]
    )
    private static let pOtpReverse = try! NSRegularExpression(
        pattern: "\\b([A-Za-z0-9]{6})\\s+is\\s+(?:your|the)\\s+(?:One\\s+Time\\s+Password|OTP|EVC)",
        options: [.caseInsensitive, .dotMatchesLineSeparators]
    )
    private static let pClientNextLine = try! NSRegularExpression(
        pattern: "Dear\\s+Sir/Madam\\s*,?\\s*[\\r\\n]+\\s*([^\\r\\n,]{2,60})",
        options: [.caseInsensitive]
    )
    private static let pClientSameLine = try! NSRegularExpression(
        pattern: "Dear\\s+(?!Sir/Madam|Applicant|Taxpayer|User)([^\\r\\n,]{2,60})",
        options: [.caseInsensitive]
    )
    private static let pFormCode = try! NSRegularExpression(
        pattern: "\\b((?:GST\\s+)?(?:REG|RFD|DRC|CMP|ITC|PMT|TRAN|PCT|ADT|APL|ASMT|SPL)-\\d+[A-Z]?|GSTR-\\d+[A-Z]?)\\b",
        options: [.caseInsensitive]
    )
    private static let pReferenceLine = try! NSRegularExpression(
        pattern: "in\\s+reference\\s+to\\s+(?:the\\s+)?([^.\\r\\n]{4,70})",
        options: [.caseInsensitive]
    )

    static func isLikelyGstOtpEmail(from: String, subject: String) -> Bool {
        let f = from.lowercased()
        let s = subject.lowercased()

        let fromGst = f.contains("gst.gov.in")
            || f.contains("gstn")
            || f.contains("donotreply")
            || f.contains("noreply")
            || f.contains("no-reply")

        let otpSubject = s.contains("otp")
            || s.contains("one time password")
            || s.contains("evc")
            || s.contains("verification")
            || s.contains("validation")

        let gstSubject = s.contains("gst") || s.contains("evc") || s.contains("gstr")
        return (fromGst && otpSubject) || (gstSubject && otpSubject)
    }

    static func extractBodyFromRawMime(_ raw: String) -> String {
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
        guard let splitRange = normalized.range(of: "\n\n") else {
            return normalized
        }
        let headerBlock = String(normalized[..<splitRange.lowerBound])
        let bodyBlock = String(normalized[splitRange.upperBound...])
        let headers = parseHeaders(headerBlock)
        let contentType = headers["content-type"] ?? "text/plain"
        let encoding = (headers["content-transfer-encoding"] ?? "").lowercased()

        if contentType.lowercased().contains("multipart/"),
           let boundary = extractBoundary(from: contentType) {
            let delimiter = "--" + boundary
            let parts = bodyBlock.components(separatedBy: delimiter)
            var htmlFallback = ""
            for part in parts.dropFirst() {
                if part.hasPrefix("--") { break }
                let trimmed = part.hasPrefix("\n") ? String(part.dropFirst()) : part
                guard let pSplit = trimmed.range(of: "\n\n") else { continue }
                let pHeaders = parseHeaders(String(trimmed[..<pSplit.lowerBound]))
                let pBodyRaw = String(trimmed[pSplit.upperBound...])
                let pType = (pHeaders["content-type"] ?? "text/plain").lowercased()
                let pEnc = (pHeaders["content-transfer-encoding"] ?? "").lowercased()
                if pType.contains("multipart/") {
                    let nested = extractBodyFromRawMime(trimmed)
                    if !nested.isEmpty { return nested }
                } else if pType.contains("text/plain") {
                    return decodeBody(pBodyRaw, encoding: pEnc)
                } else if pType.contains("text/html") {
                    htmlFallback = decodeBody(pBodyRaw, encoding: pEnc)
                }
            }
            return htmlFallback
        }

        return decodeBody(bodyBlock, encoding: encoding)
    }

    static func parseHeaders(_ raw: String) -> [String: String] {
        let unfolded = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\n[ \t]+", with: " ", options: .regularExpression)
        var map: [String: String] = [:]
        for line in unfolded.components(separatedBy: "\n") {
            guard let idx = line.firstIndex(of: ":") else { continue }
            let key = String(line[..<idx]).trimmingCharacters(in: .whitespaces).lowercased()
            let val = String(line[line.index(after: idx)...]).trimmingCharacters(in: .whitespaces)
            map[key] = decodeRfc2047(val)
        }
        return map
    }

    static func decodeRfc2047(_ input: String) -> String {
        guard input.contains("=?") else { return input }
        let regex = try! NSRegularExpression(pattern: "=\\?([^?]+)\\?([BbQq])\\?([^?]+)\\?=", options: [])
        let ns = input as NSString
        var result = input
        let matches = regex.matches(in: input, range: NSRange(location: 0, length: ns.length)).reversed()
        for m in matches {
            let enc = ns.substring(with: m.range(at: 2)).uppercased()
            let payload = ns.substring(with: m.range(at: 3))
            var decoded: String?
            if enc == "B", let data = Data(base64Encoded: payload) {
                decoded = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1)
            } else if enc == "Q" {
                let spaced = payload.replacingOccurrences(of: "_", with: " ")
                decoded = decodeQuotedPrintable(spaced)
            }
            if let d = decoded, let swiftRange = Range(m.range, in: result) {
                result.replaceSubrange(swiftRange, with: d)
            }
        }
        return result
    }

    private static func extractBoundary(from contentType: String) -> String? {
        let regex = try! NSRegularExpression(pattern: "boundary=\"?([^\"\\s;]+)\"?", options: [.caseInsensitive])
        let ns = contentType as NSString
        guard let m = regex.firstMatch(in: contentType, range: NSRange(location: 0, length: ns.length)) else {
            return nil
        }
        return ns.substring(with: m.range(at: 1))
    }

    private static func decodeBody(_ body: String, encoding: String) -> String {
        if encoding.contains("base64") {
            let clean = body.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
            if let data = Data(base64Encoded: clean),
               let s = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
                return s
            }
        } else if encoding.contains("quoted-printable") {
            return decodeQuotedPrintable(body)
        }
        return body
    }

    private static func decodeQuotedPrintable(_ input: String) -> String {
        let joined = input
            .replacingOccurrences(of: "=\r\n", with: "")
            .replacingOccurrences(of: "=\n", with: "")
        var bytes: [UInt8] = []
        let utf8 = Array(joined.utf8)
        var i = 0
        while i < utf8.count {
            if utf8[i] == 61, i + 2 < utf8.count, // '='
               let hexStr = String(bytes: [utf8[i + 1], utf8[i + 2]], encoding: .ascii),
               let val = UInt8(hexStr, radix: 16) {
                bytes.append(val)
                i += 3
            } else {
                bytes.append(utf8[i])
                i += 1
            }
        }
        return String(bytes: bytes, encoding: .utf8) ?? String(bytes: bytes, encoding: .isoLatin1) ?? joined
    }

    static func stripHtml(_ raw: String) -> String {
        var text = raw
        text = text.replacingOccurrences(of: "(?is)<style[^>]*>.*?</style>", with: " ", options: .regularExpression)
        text = text.replacingOccurrences(of: "(?is)<script[^>]*>.*?</script>", with: " ", options: .regularExpression)
        text = text.replacingOccurrences(of: "(?i)<br\\s*/?>", with: "\n", options: .regularExpression)
        text = text.replacingOccurrences(of: "(?i)</p>|</div>|</tr>|</li>", with: "\n", options: .regularExpression)
        text = text.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
        text = text.replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
        return text.replacingOccurrences(of: "[ \\t\\x0B\\f]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func parse(from: String, subject: String, bodyText: String) -> ParsedOtp? {
        let trimmed = bodyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let clean = stripHtml(trimmed)
        let combinedLower = "\(from) \(subject) \(clean)".lowercased()
        guard combinedLower.contains("gst")
            || combinedLower.contains("evc")
            || combinedLower.contains("goods and services tax")
            || combinedLower.contains("electronic verification") else {
            return nil
        }

        let otp = matchOtp(pEvcExact, in: clean)
            ?? matchOtp(pOtpGeneral, in: clean)
            ?? matchOtp(pOtpColon, in: clean)
            ?? matchOtp(pOtpReverse, in: clean)
        guard let foundOtp = otp?.uppercased() else { return nil }

        let clientName = extractClientName(clean)
        let formRef = extractFormRef(subject: subject, text: clean)
        return ParsedOtp(otp: foundOtp, clientName: clientName, formRef: formRef)
    }

    private static let commonSixCharWords: Set<String> = [
        "PLEASE", "REGARD", "SYSTEM", "NUMBER", "PORTAL", "VALIDA", "VERIFY", "ONLINE",
        "HEREBY", "ISSUED", "RETURN", "FILING", "ACCESS", "SUBMIT", "ACTIVE", "STATUS",
        "FACADE", "DECADE", "DEFACE", "EFFACE", "BEADED", "CABBED", "DABBED", "ACCEDE",
        "DEEDED", "FEEDED", "BEEFED", "BADDED"
    ]

    private static func matchOtp(_ regex: NSRegularExpression, in text: String) -> String? {
        let ns = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        for m in matches {
            let candidate = ns.substring(with: m.range(at: 1))
            if isValidOtpCandidate(candidate) {
                return candidate
            }
        }
        return nil
    }

    private static func isValidOtpCandidate(_ candidate: String) -> Bool {
        guard candidate.count == 6 else { return false }
        let up = candidate.uppercased()
        if commonSixCharWords.contains(up) { return false }
        if candidate.contains(where: { $0.isNumber }) { return true }
        // Allow all-uppercase 6-char hex EVC OTPs (e.g., FADEBC) while rejecting lowercase English words
        return candidate.unicodeScalars.allSatisfy { $0.value >= 65 && $0.value <= 70 }
    }

    private static func extractClientName(_ text: String) -> String {
        let ns = text as NSString
        if let m1 = pClientNextLine.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) {
            let name = cleanName(ns.substring(with: m1.range(at: 1)))
            if !name.isEmpty { return name }
        }
        if let m2 = pClientSameLine.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) {
            let name = cleanName(ns.substring(with: m2.range(at: 1)))
            if !name.isEmpty { return name }
        }
        return "GST Taxpayer"
    }

    private static func cleanName(_ raw: String) -> String {
        let n = raw.replacingOccurrences(of: "[,.:]+$", with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard n.count >= 2 else { return "" }
        let lower = n.lowercased()
        if lower.hasPrefix("this mail")
            || lower.hasPrefix("this email")
            || lower.hasPrefix("your ")
            || lower.hasPrefix("thank you")
            || lower.hasPrefix("thanks")
            || lower.hasPrefix("greetings")
            || lower.hasPrefix("please ")
            || lower.hasPrefix("we have")
            || lower.hasPrefix("with reference")
            || lower.hasPrefix("in reference")
            || lower.hasPrefix("otp ")
            || lower.hasPrefix("one time password")
            || lower.contains("applicant")
            || lower.contains("taxpayer")
            || lower.contains("electronic verification")
            || lower.contains("one time password") {
            return ""
        }
        return n
    }

    private static func extractFormRef(subject: String, text: String) -> String {
        let nsText = text as NSString
        if let mForm = pFormCode.firstMatch(in: text, range: NSRange(location: 0, length: nsText.length)) {
            return nsText.substring(with: mForm.range(at: 1))
                .uppercased()
                .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        }
        if let mRef = pReferenceLine.firstMatch(in: text, range: NSRange(location: 0, length: nsText.length)) {
            let ref = nsText.substring(with: mRef.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            return ref.count > 36 ? String(ref.prefix(36)) + "…" : ref
        }
        let s = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        if !s.isEmpty {
            let low = s.lowercased()
            if low.contains("evc") { return "EVC Signature" }
            if low.contains("validation") { return "Email Validation OTP" }
            return s.count > 36 ? String(s.prefix(36)) + "…" : s
        }
        return "GST EVC OTP"
    }
}
