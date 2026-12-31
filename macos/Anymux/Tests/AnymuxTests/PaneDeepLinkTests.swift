import AppKit
import Foundation

private struct DeepLinkTestFailure: Error, CustomStringConvertible {
    let description: String
}

private func expect(_ condition: Bool, _ message: String) throws {
    if !condition { throw DeepLinkTestFailure(description: message) }
}

@MainActor
private final class ScriptRecorder {
    var calls: [(script: String, arguments: [String: Any])] = []
    var nextResult = true
}

@main
@MainActor
struct PaneDeepLinkTests {
    static func main() async {
        do {
            try testInfoPlistRegistersAnymuxScheme()
            try testIncomingURLParsing()
            try await testColdStartPendingPaneNavigation()
            try await testWarmStartImmediatePaneNavigation()
            try await testOrthogonalConnectURLDispatch()
            print("macOS URL scheme & AppModel deep-link tests passed: Info.plist CFBundleURLSchemes, URI parsing, cold/warm start navigation, and orthogonal anymux://connect routing")
        } catch {
            fputs("macOS URL scheme test failed: \(error)\n", stderr)
            exit(1)
        }
    }

    private static func testInfoPlistRegistersAnymuxScheme() throws {
        let fromFilePath = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // AnymuxTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // Anymux
            .appendingPathComponent("Resources/Info.plist")
        let fromCwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("macos/Anymux/Resources/Info.plist")
        let infoURL = FileManager.default.fileExists(atPath: fromFilePath.path) ? fromFilePath : fromCwd
        let data = try Data(contentsOf: infoURL)
        let plist = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        let urlTypes = plist?["CFBundleURLTypes"] as? [[String: Any]] ?? []
        let schemes = urlTypes.flatMap { ($0["CFBundleURLSchemes"] as? [String]) ?? [] }
        try expect(schemes.contains("anymux"), "Info.plist CFBundleURLTypes must register the 'anymux' URL scheme")
    }

    private static func testIncomingURLParsing() throws {
        let local114 = URL(string: "anymux://pane/local/114")!
        try expect(
            AppModel.parseIncomingURL(local114) == .pane(PaneDeepLinkTarget(serverId: "local", paneNum: 114)),
            "canonical local pane URI must parse"
        )
        try expect(
            AppModel.paneTargetHash(serverId: "local", paneNum: 114) == "#/pane/local/114",
            "paneTargetHash must match #/pane/<serverId>/<paneNum>"
        )

        let prodZero = URL(string: "anymux://pane/prod-1.eu/0")!
        try expect(
            AppModel.parseIncomingURL(prodZero) == .pane(PaneDeepLinkTarget(serverId: "prod-1.eu", paneNum: 0)),
            "paneNum 0 (%0) on valid serverId must parse"
        )

        let connect = URL(string: "anymux://connect?ip=192.168.1.20&port=7681&fp=AABB")!
        try expect(
            AppModel.parseIncomingURL(connect) == .connect(connect),
            "anymux://connect?... must route orthogonally to .connect"
        )

        let invalid = [
            "https://example.com/pane/local/114",
            "anymux://pane",
            "anymux://pane/",
            "anymux://pane/local",
            "anymux://pane/local/",
            "anymux://pane//12",
            "anymux://pane/local/abc",
            "anymux://pane/local/-1",
            "anymux://pane/local/01",
            "anymux://pane/local/12/extra",
            "anymux://pane/local/12?q=1",
            "anymux://pane/local/12#frag",
            "anymux://pane/BAD_ID/12",
            "anymux://user@pane/local/12",
            "anymux://pane:8080/local/12",
            "anymux://unknown/local/12",
        ]
        for raw in invalid {
            if let url = URL(string: raw) {
                try expect(AppModel.parseIncomingURL(url) == nil, "malformed or unsupported URI must be rejected: \(raw)")
            }
        }
    }

    private static func makeTestModel(recorder: ScriptRecorder) -> (AppModel, () -> Int) {
        let endpoint = PanelEndpoint(url: URL(string: "https://127.0.0.1:17681/")!, pinnedCertificateDER: nil)
        let setup = DesktopSetupManager(environment: ["ANYMUX_URL": endpoint.url.absoluteString])
        var openCount = 0
        let model = AppModel(
            endpoint: endpoint,
            desktop: setup,
            enableSystemServices: false,
            navigationScriptRunner: { script, arguments in
                recorder.calls.append((script, arguments))
                return recorder.nextResult
            }
        )
        model.openPanelWindow = { openCount += 1 }
        return (model, { openCount })
    }

