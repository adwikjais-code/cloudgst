import Foundation
import Network

enum ImapError: Error {
    case authFailed(String)
    case connectionClosed
    case timeout
    case protocolError(String)
}

private final class ImapSocket {
    private let conn: NWConnection
    private let queue = DispatchQueue(label: "com.adwik.gstotp.imap.socket")
    private let stateLock = NSLock()
    private var buffer = Data()
    private var closed = false
    private var connectError: Error?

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
                self.stateLock.lock()
                if !signaled {
                    signaled = true
                    readySem.signal()
                }
                self.stateLock.unlock()
            case .failed(let err):
                self.stateLock.lock()
                self.closed = true
                self.connectError = err
                if !signaled {
                    signaled = true
                    readySem.signal()
                }
                self.stateLock.unlock()
            case .cancelled:
                self.stateLock.lock()
                self.closed = true
                if !signaled {
                    signaled = true
                    readySem.signal()
                }
                self.stateLock.unlock()
            default:
                break
            }
        }
        conn.start(queue: queue)

        if readySem.wait(timeout: .now() + 12) == .timedOut {
            conn.cancel()
            throw ImapError.timeout
        }
        stateLock.lock()
        let err = connectError
        let isClosed = closed
        stateLock.unlock()
        if let err = err { throw err }
        if isClosed { throw ImapError.connectionClosed }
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
            throw ImapError.timeout
        }
        if let err = sendErr { throw err }
    }

    private func fillBuffer(timeoutSec: Double) throws {
        let sem = DispatchSemaphore(value: 0)
        var recvData: Data?
        var recvErr: Error?
        var isComplete = false

        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, complete, err in
            recvData = data
            recvErr = err
            isComplete = complete
            sem.signal()
        }

        if sem.wait(timeout: .now() + timeoutSec) == .timedOut {
            throw ImapError.timeout
        }
        if let err = recvErr { throw err }
        if let data = recvData, !data.isEmpty {
            buffer.append(data)
        } else if isComplete {
            throw ImapError.connectionClosed
        }
    }

    func readLine(timeoutSec: Double = 12) throws -> String {
        let crlf = Data([0x0D, 0x0A])
        while true {
            if let range = buffer.range(of: crlf) {
                let lineData = buffer.subdata(in: 0..<range.lowerBound)
                buffer.removeSubrange(0..<range.upperBound)
                return String(data: lineData, encoding: .utf8)
                    ?? String(data: lineData, encoding: .isoLatin1)
                    ?? ""
            }
            try fillBuffer(timeoutSec: timeoutSec)
        }
    }

    func readExact(_ count: Int, timeoutSec: Double = 20) throws -> Data {
        while buffer.count < count {
            try fillBuffer(timeoutSec: timeoutSec)
        }
        let chunk = buffer.subdata(in: 0..<count)
        buffer.removeSubrange(0..<count)
        return chunk
    }

    func close() {
        stateLock.lock()
        closed = true
        stateLock.unlock()
        conn.cancel()
    }
}

private struct ImapFetchItem {
    let uid: UInt64
    let internalDate: Date?
    let literal: String
}

final class ImapMonitor: ObservableObject {
    static let shared = ImapMonitor()

    private let store = OtpStore.shared
    private let stateLock = NSLock()
    private var running = false
    private var sessionGen: UInt64 = 0
    private var workerThread: Thread?
    private weak var activeSocket: ImapSocket?
    private var inIdle = false
    private var idleDoneSent = false
    private var manualCheckPending = false
    private var manualCheckCompletions: [(Int) -> Void] = []
    private var tagCounter = 0

    private init() {}

