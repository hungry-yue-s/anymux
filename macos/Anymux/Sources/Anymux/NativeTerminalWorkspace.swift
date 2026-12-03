import AppKit
import WebKit

/// Owns the bridge for one primary document. Hidden workbench tabs can keep
/// their terminal state while the document remains loaded.
@MainActor
final class NativeTerminalWorkspace {
    private final class Stream {
        var connection: NativeTerminalConnection?
        var panes: [String: NativeTerminalViewport] = [:]
        var active = false
        var metrics: CGSize?
    }

    private weak var webView: WKWebView?
    private let overlay = NativeTerminalOverlay(frame: .zero)
    private let endpoint: PanelEndpoint
    private let pin: () -> Data?
    private let onUnavailable: () -> Void
    private var streams: [String: Stream] = [:]

    init(webView: WKWebView, endpoint: PanelEndpoint, pin: @escaping () -> Data?,
         onUnavailable: @escaping () -> Void) {
        self.webView = webView
        self.endpoint = endpoint
        self.pin = pin
        self.onUnavailable = onUnavailable
        if let parent = webView.superview {
            overlay.frame = webView.frame
            overlay.autoresizingMask = [.width, .height]
            parent.addSubview(overlay, positioned: .above, relativeTo: webView)
        }
    }

    func receive(_ body: [String: Any]) {
        guard let action = body["action"] as? String, let id = body["id"] as? String,
              id.range(of: #"\A[A-Za-z0-9._:-]{1,96}\z"#, options: .regularExpression) != nil else { return }
        if action == "open" {
            guard let url = body["url"] as? String else { return }
            open(id: id, url: url)
            return
        }
        guard let stream = streams[id] else { return }
        switch action {
        case "send":
            if let data = body["data"] as? String { stream.connection?.send(data) }
        case "close": remove(id)
        case "geometry": updateGeometry(body, id: id, stream: stream)
        case "focus", "paste", "search", "open-link":
            guard let paneId = body["paneId"] as? String, let pane = stream.panes[paneId],
                  stream.active, !pane.isHidden else { return }
            switch action {
            case "focus": pane.window?.makeFirstResponder(pane.surface)
            case "paste":
                if let text = body["text"] as? String, text.utf8.count <= 1_048_576 {
                    pane.surface.pasteText(text, forceBracketedPaste: body["forceBracketedPaste"] as? Bool == true)
                }
            case "search": pane.surface.showTerminalFind()
            case "open-link":
                if let text = body["url"] as? String, let url = URL(string: text),
                   let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), url.host != nil {
                    NSWorkspace.shared.open(url)
                }
            default: break
            }
        default:
            break
        }
    }

    func reset() {
        for id in Array(streams.keys) { remove(id) }
    }

    func detach() {
        reset()
        overlay.removeFromSuperview()
    }

    private func open(id: String, url: String) {
        guard let webView, streams[id] == nil, streams.count < 32 else { return }
        guard let request = NativeTerminalBridgePolicy.request(url, endpoint: endpoint.url) else {
            publish(id, ["type": "close", "code": 1008, "reason": "unsupported window stream endpoint"])
            return
        }
        let stream = Stream()
        streams[id] = stream
        let store = webView.configuration.websiteDataStore.httpCookieStore
        Task { [weak self, weak stream] in
            let cookies = await store.allCookies()
            guard let self, let stream, streams[id] === stream else { return }
            var authorized = request
            if let socket = request.url, let cookie = NativeTerminalBridgePolicy.cookies(cookies, for: socket) {
                authorized.setValue(cookie, forHTTPHeaderField: "Cookie")
            }
            let certificate = authorized.url?.scheme == "wss"
                && authorized.url?.host.map(PanelEndpointResolver.isLoopback) == true ? pin() : nil
            let connection = NativeTerminalConnection(request: authorized, pinnedDER: certificate) { [weak self, weak stream] event in
                guard let self, let stream, streams[id] === stream else { return }
                dispatch(event, id: id, stream: stream)
            }
            stream.connection = connection
            connection.start()
        }
    }

