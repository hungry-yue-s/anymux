import AppKit
import Foundation
import WebKit

private struct PasteTestFailure: Error, CustomStringConvertible {
    let description: String
}

private func expect(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() { throw PasteTestFailure(description: message) }
}

@main
@MainActor
struct TerminalFilePasteTests {
    static func main() async throws {
        _ = NSApplication.shared
        let tempRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("anymux-file-paste-test-\(UUID().uuidString)", isDirectory: true)
        let fakePngDir = tempRoot.appendingPathComponent("folder.png", isDirectory: true)
        try FileManager.default.createDirectory(at: fakePngDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempRoot) }

        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let file = URL(fileURLWithPath: "/tmp/报告 1's $(date).txt")
        let folder = URL(fileURLWithPath: "/tmp/资料", isDirectory: true)
        let image = URL(fileURLWithPath: "/tmp/a.png")
        try expect(board.writeObjects([file, folder, image] as [NSURL]), "writeObjects failed")
        try expect(board.availableType(from: [.fileURL]) != nil, "pasteboard missing fileURL")
        let files = TerminalFilePaste.urls(from: board)
        let paths = #"'/tmp/报告 1'\''s $(date).txt' /tmp/资料 /tmp/a.png"#
        let names = files.map(\.lastPathComponent).joined(separator: "\n")
        try expect(
            TerminalFilePaste.resolve(files: files, text: names, allowUpload: true) == .paths(paths),
            "mixed file selection should paste escaped paths"
        )
        try expect(
            TerminalFilePaste.resolve(files: files, text: "", allowUpload: false) == .paths(paths),
            "disabling upload should still paste local paths"
        )
        try expect(
            TerminalFilePaste.resolve(files: [file], text: file.absoluteString, allowUpload: true)
                == .paths(#"'/tmp/报告 1'\''s $(date).txt'"#),
            "single file with file:// label should paste escaped path"
        )
        try expect(
            TerminalFilePaste.resolve(files: [folder], text: "/tmp/资料/", allowUpload: true) == .paths("/tmp/资料"),
            "directory label with trailing slash must resolve to path"
        )
        try expect(
            TerminalFilePaste.resolve(files: [fakePngDir], text: "folder.png", allowUpload: true)
                == .paths(TerminalFilePaste.shellWord(fakePngDir.path)),
            "directory ending in .png must never be treated as an image upload"
        )

        // Pure image files: upload vs fallback to local path vs remote pane
        try expect(
            TerminalFilePaste.resolve(files: [image], text: "a.png", allowUpload: true, allowLocalPaths: true) == .images,
            "local pure image with upload enabled should upload"
        )
        try expect(
            TerminalFilePaste.resolve(files: [image], text: "a.png", allowUpload: false, allowLocalPaths: true) == .paths("/tmp/a.png"),
            "local pure image with upload disabled should paste path"
        )
        try expect(
            TerminalFilePaste.resolve(files: [image], text: "a.png", allowUpload: true, allowLocalPaths: false) == .images,
            "remote pure image with upload enabled should still upload"
        )
        try expect(
            TerminalFilePaste.resolve(files: [image], text: "a.png", allowUpload: false, allowLocalPaths: false) == .text,
            "remote pure image without upload must not inject local path"
        )
        try expect(
            TerminalFilePaste.resolve(files: files, text: names, allowUpload: true, allowLocalPaths: false) == .text,
            "remote pane must never inject local paths for mixed/non-image files"
        )
        try expect(
            TerminalFilePaste.resolve(files: files, text: "see /tmp/a.png", allowUpload: true) == .text,
            "unrelated prose text must stay .text"
        )

        let multiline = URL(fileURLWithPath: "/tmp/a\nb")
        try expect(
            TerminalFilePaste.resolve(files: [multiline], text: "", allowUpload: true) == .invalid,
            "control characters in file path must be rejected"
        )
        let huge = URL(fileURLWithPath: "/" + String(repeating: "a", count: 1_048_600))
        try expect(
            TerminalFilePaste.resolve(files: [huge], text: "", allowUpload: true) == .invalid,
            "over-1MB file path payload must be rejected"
        )

        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 640, height: 480))
        let script = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
        view.loadHTMLString("""
            <div id='stage-local' data-perf-server='local'><div id='term-local'></div></div>
            <div id='stage-remote' data-perf-server='remote-1'><div id='term-remote'></div></div>
            <input id='editor'>
            """, baseURL: nil)
        for _ in 0..<200 {
            if try await view.evaluateJavaScript("!!document.getElementById('term-local')") as? Bool == true { break }
            try await Task.sleep(for: .milliseconds(25))
        }
        _ = try await view.evaluateJavaScript(script + """

            window.receivedLocal = [];
            window.receivedRemote = [];
            window.toasts = [];
            window.uploadEnabled = true;
            window.TerminalUpload = {};
            window.PanelSlots = { hasPlugin: (name, serverId) => name === 'upload' && serverId === 'local' ? window.uploadEnabled : true };
            window.AppShell = { toast: msg => window.toasts.push(msg) };

            window.termLocal = new Terminal();
            window.termLocal.open(document.getElementById('term-local'));
            window.termLocal.onData(data => window.receivedLocal.push(data));

            window.termRemote = new Terminal();
            window.termRemote.open(document.getElementById('term-remote'));
            window.termRemote.onData(data => window.receivedRemote.push(data));

            window.termLocal.focus();
            """)

        func paste(
            _ page: String,
            paths pastePaths: String = paths,
            isAllImages: Bool = false
        ) async throws -> String? {
            try await withCheckedThrowingContinuation { continuation in
                view.callAsyncJavaScript(
                    TerminalFilePaste.webPasteScript,
                    arguments: [
                        "paths": pastePaths,
                        "page": page,
                        "isAllImages": isAllImages,
                        "invalidFeedback": TerminalFilePaste.invalidPathFeedback,
                    ],
                    in: nil,
                    in: .page
                ) { result in
                    continuation.resume(with: result.map { $0 as? String })
                }
            }
        }

        let changedPage = try await paste("https://example.test/")
        try expect(changedPage == "abort", "URL mismatch must abort (got \(String(describing: changedPage)))")

        let localStatus = try await paste("about:blank")
        try expect(localStatus == "pasted", "local xterm paste expected 'pasted' (got \(String(describing: localStatus)))")

        let imageUploadStatus = try await paste("about:blank", paths: "/tmp/a.png", isAllImages: true)
        try expect(imageUploadStatus == "fallback", "local image paste with upload plugin must fallback (got \(String(describing: imageUploadStatus)))")

        _ = try await view.evaluateJavaScript("window.uploadEnabled = false")
        let imageNoUploadStatus = try await paste("about:blank", paths: "/tmp/a.png", isAllImages: true)
        try expect(imageNoUploadStatus == "pasted", "local image paste without upload plugin must paste path (got \(String(describing: imageNoUploadStatus)))")
        _ = try await view.evaluateJavaScript("window.uploadEnabled = true")

        let invalidStatus = try await paste("about:blank", paths: "")
        try expect(invalidStatus == "invalid", "empty invalid paths must return 'invalid' (got \(String(describing: invalidStatus)))")

        _ = try await view.evaluateJavaScript("window.termRemote.focus()")
        let remoteStatus = try await paste("about:blank")
        try expect(remoteStatus == "fallback", "remote pane must return 'fallback' (got \(String(describing: remoteStatus)))")

        _ = try await view.evaluateJavaScript("document.getElementById('editor').focus()")
        let editorStatus = try await paste("about:blank")
        try expect(editorStatus == "fallback", "non-terminal editor must return 'fallback' (got \(String(describing: editorStatus)))")

        let receivedLocal = try await view.evaluateJavaScript("window.receivedLocal") as? [String]
        let receivedRemote = try await view.evaluateJavaScript("window.receivedRemote") as? [String]
        let toasts = try await view.evaluateJavaScript("window.toasts") as? [String]
        try expect(receivedLocal == [paths, "/tmp/a.png"], "unexpected local terminal input: \(String(describing: receivedLocal))")
        try expect(receivedRemote == [], "remote terminal must not receive local paths: \(String(describing: receivedRemote))")
        try expect(toasts == [TerminalFilePaste.invalidPathFeedback], "unexpected invalid paste toast: \(String(describing: toasts))")

        print("Finder file selection and WebKit xterm paste passed")
    }
}
