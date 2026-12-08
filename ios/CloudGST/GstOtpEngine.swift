import AudioToolbox
import BackgroundTasks
import Foundation
import Network
import Security
import UIKit
import UserNotifications

extension Notification.Name {
    static let cloudGstOtpArrived = Notification.Name("com.cloudgst.app.otp.arrived")
    static let cloudGstOtpStateChanged = Notification.Name("com.cloudgst.app.otp.stateChanged")
}

struct GstOtpEntry: Codable, Equatable {
    let otp: String
    let clientName: String
    let formRef: String
    let timestampMs: Double
    let emailUid: UInt64
}

// MARK: - Persistent Store (Keychain for App Password + UserDefaults for settings/history)

final class GstOtpStore {
    static let shared = GstOtpStore()

    private let defaults = UserDefaults.standard
    private let keychainService = "com.cloudgst.app.otp.creds"
    private let keyEmail = "cg_otp_email"
    private let keyPassAccount = "cg_otp_gmail_app_password"
    private let keyEnabled = "cg_otp_enabled"
    private let keyAutoFill = "cg_otp_auto_fill"
    private let keyAutoCopy = "cg_otp_auto_copy"
    private let keyMailbox = "cg_otp_mailbox"
    private let keyLastUid = "cg_otp_last_seen_uid"
    private let keyHistory = "cg_otp_history_json"
    private let maxHistory = 20

    private let lock = NSLock()
    private var _status: String = "Not configured"

    private init() {
        if defaults.object(forKey: keyAutoFill) == nil {
            defaults.set(true, forKey: keyAutoFill)
        }
        if defaults.object(forKey: keyAutoCopy) == nil {
            defaults.set(true, forKey: keyAutoCopy)
        }
        if isServiceEnabled && !email.isEmpty && !appPassword.isEmpty {
            _status = "Ready"
        } else {
            _status = "Stopped"
        }
    }

    var status: String {
        lock.lock()
        let s = _status
        lock.unlock()
        return s
    }

    func setStatus(_ text: String) {
        lock.lock()
        _status = text
        lock.unlock()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .cloudGstOtpStateChanged, object: nil)
        }
    }

    var email: String {
        (defaults.string(forKey: keyEmail) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var appPassword: String {
        readKeychain(account: keyPassAccount)
            .replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
    }

    var hasCredentials: Bool {
        !email.isEmpty && appPassword.count >= 16
    }

    var isServiceEnabled: Bool {
        defaults.bool(forKey: keyEnabled)
    }

    func setServiceEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: keyEnabled)
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .cloudGstOtpStateChanged, object: nil)
        }
    }

    var isAutoFillEnabled: Bool {
        defaults.bool(forKey: keyAutoFill)
    }

    func setAutoFillEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: keyAutoFill)
    }

    var isAutoCopyEnabled: Bool {
        defaults.bool(forKey: keyAutoCopy)
    }

    func setAutoCopyEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: keyAutoCopy)
    }

    var mailbox: String {
        let raw = (defaults.string(forKey: keyMailbox) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "INBOX" : raw
    }

    func setMailbox(_ rawMailbox: String) {
        let clean = rawMailbox.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = clean.isEmpty ? "INBOX" : clean
        let old = self.mailbox
        defaults.set(target, forKey: keyMailbox)
        if target.caseInsensitiveCompare(old) != .orderedSame {
            lastSeenUid = 0
        }
    }

    var lastSeenUid: UInt64 {
        get { (defaults.object(forKey: keyLastUid) as? NSNumber)?.uint64Value ?? 0 }
        set { defaults.set(NSNumber(value: newValue), forKey: keyLastUid) }
    }

    func saveCredentials(email rawEmail: String, appPassword rawPass: String) {
        let cleanEmail = rawEmail.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPass = rawPass.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
        let oldEmail = self.email
        defaults.set(cleanEmail, forKey: keyEmail)
        saveKeychain(account: keyPassAccount, value: cleanPass)
        if cleanEmail.lowercased() != oldEmail.lowercased() {
            lastSeenUid = 0
        }
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .cloudGstOtpStateChanged, object: nil)
        }
    }

    func getHistory() -> [GstOtpEntry] {
        lock.lock()
        let list = loadHistoryUnlocked()
        lock.unlock()
        return list
    }

    var latestFreshOtp: GstOtpEntry? {
        guard let first = getHistory().first else { return nil }
        let ageSec = Date().timeIntervalSince1970 - (first.timestampMs / 1000.0)
        return ageSec < 600 ? first : nil
    }

    @discardableResult
    func addOtpIfNew(_ entry: GstOtpEntry) -> Bool {
        lock.lock()
        var list = loadHistoryUnlocked()
        for existing in list {
            if entry.emailUid > 0 && existing.emailUid == entry.emailUid {
                lock.unlock()
                return false
            }
            if existing.otp == entry.otp && abs(existing.timestampMs - entry.timestampMs) < 120_000 {
                lock.unlock()
                return false
            }
        }
        list.insert(entry, at: 0)
        if list.count > maxHistory {
            list = Array(list.prefix(maxHistory))
        }
        saveHistoryUnlocked(list)
        lock.unlock()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .cloudGstOtpStateChanged, object: nil)
        }
        return true
    }

    func clearHistory() {
        lock.lock()
        saveHistoryUnlocked([])
        lock.unlock()
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: .cloudGstOtpStateChanged, object: nil)
        }
    }

    private func loadHistoryUnlocked() -> [GstOtpEntry] {
        guard let data = defaults.data(forKey: keyHistory),
              let decoded = try? JSONDecoder().decode([GstOtpEntry].self, from: data) else {
            return []
        }
        return decoded
    }

    private func saveHistoryUnlocked(_ list: [GstOtpEntry]) {
        if let data = try? JSONEncoder().encode(list) {
            defaults.set(data, forKey: keyHistory)
        }
    }

    private func saveKeychain(account: String, value: String) {
        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(addQuery as CFDictionary, nil)
    }

    private func readKeychain(account: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data,
              let str = String(data: data, encoding: .utf8) else {
            return ""
        }
        return str
    }
}

