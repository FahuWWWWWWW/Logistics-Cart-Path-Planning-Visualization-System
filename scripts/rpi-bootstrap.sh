#!/bin/bash
# ============================================================
#  GC-2027 自主物流底盘工作台 - 树莓派 / Linux 一键全自动装机脚本
#
#  功能：
#    1. 检查并自动安装 Node.js 20 LTS、git、curl（以及 --kiosk 所需的 Chromium）
#    2. 自动配置串口 (dialout) 与摄像头 (video) 用户组权限
#    3. 按物理内存自动配置防 OOM 参数执行 npm install + npm run build
#    4. 交互式引导绑定固定双串口别名 (/dev/gc_mcu & /dev/gc_qr)
#    5. 注册 systemd --user 常驻服务（可选 7 寸屏全屏 Kiosk 自启 + 禁息屏）
#    6. 执行部署后健康体检并输出本机/局域网访问地址
#
#  用法示例：
#    ./scripts/rpi-bootstrap.sh --kiosk --mcu-baud 921600 --qr-baud 9600
#    ./scripts/rpi-bootstrap.sh --kiosk --mcu-baud 115200 --skip-udev --yes
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ENABLE_KIOSK=0
SKIP_UDEV=0
AUTO_YES=0
MCU_PORT=""
MCU_BAUD="921600"
QR_PORT=""
QR_BAUD="9600"
PORT="${PORT:-8899}"

while [ $# -gt 0 ]; do
  case "$1" in
    --kiosk) ENABLE_KIOSK=1; shift ;;
    --skip-udev) SKIP_UDEV=1; shift ;;
    -y|--yes) AUTO_YES=1; shift ;;
    --mcu-port) MCU_PORT="$2"; shift 2 ;;
    --mcu-baud) MCU_BAUD="$2"; shift 2 ;;
    --qr-port) QR_PORT="$2"; shift 2 ;;
    --qr-baud) QR_BAUD="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    *)
      echo "⚠ 忽略未知参数: $1"
      shift
      ;;
  esac
done

echo "============================================================"
echo "  GC-2027 树莓派 / Linux 一键全自动部署向导"
echo "  项目目录: $PROJECT_DIR"
echo "  架构信息: $(uname -m) · $(uname -s)"
echo "============================================================"
echo ""

# [1/6] 检查并安装基础依赖与 Node.js 20 LTS
echo "[1/6] 检查基础环境与 Node.js (>=20)..."
NEED_APT_UPDATE=0
MISSING_PKGS=()
for cmd in git curl; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    MISSING_PKGS+=("$cmd")
  fi
done
if [ "$ENABLE_KIOSK" -eq 1 ]; then
  if ! command -v chromium-browser >/dev/null 2>&1 && ! command -v chromium >/dev/null 2>&1 && ! command -v google-chrome >/dev/null 2>&1; then
    MISSING_PKGS+=(chromium-browser)
  fi
fi

if [ "${#MISSING_PKGS[@]}" -gt 0 ]; then
  echo "  → 安装缺失基础包: ${MISSING_PKGS[*]}"
  sudo apt-get update
  NEED_APT_UPDATE=1
  sudo apt-get install -y "${MISSING_PKGS[@]}" || {
    # Raspberry Pi OS Bookworm/Trixie 部分源包名为 chromium
    FIXED_PKGS=("${MISSING_PKGS[@]/chromium-browser/chromium}")
    sudo apt-get install -y "${FIXED_PKGS[@]}"
  }
fi

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi

if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "  → 当前 Node.js 版本不足 (v${NODE_MAJOR})，正在安装 Node.js 20 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "  ✅ Node.js $(node -v) / npm $(npm -v)"

# [2/6] 配置串口与摄像头用户组权限
echo ""
echo "[2/6] 配置串口 (dialout) 与摄像头 (video) 用户组权限..."
GROUPS_CHANGED=0
for grp in dialout video; do
  if getent group "$grp" >/dev/null 2>&1 && ! id -nG "$USER" | grep -qw "$grp"; then
    sudo usermod -a -G "$grp" "$USER"
    echo "  → 已将 $USER 加入 $grp 组"
    GROUPS_CHANGED=1
  fi
done
if [ "$GROUPS_CHANGED" -eq 0 ]; then
  echo "  ✅ 用户 $USER 已拥有 dialout / video 权限"
