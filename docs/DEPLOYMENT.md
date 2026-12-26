# GC-2027 自主物流底盘工作台 · Windows PC 与 Linux（树莓派）实战部署教程

本指南覆盖 **Windows PC 调试地面站** 与 **Linux / 树莓派 7 寸车体零触控赛场驾驶舱** 的完整部署、双串口绑定与排障流程。

---

## 一、Windows PC 端部署（3 种方式任选）

### 方式 A：单文件便携版 `.exe`（最省心，适合发给队友直接拷走用）
1. 获取 `release/GC2027-Workbench-2.3.0-win-x64-portable.exe`（约 107 MB）；
2. **无需安装 Node.js 或任何运行库**，双击即可弹出无边框深色 HUD 独立桌面窗口，自动内嵌本地串口桥（默认监听 `8899` 端口）；
3. 顶部支持 `Ctrl +` / `Ctrl -` / `Ctrl 0` 或 `Ctrl + 滚轮` 全局无损缩放（`75% ~ 150%`）。

### 方式 B：绿色免安装目录 + 桌面快捷方式（推荐日常开发/主力机使用，秒开零解压）
1. 克隆仓库并安装依赖：
   ```powershell
   git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git
   cd Logistics-Cart-Path-Planning-Visualization-System
   npm install
   npm run build
   ```
2. 构建 Windows 免安装桌面端（国内网络建议配置镜像环境变量）：
   ```powershell
   $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
   $env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
   $env:CSC_IDENTITY_AUTO_DISCOVERY="false"
   npx electron-builder --win --x64 --dir
   ```
3. 一键生成带 Blackwell Aero 图标的桌面 & 开始菜单快捷方式：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\install-win-shortcut.ps1
   ```
4. 之后直接双击桌面 **「GC-2027 物流底盘工作台」** 即可秒开。

### 方式 C：开发热重载模式（改前端代码实时刷新）
```powershell
npm run dev:full
```
前端开发服务运行在 `http://localhost:3000`，后台串口桥运行在 `http://localhost:8899`。

### Windows PC 双串口实车联调步骤（STM32H7 + 二维码模块）
1. **连接 STM32H7（`01 STM32H7 通信链路`）**：
   - 选择 **「本机串口 / WS 桥」** → 点预设 **`DAPLink 921600`**（无线串口接板子 USART1）或 **`USB-CDC 115200`** → 选对应 `COM` 口点 **「连接」**；
   - 连上后自动启用 **2 秒物理断线无感重连**（按板子复位键 2 秒内自动恢复，无需重连）；需要每次开机自动连此口可勾选右侧「下次自连」。
2. **连接二维码扫码模块（`QR 二维码模块串口 (ASCII)`）**：
   - 选择扫码模块对应的独立 `COM` 口（例如 CH340），波特率默认 **`9600`**，点 **「连接扫码模块」**；
   - 默认处于 **「现场直通 H7」** 模式：扫出合法 2027 四组任务码（四组 3 位全 ∈ `1..6` 且组内不重复，如 `134+341+256+652`）后，服务端立刻自动发结构化 `TASK_CODE` JSON 给 H7（`400ms × 3` 等 `ACK`，若先扫码后连 H7 则连接后自动补发）；
   - 如只想在桌上单独测扫码枪不想打扰 H7，可临时切到 **「调试拦截」**（切入 Pi 端侧模式会自动强制切回直通，防止比赛漏切）。

---

## 二、Linux / 树莓派实车部署（7 寸屏上电 15 秒零触控自启）

> 适用环境：Raspberry Pi 4B / 5（Raspberry Pi OS Bookworm / Ubuntu 22.04+，ARM64 或 x86_64 Linux 通用）。

### 推荐方式：一条命令全自动装机（推荐新刷系统的树莓派）

```bash
git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git ~/gc2027-workbench
cd ~/gc2027-workbench
chmod +x scripts/*.sh

# 一键完成：Node 20 安装 + dialout/video 权限 + 防 OOM 编译 + 双串口 udev 绑定 + systemd 常驻 + 7寸屏全屏 Kiosk + 健康体检
# 若 H7 走 USB-CDC 直连请将 --mcu-baud 921600 改为 --mcu-baud 115200
./scripts/rpi-bootstrap.sh --kiosk --mcu-baud 921600 --qr-baud 9600
```

> 装完以后日常运维只需这几条命令：
> - **一键拉最新代码并重启**：`./scripts/deploy-rpi.sh update`
> - **一键体检（服务 / H7 串口 / QR 串口 / `/dev/gc_cam` / 视觉 `:8080` / 局域网 IP）**：`./scripts/deploy-rpi.sh doctor`
> - **实时查看上位机日志**：`./scripts/deploy-rpi.sh logs`
> - **（按需可选）把你写好的视觉主程序注册为开机常驻服务**：`./scripts/deploy-rpi.sh install-vision /path/to/your_vision.py`（查看日志 `vision-logs` / 卸载 `remove-vision`）

### 接入自研 Python OpenCV 视觉串流 & 并联 SCARA 实战工具箱

仓库已内置零 Web 框架依赖的单文件串流 SDK（[integrations/vision/gc_vision_streamer.py](../integrations/vision/gc_vision_streamer.py)）与 5 大可插拔算法工具箱（[integrations/vision/gc_scara_toolkit.py](../integrations/vision/gc_scara_toolkit.py)），支持任意自研 OpenCV 视觉程序 3 行推流到 7 寸屏与远程 PC，并通过本机 `:8899` 串口桥与上位机无冲突共用同一根 STM32H7 串口线。

