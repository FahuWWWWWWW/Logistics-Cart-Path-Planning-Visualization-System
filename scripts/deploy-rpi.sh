#!/bin/bash
# ============================================================
#  GC-2027 自主物流底盘工作台 - 树莓派统一部署与赛场运维 CLI
#
#  常用命令：
#    ./scripts/deploy-rpi.sh bootstrap [--kiosk ...]           # 新机器一条命令全自动装机
#    ./scripts/deploy-rpi.sh update                            # git pull + 增量编译 + 重启服务
#    ./scripts/deploy-rpi.sh doctor                            # 一键健康体检（服务/串口/相机/视觉/IP）
#    ./scripts/deploy-rpi.sh logs                              # 查看上位机 systemd 实时日志
#    ./scripts/deploy-rpi.sh install-vision <脚本> [--python P] # 按需注册你的视觉脚本开机托管 (gc-vision)
#    ./scripts/deploy-rpi.sh remove-vision                     # 取消视觉脚本开机托管
#    ./scripts/deploy-rpi.sh vision-logs                       # 查看视觉服务实时日志
#    ./scripts/deploy-rpi.sh start | stop | restart | build    # 启停或重新编译
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-8899}"
VISION_PORT="${VISION_PORT:-8080}"
SERVICE_NAME="gc-path-workbench"
VISION_SERVICE_NAME="gc-vision"
USER_SYSTEMD_DIR="$HOME/.config/systemd/user"

run_doctor() {
  echo "============================================================"
  echo "  GC-2027 树莓派运行环境与全链路健康体检"
  echo "============================================================"

  # 1. systemd 服务状态
  if command -v systemctl >/dev/null 2>&1; then
    local svc_state vis_svc_state
    svc_state="$(systemctl --user is-active "${SERVICE_NAME}.service" 2>/dev/null || true)"
    echo "  [1] 上位机服务 (${SERVICE_NAME}) : ${svc_state:-未安装}"
    if [ -f "${USER_SYSTEMD_DIR}/${VISION_SERVICE_NAME}.service" ]; then
      vis_svc_state="$(systemctl --user is-active "${VISION_SERVICE_NAME}.service" 2>/dev/null || true)"
      echo "      视觉托管   (${VISION_SERVICE_NAME})     : ${vis_svc_state:-inactive}"
    else
      echo "      视觉托管   (${VISION_SERVICE_NAME})     : 未注册（按需可选：./scripts/deploy-rpi.sh install-vision <脚本>）"
    fi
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

  # 5. USB 串口与摄像头设备检查
  echo "  [5] 串口与摄像头设备检查       :"
  local found_dev=0
  for d in /dev/gc_mcu /dev/gc_qr /dev/gc_cam /dev/ttyACM* /dev/ttyUSB*; do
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

install_vision_service() {
  local script_path="${1:-}"
  if [ -z "$script_path" ]; then
    echo "用法: ./scripts/deploy-rpi.sh install-vision <视觉入口.py路径> [--python /path/to/python3] [--args \"--port 8080\"]"
    exit 1
  fi
  shift
  local py_bin extra_args=""
  py_bin="$(command -v python3 || command -v python || true)"
  while [ $# -gt 0 ]; do
    case "$1" in
      --python) py_bin="$2"; shift 2 ;;
      --args) extra_args="$2"; shift 2 ;;
      *) extra_args+=" $1"; shift ;;
    esac
  done

  if [ -z "$py_bin" ] || [ ! -x "$py_bin" ]; then
    echo "❌ 未找到可用的 python3 解释器，请通过 --python 指定路径"
    exit 1
  fi

  local abs_script work_dir
  abs_script="$(cd "$(dirname "$script_path")" && pwd)/$(basename "$script_path")"
  if [ ! -f "$abs_script" ]; then
    echo "❌ 视觉脚本不存在: $abs_script"
    exit 1
  fi
  work_dir="$(dirname "$abs_script")"

  mkdir -p "$USER_SYSTEMD_DIR"
  local svc_file="${USER_SYSTEMD_DIR}/${VISION_SERVICE_NAME}.service"
  cat > "$svc_file" <<EOF
[Unit]
Description=GC-2027 Parallel SCARA Vision Streamer & Algorithm Service
After=${SERVICE_NAME}.service network-online.target
Wants=${SERVICE_NAME}.service

[Service]
Type=simple
WorkingDirectory=${work_dir}
Environment=PYTHONUNBUFFERED=1
Environment=PYTHONPATH=${PROJECT_DIR}/integrations/vision:${work_dir}
ExecStart=${py_bin} ${abs_script}${extra_args:+ ${extra_args}}
Nice=5
Restart=always
RestartSec=1.5

[Install]
WantedBy=default.target
EOF

  systemctl --user daemon-reload
  systemctl --user enable --now "${VISION_SERVICE_NAME}.service"
  sync
  echo "✅ 视觉程序已注册为开机常驻服务 (${VISION_SERVICE_NAME}.service)"
  echo "   入口脚本 : $abs_script"
  echo "   Python   : $py_bin"
  echo "   查看日志 : ./scripts/deploy-rpi.sh vision-logs"
  echo "   取消托管 : ./scripts/deploy-rpi.sh remove-vision"
}

remove_vision_service() {
  local svc_file="${USER_SYSTEMD_DIR}/${VISION_SERVICE_NAME}.service"
  if [ -f "$svc_file" ]; then
    systemctl --user disable --now "${VISION_SERVICE_NAME}.service" 2>/dev/null || true
    rm -f "$svc_file"
    systemctl --user daemon-reload
    echo "✅ 已卸载视觉开机托管服务 (${VISION_SERVICE_NAME}.service)，上位机不受影响。"
  else
    echo "当前未注册视觉托管服务。"
  fi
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
    sync
    ;;
  update)
    cd "$PROJECT_DIR"
    echo "[1/3] 拉取最新代码..."
    git pull --ff-only
    echo "[2/3] 更新依赖并重新构建..."
    npm install
    npm run build
    sync
    echo "[3/3] 重启常驻服务..."
    if systemctl --user is-enabled "${SERVICE_NAME}.service" >/dev/null 2>&1; then
      systemctl --user restart "${SERVICE_NAME}.service"
      sleep 1
    else
      "$SCRIPT_DIR/stop-rpi.sh" || true
      "$SCRIPT_DIR/start-rpi.sh"
    fi
    sync
    run_doctor
    ;;
  doctor|status)
    run_doctor
    ;;
  logs)
    exec journalctl --user -u "${SERVICE_NAME}.service" -f -n 80
    ;;
  install-vision)
    install_vision_service "$@"
    ;;
  remove-vision)
    remove_vision_service
    ;;
  vision-logs)
    exec journalctl --user -u "${VISION_SERVICE_NAME}.service" -f -n 80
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
    sed -n '2,15p' "$0"
    ;;
esac
