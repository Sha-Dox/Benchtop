#!/bin/bash
# Builds Benchtop.app (native shell + bundled web app/server) and installs it to ~/Applications.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
OUT="$ROOT/mac/build/Benchtop.app"
rm -rf "$OUT"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources/app"

echo "› compiling"
swiftc -O -o "$OUT/Contents/MacOS/Benchtop" mac/main.swift -framework Cocoa -framework WebKit

echo "› bundling web app + server"
cp -R core web server mcp cli package.json AGENTS.md "$OUT/Contents/Resources/app/" 2>/dev/null || cp -R core web server mcp cli package.json "$OUT/Contents/Resources/app/"

echo "› icon"
ICON_TMP=$(mktemp -d)
qlmanage -t -s 1024 -o "$ICON_TMP" web/icon.svg >/dev/null 2>&1
mkdir -p "$ICON_TMP/Benchtop.iconset"
for s in 16 32 64 128 256 512; do
  sips -z $s $s "$ICON_TMP/icon.svg.png" --out "$ICON_TMP/Benchtop.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s*2)); sips -z $d $d "$ICON_TMP/icon.svg.png" --out "$ICON_TMP/Benchtop.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICON_TMP/Benchtop.iconset" -o "$OUT/Contents/Resources/Benchtop.icns"
rm -rf "$ICON_TMP"

VERSION=$(node -p "require('./package.json').version")
cat > "$OUT/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Benchtop</string>
  <key>CFBundleDisplayName</key><string>Benchtop</string>
  <key>CFBundleIdentifier</key><string>dev.benchtop.app</string>
  <key>CFBundleExecutable</key><string>Benchtop</string>
  <key>CFBundleIconFile</key><string>Benchtop</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST

codesign --force --deep -s - "$OUT" >/dev/null 2>&1 || true

if [[ "${1:-}" != "--no-install" ]]; then
  echo "› installing to ~/Applications"
  pkill -x Benchtop 2>/dev/null || true
  # restart a server started from an older bundle so the new code is used
  if curl -s -m 1 http://127.0.0.1:${BENCHTOP_PORT:-47820}/api/health | grep -q benchtop; then
    PID=$(curl -s -m 1 http://127.0.0.1:${BENCHTOP_PORT:-47820}/api/health | node -pe 'JSON.parse(require("fs").readFileSync(0)).pid')
    kill "$PID" 2>/dev/null || true; sleep 0.5
  fi
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/Benchtop.app"
  cp -R "$OUT" "$HOME/Applications/"
  echo "✓ Installed ~/Applications/Benchtop.app"
fi
