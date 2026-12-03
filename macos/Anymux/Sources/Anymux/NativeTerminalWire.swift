import Foundation

/// The experiment accepts only an explicitly selected local protocol-1 window.
struct NativeTerminalTarget: Equatable {
    let request: URLRequest
    let instanceId: String
    let sessionId: String
    let windowId: String

    init?(_ value: String?) {
        guard let value, var address = URLComponents(string: value),
              address.scheme == "ws", address.host == "127.0.0.1",
              let port = address.port, (1...65535).contains(port),
              address.user == nil, address.password == nil, address.fragment == nil,
              let query = address.queryItems, query.count == 2,
              let instanceId = query.first(where: { $0.name == "instanceId" })?.value,
              let sessionId = query.first(where: { $0.name == "sessionId" })?.value,
              Self.matches(instanceId, "[0-9]+:[0-9]+"), Self.matches(sessionId, "[$][0-9]+"),
              address.path.hasPrefix("/ws/window-stream/") else { return nil }

        let windowId = String(address.path.dropFirst("/ws/window-stream/".count))
        guard Self.matches(windowId, "@[0-9]+") else { return nil }
        address.queryItems = query + [
            URLQueryItem(name: "protocol", value: "1"),
            URLQueryItem(name: "device", value: "desktop"),
            URLQueryItem(name: "ack", value: "1"),
            URLQueryItem(name: "clientId", value: "native-" + UUID().uuidString)
        ]
        guard let url = address.url else { return nil }
        var request = URLRequest(url: url)
        request.setValue("http://127.0.0.1:\(port)", forHTTPHeaderField: "Origin")
        self.request = request
        self.instanceId = instanceId
        self.sessionId = sessionId
        self.windowId = windowId
    }

    private static func matches(_ value: String, _ pattern: String) -> Bool {
        value.range(of: "\\A\(pattern)\\z", options: .regularExpression) != nil
    }
}

struct NativeTerminalGrid: Equatable {
    let cols: Int
    let rows: Int

    var isValid: Bool { (1...2000).contains(cols) && (1...2000).contains(rows) }
}

/// Protocol 1 from lib/terminal/window-protocol.js. Snapshots fence live output
/// and can arrive in multiple WebSocket messages, including splits within UTF-8.
struct NativeTerminalWire {
    enum Event: Equatable {
        case snapshot(NativeTerminalGrid, Data)
        case output(Data)
    }

    enum Error: Swift.Error {
        case malformedFrame
    }

    private struct Assembly {
        let sequence: UInt32
        let grid: NativeTerminalGrid
        let count: UInt32
        var nextIndex: UInt32 = 0
        var bytes = Data()
    }

    private static let maxSnapshotBytes = 8 * 1024 * 1024
    private let pane: UInt32
    private var lastSequence: UInt32?
    private var assembly: Assembly?

    var hydrated: Bool { lastSequence != nil && assembly == nil }

    init(pane: UInt32) { self.pane = pane }

    mutating func consume(_ frame: Data) throws -> Event? {
        guard frame.count >= 9, let kind = frame.first else { throw Error.malformedFrame }
        let number = frame.bigEndian(at: 1, width: 4)
        guard number == pane else { return nil }
        let sequence = frame.bigEndian(at: 5, width: 4)

        if kind == 1 {
            guard assembly == nil else { throw Error.malformedFrame }
            guard let lastSequence, Int32(bitPattern: sequence &- lastSequence) > 0 else { return nil }
            self.lastSequence = sequence
            return .output(frame.dropFirst(9))
        }

        guard (kind == 2 || kind == 3), frame.count >= (kind == 2 ? 21 : 25) else {
            throw Error.malformedFrame
        }
        let grid = NativeTerminalGrid(cols: Int(frame.bigEndian(at: 9, width: 2)),
                                      rows: Int(frame.bigEndian(at: 11, width: 2)))
        guard grid.isValid else { throw Error.malformedFrame }
        if kind == 2 {
            guard frame.count - 21 <= Self.maxSnapshotBytes else { throw Error.malformedFrame }
            assembly = nil
            lastSequence = sequence
            return .snapshot(grid, frame.dropFirst(21))
        }

        let index = frame.bigEndian(at: 21, width: 2)
        let count = frame.bigEndian(at: 23, width: 2)
        if index == 0 { assembly = Assembly(sequence: sequence, grid: grid, count: count) }
        guard var pending = assembly, count > 0, index < count, index == pending.nextIndex,
              count == pending.count, sequence == pending.sequence, grid == pending.grid,
              pending.bytes.count + frame.count - 25 <= Self.maxSnapshotBytes else {
            throw Error.malformedFrame
        }
        assembly = nil
        pending.bytes.append(frame.dropFirst(25))
        pending.nextIndex += 1
        if pending.nextIndex == count {
            lastSequence = sequence
            return .snapshot(grid, pending.bytes)
        }
        assembly = pending
        return nil
    }
}

private extension Data {
    func bigEndian(at offset: Int, width: Int) -> UInt32 {
        dropFirst(offset).prefix(width).reduce(0) { ($0 << 8) | UInt32($1) }
    }
}
