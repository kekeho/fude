#!/bin/sh
# シミュレータ用のアプリを作る。`tauri ios build` は、Xcode と同じ版のシミュレータがないと動かないため。
#   scripts/ios-sim.sh [debug|release]   → src-tauri/gen/apple/build/sim/fude.app
set -e
cd "$(dirname "$0")/.."
KIND=${1:-debug}
APPLE=src-tauri/gen/apple
TARGET=aarch64-apple-ios-sim
export IPHONEOS_DEPLOYMENT_TARGET=18.0
# 置き場所を食わないように、デバッグ情報は付けない
export CARGO_PROFILE_DEV_DEBUG=0
npm run build >/dev/null
if [ "$KIND" = release ]; then FLAG=--release; else FLAG=; fi
# TAURI_CONFIG は、iOS だけの設定を組み立てに伝える（ふだんは tauri の道具が渡す）。
(cd src-tauri && TAURI_CONFIG="$(cat tauri.ios.conf.json)" cargo build --lib --target $TARGET --features tauri/custom-protocol $FLAG)
mkdir -p "$APPLE/Externals/arm64/$KIND"
cp "src-tauri/target/$TARGET/$KIND/libfude_lib.a" "$APPLE/Externals/arm64/$KIND/libapp.a"
xcodebuild -project "$APPLE/fude.xcodeproj" -scheme fude_iOS -configuration "$KIND" -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$APPLE/build/derived" \
  FUDE_PREBUILT=1 CODE_SIGNING_ALLOWED=NO -quiet build
mkdir -p "$APPLE/build/sim"
rsync -a --delete "$APPLE/build/derived/Build/Products/$KIND-iphonesimulator/fude.app/" "$APPLE/build/sim/fude.app/"
# 同梱するマニュアル（ふだんは tauri の道具が置く）。
mkdir -p "$APPLE/build/sim/fude.app/assets"
rsync -a --delete manual manual-en "$APPLE/build/sim/fude.app/assets/"
/usr/libexec/PlistBuddy -c "Delete :CFBundleDevelopmentRegion" -c "Merge src-tauri/Info.ios.plist" "$APPLE/build/sim/fude.app/Info.plist"
echo "$APPLE/build/sim/fude.app"
