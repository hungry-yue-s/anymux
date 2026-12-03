import Foundation

/// Run against test/helpers/native-terminal-fixture.mjs only.
@main
@MainActor
struct NativeTerminalStreamSmoke {
    static func main() async throws {
        guard let target = NativeTerminalTarget(ProcessInfo.processInfo.environment["ANYMUX_NATIVE_TERMINAL"]) else {
            throw SmokeError("Set ANYMUX_NATIVE_TERMINAL to the private fixture URL")
        }
        var snapshot = Data()
        var output = Data()
        var grid: NativeTerminalGrid?
        var status = ""
        let connection = NativeTerminalConnection(
            target: target,
            onEvent: { event in
                switch event {
                case let .snapshot(_, bytes): snapshot = bytes
                case let .output(bytes): output.append(bytes)
                }
            },
            onGrid: { grid = $0 },
            onStatus: { status = $0 }
        )
        defer { connection.stop() }
        connection.start()
        try await wait("initial snapshot", status: { status }) {
            snapshot.range(of: Data("Anymux Metal fixture".utf8)) != nil && status == "Metal 终端已连接"
        }
        connection.input(Data([0x41, 0xe4, 0xb8, 0xad]))
        try await wait("byte-exact input echoed by tmux", status: { status }) {
            output.range(of: Data("ECHO:41e4b8ad".utf8)) != nil
        }
        connection.input(Data(repeating: 0x61, count: 65_537))
        try await wait("multi-message paste reached tmux", status: { status }) {
            output.range(of: Data("BYTES:65541".utf8)) != nil
        }

        let resized = NativeTerminalGrid(cols: 91, rows: 29)
        connection.resize(resized)
        try await wait("tmux window and PTY resized", status: { status }) {
            grid == resized && (output.range(of: Data("GRID:91x29".utf8)) != nil ||
                                snapshot.range(of: Data("GRID:91x29".utf8)) != nil)
        }
        print("Native window-stream snapshot, UTF-8 echo, multi-message paste and tmux/PTY resize passed")
    }

    private static func wait(_ description: String, status: () -> String, until ready: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(8)
        while !ready() {
            if ContinuousClock.now >= deadline || status().hasPrefix("连接结束") {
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
