#!/bin/bash
# ============================================================
#  GC-2027 自主物流底盘工作台 - 树莓派统一部署与赛场运维 CLI
#
#  常用命令：
#    ./scripts/deploy-rpi.sh bootstrap [--kiosk ...]  # 新机器一条命令全自动装机
#    ./scripts/deploy-rpi.sh update                   # git pull + 增量编译 + 重启服务
#    ./scripts/deploy-rpi.sh doctor                   # 一键健康体检（服务/串口/视觉/IP）
#    ./scripts/deploy-rpi.sh logs                     # 查看 systemd 实时日志
#    ./scripts/deploy-rpi.sh start | stop | restart   # 启停服务
#    ./scripts/deploy-rpi.sh build                    # 仅安装依赖并编译前端
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-8899}"
VISION_PORT="${VISION_PORT:-8080}"
SERVICE_NAME="gc-path-workbench"

run_doctor() {
  echo "============================================================"
  echo "  GC-2027 树莓派运行环境与全链路健康体检"
  echo "============================================================"

  # 1. systemd 服务状态
  if command -v systemctl >/dev/null 2>&1; then
    local svc_state
    svc_state="$(systemctl --user is-active "${SERVICE_NAME}.service" 2>/dev/null || true)"
    echo "  [1] 常驻服务 (${SERVICE_NAME}) : ${svc_state:-未安装}"
  fi

  # 2. 上位机后端 + H7 串口桥
  local health_json
  if health_json="$(curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)"; then
    echo "  [2] 上位机后端 (:${PORT})        : ✅ 在线"
    echo "      ↳ $health_json"
  else
    echo "  [2] 上位机后端 (:${PORT})        : ❌ 未响应（请执行 ./scripts/deploy-rpi.sh start 或查看 logs）"
  fi

  # 3. 独立二维码扫码口状态
  local qr_json
  if qr_json="$(curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/qr/status" 2>/dev/null)"; then
    echo "  [3] 二维码串口桥               : ✅ 接口正常"
    echo "      ↳ $qr_json"
  else
    echo "  [3] 二维码串口桥               : ⚠ 未响应"
  fi

  # 4. 视觉串流服务探活
  local vis_json
  if vis_json="$(curl -fsS --max-time 2 "http://127.0.0.1:${VISION_PORT}/api/vision/health" 2>/dev/null)"; then
    echo "  [4] 视觉串流服务 (:${VISION_PORT})      : ✅ 在线"
    echo "      ↳ $vis_json"
  else
    echo "  [4] 视觉串流服务 (:${VISION_PORT})      : ⚠ 未启动（自研视觉脚本未运行时属正常，详见 docs/VISION_STREAMING.md）"
  fi

  # 5. USB 串口设备与固定别名检查
  echo "  [5] 串口设备检查               :"
  local found_dev=0
  for d in /dev/gc_mcu /dev/gc_qr /dev/ttyACM* /dev/ttyUSB*; do
    [ -e "$d" ] || continue
    found_dev=1
    echo "      ↳ $(ls -l "$d")"
  done
  if [ "$found_dev" -eq 0 ]; then
    echo "      ↳ (当前未检测到 /dev/gc_*、/dev/ttyACM* 或 /dev/ttyUSB*)"
  fi

  # 6. 权限组检查
  local grps
  grps="$(id -nG "$USER" 2>/dev/null || true)"
  echo "  [6] 用户权限组 ($USER)        : dialout=$(echo "$grps" | grep -qw dialout && echo '✅' || echo '❌')  video=$(echo "$grps" | grep -qw video && echo '✅' || echo '❌')"

  # 7. 局域网访问地址
  echo "  [7] 局域网与本机访问地址       :"
  echo "      ↳ Pi 7 寸驾驶舱 : http://127.0.0.1:${PORT}/?mode=pi"
  if command -v hostname >/dev/null 2>&1; then
    for ip in $(hostname -I 2>/dev/null); do
      [[ "$ip" == *:* ]] && continue
      echo "      ↳ PC 远程调试端 : http://${ip}:${PORT}/?mode=pc"
    done
  fi
  echo "============================================================"
}

CMD="${1:-help}"
shift || true

case "$CMD" in
  bootstrap)
    exec "$SCRIPT_DIR/rpi-bootstrap.sh" "$@"
    ;;
  build)
    cd "$PROJECT_DIR"
    npm install
    npm run build
    ;;
  update)
    cd "$PROJECT_DIR"
    echo "[1/3] 拉取最新代码..."
    git pull --ff-only
    echo "[2/3] 更新依赖并重新构建..."
    npm install
    npm run build
    echo "[3/3] 重启常驻服务..."
    if systemctl --user is-enabled "${SERVICE_NAME}.service" >/dev/null 2>&1; then
      systemctl --user restart "${SERVICE_NAME}.service"
      sleep 1
    else
      "$SCRIPT_DIR/stop-rpi.sh" || true
      "$SCRIPT_DIR/start-rpi.sh"
    fi
    run_doctor
    ;;
  doctor|status)
    run_doctor
    ;;
  logs)
    exec journalctl --user -u "${SERVICE_NAME}.service" -f -n 80
    ;;
  start)
    if systemctl --user is-enabled "${SERVICE_NAME}.service" >/dev/null 2>&1; then
      systemctl --user start "${SERVICE_NAME}.service"
    else
      "$SCRIPT_DIR/start-rpi.sh"
    fi
    ;;
  stop)
    if systemctl --user is-active "${SERVICE_NAME}.service" >/dev/null 2>&1; then
      systemctl --user stop "${SERVICE_NAME}.service"
    else
      "$SCRIPT_DIR/stop-rpi.sh"
    fi
    ;;
  restart)
    if systemctl --user is-enabled "${SERVICE_NAME}.service" >/dev/null 2>&1; then
      systemctl --user restart "${SERVICE_NAME}.service"
    else
      "$SCRIPT_DIR/stop-rpi.sh" || true
      "$SCRIPT_DIR/start-rpi.sh"
    fi
    ;;
  autostart)
    exec "$SCRIPT_DIR/install-rpi-service.sh" "$@"
    ;;
  deploy)
    exec "$SCRIPT_DIR/rpi-bootstrap.sh" "$@"
    ;;
  help|*)
    sed -n '2,13p' "$0"
    ;;
esac