// MARK: - Local Notification + Chime Manager

final class GstOtpNotificationCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = GstOtpNotificationCenter()
    static let bgTaskId = "com.cloudgst.app.otp.refresh"
    private static let categoryId = "CLOUDGST_OTP_CATEGORY"
    private static let actionCopyId = "CLOUDGST_COPY_OTP"

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        let copyAction = UNNotificationAction(
            identifier: Self.actionCopyId,
            title: "Copy OTP",
            options: []
        )
        let category = UNNotificationCategory(
            identifier: Self.categoryId,
            actions: [copyAction],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
    }

    func registerBackgroundRefresh() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.bgTaskId, using: nil) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self.scheduleBackgroundRefresh()
            // `setTaskCompleted` sirf EK baar chalna chahiye. Pehle kaam-khatam aur expiration
            // dono ise call kar sakte the — iOS ise programmer error maanta hai
            // ("task already completed") aur misuse par app terminate kar deta hai.
            let lock = NSLock()
            var alreadyCompleted = false
            let complete: (Bool) -> Void = { success in
                lock.lock()
                let isFirst = !alreadyCompleted
                alreadyCompleted = true
                lock.unlock()
                if isFirst { refreshTask.setTaskCompleted(success: success) }
            }
            refreshTask.expirationHandler = { complete(false) }
            DispatchQueue.global(qos: .utility).async {
                _ = GstOtpImapMonitor.shared.oneShotCheck(manual: false)
                complete(true)
            }
        }
    }

    func scheduleBackgroundRefresh() {
        guard GstOtpStore.shared.isServiceEnabled, GstOtpStore.shared.hasCredentials else { return }
        let req = BGAppRefreshTaskRequest(identifier: Self.bgTaskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(req)
    }

    func requestPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    /// - Parameter autoActions: `false` = sirf notification/sound dikhao, clipboard copy aur
    ///   `.cloudGstOtpArrived` (jo GST Portal me OTP auto-fill karta hai) skip karo.
    ///   "Test OTP" ke liye zaroori hai — warna nakli OTP clipboard/portal ke asli OTP box me
    ///   chala jata tha aur user galti se usse verify karne ki koshish kar sakta tha.
    func dispatchOtpArrival(_ entry: GstOtpEntry, autoActions: Bool = true) {
        let store = GstOtpStore.shared
        let autoCopy = store.isAutoCopyEnabled && autoActions
        if autoCopy {
            DispatchQueue.main.async {
                UIPasteboard.general.string = entry.otp
            }
        }
        AudioServicesPlaySystemSound(1007)

        if autoActions {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: .cloudGstOtpArrived, object: entry)
            }
        }

        let content = UNMutableNotificationContent()
        content.title = "\(entry.otp)  •  \(entry.clientName)"
        content.body = "\(entry.formRef)\(autoCopy ? " · Auto-copied" : " · Tap to copy")\nValid for 10 minutes"
        content.sound = .default
        content.categoryIdentifier = Self.categoryId
        content.userInfo = ["otp": entry.otp]
        if #available(iOS 15.0, *) {
            content.interruptionLevel = .active
        }

        let req = UNNotificationRequest(
            identifier: "cg_otp_\(entry.otp)_\(Int(entry.timestampMs))",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(req, withCompletionHandler: nil)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let otp = response.notification.request.content.userInfo["otp"] as? String, !otp.isEmpty {
            DispatchQueue.main.async {
                UIPasteboard.general.string = otp
            }
        }
        completionHandler()
    }
}

