#!/bin/bash
# ============================================================
#  GC-2027 自主物流底盘工作台 - 树莓派 / Linux 常驻服务与 Kiosk 自启安装器
#  用法示例：
#    ./scripts/install-rpi-service.sh                          # 仅安装后端服务与桌面图标
#    ./scripts/install-rpi-service.sh --kiosk                  # 额外配置 7 寸屏开机全屏 ?mode=pi 自启 + 禁息屏
#    ./scripts/install-rpi-service.sh --kiosk --mcu-baud 115200 --qr-baud 9600
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
NODE_BIN="$(command -v node)"
SERVICE_NAME="gc-path-workbench"
USER_SYSTEMD_DIR="$HOME/.config/systemd/user"
SERVICE_FILE="$USER_SYSTEMD_DIR/${SERVICE_NAME}.service"
DESKTOP_DIR="${XDG_DESKTOP_DIR:-$HOME/Desktop}"
APP_DIR="$HOME/.local/share/applications"
AUTOSTART_DIR="$HOME/.config/autostart"

ENABLE_KIOSK=0
MCU_PORT=""
MCU_BAUD="921600"
QR_PORT=""
QR_BAUD="9600"

while [ $# -gt 0 ]; do
  case "$1" in
    --kiosk) ENABLE_KIOSK=1; shift ;;
    --mcu-port) MCU_PORT="$2"; shift 2 ;;
    --mcu-baud) MCU_BAUD="$2"; shift 2 ;;
    --qr-port) QR_PORT="$2"; shift 2 ;;
    --qr-baud) QR_BAUD="$2"; shift 2 ;;
    *) echo "忽略未知参数: $1"; shift ;;
  esac
done

# 若未显式传参但已通过 setup-rpi-udev.sh 绑定了固定别名，则自动启用开机自连
if [ -z "$MCU_PORT" ] && [ -e "/dev/gc_mcu" ]; then
  MCU_PORT="/dev/gc_mcu"
fi
if [ -z "$QR_PORT" ] && [ -e "/dev/gc_qr" ]; then
  QR_PORT="/dev/gc_qr"
fi

echo "[1/5] 校验依赖与构建产物..."
cd "$PROJECT_DIR"
if [ ! -d "node_modules" ]; then
  npm install
fi
if [ ! -f "dist/index.html" ]; then
  npm run build
fi

EXTRA_ARGS=""
if [ -n "$MCU_PORT" ]; then
  EXTRA_ARGS+=" --mcu-port $MCU_PORT --mcu-baud $MCU_BAUD"
fi
if [ -n "$QR_PORT" ]; then
  EXTRA_ARGS+=" --qr-port $QR_PORT --qr-baud $QR_BAUD"
fi

echo "[2/5] 生成 systemd --user 常驻服务 ($SERVICE_FILE)..."
mkdir -p "$USER_SYSTEMD_DIR"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=GC-2027 Logistics Cart Path Workbench & Dual Serial Bridge (H7 + QR)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$PROJECT_DIR
ExecStart=$NODE_BIN $PROJECT_DIR/server/index.mjs --port 8899$EXTRA_ARGS
Restart=always
RestartSec=2
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "${SERVICE_NAME}.service"

if command -v loginctl >/dev/null 2>&1; then
  loginctl enable-linger "$USER" 2>/dev/null || true
fi

echo "[3/5] 写入桌面与应用菜单快捷方式..."
mkdir -p "$APP_DIR"
ICON_FILE="$PROJECT_DIR/public/icon-512.png"
if [ ! -f "$ICON_FILE" ]; then
  ICON_FILE="$PROJECT_DIR/public/app-icon.png"
fi
DESKTOP_CONTENT="[Desktop Entry]
Version=1.0
Type=Application
Name=GC-2027 物流底盘工作台
Comment=2027 工创赛路径规划、物理仿真与双串口 HUD
Exec=/bin/bash \"$SCRIPT_DIR/start-rpi.sh\"
Icon=$ICON_FILE
Terminal=false
Categories=Development;Engineering;
StartupNotify=true
"
printf "%s" "$DESKTOP_CONTENT" > "$APP_DIR/${SERVICE_NAME}.desktop"
chmod +x "$APP_DIR/${SERVICE_NAME}.desktop"

