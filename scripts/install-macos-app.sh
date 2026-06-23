#!/usr/bin/env bash
# Build and install GrokCode as a double-clickable macOS app.
# Usage: bash scripts/install-macos-app.sh [install-dir]
#   install-dir defaults to ~/Applications
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPDIR="${1:-$HOME/Applications}"
BUILT_APP="$REPO/release/mac-arm64/GrokCode.app"
APP="$APPDIR/GrokCode.app"

echo "-> Cleaning macOS metadata..."
xattr -cr "$REPO" 2>/dev/null || true

echo "-> Building GrokCode.app..."
( cd "$REPO" && npm run dist >/dev/null )

if [ ! -d "$BUILT_APP" ]; then
  echo "Build did not produce $BUILT_APP" >&2
  exit 1
fi

echo "-> Installing $APP..."
mkdir -p "$APPDIR"
rm -rf "$APP"
ditto "$BUILT_APP" "$APP"
xattr -cr "$APP" 2>/dev/null || true

echo ""
echo "Created $APP"
echo "Double-click it in Finder, or drag it to the Dock/Desktop."