    private static func testColdStartPendingPaneNavigation() async throws {
        let recorder = ScriptRecorder()
        let (model, openCount) = makeTestModel(recorder: recorder)

        try expect(model.webState == .loading, "cold-start model must start in .loading state")
        let handled = model.handleIncomingURL(URL(string: "anymux://pane/local/114")!)
        try expect(handled, "valid pane URI must be accepted on cold start")
        try expect(openCount() == 1, "cold-start URL without window must request openPanelWindow")
        try expect(
            model.pendingPaneTarget == PaneDeepLinkTarget(serverId: "local", paneNum: 114),
            "cold-start URL must remain queued in pendingNavigation until webView is ready"
        )
        try expect(recorder.calls.isEmpty, "navigation script must not run before webState == .ready")

        // If page is not ready yet (e.g. still on login.html), script returns false and target stays queued.
        recorder.nextResult = false
        model.markReady()
        try await Task.sleep(nanoseconds: 30_000_000)
        try expect(recorder.calls.count == 1, "markReady must invoke pending pane navigation script")
        try expect(
            model.pendingPaneTarget == PaneDeepLinkTarget(serverId: "local", paneNum: 114),
            "failed navigation script (e.g. login page) must keep pendingNavigation queued"
        )

        // Once main panel page finishes loading, markReady retries and clears pendingNavigation.
        recorder.nextResult = true
        model.markReady()
        try await Task.sleep(nanoseconds: 30_000_000)
        try expect(recorder.calls.count == 2, "subsequent markReady must retry queued navigation")
        try expect(model.pendingNavigation == nil, "successful navigation must clear pendingNavigation")
        let lastArgs = recorder.calls.last!.arguments
        try expect(lastArgs["hash"] as? String == "#/pane/local/114", "navigation script must target #/pane/local/114")
        try expect(lastArgs["serverId"] as? String == "local", "navigation script must receive serverId")
        try expect(lastArgs["paneNum"] as? Int == 114, "navigation script must receive paneNum")
        try expect(lastArgs["paneId"] as? String == "%114", "navigation script must receive %114")
        try expect(recorder.calls.last!.script.contains("Router.parse"), "paneNavigationScript must target Router.parse/go")
    }

    private static func testWarmStartImmediatePaneNavigation() async throws {
        let recorder = ScriptRecorder()
        let (model, openCount) = makeTestModel(recorder: recorder)
        model.markReady()

        let handled = model.handleIncomingURL(URL(string: "anymux://pane/prod/42")!)
        try expect(handled, "valid pane URI must be accepted on warm start")
        try expect(openCount() == 1, "warm-start without NSWindow must still present panel window")
        try await Task.sleep(nanoseconds: 30_000_000)
        try expect(recorder.calls.count == 1, "warm-start URL must execute navigation script immediately")
        try expect(model.pendingNavigation == nil, "successful warm-start navigation must clear pendingNavigation")
        let args = recorder.calls[0].arguments
        try expect(args["hash"] as? String == "#/pane/prod/42", "warm-start script must target #/pane/prod/42")
        try expect(args["serverId"] as? String == "prod", "warm-start serverId mismatch")
        try expect(args["paneId"] as? String == "%42", "warm-start paneId mismatch")
    }

    private static func testOrthogonalConnectURLDispatch() async throws {
        let recorder = ScriptRecorder()
        let (model, _) = makeTestModel(recorder: recorder)
        model.markReady()

        var receivedConnectURL: URL?
        model.connectURLHandler = { url in
            receivedConnectURL = url
        }

        let connectURL = URL(string: "anymux://connect?ip=192.168.1.20&port=7681&dns=mybox")!
        let handled = model.handleIncomingURL(connectURL)
        try expect(handled, "anymux://connect?... must be handled orthogonally")
        try await Task.sleep(nanoseconds: 30_000_000)
        try expect(receivedConnectURL == connectURL, "connectURLHandler must receive original anymux://connect URL")
        try expect(recorder.calls.isEmpty, "anymux://connect must never invoke pane navigation script")
        try expect(model.pendingNavigation == nil, "anymux://connect must never populate pendingNavigation")

        let malformedHandled = model.handleIncomingURL(URL(string: "anymux://pane/local/not-a-number")!)
        try expect(!malformedHandled, "malformed pane URI must return false")
        try expect(recorder.calls.isEmpty, "malformed pane URI must not trigger script")
    }
}