if [ -d "$DESKTOP_DIR" ]; then
  printf "%s" "$DESKTOP_CONTENT" > "$DESKTOP_DIR/GC-2027工作台.desktop"
  chmod +x "$DESKTOP_DIR/GC-2027工作台.desktop"
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" 2>/dev/null || true
fi

echo "[4/5] 配置 7 寸屏全屏 Kiosk 开机自启..."
if [ "$ENABLE_KIOSK" -eq 1 ]; then
  KIOSK_RUNNER="$SCRIPT_DIR/kiosk-rpi.sh"
  cat > "$KIOSK_RUNNER" <<'EOF'
#!/bin/bash
# 等待本地服务就绪（最多 25 秒）
for _ in $(seq 1 50); do
  if curl -fsS --max-time 1 http://127.0.0.1:8899/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

# 关闭息屏与屏保（兼容 Wayland labwc 与 X11）
if [ -n "${WAYLAND_DISPLAY:-}" ] || [ -S "/run/user/$(id -u)/wayland-0" ]; then
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"
  killall -q swayidle 2>/dev/null || true
  if command -v wlopm >/dev/null 2>&1; then
    wlopm --on \* >/dev/null 2>&1 || true
  fi
elif [ -n "${DISPLAY:-}" ] && command -v xset >/dev/null 2>&1; then
  xset s off || true
  xset -dpms || true
  xset s noblank || true
fi

BROWSER_BIN="$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)"
if [ -z "$BROWSER_BIN" ]; then
  echo "未找到 Chromium/Chrome，请执行 sudo apt install -y chromium-browser"
  exit 1
fi

CHROME_FLAGS=(
  --app="http://127.0.0.1:8899/?mode=pi"
  --start-fullscreen
  --window-size=1024,600
  --touch-events=enabled
  --disable-gpu-rasterization
  --disable-smooth-scrolling
  --disable-background-networking
  --disable-component-update
  --noerrdialogs
  --disable-infobars
  --disable-session-crashed-bubble
  --check-for-update-interval=31536000
)
if [ -n "${WAYLAND_DISPLAY:-}" ] || [ -S "/run/user/$(id -u)/wayland-0" ]; then
  CHROME_FLAGS+=(--ozone-platform=wayland)
fi

exec "$BROWSER_BIN" "${CHROME_FLAGS[@]}"
EOF
  chmod +x "$KIOSK_RUNNER"

  mkdir -p "$AUTOSTART_DIR"
  cat > "$AUTOSTART_DIR/gc2027-kiosk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=GC-2027 Pi 7寸赛场驾驶舱
Exec=$KIOSK_RUNNER
X-GNOME-Autostart-enabled=true
Terminal=false
EOF
  echo "  ✅ 已写入开机全屏 Kiosk 自启: $AUTOSTART_DIR/gc2027-kiosk.desktop"
else
  echo "  (未传 --kiosk，跳过开机全屏自启；需要车体 7 寸屏上电即亮请加 --kiosk 重跑)"
fi

echo "[5/5] 检查串口权限..."
if ! id -nG "$USER" | grep -qw dialout; then
  echo "  ⚠ 当前用户不在 dialout 组，请执行: sudo usermod -a -G dialout $USER && sudo reboot"
fi

sync
echo ""
echo "✅ 树莓派服务安装完成！"
echo "   本机 Pi 驾驶舱: http://127.0.0.1:8899/?mode=pi"
echo "   H7 开机自连   : ${MCU_PORT:-未指定（可在界面勾选「下次自连」或先运行 setup-rpi-udev.sh）} (${MCU_BAUD}bps)"
echo "   QR 开机自连   : ${QR_PORT:-未指定（可在界面勾选「下次自连」或先运行 setup-rpi-udev.sh）} (${QR_BAUD}bps)"
echo "   查看日志      : journalctl --user -u ${SERVICE_NAME} -f"
echo "   重启服务      : systemctl --user restart ${SERVICE_NAME}"
