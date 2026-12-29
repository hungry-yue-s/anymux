import { repoPath } from '../../lib/paths.js';
import { indexSource as composedIndex } from '../helpers/pages.js';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  repoPath('macos/Anymux/Sources/Anymux/PanelWebView.swift'),
  'utf8',
);
const navigationPolicySource = readFileSync(
  repoPath('macos/Anymux/Sources/Anymux/PanelNavigationPolicy.swift'),
  'utf8',
);
const browserLauncherSource = readFileSync(
  repoPath('macos/Anymux/Sources/Anymux/NativeBrowserLauncher.swift'),
  'utf8',
);
const endpointSource = readFileSync(repoPath('macos/Anymux/Sources/Anymux/PanelEndpoint.swift'), 'utf8');
const modelSource = readFileSync(repoPath('macos/Anymux/Sources/Anymux/AppModel.swift'), 'utf8');
const appSource = readFileSync(repoPath('macos/Anymux/Sources/Anymux/AnymuxApp.swift'), 'utf8');
const previewSource = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const terminalSource = readFileSync('plugins/terminal/client/js/terminal.js', 'utf8');
const indexSource = composedIndex();

describe('macOS native WebView navigation', () => {
  it('routes web downloads through WKDownload and the system save panel', () => {
    expect(source).toContain('WKDownloadDelegate');
    expect(source).toContain('navigationAction.shouldPerformDownload');
    expect(source).toContain('decisionHandler(.download)');
    expect(source).toContain('download.delegate = self');
    expect(source).toContain('let panel = NSSavePanel()');
    expect(source).toContain('FileManager.default.replaceItemAt');
  });

  it('opens trusted popups in native windows while keeping external URLs outside', () => {
    expect(source).toContain('javaScriptCanOpenWindowsAutomatically = true');
    expect(source).toContain('PanelNavigationPolicy.decidePopup(');
    expect(source).toContain('case .createSandboxedPreviewWindow:');
    expect(source).toContain('case .createUnprivilegedContentWindow:');
    expect(source).toContain('unprivilegedChildRoles');
    expect(source).toContain('configuration.preferences.copy()');
    expect(source).toContain('configuration.userContentController = WKUserContentController()');
    expect(source).toContain('let child = PanelWKWebView');
    expect(source).toContain('childWindows[ObjectIdentifier(child)] = controller');
    expect(source).toContain('window.__anymuxIsolatedPreviewPopups = true');
    expect(navigationPolicySource).toContain('return scheme == "about" || scheme == "blob"');
    expect(navigationPolicySource).toContain('case sandboxedPreviewChild');
    expect(navigationPolicySource).toContain('case unprivilegedContentChild');
    expect(navigationPolicySource).toContain('static func isBlankOrBlobPopupURL(_ url: URL?) -> Bool');
    expect(navigationPolicySource).toContain('static func isDevBlockSubframe(');
    expect(navigationPolicySource).toContain('static func isMailto(_ url: URL) -> Bool');
    expect(navigationPolicySource).toContain('static func isCapabilityPreviewURL(_ candidate: URL, relativeTo endpoint: URL) -> Bool');
    expect(navigationPolicySource).toContain('rawPath.hasPrefix("/p/")');
    expect(navigationPolicySource).toContain('static func requiresUserInitiatedDownload(');
    expect(navigationPolicySource).toContain('static func isURLRepresentableRequest(');
    expect(navigationPolicySource).toContain('bareHost.contains(":")');
    expect(navigationPolicySource).toContain('if sourceIsMainFrame,');
    expect(navigationPolicySource).toContain('switch decidePopup(');
    expect(navigationPolicySource).toContain('guard isUserInitiated');
    expect(navigationPolicySource).toContain('!needsGesture || isUserInitiated');
    expect(source).toContain('_isUserInitiated');
    expect(source).toContain('hasRequestBody(');
    expect(source).toContain('openExternalURL(url)');
    expect(source).toContain('func webViewDidClose');
  });

  it('blocks same-origin filesystem paths from replacing the primary panel document', () => {
    expect(endpointSource).toContain('isAllowedPrimaryDocument');
    expect(endpointSource).toContain('baseDirectory + "login.html"');
    expect(source).toContain('webView === primaryWebView');
    expect(source).toContain('PanelNavigationPolicy.decideNavigation(');
    expect(navigationPolicySource).toContain('PanelEndpointResolver.isAllowedPrimaryDocument(url, as: endpoint)');
    expect(navigationPolicySource).toContain('PanelEndpointResolver.isSameOrigin(url, as: endpoint)');
    expect(navigationPolicySource).toContain('if targetFrameIsMainFrame == false');
    expect(source).toContain('decisionHandler(.cancel)');
  });

  it('keeps the primary document allowlist without toolbar navigation controls', () => {
    expect(endpointSource).toContain('isAllowedPrimaryDocument');
    expect(source).toContain('webView === primaryWebView');
    expect(source).toContain('PanelNavigationPolicy.decideNavigation(');
    expect(navigationPolicySource).toContain('PanelEndpointResolver.isAllowedPrimaryDocument(url, as: endpoint)');
    expect(appSource).not.toContain('Image(systemName: "chevron.left")');
    expect(appSource).not.toContain('Image(systemName: "house")');
    expect(appSource).not.toContain('Button("回到首页")');
    expect(modelSource).not.toContain('func goBack()');
    expect(modelSource).not.toContain('func goHome()');
  });

  it('uses the native window bridge for previews and terminal pop-outs', () => {
    expect(source).toContain('openWindowHandlerName = "anymuxOpenWindow"');
    expect(source).toContain('openBrowserHandlerName = "anymuxOpenBrowser"');
    expect(source).toContain('NativeBrowserLauncher.open(body, relativeTo: endpoint.url)');
    expect(browserLauncherSource).toContain('allowedExtensions');
    expect(source).toContain('html.utf8.count <= Self.maximumWindowHTMLBytes');
    expect(source).toContain('PanelNavigationPolicy.nativeWindowRole(');
    expect(source).toContain('unprivilegedRole: isPrivileged ? nil : role');
    expect(source).toContain('loadHTMLString(html, baseURL: nil)');
    expect(navigationPolicySource).toContain('static func nativeWindowRole(');
    expect(previewSource).toContain('handlers.anymuxOpenWindow');
    expect(previewSource).toContain('handlers.anymuxOpenBrowser');
    expect(previewSource).toContain('html: out.html');
    expect(terminalSource).toContain('messageHandlers.anymuxOpenWindow');
    expect(indexSource).toMatch(/src="\/js\/file-preview\.js\?v=\d+"/);
    expect(indexSource).toMatch(/src="\/js\/terminal\.js\?v=\d+"/);
  });

  it('copies Mermaid PNG data through the native pasteboard bridge', () => {
    expect(source).toContain('maximumClipboardImageBytes = 16_777_216');
    expect(source).toContain('body["pngBase64"] as? String');
    expect(source).toContain('pasteboard.setData(data, forType: .png)');
    expect(previewSource).toContain('clipboard.postMessage({ pngBase64');
  });

  it('guards Finder file paste interception to privileged local terminal documents', () => {
    const keyEqStart = source.indexOf('override func performKeyEquivalent');
    expect(keyEqStart).toBeGreaterThan(-1);
    const keyEqBody = source.slice(keyEqStart, source.indexOf('private func pasteFinderFiles'));
    const unprivGuard = keyEqBody.indexOf('guard !isUnprivilegedContent');
    const pasteCall = keyEqBody.indexOf('pasteFinderFiles(');
    expect(unprivGuard).toBeGreaterThan(-1);
    expect(pasteCall).toBeGreaterThan(unprivGuard);
    expect(source).toContain('if unprivilegedRole == nil {\n                child.panelEndpoint = endpoint.url\n            }');
    expect(source).toContain('PanelEndpointResolver.isLoopback(host)');
    expect(source).toContain('PanelEndpointResolver.isAllowedTerminalDocument(url, as: panelEndpoint)');
  });
});
