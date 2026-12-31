import AppKit
import Combine
import Foundation
import UserNotifications
import WebKit

enum WebState: Equatable {
    case loading
    case ready
    case failed(String)

    var title: String {
        switch self {
        case .loading: "正在连接"
        case .ready: "网页已连接"
        case .failed: "网页连接失败"
        }
    }
}

struct PaneDeepLinkTarget: Equatable, Sendable {
    let serverId: String
    let paneNum: Int

    var paneId: String { "%\(paneNum)" }
    var targetHash: String { "#/pane/\(serverId)/\(paneNum)" }
}

enum AnymuxIncomingURL: Equatable, Sendable {
    case connect(URL)
    case pane(PaneDeepLinkTarget)
}

enum PendingNavigationTarget: Equatable, Sendable {
    case notification(NativeNotificationPayload)
    case pane(PaneDeepLinkTarget)
}

@MainActor
final class AppModel: ObservableObject {
    typealias NavigationScriptRunner = @MainActor (_ script: String, _ arguments: [String: Any]) async -> Bool

    private static let terminalPreference = "anymux.nativeTerminalMetal"

    @Published private(set) var endpoint: PanelEndpoint
    @Published private(set) var webViewID = UUID()
    @Published private(set) var nativeTerminalEnabled: Bool
    let usesIsolatedWebData: Bool
    let desktop: DesktopSetupManager
    let permissions: MacPermissionsManager

    @Published private(set) var webState: WebState = .loading
    @Published private(set) var panelService: ServiceState = .checking
    @Published private(set) var tmuxService: ServiceState = .checking
    @Published private(set) var notificationStatus: UNAuthorizationStatus = .notDetermined

    private weak var webView: WKWebView?
    var openPanelWindow: (() -> Void)?
    var connectURLHandler: ((URL) -> Void)?
    var navigationScriptRunner: NavigationScriptRunner?
    private(set) var pendingNavigation: PendingNavigationTarget?
    private let enableSystemServices: Bool
    nonisolated(unsafe) private var statusTimer: Timer?
    private var desktopObservation: AnyCancellable?
    private var lifecycleCancellables: Set<AnyCancellable> = []
    private var isAppBackgrounded = false
    private var lastServiceRefreshAt: Date?
    private var hasRefreshedPermissionsForSetup = false
    private var pendingHandoffToken: String?
    private var hasAttemptedExternalFallback = false

    init(
        endpoint: PanelEndpoint = PanelEndpointResolver.resolve(),
        desktop: DesktopSetupManager? = nil,
        permissions: MacPermissionsManager? = nil,
        enableSystemServices: Bool? = nil,
        navigationScriptRunner: NavigationScriptRunner? = nil
    ) {
        self.endpoint = endpoint
        let resolvedSystemServices = enableSystemServices ?? (Bundle.main.bundleIdentifier != nil)
        self.enableSystemServices = resolvedSystemServices
        self.navigationScriptRunner = navigationScriptRunner
        let environment = ProcessInfo.processInfo.environment
        let renderer = environment["ANYMUX_TERMINAL_RENDERER"]
        usesIsolatedWebData = renderer != nil && SourceInstall.environmentValue("DATA_DIR", in: environment) != nil
            && SourceInstall.environmentValue("URL", in: environment) != nil
        self.desktop = desktop ?? DesktopSetupManager(environment: resolvedSystemServices ? environment : ["ANYMUX_URL": endpoint.url.absoluteString])
        self.permissions = permissions ?? MacPermissionsManager()
        nativeTerminalEnabled = renderer.map { $0 == "metal" } ?? UserDefaults.standard.bool(forKey: Self.terminalPreference)
        self.permissions.shouldRefreshOnActivate = { [weak self] in
            guard let self else { return false }
            return self.desktop.needsSetup || (self.desktop.isPresented && self.desktop.selectedSection == .permissions)
        }
        desktopObservation = self.desktop.$revision.dropFirst().sink { [weak self] _ in
            self?.applyDesktopState()
            self?.syncPermissionsForSetup()
        }
        self.desktop.$isChecking
            .removeDuplicates()
            .sink { [weak self] _ in
                self?.syncPermissionsForSetup()
            }
            .store(in: &lifecycleCancellables)
        if resolvedSystemServices {
            NativeNotificationCenter.shared.activationHandler = { [weak self] payload in
                self?.openNotification(payload)
            }
            installLifecycleObservers()
            refreshServices()
            refreshNotificationStatus()
            syncPermissionsForSetup()
            syncStatusTimer()
        }
    }