// MARK: - GST OTP MIME & Regex Parser

struct ParsedGstOtp {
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
    private static let commonSixCharWords: Set<String> = [
        "PLEASE", "REGARD", "SYSTEM", "NUMBER", "PORTAL", "VALIDA", "VERIFY", "ONLINE",
        "HEREBY", "ISSUED", "RETURN", "FILING", "ACCESS", "SUBMIT", "ACTIVE", "STATUS",
        "FACADE", "DECADE", "DEFACE", "EFFACE", "BEADED", "CABBED", "DABBED", "ACCEDE",
        "DEEDED", "FEEDED", "BEEFED", "BADDED"
    ]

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

    private static func decodeRfc2047(_ input: String) -> String {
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
            // If single-packet <0.8192> truncated base64 mid-quantum, align to 4-char boundary
            let alignedLen = (clean.count / 4) * 4
            if alignedLen >= 4 {
                let prefixStr = String(clean.prefix(alignedLen))
                if let data = Data(base64Encoded: prefixStr),
                   let s = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
                    return s
                }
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
            if utf8[i] == 61, i + 2 < utf8.count,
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

    static func parse(from: String, subject: String, bodyText: String) -> ParsedGstOtp? {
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
        return ParsedGstOtp(otp: foundOtp, clientName: clientName, formRef: formRef)
    }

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

// MARK: - Native TLS IMAP IDLE Monitor (~1 sec Push)

private enum GstImapError: Error {
    case authFailed(String)
    case connectionClosed
    case timeout
    case protocolError(String)
}

private final class GstImapSocket {
    private let conn: NWConnection
    private let queue = DispatchQueue(label: "com.cloudgst.app.otp.imap.socket")
    private let cond = NSCondition()
    private var buffer = Data()
    private var closed = false
    private var streamError: Error?

    init(host: String, port: UInt16) throws {
        let params = NWParameters.tls
        if let tcp = params.defaultProtocolStack.transportProtocol as? NWProtocolTCP.Options {
            tcp.noDelay = true
            tcp.enableKeepalive = true
            tcp.keepaliveIdle = 15
            tcp.keepaliveInterval = 5
            tcp.keepaliveCount = 3
        }
        self.conn = NWConnection(
            host: NWEndpoint.Host(host),
            port: NWEndpoint.Port(rawValue: port)!,
            using: params
        )

        let readySem = DispatchSemaphore(value: 0)
        var signaled = false

        conn.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.cond.lock()
                let shouldSignal = !signaled
                if shouldSignal { signaled = true }
                self.cond.unlock()
                if shouldSignal {
                    self.startReceiveLoop()
                    readySem.signal()
                }
            case .failed(let err):
                self.cond.lock()
                self.closed = true
                if self.streamError == nil { self.streamError = err }
                let shouldSignal = !signaled
                if shouldSignal { signaled = true }
                self.cond.broadcast()
                self.cond.unlock()
                if shouldSignal { readySem.signal() }
            case .cancelled:
                self.cond.lock()
                self.closed = true
                let shouldSignal = !signaled
                if shouldSignal { signaled = true }
                self.cond.broadcast()
                self.cond.unlock()
                if shouldSignal { readySem.signal() }
            default:
                break
            }
        }
        conn.start(queue: queue)

        if readySem.wait(timeout: .now() + 12) == .timedOut {
            close()
            throw GstImapError.timeout
        }
        cond.lock()
        let err = streamError
        let isClosed = closed
        cond.unlock()
        if let err = err { throw err }
        if isClosed { throw GstImapError.connectionClosed }
    }

