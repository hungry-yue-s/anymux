import Foundation

/// Run against the private native-terminal fixtures.
@main
@MainActor
struct NativeTerminalStreamSmoke {
    static func main() async throws {
        if let path = ProcessInfo.processInfo.environment["ANYMUX_NATIVE_WORKBENCH_FIXTURE"] {
            let data = try Data(contentsOf: URL(fileURLWithPath: path))
            let fixture = try JSONDecoder().decode(WorkbenchFixture.self, from: data)
            try await checkWorkbench(fixture)
            return
        }
        guard let target = NativeTerminalTarget(ProcessInfo.processInfo.environment["ANYMUX_NATIVE_TERMINAL"]) else {
            throw SmokeError("Set ANYMUX_NATIVE_TERMINAL to the private fixture URL")
        }
        var snapshot = Data()
        var output = Data()
        var grid: NativeTerminalGrid?
        var status = ""
        var activePane: String?
        var opened = false
        weak var liveConnection: NativeTerminalConnection?
        let connection = NativeTerminalConnection(
            request: target.request,
            pinnedDER: nil,
            onEvent: { event in
                switch event {
                case .open:
                    opened = true
                case let .message(raw):
                    guard let data = raw.data(using: .utf8),
                          let control = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          control["type"] as? String == "layout",
                          let cols = control["windowCols"] as? Int, let rows = control["windowRows"] as? Int
                    else { return }
                    grid = NativeTerminalGrid(cols: cols, rows: rows)
                case let .frame(paneId, .snapshot(_, bytes)):
                    activePane = paneId
                    snapshot = bytes
                case let .frame(paneId, .output(bytes)):
                    output.append(bytes)
                    liveConnection?.acknowledge(paneId: paneId, bytes: bytes.count)
                case let .close(code, reason):
                    status = "Closed \(code): \(reason)"
                case let .error(message):
                    status = "Error: \(message)"
                }
            }
        )
        liveConnection = connection
        defer { connection.stop() }
        connection.start()
        try await wait("initial snapshot", status: { status }) {
            opened && snapshot.range(of: Data("Anymux Metal fixture".utf8)) != nil
        }
        guard let activePane else { throw SmokeError("Snapshot did not identify its pane") }
        guard connection.sendInput(Data([0x41, 0xe4, 0xb8, 0xad]), paneId: activePane) else {
            throw SmokeError("Input rejected for hydrated pane with an active lease")
        }
        try await wait("byte-exact input echoed by tmux", status: { status }) {
            output.range(of: Data("ECHO:41e4b8ad".utf8)) != nil
        }
        guard connection.sendInput(Data(repeating: 0x61, count: 65_537), paneId: activePane) else {
            throw SmokeError("Paste rejected")
        }
        try await wait("multi-message paste reached tmux", status: { status }) {
            output.range(of: Data("BYTES:65541".utf8)) != nil
        }

        let resized = NativeTerminalGrid(cols: 91, rows: 29)
        connection.send(#"{"type":"resize-window","cols":91,"rows":29}"#)
        try await wait("tmux window and PTY resized", status: { status }) {
            grid == resized && (output.range(of: Data("GRID:91x29".utf8)) != nil ||
                                snapshot.range(of: Data("GRID:91x29".utf8)) != nil)
        }
        print("Native window-stream snapshot, UTF-8 echo, multi-message paste and tmux/PTY resize passed")
    }

    private struct WorkbenchFixture: Decodable {
        let loopbackURL: URL
        let httpsURL: URL
        let hubURL: URL
        let certificate: String
        let instanceId: String
        let sessionId: String
        let windowId: String
        let panes: [String]

        func request(page: URL, node: String) -> URLRequest {
            var address = URLComponents(url: page, resolvingAgainstBaseURL: false)!
            address.path = ""
            address.fragment = nil
            let origin = address.url!.absoluteString
            address.scheme = address.scheme == "https" ? "wss" : "ws"
            address.path = "/n/\(node)/ws/window-stream/\(windowId)"
            address.queryItems = [
                URLQueryItem(name: "protocol", value: "1"), URLQueryItem(name: "ack", value: "1"),
                URLQueryItem(name: "instanceId", value: instanceId), URLQueryItem(name: "sessionId", value: sessionId),
                URLQueryItem(name: "clientId", value: "native-smoke-" + UUID().uuidString),
                URLQueryItem(name: "device", value: "desktop"),
            ]
            var request = URLRequest(url: address.url!)
            request.setValue(origin, forHTTPHeaderField: "Origin")
            return request
        }
    }

    private static func checkWorkbench(_ fixture: WorkbenchFixture) async throws {
        guard fixture.panes.count == 2 else { throw SmokeError("Expected a private two-pane workbench") }
        let pem = try String(contentsOfFile: fixture.certificate, encoding: .utf8)
        guard let pin = Data(base64Encoded: pem.split(separator: "\n")
            .filter { !$0.hasPrefix("-----") }.joined()) else { throw SmokeError("Fixture certificate is invalid") }
        let local = fixture.request(page: fixture.loopbackURL, node: "local")
        let tls = fixture.request(page: fixture.httpsURL, node: "local")
        let hub = fixture.request(page: fixture.hubURL, node: "fixture-node")
        for (request, pin) in [(local, nil), (tls, pin), (hub, pin)] {
            try await checkPanes(request: request, pin: pin, panes: fixture.panes)
        }
        try await checkUntrusted(request: tls, pin: nil)
        try await checkUntrusted(request: hub, pin: Data([0]))
        print("Native loopback, HTTPS and Hub two-pane streams passed, including certificate rejection")
    }

    private static func checkPanes(request: URLRequest, pin: Data?, panes: [String]) async throws {
        var snapshots: [String: Data] = [:]
        var output: [String: Data] = [:]
        var activePane: String?
        var opened = false
        var status = ""
        weak var transport: NativeTerminalConnection?
        let connection = NativeTerminalConnection(request: request, pinnedDER: pin) { event in
            switch event {
            case .open:
                opened = true
            case let .message(raw):
                if let data = raw.data(using: .utf8),
                   let control = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   control["type"] as? String == "layout" {
                    activePane = control["activePaneId"] as? String
                }
            case let .frame(pane, .snapshot(_, bytes)):
                snapshots[pane] = bytes
            case let .frame(pane, .output(bytes)):
                output[pane, default: Data()].append(bytes)
                transport?.acknowledge(paneId: pane, bytes: bytes.count)
            case let .close(code, reason):
                status = "Closed \(code): \(reason)"
            case let .error(message):
                status = message
            }
        }
        transport = connection
        defer { connection.stop() }
        connection.start()
        guard !connection.sendInput(Data("a".utf8), paneId: panes[0]) else {
            throw SmokeError("Input before snapshot was accepted")
        }
        let primary = panes[0]
        let secondary = panes[1]
        try await wait("Hydrate both panes", status: { status }) {
            opened && snapshots[primary]?.range(of: Data("ANYMUX START PRIMARY".utf8)) != nil &&
                snapshots[secondary]?.range(of: Data("ANYMUX START SECONDARY".utf8)) != nil
        }
        guard connection.sendInput(Data("a".utf8), paneId: primary),
              connection.sendInput(Data("s".utf8), paneId: secondary) else {
            throw SmokeError("Hydrated pane rejected input")
        }
        let red = Data("255;0;0m".utf8)
        let green = Data("0;255;0m".utf8)
        try await wait("Receive independent pane output", status: { status }) {
            output[primary]?.range(of: red) != nil && output[secondary]?.range(of: green) != nil
        }
        guard output[primary]?.range(of: green) == nil, output[secondary]?.range(of: red) == nil else {
            throw SmokeError("Pane output crossed streams")
        }
        let other = activePane == primary ? secondary : primary
        connection.send("{\"type\":\"select-pane\",\"paneId\":\"\(other)\"}")
        try await wait("Select the other pane", status: { status }) { activePane == other }
    }

    private static func checkUntrusted(request: URLRequest, pin: Data?) async throws {
        var opened = false
        var closed = false
        let connection = NativeTerminalConnection(request: request, pinnedDER: pin) { event in
            if case .open = event { opened = true }
            if case .close = event { closed = true }
        }
        defer { connection.stop() }
        connection.start()
        try await wait("Reject untrusted TLS", status: { opened ? "Socket opened without trust" : "" }) { closed }
        guard !opened else { throw SmokeError("Socket opened without trust") }
    }

    private static func wait(_ description: String, status: () -> String, until ready: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(8)
        while !ready() {
            if ContinuousClock.now >= deadline || !status().isEmpty {
                throw SmokeError("\(description): \(status())")
            }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private struct SmokeError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }
}
