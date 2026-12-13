#!/usr/bin/env bash
# 一条命令完成「构建 → 打包 app → 无头验证 →（可选）出 dmg/zip」。
#
#   bash tools/bruno-spring-sync/verify/run.sh                 # 只构建+打包+验证
#   bash tools/bruno-spring-sync/verify/run.sh --package       # 验证通过后再出 dmg/zip
#
# 可用环境变量覆盖：COLLECTION、PROJECT、EXPECT_OPS、APP。
set -euo pipefail
cd "$(dirname "$0")/../../.."
ROOT="$PWD"
NODE="${NODE:-$(command -v node)}"
# 隔离 HOME：Bruno 首次启动会把示例集合播种到 ~/Documents/bruno，直接用真实 HOME 会污染你的文档目录。
# 需要复用真实 HOME 时显式传 BRUNO_VERIFY_REAL_HOME=1。
if [[ "${BRUNO_VERIFY_REAL_HOME:-0}" == "1" ]]; then
  export HOME="$HOME"
else
  export HOME="${BRUNO_VERIFY_HOME:-$ROOT/.verify-home}"
  mkdir -p "$HOME"
  # 传给 verify-sync.cjs，让它复用同一个隔离 HOME（脚本自身也会兜底隔离）。
  export BRUNO_VERIFY_HOME="$HOME"
fi
# macOS 上 app.getPath('documents') 走 NSHomeDirectory，不认 $HOME，只认 CFFIXED_USER_HOME。
export CFFIXED_USER_HOME="$HOME"
EXPECT_PACKAGE=0
[[ "${1:-}" == "--package" ]] && EXPECT_PACKAGE=1

COLLECTION="${COLLECTION:-/tmp/bruno-verify-coll}"
PROJECT="${PROJECT:-$ROOT/tools/bruno-spring-sync/sample}"
EXPECT_OPS="${EXPECT_OPS:-5}"
APP="$ROOT/packages/bruno-electron/out/mac-arm64/Bruno.app"

step() { printf "\n\033[1;36m== %s ==\033[0m\n" "$1"; }

step "1/4 构建前端"
(cd packages/bruno-app && HOME="$HOME" PATH="$(dirname "$NODE"):$PATH" "$NODE" ../../node_modules/@rsbuild/core/bin/rsbuild.js build -m production | tail -2)

step "2/4 拷贝 web 到 electron"
rm -rf packages/bruno-electron/web && mkdir -p packages/bruno-electron/web
cp -R packages/bruno-app/dist/. packages/bruno-electron/web/
sed -i '' 's@/static/@static/@g' packages/bruno-electron/web/*.html
for f in packages/bruno-electron/web/static/css/*.*.css; do sed -i '' 's@/static/font@../../static/font@g' "$f"; done
find packages/bruno-electron/web -name '*.map' -delete

step "3/4 打包 app 并 ad-hoc 签名"
(cd packages/bruno-electron && HOME="$HOME" PATH="$(dirname "$NODE"):$PATH" \
  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  ELECTRON_BUILDER_BINARIES_MIRROR=https://cdn.npmmirror.com/binaries/electron-builder-binaries/ \
  ELECTRON_CACHE="${ELECTRON_CACHE:-$ROOT/.cache/electron}" \
  ELECTRON_BUILDER_CACHE="${ELECTRON_BUILDER_CACHE:-$ROOT/.cache/electron-builder}" \
  CSC_IDENTITY_AUTO_DISCOVERY=false \
  "$NODE" ../../node_modules/electron-builder/cli.js --mac --arm64 --config electron-builder-config.js --config.npmRebuild=false --config.electronDist="$ROOT/node_modules/electron/dist" --dir | tail -2)
codesign --force --deep --sign - "$APP"

step "4/4 无头验证「从项目同步」"
rm -rf "$COLLECTION" && mkdir -p "$COLLECTION"
printf 'opencollection: 1.0.0\n\ninfo:\n  name: verify\n\nbundled: false\n' > "$COLLECTION/opencollection.yml"
NODE_PATH="$ROOT/node_modules" "$NODE" tools/bruno-spring-sync/verify/verify-sync.cjs \
  --app "$APP" --collection "$COLLECTION" --project "$PROJECT" --expect-ops "$EXPECT_OPS"

if [[ "$EXPECT_PACKAGE" == "1" ]]; then
  step "5/5 出 dmg + zip"
  (cd packages/bruno-electron/out
   # 若旧的 DMG 还挂在 /Volumes/Bruno，hdiutil create 会报「目录非空」
   hdiutil detach /Volumes/Bruno -quiet 2>/dev/null || true
   rm -f bruno_2.0.0_arm64_mac.dmg bruno_2.0.0_arm64_mac.zip
   hdiutil create -volname Bruno -srcfolder mac-arm64/Bruno.app -ov -format UDZO bruno_2.0.0_arm64_mac.dmg >/dev/null
   ditto -c -k --sequesterRsrc --keepParent mac-arm64/Bruno.app bruno_2.0.0_arm64_mac.zip
   hdiutil verify bruno_2.0.0_arm64_mac.dmg | tail -1
   shasum -a 256 bruno_2.0.0_arm64_mac.dmg bruno_2.0.0_arm64_mac.zip
   cp -p bruno_2.0.0_arm64_mac.dmg bruno_2.0.0_arm64_mac.zip "$ROOT/")
  echo "已复制到仓库根"
fi
