// Run with the shared resolver on the macOS builder; no real profiles required.
let base = RegistrationShareGroup.original
let assigned = base + ".TESTTEAM01"
let sample: [String: Any] = [
    "TeamIdentifier": ["TESTTEAM01"],
    "Entitlements": ["com.apple.security.application-groups": ["group.unrelated", base + ".*", assigned]]
]
let xml = try PropertyListSerialization.data(fromPropertyList: sample, format: .xml, options: 0)
let wrapped = Data([0xff, 0x00]) + xml + Data([0xff, 0x00])
let resolve = RegistrationShareGroup.candidates(profile:hostID:)
precondition(resolve(wrapped, nil) == [assigned, base])
precondition(resolve(wrapped, "com.cloudgst.app.TESTTEAM01") == [assigned, base])
precondition(resolve(nil, "com.cloudgst.app.TESTTEAM01") == [assigned, base])
precondition(resolve(Data("<plist>".utf8), nil) == [base])
precondition(resolve(nil, "com.cloudgst.app") == [base])
print("CloudGST Share group resolution passed")