    /// Starts monitoring ONLY if enabled and not already running (prevents Split View / onAppear reconnect thrashing).
    func startIfEnabled() {
        guard store.isServiceEnabled, !store.email.isEmpty, !store.appPassword.isEmpty else { return }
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
        let t = Thread { [weak self] in
            self?.monitorLoop(gen: myGen)
        }
        t.name = "GstImapWorker-\(myGen)"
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
        var sock: ImapSocket?
        do {
            let s = try ImapSocket(host: "imap.gmail.com", port: 993)
            sock = s
            _ = try s.readLine(timeoutSec: 12) // server greeting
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

    private func sendIdleDoneIfNeeded(_ s: ImapSocket) throws {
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

            var sock: ImapSocket?
            do {
                store.setStatus("Connecting to Gmail...")
                let s = try ImapSocket(host: "imap.gmail.com", port: 993)
                sock = s
                stateLock.lock()
                guard running && sessionGen == gen else {
                    stateLock.unlock()
                    s.close()
                    break
                }
                activeSocket = s
                stateLock.unlock()

                _ = try s.readLine(timeoutSec: 12) // greeting
                try login(s, email: email, pass: pass)
                var (exists, uidNext) = try examineInbox(s)

                backoffSec = 2
                if isStillRunning(gen: gen) {
                    store.setStatus("Listening (Instant) · \(email)")
                }

                stateLock.lock()
                let initialManual = manualCheckPending
                manualCheckPending = false
                let initialCallbacks = manualCheckCompletions
                manualCheckCompletions.removeAll()
                stateLock.unlock()

                let initHits = try scanInbox(s, exists: exists, manual: initialManual)
                finishManualCallbacks(with: initHits, callbacks: initialCallbacks)

                while isStillRunning(gen: gen) {
                    let idleTag = nextTag()
                    try s.send("\(idleTag) IDLE\r\n")
                    let cont = try s.readLine(timeoutSec: 10)
                    guard cont.hasPrefix("+") else {
                        throw ImapError.protocolError("IDLE rejected: \(cont)")
                    }

                    stateLock.lock()
                    inIdle = true
                    idleDoneSent = false
                    stateLock.unlock()

                    var newMailSignaled = false

                    // Wait up to 10s in IDLE — Gmail pushes `* N EXISTS` in <1s!
                    let deadline = Date().addingTimeInterval(10)
                    while isStillRunning(gen: gen) {
                        stateLock.lock()
                        let wantsManual = manualCheckPending
                        let alreadyDone = idleDoneSent
                        stateLock.unlock()
                        if wantsManual || alreadyDone {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }

                        let remaining = deadline.timeIntervalSinceNow
                        if remaining <= 0 {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }

                        do {
                            let line = try s.readLine(timeoutSec: min(remaining, 10))
                            if line.hasPrefix("\(idleTag) ") {
                                stateLock.lock()
                                idleDoneSent = true
                                stateLock.unlock()
                                break
                            }
                            if let parsedExists = parseExistsLine(line) {
                                if parsedExists != exists {
                                    exists = parsedExists
                                    newMailSignaled = true
                                    try sendIdleDoneIfNeeded(s)
                                    break
                                }
                            }
                        } catch ImapError.timeout {
                            try sendIdleDoneIfNeeded(s)
                            break
                        }
                    }

                    stateLock.lock()
                    inIdle = false
                    stateLock.unlock()

                    if !isStillRunning(gen: gen) { break }

                    // Drain until IDLE tagged completion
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

                    // Quick NOOP confirms liveness and picks up any missed EXISTS
                    let noopLines = try sendCommand(s, "NOOP")
                    for l in noopLines {
                        if let parsedExists = parseExistsLine(l), parsedExists != exists {
                            exists = parsedExists
                            newMailSignaled = true
                        }
                    }

                    stateLock.lock()
                    let manualNow = manualCheckPending
                    manualCheckPending = false
                    let callbacksNow = manualCheckCompletions
                    manualCheckCompletions.removeAll()
                    stateLock.unlock()

                    if manualNow || newMailSignaled {
                        let hits = try scanInbox(s, exists: exists, manual: manualNow)
                        finishManualCallbacks(with: hits, callbacks: callbacksNow)
                    } else {
                        finishManualCallbacks(with: 0, callbacks: callbacksNow)
                        if uidNext == 0 {
                            let (_, nextU) = try examineInbox(s)
                            uidNext = nextU
                        }
                    }
                }
            } catch ImapError.authFailed {
                if isStillRunning(gen: gen) {
                    store.setStatus("Login failed — check Gmail & 16-digit App Password")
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

    private func login(_ s: ImapSocket, email: String, pass: String) throws {
        let tag = nextTag()
        try s.send("\(tag) LOGIN \"\(imapEscape(email))\" \"\(imapEscape(pass))\"\r\n")
        while true {
            let line = try s.readLine(timeoutSec: 12)
            if line.hasPrefix("\(tag) ") {
                if line.uppercased().contains("\(tag) OK") {
                    return
                }
                if line.uppercased().contains("AUTHENTICATIONFAILED") || line.uppercased().contains("INVALID CREDENTIALS") || line.uppercased().contains("\(tag) NO") {
                    throw ImapError.authFailed(line)
                }
                throw ImapError.protocolError(line)
            }
        }
    }

    private func examineInbox(_ s: ImapSocket) throws -> (Int, UInt64) {
        let lines = try sendCommand(s, "EXAMINE INBOX")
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
        return (exists, uidNext)
    }

    private func sendCommand(_ s: ImapSocket, _ cmd: String) throws -> [String] {
        let tag = nextTag()
        try s.send("\(tag) \(cmd)\r\n")
        var out: [String] = []
        while true {
            let line = try s.readLine(timeoutSec: 12)
            if line.hasPrefix("\(tag) ") {
                if !line.uppercased().hasPrefix("\(tag) OK") {
                    throw ImapError.protocolError(line)
                }
                return out
            }
            out.append(line)
        }
    }

    private func fetchWithLiterals(_ s: ImapSocket, _ cmd: String) throws -> [ImapFetchItem] {
        let tag = nextTag()
        try s.send("\(tag) \(cmd)\r\n")
        var items: [ImapFetchItem] = []

        while true {
            let line = try s.readLine(timeoutSec: 15)
            if line.hasPrefix("\(tag) ") {
                return items
            }
            guard line.hasPrefix("* "), line.uppercased().contains("FETCH") else {
                continue
            }

            var fullMeta = line
            var literalStr = ""
            if let litSize = parseTrailingLiteralSize(line), litSize > 0 {
                let data = try s.readExact(litSize, timeoutSec: 20)
                literalStr = String(data: data, encoding: .utf8)
                    ?? String(data: data, encoding: .isoLatin1)
                    ?? ""
                // Read closing parenthesis line after literal
                let tail = try s.readLine(timeoutSec: 10)
                fullMeta += " " + tail
            }

            if let uid = parseUid(from: fullMeta) {
                let date = parseInternalDate(from: fullMeta)
                items.append(ImapFetchItem(uid: uid, internalDate: date, literal: literalStr))
            }
        }
    }

    private func scanInbox(_ s: ImapSocket, exists: Int, manual: Bool) throws -> Int {
        guard exists > 0 else { return 0 }
        let lastUid = store.lastSeenUid
        let headerCmd: String
        if !manual && lastUid > 0 {
            headerCmd = "UID FETCH \(lastUid + 1):* (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])"
        } else {
            let lookback = manual ? 20 : 10
            let start = max(1, exists - lookback + 1)
            headerCmd = "FETCH \(start):\(exists) (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])"
        }

        let headersList = try fetchWithLiterals(s, headerCmd)
        var maxProcessedUid = lastUid
        let cutoffDate = Date().addingTimeInterval(manual ? -3600 : -900)
        var foundCount = 0

        for item in headersList {
            if !manual && lastUid > 0 && item.uid <= lastUid {
                continue
            }
            if manual || lastUid == 0 {
                if let d = item.internalDate, d < cutoffDate {
                    if item.uid > maxProcessedUid { maxProcessedUid = item.uid }
                    continue
                }
            }

            let headers = GstOtpParser.parseHeaders(item.literal)
            let from = headers["from"] ?? ""
            let subject = headers["subject"] ?? ""

            if GstOtpParser.isLikelyGstOtpEmail(from: from, subject: subject) {
                let bodyItems = try fetchWithLiterals(s, "UID FETCH \(item.uid) (UID BODY.PEEK[])")
                if let rawMime = bodyItems.first?.literal, !rawMime.isEmpty {
                    let bodyText = GstOtpParser.extractBodyFromRawMime(rawMime)
                    if let parsed = GstOtpParser.parse(from: from, subject: subject, bodyText: bodyText) {
                        let tsMs = (item.internalDate ?? Date()).timeIntervalSince1970 * 1000.0
                        let entry = OtpEntry(
                            otp: parsed.otp,
                            clientName: parsed.clientName,
                            formRef: parsed.formRef,
                            timestampMs: tsMs,
                            emailUid: item.uid
                        )
                        let isNew = store.addOtpIfNew(entry)
                        if isNew || manual {
                            NotificationManager.shared.notifyOtp(entry, autoCopy: store.isAutoCopyEnabled)
                            foundCount += 1
                        }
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
        let dateStr = String(tail[..<endQ])
        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.dateFormat = "d-MMM-yyyy HH:mm:ss Z"
        return fmt.date(from: dateStr)
    }
}
