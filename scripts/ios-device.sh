#!/bin/sh
# つないだ iPhone、iPad に入れる。初めてのときは、Xcode の設定に自分の Apple ID を足しておく。
#   APPLE_DEVELOPMENT_TEAM=<チームID> scripts/ios-device.sh [端末の名前]
set -e
cd "$(dirname "$0")/.."
: "${APPLE_DEVELOPMENT_TEAM:?チームIDを入れてください（Xcode → Settings → Accounts で見られます）}"
DEVICE=${1:-$(xcrun devicectl list devices --filter "fidelity = 'physical'" --hide-default-columns --columns Name --hide-headers 2>/dev/null | grep -v '^No matching' | head -1 | sed 's/ *$//')}
[ -n "$DEVICE" ] || { echo "端末が見つかりません。USB でつなぎ、端末で「信頼」を押してください"; exit 1; }
npx tauri ios build --export-method debugging
xcrun devicectl device install app --device "$DEVICE" src-tauri/gen/apple/build/arm64/fude.ipa
