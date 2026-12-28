#!/bin/bash
set -euo pipefail

LABEL=local.ai-news-worker
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "제거 실패: macOS에서만 쓸 수 있습니다." >&2
  exit 1
fi

launchctl bootout "gui/${UID}/${LABEL}" >/dev/null 2>&1 || true
rm -f "$PLIST"
# bootout 직후에는 작업이 덜 내려가 잠깐 남아 있을 수 있다.
tries=1
while launchctl print "gui/${UID}/${LABEL}" >/dev/null 2>&1; do
  if [ "$tries" -ge 5 ]; then
    echo "제거 실패: 자동 실행이 아직 launchd에 남아 있습니다. 잠시 뒤 다시 실행하세요." >&2
    echo "예약 파일은 지웠으므로 다시 로그인하면 실행되지 않습니다." >&2
    exit 1
  fi
  tries=$((tries + 1))
  sleep 1
done
echo "자동 실행을 제거했습니다. 저장소, .env, 로그는 그대로 있습니다."