    deinit {
        statusTimer?.invalidate()
        statusTimer = nil
    }

    private func syncPermissionsForSetup() {
        if !desktop.isChecking && desktop.needsSetup {
            if !hasRefreshedPermissionsForSetup {
                hasRefreshedPermissionsForSetup = true
                permissions.refresh()
            }
        } else {
            hasRefreshedPermissionsForSetup = false
        }
    }

    private func installLifecycleObservers() {
        let center = NotificationCenter.default
        center.publisher(for: NSApplication.didBecomeActiveNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.setAppBackgrounded(false)
            }
            .store(in: &lifecycleCancellables)
        center.publisher(for: NSApplication.didResignActiveNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.setAppBackgrounded(true)
            }
            .store(in: &lifecycleCancellables)
        center.publisher(for: NSApplication.didHideNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.setAppBackgrounded(true)
            }
            .store(in: &lifecycleCancellables)
        center.publisher(for: NSApplication.didUnhideNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.setAppBackgrounded(!(NSApp?.isActive ?? true))
            }
            .store(in: &lifecycleCancellables)
    }

    func setAppBackgrounded(_ backgrounded: Bool) {
        guard isAppBackgrounded != backgrounded else { return }
        isAppBackgrounded = backgrounded
        syncStatusTimer()
        if !backgrounded {
            refreshNotificationStatus()
            if lastServiceRefreshAt.map({ Date().timeIntervalSince($0) >= 2 }) ?? true {
                refreshServices()
            }
        }
    }

