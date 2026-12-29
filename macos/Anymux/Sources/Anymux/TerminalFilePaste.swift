import AppKit
import UniformTypeIdentifiers

/// Resolves Finder file selections on NSPasteboard into shell-escaped local paths
/// when appropriate, leaving image uploads, non-file text pastes, and remote
/// panes untouched.
enum TerminalFilePaste: Equatable {
    struct Prepared: Equatable {
        let isAllImages: Bool
        let paths: String?
    }

    case text
    case images
    case paths(String)
    case invalid

    static let maxPasteBytes = 1_048_576
    static let invalidPathFeedback = "文件路径包含控制字符或超过 1 MB，已取消粘贴"

    static func urls(from board: NSPasteboard) -> [URL] {
        board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    }

    static func prepare(files: [URL], text: String) -> Prepared? {
        guard !files.isEmpty else { return nil }
        guard files.allSatisfy({ file in
            file.isFileURL && file.path.hasPrefix("/") && file.path.rangeOfCharacter(from: .controlCharacters) == nil
        }) else {
            return Prepared(isAllImages: false, paths: nil)
        }
        if !text.isEmpty {
            let labels = Set(files.flatMap { file -> [String] in
                let standardized = file.standardizedFileURL.path
                var entries = [file.lastPathComponent, file.path, standardized, file.absoluteString]
                if file.hasDirectoryPath {
                    if !file.path.hasSuffix("/") { entries.append(file.path + "/") }
                    if !standardized.hasSuffix("/") { entries.append(standardized + "/") }
                }
                return entries
            })
            let matches = text.split(whereSeparator: \.isNewline).allSatisfy { raw in
                if labels.contains(String(raw)) { return true }
                let line = raw.trimmingCharacters(in: .whitespaces)
                if line.isEmpty { return true }
                let unquoted = line.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
                if labels.contains(unquoted) { return true }
                if let url = URL(string: unquoted), url.isFileURL, labels.contains(url.path) { return true }
                let stripped = unquoted.hasPrefix("file://")
                    ? String(unquoted.dropFirst("file://".count))
                    : unquoted
                return labels.contains(stripped.removingPercentEncoding ?? stripped)
            }
            guard matches else { return nil }
        }
        let isAllImages = files.allSatisfy { !$0.hasDirectoryPath && isImage($0) }
        let formatted = files.map { shellWord($0.path) }.joined(separator: " ")
        let validPaths = formatted.utf8.count <= maxPasteBytes ? formatted : nil
        return Prepared(isAllImages: isAllImages, paths: validPaths)
    }

    static func resolve(files: [URL], text: String, allowUpload: Bool, allowLocalPaths: Bool = true) -> Self {
        guard let prepared = prepare(files: files, text: text) else { return .text }
        if prepared.isAllImages && allowUpload { return .images }
        guard allowLocalPaths else { return .text }
        guard let paths = prepared.paths else { return .invalid }
        return .paths(paths)
    }

    static func isImage(_ url: URL) -> Bool {
        !url.pathExtension.isEmpty && UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true
    }

    static func shellWord(_ path: String) -> String {
        if path.range(of: #"[^\p{L}\p{M}\p{N}/._+-]"#, options: .regularExpression) == nil { return path }
        return "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    static let webPasteScript = """
        if (location.href !== page) return 'abort';
        const target = document.activeElement;
        if (!target?.matches('textarea.xterm-helper-textarea')) return 'fallback';
        const host = target.closest('[data-perf-server]');
        let serverId = 'local';
        let hasUpload = false;
        if (host) {
            serverId = host.dataset.perfServer || 'local';
            hasUpload = Boolean(window.TerminalUpload) && (window.PanelSlots?.hasPlugin?.('upload', serverId) ?? true);
        } else if (location.pathname.endsWith('/terminal.html')) {
            serverId = 'local';
            hasUpload = false;
        } else {
            const tt = window.TerminalTarget;
            serverId = (tt && tt.serverId) || 'local';
            const hasNode = !tt || typeof tt.hasNode !== 'function' || tt.hasNode();
            hasUpload = Boolean(window.TerminalUpload) && hasNode && (window.PanelSlots?.hasPlugin?.('upload', serverId) ?? true);
        }
        if (serverId !== 'local') return 'fallback';
        if (isAllImages && hasUpload) return 'fallback';
        if (!paths) {
            if (invalidFeedback) window.AppShell?.toast?.(invalidFeedback);
            return 'invalid';
        }
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', paths);
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        return 'pasted';
        """
}
