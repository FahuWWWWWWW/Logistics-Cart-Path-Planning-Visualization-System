# 更新日志

本文档记录项目的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

---

## [2.0.0] - 2026-12-23

### 核心算法与下位机 1:1 对齐
- **统一物理右手世界坐标系**：内部与导出全链路采用 `2.40×2.40m` 右手世界系（左下 `(0,0)`，`+X` 右，`+Y` 上，`+Yaw` 逆时针），仅在 Canvas 渲染边界做一次坐标投影。
- **双规划引擎**：默认内置 **9 节点（`A~I`）+ 12 走廊拓扑图 Floyd-Warshall + 转弯惩罚最短路**，支持一键切换至 **48×48 膨胀栅格 A\* + 超级覆盖任意角度 LOS 拐点抽稀**。
- **1:1 复刻 STM32H7 高速竞赛档运动规划**：
  - 支持二阶贝塞尔拐角圆角（`R = 0.150m`）、2cm 等弧长重采样、加减速分离（前向 `0.88 m/s²` / 后向 `0.72 m/s²`）、向心加速度限速（`0.68 m/s²`）与 3 档速度快捷预设（`0.55 / 0.72 / 0.85 m/s`）；
  - 实现单一最长连续安全旋转区（净空 `>= 218mm`）查找，自动区分 **分支 A（窄安全窗 `< 0.45m && |Δyaw| >= 110°` 中心定点纯原地 C1 S 曲线转身 `3u²-2u³`）** 与 **分支 B（宽区弧长域连续边走边转不停车）**；
  - 新增 300×300mm 旋转车体 OBB SAT 精确净空扫描（含分支 A 原地转身全角域扫掠校验），默认 P1/P2 及典型封锁场景全 32 段 0 碰撞。
- **固件离线导出**：一键导出字节级兼容下位机 `Task/Chassis_Motion/chassis_preset_route.h` 的 C99 头文件，以及可导入/导出的 `route_config.json`。

### 现代 UI 与交互重构（Endfield × SpaceX HUD × Apple 胶囊）
- 全新深浅双主题设计体系（深碳主舞台 + 终末地工业战术黄 `#ffd01f` + SpaceX 电光青/翠绿/琥珀/绯红语义色 + Apple 顺滑磨砂胶囊浮岛），内置树莓派省电渲染开关。
- 重构全屏浮岛画布布局：左侧竖排图标工具坞、顶部速度/图层胶囊、右下角 **SVG 航空姿态罗盘 HUD**、可拖拽调宽/折叠右侧属性检查器。
- 新增 **交互式物理波形剖析条**（高分屏纯 SVG 同步叠加 `V(t)`、`|ω(t)|` 与分支 A 原地转身区间，支持拖动波形直接 Seek）。
- 增强 Canvas 动态 HUD：选中轨迹流动光粒脉冲、300×300mm 车体四轮麦轮转速矢量箭头、实车航向光锥与四角精密准星。
- 新增 **`Ctrl+K` 全局模糊命令面板**、专业快捷键（`Space` / `1~5` / `R` / `F` / `L` / `[` `]`）与一键 **全屏比赛监控 HUD 模式**。

### 现代化启动、PWA 与局域网远程串口桥
- 移除失效且臃肿的 `electron / electron-builder / electron-packager` 依赖以及过时的 `tools/*.bat / *.vbs / *.hta` 与 `server.cjs`。
- 新增跨平台统一服务 `server/index.mjs` 与轻量 WebSocket 串口桥 `server/serialBridge.mjs`（`/ws/serial` + `/api/serial/ports`），支持 `serialport` 与 Linux 原生 `stty + fs` 双驱动及多端并发围观 10Hz 遥测。
- 前端升级双模式串口客户端：一键切换 **本机 USB (Web Serial)** 与 **远程 WS 桥**，解决局域网非 HTTPS 环境下远程直连树莓派/主机小车串口的问题。
- 补齐 `public/icon.svg`、`manifest.webmanifest`、`sw.js` 支持离线 PWA 安装；新增 `npm run app` 独立无地址栏应用窗口启动、`scripts/install-win-shortcut.ps1` 与树莓派 `scripts/install-rpi-service.sh`（`systemd --user` 开机常驻）。

---

## [1.0.0] - 2026-06-10

### 新增
- 48×48 格栅地图 Canvas 渲染
- A* 路径规划算法（含膨胀安全半径）
- 实时小车位姿渲染（麦轮、车头方向）
- 串口通信（Web Serial API）
- 深色/浅色主题切换与浮动日志面板
- 8 段比赛流程规划、动态障碍物与启停区高亮
