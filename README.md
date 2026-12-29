<div align="center">

<img src="public/icon-512.png" width="128" height="128" alt="GC-2027 工创 SZTU Logo" />

# GC-2027 自主物流底盘 · 路径规划与遥测 HUD 工作台

**2027 中国大学生工程实践与创新能力大赛「智能+」命题物流小车独立桌面地面站（v2.5 · 构成主义 × P5 战情重工业版）**  
Electron 跨平台独立桌面端 · 0 秒零缓存 OTA 极速热更新 · 所见即所得物理轨迹规划 · 剧本总表（含 00 号启停区雷达扫障）· 2.1 SCARA 4DOF 分屏演练台 · 一屏硬件示波诊断台 · Pi 7 寸触控发车赛场驾驶舱

[![Version](https://img.shields.io/badge/Version-2.5.2-cc0000?style=flat-square&labelColor=1a1a1a)](CHANGELOG.md)
[![Style](https://img.shields.io/badge/Design-Constructivism-d4a843?style=flat-square&labelColor=1a1a1a)](#界面实景一览)
[![OTA](https://img.shields.io/badge/OTA-Hot%20Update%20Ready-cc0000?style=flat-square&labelColor=1a1a1a)](#核心工程能力)
[![Electron](https://img.shields.io/badge/Desktop-Electron%2045-1a1a1a?style=flat-square&labelColor=d4a843)](#快速开始与完整部署指南)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6?style=flat-square&labelColor=1a1a1a)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb?style=flat-square&labelColor=1a1a1a)](https://react.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-8b4513?style=flat-square&labelColor=1a1a1a)](LICENSE)

<br />

<img src="docs/images/constructivism-main.png" alt="GC-2027 构成主义重工业版主舞台实景" width="100%" />

<sub>▲ <b>v2.4 构成主义（Constructivism）重工业主舞台</b>：旧纸印刷底 + 宣传红 / 墨黑 / 工业金高对比视觉语言、全离线内置开源重工业字体（Smiley Sans 得意黑 + Archivo Black + JetBrains Mono）与 40 枚定制双色工业版画 SVG 图标，一键切「墨黑反印深色版」。</sub>

</div>

---

## 界面实景一览

### 1. 赛程工作点正交剧本总表（00 号启停区雷达扫障 + 初赛/决赛零代码变题）
一屏统筹 **00 · 启停区发车前 CYQM 雷达扫障（开关 / 舵机伸出延时 / 超时兜底）** 与全赛程 8~16 段的 **作业介质 × 原子动作 × 动态任务码组 × 视觉校准 × SCARA 动作组 / `dwell_ms`**，实时编码 32-bit `task_word` 同步至 `chassis_preset_route.h` 与 W25Q64 Flash v2。

<img src="docs/images/v25-playbook-00.png" alt="赛程工作点正交剧本总表（含00号启停区雷达前置行）" width="100%" />

### 2. WS-02 SCARA 4DOF 双视图演练台 & WS-03 一屏战情示波诊断台
- **`WS-02 SCARA & 视觉台`**：上 54% 树莓派视觉流与战术待机网 + 下 46% 物流车 2.1 同源 4DOF 双视图（五连杆俯视 + `0°避让 / 90° / 180° / 270°` 旋转三托杯储物盘 + Z 轴 5 档升降标尺 + 动作组步进演练）；
- **`WS-03 硬件诊断台`**：`1280×800` 零滚动一屏——顶部 4 格实时 KPI 舱、6 阶段硬切箭头链 FSM、墨黑 4 通道示波器（ZDT `0x27` 相电流 / RPM / 电压温度）与 7 项赛前硬件自检表。

<img src="docs/images/v25-ws02-scara.png" alt="WS-02 SCARA 4DOF 双视图演练台" width="100%" />
<img src="docs/images/v25-ws03-diag.png" alt="WS-03 一屏战情示波诊断台" width="100%" />

### 3. 树莓派 7 寸触控赛场驾驶舱（唯一发车触发源 + >15mm 裁判巨字任务码）
面向 7 寸车体屏（`1024×600`）深度定标：左侧 60% 100% 满屏高度展示 B1/B2 **裁判巨字任务码**（物块色序带对应颜色底条，放置位号用纯中性编号框杜绝歧义）；右下地图右侧在发车前为大拇指盲拍级触控区（`P1/P2` + 雷达开关 + **按住 `0.5s` 防误触发车 START**），起跑后自动切换回赛中实时数据看板并常驻 **【复位 / 重开新圈】** 按钮。

<img src="docs/images/v25-pi-7inch-launch.png" alt="树莓派 7 寸触控发车赛场驾驶舱" width="100%" />

> 📘 **团队协作 & 开发交接文档置顶入口**：
> - 👥 **视觉 × 电控 × 7 寸屏 团队协同调车实战手册（必读）**：[**`docs/TEAM_COLLAB_PLAYBOOK.md`**](docs/TEAM_COLLAB_PLAYBOOK.md)（主控锁防打架 / 路线共享库 / 赛前 60 秒 SOP / 十大翻车排障）
> - 上位机 & 树莓派端侧开发交接文档：[**`docs/NEXT_PHASE_UPPER_COMPUTER_GUIDE.md`**](docs/NEXT_PHASE_UPPER_COMPUTER_GUIDE.md)
> - STM32H7 下位机固件交接文档：[**`docs/NEXT_PHASE_MCU_FIRMWARE_GUIDE.md`**](docs/NEXT_PHASE_MCU_FIRMWARE_GUIDE.md)

---

## 核心工程能力

| 维度 | 核心亮点 |
| :--- | :--- |
| **双路径规划引擎** | 默认 **9 节点（`A~I`）+ 12 走廊拓扑图 Floyd-Warshall + 转弯惩罚最短路**，支持一键切换 **48×48 膨胀栅格 A\* + 任意角度 LOS 抽稀**；支持画布直接拖拽拐点（`Shift` 吸附 50mm）、双击插点、右键删点与手工锁定 |
| **1:1 对齐固件物理轨迹** | 与 STM32H7 `Chassis_Motion` 同公式：共线抽稀 → 二阶贝塞尔圆角（`R=0.150m` 严格凸包零超调）→ 2cm 等弧长重采样 → **分支 A（窄安全窗定点纯原地 C1 S 曲线转身）** / **分支 B（宽区连续边走边转）** → 加减速分离（`0.88 / 0.72 m/s²`）与角速度耦合限速 |
| **300×300mm SAT 旋转碰撞校验** | 逐采样点执行旋转矩形 OBB 分离轴精确净空扫描（含分支 A 原地转身全角域 5° 步进扫掠），画布实时标红最险碰擦轮廓，导出 `.h` 或串口下发前如存在碰擦自动二次确认 |
| **构成主义重工业美学 & 离线字体** | 全站遵循构成主义（Constructivism）强对比视觉规范（旧纸 `#f2e8d5` / 宣传红 `#cc0000` / 墨黑 `#1a1a1a` / 工业金 `#d4a843`），零圆角硬偏移阴影 + 一键切「墨黑反印深色版」；离线内置 `Smiley Sans` 得意黑、`Archivo Black` 与 `JetBrains Mono` 及 40 枚定制双色工业版画 SVG 图标，赛场断网零退化 |
| **双轨 2 秒 OTA 极速热更新** | 内置零第三方依赖双轨 OTA 引擎：Electron 桌面端安装一次 `.exe` 后，后续日常 UI / 规划算法更新只需推送 `main`，顶栏一键点击即可通过 jsDelivr 国内 CDN → GitHub Raw → GitHub Release 三级容灾下载 **~500 KB** 热更包（SHA-256 验签 + 自动防变砖回滚），2 秒无缝刷新升级 |
| **离线固件导出 & 在线联调** | 一键导出字节级兼容固件 `Task/Chassis_Motion/chassis_preset_route.h`（支持多路线组批量导出与桌面端直写固件目录 + 一键调用 CMake/OpenOCD）；支持双启停区发车相对位姿（`ΔX/ΔY/ΔYaw` 画布拖摆 + 返航同步）直写 `start_x/y/yaw`；在线支持无线 DAPLink (`921600`) / USB-CDC 5 秒免编译固化 W25Q64 Flash 与整圈 `ACK + ARRIVED` 续发 |
| **树莓派一键部署 & SCARA 视觉套件** | 内置 `scripts/rpi-bootstrap.sh` 一条命令全自动装机（Node 20 + `/dev/gc_mcu`/`/dev/gc_qr`/`/dev/gc_cam` 固定别名 + 7 寸屏 Kiosk + `deploy-rpi.sh update/doctor/install-vision`）；内置单文件串流 SDK（[gc_vision_streamer.py](integrations/vision/gc_vision_streamer.py)）与 5 大可插拔 SCARA 视觉算法轮子（[gc_scara_toolkit.py](integrations/vision/gc_scara_toolkit.py)），支持网页在线锁曝光/色温与免底盘模拟任务触发，详见 [部署教程](docs/DEPLOYMENT.md)、[视觉串流指南](docs/VISION_STREAMING.md) 与 [并联 SCARA 视觉防坑手册](docs/SCARA_VISION_PLAYBOOK.md) |
| **独立二维码模块纯 ASCII 第二串口** | 独立 `/ws/qr` + `/api/qr/*` 第二串口通道（默认 **`9600`** 波特率，兼容 `\r\n` 与 `80ms` 无换行静默截断，自动提取 `XXX+XXX+XXX+XXX`），零干扰 STM32H7 通信，PC 与 Pi 7 寸巨字码实时联动，支持「可选透传给 H7」开关及 `POST /api/qr/push` 外部推码 |
| **黑匣子闭环补偿 & 双车同轴回放** | 串口一键拉取 MCU 1~16 段黑匣子定量表，支持「黑匣子同工位均值残差 + 尺子实测偏差」双源反向补偿（`±50mm` / 1mm 精度，一键写入并可同步固化 Flash）；同时支持把实车 10Hz `.telemetry.json` 录包与仿真蓝车**同时间轴双车同步播放**，实时显示 `ΔPos (mm)` / `ΔYaw (°)` 与误差连线 |
| **树莓派远程视觉画面 & 在线调参** | 对接 `Vision/` 零依赖按需编码 HTTP 调试服务（`:8080`，无人观看 0% 编码开销）：支持原图/标注图/LAB 掩膜三视图、点击画面吸管采样真实 CLAHE-LAB 并按容差一键建阈值、一键补齐 2027 六色、圆环 4 参数热调、持久化写入 YAML 与实时 `/api/vision/health` 状态回显 |
| **Electron 独立桌面端 & 全局无损缩放** | 打包为自带 Blackwell Aero 图标与「工创 SZTU」自适应角标的独立 Windows 桌面应用（免安装目录 + 单文件便携 `.exe`，配套 GitHub Actions Win x64 / Linux ARM64 流水线）；支持 `75% ~ 150%` 全局无损缩放（`Ctrl +/-/0` / `Ctrl+滚轮`）与全顶栏实测溢出自适应收纳 |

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

## 快速开始与完整部署指南

> 📘 **完整部署与排障手册（Windows PC 桌面端 + Linux / 树莓派 7 寸屏 Kiosk 全屏自启 & `udev` 固定串口别名）**：请直接查阅 [**`docs/DEPLOYMENT.md`**](docs/DEPLOYMENT.md)！

> 环境要求：**Node.js >= 18**（推荐 20 / 24 LTS），Windows 便携 `.exe` 无需安装 Node.js。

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

详见完整实战教程：[**`docs/DEPLOYMENT.md`**](docs/DEPLOYMENT.md) 与 [`docs/README-RaspberryPi.md`](docs/README-RaspberryPi.md)

```bash
chmod +x scripts/*.sh
./scripts/setup-rpi-udev.sh                 # 固定 /dev/gc_mcu 与 /dev/gc_qr 串口别名
./scripts/install-rpi-service.sh --kiosk    # 安装双串口自连常驻服务 + 7 寸屏开机全屏 ?mode=pi
```

一键完成依赖安装、前端构建、`systemd --user` 开机无登录自启服务注册（`gc-path-workbench.service`）及 Chromium `--app` 桌面图标生成。  
笔记本电脑在同一 Wi-Fi 下打开 `http://<树莓派IP>:8899`，即可直接远程连上插在树莓派 USB 口的 STM32H7 看遥测、调路径和触发急停。

> 若树莓派提示无串口权限，执行 `sudo usermod -a -G dialout $USER && sudo reboot` 生效。

---

## 2027 场地坐标与实车标定参数

- **统一右手世界坐标系**：`2.40m × 2.40m`（`48×48` 格，`50mm/格`），原点 `(0, 0)` 位于场地左下角，`+X` 向右，`+Y` 向上，`+Yaw` 逆时针（`0°` 右、`+90°` 上、`180°` 左、`-90°` 下）。
- **发车位姿与默认 8 段赛程（2027 正式国赛标准）**：
  - 启停区 1（右下 300×300mm 框居中）：`(2.250m, 0.150m, 180°)`；
  - 启停区 2（左下 300×300mm 框居中）：`(0.150m, 0.150m, 180°)`（与 P1 完全镜像对称）；
  - 原料区贴边停靠点 `F`：`(2.130m, 1.200m)`（距伸入右墙 Ø300mm 电动转盘留足安全间隙，支持 1100~1300mm 随机联动）；
  - 完整 8 段：`启停区 → 二维码 → 原料区 → 粗加工区 → 暂存区 → 原料区 → 粗加工区 → 暂存区 → 启停区`；
  - 默认黄金甜点档 **`STD 0.88 m/s`**（`R=0.16m`, `a_acc=0.85 / a_dec=0.70 / a_lat=0.65 m/s²`, `ω=2.65 / pivot 3.60 rad/s`），支持一键切换 `ECO 0.65 / STD 0.88 / MAX 1.05 m/s`（导出 `.h` 与 Flash 固化同步生效），全 8 段 SAT 最小净空 `≥ 0mm` 零碰撞。

---

## 快捷键速查

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | 打开全局模糊命令面板（切段、换档位、缩放、导出、控图层） |
| `Ctrl +` / `Ctrl -` / `Ctrl 0` | 全局无损放大 / 缩小 / 重置 `100%`（亦支持 `Ctrl + 鼠标滚轮`） |
| `Space` | 播放 / 暂停物理轨迹仿真（支持双车同轴同步播放） |
| `1` ~ `5` | 切换画布工具：拖拽拐点 / 封锁走廊 / 放障碍 / 擦除 / 单点直达 |
| `R` | 按当前引擎重算全部路段 |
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