    /// Single persistent receive pump so IDLE timeouts NEVER leave orphaned NWConnection.receive callbacks
    /// that could consume and discard subsequent server bytes (e.g. `* EXISTS` or `OK IDLE terminated`).
    private func startReceiveLoop() {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, err in
            guard let self = self else { return }
            self.cond.lock()
            if let data = data, !data.isEmpty {
                self.buffer.append(data)
            }
            if let err = err {
                if self.streamError == nil { self.streamError = err }
                self.closed = true
            } else if isComplete {
                self.closed = true
            }
            let keepGoing = !self.closed
            self.cond.broadcast()
            self.cond.unlock()
            if keepGoing {
                self.startReceiveLoop()
            }
        }
    }

    func send(_ text: String) throws {
        let data = Data(text.utf8)
        let sem = DispatchSemaphore(value: 0)
        var sendErr: Error?
        conn.send(content: data, completion: .contentProcessed { err in
            sendErr = err
            sem.signal()
        })
        if sem.wait(timeout: .now() + 10) == .timedOut {
            throw GstImapError.timeout
        }
        if let err = sendErr { throw err }
    }

    func readLine(timeoutSec: Double = 12) throws -> String {
        let crlf = Data([0x0D, 0x0A])
        let deadline = Date().addingTimeInterval(max(0.05, timeoutSec))
        cond.lock()
        defer { cond.unlock() }
        while true {
            if let range = buffer.range(of: crlf) {
                let lineData = buffer.subdata(in: 0..<range.lowerBound)
                buffer.removeSubrange(0..<range.upperBound)
                return String(data: lineData, encoding: .utf8)
                    ?? String(data: lineData, encoding: .isoLatin1)
                    ?? ""
            }
            if let err = streamError { throw err }
            if closed { throw GstImapError.connectionClosed }
            if !cond.wait(until: deadline) {
                if let range = buffer.range(of: crlf) {
                    let lineData = buffer.subdata(in: 0..<range.lowerBound)
                    buffer.removeSubrange(0..<range.upperBound)
                    return String(data: lineData, encoding: .utf8)
                        ?? String(data: lineData, encoding: .isoLatin1)
                        ?? ""
                }
                if let err = streamError { throw err }
                if closed { throw GstImapError.connectionClosed }
                throw GstImapError.timeout
            }
        }
    }

    func readExact(_ count: Int, timeoutSec: Double = 20) throws -> Data {
        guard count > 0 else { return Data() }
        let deadline = Date().addingTimeInterval(max(0.05, timeoutSec))
        cond.lock()
        defer { cond.unlock() }
        while buffer.count < count {
            if let err = streamError { throw err }
            if closed { throw GstImapError.connectionClosed }
            if !cond.wait(until: deadline) {
                if buffer.count >= count { break }
                if let err = streamError { throw err }
                if closed { throw GstImapError.connectionClosed }
                throw GstImapError.timeout
            }
        }
        let chunk = buffer.subdata(in: 0..<count)
        buffer.removeSubrange(0..<count)
        return chunk
    }

    func close() {
        cond.lock()
        closed = true
        cond.broadcast()
        cond.unlock()
        conn.cancel()
    }
}

private struct GstImapFetchItem {
    let uid: UInt64
    let internalDate: Date?
    let literal: String
}

final class GstOtpImapMonitor {
    static let shared = GstOtpImapMonitor()

    private let store = GstOtpStore.shared
    private let stateLock = NSLock()
    private var running = false
    private var sessionGen: UInt64 = 0
    private var workerThread: Thread?
    private weak var activeSocket: GstImapSocket?
    private var inIdle = false
    private var idleDoneSent = false
    private var manualCheckPending = false
    private var silentSyncPending = false
    private var manualCheckCompletions: [(Int) -> Void] = []
    private var turboBurstUntil: Date = .distantPast
    private var tagCounter = 0

    private init() {}

    var isListening: Bool {
        store.status.hasPrefix("Listening")
    }

    var isInTurboBurst: Bool {
        stateLock.lock()
        let active = Date() < turboBurstUntil
        stateLock.unlock()
        return active
    }

    /// Triggered the millisecond user taps "FILE WITH EVC" / "GENERATE OTP" / "RESEND OTP" in GST Portal.
    /// Wakes IDLE immediately and switches to 1.5s micro-sync burst for up to `seconds` until OTP arrives.
    func triggerTurboBurst(seconds: TimeInterval = 25) {
        guard store.isServiceEnabled, store.hasCredentials else { return }
        startIfEnabled()
        stateLock.lock()
        let target = Date().addingTimeInterval(seconds)
        if target > turboBurstUntil {
            turboBurstUntil = target
        }
        let shouldWake = inIdle && !idleDoneSent
        let sock = activeSocket
        if shouldWake && sock != nil {
            idleDoneSent = true
        }
        stateLock.unlock()

        if shouldWake, let sock = sock {
            DispatchQueue.global(qos: .userInitiated).async {
                try? sock.send("DONE\r\n")
            }
        }
    }

    private func clearTurboBurst() {
        stateLock.lock()
        turboBurstUntil = .distantPast
        stateLock.unlock()
    }

    func startIfEnabled() {
        guard store.isServiceEnabled, store.hasCredentials else { return }
        stateLock.lock()
        let alreadyRunning = running
        stateLock.unlock()
        if !alreadyRunning {
            start()
        }
    }

