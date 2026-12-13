#!/bin/bash

# Remove out directory
rm -rf packages/bruno-electron/out

# Remove web directory
rm -rf packages/bruno-electron/web

# Create a new web directory
mkdir packages/bruno-electron/web

# Copy build
cp -r packages/bruno-app/dist/* packages/bruno-electron/web


# Update static paths
# rsbuild 的 assetPrefix 是 './'：web/index.html 里的 ./static/ 已正确，不能重写
# （旧写法 s@/static/@static/@g 会把它变成 .static/，导致 JS 全部 404、界面白屏）
# css 中字体相对 css 目录写成 ./static/font，需改为 ../font
sed -i'' -e 's@url(\./static/font@url(../font@g' packages/bruno-electron/web/static/css/*.css

# Remove sourcemaps
find packages/bruno-electron/web -name '*.map' -type f -delete

if [ "$1" == "snap" ]; then
  echo "Building snap distribution"
  npm run dist:snap --workspace=packages/bruno-electron 
elif [ "$1" == "mac" ]; then
  echo "Building mac distribution"
  npm run dist:mac --workspace=packages/bruno-electron
elif [ "$1" == "win" ]; then
  echo "Building windows distribution"
  npm run dist:win --workspace=packages/bruno-electron
elif [ "$1" == "deb" ]; then
  echo "Building debian distribution"
  npm run dist:deb --workspace=packages/bruno-electron
elif [ "$1" == "rpm" ]; then
  echo "Building rpm distribution"
  npm run dist:rpm --workspace=packages/bruno-electron
elif [ "$1" == "linux" ]; then
  echo "Building linux distribution"
  npm run dist:linux --workspace=packages/bruno-electron
else
  echo "Please pass a build distribution type"
fi