#!/bin/bash
# ============================================================
#  GC-2027 树莓派固定外设别名绑定器 (/dev/gc_mcu, /dev/gc_qr, /dev/gc_cam)
#  - 串口：按 VID/PID + 物理 USB 口路径 (KERNELS) 绑定，双 CH340 重启永不互换
#  - 相机：严格限定 ATTR{index}=="0" 避开 Linux V4L2 metadata 假节点，并禁 USB 自动休眠防掉帧
# ============================================================
set -euo pipefail

RULE_FILE="/etc/udev/rules.d/99-gc2027-serial.rules"

echo "============================================================"
echo "  GC-2027 树莓派 USB 外设固定别名向导"
echo "  支持绑定: /dev/gc_mcu (H7) · /dev/gc_qr (扫码) · /dev/gc_cam (UVC相机)"
echo "============================================================"
echo ""

list_serial_devices() {
  local found=0
  for dev in /dev/ttyACM* /dev/ttyUSB*; do
    [ -e "$dev" ] || continue
    found=1
    local vid pid ser kpath prod
    vid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_VENDOR_ID=/{print $2; exit}')"
    pid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL_ID=/{print $2; exit}')"
    ser="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_SERIAL_SHORT=/{print $2; exit}')"
    prod="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL=/{print $2; exit}')"
    kpath="$(udevadm info -a -n "$dev" | awk -F'"' '/KERNELS=="[0-9]+-[0-9.]+"/{print $2; exit}')"
    printf "  %-14s | VID:PID=%s:%s | Serial=%-16s | USB口=%-12s | %s\n" \
      "$dev" "${vid:-????}" "${pid:-????}" "${ser:-<无序列号>}" "${kpath:-?}" "${prod:-Serial}"
  done
  if [ "$found" -eq 0 ]; then
    echo "  (未检测到 /dev/ttyACM* 或 /dev/ttyUSB* 设备)"
  fi
}

list_camera_devices() {
  local found=0
  for dev in /dev/video*; do
    [ -e "$dev" ] || continue
    local idx
    idx="$(cat "/sys/class/video4linux/$(basename "$dev")/index" 2>/dev/null || echo "")"
    # 仅展示真正的视频采集节点 (index == 0)，过滤 Linux V4L2 metadata 假节点
    [ "$idx" = "0" ] || continue
    local vid pid prod kpath
    vid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_VENDOR_ID=/{print $2; exit}')"
    pid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL_ID=/{print $2; exit}')"
    [ -n "$vid" ] || continue
    found=1
    prod="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL=/{print $2; exit}')"
    kpath="$(udevadm info -a -n "$dev" | awk -F'"' '/KERNELS=="[0-9]+-[0-9.]+"/{print $2; exit}')"
    printf "  %-14s | VID:PID=%s:%s | USB口=%-12s | %s\n" \
      "$dev" "${vid:-????}" "${pid:-????}" "${kpath:-?}" "${prod:-UVC Camera}"
  done
  if [ "$found" -eq 0 ]; then
    echo "  (未检测到外置 USB UVC 摄像头主采集节点)"
  fi
}

build_serial_udev_rule() {
  local dev="$1"
  local symlink="$2"
  local vid pid ser kpath
  vid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_VENDOR_ID=/{print $2; exit}')"
  pid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL_ID=/{print $2; exit}')"
  ser="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_SERIAL_SHORT=/{print $2; exit}')"
  kpath="$(udevadm info -a -n "$dev" | awk -F'"' '/KERNELS=="[0-9]+-[0-9.]+"/{print $2; exit}')"

  if [ -n "$ser" ] && [ -n "$vid" ] && [ -n "$pid" ]; then
    echo "SUBSYSTEM==\"tty\", ATTRS{idVendor}==\"$vid\", ATTRS{idProduct}==\"$pid\", ATTRS{serial}==\"$ser\", MODE=\"0666\", GROUP=\"dialout\", ENV{ID_MM_DEVICE_IGNORE}=\"1\", SYMLINK+=\"$symlink\""
  elif [ -n "$kpath" ] && [ -n "$vid" ] && [ -n "$pid" ]; then
    echo "SUBSYSTEM==\"tty\", ATTRS{idVendor}==\"$vid\", ATTRS{idProduct}==\"$pid\", KERNELS==\"$kpath\", MODE=\"0666\", GROUP=\"dialout\", ENV{ID_MM_DEVICE_IGNORE}=\"1\", SYMLINK+=\"$symlink\""
  else
    echo "SUBSYSTEM==\"tty\", ATTRS{idVendor}==\"$vid\", ATTRS{idProduct}==\"$pid\", MODE=\"0666\", GROUP=\"dialout\", ENV{ID_MM_DEVICE_IGNORE}=\"1\", SYMLINK+=\"$symlink\""
  fi
}

