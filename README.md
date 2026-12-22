<div align="center">

<img src="public/icon.svg" width="80" height="80" alt="GC-2027 HUD Logo" />

# GC-2027 自主物流底盘 · 路径规划与遥测 HUD 工作台

**2027 中国大学生工程实践与创新能力大赛「智能+」命题物流小车上位机工作台（v2.2）**  
所见即所得的物理轨迹规划 · 与 STM32H7 固件 1:1 算法对齐 · 实车 CTE 误差热力复盘 · 树莓派视觉远程 LAB/圆环调参

[![Version](https://img.shields.io/badge/Version-2.2.0-ffd01f?style=flat-square&labelColor=0f1219)](CHANGELOG.md)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6?style=flat-square&labelColor=0f1219)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb?style=flat-square&labelColor=0f1219)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff?style=flat-square&labelColor=0f1219)](https://vitejs.dev/)
[![PWA Ready](https://img.shields.io/badge/PWA-Offline%20App-10b981?style=flat-square&labelColor=0f1219)](#快速开始与打开方式)
[![License: MIT](https://img.shields.io/badge/License-MIT-22d3ee?style=flat-square&labelColor=0f1219)](LICENSE)

<br />

<img src="docs/images/screenshot.png" alt="GC-2027 深色 HUD 主舞台实景" width="100%" />

<sub>▲ 深色 Obsidian Telemetry HUD 主舞台：选定段 03（原料区 → E → 粗加工区），实时仿真中央 E 点 180° 原地 C1 S 曲线转身、右侧 SVG 航空姿态罗盘、四轮麦轮差速 RPM 与底部 V(t) / |ω(t)| 交互式波形剖析条。</sub>

</div>

---

## 界面实景一览

### 1. 浅色图纸模式 & ≥218mm 安全旋转区图层
面向强光赛场与户外调车场景的高对比度冷白图纸主题，一键开启「安全旋转区」即可直观识别全场地满足 `clearance ≥ 218mm` 的合法转向窗口（宽路口 `A/C/G/I`、外环宽道与中央十字 `E`），确保 400mm 窄道内 100% 锁角直行不擦壁。

<img src="docs/images/hud-light-safezone.png" alt="浅色图纸模式与安全旋转区" width="100%" />

### 2. 双模式实车联调（本机 USB + 局域网远程 WS 串口桥）
内置轻量 WebSocket 串口桥（`/ws/serial`），电脑插车或树莓派插车后，局域网内其他电脑、平板直接打开浏览器即可**免 HTTPS 直连小车串口**，实时扫描端口、查看 10Hz 电压/里程计/融合航向 `TELEMETRY`，并支持单段/整圈串行下发与多端并发围观。

<img src="docs/images/hud-serial-bridge.png" alt="远程 WS 串口桥实车联调界面" width="100%" />

### 3. 赛场监控 HUD 零遮挡指挥台模式（快捷键 `F`）
专为赛场大屏与树莓派 7"/10" 触摸屏打造的零遮挡监控视图（**纯 MCU USB 真实遥测数据驱动，零模拟假数据**）：顶部贯穿全宽状态栏集中承载 MCU 连接态、路线净空/速度图例与常驻 `E-STOP`；中央为 100% 无浮层遮挡的 `2.40×2.40m` 实时轨迹舞台（支持一键在左侧展开独立并排的 **并联 SCARA 视觉流停靠栏**，与地图零重叠）；右侧专属仪表板紧凑整合 MCU 上报的 **2027 当前任务码（`ABC+DEF+GHI+JKL`）**、**第一/二批 6 色物料与环位**、总线电压/计分以及 **融合姿态罗盘与里程计**，在 1280×720 屏幕下亦一屏完整呈现。

<img src="docs/images/hud-monitor-mode.png" alt="赛场监控 HUD 双栏模式与当前任务码展示" width="100%" />

---

## 核心工程能力

| 维度 | 核心亮点 |
| :--- | :--- |
| **双路径规划引擎** | 默认 **9 节点（`A~I`）+ 12 走廊拓扑图 Floyd-Warshall + 转弯惩罚最短路**，支持一键切换 **48×48 膨胀栅格 A\* + 任意角度 LOS 抽稀**；支持画布直接拖拽拐点（`Shift` 吸附 50mm）、双击插点、右键删点与手工锁定 |
| **1:1 对齐固件物理轨迹** | 与 STM32H7 `Chassis_Motion` 同公式：共线抽稀 → 二阶贝塞尔圆角（`R=0.150m` 严格凸包零超调）→ 2cm 等弧长重采样 → **分支 A（窄安全窗定点纯原地 C1 S 曲线转身）** / **分支 B（宽区连续边走边转）** → 加减速分离（`0.88 / 0.72 m/s²`）与角速度耦合限速 |
| **300×300mm SAT 旋转碰撞校验** | 逐采样点执行旋转矩形 OBB 分离轴精确净空扫描（含分支 A 原地转身全角域 5° 步进扫掠），画布实时标红最险碰擦轮廓，导出 `.h` 或串口下发前如存在碰擦自动二次确认 |
| **Endfield × SpaceX × Apple HUD** | 融合《明日方舟：终末地》战术工业色（`#ffd01f`）与编号排版、SpaceX 遥测 HUD（罗盘、波形、四轮麦轮矢量、流动光粒）及 Apple 磨砂胶囊浮岛；内置 `Ctrl+K` 命令面板、可拖拽调宽侧栏与树莓派省电渲染模式 |
| **离线固件导出 & 在线联调** | 一键导出字节级兼容固件 `Task/Chassis_Motion/chassis_preset_route.h` 的 C99 头文件（含 9×9 Floyd 表与 8 段预置路径）及 `route_config.json`；在线联调基于 `ACK + ARRIVED` 状态机自动续发整圈 8 段 |
| **实车遥测录包 & CTE 误差复盘** | 运行态自动录制 10Hz `TELEMETRY` + `ARRIVED` 轨迹包（`.telemetry.json`），离线毫秒级计算空间最近点横向偏移 **Max / RMS CTE (mm)** 与航向误差，画布按绿/琥珀/绯红热力着色并标出最险偏差靶心，支持一键导出 Markdown 调车报告 |
| **树莓派远程视觉画面 & 在线调参** | 对接 `Vision/` 零依赖按需编码 HTTP 调试服务（`:8080`，无人观看 0% 编码开销）：支持原图/标注图/LAB 掩膜三视图、点击画面吸管采样真实 CLAHE-LAB 并按容差一键建阈值、一键补齐 2027 六色、圆环 4 参数热调、持久化写入 YAML、远程存数据集与赛场监控画中画 |
| **跨平台现代启动与 PWA** | 彻底移除臃肿 Electron 与旧版 `.bat/.vbs/.hta`，统一为单命令 `npm run app` 独立窗口、PWA 离线安装、Windows 无黑框定制图标桌面快捷方式与树莓派 `systemd --user` 开机常驻服务 |

---

## 系统架构与运动学流水线

```text
  [9节点拓扑 Floyd / 48×48 栅格 A*] ──▶ 稀疏物理世界航点 (右手系 2.40×2.40m)
                                                 │
                                                 ▼
     [二阶贝塞尔拐角圆角 R=0.15m] ──▶ [2cm 等弧长重采样] ──▶ [最长连续安全旋转区查找 (≥218mm)]
                                                                       │
                        ┌──────────────────────────────────────────────┴──────────────────────────────────────────────┐
                        ▼                                                                                             ▼
       分支 A：窄窗 (<0.45m) 且大角 (≥110°)                                                          分支 B：宽安全区或中小转角
       · 中心点定点刹停 (v_ref=0) + 20ms 消动量                                                       · 弧长域 C1 S 曲线 3r²-2r³ 连续边走边转
       · 时间域 C1 S 曲线原地转身 (峰值 2.65 rad/s)                                                    · 耦合限速 v ≤ 2.30 / |dψ/ds|
       · 尾段 u≥0.88 & err≤4° 无缝提前出区                                                             · 窄道区严格锁死正交朝向不旋转
                        └──────────────────────────────────────────────┬──────────────────────────────────────────────┘
                                                                       ▼
                   [前向加速 0.88m/s² / 后向减速 0.72m/s² 梯形速度规划] ──▶ [300×300mm OBB SAT 碰撞校验 & 麦轮 RPM 逆解]
                                                                       │
                        ┌──────────────────────────────────────────────┴──────────────────────────────────────────────┐
                        ▼                                                                                             ▼
         离线写入：一键导出 chassis_preset_route.h                                                    在线联调：Web Serial / WS 远程串口桥
         直接覆盖固件目录即可零警告编译                                                                 10Hz TELEMETRY 叠加 + SET_PATH + E-STOP
```

---

## 快速开始与打开方式

> 环境要求：**Node.js >= 18**（推荐 20 / 24 LTS），浏览器推荐 **Chrome / Edge / Chromium**。

### 1. 独立应用窗口一键启动（推荐日常使用）

```bash
git clone https://github.com/FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System.git
cd Logistics-Cart-Path-Planning-Visualization-System
npm install
npm run app
```

- 首次运行会自动构建 `dist/`，启动本地服务与 WebSocket 串口桥（默认端口 `8899`，占用自动顺延），并拉起 **无地址栏独立应用窗口**；
- 终端会同步打印**本机地址**与**局域网地址**（如 `http://192.168.x.x:8899`），同网段设备浏览器访问后自动切换至远程 WS 串口桥。

### 2. Windows 桌面无黑框一键快捷方式

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-win-shortcut.ps1
```

在桌面自动生成 **「GC-2027 物流底盘工作台」** 图标，双击静默启动后台服务并弹出独立窗口。

### 3. 安装为浏览器 PWA 桌面应用

运行 `npm start` 后在 Chrome / Edge 打开 `http://localhost:8899`，点击顶栏或地址栏的 **「安装应用」**，即可固定至任务栏/开始菜单并支持离线访问。

### 4. 开发热重载模式（前端 3000 + 串口桥 8899 联动）

```bash
npm run dev:full
```

---

## 树莓派部署与远程连车

详见完整指南：[`docs/README-RaspberryPi.md`](docs/README-RaspberryPi.md)

```bash
chmod +x scripts/*.sh
./scripts/deploy-rpi.sh
```

一键完成依赖安装、前端构建、`systemd --user` 开机无登录自启服务注册（`gc-path-workbench.service`）及 Chromium `--app` 桌面图标生成。  
笔记本电脑在同一 Wi-Fi 下打开 `http://<树莓派IP>:8899`，即可直接远程连上插在树莓派 USB 口的 STM32H7 看遥测、调路径和触发急停。

> 若树莓派提示无串口权限，执行 `sudo usermod -a -G dialout $USER && sudo reboot` 生效。

---

## 2027 场地坐标与实车标定参数

- **统一右手世界坐标系**：`2.40m × 2.40m`（`48×48` 格，`50mm/格`），原点 `(0, 0)` 位于场地左下角，`+X` 向右，`+Y` 向上，`+Yaw` 逆时针（`0°` 右、`+90°` 上、`180°` 左、`-90°` 下）。
- **发车位姿与默认 8 段赛程**：
  - 启停区 1（右上）：`(2.200m, 2.250m, -90°)` → 启停区 2（右下）：`(2.200m, 0.200m, +90°)`；
  - 完整 8 段：`启停区 → 二维码 → 原料区 → 粗加工区 → 暂存区 → 原料区 → 粗加工区 → 暂存区 → 启停区`；
  - 高速竞赛档（`0.85 m/s`）默认 P1 整圈纯运动耗时 **`33.59s`**（含 2 次中央 `E` 路口原地 180° S 曲线转身），全 8 段 SAT 最小净空 `≥ 0mm` 零碰撞。
- **快捷档位**：顶栏支持一键全局切换 `稳健 0.55 / 爽快 0.72 / 高速 0.85 m/s`（导出 `.h` 同步生效）。

---

## 快捷键速查

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | 打开全局模糊命令面板（切段、换档位、导出、控图层） |
| `Space` | 播放 / 暂停物理轨迹仿真 |
| `1` ~ `5` | 切换画布工具：拖拽拐点 / 封锁走廊 / 放障碍 / 擦除 / 单点直达 |
| `R` | 按当前引擎重算全部 8 段路线 |
| `F` | 进入 / 退出全屏比赛监控 HUD 模式（`Esc` 也可退出） |
| `L` | 展开 / 折叠底部串口日志抽屉 |
| `[` / `]` | 切换上一赛程段 / 下一赛程段 |
| `Shift` + 拖拽拐点 | 吸附到 `50mm` 格点 · 双击线段插点 · 右键拐点删点 |

---

## STM32H7 USB-CDC JSON 通信协议速览

行分隔 JSON 协议（`\n` 结尾，单行 `< 2048B`，严格对齐 `Task/T5_Comm/json_protocol_dispatch.c` 与 `T0_VMS.c`）：

| 方向 | 帧类型 `type` | 关键字段与用途 |
| :---: | :--- | :--- |
| **TX** | `SET_PATH` | `waypoints: [{x, y, theta?}]`（米/弧度，≤63点）、`corner_radius`、`max_speed`、`step_index`、`step_name` |
| **TX** | `SET_TARGET` | `x`、`y`、`theta?`（米制单点精停测试） |
| **TX** | `START` / `REQ_STATUS` / `RESET` | 触发比赛启动（`parking: 1\|2`）、主动查位姿、状态复位 |
| **TX** | `HEARTBEAT` / `EMERGENCY_STOP` | 1Hz 链路保活 / 最高优先级插队紧急制动 |
| **RX** | `TELEMETRY` | 10Hz 推流：`vol`、`match_phase`、`picked`、`placed`、`odom_x`、`odom_y`、`yaw` |
| **RX** | `ACK` / `ARRIVED` / `STATUS` | 指令回执（`status: 0\|1`）、到点触发下一段续发、单次位姿应答 |
| **RX** | `TASK_CODE / QR_RESULT` | MCU 扫码上报 2027 四组任务码（`ABC+DEF+GHI+JKL`）自动刷新赛场监控 HUD |
| **RX** | `GRABBED` / `PLACED` | 物料抓取与靶环放置精准计分（未单独发帧时自动由 `TELEMETRY.picked/placed` 同步基础分） |

---

## 目录结构与延伸文档

```text
├── server/                     # 跨平台统一服务 (index.mjs)、WS 串口桥 (serialBridge.mjs) 与开发联动 (dev.mjs)
├── public/                     # PWA 图标 (icon.svg)、manifest.webmanifest 与离线 Service Worker (sw.js)
├── scripts/                    # 树莓派 systemd 部署脚本 (*.sh) 与 Windows 桌面快捷方式生成器 (*.ps1)
├── src/
│   ├── core/                   # 算法与物理内核 (constants/coords/topology/astar/trajectory/collision/exporter/serialProtocol/telemetryAnalysis/visionClient)
│   ├── hooks/                  # 状态编排 (useRoutePlanner/usePlayback/useSerialSession/useTheme/useTaskCodeState/useRaceStats)
│   ├── components/
│   │   ├── canvas/             # FieldCanvas、fieldRenderer、浮岛工具坞、姿态罗盘与监控 HUD、交互式物理波形条
│   │   ├── layout/             # TopBar、BottomLogDrawer
│   │   ├── workbench/          # 可调宽 RightWorkbench、SegmentList/Editor、SerialTelemetryTab、FieldExportTab
│   │   └── modals/             # CommandPalette (Ctrl+K)、TaskScoreModal、ProtocolModal、CollisionConfirmModal
│   └── types/                  # 路线与 STM32H7 协议类型定义
└── docs/                       # 树莓派指南、通信协议规范、实拍截图与零基础学习文档 (docs/learning/)
```

- 完整版本变更记录：[`CHANGELOG.md`](CHANGELOG.md)
- 树莓派与局域网远程连车指南：[`docs/README-RaspberryPi.md`](docs/README-RaspberryPi.md)
- 上位机与下位机通信协议规范：[`docs/通信协议规范-上位机与下位机.md`](docs/通信协议规范-上位机与下位机.md)
- 团队前端与算法零基础学习指南：[`docs/learning/`](docs/learning/)

---

## 开源协议

基于 [MIT License](LICENSE) 开源。
