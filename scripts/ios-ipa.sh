#!/bin/sh
# 署名のない iOS アプリ（fude-ios-unsigned.ipa）を作る。端末に入れるには、自分の Apple ID で署名し直す。
set -e
cd "$(dirname "$0")/.."
APPLE=src-tauri/gen/apple
export IPHONEOS_DEPLOYMENT_TARGET=18.0
npm run build
(cd src-tauri && TAURI_CONFIG="$(cat tauri.ios.conf.json)" cargo build --lib --target aarch64-apple-ios --features tauri/custom-protocol --release)
mkdir -p "$APPLE/Externals/arm64/release" "$APPLE/assets"
cp src-tauri/target/aarch64-apple-ios/release/libfude_lib.a "$APPLE/Externals/arm64/release/libapp.a"
xcodebuild -project "$APPLE/fude.xcodeproj" -scheme fude_iOS -configuration release -sdk iphoneos \
  -destination 'generic/platform=iOS' -derivedDataPath "$APPLE/build/derived" \
  FUDE_PREBUILT=1 CODE_SIGNING_ALLOWED=NO -quiet build
OUT="$APPLE/build/ipa"
mkdir -p "$OUT/Payload"
rsync -a "$APPLE/build/derived/Build/Products/release-iphoneos/fude.app/" "$OUT/Payload/fude.app/"
mkdir -p "$OUT/Payload/fude.app/assets"
rsync -a manual manual-en "$OUT/Payload/fude.app/assets/"
/usr/libexec/PlistBuddy -c "Delete :CFBundleDevelopmentRegion" -c "Merge src-tauri/Info.ios.plist" "$OUT/Payload/fude.app/Info.plist"
(cd "$OUT" && zip -qry ../fude-ios-unsigned.ipa Payload)
echo "$APPLE/build/fude-ios-unsigned.ipa"
