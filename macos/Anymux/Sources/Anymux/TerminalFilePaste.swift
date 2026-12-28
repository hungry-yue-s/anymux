import AppKit
import UniformTypeIdentifiers

/// Finder supplies file URLs alongside display names and sometimes an icon TIFF.
enum TerminalFilePaste: Equatable {
    case text
    case images
    case paths(String)
    case invalid

    static func urls(from board: NSPasteboard) -> [URL] {
        board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    }

    static func resolve(files: [URL], text: String, allowUpload: Bool) -> Self {
        guard !files.isEmpty else { return .text }
        guard files.allSatisfy({ file in
            file.isFileURL && file.path.hasPrefix("/") && file.path.rangeOfCharacter(from: .controlCharacters) == nil
        }) else { return .invalid }
        if !text.isEmpty {
            let labels = Set(files.flatMap { [$0.lastPathComponent, $0.path, $0.absoluteString] })
            let matches = text.split(whereSeparator: \.isNewline).allSatisfy { raw in
                if labels.contains(String(raw)) { return true }
                let line = raw.trimmingCharacters(in: .whitespaces)
                let unquoted = line.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
                if line.isEmpty || labels.contains(unquoted) { return true }
                if let url = URL(string: unquoted), url.isFileURL { return labels.contains(url.path) }
                return labels.contains(unquoted.removingPercentEncoding ?? unquoted)
            }
            guard matches else { return .text }
        }
        if allowUpload && files.allSatisfy({ !$0.hasDirectoryPath && isImage($0) }) { return .images }
        let paths = files.map { shellWord($0.path) }.joined(separator: " ")
        return paths.utf8.count <= 1_048_576 ? .paths(paths) : .invalid
    }

    static func isImage(_ url: URL) -> Bool {
        !url.pathExtension.isEmpty && UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true
    }

    private static func shellWord(_ path: String) -> String {
        if path.range(of: #"[^\p{L}\p{M}\p{N}/._+-]"#, options: .regularExpression) == nil { return path }
        return "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    static let webPasteScript = """
        if (location.href !== page) return null;
        const target = document.activeElement;
        if (!target?.matches('textarea.xterm-helper-textarea')) return false;
        if (paths) {
            const clipboardData = new DataTransfer();
            clipboardData.setData('text/plain', paths);
            target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        }
        return true;
        """
}
