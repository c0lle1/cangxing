import Foundation
import Darwin

/// A loopback-only static file server. Personal records remain in WKWebView's
/// persistent IndexedDB; this server never accepts uploads or exposes them.
final class LocalWebServer {
    enum Failure: LocalizedError {
        case missingResources
        case portOccupied(UInt16)
        case system(String)
        var errorDescription: String? {
            switch self {
            case .missingResources: return "应用资源不完整。请重新解压完整的藏星应用后再试。"
            case .portOccupied(let port): return "藏星需要的本机端口 \(port) 正被占用。请退出其他藏星实例或占用该端口的程序，然后重试。为保证档案持续可读，应用不会自动切换端口。"
            case .system(let message): return "无法启动本机档案服务：\(message)"
            }
        }
    }

    let root: URL
    let port: UInt16
    private let stateLock = NSLock()
    private var listener: Int32 = -1
    private let acceptQueue = DispatchQueue(label: "studio.herarchive.mac.server.accept", qos: .userInitiated)
    private let clientQueue = DispatchQueue(label: "studio.herarchive.mac.server.clients", qos: .userInitiated, attributes: .concurrent)

    init(root: URL, port: UInt16 = 18766) {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
        self.port = port
    }

    @discardableResult func start() throws -> URL {
        stateLock.lock()
        defer { stateLock.unlock() }
        if listener >= 0 { return origin }
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent("index.html").path) else { throw Failure.missingResources }
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw Failure.system(String(cString: strerror(errno))) }
        var reuse: Int32 = 1
        _ = withUnsafePointer(to: &reuse) { setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, $0, socklen_t(MemoryLayout<Int32>.size)) }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let bound = withUnsafePointer(to: &address) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0 else {
            let code = errno
            Darwin.close(fd)
            if code == EADDRINUSE { throw Failure.portOccupied(port) }
            throw Failure.system(String(cString: strerror(code)))
        }
        guard Darwin.listen(fd, 16) == 0 else {
            let message = String(cString: strerror(errno))
            Darwin.close(fd)
            throw Failure.system(message)
        }
        listener = fd
        acceptQueue.async { [weak self] in self?.acceptClients(fd) }
        return origin
    }

    var origin: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    func stop() {
        stateLock.lock()
        let fd = listener
        listener = -1
        stateLock.unlock()
        if fd >= 0 { _ = Darwin.shutdown(fd, SHUT_RDWR); Darwin.close(fd) }
    }

    deinit { stop() }

    private func isListening(_ fd: Int32) -> Bool {
        stateLock.lock(); defer { stateLock.unlock() }
        return listener == fd
    }

    private func acceptClients(_ fd: Int32) {
        while isListening(fd) {
            let client = Darwin.accept(fd, nil, nil)
            if client < 0 {
                if errno == EINTR { continue }
                break
            }
            var noPipe: Int32 = 1
            _ = withUnsafePointer(to: &noPipe) { setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, $0, socklen_t(MemoryLayout<Int32>.size)) }
            var timeout = timeval(tv_sec: 15, tv_usec: 0)
            _ = withUnsafePointer(to: &timeout) { setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, $0, socklen_t(MemoryLayout<timeval>.size)) }
            _ = withUnsafePointer(to: &timeout) { setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, $0, socklen_t(MemoryLayout<timeval>.size)) }
            clientQueue.async { [weak self] in
                defer { Darwin.close(client) }
                self?.serve(client)
            }
        }
    }

    private func serve(_ fd: Int32) {
        var request = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        let delimiter = Data([13, 10, 13, 10])
        while request.range(of: delimiter) == nil && request.count < 16384 {
            let received = Darwin.recv(fd, &buffer, buffer.count, 0)
            guard received > 0 else { return }
            request.append(contentsOf: buffer.prefix(received))
        }
        guard request.range(of: delimiter) != nil,
              let text = String(data: request, encoding: .utf8),
              let firstLine = text.components(separatedBy: "\r\n").first else {
            sendError(fd, status: "400 Bad Request"); return
        }
        let parts = firstLine.split(separator: " ")
        guard parts.count == 3, parts[2].hasPrefix("HTTP/1.") else { sendError(fd, status: "400 Bad Request"); return }
        let method = String(parts[0])
        guard method == "GET" || method == "HEAD" else { sendError(fd, status: "405 Method Not Allowed"); return }
        let rawTarget = String(parts[1])
        guard rawTarget.hasPrefix("/"), !rawTarget.hasPrefix("//"),
              let components = URLComponents(string: "http://127.0.0.1\(rawTarget)") else {
            sendError(fd, status: "400 Bad Request"); return
        }
        let path = components.path
        guard !path.contains("\0"), !path.contains("\\") else { sendError(fd, status: "400 Bad Request"); return }
        if path == "/__her_archive_native_health" {
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"
            let data = (try? JSONSerialization.data(withJSONObject: ["app": "studio.herarchive.mac", "version": version])) ?? Data()
            send(fd, status: "200 OK", type: "application/json; charset=utf-8", data: data, headOnly: method == "HEAD")
            return
        }
        let relative = String(path.dropFirst())
        var file = root.appendingPathComponent(relative).standardizedFileURL.resolvingSymlinksInPath()
        if path.hasSuffix("/") { file.appendPathComponent("index.html") }
        guard file.path.hasPrefix(root.path + "/"),
              let attributes = try? FileManager.default.attributesOfItem(atPath: file.path),
              attributes[.type] as? FileAttributeType == .typeRegular,
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            sendError(fd, status: "404 Not Found", headOnly: method == "HEAD"); return
        }
        send(fd, status: "200 OK", type: mime(file.pathExtension.lowercased()), data: data, headOnly: method == "HEAD")
    }

    private func mime(_ ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "avif": return "image/avif"
        case "bmp": return "image/bmp"
        case "wasm": return "application/wasm"
        // These are deliberately not HTTP Content-Encoding: gzip. OCR inflates them.
        case "gz": return "application/gzip"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    private func sendError(_ fd: Int32, status: String, headOnly: Bool = false) {
        send(fd, status: status, type: "text/plain; charset=utf-8", data: Data(status.utf8), headOnly: headOnly)
    }

    private func send(_ fd: Int32, status: String, type: String, data: Data, headOnly: Bool) {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(data.count)\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
        guard writeAll(fd, data: Data(header.utf8)), !headOnly else { return }
        _ = writeAll(fd, data: data)
    }

    @discardableResult private func writeAll(_ fd: Int32, data: Data) -> Bool {
        data.withUnsafeBytes { bytes -> Bool in
            guard let base = bytes.baseAddress else { return true }
            var written = 0
            while written < data.count {
                let count = Darwin.send(fd, base.advanced(by: written), min(data.count - written, 65536), 0)
                if count < 0 && errno == EINTR { continue }
                guard count > 0 else { return false }
                written += count
            }
            return true
        }
    }
}
