#!/bin/bash
# macOS의 /bin/bash 3.2와 BSD 도구에서 동작해야 한다.
set -euo pipefail

LABEL=local.ai-news-worker
ROOT=$(cd "$(dirname "$0")/../.." && pwd -P)
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"

fail() {
  echo "설치 실패: $1" >&2
  exit 1
}

# fnm의 셸별 경로와 shims는 launchd에서 쓸 수 없어 실제 파일 경로로 바꾼다.
# Homebrew의 bin/node 링크는 업그레이드해도 남으므로 그대로 둔다.
find_node() {
  local found
  found=$(command -v node) || return 1
  case "$found" in
    */fnm_multishells/* | */shims/* | */.volta/*) "$found" -p process.execPath ;;
    *) printf '%s\n' "$found" ;;
  esac
}

xml() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

# StartInterval은 잠자는 동안 지나간 실행을 건너뛴다.
# StartCalendarInterval은 깨어난 뒤에 한 번 실행하므로 매시 0분과 30분으로 예약한다.
print_plist() {
  local node=$1
  cat <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$node")</string>
    <string>--env-file=.env</string>
    <string>--import</string>
    <string>tsx</string>
    <string>worker/src/main.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml "$ROOT")</string>
  <key>RunAtLoad</key>
  <true/>
  <key>StartCalendarInterval</key>
  <array>
    <dict>
      <key>Minute</key>
      <integer>0</integer>
    </dict>
    <dict>
      <key>Minute</key>
      <integer>30</integer>
    </dict>
  </array>
  <key>StandardOutPath</key>
  <string>$(xml "${ROOT}/worker/worker.log")</string>
  <key>StandardErrorPath</key>
  <string>$(xml "${ROOT}/worker/worker.log")</string>
</dict>
</plist>
PLIST_END
}

if [ "${1:-}" = "--print-plist" ]; then
  node_path=$(find_node) || fail "node를 찾을 수 없습니다."
  print_plist "$node_path"
  exit 0
fi

[ "$(uname -s)" = "Darwin" ] || fail "macOS에서만 쓸 수 있습니다."

node_path=$(find_node) || fail "node를 찾을 수 없습니다. Node 22.9 이상을 설치하세요."
version=$("$node_path" -p process.versions.node)
IFS=. read -r major minor _ <<<"$version"
if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 9 ]; }; then
  fail "Node 22.9 이상이 필요합니다. 지금 버전: ${version}"
fi

[ -f "${ROOT}/node_modules/tsx/package.json" ] ||
  fail "node_modules가 없습니다. ${ROOT} 에서 npm install을 먼저 실행하세요."
[ -f "${ROOT}/.env" ] ||
  fail ".env 파일이 없습니다. .env.example을 복사해 ${ROOT}/.env 를 만드세요."

# worker가 읽는 방식 그대로 해석하고, 값은 출력하지 않는다.
missing=$("$node_path" -e '
  const { readFileSync } = require("node:fs")
  const env = require("node:util").parseEnv(readFileSync(process.argv[1], "utf8"))
  const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "OLLAMA_MODEL"]
  process.stdout.write(names.filter((name) => !(env[name] || "").trim()).join(", "))
' "${ROOT}/.env")
[ -z "$missing" ] || fail ".env에 값이 비어 있습니다: ${missing}"
chmod 600 "${ROOT}/.env"

case "${ROOT}/" in
  "${HOME}/Documents/"* | "${HOME}/Desktop/"* | "${HOME}/Downloads/"* | \
    "${HOME}/Library/Mobile Documents/"* | "${HOME}/Library/CloudStorage/"*)
    echo "주의: 저장소가 macOS가 보호하는 폴더에 있어 자동 실행이 막힐 수 있습니다." >&2
    echo "      ~/dev 같은 폴더로 옮긴 뒤 다시 설치하는 것을 권합니다." >&2
    ;;
esac

mkdir -p "${HOME}/Library/LaunchAgents"
print_plist "$node_path" >"$PLIST"

launchctl bootout "gui/${UID}/${LABEL}" >/dev/null 2>&1 || true
launchctl enable "gui/${UID}/${LABEL}" || fail "launchd에서 자동 실행을 켜지 못했습니다."
# bootout 직후에는 이전 작업이 덜 내려가 bootstrap이 잠깐 실패할 수 있다.
tries=1
until launchctl bootstrap "gui/${UID}" "$PLIST"; do
  [ "$tries" -lt 5 ] || fail "launchd에 등록하지 못했습니다."
  tries=$((tries + 1))
  sleep 1
done

echo "설치했습니다. 지금 한 번 실행하고, 이후 매시 0분과 30분에 실행합니다."
echo "Node: ${node_path}"
echo "로그: ${ROOT}/worker/worker.log"
