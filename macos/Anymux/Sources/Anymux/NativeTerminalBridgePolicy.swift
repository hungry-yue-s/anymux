import CoreGraphics
import Foundation

enum NativeTerminalBridgePolicy {
    static func request(_ value: String, endpoint: URL) -> URLRequest? {
        guard value.utf8.count <= 16_384, var address = URLComponents(string: value),
              let socket = address.url, let scheme = address.scheme,
              address.user == nil, address.password == nil, address.fragment == nil,
              address.path.range(of: #"\A(?:/n/[A-Za-z0-9._-]+)?/ws/window-stream/@[0-9]+\z"#,
                                 options: .regularExpression) != nil,
              address.queryItems?.filter({ $0.name == "protocol" }).map(\.value) == ["1"],
              let host = address.host else { return nil }
        switch scheme {
        case "ws" where PanelEndpointResolver.isLoopback(host):
            address.scheme = "http"
        case "wss":
            address.scheme = "https"
        default:
            return nil
        }
        guard let http = address.url, PanelEndpointResolver.isSameOrigin(http, as: endpoint) else { return nil }
        address.path = ""
        address.query = nil
        guard let origin = address.url else { return nil }
        var request = URLRequest(url: socket)
        request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
        return request
    }

    static func cookies(_ cookies: [HTTPCookie], for socket: URL) -> String? {
        guard let host = socket.host?.lowercased() else { return nil }
        let path = socket.path
        let matched = cookies.filter { cookie in
            let domain = cookie.domain.lowercased()
            let hostMatches = domain.hasPrefix(".")
                ? host == String(domain.dropFirst()) || host.hasSuffix(domain)
                : host == domain
            let prefix = cookie.path.hasSuffix("/") ? cookie.path : cookie.path + "/"
            return hostMatches && (path == cookie.path || path.hasPrefix(prefix))
                && (!cookie.isSecure || socket.scheme == "wss")
                && (cookie.expiresDate.map { $0 > Date() } ?? true)
        }.sorted { $0.path.count > $1.path.count }
        return HTTPCookie.requestHeaderFields(with: matched)["Cookie"]
    }

    /// Subtract overlapping web surfaces without re-exposing their intersections.
    static func visibleAreas(in rect: CGRect, avoiding occlusions: [CGRect]) -> [CGRect] {
        guard !rect.isEmpty else { return [] }
        var remaining = [rect]
        for occlusion in occlusions {
            remaining = remaining.flatMap { region -> [CGRect] in
                let cut = region.intersection(occlusion)
                guard !cut.isEmpty else { return [region] }
                return [
                    CGRect(x: region.minX, y: region.minY, width: region.width, height: cut.minY - region.minY),
                    CGRect(x: region.minX, y: cut.maxY, width: region.width, height: region.maxY - cut.maxY),
                    CGRect(x: region.minX, y: cut.minY, width: cut.minX - region.minX, height: cut.height),
                    CGRect(x: cut.maxX, y: cut.minY, width: region.maxX - cut.maxX, height: cut.height)
                ].filter { !$0.isEmpty }
            }
        }
        return remaining
    }
}