    func start() {
        store.setServiceEnabled(true)
        stateLock.lock()
        sessionGen += 1
        let myGen = sessionGen
        running = true
        let oldSock = activeSocket
        activeSocket = nil
        inIdle = false
        idleDoneSent = false
        silentSyncPending = false
        let t = Thread { [weak self] in
            self?.monitorLoop(gen: myGen)
        }
        t.name = "CloudGstOtpWorker-\(myGen)"
        workerThread = t
        stateLock.unlock()

        oldSock?.close()
        t.start()
    }

    func stop(updateUiStatus: Bool = true) {
        stateLock.lock()
        sessionGen += 1
        running = false
        let sock = activeSocket
        activeSocket = nil
        inIdle = false
        idleDoneSent = false
        let pendingCallbacks = manualCheckCompletions
        manualCheckCompletions.removeAll()
        manualCheckPending = false
        silentSyncPending = false
        stateLock.unlock()

        sock?.close()
        if !pendingCallbacks.isEmpty {
            DispatchQueue.main.async {
                for cb in pendingCallbacks { cb(0) }
            }
        }
        if updateUiStatus {
            store.setServiceEnabled(false)
            store.setStatus("Stopped")
        }
    }

    /// Silent incremental sync for app foreground resume — checks ONLY genuinely new emails
    /// (`UID > lastSeenUid` within 10 min) without ever re-notifying or re-copying old OTPs.
    func wakeAndCheckNewMail() {
        guard store.isServiceEnabled, store.hasCredentials else { return }
        stateLock.lock()
        let isRunning = running
        if isRunning {
            silentSyncPending = true
            let shouldWake = inIdle && !idleDoneSent
            let sock = activeSocket
            if shouldWake && sock != nil {
                idleDoneSent = true
            }
            stateLock.unlock()

            if shouldWake, let sock = sock {
                DispatchQueue.global(qos: .userInitiated).async {
                    try? sock.send("DONE\r\n")
                }
            }
        } else {
            stateLock.unlock()
            startIfEnabled()
        }
    }

