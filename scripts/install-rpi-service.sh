#!/bin/bash
# ============================================================
#  GC-2027 自主物流底盘工作台 - 树莓派 / Linux 常驻服务与桌面快捷方式安装器
#  自动读取当前仓库真实路径，配置 systemd --user 开机自启与 Chromium --app 图标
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

echo "[1/4] 校验依赖与构建产物..."
cd "$PROJECT_DIR"
if [ ! -d "node_modules" ]; then
  npm install
fi
if [ ! -f "dist/index.html" ]; then
  npm run build
fi

echo "[2/4] 生成 systemd --user 常驻服务 ($SERVICE_FILE)..."
mkdir -p "$USER_SYSTEMD_DIR"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=GC-2027 Logistics Cart Path Workbench & WS Serial Bridge
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$PROJECT_DIR
ExecStart=$NODE_BIN $PROJECT_DIR/server/index.mjs --port 8899
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "${SERVICE_NAME}.service"

# 允许开机未登录桌面时也自动拉起用户服务（供局域网远程直连树莓派串口）
if command -v loginctl >/dev/null 2>&1; then
  loginctl enable-linger "$USER" 2>/dev/null || true
fi

echo "[3/4] 写入桌面与应用菜单快捷方式（Chromium --app 独立窗口）..."
mkdir -p "$APP_DIR"
DESKTOP_CONTENT="[Desktop Entry]
Version=1.0
Type=Application
Name=GC-2027 物流底盘工作台
Comment=2027 工创赛路径规划、物理仿真与远程串口 HUD
Exec=/bin/bash -c '\"$SCRIPT_DIR/start-rpi.sh\"'
Icon=$PROJECT_DIR/public/icon.svg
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

echo "[4/4] 检查串口权限..."
if ! id -nG "$USER" | grep -qw dialout; then
  echo "  ⚠ 当前用户不在 dialout 组，建议执行: sudo usermod -a -G dialout $USER && reboot"
fi

echo ""
echo "✅ 树莓派常驻服务与快捷方式安装完成！"
echo "   本机窗口: http://localhost:8899"
echo "   查看日志: journalctl --user -u ${SERVICE_NAME} -f"
echo "   重启服务: systemctl --user restart ${SERVICE_NAME}"
