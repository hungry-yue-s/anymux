import Foundation
import WebKit

enum PanelWebViewRole: Equatable, Sendable {
    case primary
    case privilegedChild
    case sandboxedPreviewChild
    case unprivilegedContentChild
    case untrusted
}

enum PanelNavigationDecision: Equatable, Sendable {
    case allow
    case cancel
    case download
    case openExternal(URL)
}

enum PanelPopupDecision: Equatable, Sendable {
    case createChildWindow
    case createSandboxedPreviewWindow
    case createUnprivilegedContentWindow
    case openExternal(URL)
    case ignore
}

/// Centralizes navigation and popup security decisions for the primary panel
/// WebView, privileged child WebViews, unprivileged `/p/` preview child
/// WebViews, and unprivileged dev-block report popups so untrusted preview
/// content can open safe external links on real user interaction without
/// gaining bridge privileges, bypassing TLS pinning for same-origin `/p/`
/// links, stealing focus on load, breaking browser-block popups/downloads,
/// or downgrading POST forms to GET.
enum PanelNavigationPolicy {
    static func isHTTPOrHTTPS(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "http" || scheme == "https"
    }

    static func nativeWindowRole(
        for url: URL?,
        isHTMLPayload: Bool,
        relativeTo endpoint: URL
    ) -> PanelWebViewRole? {
        if isHTMLPayload {
            return .unprivilegedContentChild
        }
        guard let url, PanelEndpointResolver.isSameOrigin(url, as: endpoint) else {
            return nil
        }
        if isCapabilityPreviewURL(url, relativeTo: endpoint) {
            return .sandboxedPreviewChild
        }
        if isPreviewPathPrefix(url, relativeTo: endpoint) {
            return nil
        }
        return .privilegedChild
    }

    static func isPreviewPathPrefix(_ url: URL, relativeTo endpoint: URL) -> Bool {
        guard PanelEndpointResolver.isSameOrigin(url, as: endpoint) else {
            return false
        }
        if let rawPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
           rawPath == "/p" || rawPath.hasPrefix("/p/") {
            return true
        }
        let standardizedPath = url.standardized.path
        return standardizedPath == "/p" || standardizedPath.hasPrefix("/p/")
    }

    static func isMailto(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "mailto"
    }

    static func isBlankOrBlobPopupURL(_ url: URL?) -> Bool {
        guard let url else { return true }
        if url.absoluteString.isEmpty { return true }
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "about" || scheme == "blob"
    }

    static func originMatchesEndpoint(
        protocol scheme: String,
        host: String,
        port: Int,
        endpoint: URL
    ) -> Bool {
        let trimmedScheme = scheme.trimmingCharacters(in: .whitespacesAndNewlines)
        let bareHost = host.trimmingCharacters(in: CharacterSet(charactersIn: "[] \t\r\n"))
        guard !trimmedScheme.isEmpty, !bareHost.isEmpty else {
            return false
        }
        var components = URLComponents()
        components.scheme = trimmedScheme
        components.host = bareHost.contains(":") ? "[\(bareHost)]" : bareHost
        if port > 0 {
            components.port = port
        }
        guard let originURL = components.url else {
            return false
        }
        return PanelEndpointResolver.isSameOrigin(originURL, as: endpoint)
    }

    static func isURLRepresentableRequest(httpMethod: String?, hasHTTPBody: Bool) -> Bool {
        guard !hasHTTPBody else { return false }
        guard let method = httpMethod?.trimmingCharacters(in: .whitespacesAndNewlines),
              !method.isEmpty else {
            return true
        }
        return method.uppercased() == "GET"
    }

