import Foundation

private final class LocalTerminalRedirectPolicy: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class NativeTerminalConnection {
    private struct Command: Encodable, Sendable {
        let type: String
        var paneId: String?
        var encoding: String?
        var data: String?
        var bytes: Int?
        var cols: Int?
        var rows: Int?
    }

    private struct Control: Decodable {
        struct Pane: Decodable {
            let id: String
            let kind: String?
        }
        struct PaneLease: Decodable {
            let inputAllowed: Bool
        }

        let type: String
        let protocolVersion: Int?
        let instanceId: String?
        let sessionId: String?
        let windowId: String?
        let inputAllowed: Bool?
        let sizeLease: String?
        let paneLeases: [String: PaneLease]?
        let panes: [Pane]?
        let windowCols: Int?
        let windowRows: Int?
        let message: String?

        enum CodingKeys: String, CodingKey {
            case type, instanceId, sessionId, windowId, inputAllowed, sizeLease, paneLeases
            case panes, windowCols, windowRows, message
            case protocolVersion = "protocol"
        }
    }

    private enum Failure: LocalizedError {
        case identity, layout, timeout, backlog, closed, server(String)

        var errorDescription: String? {
            switch self {
            case .identity: "窗口流实例或协议不匹配"
            case .layout: "实验画布只支持单终端窗格窗口"
            case .timeout: "等待终端快照超时"
            case .backlog: "终端发送队列已满"
            case .closed: "终端窗口已关闭"
            case let .server(message): message
            }
        }
    }

    private let target: NativeTerminalTarget
    private let onEvent: (NativeTerminalWire.Event) -> Void
    private let onGrid: (NativeTerminalGrid) -> Void
    private let onStatus: (String) -> Void
    private var session: URLSession?
    private var socket: URLSessionWebSocketTask?
    private var reader: Task<Void, Never>?
    private var writer: Task<Void, Never>?
    private var timeout: Task<Void, Never>?
    private var resizeTask: Task<Void, Never>?
    private var outgoing: AsyncStream<[Command]>.Continuation?
    private var paneId: String?
    private var wire: NativeTerminalWire?
    private var lease: Control?
    private var desiredGrid: NativeTerminalGrid?
    private var serverGrid: NativeTerminalGrid?
    private var requestedGrid: NativeTerminalGrid?
    private var applyingSnapshot = false

    init(target: NativeTerminalTarget,
         onEvent: @escaping (NativeTerminalWire.Event) -> Void,
         onGrid: @escaping (NativeTerminalGrid) -> Void,
         onStatus: @escaping (String) -> Void) {
        self.target = target
        self.onEvent = onEvent
        self.onGrid = onGrid
        self.onStatus = onStatus
    }

