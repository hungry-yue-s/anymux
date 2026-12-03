import Foundation

@main
struct NativeTerminalWireTests {
    private let url = "ws://127.0.0.1:7682/ws/window-stream/@2?instanceId=123:456&sessionId=$0"

    static func main() throws {
        let tests = Self()
        tests.acceptsOnlyExplicitLoopbackTargets()
        tests.validatesProductionEndpoints()
        try tests.hydratesOnlyOnCompleteSnapshotAndAcceptsOrderedLiveBytes()
        try tests.acceptsNewSnapshotFenceAndSequenceWrap()
        try tests.acceptsSnapshotsWithinTheServerLimit()
        try tests.rejectsInconsistentChunkHeaders()
        try tests.routesIndependentPanesAndRevokesInputOnDisposal()
        try tests.rejectsMismatchedWindowControls()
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

    func validatesProductionEndpoints() {
        let query = "?instanceId=123:456&sessionId=$0&ack=1&protocol=1"
        let hub = "wss://hub.example/n/build.mac/ws/window-stream/%402" + query
        let target = NativeTerminalTarget(request: URLRequest(url: URL(string: hub)!))
        precondition(target?.windowId == "@2" && target?.ackEnabled == true)
        let invalid = [
            hub.replacingOccurrences(of: "wss:", with: "ws:"),
            hub.replacingOccurrences(of: "/n/build.mac", with: "/another/path"),
            hub + "&instanceId=123:999",
            hub + "#fragment",
        ]
        for candidate in invalid {
            precondition(NativeTerminalTarget(request: URLRequest(url: URL(string: candidate)!)) == nil)
        }
    }

    func hydratesOnlyOnCompleteSnapshotAndAcceptsOrderedLiveBytes() throws {
        var stream = NativeTerminalWire(pane: 3)
        check(try stream.consume(output(7)) == nil)
        var first = chunk(0, payload: 0xe4)
        var second = chunk(1, payload: 0xb8)
        first[16] = 5
        first[20] = 30
        second[16] = 5
        second[20] = 30
        check(try stream.consume(first) == nil)
        check(stream.history.lines == 0)
        check(try stream.consume(second) ==
            .snapshot(NativeTerminalGrid(cols: 80, rows: 24), Data([0xe4, 0xb8])))
        check(stream.history.lines == 5 && stream.history.total == 30)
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

    func acceptsSnapshotsWithinTheServerLimit() throws {
        var stream = NativeTerminalWire(pane: 3)
        var snapshot = Data([2, 0, 0, 0, 3, 0, 0, 0, 8, 0, 80, 0, 24] + Array(repeating: 0, count: 8))
        let bytes = Data(repeating: 65, count: 9 * 1024 * 1024)
        snapshot.append(bytes)
        check(try stream.consume(snapshot) == .snapshot(NativeTerminalGrid(cols: 80, rows: 24), bytes))
    }

    func rejectsInconsistentChunkHeaders() throws {
        var stream = NativeTerminalWire(pane: 3)
        check(try stream.consume(chunk(0, payload: 65)) == nil)
        var inconsistent = chunk(1, payload: 66)
        inconsistent[16] = 1
        do {
            _ = try stream.consume(inconsistent)
            preconditionFailure("Expected chunk history metadata mismatch to fail")
        } catch is NativeTerminalWire.Error {}
    }

    func routesIndependentPanesAndRevokesInputOnDisposal() throws {
        var window = NativeTerminalWindowWire(target: NativeTerminalTarget(url)!)
        let grid = NativeTerminalGrid(cols: 80, rows: 24)
        try window.consume(control: #"{"type":"ready","protocol":1,"instanceId":"123:456","sessionId":"$0","windowId":"@2","inputAllowed":true,"paneLeases":{"%3":{"inputAllowed":true},"%4":{"inputAllowed":false}}}"#)
        try window.consume(control: #"{"type":"layout","windowId":"@2","panes":[{"id":"%3"},{"id":"%4","kind":"terminal"},{"id":"%5","kind":"browser"}]}"#)
        check(!window.allowsInput(paneId: "%3"))
        check(try window.consume(frame: chunk(0, payload: 65)) == nil)
        check(try window.consume(frame: chunk(0, payload: 67, pane: 4)) == nil)
        check(try window.consume(frame: chunk(1, payload: 68, pane: 4))?.event == .snapshot(grid, Data("CD".utf8)))
        check(!window.allowsInput(paneId: "%4"))
        check(try window.consume(frame: chunk(1, payload: 66))?.event == .snapshot(grid, Data("AB".utf8)))
        check(window.allowsInput(paneId: "%3"))
        check(try window.consume(frame: output(9))?.paneId == "%3")
        check(try window.consume(frame: output(9, pane: 4))?.paneId == "%4")
        check(try window.consume(frame: chunk(0, payload: 65, pane: 5)) == nil)
        window.setVisibility(false)
        check(!window.allowsInput(paneId: "%3"))
        check(try window.consume(frame: output(10)) == nil)
        window.setVisibility(true)
        check(!window.allowsInput(paneId: "%3"))
        check(try window.consume(frame: output(11)) == nil)
        check(try window.consume(frame: chunk(0, payload: 65)) == nil)
        check(try window.consume(frame: chunk(1, payload: 66))?.paneId == "%3")
        check(window.allowsInput(paneId: "%3"))
        try window.consume(control: #"{"type":"pane-exit","paneId":"%3","reason":"pane_closed"}"#)
        check(!window.allowsInput(paneId: "%3"))
        check(try window.consume(frame: output(10)) == nil)
        try window.consume(control: #"{"type":"layout","windowId":"@2","panes":[{"id":"%4","kind":"file"}]}"#)
        check(try window.consume(frame: output(10, pane: 4)) == nil)
    }

    func rejectsMismatchedWindowControls() throws {
        var window = NativeTerminalWindowWire(target: NativeTerminalTarget(url)!)
        do {
            try window.consume(control: #"{"type":"ready","protocol":1,"instanceId":"123:457","sessionId":"$0","windowId":"@2","inputAllowed":true}"#)
            preconditionFailure("Expected a different tmux instance to fail")
        } catch is NativeTerminalWire.Error {}
        do {
            try window.consume(control: #"{"type":"layout","windowId":"@3","panes":[]}"#)
            preconditionFailure("Expected a different tmux window to fail")
        } catch is NativeTerminalWire.Error {}
    }

    private func output(_ seq: UInt8, pane: UInt8 = 3) -> Data {
        Data([1, 0, 0, 0, pane, 0, 0, 0, seq, 0xad])
    }

    private func chunk(_ index: UInt8, payload: UInt8, pane: UInt8 = 3) -> Data {
        Data([3, 0, 0, 0, pane, 0, 0, 0, 8, 0, 80, 0, 24] +
             Array(repeating: 0, count: 8) + [0, index, 0, 2, payload])
    }

    private func check(_ result: Bool, line: UInt = #line) {
        precondition(result, "Native terminal wire assertion failed at line \(line)")
    }
}