build_camera_udev_rules() {
  local dev="$1"
  local symlink="$2"
  local vid pid kpath
  vid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_VENDOR_ID=/{print $2; exit}')"
  pid="$(udevadm info --query=property --name="$dev" | awk -F= '/^ID_MODEL_ID=/{print $2; exit}')"
  kpath="$(udevadm info -a -n "$dev" | awk -F'"' '/KERNELS=="[0-9]+-[0-9.]+"/{print $2; exit}')"

  if [ -n "$kpath" ] && [ -n "$vid" ] && [ -n "$pid" ]; then
    echo "SUBSYSTEM==\"video4linux\", ATTR{index}==\"0\", ATTRS{idVendor}==\"$vid\", ATTRS{idProduct}==\"$pid\", KERNELS==\"$kpath\", MODE=\"0666\", GROUP=\"video\", SYMLINK+=\"$symlink\""
  else
    echo "SUBSYSTEM==\"video4linux\", ATTR{index}==\"0\", ATTRS{idVendor}==\"$vid\", ATTRS{idProduct}==\"$pid\", MODE=\"0666\", GROUP=\"video\", SYMLINK+=\"$symlink\""
  fi
  # 禁用该 USB 摄像头自动休眠，避免赛场待机后首帧卡顿或掉流
  if [ -n "$vid" ] && [ -n "$pid" ]; then
    echo "ACTION==\"add\", SUBSYSTEM==\"usb\", ATTR{idVendor}==\"$vid\", ATTR{idProduct}==\"$pid\", TEST==\"power/autosuspend\", ATTR{power/autosuspend}=\"-1\""
  fi
}

echo "当前检测到的 USB 串口设备："
list_serial_devices
echo ""
echo "当前检测到的 USB 摄像头主采集节点："
list_camera_devices
echo ""

read -rp "请输入 STM32H7 / DAPLink 当前串口路径（如 /dev/ttyACM0 或 /dev/ttyUSB0，留空跳过）: " MCU_DEV
read -rp "请输入 二维码扫码模块 当前串口路径（如 /dev/ttyUSB1，留空跳过）: " QR_DEV
read -rp "请输入 并联 SCARA 摄像头 当前设备路径（如 /dev/video0，留空跳过）: " CAM_DEV

if [ -z "$MCU_DEV" ] && [ -z "$QR_DEV" ] && [ -z "$CAM_DEV" ]; then
  echo "未选择任何设备，已退出。"
  exit 0
fi

RULES="# Auto-generated by GC-2027 setup-rpi-udev.sh\n"
if [ -n "$MCU_DEV" ]; then
  [ -e "$MCU_DEV" ] || { echo "❌ 设备不存在: $MCU_DEV"; exit 1; }
  RULES+="$(build_serial_udev_rule "$MCU_DEV" "gc_mcu")\n"
fi
if [ -n "$QR_DEV" ]; then
  [ -e "$QR_DEV" ] || { echo "❌ 设备不存在: $QR_DEV"; exit 1; }
  RULES+="$(build_serial_udev_rule "$QR_DEV" "gc_qr")\n"
fi
if [ -n "$CAM_DEV" ]; then
  [ -e "$CAM_DEV" ] || { echo "❌ 设备不存在: $CAM_DEV"; exit 1; }
  RULES+="$(build_camera_udev_rules "$CAM_DEV" "gc_cam")\n"
fi

echo ""
echo "即将写入规则文件: $RULE_FILE"
printf "%b" "$RULES"
echo ""

printf "%b" "$RULES" | sudo tee "$RULE_FILE" >/dev/null
sudo udevadm control --reload-rules
sudo udevadm trigger
sleep 1

echo "验证固定软链接："
ls -l /dev/gc_mcu /dev/gc_qr /dev/gc_cam 2>/dev/null || true
echo ""
echo "✅ 绑定完成！注意：若使用了物理 USB 口绑定，后续请固定插在刚才的 USB 物理口上。"
echo "   下一步运行：./scripts/install-rpi-service.sh --kiosk"
