# GC-2027 自主物流底盘 · 路径规划、物理仿真与遥测 HUD 工作台

> **2027 年中国大学生工程实践与创新能力大赛「智能+」命题物流小车上位机工作台（v2.0）**  
> 集 **9 节点拓扑 Floyd-Warshall + 48×48 膨胀栅格 A\*** 双规划引擎、**1:1 对齐 STM32H7 固件物理轨迹与原地 S 曲线转身仿真**、**300×300mm 旋转 OBB 精确碰撞校验**、**一键导出固件 `chassis_preset_route.h`** 与 **本机 USB / 局域网 WebSocket 远程串口桥联调** 于一体的现代工程工作台。

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3-38bdf8)](https://tailwindcss.com/)
[![PWA Ready](https://img.shields.io/badge/PWA-Installable-ffd01f)](#快速启动与打开方式)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981)](LICENSE)

---

## 核心特性

| 模块 | 能力说明 |
| :--- | :--- |
| **Endfield × SpaceX × Apple 胶囊 HUD** | 深邃碳黑遥测主舞台 + 终末地工业战术黄 `#ffd01f` + Apple 顺滑磨砂浮岛 + 精密图纸浅色模式，内置树莓派省电去模糊渲染开关 |
| **浮岛交互画布 & 实时姿态罗盘** | 左侧竖排图标工具坞、顶部速度档位与图层胶囊、右下角 SVG 航空姿态罗盘 HUD、选中轨迹流动光粒脉冲、300×300mm 车体四轮麦轮转速矢量箭头 |
| **1:1 对齐 STM32H7 实车运动算法** | 统一物理右手世界坐标系（`2.40×2.40m`，左下 `(0,0)`，`+X` 右，`+Y` 上，`+Yaw` CCW）；支持二阶贝塞尔圆角、2cm 弧长重采样、加减速分离（`0.88 / 0.72 m/s²`）、**窄安全窗中心定点原地 C1 S 曲线转身（分支 A）** 与 **宽区连续边走边转（分支 B）** |
| **交互式物理波形剖析条** | 高分屏纯 SVG 同步叠加线速度 `V(t)`、角速度 `\|ω(t)\|` 与分支 A 原地转身区间，拖动波形任意位置即可实时 Seek |
| **双模式串口联调（含局域网远程连车）** | 支持 **本机 USB (Web Serial API)** 与 **远程 WS 串口桥 (`/ws/serial`)** 一键切换；局域网内任意电脑/平板打开树莓派或主机 IP 即可免 HTTPS 直连小车串口，支持多端同时围观 10Hz `TELEMETRY` 与最高优先级 `EMERGENCY_STOP` |
| **固件字节级导出 & 工程配置** | 一键导出可直接覆盖固件 `Task/Chassis_Motion/chassis_preset_route.h` 的 C99 头文件，以及可导入/导出的 `route_config.json`；导出/下发前自动执行 300×300mm 旋转 SAT 碰撞净空校验 |
| **命令面板与全屏比赛监控模式** | `Ctrl+K` 全站模糊命令面板 + 专业快捷键；一键进入**全屏比赛监控 HUD 模式（`F`）**，大号呈现电压、任务码、计分与实时轨迹 |

---

## 快速启动与打开方式

> 前置要求：**Node.js >= 18**（建议 20 / 24 LTS），浏览器推荐 **Edge / Chrome / Chromium**。

### 方式 1：独立应用窗口一键启动（推荐日常使用）

```bash
git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git
cd Logistics-Cart-Path-Planning-Visualization-System
npm install
npm run app
```

- 若尚无 `dist/` 构建产物，会自动执行 `npm run build`；
- 自动启动本地全栈服务与 WebSocket 串口桥（默认端口 `8899`，占用自动递增），并调用本机 **Edge / Chrome / Chromium** 以无地址栏的 `--app` 原生独立窗口打开；
- 终端会同步打印**本机地址**与**局域网 IP 地址**（如 `http://192.168.x.x:8899`），同局域网内其他电脑/平板直接用浏览器访问该地址即可自动启用远程 WS 串口桥。

### 方式 2：Windows 桌面一键图标（无黑框）

在 `path-planning` 目录下右键或于 PowerShell 运行一次：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-win-shortcut.ps1
```

将在桌面生成 **「GC-2027 物流底盘工作台」** 快捷方式，双击即可静默拉起服务并以独立应用窗口打开。

### 方式 3：安装为浏览器 PWA 桌面应用

运行 `npm start` 后在 Chrome / Edge 中打开 `http://localhost:8899`，点击地址栏右侧或工作台顶栏的 **「安装应用」** 按钮，即可固定到 Windows 任务栏 / 开始菜单，支持离线打开。

### 方式 4：开发调试模式（热重载 + 串口桥联动）

```bash
# 同时启动 Vite 热重载前端 (3000) 与 WS 串口桥 (8899)
npm run dev:full
```

浏览器打开 `http://localhost:3000`（`/api` 与 `/ws` 已自动代理至 `127.0.0.1:8899`）。

---

## 树莓派部署与开机常驻服务

树莓派上推荐使用自带的 `systemd --user` 常驻服务：开机自动在后台提供 Web 工作台与 `/ws/serial` 串口桥，既可在树莓派屏幕上以 Chromium `--app` 打开，也方便你用笔记本电脑通过局域网直连插在树莓派上的 STM32H7。

```bash
cd path-planning
chmod +x scripts/*.sh

# 一键完成依赖安装 + 前端构建 + systemd --user 开机自启 + 桌面快捷方式写入
./scripts/deploy-rpi.sh
```

常用运维命令：

```bash
./scripts/start-rpi.sh                         # 打开树莓派本机独立窗口（若服务未启会自动拉起）
./scripts/stop-rpi.sh                          # 停止服务
./scripts/deploy-rpi.sh status                 # 查看健康状态与串口桥驱动
journalctl --user -u gc-path-workbench -f      # 查看实时运行日志
```

> **树莓派串口权限**：若提示无权限访问 `/dev/ttyACM0` / `/dev/ttyUSB0`，执行 `sudo usermod -a -G dialout $USER && sudo reboot` 后即生效。  
> **低配省电提示**：在树莓派上若想进一步降低 GPU 占用，可在顶部胶囊「图层 → 树莓派省电渲染」或 `Ctrl+K` 中一键开启省电模式（关闭毛玻璃模糊与轨迹光粒动画）。

---

## 快捷键与效率操作

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | 打开全局快速命令面板（模糊搜索一切操作与分段） |
| `Space` | 播放 / 暂停物理轨迹仿真 |
| `1` ~ `5` | 切换画布工具：拖拽拐点 / 封锁走廊 / 放障碍 / 擦除 / 单点直达 |
| `R` | 按当前引擎重算全部 8 段路径 |
| `F` | 切换全屏比赛监控 HUD 模式（`Esc` 退出） |
| `L` | 展开 / 折叠底部串口原始日志抽屉 |
| `[` / `]` | 切换上一赛程段 / 下一赛程段 |
| `Shift` + 拖拽拐点 | 吸附到 `50mm` 格点；双击线段插点；右键拐点删点 |

---

## 场地坐标与实车动力学参数（与下位机 1:1 对齐）

- **世界坐标系**：`2.40m × 2.40m`（`48×48` 格，`50mm/格`），原点 `(0, 0)` 在左下角，`+X` 向右，`+Y` 向上，`+Yaw` 逆时针；
- **发车位姿**：
  - 启停区 1（右上）：`(2.200m, 2.250m, -90°)`
  - 启停区 2（右下）：`(2.200m, 0.200m, +90°)`
- **高速竞赛档默认参数**（支持顶栏快捷切换 `稳健 0.55 / 爽快 0.72 / 高速 0.85 m/s`）：
  - 最大巡航线速度：`0.85 m/s`；拐角贝塞尔圆角半径：`0.150 m`
  - 切向加速 / 减速分离：`0.88 m/s²` / `0.72 m/s²`；向心加速度上限：`0.68 m/s²`
  - 宽区边走边转角速度上限：`2.30 rad/s`；窄窗中心原地 C1 S 曲线转身峰值：`2.65 rad/s`
  - 车体包络：`300 × 300mm`；安全旋转最小净空：`218mm`（`0.218m`）

---

## 项目目录结构

```text
path-planning/
├── server/                        # 现代跨平台统一服务与远程串口桥
│   ├── index.mjs                  # 静态托管 + PWA + REST API + --app 窗口拉起
│   ├── serialBridge.mjs           # /ws/serial 串口桥（serialport + Linux 原生 stty 双驱动）
│   └── dev.mjs                    # 开发态并发拉起 Vite 与串口桥
├── public/                        # PWA 资产（icon.svg / manifest.webmanifest / sw.js）
├── scripts/                       # 跨平台自动化部署与快捷方式脚本
│   ├── deploy-rpi.sh              # 树莓派一键构建与服务安装
│   ├── install-rpi-service.sh     # systemd --user 开机常驻 + .desktop 图标生成
│   ├── start-rpi.sh / stop-rpi.sh # 树莓派启停脚本
│   └── install-win-shortcut.ps1   # Windows 无黑框桌面快捷方式生成器
├── src/
│   ├── core/                      # 纯物理与算法内核（与 STM32H7 1:1 对齐）
│   │   ├── constants.ts           # 场地几何、FW_CFG 参数、9节点拓扑与默认 8 段模板
│   │   ├── coords.ts              # 唯一坐标投影边界（世界米制 ↔ Canvas）
│   │   ├── topology.ts            # 9 节点 Floyd-Warshall + 36 状态转弯惩罚最短路
│   │   ├── astar.ts               # 48×48 膨胀栅格 A* + 任意角度 LOS 抽稀
│   │   ├── trajectory.ts          # 贝塞尔圆角、2cm 重采样、分支 A/B 局部旋转与麦轮逆解
│   │   ├── collision.ts           # 300×300mm 旋转 OBB SAT 精确净空扫描
│   │   ├── exporter.ts            # route_config.json 与 chassis_preset_route.h 生成器
│   │   └── serialProtocol.ts      # 双模式串口客户端（Web Serial + WS Bridge）
│   ├── hooks/                     # 状态编排（路线规划 / 物理回放 / 串口会话 / 主题 / 计分）
│   ├── components/
│   │   ├── canvas/                # FieldCanvas、fieldRenderer、浮岛工具、罗盘 HUD、物理波形条
│   │   ├── layout/                # TopBar、BottomLogDrawer
│   │   ├── workbench/             # 可调宽 RightWorkbench、SegmentList/Editor、SerialTelemetryTab、FieldExportTab
│   │   └── modals/                # CommandPalette (Ctrl+K)、TaskScore、Protocol、CollisionConfirm
│   └── types/                     # 路线与 STM32H7 协议类型定义
└── docs/                          # 学习文档与协议规范
```

---

## USB-CDC JSON 通信协议速览

与下位机 `Task/T5_Comm/json_protocol_dispatch.c` & `T0_VMS.c` 严格一致，行分隔（`\n` 结尾，单行 `< 2048B`）：

- **TX（上位机 → 下位机）**：`SET_PATH`（米制 `waypoints: [{x, y, theta?}]`、`corner_radius`、`max_speed`）、`SET_TARGET`、`START({parking: 1|2})`、`REQ_STATUS`、`RESET`、`HEARTBEAT`（1Hz）、`EMERGENCY_STOP`（最高优先级插队）
- **RX（下位机 → 上位机）**：`TELEMETRY`（10Hz `vol / match_phase / picked / placed / odom_x / odom_y / yaw`）、`ACK`、`ARRIVED`（自动驱动整圈串行状态机续发下一段）、`STATUS`、`TASK_CODE / QR_RESULT`、`GRABBED`、`PLACED`

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
