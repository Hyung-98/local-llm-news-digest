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
echo "자동 실행을 제거했습니다. 저장소, .env, 로그는 그대로 있습니다."