else
  echo "  ⚠ 用户组权限变更将在下次重启树莓派后完全生效"
fi

# [3/6] 赋予脚本执行权限 + 防 OOM 构建前端与串口依赖
echo ""
echo "[3/6] 安装依赖并编译生产产物（自动适配树莓派内存防 OOM）..."
cd "$PROJECT_DIR"
chmod +x "$SCRIPT_DIR"/*.sh

TOTAL_MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 2048)"
if [ "$TOTAL_MEM_MB" -le 2048 ]; then
  export NODE_OPTIONS="--max-old-space-size=1024"
  echo "  → 检测到内存 ${TOTAL_MEM_MB}MB，已启用 NODE_OPTIONS=$NODE_OPTIONS"
fi

npm install
npm run build
echo "  ✅ 依赖安装与 dist/ 编译完成"

# [4/6] 可选交互式绑定固定双串口别名 (/dev/gc_mcu & /dev/gc_qr)
echo ""
echo "[4/6] 固定双 USB 串口别名 (/dev/gc_mcu & /dev/gc_qr)..."
if [ "$SKIP_UDEV" -eq 1 ]; then
  echo "  (已传 --skip-udev，跳过串口别名绑定)"
elif [ -e "/dev/gc_mcu" ] || [ -e "/dev/gc_qr" ]; then
  echo "  ✅ 已检测到现有固定别名：$(ls -1 /dev/gc_* 2>/dev/null | tr '\n' ' ')"
  if [ "$AUTO_YES" -eq 0 ]; then
    read -rp "  是否需要重新绑定 udev 规则? [y/N]: " REBIND
    if [[ "${REBIND:-N}" =~ ^[Yy]$ ]]; then
      "$SCRIPT_DIR/setup-rpi-udev.sh"
    fi
  fi
elif [ "$AUTO_YES" -eq 0 ]; then
  read -rp "  现在是否已插好 STM32H7 / 扫码模块，立即运行 udev 固定别名向导? [Y/n]: " RUN_UDEV
  if [[ ! "${RUN_UDEV:-Y}" =~ ^[Nn]$ ]]; then
    "$SCRIPT_DIR/setup-rpi-udev.sh" || echo "  ⚠ udev 绑定已跳过，稍后可随时运行 ./scripts/setup-rpi-udev.sh"
  fi
else
  echo "  (--yes 模式且未发现 /dev/gc_*，跳过交互式 udev 绑定；插好硬件后运行 ./scripts/setup-rpi-udev.sh)"
fi

# [5/6] 安装 systemd --user 常驻服务 + 可选 7 寸屏 Kiosk 全屏自启
echo ""
echo "[5/6] 注册开机常驻服务与 7 寸屏 Kiosk..."
INSTALL_ARGS=(--mcu-baud "$MCU_BAUD" --qr-baud "$QR_BAUD")
if [ "$ENABLE_KIOSK" -eq 1 ]; then
  INSTALL_ARGS+=(--kiosk)
fi
if [ -n "$MCU_PORT" ]; then
  INSTALL_ARGS+=(--mcu-port "$MCU_PORT")
fi
if [ -n "$QR_PORT" ]; then
  INSTALL_ARGS+=(--qr-port "$QR_PORT")
fi
"$SCRIPT_DIR/install-rpi-service.sh" "${INSTALL_ARGS[@]}"

# [6/6] 部署后健康体检
echo ""
echo "[6/6] 运行部署健康体检..."
sleep 1.5
PORT="$PORT" "$SCRIPT_DIR/deploy-rpi.sh" doctor || true

echo ""
echo "============================================================"
echo "  🎉 GC-2027 树莓派部署完成！"
if [ "$GROUPS_CHANGED" -eq 1 ]; then
  echo "  ⚠ 提示：因首次加入 dialout/video 组，建议立即执行 sudo reboot 使权限与 Kiosk 生效。"
fi
echo "  常用运维："
echo "    一键更新拉代码 : ./scripts/deploy-rpi.sh update"
echo "    一键状态体检   : ./scripts/deploy-rpi.sh doctor"
echo "    查看实时日志   : ./scripts/deploy-rpi.sh logs"
echo "    视觉串流手册   : docs/VISION_STREAMING.md"
echo "============================================================"
