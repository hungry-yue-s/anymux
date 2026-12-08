#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/legacy-env.sh"

usage() {
  cat <<'EOF'
Usage: install-macos-app.sh [options]

Atomically verify and install the built Anymux.app bundle into /Applications.

Options:
  --build             Run scripts/build-macos-app.sh before installing
  --source <path>     Source .app bundle (default: dist/macos/Anymux.app)
  --target <path>     Target .app path (default: /Applications/Anymux.app)
  --skip-verify       Skip codesign --verify --deep --strict checks
  -h, --help          Show this help message

Environment:
  ANYMUX_INSTALL_BUILD=1   Same as --build
  ANYMUX_SOURCE_APP        Default source .app bundle
  ANYMUX_INSTALL_APP       Default target .app path
EOF
}

RUN_BUILD="${ANYMUX_INSTALL_BUILD:-0}"
SOURCE_APP="${ANYMUX_SOURCE_APP:-${ANYMUX_DIST_DIR:-$PROJECT_DIR/dist/macos}/Anymux.app}"
TARGET_APP="${ANYMUX_INSTALL_APP:-/Applications/Anymux.app}"
VERIFY_SIGN=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build)
      RUN_BUILD=1
      shift
      ;;
    --source)
      [[ $# -ge 2 ]] || { echo "Missing value for --source" >&2; exit 1; }
      SOURCE_APP="$2"
      shift 2
      ;;
    --target)
      [[ $# -ge 2 ]] || { echo "Missing value for --target" >&2; exit 1; }
      TARGET_APP="$2"
      shift 2
      ;;
    --skip-verify)
      VERIFY_SIGN=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

[[ "$(uname -s)" == Darwin ]] || { echo "Anymux.app installation requires macOS." >&2; exit 1; }

if [[ "$RUN_BUILD" == 1 ]]; then
  "$SCRIPT_DIR/build-macos-app.sh"
fi

TARGET_APP="${TARGET_APP%/}"
TARGET_BASE="$(basename "$TARGET_APP")"
TARGET_DIR="$(dirname "$TARGET_APP")"
if [[ -z "$TARGET_APP" || "$TARGET_APP" == "/" || "$TARGET_BASE" != *.app || "$TARGET_BASE" == ".app" ]]; then
  echo "Invalid target .app path: $TARGET_APP" >&2
  exit 1
fi

if [[ ! -d "$SOURCE_APP" || ! -f "$SOURCE_APP/Contents/Info.plist" || ! -f "$SOURCE_APP/Contents/MacOS/Anymux" ]]; then
  echo "Built Anymux.app not found at $SOURCE_APP. Run 'npm run build:macos' or pass --build." >&2
  exit 1
fi

SOURCE_REAL="$(cd "$SOURCE_APP" && pwd -P)"
mkdir -p "$TARGET_DIR" 2>/dev/null || { echo "Cannot create target directory: $TARGET_DIR" >&2; exit 1; }
[[ -w "$TARGET_DIR" ]] || { echo "Target directory is not writable (try sudo if installing system-wide): $TARGET_DIR" >&2; exit 1; }
TARGET_DIR_REAL="$(cd "$TARGET_DIR" && pwd -P)"
TARGET_REAL="$TARGET_DIR_REAL/$TARGET_BASE"
if [[ "$SOURCE_REAL" == "$TARGET_REAL" ]]; then
  echo "Source and target refer to the same bundle: $SOURCE_REAL" >&2
  exit 1
fi

if [[ "$VERIFY_SIGN" == 1 ]]; then
  codesign --verify --deep --strict "$SOURCE_APP"
fi

STAGE_DIR="$(mktemp -d "$TARGET_DIR_REAL/.Anymux.install.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

STAGED_APP="$STAGE_DIR/$TARGET_BASE"
ditto "$SOURCE_APP" "$STAGED_APP"
if [[ "$VERIFY_SIGN" == 1 ]]; then
  codesign --verify --deep --strict "$STAGED_APP"
fi

BACKUP_APP=""
if [[ -e "$TARGET_APP" ]]; then
  BACKUP_APP="$STAGE_DIR/previous.app"
  mv "$TARGET_APP" "$BACKUP_APP"
fi

if ! mv "$STAGED_APP" "$TARGET_APP"; then
  if [[ -n "$BACKUP_APP" && -e "$BACKUP_APP" ]]; then
    mv "$BACKUP_APP" "$TARGET_APP" || true
  fi
  echo "Failed to move staged bundle into $TARGET_APP" >&2
  exit 1
fi

echo "Installed: $TARGET_APP"
codesign -dv "$TARGET_APP" 2>&1 | grep -E '^(Identifier|Authority|Signature)=' || true
if pgrep -f '/Anymux\.app/Contents/MacOS/Anymux' >/dev/null 2>&1; then
  echo "Note: Anymux.app is currently running. Quit (Cmd+Q) and reopen $TARGET_APP to load the installed version."
fi