    private func dispatch(_ event: NativeTerminalConnection.Event, id: String, stream: Stream) {
        switch event {
        case .open:
            publish(id, ["type": "open"])
        case let .message(data):
            applyControlMessage(data, stream: stream)
            publish(id, ["type": "message", "data": data])
        case let .frame(paneId, frame):
            guard let pane = makePane(paneId, id: id, stream: stream) else { return }
            switch frame {
            case let .snapshot(grid, _):
                let history = stream.connection?.snapshotHistory(paneId: paneId)
                pane.surface.replaceSnapshot(frame, historyLines: history?.lines ?? 0)
                publish(id, ["type": "frame", "kind": "snapshot", "paneId": paneId,
                             "cols": grid.cols, "rows": grid.rows,
                             "historyLines": history?.lines ?? 0, "historyTotal": history?.total ?? 0])
            case let .output(bytes):
                pane.surface.render(frame)
                stream.connection?.acknowledge(paneId: paneId, bytes: bytes.count)
            }
        case let .close(code, reason):
            remove(id)
            publish(id, ["type": "close", "code": code, "reason": reason])
        case let .error(message):
            publish(id, ["type": "error", "message": message])
        }
    }

    private func applyControlMessage(_ data: String, stream: Stream) {
        guard let payload = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
              let type = payload["type"] as? String else { return }
        if type == "pane-exit", let paneId = payload["paneId"] as? String {
            removePane(paneId, from: stream)
        } else if type == "layout", let panes = payload["panes"] as? [[String: Any]] {
            let terminalPanes = panes.filter { $0["kind"] == nil || $0["kind"] as? String == "terminal" }
            let active = Set(terminalPanes.compactMap { $0["id"] as? String })
            for paneId in Array(stream.panes.keys) where !active.contains(paneId) {
                removePane(paneId, from: stream)
            }
            for entry in terminalPanes {
                guard let paneId = entry["id"] as? String, let pane = stream.panes[paneId],
                      let cols = entry["width"] as? Int, let rows = entry["height"] as? Int else { continue }
                let grid = NativeTerminalGrid(cols: cols, rows: rows)
                if grid.isValid { pane.surface.applyGrid(grid) }
            }
        }
    }

