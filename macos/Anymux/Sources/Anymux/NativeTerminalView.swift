import AppKit
import SwiftTerm
import SwiftUI

struct NativeTerminalSplit<Panel: View>: View {
    let target: NativeTerminalTarget
    @ViewBuilder let panel: () -> Panel
    @State private var status = "正在连接原生终端…"
    @State private var enabled = true

    var body: some View {
        HSplitView {
            if enabled {
                VStack(spacing: 0) {
                    HStack {
                        Text(status).font(.caption).lineLimit(2)
                        Spacer()
                        Button("关闭原生终端") { enabled = false }
                    }
                    .padding(8)
                    NativeTerminalCanvas(target: target) { status = $0 }
                }
                .frame(minWidth: 340, idealWidth: 720)
                .padding(.top, 34)
            }
            panel().frame(minWidth: 360, idealWidth: 520)
        }
    }
}

private struct NativeTerminalCanvas: NSViewRepresentable {
    let target: NativeTerminalTarget
    let onStatus: (String) -> Void

    func makeNSView(context: Context) -> NativeTerminalViewport {
        let viewport = NativeTerminalViewport(frame: .zero)
        viewport.surface.connect(to: target) { status in
            Task { @MainActor in onStatus(status) }
        }
        return viewport
    }

    func updateNSView(_ view: NativeTerminalViewport, context: Context) {}

    static func dismantleNSView(_ view: NativeTerminalViewport, coordinator: ()) {
        view.surface.disconnect()
    }
}

/// The viewport can shrink before tmux grants a new size. Clip the old grid
/// during that interval so a local drag cannot reflow the shared terminal.
@MainActor
final class NativeTerminalViewport: NSView {
    let surface = NativeTerminalSurface(frame: .zero)
    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.masksToBounds = true
        layer?.backgroundColor = surface.nativeBackgroundColor.cgColor
        addSubview(surface)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func setFrameSize(_ size: NSSize) {
        super.setFrameSize(size)
        surface.proposeViewportSize(bounds.size)
    }
}

@MainActor
final class NativeTerminalSurface: TerminalView, @preconcurrency TerminalViewDelegate {
    private var connection: NativeTerminalConnection?

    func connect(to target: NativeTerminalTarget, onStatus: @escaping (String) -> Void) {
        do { try setUseMetal(true) } catch {
            onStatus("Metal 渲染不可用 · \(error.localizedDescription)")
            return
        }
        guard isUsingMetalRenderer else {
            onStatus("Metal 渲染不可用")
            return
        }

        terminalDelegate = self
        allowMouseReporting = false
        let connection = NativeTerminalConnection(
            target: target,
            onEvent: { [weak self] event in self?.render(event) },
            onGrid: { [weak self] grid in self?.applyGrid(grid) },
            onStatus: onStatus
        )
        self.connection = connection
        connection.start()
        proposeViewportSize(superview?.bounds.size ?? .zero)
    }

    func disconnect() {
        connection?.stop()
        connection = nil
        terminalDelegate = nil
    }

    override func cancelOperation(_ sender: Any?) {
        if FullscreenEscapeGuard.shouldBlockCancelOperation(in: window) { return }
        super.cancelOperation(sender)
    }

    func proposeViewportSize(_ size: NSSize) {
        guard size.width > 32, size.height > 32, let connection else { return }
        let terminal = getTerminal()
        let ideal = getOptimalFrameSize().size
        let scrollerWidth = subviews.contains { $0 is NSScroller && !$0.isHidden }
            ? NSScroller.scrollerWidth(for: .regular, scrollerStyle: scrollerStyle) : 0
        let cellWidth = (ideal.width - scrollerWidth) / CGFloat(terminal.cols)
        let cellHeight = ideal.height / CGFloat(terminal.rows)
        guard cellWidth > 0, cellHeight > 0 else { return }
        connection.resize(NativeTerminalGrid(cols: max(2, Int((size.width - scrollerWidth) / cellWidth)),
                                             rows: max(1, Int(size.height / cellHeight))))
    }

    private func applyGrid(_ grid: NativeTerminalGrid) {
        let terminal = getTerminal()
        if terminal.cols != grid.cols || terminal.rows != grid.rows {
            terminal.resize(cols: grid.cols, rows: grid.rows)
        }
        let ideal = getOptimalFrameSize().size
        if frame.size != ideal { setFrameSize(ideal) }
    }

    private func render(_ event: NativeTerminalWire.Event) {
        switch event {
        case let .snapshot(grid, bytes):
            applyGrid(grid)
            getTerminal().resetToInitialState()
            feed(byteArray: Array(bytes)[...])
        case let .output(bytes):
            feed(byteArray: Array(bytes)[...])
        }
    }

    func send(source: TerminalView, data: ArraySlice<UInt8>) {
        connection?.input(Data(data))
    }

    func requestOpenLink(source: TerminalView, link: String, params: [String: String]) {
        guard let url = URL(string: link), let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme), url.host != nil else { return }
        NSWorkspace.shared.open(url)
    }

    // tmux owns window dimensions and the host owns window title and routing.
    func sizeChanged(source: TerminalView, newCols: Int, newRows: Int) {}
    func setTerminalTitle(source: TerminalView, title: String) {}
    func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
    func scrolled(source: TerminalView, position: Double) {}
    func rangeChanged(source: TerminalView, startY: Int, endY: Int) {}
}
