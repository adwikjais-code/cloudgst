import Foundation
import Security

struct OtpEntry: Codable, Identifiable, Equatable {
    var id: String { "\(otp)_\(Int(timestampMs))" }
    let otp: String
    let clientName: String
    let formRef: String
    let timestampMs: Double
    let emailUid: UInt64
}

final class OtpStore: ObservableObject {
    static let shared = OtpStore()

    private let defaults = UserDefaults.standard
    private let keychainService = "com.adwik.gstotp.creds"
    private let keyEmail = "gstotp_email"
    private let keyPassAccount = "gmail_app_password"
    private let keyEnabled = "gstotp_service_enabled"
    private let keyAutoCopy = "gstotp_auto_copy"
    private let keyLastUid = "gstotp_last_seen_uid"
    private let keyHistory = "gstotp_history_json"
    private let maxHistory = 30

    @Published var status: String = "Stopped"
    @Published var isServiceEnabled: Bool
    @Published var isAutoCopyEnabled: Bool
    @Published var history: [OtpEntry]

    private let lock = NSLock()

    private init() {
        self.isServiceEnabled = defaults.bool(forKey: keyEnabled)
        if defaults.object(forKey: keyAutoCopy) == nil {
            defaults.set(true, forKey: keyAutoCopy)
        }
        self.isAutoCopyEnabled = defaults.bool(forKey: keyAutoCopy)
        self.history = Self.loadHistory(from: defaults, key: keyHistory)
    }

    var email: String {
        (defaults.string(forKey: keyEmail) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var appPassword: String {
        readKeychain(account: keyPassAccount)
            .replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
    }

    var lastSeenUid: UInt64 {
        get { UInt64(defaults.object(forKey: keyLastUid) as? UInt64 ?? UInt64(defaults.integer(forKey: keyLastUid))) }
        set { defaults.set(newValue, forKey: keyLastUid) }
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
    }

    func setServiceEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: keyEnabled)
        DispatchQueue.main.async {
            self.isServiceEnabled = enabled
        }
    }

    func setAutoCopyEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: keyAutoCopy)
        DispatchQueue.main.async {
            self.isAutoCopyEnabled = enabled
        }
    }

    func setStatus(_ text: String) {
        DispatchQueue.main.async {
            self.status = text
        }
    }

    @discardableResult
    func addOtpIfNew(_ entry: OtpEntry) -> Bool {
        lock.lock()
        var list = Self.loadHistory(from: defaults, key: keyHistory)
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
        saveHistory(list)
        lock.unlock()
        DispatchQueue.main.async {
            self.history = list
        }
        return true
    }

    func clearHistory() {
        lock.lock()
        saveHistory([])
        lock.unlock()
        DispatchQueue.main.async {
            self.history = []
        }
    }

    private func saveHistory(_ list: [OtpEntry]) {
        if let data = try? JSONEncoder().encode(list) {
            defaults.set(data, forKey: keyHistory)
        }
    }

    private static func loadHistory(from defaults: UserDefaults, key: String) -> [OtpEntry] {
        guard let data = defaults.data(forKey: key),
              let decoded = try? JSONDecoder().decode([OtpEntry].self, from: data) else {
            return []
        }
        return decoded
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
