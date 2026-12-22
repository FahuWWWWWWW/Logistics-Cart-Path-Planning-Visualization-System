#!/bin/bash
# GC-2027 自主物流底盘工作台 - 树莓派统一部署工具
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-8899}"

case "${1:-deploy}" in
  build)
    cd "$PROJECT_DIR"
    npm install
    npm run build
    ;;
  start)
    "$SCRIPT_DIR/start-rpi.sh"
    ;;
  stop)
    "$SCRIPT_DIR/stop-rpi.sh"
    ;;
  autostart)
    "$SCRIPT_DIR/install-rpi-service.sh"
    ;;
  status)
    curl -fsS "http://localhost:${PORT}/api/health" && echo "" || echo "服务未运行"
    ;;
  deploy|*)
    cd "$PROJECT_DIR"
    npm install
    npm run build
    "$SCRIPT_DIR/install-rpi-service.sh"
    ;;
esac
