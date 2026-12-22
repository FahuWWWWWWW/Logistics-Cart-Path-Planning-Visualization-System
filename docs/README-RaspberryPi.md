# 树莓派 / Linux 部署与局域网远程联调指南（v2.0）

## 一、v2.0 现代架构说明

v2.0 在树莓派端升级为 **「统一 Node.js 静态托管 + WebSocket 串口桥 + systemd 用户常驻服务」** 架构，彻底解决旧版“局域网远程无法访问树莓派串口”的痛点：

```text
┌────────────────────────────────────────────────────────────────┐
│                  树莓派 (Raspberry Pi OS / ARM64)               │
│                                                                │
│  ┌──────────────────────┐       ┌───────────────────────────┐  │
│  │ Chromium --app 独立窗 │◀─────▶│ Node.js 统一服务 (:8899)   │  │
│  │ (树莓派本机触摸屏)     │       │ · dist/ PWA 静态托管       │  │
│  └──────────────────────┘       │ · REST /api/serial/ports  │  │
│                                 │ · WS   /ws/serial 串口桥   │  │
│  ┌──────────────────────┐       └─────────────┬─────────────┘  │
│  │ 局域网笔记本 / 平板   │◀─── HTTP + WS ─────┘                │
│  │ http://<树莓派IP>:8899│                     │ USB-CDC        │
│  │ (自动启用远程 WS 桥)  │                     ▼                │
│  └──────────────────────┘       ┌───────────────────────────┐  │
│                                 │  STM32H7 底盘控制器        │  │
│                                 │  /dev/ttyACM0 或 ttyUSB0  │  │
│                                 └───────────────────────────┘  │
└────────────────────────────────────────────────────────────────┘
```

### 核心亮点
- **零编译兼容树莓派 ARM**：后端优先使用 `serialport` 预编译包；若环境缺失自动无感回落到 Linux 原生 `stty + /dev/tty*` 通道，不卡 C++ 编译；
- **局域网免 HTTPS 直连小车**：笔记本电脑打开 `http://<树莓派IP>:8899` 后，前端自动切换至 **远程 WS 桥** 模式，一键扫描并连接插在树莓派上的 STM32H7，支持多端同时围观 10Hz 遥测与高优先级急停；
- **低配省电模式**：画布顶部胶囊「图层 → 树莓派省电渲染」或 `Ctrl+K` 可一键关闭毛玻璃模糊与流动粒子动画，在树莓派 3B+/4B 上同样保持流畅帧率。

---

## 二、一键部署（推荐）

前置环境：Raspberry Pi OS（Bullseye / Bookworm）、Node.js 18+、Chromium。

```bash
# 1. 拉取项目
git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git
cd Logistics-Cart-Path-Planning-Visualization-System

# 2. 赋予脚本执行权限并一键部署
chmod +x scripts/*.sh
./scripts/deploy-rpi.sh
```

`deploy-rpi.sh` 会自动完成：
1. 安装依赖（`npm install`，已移除 Electron 依赖，秒装轻量）与生产构建（`npm run build`）；
2. 自动按当前真实目录写入 `systemd --user` 常驻服务（`gc-path-workbench.service`）并启用 `loginctl enable-linger` 实现开机无登录自启；
3. 自动在桌面与应用菜单生成 **「GC-2027 物流底盘工作台」** 快捷方式（点击以 Chromium `--app` 无地址栏独立窗口打开）。

---

## 三、串口权限配置

如果 `/dev/ttyACM0` 或 `/dev/ttyUSB0` 提示 Permission Denied，将当前用户加入 `dialout` 组后重启即可：

```bash
sudo usermod -a -G dialout $USER
sudo reboot
```

---

## 四、常用运维命令

```bash
# 打开树莓派本机独立窗口（若后台服务未运行会自动拉起）
./scripts/start-rpi.sh

# 停止后台服务
./scripts/stop-rpi.sh

# 查看服务健康状态、当前串口桥驱动与连接情况
./scripts/deploy-rpi.sh status

# 实时查看 systemd 服务日志
journalctl --user -u gc-path-workbench -f

# 代码更新后重新构建并重启服务
git pull && npm run build && systemctl --user restart gc-path-workbench
```
