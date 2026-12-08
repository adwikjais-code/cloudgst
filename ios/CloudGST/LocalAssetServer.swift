import Foundation
import Network

/// Embedded loopback-only HTTP server (127.0.0.1) serving Bundle.main/app/
/// so WKWebView gets a stable HTTP origin (persistent localStorage, PDF.js worker, standard CORS fetch).
/// Cleanly pauses on app background and restarts on the exact same port (18472) on foreground
/// so iPadOS background socket suspension never causes missing CSS / unstyled pages.
/// IMPORTANT: once a port is bound, it is persisted in UserDefaults and reused on every
/// future launch — falling back to a *different* port would change the WKWebView origin and
/// make the previous localStorage (saved clients, sync URL, settings) invisible.
final class LocalAssetServer {
    static let preferredPort: UInt16 = 18472
    private static let storedPortKey = "CloudGST.LocalAssetServer.Port"
    private static let maxSamePortRetries = 6

    private let queue = DispatchQueue(label: "com.cloudgst.localserver", qos: .userInitiated)
    private var listener: NWListener?
    private let rootURL: URL
    private(set) var port: UInt16 = preferredPort
    private(set) var isReady = false
    private var isPaused = false
    private var isStarting = false
    private var hasEverBound = false
    private var pendingCompletions: [(URL) -> Void] = []

    init(rootURL: URL) {
        self.rootURL = rootURL.standardizedFileURL
    }

    var baseURL: URL {
        URL(string: "http://127.0.0.1:\(port)/index.html")!
    }

    /// Port persisted from a previous successful bind (survives process relaunch, unlike hasEverBound).
    private var storedPort: UInt16? {
        let v = UserDefaults.standard.object(forKey: Self.storedPortKey) as? Int ?? 0
        return (v > 0 && v <= 65535) ? UInt16(v) : nil
    }

    private func persistBoundPort(_ p: UInt16) {
        UserDefaults.standard.set(Int(p), forKey: Self.storedPortKey)
    }

    func start(completion: @escaping (URL) -> Void) {
        ensureRunning(forceRestart: false, completion: completion)
    }

    func ensureRunning(forceRestart: Bool = false, completion: ((URL) -> Void)? = nil) {
        queue.async { [weak self] in
            guard let self = self else { return }
            self.isPaused = false
            if let cb = completion {
                self.pendingCompletions.append(cb)
            }
            if !forceRestart, self.isReady, let l = self.listener, l.state == .ready {
                self.flushCompletions()
                return
            }
            if !forceRestart, self.isStarting {
                // Already restarting; completion will fire once ready.
                return
            }
            let stored = self.storedPort
            let target = self.hasEverBound ? self.port : (stored ?? Self.preferredPort)
            // Fallback to a different port sirf tab allowed jab pehle kabhi koi port bind nahi hua
            // (fresh first-launch aur 18472 busy) — phir bhi jo port bind ho woh UserDefaults me persist hoga,
            // taaki origin flip na ho; stored port hone par hamesha wahi port use hoga.
            self.startOnPort(target, retriesLeft: Self.maxSamePortRetries, fallbackAllowed: self.hasEverBound ? false : (stored == nil))
        }
    }

    /// Cleanly tears down the listening socket before iPadOS suspends the app,
    /// avoiding POSIXError 53 / zombie NWListener sockets on resume.
    func pauseForBackground() {
        queue.async { [weak self] in
            guard let self = self else { return }
            self.isPaused = true
            self.isStarting = false
            self.isReady = false
            self.listener?.stateUpdateHandler = nil
            self.listener?.cancel()
            self.listener = nil
        }
    }

    func stop() {
        pauseForBackground()
    }

    private func flushCompletions() {
        let callbacks = pendingCompletions
        pendingCompletions.removeAll()
        let url = baseURL
        if !callbacks.isEmpty {
            DispatchQueue.main.async {
                for cb in callbacks { cb(url) }
            }
        }
    }

