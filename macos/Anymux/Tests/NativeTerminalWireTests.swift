import Foundation

@main
struct NativeTerminalWireTests {
    private let url = "ws://127.0.0.1:7682/ws/window-stream/@2?instanceId=123:456&sessionId=$0"

    static func main() throws {
        let tests = Self()
        tests.acceptsOnlyExplicitLoopbackTargets()
        try tests.hydratesOnlyOnCompleteSnapshotAndAcceptsOrderedLiveBytes()
        try tests.acceptsNewSnapshotFenceAndSequenceWrap()
        print("Native terminal wire checks passed")
    }

    func acceptsOnlyExplicitLoopbackTargets() {
        let target = NativeTerminalTarget(url)!
        precondition(target.instanceId == "123:456")
        let request = target.request
        precondition(request.value(forHTTPHeaderField: "Origin") == "http://127.0.0.1:7682")
        precondition(request.url?.query()?.contains("protocol=1") == true)
        precondition(NativeTerminalTarget(url.replacingOccurrences(of: "127.0.0.1", with: "example.com")) == nil)
        precondition(NativeTerminalTarget(url.replacingOccurrences(of: "ws:", with: "wss:")) == nil)
        precondition(NativeTerminalTarget(url + "&token=secret") == nil)
        precondition(NativeTerminalTarget(url + "&instanceId=7:8") == nil)
        precondition(NativeTerminalTarget(url + "#fragment") == nil)
    }

    func hydratesOnlyOnCompleteSnapshotAndAcceptsOrderedLiveBytes() throws {
        var stream = NativeTerminalWire(pane: 3)
        check(try stream.consume(output(7)) == nil)
        check(try stream.consume(chunk(0, payload: 0xe4)) == nil)
        check(try stream.consume(chunk(1, payload: 0xb8)) ==
            .snapshot(NativeTerminalGrid(cols: 80, rows: 24), Data([0xe4, 0xb8])))
        check(try stream.consume(output(8)) == nil)
        check(try stream.consume(output(9)) == .output(Data([0xad])))
        check(try stream.consume(output(9)) == nil)
        check(try stream.consume(output(10, pane: 4)) == nil)
        do {
            _ = try stream.consume(Data([2, 0, 0]))
            preconditionFailure("Expected malformed frame to fail")
        } catch is NativeTerminalWire.Error {}
    }

    func acceptsNewSnapshotFenceAndSequenceWrap() throws {
        var stream = NativeTerminalWire(pane: 3)
        let snapshot = Data([2, 0, 0, 0, 3, 255, 255, 255, 255, 0, 80, 0, 24] + Array(repeating: 0, count: 8))
        check(try stream.consume(snapshot) == .snapshot(NativeTerminalGrid(cols: 80, rows: 24), Data()))
        check(try stream.consume(output(0)) == .output(Data([0xad])))
        check(try stream.consume(chunk(0, payload: 65)) == nil)
        do {
            _ = try stream.consume(output(1))
            preconditionFailure("Expected interleaved output to fail")
        } catch is NativeTerminalWire.Error {}
    }

    private func output(_ seq: UInt8, pane: UInt8 = 3) -> Data {
        Data([1, 0, 0, 0, pane, 0, 0, 0, seq, 0xad])
    }

    private func chunk(_ index: UInt8, payload: UInt8) -> Data {
        Data([3, 0, 0, 0, 3, 0, 0, 0, 8, 0, 80, 0, 24] +
             Array(repeating: 0, count: 8) + [0, index, 0, 2, payload])
    }

    private func check(_ result: Bool, line: UInt = #line) {
        precondition(result, "Native terminal wire assertion failed at line \(line)")
    }
}
