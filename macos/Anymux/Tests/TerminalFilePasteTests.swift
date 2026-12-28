import AppKit
import WebKit

@main
@MainActor
struct TerminalFilePasteTests {
    static func main() async throws {
        _ = NSApplication.shared
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let file = URL(fileURLWithPath: "/tmp/报告 1's $(date).txt")
        let folder = URL(fileURLWithPath: "/tmp/资料", isDirectory: true)
        let image = URL(fileURLWithPath: "/tmp/a.png")
        precondition(board.writeObjects([file, folder, image] as [NSURL]))
        precondition(board.availableType(from: [.fileURL]) != nil)
        let files = TerminalFilePaste.urls(from: board)
        let paths = #"'/tmp/报告 1'\''s $(date).txt' /tmp/资料 /tmp/a.png"#
        let names = files.map(\.lastPathComponent).joined(separator: "\n")
        precondition(TerminalFilePaste.resolve(files: files, text: names, allowUpload: true) == .paths(paths))
        precondition(TerminalFilePaste.resolve(files: files, text: "", allowUpload: false) == .paths(paths))
        precondition(TerminalFilePaste.resolve(files: [file], text: file.absoluteString, allowUpload: true)
                     == .paths(#"'/tmp/报告 1'\''s $(date).txt'"#))
        precondition(TerminalFilePaste.resolve(files: [image], text: "a.png", allowUpload: true) == .images)
        precondition(TerminalFilePaste.resolve(files: files, text: "see /tmp/a.png", allowUpload: true) == .text)
        let multiline = URL(fileURLWithPath: "/tmp/a\nb")
        precondition(TerminalFilePaste.resolve(files: [multiline], text: "", allowUpload: true) == .invalid)

        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 640, height: 480))
        let script = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
        view.loadHTMLString("<div id='term'></div><input id='editor'>", baseURL: nil)
        for _ in 0..<200 {
            if try await view.evaluateJavaScript("!!document.getElementById('term')") as? Bool == true { break }
            try await Task.sleep(for: .milliseconds(25))
        }
        _ = try await view.evaluateJavaScript(script + """

            window.received = [];
            const terminal = new Terminal();
            terminal.open(document.getElementById('term'));
            terminal.onData(data => received.push(data));
            terminal.focus();
            """)
        func paste(_ page: String) async throws -> Bool? {
            try await withCheckedThrowingContinuation { continuation in
                view.callAsyncJavaScript(TerminalFilePaste.webPasteScript,
                                         arguments: ["paths": paths, "page": page],
                                         in: nil, in: .defaultClient) { result in
                    continuation.resume(with: result.map { $0 as? Bool })
                }
            }
        }
        let changedPage = try await paste("https://example.test/")
        precondition(changedPage == nil)
        let handled = try await paste("about:blank")
        precondition(handled == true)
        _ = try await view.evaluateJavaScript("document.getElementById('editor').focus()")
        let editor = try await paste("about:blank")
        precondition(editor == false)
        let received = try await view.evaluateJavaScript("received") as? [String]
        precondition(received == [paths], "Unexpected terminal input: \(String(describing: received))")
        print("Finder file selection and WebKit xterm paste passed")
    }
}