    static func isCapabilityPreviewURL(_ candidate: URL, relativeTo endpoint: URL) -> Bool {
        guard isHTTPOrHTTPS(candidate),
              PanelEndpointResolver.isSameOrigin(candidate, as: endpoint),
              let rawPath = URLComponents(url: candidate, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              rawPath.hasPrefix("/p/") else {
            return false
        }
        let lowerRaw = rawPath.lowercased()
        if lowerRaw.contains("%2f") || lowerRaw.contains("%5c") || lowerRaw.contains("%00") || rawPath.contains("\\") {
            return false
        }
        if candidate.pathComponents.contains("..") {
            return false
        }
        var segments: [String] = []
        for part in rawPath.split(separator: "/", omittingEmptySubsequences: true) {
            guard let decoded = String(part).removingPercentEncoding else {
                return false
            }
            if decoded.isEmpty || decoded == "." { continue }
            if decoded == ".." || decoded.contains("/") || decoded.contains("\\") || decoded.contains("\0") {
                return false
            }
            segments.append(decoded)
        }
        return segments.count >= 2 && segments.first == "p"
    }

    static func isInternal(
        _ url: URL,
        relativeTo endpoint: URL,
        isTrustedWebView: Bool
    ) -> Bool {
        if PanelEndpointResolver.isSameOrigin(url, as: endpoint) { return true }
        guard isTrustedWebView else { return false }
        let scheme = url.scheme?.lowercased()
        return scheme == "about" || scheme == "blob"
    }

    static func isDevBlockSubframe(
        webViewRole: PanelWebViewRole,
        sourceIsMainFrame: Bool,
        sourceURL: URL?,
        sourceHasOpaqueOrigin: Bool,
        sourceOriginMatchesEndpoint: Bool,
        endpoint: URL
    ) -> Bool {
        guard webViewRole == .primary || webViewRole == .privilegedChild,
              !sourceIsMainFrame,
              !sourceHasOpaqueOrigin,
              !sourceOriginMatchesEndpoint else {
            return false
        }
        if let sourceURL,
           PanelEndpointResolver.isSameOrigin(sourceURL, as: endpoint)
            || isCapabilityPreviewURL(sourceURL, relativeTo: endpoint) {
            return false
        }
        return true
    }

    static func canOpenExternally(
        _ url: URL,
        relativeTo endpoint: URL,
        fromTrustedPanelMainFrame: Bool,
        navigationType: WKNavigationType,
        isUserInitiated: Bool,
        httpMethod: String? = "GET",
        hasHTTPBody: Bool = false
    ) -> Bool {
        guard isUserInitiated,
              isURLRepresentableRequest(httpMethod: httpMethod, hasHTTPBody: hasHTTPBody) else {
            return false
        }
        if isMailto(url) {
            return navigationType == .linkActivated
        }
        guard isHTTPOrHTTPS(url) else {
            return false
        }
        if fromTrustedPanelMainFrame {
            return true
        }
        return !PanelEndpointResolver.isSameOrigin(url, as: endpoint)
    }

    static func requiresUserInitiatedDownload(
        webViewRole: PanelWebViewRole,
        sourceIsMainFrame: Bool,
        sourceURL: URL?,
        sourceHasOpaqueOrigin: Bool,
        sourceOriginMatchesEndpoint: Bool = false,
        endpoint: URL
    ) -> Bool {
        if webViewRole == .sandboxedPreviewChild {
            return true
        }
        if sourceIsMainFrame {
            return webViewRole == .unprivilegedContentChild ? sourceHasOpaqueOrigin : false
        }
        if sourceHasOpaqueOrigin || sourceOriginMatchesEndpoint {
            return true
        }
        if let sourceURL, isCapabilityPreviewURL(sourceURL, relativeTo: endpoint) {
            return true
        }
        return false
    }

    static func decideNavigation(
        url: URL?,
        endpoint: URL,
        webViewRole: PanelWebViewRole,
        shouldPerformDownload: Bool,
        sourceIsMainFrame: Bool,
        sourceURL: URL? = nil,
        sourceHasOpaqueOrigin: Bool = false,
        sourceOriginMatchesEndpoint: Bool = false,
        targetFrameIsMainFrame: Bool?,
        navigationType: WKNavigationType,
        isUserInitiated: Bool,
        httpMethod: String? = "GET",
        hasHTTPBody: Bool = false
    ) -> PanelNavigationDecision {
        guard let url else {
            return .cancel
        }

        let isTrustedPanelSource = (webViewRole == .primary || webViewRole == .privilegedChild) && sourceIsMainFrame

        if shouldPerformDownload {
            guard webViewRole != .untrusted else {
                return .cancel
            }
            let needsGesture = requiresUserInitiatedDownload(
                webViewRole: webViewRole,
                sourceIsMainFrame: sourceIsMainFrame,
                sourceURL: sourceURL,
                sourceHasOpaqueOrigin: sourceHasOpaqueOrigin,
                sourceOriginMatchesEndpoint: sourceOriginMatchesEndpoint,
                endpoint: endpoint
            )
            return (!needsGesture || isUserInitiated) ? .download : .cancel
        }

        if isMailto(url) {
            return (webViewRole != .untrusted && canOpenExternally(
                url,
                relativeTo: endpoint,
                fromTrustedPanelMainFrame: isTrustedPanelSource,
                navigationType: navigationType,
                isUserInitiated: isUserInitiated,
                httpMethod: httpMethod,
                hasHTTPBody: hasHTTPBody
            )) ? .openExternal(url) : .cancel
        }

        if targetFrameIsMainFrame == true {
            switch webViewRole {
            case .primary:
                if PanelEndpointResolver.isAllowedPrimaryDocument(url, as: endpoint) {
                    return .allow
                }
                if PanelEndpointResolver.isSameOrigin(url, as: endpoint) {
                    return .cancel
                }
                if sourceIsMainFrame,
                   isHTTPOrHTTPS(url),
                   isURLRepresentableRequest(httpMethod: httpMethod, hasHTTPBody: hasHTTPBody) {
                    return .openExternal(url)
                }
                return canOpenExternally(
                    url,
                    relativeTo: endpoint,
                    fromTrustedPanelMainFrame: isTrustedPanelSource,
                    navigationType: navigationType,
                    isUserInitiated: isUserInitiated,
                    httpMethod: httpMethod,
                    hasHTTPBody: hasHTTPBody
                ) ? .openExternal(url) : .cancel

            case .privilegedChild:
                if isPreviewPathPrefix(url, relativeTo: endpoint) {
                    return .cancel
                }
                if isInternal(url, relativeTo: endpoint, isTrustedWebView: true) {
                    return .allow
                }
                return canOpenExternally(
                    url,
                    relativeTo: endpoint,
                    fromTrustedPanelMainFrame: isTrustedPanelSource,
                    navigationType: navigationType,
                    isUserInitiated: isUserInitiated,
                    httpMethod: httpMethod,
                    hasHTTPBody: hasHTTPBody
                ) ? .openExternal(url) : .cancel

            case .sandboxedPreviewChild:
                if isCapabilityPreviewURL(url, relativeTo: endpoint) {
                    return .allow
                }
                if PanelEndpointResolver.isSameOrigin(url, as: endpoint) {
                    return .cancel
                }
                return canOpenExternally(
                    url,
                    relativeTo: endpoint,
                    fromTrustedPanelMainFrame: false,
                    navigationType: navigationType,
                    isUserInitiated: isUserInitiated,
                    httpMethod: httpMethod,
                    hasHTTPBody: hasHTTPBody
                ) ? .openExternal(url) : .cancel

            case .unprivilegedContentChild:
                if isBlankOrBlobPopupURL(url) {
                    return .allow
                }
                if PanelEndpointResolver.isSameOrigin(url, as: endpoint) {
                    return .cancel
                }
                return canOpenExternally(
                    url,
                    relativeTo: endpoint,
                    fromTrustedPanelMainFrame: false,
                    navigationType: navigationType,
                    isUserInitiated: isUserInitiated,
                    httpMethod: httpMethod,
                    hasHTTPBody: hasHTTPBody
                ) ? .openExternal(url) : .cancel

            case .untrusted:
                return .cancel
            }
        }

        if targetFrameIsMainFrame == false {
            return webViewRole == .untrusted ? .cancel : .allow
        }

        switch decidePopup(
            url: url,
            endpoint: endpoint,
            webViewRole: webViewRole,
            sourceIsMainFrame: sourceIsMainFrame,
            sourceURL: sourceURL,
            sourceHasOpaqueOrigin: sourceHasOpaqueOrigin,
            sourceOriginMatchesEndpoint: sourceOriginMatchesEndpoint,
            targetFrameExists: false,
            navigationType: navigationType,
            isUserInitiated: isUserInitiated,
            httpMethod: httpMethod,
            hasHTTPBody: hasHTTPBody
        ) {
        case .createChildWindow, .createSandboxedPreviewWindow, .createUnprivilegedContentWindow:
            return .allow
        case let .openExternal(externalURL):
            return .openExternal(externalURL)
        case .ignore:
            return .cancel
        }
    }

    static func decidePopup(
        url: URL?,
        endpoint: URL,
        webViewRole: PanelWebViewRole,
        sourceIsMainFrame: Bool,
        sourceURL: URL? = nil,
        sourceHasOpaqueOrigin: Bool = true,
        sourceOriginMatchesEndpoint: Bool = false,
        targetFrameExists: Bool,
        navigationType: WKNavigationType,
        isUserInitiated: Bool,
        httpMethod: String? = "GET",
        hasHTTPBody: Bool = false
    ) -> PanelPopupDecision {
        guard !targetFrameExists, webViewRole != .untrusted else {
            return .ignore
        }

        if let url, isCapabilityPreviewURL(url, relativeTo: endpoint) {
            guard isUserInitiated,
                  isURLRepresentableRequest(httpMethod: httpMethod, hasHTTPBody: hasHTTPBody) else {
                return .ignore
            }
            return .createSandboxedPreviewWindow
        }

        let isTrustedPanelSource = (webViewRole == .primary || webViewRole == .privilegedChild) && sourceIsMainFrame
        if !isTrustedPanelSource {
            if isDevBlockSubframe(
                webViewRole: webViewRole,
                sourceIsMainFrame: sourceIsMainFrame,
                sourceURL: sourceURL,
                sourceHasOpaqueOrigin: sourceHasOpaqueOrigin,
                sourceOriginMatchesEndpoint: sourceOriginMatchesEndpoint,
                endpoint: endpoint
            ),
               isUserInitiated,
               isURLRepresentableRequest(httpMethod: httpMethod, hasHTTPBody: hasHTTPBody),
               isBlankOrBlobPopupURL(url) {
                return .createUnprivilegedContentWindow
            }
            guard let url,
                  canOpenExternally(
                      url,
                      relativeTo: endpoint,
                      fromTrustedPanelMainFrame: false,
                      navigationType: navigationType,
                      isUserInitiated: isUserInitiated,
                      httpMethod: httpMethod,
                      hasHTTPBody: hasHTTPBody
                  ) else {
                return .ignore
            }
            return .openExternal(url)
        }

        if let url, !url.absoluteString.isEmpty, !isInternal(url, relativeTo: endpoint, isTrustedWebView: true) {
            return canOpenExternally(
                url,
                relativeTo: endpoint,
                fromTrustedPanelMainFrame: true,
                navigationType: navigationType,
                isUserInitiated: isUserInitiated,
                httpMethod: httpMethod,
                hasHTTPBody: hasHTTPBody
            ) ? .openExternal(url) : .ignore
        }
        return .createChildWindow
    }
}
