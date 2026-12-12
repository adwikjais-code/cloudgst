import Foundation

/// Compiled into both CloudGST and CloudGSTShare. SideStore can provision a
/// team-qualified group without changing string literals in the executables.
enum RegistrationShareGroup {
    static let original = "group.com.cloudgst.app"

    // Read only our own provisioning metadata. It supplies candidate names,
    // not authorization: containerURL still enforces the installed entitlements.
    static func candidates(profile: Data?, hostID: String?) -> [String] {
        var names = [String]()
        func add(_ name: String) {
            if !names.contains(name) { names.append(name) }
        }
        if let profile = profile,
           let start = profile.range(of: Data("<plist".utf8)),
           let end = profile.range(of: Data("</plist>".utf8), in: start.upperBound..<profile.endIndex),
           let plist = try? PropertyListSerialization.propertyList(
               from: profile.subdata(in: start.lowerBound..<end.upperBound), options: [], format: nil
           ) as? [String: Any] {
            let entitlements = plist["Entitlements"] as? [String: Any]
            let groups = entitlements?["com.apple.security.application-groups"] as? [String] ?? []
            for group in groups.sorted() where group.hasPrefix(original + ".") && !group.contains("*") {
                add(group)
            }
            if let team = (plist["TeamIdentifier"] as? [String])?.first, !team.isEmpty {
                add(original + "." + team)
            }
        }
        if let hostID = hostID, hostID.hasPrefix("com.cloudgst.app.") {
            add("group." + hostID)
        }
        add(original)
        return names
    }

    static let container: URL? = {
        let bundle = Bundle.main
        let profile = bundle.url(forResource: "embedded", withExtension: "mobileprovision")
            .flatMap { try? Data(contentsOf: $0) }
        // Both targets should derive the same fallback, never the .share ID.
        let host = bundle.bundleURL.pathExtension == "appex"
            ? Bundle(url: bundle.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
            : bundle
        for name in candidates(profile: profile, hostID: host?.bundleIdentifier) {
            if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name) {
                return url
            }
        }
        return nil
    }()
}
