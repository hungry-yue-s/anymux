#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGE="$ROOT/macos/Anymux"
SOURCE="$PACKAGE/Sources/Anymux"
MINIMUM_MACOS="${ANYMUX_MINIMUM_MACOS:-13.5}"
TARGET="$(uname -m)-apple-macosx$MINIMUM_MACOS"
SDK_VERSION="${ANYMUX_MACOS_SDK_VERSION:-$(xcrun --sdk macosx --show-sdk-version)}"
[[ -n "$SDK_VERSION" ]] || { echo 'Unable to determine macOS SDK version.' >&2; exit 1; }
mkdir -p "$ROOT/.anymux"
PROBE_DIR="$(mktemp -d "$ROOT/.anymux/native-surface-test.XXXXXX")"
trap 'rm -rf "$PROBE_DIR"' EXIT

SWIFT_BUILD=(
  swift build
  --package-path "$PACKAGE"
  --configuration release
  --triple "$TARGET"
  -Xlinker -platform_version
  -Xlinker macos
  -Xlinker "$MINIMUM_MACOS"
  -Xlinker "$SDK_VERSION"
)
if [[ "${ANYMUX_SWIFTPM_DISABLE_SANDBOX:-0}" == 1 ]]; then
  SWIFT_BUILD+=(--disable-sandbox)
fi
if [[ "${ANYMUX_SURFACE_USE_EXISTING_BUILD:-0}" == 0 ]]; then
  "${SWIFT_BUILD[@]}"
fi
BIN_DIR="$("${SWIFT_BUILD[@]}" --show-bin-path)"
cp -R "$BIN_DIR/SwiftTerm_SwiftTerm.bundle" "$PROBE_DIR/"
if [[ -f "$BIN_DIR/SwiftTerm.o" ]]; then
  MODULES="$BIN_DIR"
  OBJECTS=("$BIN_DIR/SwiftTerm.o")
else
  MODULES="$BIN_DIR/Modules"
  OBJECTS=("$BIN_DIR/SwiftTerm.build/"*.swift.o)
fi
swiftc -target "$TARGET" -parse-as-library -swift-version 6 -I "$MODULES" \
  "$SOURCE/NativeTerminalView.swift" "$SOURCE/NativeTerminalWire.swift" \
  "$SOURCE/NativeTerminalBridgePolicy.swift" "$SOURCE/TerminalFilePaste.swift" \
  "$SOURCE/PanelEndpoint.swift" \
  "$SOURCE/FullscreenEscapeGuard.swift" "$SOURCE/NativeAppearanceConfig.swift" \
  "$PACKAGE/Tests/NativeTerminalSurfaceTests.swift" "${OBJECTS[@]}" \
  -o "$PROBE_DIR/surface-test"
codesign --force --sign "${ANYMUX_CODESIGN_IDENTITY:--}" "$PROBE_DIR/surface-test"
"$PROBE_DIR/surface-test"
