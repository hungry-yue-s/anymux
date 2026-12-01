import AppKit
import WebKit

/// Prevents Escape / Cmd-. from exiting macOS native fullscreen via AppKit's
/// default `NSWindow.cancelOperation(_:)` while keeping Escape intact for web
/// content (xterm/Vim/tmux/dialogs), IME composition, menus, sheets, and alerts.
@MainActor
enum FullscreenEscapeGuard {
    static let escapeKeyCode: UInt16 = 53

    private static var keyDownMonitor: Any?

    static func install() {
        guard keyDownMonitor == nil else { return }
        keyDownMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            filterKeyDownEvent(event)
        }
    }

    static func shouldBlockCancelOperation(in window: NSWindow?) -> Bool {
        guard let window else { return false }
        guard window.styleMask.contains(.fullScreen) else { return false }
        guard !window.isSheet, window.attachedSheet == nil else { return false }
        guard NSApp?.modalWindow == nil else { return false }
        return true
    }

    static func isCancelKey(_ event: NSEvent) -> Bool {
        guard event.type == .keyDown else { return false }
        if event.keyCode == escapeKeyCode {
            return true
        }
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        return modifiers.contains(.command) && event.charactersIgnoringModifiers == "."
    }

    /// Returns `nil` when a cancel key in a native fullscreen window has no
    /// intermediate handler below `NSWindow` and would otherwise fall through
    /// to `NSWindow.cancelOperation(_:)` and exit fullscreen.
    static func filterKeyDownEvent(_ event: NSEvent) -> NSEvent? {
        guard shouldSwallowKeyDownEvent(event) else { return event }
        return nil
    }

    static func shouldSwallowKeyDownEvent(_ event: NSEvent) -> Bool {
        guard isCancelKey(event) else { return false }
        guard RunLoop.current.currentMode != .eventTracking else { return false }
        guard let window = event.window, shouldBlockCancelOperation(in: window) else { return false }
        guard !hasSafeIntermediateHandler(for: window.firstResponder, in: window) else { return false }
        return true
    }

    /// Checks whether the responder chain between `firstResponder` and `window`
    /// (exclusive) will safely handle the cancel key without falling through to
    /// `NSWindow.cancelOperation(_:)`:
    /// - A `WKWebView` (or its descendant view): receives the key normally so JS /
    ///   xterm / IME handle it; `PanelWKWebView.cancelOperation(_:)` blocks any
    ///   unhandled fallback from exiting fullscreen.
    /// - An `NSTextInputClient` with active IME marked text: receives Escape to
    ///   cancel IME composition.
    /// - Any responder below `window` that implements `cancelOperation(_:)` (such
    ///   as `PanelBackgroundView`, `NSPopover`, or `NSTableView`).
    static func hasSafeIntermediateHandler(for firstResponder: NSResponder?, in window: NSWindow) -> Bool {
        if let textClient = firstResponder as? NSTextInputClient, textClient.hasMarkedText() {
            return true
        }
        var current = firstResponder
        while let responder = current, responder !== window {
            if responder is WKWebView {
                return true
            }
            if responder.responds(to: #selector(NSResponder.cancelOperation(_:))) {
                return true
            }
            current = responder.nextResponder
        }
        return false
    }
}

@MainActor
final class PanelChildWindow: NSWindow {
    override func cancelOperation(_ sender: Any?) {
        if FullscreenEscapeGuard.shouldBlockCancelOperation(in: self) {
            return
        }
        super.cancelOperation(sender)
    }
}