    func start() {
        guard socket == nil else { return }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        let session = URLSession(configuration: configuration, delegate: LocalTerminalRedirectPolicy(), delegateQueue: nil)
        self.session = session
        let socket = session.webSocketTask(with: target.request)
        socket.maximumMessageSize = 8 * 1024 * 1024
        self.socket = socket
        let (messages, continuation) = AsyncStream.makeStream(of: [Command].self, bufferingPolicy: .bufferingOldest(128))
        outgoing = continuation
        socket.resume()

        reader = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    guard let self, self.socket === socket else { return }
                    try self.receive(message)
                }
            } catch { self?.fail(error, from: socket) }
        }
        writer = Task { [weak self] in
            let encoder = JSONEncoder()
            do {
                for await batch in messages {
                    for command in batch {
                        let json = String(decoding: try encoder.encode(command), as: UTF8.self)
                        try await socket.send(.string(json))
                    }
                }
            } catch { self?.fail(error, from: socket) }
        }
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(12))
            guard !Task.isCancelled else { return }
            self?.fail(Failure.timeout, from: socket)
        }
    }

    func stop() {
        outgoing?.finish()
        outgoing = nil
        reader?.cancel()
        writer?.cancel()
        timeout?.cancel()
        resizeTask?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        session?.invalidateAndCancel()
        session = nil
        paneId = nil
        wire = nil
        lease = nil
        serverGrid = nil
        requestedGrid = nil
    }

    func input(_ bytes: Data) {
        guard !applyingSnapshot, wire?.hydrated == true, let paneId, allowsInput,
              !bytes.isEmpty else { return }
        guard bytes.count <= 1_048_576 else {
            onStatus("单次输入超过 1 MiB")
            return
        }
        let chunkSize = 64 * 1024
        let batch = stride(from: bytes.startIndex, to: bytes.endIndex, by: chunkSize).map { start in
            let chunk = bytes[start..<min(start + chunkSize, bytes.endIndex)]
            return Command(type: "input", paneId: paneId, encoding: "base64", data: chunk.base64EncodedString())
        }
        enqueue(batch)
    }

    func resize(_ grid: NativeTerminalGrid) {
        guard grid.isValid, desiredGrid != grid else { return }
        desiredGrid = grid
        scheduleResize()
    }

    private var allowsInput: Bool {
        guard let paneId else { return false }
        return lease?.paneLeases?[paneId]?.inputAllowed ?? lease?.inputAllowed ?? false
    }

    private func scheduleResize() {
        resizeTask?.cancel()
        guard wire?.hydrated == true, lease?.sizeLease == "owner",
              let grid = desiredGrid, grid != serverGrid, grid != requestedGrid else { return }
        resizeTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(65))
            guard !Task.isCancelled, let self, lease?.sizeLease == "owner", wire?.hydrated == true,
                  desiredGrid == grid, grid != serverGrid else { return }
            requestedGrid = grid
            enqueue([Command(type: "resize-window", cols: grid.cols, rows: grid.rows)])
        }
    }

    private func receive(_ message: URLSessionWebSocketTask.Message) throws {
        switch message {
        case let .string(raw):
            try receive(JSONDecoder().decode(Control.self, from: Data(raw.utf8)))
        case let .data(frame):
            guard let paneId, lease != nil else { throw Failure.identity }
            if let event = try wire?.consume(frame) {
                switch event {
                case .snapshot:
                    applyingSnapshot = true
                    onEvent(event)
                    applyingSnapshot = false
                    timeout?.cancel()
                    publishStatus()
                    scheduleResize()
                case let .output(bytes):
                    onEvent(event)
                    if !bytes.isEmpty { enqueue([Command(type: "ack", paneId: paneId, bytes: bytes.count)]) }
                }
            }
        @unknown default:
            throw NativeTerminalWire.Error.malformedFrame
        }
    }

    private func receive(_ message: Control) throws {
        switch message.type {
        case "ready", "size-lease":
            guard message.protocolVersion == 1, message.instanceId == target.instanceId,
                  message.sessionId == target.sessionId, message.windowId == target.windowId else { throw Failure.identity }
            if lease?.sizeLease != message.sizeLease { requestedGrid = nil }
            lease = message
            publishStatus()
            scheduleResize()
        case "layout":
            guard message.windowId == target.windowId, let panes = message.panes, panes.count == 1,
                  let pane = panes.first, pane.kind == nil || pane.kind == "terminal",
                  pane.id.first == "%", let number = UInt32(pane.id.dropFirst()), pane.id == "%\(number)",
                  paneId == nil || paneId == pane.id,
                  let cols = message.windowCols, let rows = message.windowRows else { throw Failure.layout }
            if paneId == nil {
                paneId = pane.id
                wire = NativeTerminalWire(pane: number)
            }
            let grid = NativeTerminalGrid(cols: cols, rows: rows)
            guard grid.isValid else { throw Failure.layout }
            serverGrid = grid
            if requestedGrid == grid { requestedGrid = nil }
            onGrid(grid)
            scheduleResize()
        case "pane-exit", "exit", "window-exit":
            throw Failure.closed
        case "error":
            throw Failure.server(message.message ?? "终端流连接失败")
        default:
            break
        }
    }

    private func publishStatus() {
        guard wire?.hydrated == true else { return }
        onStatus(allowsInput ? "Metal 终端已连接" : "Metal 终端 · 只读")
    }

    private func enqueue(_ batch: [Command]) {
        guard let outgoing, let socket else { return }
        if case .dropped = outgoing.yield(batch) {
            fail(Failure.backlog, from: socket)
        }
    }

    private func fail(_ error: Swift.Error, from socket: URLSessionWebSocketTask) {
        guard self.socket === socket else { return }
        stop()
        onStatus("连接结束 · \(error.localizedDescription)")
    }
}
