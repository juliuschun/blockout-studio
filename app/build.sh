#!/bin/sh
# Mac 앱을 만들어 내 계정의 응용 프로그램(~/Applications)에 넣는다. 관리자 암호는 필요 없다. 스튜디오 폴더는 지금 자리에 그대로 쓴다.
set -e; cd "$(dirname "$0")"; ROOT="$(cd .. && pwd)"; NAME="블록아웃 스튜디오"; PORT="${1:-8771}"; DEST="$HOME/Applications"; APP="$DEST/$NAME.app"
xcrun --find swiftc >/dev/null 2>&1 || { echo "Apple command line tools are missing. Run once: xcode-select --install  (앱을 만드는 도구가 없습니다)"; exit 1; }
T="$(mktemp -d)"; B="$T/$NAME.app/Contents"; mkdir -p "$B/MacOS" "$B/Resources" "$T/icon.iconset" "$DEST"
for s in 16 32 128 256 512; do sips -z $s $s icon.png --out "$T/icon.iconset/icon_${s}x$s.png" >/dev/null; d=$((s*2)); sips -z $d $d icon.png --out "$T/icon.iconset/icon_${s}x$s@2x.png" >/dev/null; done
iconutil -c icns "$T/icon.iconset" -o "$B/Resources/icon.icns"
cp Info.plist "$B/Info.plist"; plutil -replace StudioFolder -string "$ROOT" "$B/Info.plist"; plutil -replace StudioPort -string "$PORT" "$B/Info.plist"
# 명령줄 도구를 올린 Mac에는 같은 모듈 정의(SwiftBridging)가 두 파일로 남아 컴파일이 멈추기도 한다. 그때만 옛 파일을 컴파일하는 동안 빈 파일로 가린다. 시스템 파일은 그대로 둔다.
M="$(xcode-select -p)/usr/include/swift"; set --
if grep -qs 'module SwiftBridging' "$M/module.modulemap" && grep -qs 'module SwiftBridging' "$M/bridging.modulemap"; then
  : > "$T/empty.modulemap"; printf '{"version":0,"case-sensitive":"false","roots":[{"type":"file","name":"%s","external-contents":"%s"}]}' "$M/module.modulemap" "$T/empty.modulemap" > "$T/vfs.yaml"
  set -- -vfsoverlay "$T/vfs.yaml" -Xcc -ivfsoverlay -Xcc "$T/vfs.yaml"
fi
xcrun swiftc "$@" -O -swift-version 5 -target "$(uname -m)-apple-macos12.0" main.swift -o "$B/MacOS/studio" -framework AppKit -framework WebKit
codesign --force --sign - "$T/$NAME.app"
# 전에 만든 같은 앱만 바꾼다
if [ -e "$APP" ]; then [ "$(plutil -extract CFBundleIdentifier raw "$APP/Contents/Info.plist" 2>/dev/null)" = local.blockout.studio ] || { echo "Stopped: a different app is already at $APP (다른 앱이 있어 멈춥니다)"; exit 1; }; rm -rf "$APP"; fi
mv "$T/$NAME.app" "$APP"; rm -rf "$T"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
echo "Built (만들었습니다): $APP"