- 串流接入与单线共享串口教程：**[docs/VISION_STREAMING.md](VISION_STREAMING.md)**
- 并联 SCARA 光学/ISP 锁参/6 色防坑/转盘提前量/三环 `Δθ` 手册：**[docs/SCARA_VISION_PLAYBOOK.md](SCARA_VISION_PLAYBOOK.md)**

### 手动分步部署参考（需要自定义单步时使用）

#### 第 1 步：准备基础环境与串口权限
```bash
# 1. 安装 Node.js 20 LTS（如尚未安装）
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs git curl chromium-browser

# 2. 加入 dialout 串口用户组（首次配置需重启一次生效）
sudo usermod -a -G dialout "$USER"

# 3. 拉取代码并构建
git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git ~/gc2027-workbench
cd ~/gc2027-workbench
npm install
npm run build
chmod +x scripts/*.sh
```

### 第 2 步：固定双 USB 串口别名（防止重启后 `ttyUSB0` / `ttyUSB1` 互换）
插好 **STM32H7（USB-CDC 或 DAPLink）** 与 **二维码扫码模块**，执行交互式绑定脚本：
```bash
cd ~/gc2027-workbench
./scripts/setup-rpi-udev.sh
```
按提示分别输入当前看到的两个设备路径（脚本会自动读取 USB VID/PID 与物理 USB 拓扑口 `KERNELS`，**即使插两个同型号 CH340 也能永久区分**），生成永久固定别名：
- `/dev/gc_mcu` → STM32H7 底盘通信口
- `/dev/gc_qr` → 二维码模块纯 ASCII 9600 口

验证结果：
```bash
ls -l /dev/gc_mcu /dev/gc_qr
```

### 第 3 步：一键安装开机常驻服务 + 7 寸屏全屏 Kiosk 自启
```bash
cd ~/gc2027-workbench
# 默认 MCU 波特率 921600 (DAPLink USART1)、QR 9600；若 H7 走 USB-CDC 可改为 --mcu-baud 115200
./scripts/install-rpi-service.sh --kiosk --mcu-baud 921600 --qr-baud 9600
```
该脚本自动完成：
1. 注册 `systemd --user` 后台服务 `gc-path-workbench.service`，并启用 `loginctl enable-linger`（即使未进桌面也能在局域网供笔记本远程连接）；
2. 自动向后端注入 `--mcu-port /dev/gc_mcu --qr-port /dev/gc_qr`，做到**上电自动连接双串口 + 物理拔插/复位 2 秒无感自愈**；
3. 写入 `~/.config/autostart/gc2027-kiosk.desktop` 与 `scripts/kiosk-rpi.sh`，开机自动禁用屏保息屏并以 Chromium 全屏打开 `http://127.0.0.1:8899/?mode=pi`（上层 `≥16×16mm` 裁判巨字任务码 + 下层左地图右并联 SCARA 视觉流）。

### 第 4 步：赛场笔记本远程无线调车（零线束）
树莓派与笔记本连入同一 Wi-Fi / 热点后：
1. 在笔记本浏览器或 Electron 桌面端访问：`http://<树莓派IP>:8899/?mode=pc`；
2. 进入「实车联调 → Pi 远程 WS 桥」即可**多端并发围观**树莓派上的 H7 10Hz 遥测、拉取黑匣子、反推工位补偿、5 秒固化 W25Q64 Flash 与远程触发急停，完全不打断 7 寸车体屏显示。

---

## 三、常用运维与排障速查

| 现象 | 排查与解决方法 |
| :--- | :--- |
| Windows 点「连接扫码模块」报 `Unexpected token '<'` | 后台残留了旧版 `node server/index.mjs` 占用 `8899` 端口。执行 `netstat -ano \| findstr :8899` 找到旧 PID 并 `taskkill /PID <pid> /F` 后重开桌面端即可。 |
| 树莓派提示 `Permission denied` 打不开串口 | 确认已执行 `sudo usermod -a -G dialout $USER` 并**重启树莓派**，或检查 `ls -l /dev/gc_mcu` 权限。 |
| 树莓派重启后 `/dev/gc_mcu` 未出现 | 确认插在运行 `setup-rpi-udev.sh` 时的同一个物理 USB 口；也可重跑 `./scripts/setup-rpi-udev.sh` 刷新规则。 |
| 树莓派视觉画面显示 `视觉流等待连接` | 启动树莓派上的视觉串流服务（默认端口 `:8080`，可用 `python3 integrations/vision/demo_opencv_streamer.py --mock` 10 秒验通），详见 [docs/VISION_STREAMING.md](VISION_STREAMING.md)。 |
| 视觉 Python 与上位机同时连 H7 报串口冲突/残包 | 切勿双进程同时 `open("/dev/gc_mcu")`；让 Node 串口桥独占物理口，视觉脚本改用 `gc_vision_streamer.py` 内置的 `H7BridgeClient` 走 `:8899` 共享收发。 |
| 查看树莓派后端实时运行日志 | `./scripts/deploy-rpi.sh logs`（或 `journalctl --user -u gc-path-workbench -f`） |
| 一键体检全部链路状态 | `./scripts/deploy-rpi.sh doctor` |
| 一键更新代码并重启服务 | `./scripts/deploy-rpi.sh update` |
| 临时手动推送测试任务码（无扫码枪联调） | `curl -X POST http://127.0.0.1:8899/api/qr/push -H "Content-Type: application/json" -d '{"code":"134+341+256+652"}'` |