    private func startOnPort(_ targetPort: UInt16, retriesLeft: Int, fallbackAllowed: Bool) {
        listener?.stateUpdateHandler = nil
        listener?.cancel()
        listener = nil
        isReady = false
        isStarting = true

        guard !isPaused else {
            isStarting = false
            return
        }

        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        params.requiredLocalEndpoint = NWEndpoint.hostPort(
            host: NWEndpoint.Host("127.0.0.1"),
            port: NWEndpoint.Port(rawValue: targetPort)!
        )

        do {
            let newListener = try NWListener(using: params)
            newListener.stateUpdateHandler = { [weak self, weak newListener] state in
                guard let self = self, let active = newListener, self.listener === active else { return }
                switch state {
                case .ready:
                    let bound = active.port?.rawValue ?? targetPort
                    self.port = bound
                    self.hasEverBound = true
                    self.persistBoundPort(bound)
                    self.isReady = true
                    self.isStarting = false
                    self.flushCompletions()
                case .failed:
                    self.isReady = false
                    self.isStarting = false
                    active.stateUpdateHandler = nil
                    active.cancel()
                    self.listener = nil
                    guard !self.isPaused else { return }
                    if retriesLeft > 0 {
                        self.queue.asyncAfter(deadline: .now() + 0.08) { [weak self] in
                            guard let self = self, !self.isPaused else { return }
                            self.startOnPort(targetPort, retriesLeft: retriesLeft - 1, fallbackAllowed: fallbackAllowed)
                        }
                    } else if fallbackAllowed {
                        self.startOnPort(Self.nextPort(after: targetPort), retriesLeft: 2, fallbackAllowed: false)
                    } else {
                        self.flushCompletions()
                    }
                case .cancelled:
                    self.isReady = false
                    self.isStarting = false
                default:
                    break
                }
            }
            newListener.newConnectionHandler = { [weak self] conn in
                self?.handleConnection(conn)
            }
            self.listener = newListener
            newListener.start(queue: queue)
        } catch {
            isStarting = false
            if retriesLeft > 0 && !isPaused {
                queue.asyncAfter(deadline: .now() + 0.08) { [weak self] in
                    guard let self = self, !self.isPaused else { return }
                    self.startOnPort(targetPort, retriesLeft: retriesLeft - 1, fallbackAllowed: fallbackAllowed)
                }
            } else if fallbackAllowed && !isPaused {
                startOnPort(Self.nextPort(after: targetPort), retriesLeft: 2, fallbackAllowed: false)
            } else {
                flushCompletions()
            }
        }
    }

    private static let maxRequestBytes = 64 * 1024
    private static let maxRequestPackets = 40

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: queue)
        receiveRequest(conn, accumulated: Data(), packets: 0)
    }

    /// Ek TCP read par bharosa nahi kiya ja sakta: request kabhi 2 packets me aati hai, aur tab
    /// adhoori first line se galat path nikal kar 404 milta tha (page bina CSS ke -> reload flicker).
    /// Isliye jab tak header ka aakhir (\r\n\r\n) na mile, tab tak padhte rehte hain.
    private func receiveRequest(_ conn: NWConnection, accumulated: Data, packets: Int) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, isComplete, error in
            guard let self = self else { conn.cancel(); return }
            var buffer = accumulated
            if let data = data, !data.isEmpty { buffer.append(data) }
            let headerComplete = buffer.range(of: Data("\r\n\r\n".utf8)) != nil
            if headerComplete || buffer.count > Self.maxRequestBytes
                || isComplete || error != nil || packets >= Self.maxRequestPackets {
                self.respond(conn, requestData: buffer)
            } else {
                self.receiveRequest(conn, accumulated: buffer, packets: packets + 1)
            }
        }
    }

    private func respond(_ conn: NWConnection, requestData: Data) {
        let reqStr = String(data: requestData, encoding: .utf8) ?? ""
        guard !reqStr.isEmpty else {
            conn.cancel()
            return
        }
        let firstLine = reqStr.split(separator: "\r\n", maxSplits: 1).first ?? ""
        let parts = firstLine.split(separator: " ")
        let method = parts.count > 0 ? String(parts[0]) : "GET"
        var rawPath = parts.count > 1 ? String(parts[1]) : "/index.html"
        if let qIdx = rawPath.firstIndex(of: "?") {
            rawPath = String(rawPath[..<qIdx])
        }
        rawPath = rawPath.removingPercentEncoding ?? rawPath
        if rawPath == "/" || rawPath.isEmpty { rawPath = "/index.html" }
        while rawPath.hasPrefix("/") { rawPath.removeFirst() }

        let fileURL = rootURL.appendingPathComponent(rawPath).standardizedFileURL
        // Guard against path traversal outside bundle app/
        guard (fileURL.path == rootURL.path || fileURL.path.hasPrefix(self.rootURL.path + "/")),
              FileManager.default.fileExists(atPath: fileURL.path),
              let body = try? Data(contentsOf: fileURL) else {
            let notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found"
            conn.send(content: notFound.data(using: .utf8), completion: .contentProcessed { _ in conn.cancel() })
            return
        }

        let ext = fileURL.pathExtension.lowercased()
        let mime = Self.mimeType(for: ext)
        let cacheControl = "no-store, no-cache, must-revalidate"
        let header = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: \(mime)\r\n"
            + "Content-Length: \(body.count)\r\n"
            + "Cache-Control: \(cacheControl)\r\n"
            + "Connection: close\r\n\r\n"
        var response = Data(header.utf8)
        if method.uppercased() != "HEAD" {
            response.append(body)
        }
        conn.send(content: response, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }

    /// UInt16 overflow (65535 + 1) crash se bachne ke liye safe increment
    private static func nextPort(after port: UInt16) -> UInt16 {
        port < UInt16.max ? port + 1 : 1024
    }

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "wasm": return "application/wasm"
        default: return "application/octet-stream"
        }
    }
}
