#!/bin/bash
# GC-2027 自主物流底盘工作台 - 树莓派一键启动（支持服务自恢复 + Chromium --app 独立窗口）
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-8899}"
URL="http://127.0.0.1:${PORT}"

# 若后台服务未运行则先清理 failed 计数再自动拉起
if ! curl -fsS --max-time 1 "${URL}/api/health" >/dev/null 2>&1; then
  if command -v systemctl >/dev/null 2>&1 && systemctl --user list-unit-files gc-path-workbench.service >/dev/null 2>&1; then
    systemctl --user reset-failed gc-path-workbench.service >/dev/null 2>&1 || true
    systemctl --user start gc-path-workbench.service >/dev/null 2>&1 || true
  fi
  for _ in $(seq 1 12); do
    curl -fsS --max-time 1 "${URL}/api/health" >/dev/null 2>&1 && break
    sleep 0.3
  done
  # 若 systemd 仍未拉起，降级直启 Node 后端确保点击图标必能打开页面
  if ! curl -fsS --max-time 1 "${URL}/api/health" >/dev/null 2>&1; then
    NODE_BIN="$(command -v node || echo /usr/local/bin/node)"
    nohup "$NODE_BIN" "$PROJECT_DIR/server/index.mjs" --port "$PORT" > "$PROJECT_DIR/server.log" 2>&1 &
    for _ in $(seq 1 15); do
      curl -fsS --max-time 1 "${URL}/api/health" >/dev/null 2>&1 && break
      sleep 0.3
    done
  fi
fi

if command -v chromium-browser >/dev/null 2>&1; then
  nohup chromium-browser --app="$URL" --window-size=1280,800 >/dev/null 2>&1 &
elif command -v chromium >/dev/null 2>&1; then
  nohup chromium --app="$URL" --window-size=1280,800 >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  nohup xdg-open "$URL" >/dev/null 2>&1 &
else
  echo "服务已就绪: $URL"
fi
