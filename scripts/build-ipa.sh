#!/usr/bin/env bash
# 在 macOS 上一键出「无签名 IPA」。
# 用法：
#   chmod +x scripts/build-ipa.sh
#   ./scripts/build-ipa.sh
# 产物：ios/App/mccash-ios-unsigned.ipa
#
# 需要：macOS + Xcode（含命令行工具）+ CocoaPods + Node.js 18+
# 没有 Mac 的话用 GitHub Actions 跑 .github/workflows/ios.yml，效果一样。
set -euo pipefail

cd "$(dirname "$0")/.."

command -v xcodebuild >/dev/null || { echo "❌ 没找到 xcodebuild，先装 Xcode 并执行 xcode-select --install"; exit 1; }
command -v pod        >/dev/null || { echo "❌ 没找到 CocoaPods，执行 sudo gem install cocoapods"; exit 1; }
command -v node       >/dev/null || { echo "❌ 没找到 node，先装 Node.js 18+"; exit 1; }

echo "▶ 工具链"
xcodebuild -version | head -2
pod --version

echo "▶ 安装依赖并构建前端"
npm ci
npm run build
npx cap sync ios

echo "▶ pod install"
(cd ios/App && pod install)

echo "▶ 编译（不签名）"
(cd ios/App && xcodebuild \
  -workspace App.xcworkspace \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath build \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGNING_ALLOWED=NO \
  DEVELOPMENT_TEAM="" \
  build)

echo "▶ 打包 IPA"
cd ios/App
rm -rf Payload mccash-ios-unsigned.ipa
mkdir -p Payload
cp -R build/Build/Products/Release-iphoneos/App.app Payload/App.app
/usr/bin/zip -qry mccash-ios-unsigned.ipa Payload

echo "✅ 产物：$(pwd)/mccash-ios-unsigned.ipa"
ls -lh mccash-ios-unsigned.ipa
