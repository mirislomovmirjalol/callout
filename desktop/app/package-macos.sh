#!/bin/zsh
# Builds Callout.app and Callout.dmg into desktop/dist/.
# The release build uses GPUI's runtime shader compilation, so the Metal toolchain is not needed.
set -euo pipefail

HERE="${0:A:h}"
DESKTOP="${HERE:h}"
DIST="$DESKTOP/dist"
APP="$DIST/Callout.app"
VERSION="$(sed -n 's/^version = "\(.*\)"/\1/p' "$DESKTOP/Cargo.toml" | head -1)"
VERSION="${VERSION:-0.5.0}"
MIN_MACOS="${MIN_MACOS:-12.0}"

cd "$DESKTOP"
cargo build --release -p callout
BIN="${CARGO_TARGET_DIR:-$DESKTOP/target}/release/callout"

rm -rf "$APP" "$DIST/Callout.dmg"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/callout"
cp "$HERE/assets/icon/Callout.icns" "$APP/Contents/Resources/Callout.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Callout</string>
  <key>CFBundleDisplayName</key><string>Callout</string>
  <key>CFBundleIdentifier</key><string>app.callout.desktop</string>
  <key>CFBundleExecutable</key><string>callout</string>
  <key>CFBundleIconFile</key><string>Callout</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>$MIN_MACOS</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Callout needs the microphone so your squad can hear you.</string>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>Callout invite</string>
      <key>CFBundleURLSchemes</key><array><string>callout</string></array>
    </dict>
  </array>
</dict>
</plist>
PLIST

# Ad-hoc signature: enough for Gatekeeper on the machine that built it and for the microphone prompt.
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

STAGE="$(mktemp -d)"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Callout" -srcfolder "$STAGE" -ov -format UDZO "$DIST/Callout.dmg"
rm -rf "$STAGE"
echo "Built $APP and $DIST/Callout.dmg"