    private func syncStatusTimer() {
        guard enableSystemServices, !usesIsolatedWebData, !isAppBackgrounded else {
            statusTimer?.invalidate()
            statusTimer = nil
            return
        }
        guard statusTimer == nil else { return }
        statusTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refreshServices() }
        }
    }

    func setNativeTerminalEnabled(_ enabled: Bool) {
        guard enabled != nativeTerminalEnabled else { return }
        if !usesIsolatedWebData { UserDefaults.standard.set(enabled, forKey: Self.terminalPreference) }
        nativeTerminalEnabled = enabled
    }

    func fallbackToWebTerminal() {
        nativeTerminalEnabled = false
    }

    var menuBarSymbol: String {
        if panelService == .running && tmuxService == .running && webState == .ready {
            return "rectangle.connected.to.line.below"
        }
        if case .failed = webState { return "exclamationmark.triangle" }
        return "rectangle.split.2x2"
    }

    var notificationStatusTitle: String {
        switch notificationStatus {
        case .authorized: "原生通知已启用"
        case .denied: "原生通知已禁用"
        case .provisional: "原生通知为临时授权"
        case .ephemeral: "原生通知为临时授权"
        case .notDetermined: "启用原生通知"
        @unknown default: "检查通知权限"
        }
    }

    func attach(webView: WKWebView) {
        self.webView = webView
    }

    func initialLoadURL() -> URL {
        guard let token = pendingHandoffToken else { return endpoint.url }
        pendingHandoffToken = nil
        var components = URLComponents(url: endpoint.url, resolvingAgainstBaseURL: false)
        let encoded = token.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        components?.percentEncodedFragment = "handoff=" + encoded
        return components?.url ?? endpoint.url
    }

    private func applyDesktopState() {
        guard let next = desktop.endpoint else { return }
        let token = desktop.takeSessionToken()
        if next != endpoint || token != nil {
            hasAttemptedExternalFallback = false
            endpoint = next
            pendingHandoffToken = token
            webState = .loading
            webView = nil
            webViewID = UUID()
        }
        panelService = ServiceState(rawValue: desktop.status?.panelState ?? "") ?? .unavailable
        tmuxService = ServiceState(rawValue: desktop.status?.tmuxState ?? "") ?? .unavailable
    }

    func markLoading() {
        webState = .loading
    }

    func markReady() {
        hasAttemptedExternalFallback = false
        webState = .ready
        navigateIfNeeded()
    }

    func markFailed(_ message: String) {
        webState = .failed(message)
    }

    func handleNavigationFailure(error: Error) {
        let nsError = error as NSError
        let isLocalHTTP = endpoint.url.scheme?.lowercased() == "http"
            && endpoint.certificatePath != nil
            && PanelEndpointResolver.isLoopback(endpoint.url.host ?? "")
        let isConnectFailure = nsError.domain == NSURLErrorDomain
            && (nsError.code == NSURLErrorCannotConnectToHost || nsError.code == NSURLErrorTimedOut)
        if isLocalHTTP && isConnectFailure && !hasAttemptedExternalFallback && !desktop.isManaged {
            let refreshed = PanelEndpointResolver.resolve()
            if refreshed != endpoint {
                hasAttemptedExternalFallback = true
                endpoint = refreshed
                webState = .loading
                webView = nil
                webViewID = UUID()
                return
            }
            let fallback = PanelEndpointResolver.resolve(preferLocalLoopback: false)
            if fallback != endpoint {
                hasAttemptedExternalFallback = true
                endpoint = fallback
                webState = .loading
                webView = nil
                webViewID = UUID()
                return
            }
        }
        webState = .failed(error.localizedDescription)
    }

    func reload() {
        webState = .loading
        if !desktop.isManaged {
            let refreshed = PanelEndpointResolver.resolve()
            if refreshed != endpoint {
                hasAttemptedExternalFallback = false
                endpoint = refreshed
                webView = nil
                webViewID = UUID()
                return
            }
        }
        if let webView, webView.url != nil {
            webView.reload()
        } else {
            webView?.load(URLRequest(url: endpoint.url, cachePolicy: .reloadIgnoringLocalCacheData))
        }
    }

    func toggleFullScreen() {
        (webView?.window ?? NSApp.keyWindow)?.toggleFullScreen(nil)
    }

    func openInBrowser() {
        NSWorkspace.shared.open(endpoint.url)
    }

    func openLogs() {
        if desktop.isManaged {
            desktop.openPath(desktop.paths?.logs)
            return
        }
        NSWorkspace.shared.open(SourceInstall.logsURL())
    }

    func refreshServices() {
        guard !usesIsolatedWebData else { return }
        lastServiceRefreshAt = Date()
        Task {
            if desktop.isManaged {
                await desktop.refresh()
                applyDesktopState()
                return
            }
            let prefix = SourceInstall.labelPrefix()
            async let panel = ServiceInspector.inspect(label: prefix)
            async let tmux = ServiceInspector.inspect(label: prefix + ".tmux-server")
            panelService = await panel
            tmuxService = await tmux
            desktop.updateLegacyServices(panel: panelService, tmux: tmuxService, endpoint: endpoint.url)
        }
    }

    func requestNotificationAuthorization() {
        Task {
            _ = await NativeNotificationCenter.shared.requestAuthorization()
            refreshNotificationStatus()
        }
    }

    func refreshNotificationStatus() {
        Task {
            notificationStatus = await NativeNotificationCenter.shared.authorizationStatus()
        }
    }

    nonisolated static func parseIncomingURL(_ url: URL) -> AnymuxIncomingURL? {
        guard url.scheme?.lowercased() == "anymux",
              let host = url.host?.lowercased(),
              !host.isEmpty else {
            return nil
        }
        if host == "connect" {
            return .connect(url)
        }
        guard host == "pane" else {
            return nil
        }
        let rawString = url.absoluteString
        guard !rawString.contains("?"), !rawString.contains("#"),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.user == nil,
              components.password == nil,
              components.port == nil,
              components.query == nil,
              components.fragment == nil else {
            return nil
        }
        let rawPath = components.percentEncodedPath
        guard rawPath.hasPrefix("/"), !rawPath.hasSuffix("/"), !rawPath.contains("//") else {
            return nil
        }
        let parts = String(rawPath.dropFirst()).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2 else {
            return nil
        }
        let serverId = parts[0]
        let paneNumRaw = parts[1]
        guard serverId.range(of: #"\A[a-z0-9][a-z0-9._-]{0,63}\z"#, options: .regularExpression) != nil,
              paneNumRaw.range(of: #"\A(?:0|[1-9]\d*)\z"#, options: .regularExpression) != nil,
              let paneNum = Int(paneNumRaw),
              paneNum >= 0,
              paneNum <= Int(UInt32.max) else {
            return nil
        }
        return .pane(PaneDeepLinkTarget(serverId: serverId, paneNum: paneNum))
    }

    var pendingPaneTarget: PaneDeepLinkTarget? {
        if case let .pane(target) = pendingNavigation { return target }
        return nil
    }

    nonisolated static func paneTargetHash(serverId: String, paneNum: Int) -> String {
        "#/pane/\(serverId)/\(paneNum)"
    }

    static func paneNavigationScriptCall(for target: PaneDeepLinkTarget) -> (script: String, arguments: [String: Any]) {
        (
            Self.paneNavigationScript,
            [
                "hash": target.targetHash,
                "serverId": target.serverId,
                "paneNum": target.paneNum,
                "paneId": target.paneId,
            ]
        )
    }

    @discardableResult
    func handleIncomingURL(_ url: URL) -> Bool {
        guard let parsed = Self.parseIncomingURL(url) else { return false }
        switch parsed {
        case let .connect(connectURL):
            if let connectURLHandler {
                connectURLHandler(connectURL)
            } else if enableSystemServices && desktop.isManaged {
                presentPanelWindow(triggerNavigation: false)
                desktop.present(.remote)
            }
            return true
        case let .pane(target):
            enqueueNavigation(.pane(target))
            return true
        }
    }

    private func openNotification(_ payload: NativeNotificationPayload) {
        enqueueNavigation(.notification(payload))
    }

    private func enqueueNavigation(_ target: PendingNavigationTarget) {
        pendingNavigation = target
        presentPanelWindow(triggerNavigation: true)
    }

    private func presentPanelWindow(triggerNavigation: Bool) {
        if enableSystemServices {
            NSApp?.activate(ignoringOtherApps: true)
        }
        if let window = webView?.window ?? NSApp?.windows.first(where: { $0.canBecomeKey && !($0 is NSPanel) }) {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
            if triggerNavigation { navigateIfNeeded() }
        } else {
            openPanelWindow?()
            if triggerNavigation && navigationScriptRunner != nil {
                navigateIfNeeded()
                return
            }
            // When the reopened Window mounts PanelWebView and finishes loading,
            // markReady() delivers pendingNavigation; also retry next runloop if already ready.
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                if let window = self.webView?.window ?? NSApp?.windows.first(where: { $0.canBecomeKey && !($0 is NSPanel) }) {
                    window.makeKeyAndOrderFront(nil)
                }
                if triggerNavigation { self.navigateIfNeeded() }
            }
        }
    }

    static let paneNavigationScript = """
    const targetHash = String(hash || '');
    if (!targetHash || !window.Router) return false;
    if (typeof window.Router.parse === 'function' && typeof window.Router.go === 'function') {
      const parsed = window.Router.parse(targetHash);
      if (parsed && parsed.name === 'pane') {
        window.Router.go(parsed);
        if (paneId && window.Workbench && typeof window.Workbench.selectPane === 'function') {
          try { window.Workbench.selectPane(paneId); } catch (_) {}
        }
        return true;
      }
    }
    if (typeof window.Router.go === 'function' && window.AppShell && typeof window.AppShell.workspace === 'function') {
      let workspace = window.AppShell.workspace(serverId);
      if (!workspace && window.MsApp && typeof window.MsApp.refreshWorkspace === 'function') {
        try { workspace = await window.MsApp.refreshWorkspace(serverId, { shared: true }); } catch (_) {}
      }
      const sessions = (workspace && Array.isArray(workspace.sessions)) ? workspace.sessions : [];
      for (const s of sessions) {
        for (const w of (s.windows || [])) {
          if ((w.panes || []).some((p) => p && p.id === paneId)) {
            window.Router.go({ name: 'terminal', params: { serverId, sessionId: s.id, windowId: w.id, paneId } });
            if (window.Workbench && typeof window.Workbench.selectPane === 'function') {
              try { window.Workbench.selectPane(paneId); } catch (_) {}
            }
            return true;
          }
        }
      }
    }
    if (window.location && typeof window.location.hash === 'string') {
      window.location.hash = targetHash;
      if (paneId && window.Workbench && typeof window.Workbench.selectPane === 'function') {
        try { window.Workbench.selectPane(paneId); } catch (_) {}
      }
      return true;
    }
    return false;
    """

    static let notificationNavigationScript = """
    const target = payload || {};
    if (window.NotificationPanel && typeof window.NotificationPanel.openNativeTarget === 'function') {
      const handled = await window.NotificationPanel.openNativeTarget(target);
      if (handled !== false) return true;
    }
    if (window.Router && typeof window.Router.go === 'function') {
      const serverId = target.serverId
        || (window.Api && typeof window.Api.activeServerId === 'function' ? window.Api.activeServerId() : null)
        || 'local';
      let sessionId = target.sessionId || '';
      let windowId = target.windowId || '';
      const paneId = target.paneId || '';
      if ((!sessionId || !windowId) && window.AppShell && typeof window.AppShell.workspace === 'function') {
        let workspace = window.AppShell.workspace(serverId);
        if (!workspace && window.MsApp && typeof window.MsApp.refreshWorkspace === 'function') {
          try { workspace = await window.MsApp.refreshWorkspace(serverId, { shared: true }); } catch (_) {}
        }
        const sessions = (workspace && Array.isArray(workspace.sessions)) ? workspace.sessions : [];
        let matchedSession = null;
        let matchedWindow = null;
        if (paneId) {
          for (const s of sessions) {
            for (const w of (s.windows || [])) {
              if ((w.panes || []).some((p) => p && p.id === paneId)) {
                matchedSession = s;
                matchedWindow = w;
                break;
              }
            }
            if (matchedWindow) break;
          }
        }
        if (!matchedWindow) {
          matchedSession = sessions.find((s) =>
            (sessionId && s.id === sessionId) || (target.session && s.name === target.session)
          ) || null;
          if (matchedSession) {
            matchedWindow = (matchedSession.windows || []).find((w) =>
              (windowId && w.id === windowId)
              || (target.windowIndex !== '' && target.windowIndex != null && String(w.index) === String(target.windowIndex))
            ) || null;
          }
        }
        if (matchedSession && matchedWindow) {
          sessionId = matchedSession.id;
          windowId = matchedWindow.id;
        }
      }
      if (sessionId && windowId) {
        if (target.id && window.NotificationPanel && typeof window.NotificationPanel.markRead === 'function') {
          window.NotificationPanel.markRead(target.id);
        }
        const params = { serverId, sessionId, windowId };
        if (paneId) params.paneId = paneId;
        window.Router.go({ name: 'terminal', params });
        if (paneId && window.Workbench && typeof window.Workbench.selectPane === 'function') {
          window.Workbench.selectPane(paneId);
        }
        return true;
      }
    }
    if (typeof navigate === 'function' && target.session && target.windowIndex) {
      navigate('terminal', {
        currentSession: target.session,
        currentWindow: target.windowIndex,
        currentPane: target.paneId || null,
      });
      return true;
    }
    return false;
    """

    private func navigateIfNeeded() {
        guard webState == .ready,
              let target = pendingNavigation else { return }
        guard webView != nil || navigationScriptRunner != nil else { return }

        let scriptCall: (script: String, arguments: [String: Any])
        switch target {
        case let .notification(payload):
            scriptCall = (Self.notificationNavigationScript, ["payload": payload.jsPayload()])
        case let .pane(paneTarget):
            scriptCall = Self.paneNavigationScriptCall(for: paneTarget)
        }

        let runner: NavigationScriptRunner = navigationScriptRunner ?? { [weak webView] script, arguments in
            guard let webView else { return false }
            let result = try? await webView.callAsyncJavaScript(
                script,
                arguments: arguments,
                in: nil,
                contentWorld: .page
            )
            return (result as? Bool) == true
        }

        Task { @MainActor [weak self] in
            let succeeded = await runner(scriptCall.script, scriptCall.arguments)
            if succeeded, self?.pendingNavigation == target {
                self?.pendingNavigation = nil
            }
        }
    }
}
