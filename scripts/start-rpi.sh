#!/bin/bash
# GC-2027 自主物流底盘工作台 - 树莓派一键启动（支持服务检测 + Chromium --app 独立窗口）
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-8899}"
URL="http://localhost:${PORT}"

# 若后台服务未运行则自动拉起
if ! curl -fsS "${URL}/api/health" >/dev/null 2>&1; then
  if systemctl --user is-enabled gc-path-workbench.service >/dev/null 2>&1; then
    systemctl --user start gc-path-workbench.service
  else
    nohup node "$PROJECT_DIR/server/index.mjs" --port "$PORT" > "$PROJECT_DIR/server.log" 2>&1 &
  fi
  for _ in $(seq 1 20); do
    curl -fsS "${URL}/api/health" >/dev/null 2>&1 && break
    sleep 0.3
  done
fi

if command -v chromium-browser >/dev/null 2>&1; then
  chromium-browser --app="$URL" --window-size=1280,800 >/dev/null 2>&1 &
elif command -v chromium >/dev/null 2>&1; then
  chromium --app="$URL" --window-size=1280,800 >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL" >/dev/null 2>&1 &
else
  echo "服务已就绪: $URL"
fi