    private func makePane(_ paneId: String, id: String, stream: Stream) -> NativeTerminalViewport? {
        if let pane = stream.panes[paneId] { return pane }
        guard stream.panes.count < 128,
              paneId.range(of: #"\A%[0-9]{1,10}\z"#, options: .regularExpression) != nil else { return nil }
        let pane = NativeTerminalViewport(frame: .zero)
        do { try pane.surface.startMetal() } catch {
            onUnavailable()
            return nil
        }
        pane.setVisibleAreas([])
        pane.surface.onInput = { [weak stream] bytes in
            guard let stream, stream.active else { return false }
            return stream.connection?.sendInput(bytes, paneId: paneId) ?? false
        }
        pane.surface.onInteraction = { [weak self, weak stream] event in
            guard let self, let stream, streams[id] === stream else { return }
            publishInteraction(event, id: id, paneId: paneId)
        }
        stream.panes[paneId] = pane
        overlay.addSubview(pane)
        return pane
    }

    private func updateGeometry(_ body: [String: Any], id: String, stream: Stream) {
        guard let viewport = body["viewport"] as? [String: Any],
              let width = viewport["width"] as? CGFloat, width.isFinite, width > 0,
              let height = viewport["height"] as? CGFloat, height.isFinite, height > 0,
              let panes = body["panes"] as? [[String: Any]], panes.count <= 128 else { return }
        let scale = CGSize(width: overlay.bounds.width / width, height: overlay.bounds.height / height)
        guard scale.width.isFinite, scale.height.isFinite, scale.width > 0, scale.height > 0 else { return }
        overlay.uiScale = scale
        let blocked = body["blocked"] as? Bool == true
        let obscured = body["obscured"] as? Bool ?? blocked
        let theme = body["theme"] as? [String: Any] ?? [:]
        let font = body["typography"] as? [String: Any] ?? [:]
        let focusedPaneId = body["focusedPaneId"] as? String
        stream.active = panes.contains { $0["visible"] as? Bool == true }
        var shown = Set<String>()
        for entry in panes {
            guard let paneId = entry["paneId"] as? String, entry["visible"] as? Bool == true,
                  let frame = rect(entry, scale: scale), !frame.isEmpty,
                  let pane = makePane(paneId, id: id, stream: stream) else { continue }
            pane.frame = frame
            pane.alphaValue = focusedPaneId == nil || focusedPaneId == paneId ? 1 : 0.84
            pane.surface.applyAppearance(theme: theme, typography: font)
            let stage = (entry["clip"] as? [String: Any]).flatMap { rect($0, scale: scale) } ?? overlay.bounds
            let clip = frame.intersection(stage).intersection(overlay.bounds)
            let occlusions = (entry["occlusions"] as? [[String: Any]] ?? []).prefix(32).compactMap { rect($0, scale: scale) }
            let pieces = obscured ? [] : NativeTerminalBridgePolicy.visibleAreas(in: clip, avoiding: occlusions)
            pane.setVisibleAreas(pieces.map { $0.offsetBy(dx: -frame.minX, dy: -frame.minY) })
            pane.setHitTestingEnabled(!blocked)
            pane.surface.inputAllowed = !blocked && !pane.isHidden && entry["inputAllowed"] as? Bool == true
            if blocked || pane.isHidden { releaseFocus(pane) }
            shown.insert(paneId)
        }
        for (paneId, pane) in stream.panes where !shown.contains(paneId) {
            pane.surface.inputAllowed = false
            pane.setVisibleAreas([])
            releaseFocus(pane)
        }
        if let pane = shown.sorted().first.flatMap({ stream.panes[$0] }) {
            let size = pane.surface.cellSize
            let metrics = CGSize(width: size.width / scale.width, height: size.height / scale.height)
            if stream.metrics != metrics {
                stream.metrics = metrics
                publish(id, ["type": "metrics", "cellWidth": metrics.width, "cellHeight": metrics.height])
            }
        }
    }

    private func rect(_ body: [String: Any], scale: CGSize) -> CGRect? {
        guard let x = body["x"] as? CGFloat, let y = body["y"] as? CGFloat,
              let width = body["width"] as? CGFloat, let height = body["height"] as? CGFloat,
              [x, y, width, height].allSatisfy({ $0.isFinite && abs($0) <= 100_000 }),
              width > 0, height > 0 else { return nil }
        return CGRect(x: x * scale.width, y: y * scale.height, width: width * scale.width, height: height * scale.height)
    }

    private func publishInteraction(_ event: NativeTerminalSurface.Interaction, id: String, paneId: String) {
        switch event {
        case .focus: publish(id, ["type": "focus", "paneId": paneId])
        case let .menu(location, selection):
            let point = overlay.convert(location, from: nil)
            publish(id, ["type": "menu", "paneId": paneId, "selection": selection ?? "",
                         "x": point.x / overlay.uiScale.width, "y": point.y / overlay.uiScale.height])
        case let .link(link): publish(id, ["type": "link", "paneId": paneId, "url": link])
        case let .linkAt(text, column):
            publish(id, ["type": "link-at", "paneId": paneId, "text": text, "column": column])
        case let .shortcut(key, shift, alt):
            publish(id, ["type": "shortcut", "paneId": paneId, "data": key, "shift": shift, "alt": alt, "meta": !alt])
        case let .upload(files, kind): publish(id, ["type": "upload", "paneId": paneId, "files": files, "what": kind])
        case let .scroll(position, alternate):
            publish(id, ["type": "scroll", "paneId": paneId, "position": position, "alternate": alternate])
        }
    }

    private func publish(_ id: String, _ body: [String: Any]) {
        guard let webView else { return }
        var payload = body
        payload["id"] = id
        webView.callAsyncJavaScript("window.__anymuxNativeTerminalEvent?.(event)", arguments: ["event": payload],
                                    in: nil, in: .page, completionHandler: nil)
    }

    private func releaseFocus(_ pane: NativeTerminalViewport) {
        guard let window = pane.window, let responder = window.firstResponder as? NSView,
              responder.isDescendant(of: pane) else { return }
        window.makeFirstResponder(webView)
    }

    private func removePane(_ paneId: String, from stream: Stream) {
        guard let pane = stream.panes.removeValue(forKey: paneId) else { return }
        releaseFocus(pane)
        pane.removeFromSuperview()
    }

    private func remove(_ id: String) {
        guard let stream = streams.removeValue(forKey: id) else { return }
        stream.connection?.stop()
        for paneId in Array(stream.panes.keys) { removePane(paneId, from: stream) }
    }
}

@MainActor
private final class NativeTerminalOverlay: NSView {
    var uiScale = CGSize(width: 1, height: 1)
    override var isFlipped: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        return hit === self ? nil : hit
    }
}