    func checkNow(completion: ((Int) -> Void)? = nil) {
        stateLock.lock()
        let isRunning = running
        if isRunning {
            manualCheckPending = true
            if let cb = completion {
                manualCheckCompletions.append(cb)
            }
            let shouldWake = inIdle && !idleDoneSent
            let sock = activeSocket
            if shouldWake && sock != nil {
                idleDoneSent = true
            }
            stateLock.unlock()

            if shouldWake, let sock = sock {
                DispatchQueue.global(qos: .userInitiated).async {
                    try? sock.send("DONE\r\n")
                }
            }
        } else {
            stateLock.unlock()
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let hits = self?.oneShotCheck(manual: true) ?? 0
                DispatchQueue.main.async {
                    completion?(hits)
                }
            }
        }
    }

    func oneShotCheck(manual: Bool) -> Int {
        let email = store.email
        let pass = store.appPassword
        guard !email.isEmpty, !pass.isEmpty else { return 0 }
        var sock: GstImapSocket?
        do {
            let s = try GstImapSocket(host: "imap.gmail.com", port: 993)
            sock = s
            _ = try s.readLine(timeoutSec: 12)
            try login(s, email: email, pass: pass)
            let (exists, _) = try examineInbox(s)
            let hits = try scanInbox(s, exists: exists, manual: manual)
            try? s.send("\(nextTag()) LOGOUT\r\n")
            s.close()
            return hits
        } catch {
            sock?.close()
            return 0
        }
    }

    private func isStillRunning(gen: UInt64) -> Bool {
        stateLock.lock()
        let r = running && sessionGen == gen
        stateLock.unlock()
        return r
    }

    private func sendIdleDoneIfNeeded(_ s: GstImapSocket) throws {
        stateLock.lock()
        let needSend = !idleDoneSent
        if needSend { idleDoneSent = true }
        stateLock.unlock()
        if needSend {
            try s.send("DONE\r\n")
        }
    }

    private func finishManualCallbacks(with hits: Int, callbacks: [(Int) -> Void]) {
        guard !callbacks.isEmpty else { return }
        DispatchQueue.main.async {
            for cb in callbacks { cb(hits) }
        }
    }

    private func nextTag() -> String {
        stateLock.lock()
        tagCounter += 1
        let n = tagCounter
        stateLock.unlock()
        return String(format: "A%04d", n)
    }

    private func monitorLoop(gen: UInt64) {
        var backoffSec: Double = 2
        while isStillRunning(gen: gen) {
            let email = store.email
            let pass = store.appPassword
            if email.isEmpty || pass.isEmpty {
                store.setStatus("Enter Gmail ID & App Password")
                stop(updateUiStatus: false)
                break
            }

            var sock: GstImapSocket?
            do {
                store.setStatus("Connecting to Gmail...")
                let s = try GstImapSocket(host: "imap.gmail.com", port: 993)
                sock = s
                stateLock.lock()
                guard running && sessionGen == gen else {
                    stateLock.unlock()
                    s.close()
                    break
                }
                activeSocket = s
                stateLock.unlock()

                _ = try s.readLine(timeoutSec: 12)
                try login(s, email: email, pass: pass)
                let (exists0, uidNext0, activeBox) = try examineMailbox(s)
                var exists = exists0
                var uidNext = uidNext0

                backoffSec = 2
                if isStillRunning(gen: gen) {
                    let boxTag = activeBox.caseInsensitiveCompare("INBOX") == .orderedSame ? "" : " [\(activeBox)]"
                    store.setStatus("Listening (Turbo) · \(email)\(boxTag)")
                }

                stateLock.lock()
                let initialManual = manualCheckPending
                manualCheckPending = false
                silentSyncPending = false
                let initialCallbacks = manualCheckCompletions
                manualCheckCompletions.removeAll()
                stateLock.unlock()

                let initHits = try scanInbox(s, exists: exists, manual: initialManual)
                if initHits > 0 { clearTurboBurst() }
                finishManualCallbacks(with: initHits, callbacks: initialCallbacks)

                while isStillRunning(gen: gen) {
                    let idleTag = nextTag()
                    try s.send("\(idleTag) IDLE\r\n")
                    let cont = try s.readLine(timeoutSec: 10)
                    guard cont.hasPrefix("+") else {
                        throw GstImapError.protocolError("IDLE rejected: \(cont)")
                    }

                    stateLock.lock()
                    inIdle = true
                    idleDoneSent = false
                    let burstActive = Date() < turboBurstUntil
                    stateLock.unlock()

                    // Calm mode: 25s uninterrupted IDLE (instant * EXISTS push); Turbo Burst (after EVC click): 1.5s micro-sync
                    let idleWindowSec: Double = burstActive ? 1.5 : 25.0
                    var newMailSignaled = false
                    let deadline = Date().addingTimeInterval(idleWindowSec)
                    while isStillRunning(gen: gen) {
                        stateLock.lock()
                        let wantsManual = manualCheckPending
                        let wantsSilent = silentSyncPending
                        let alreadyDone = idleDoneSent
                        stateLock.unlock()
                        if wantsManual || wantsSilent || alreadyDone {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }

                        let remaining = deadline.timeIntervalSinceNow
                        if remaining <= 0 {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }

                        do {
                            let line = try s.readLine(timeoutSec: min(remaining, idleWindowSec))
                            if line.hasPrefix("\(idleTag) ") {
                                stateLock.lock()
                                idleDoneSent = true
                                stateLock.unlock()
                                break
                            }
                            if let parsedExists = parseExistsLine(line), parsedExists != exists {
                                exists = parsedExists
                                newMailSignaled = true
                                try sendIdleDoneIfNeeded(s)
                                break
                            }
                        } catch GstImapError.timeout {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }
                    }

                    stateLock.lock()
                    inIdle = false
                    stateLock.unlock()

                    if !isStillRunning(gen: gen) { break }

                    while true {
                        let line = try s.readLine(timeoutSec: 8)
                        if let parsedExists = parseExistsLine(line), parsedExists != exists {
                            exists = parsedExists
                            newMailSignaled = true
                        }
                        if line.hasPrefix("\(idleTag) ") {
                            break
                        }
                    }

                    // Hot-path optimization: if Gmail ALREADY pushed `* EXISTS` during IDLE, skip NOOP and fetch immediately (~120ms saved!)
                    if !newMailSignaled {
                        let noopLines = try sendCommand(s, "NOOP")
                        for l in noopLines {
                            if let parsedExists = parseExistsLine(l), parsedExists != exists {
                                exists = parsedExists
                                newMailSignaled = true
                            }
                        }
                    }

                    stateLock.lock()
                    let manualNow = manualCheckPending
                    manualCheckPending = false
                    let silentNow = silentSyncPending
                    silentSyncPending = false
                    let callbacksNow = manualCheckCompletions
                    manualCheckCompletions.removeAll()
                    stateLock.unlock()

                    if manualNow || silentNow || newMailSignaled {
                        let hits = try scanInbox(s, exists: exists, manual: manualNow)
                        if hits > 0 { clearTurboBurst() }
                        finishManualCallbacks(with: hits, callbacks: callbacksNow)
                    } else {
                        finishManualCallbacks(with: 0, callbacks: callbacksNow)
                        if uidNext == 0 {
                            let (_, nextU, _) = try examineMailbox(s)
                            uidNext = nextU
                        }
                    }
                }
            } catch GstImapError.authFailed {
                if isStillRunning(gen: gen) {
                    store.setStatus("Login failed — check Gmail & App Password")
                    store.setServiceEnabled(false)
                    stateLock.lock()
                    running = false
                    let cbs = manualCheckCompletions
                    manualCheckCompletions.removeAll()
                    stateLock.unlock()
                    finishManualCallbacks(with: 0, callbacks: cbs)
                }
                sock?.close()
                break
            } catch {
                sock?.close()
                stateLock.lock()
                if activeSocket === sock { activeSocket = nil }
                inIdle = false
                idleDoneSent = false
                let cbs = manualCheckCompletions
                manualCheckCompletions.removeAll()
                stateLock.unlock()
                finishManualCallbacks(with: 0, callbacks: cbs)
                if !isStillRunning(gen: gen) { break }
                store.setStatus("Reconnecting in \(Int(backoffSec))s...")
                Thread.sleep(forTimeInterval: backoffSec)
                backoffSec = min(backoffSec * 2, 10)
            }
        }
    }

    private func imapEscape(_ s: String) -> String {
        s.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
    }

    private func login(_ s: GstImapSocket, email: String, pass: String) throws {
        let tag = nextTag()
        try s.send("\(tag) LOGIN \"\(imapEscape(email))\" \"\(imapEscape(pass))\"\r\n")
        while true {
            let line = try s.readLine(timeoutSec: 12)
            if line.hasPrefix("\(tag) ") {
                if line.uppercased().contains("\(tag) OK") { return }
                if line.uppercased().contains("AUTHENTICATIONFAILED")
                    || line.uppercased().contains("INVALID CREDENTIALS")
                    || line.uppercased().contains("\(tag) NO") {
                    throw GstImapError.authFailed(line)
                }
                throw GstImapError.protocolError(line)
            }
        }
    }

    private func examineInbox(_ s: GstImapSocket) throws -> (Int, UInt64) {
        let (exists, uidNext, _) = try examineMailbox(s)
        return (exists, uidNext)
    }

    private func examineMailbox(_ s: GstImapSocket) throws -> (Int, UInt64, String) {
        let desired = store.mailbox
        var activeName = desired
        let lines: [String]
        do {
            lines = try sendCommand(s, "EXAMINE \"\(imapEscape(desired))\"")
        } catch {
            if desired.caseInsensitiveCompare("INBOX") != .orderedSame {
                activeName = "INBOX"
                lines = try sendCommand(s, "EXAMINE INBOX")
            } else {
                throw error
            }
        }
        var exists = 0
        var uidNext: UInt64 = 0
        for l in lines {
            if let e = parseExistsLine(l) { exists = e }
            if let r = l.range(of: "UIDNEXT ", options: .caseInsensitive) {
                let tail = l[r.upperBound...]
                let digits = tail.prefix { $0.isNumber }
                if let val = UInt64(digits) { uidNext = val }
            }
        }
        return (exists, uidNext, activeName)
    }

    private func sendCommand(_ s: GstImapSocket, _ cmd: String) throws -> [String] {
        let tag = nextTag()
        try s.send("\(tag) \(cmd)\r\n")
        var out: [String] = []
        while true {
            let line = try s.readLine(timeoutSec: 12)
            if line.hasPrefix("\(tag) ") {
                if !line.uppercased().hasPrefix("\(tag) OK") {
                    throw GstImapError.protocolError(line)
                }
                return out
            }
            out.append(line)
        }
    }

    private func fetchWithLiterals(_ s: GstImapSocket, _ cmd: String) throws -> [GstImapFetchItem] {
        let tag = nextTag()
        try s.send("\(tag) \(cmd)\r\n")
        var items: [GstImapFetchItem] = []

        while true {
            let line = try s.readLine(timeoutSec: 15)
            if line.hasPrefix("\(tag) ") { return items }
            guard line.hasPrefix("* "), line.uppercased().contains("FETCH") else { continue }

            var fullMeta = line
            var literalStr = ""
            if let litSize = parseTrailingLiteralSize(line), litSize > 0 {
                let data = try s.readExact(litSize, timeoutSec: 20)
                literalStr = String(data: data, encoding: .utf8)
                    ?? String(data: data, encoding: .isoLatin1)
                    ?? ""
                let tail = try s.readLine(timeoutSec: 10)
                fullMeta += " " + tail
            }

            if let uid = parseUid(from: fullMeta) {
                let date = parseInternalDate(from: fullMeta)
                items.append(GstImapFetchItem(uid: uid, internalDate: date, literal: literalStr))
            }
        }
    }

    private func scanInbox(_ s: GstImapSocket, exists: Int, manual: Bool) throws -> Int {
        guard exists > 0 else { return 0 }
        let lastUid = store.lastSeenUid
        let singlePacketMode = (!manual && lastUid > 0)
        let fetchCmd: String
        if singlePacketMode {
            // TURBO Single-Packet Fetch: fetches headers + first 8 KB body of brand-new email in ONE round-trip (~150ms)!
            fetchCmd = "UID FETCH \(lastUid + 1):* (UID INTERNALDATE BODY.PEEK[]<0.8192>)"
        } else {
            let lookback = manual ? 20 : 10
            let start = max(1, exists - lookback + 1)
            fetchCmd = "FETCH \(start):\(exists) (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])"
        }

        let itemsList = try fetchWithLiterals(s, fetchCmd).sorted { $0.uid < $1.uid }
        var maxProcessedUid = lastUid
        // GST OTPs are only valid for 10 minutes — ALWAYS enforce freshness cutoff across all scan modes
        // so reopening the app after hours/days never blasts expired OTPs into the clipboard.
        let cutoffDate = Date().addingTimeInterval(-600)
        var foundCount = 0

        for item in itemsList {
            if !manual && lastUid > 0 && item.uid <= lastUid { continue }
            if let d = item.internalDate, d < cutoffDate {
                if item.uid > maxProcessedUid { maxProcessedUid = item.uid }
                continue
            }

            let rawNormalized = item.literal.replacingOccurrences(of: "\r\n", with: "\n")
            let headerPart: String
            if let splitRange = rawNormalized.range(of: "\n\n") {
                headerPart = String(rawNormalized[..<splitRange.lowerBound])
            } else {
                headerPart = rawNormalized
            }

            let headers = GstOtpParser.parseHeaders(headerPart)
            let from = headers["from"] ?? ""
            let subject = headers["subject"] ?? ""

            if GstOtpParser.isLikelyGstOtpEmail(from: from, subject: subject) {
                var parsed: ParsedGstOtp? = nil
                if singlePacketMode && !item.literal.isEmpty {
                    // Instant zero-extra-RTT parse from the single 8 KB packet
                    let bodyText = GstOtpParser.extractBodyFromRawMime(item.literal)
                    parsed = GstOtpParser.parse(from: from, subject: subject, bodyText: bodyText)
                }
                if parsed == nil {
                    // Fallback to full message fetch (for manual checks or unusually large >8 KB forwarded HTML emails)
                    let bodyItems = try fetchWithLiterals(s, "UID FETCH \(item.uid) (UID BODY.PEEK[])")
                    if let rawMime = bodyItems.first?.literal, !rawMime.isEmpty {
                        let bodyText = GstOtpParser.extractBodyFromRawMime(rawMime)
                        parsed = GstOtpParser.parse(from: from, subject: subject, bodyText: bodyText)
                    }
                }

                if let parsed = parsed {
                    let tsMs = (item.internalDate ?? Date()).timeIntervalSince1970 * 1000.0
                    let entry = GstOtpEntry(
                        otp: parsed.otp,
                        clientName: parsed.clientName,
                        formRef: parsed.formRef,
                        timestampMs: tsMs,
                        emailUid: item.uid
                    )
                    let isNew = store.addOtpIfNew(entry)
                    if isNew {
                        GstOtpNotificationCenter.shared.dispatchOtpArrival(entry)
                        foundCount += 1
                    }
                }
            }

            if item.uid > maxProcessedUid {
                maxProcessedUid = item.uid
            }
        }

        if maxProcessedUid > lastUid {
            store.lastSeenUid = maxProcessedUid
        }
        return foundCount
    }

    private func parseExistsLine(_ line: String) -> Int? {
        let parts = line.split(separator: " ")
        if parts.count == 3, parts[0] == "*", parts[2].uppercased() == "EXISTS", let n = Int(parts[1]) {
            return n
        }
        return nil
    }

    private func parseTrailingLiteralSize(_ line: String) -> Int? {
        guard line.hasSuffix("}"), let open = line.lastIndex(of: "{") else { return nil }
        let numStr = line[line.index(after: open)..<line.index(before: line.endIndex)]
        return Int(numStr)
    }

    private func parseUid(from text: String) -> UInt64? {
        guard let r = text.range(of: "UID ", options: .caseInsensitive) else { return nil }
        let tail = text[r.upperBound...]
        let digits = tail.prefix { $0.isNumber }
        return UInt64(digits)
    }

    private func parseInternalDate(from text: String) -> Date? {
        guard let r = text.range(of: "INTERNALDATE \"", options: .caseInsensitive) else { return nil }
        let tail = text[r.upperBound...]
        guard let endQ = tail.firstIndex(of: "\"") else { return nil }
        let dateStr = String(tail[..<endQ]).trimmingCharacters(in: .whitespaces)
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.dateFormat = "d-MMM-yyyy HH:mm:ss Z"
        return fmt.date(from: dateStr)
    }
}
