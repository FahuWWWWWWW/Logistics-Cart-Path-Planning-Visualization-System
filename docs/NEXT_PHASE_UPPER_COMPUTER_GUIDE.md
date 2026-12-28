# 2027 工创赛上位机 & 树莓派端侧 · 下一阶段开发交接文档

> **当前基线版本**：`v2.5.0`（构成主义 × Persona 5 重工业版，12 组 / 46 条单元测试全绿）  
> **适用对象**：上位机 / 树莓派端侧研发成员，或**直接整份投喂给新开的 AI 编程对话无缝接力开发**  
> **核心定位**：`path-planning/` 既是 PC 调试地面站，也是**比赛现场车载树莓派 7 寸触控屏（唯一发车触发源 + 本地实时规划器）**。

---

## 一、v2.5.0 现状基线与精确代码锚点（切勿重复造轮子）

在动手前，请先核对以下已落盘并经过单元测试 + 高清实拍验证的模块：

| 模块 | 精确文件路径 | 当前已就绪能力 | 预留的下一阶段接入点 |
| :--- | :--- | :--- | :--- |
| **CYQM 雷达真值映射核心** | `src/core/cyqmLidar.ts`<br>`tests/cyqmLidar.test.ts` | 严格以 2027 真实场地 **`550 / 450 / 400 / 450 / 550 mm`** 为唯一真值；内置精确坐标转置 `cyqmRadarToWorld`（$x_w = y_r/1000,\; y_w = x_r/1000$）、5×5 蛇形格 ↔ 12 奇数走廊边表、**毫米坐标优先判障**（免疫启明默认 480mm 错位吞障碍风险） | 直接消费解析后的 `CyqmLidarScanPayload` |
| **PC 雷达状态机 & 实车卡** | `src/hooks/useLidarScanUi.ts`<br>`src/components/workbench/serial/LidarScanCard.tsx` | 赛场自动 / 调试确认双模式、5 步真机微流程条、转置坐标明细表、`5×5 真实格` 画布叠加开关、清空障碍 | 唯一真机入口：**`updateLidarProgress(stage, frameCount)`** 与 **`applyLidarScanResult(payload)`** |
| **树莓派 7 寸屏唯一发车源** | `src/apps/PiCockpitApp.tsx`<br>`src/components/canvas/PiLaunchDock.tsx`<br>`src/components/canvas/PiCockpitView.tsx` | 左 60% 100% 满高巨字任务码（`156+123+516+231` 物块色底条 + 中性位号框）；右下地图右侧为大拇指盲拍级 **`P1/P2` + 雷达开关 + 按住 0.5s 蓄力防误触 `START`**，起跑后原地自动切回实时数据看板 + 底部 **【复位 / 重开新圈】** | 已内置动态重算与 3.5s 超时兜底计时器，唯一真机接帧入口：**`handleIncomingPiLidarScan(payload)`** |
| **剧本总表 00 号雷达行** | `src/components/modals/MissionPlaybookModal.tsx`<br>`src/core/missionPlaybook.ts`<br>`src/types/route.ts` | 第 `00` 行「启停区发车前雷达扫障」：`preStartLidarEnabled`、`lidarServoExtendMs (300ms)`、`lidarScanTimeoutMs (3500ms)`，随「纯底盘/桌测/国赛全自动」一键联动 | 需把 3 个参数透传进 `sendStart()` 与 `.h` 导出注释/宏 |
| **WS-02 SCARA & 视觉台** | `src/workspaces/VisionScaraWorkspace.tsx`<br>`src/workspaces/vision/Scara4DofStageDeck.tsx` | 上 54% 视觉流（含待机战术网）+ 下 46% 2.1 同源 4DOF 双视图（五连杆 + `0°/90°/180°/270°` 旋转三托杯 + Z 轴 5 档标尺 + manifest 步进演练）；原「落点可达性雷达」已更名「2.1 末端可达性图」 | 接真实 `SCARA_STATE` / `ARM_OFFSET` 闭环实车验收 |
| **WS-03 一屏战情诊断台** | `src/workspaces/FsmHardwareWorkspace.tsx`<br>`src/workspaces/diag/*.tsx` | `1280×800` 零滚动一屏：顶部 4 格 KPI 舱 + 6 阶段硬切箭头链 FSM + 墨黑 4 通道示波器（ZDT `0x27` 相电流 / RPM / 电压温度）+ 赛前 7 项自检表 | 已全就绪，实车联调直接监控 |
| **0 秒实时 OTA 引擎** | `server/otaUpdater.mjs`<br>`.github/workflows/ota-bundle.yml` | GitHub Release (`ota-latest`) 零缓存首选 → GitHub Raw → jsDelivr 三级容灾 | 推送 `path-planning` 子树至 `path-planning-gh/main` 20s 自动发包 |

---

## 二、下一阶段 4 大开发主题与优先级施工清单

### 主题 1（P0 · 最高优先级）：CYQM 启停区雷达真机协议闭环（PC + 树莓派同协议）
> **目标**：打通「7 寸屏/PC 触发发车 → 监听 H7 雷达进度 → 收到 `LIDAR_SCAN` 本地重算 8 段 0 碰撞路径 → RAM 极速整圈下发（不擦 Flash，~150ms）→ H7 归位起跑」，以及 `3.5s` 超时自动兜底。

1. **协议解析层补齐**（`src/types/protocol.ts`、`src/core/protocolSchema.ts`、`tests/protocolSchema.test.ts`）：
   - 新增 `parseLidarStatusData(data)` 与 `parseLidarScanData(data)`（严格防脏数据、永不抛异常，兼容整数/布尔 `ok`、截断非法格号）；
   - 补齐单元测试：正常 2 障帧、空障碍帧（`ok:1, obs:[]` 表示全场畅通，不得误判异常！）、`ok:0` 溢出帧、脏字段帧。
2. **下发通道扩展 RAM 极速模式**（`src/hooks/useSerialSession.ts` / `src/core/serialClient.ts`）：
   - 扩展 `sendStart(parking, routeIdx, opts?)` 支持携带可选字段：`lidar: 0 | 1`、`servo_ms`、`timeout_ms`；
   - 新增 `dispatchRouteToRam({ name, parking, startX, startY, startYawRad, segments, autoRun: 1, ... })`：复用现有 `ROUTE_BEGIN / ROUTE_SEG(0..N-1) / ROUTE_COMMIT`，但 `ROUTE_BEGIN` 携带 **`persist: 0`**（仅写 H7 RAM 槽、跳过 W25Q64 擦写），`ROUTE_COMMIT` 携带 **`auto_run: 1`**（H7 确认舵机已归位即起跑）。
3. **树莓派 7 寸屏 & PC 实车联调双端接帧**（`src/apps/PiCockpitApp.tsx`、`src/apps/PcStudioApp.tsx`、`src/contexts/CommContext.tsx`）：
   - 在 `CommContext` 监听 `LIDAR_STATUS` 与 `LIDAR_SCAN` 事件并分发给当前激活端（Pi 或 PC）；
   - **树莓派 7 寸屏（`PiCockpitApp`）**：
     - 收到 `LIDAR_STATUS(extending / scanning / fallback)` 实时驱动地图右侧「CYQM 14 圈扫障进度大卡」与地图扇波；
     - 收到 `LIDAR_SCAN` → `mapCyqmScanToField()` 按 **550/450/400 真值**重算 8 段路径 → 执行 SAT `checkSegmentCollision()` 确认全部 8 段 0 碰撞 → 立即调用 `dispatchRouteToRam({ persist: 0, autoRun: 1 })` → 地图右侧切回实时数据看板；
     - **强制安全红线**：若重算后任意段存在 SAT 碰撞、拓扑断连或超过 `lidarScanTimeoutMs`（默认 `3500ms`），**禁止下发不安全路径**，立即走兜底默认路线并高亮提示！
   - **PC 调试端（`PcStudioApp`）**：
     - 同步喂入 `lidarUi.updateLidarProgress()` 与 `lidarUi.applyLidarScanResult()`；
     - `mode === 'auto'` 时同样走 0 碰撞门禁 + `dispatchRouteToRam`；`mode === 'confirm'` 时停在 `wait_confirm`，等用户点击卡片大红按钮「确认下发 RAM 避障路线并放行」再下发。
4. **虚拟下位机协议级集成测试**（`src/core/localMockH7.ts`、`tests/mockH7Integration.test.ts`）：
   - 仅在底层虚拟设备与 Vitest 集成测试中模拟完整闭环（**不在 UI 增加假模拟按钮**）：
     - 测试用例 A：`START(lidar:1)` → `LIDAR_STATUS(extending → scanning 1..14)` → `LIDAR_SCAN([H-I, B-C])` → 上位机 RAM 下发 8 段 → `auto_run:1` 跑圈完成；
     - 测试用例 B：雷达超时 / `ok:0` → `3.5s` 自动兜底切默认路线起跑，整车不趴窝。

---

### 主题 2（P0 · 赛场主场）：车载树莓派 7 寸屏脱机全自主实机验收
> **目标**：彻底脱离 PC 与 Wi-Fi，验证「上电 → 树莓派自启 7 寸屏 Kiosk → 直连 `/dev/gc_mcu` + `/dev/gc_qr` + 本机视觉 `:8080` → 裁判倒计时按住 0.5s 发车 → 完赛 → 一键复位跑第二圈」。

1. **检查 `server/index.mjs` 与 `scripts/rpi-bootstrap.sh`**：
   - 验证树莓派 Chromium Kiosk 启动默认地址为 `http://127.0.0.1:8899/?mode=pi`；
   - 验证 `/dev/gc_mcu` 与 `/dev/gc_qr` 开机自动重连（`autoReconnect`）在 7 寸屏无需切回 PC 页即可自动建链；
   - 核查树莓派触摸屏 `pointerdown` / 长按 `0.5s` 是否会误触发浏览器右键菜单（必要时在 `PiLaunchDock` 按钮补 `onContextMenu={(e) => e.preventDefault()}` 与 `touch-action: none`！）。
2. **赛场全自主无 PC 路线组同步**：
   - 确认 PC 调优好的路线组（含工位微调 `stationOffsets`、发车位姿偏置、剧本总表 `missionConfig`）可以通过一键导出 `route_config.json` 或局域网推送同步至树莓派本地 `localStorage` / 服务端持久化文件，确保树莓派开机读到的就是最新标定版！

---

### 主题 3（P1 · 整机合流）：视觉 + 2.1 SCARA 机械臂真机联调闭环
1. 在 `WS-02` 中用真机视觉流（`:8080`）完成 6 色 CLAHE-LAB 与圆环参数实拍标定并持久化至树莓派 YAML；
2. 导入实机测试定版的 `scara_actions_manifest.json`（严格对齐 `0°避让 + 90°/180°/270°` 储物盘规范），在剧本总表一键回填各段真实 `dwell_ms`；
3. 验证工作点 `ARM_OFFSET` 混合智能校准（`<= 25mm / 3°` SCARA 直接补偿，超限触发底盘微调 + 里程计修正）在 `WS-02` 验收流水与 `WS-03` FSM 卡片中的端到端状态同步。

---

### 主题 4（P2 · 决赛冲刺）：实车黑匣子压测 & 决赛变题演练
1. 实车复测新版 `A(0.290, 2.110) / C(2.110, 2.110) / R=0.20m` 与已修复零碰撞的 `[02] P2 STD`，对比 50Hz 黑匣子确认左上/右上弯道 CTE 显著下降；
2. 利用剧本总表「决赛反转工艺链」演练非标准工艺流程（如粗加工抓地面 → 暂存放并抓回 → 原料放转盘），验证 `task_word` 32-bit 编解码与下位机 `vms_station_exec.c` 100% 同步。

---

## 三、核心通信契约速查（三端对齐红线）

### 1. CYQM 坐标系转置 & 5×5 真实场地对照（绝不可弄反！）
- **转置公式**：
  $$x_{\text{world}} = \frac{y_{\text{radar}}}{1000}, \quad y_{\text{world}} = \frac{x_{\text{radar}}}{1000}$$
  - 校验点 1：CYQM 启停区 1 `(150, 2250)` → 我方右下 P1 `(2.250, 0.150) m`
  - 校验点 2：CYQM 启停区 2 `(150, 150)` → 我方左下 P2 `(0.150, 0.150) m`
- **真值判定原则**：以我方真实场地 **`[550, 450, 400, 450, 550] mm`** 矩形为准，**优先用转置后的毫米坐标判障**，仅无坐标时用 CYQM 12 个奇数蛇形格（`1:G-H, 3:H-I, 5:F-I, 7:E-H, 9:D-G, 11:D-E, 13:E-F, 15:C-F, 17:B-E, 19:A-D, 21:A-B, 23:B-C`）兜底。

### 2. 新增/扩展 JSON 帧一览（单行 JSON + `\n`，上限 2048 B）
```jsonc
// (1) 上位机 → H7：发车触发（扩展可选字段，向后兼容）
{"ver":"1.0","type":"START","seq":101,"ts":1700000000,"data":{"parking":1,"route_idx":0,"lidar":1,"servo_ms":300,"timeout_ms":3500}}

// (2) H7 → 上位机：雷达伸出/扫描进度/兜底事件
{"ver":"1.0","type":"LIDAR_STATUS","seq":102,"ts":12050,"data":{"stage":"scanning","frame":8,"total":14}}
// stage 取值: "extending" | "scanning" | "locked" | "fallback"

// (3) H7 → 上位机：14 圈锁果完整障碍（原生整数，不需 H7 做坐标变换）
{"ver":"1.0","type":"LIDAR_SCAN","seq":103,"ts":13400,"data":{"zone":1,"scan_seq":7,"ok":1,"grids":[3,21],"obs":[{"x_mm":240,"y_mm":1620,"grid":3,"conf":95,"hits":14},{"x_mm":2080,"y_mm":780,"grid":21,"conf":92,"hits":13}]}}

// (4) 上位机 → H7：RAM 极速整圈下发（不擦 W25Q64 Flash）
{"ver":"1.0","type":"ROUTE_BEGIN","seq":104,"ts":13420,"data":{"group_id":0,"persist":0,"seg_count":8,"parking":1,"start_x":2.25,"start_y":0.15,"start_yaw":3.1416}}
// ... 紧跟 8 条现有 ROUTE_SEG (idx: 0..7) ...
{"ver":"1.0","type":"ROUTE_COMMIT","seq":113,"ts":13560,"data":{"group_id":0,"persist":0,"auto_run":1}}
```

---

## 四、开发约束与发布验收红线
1. **代码与测试**：每次改动必须跑通 `npm run check`（`tsc -b && vitest run && vite build && build-ota-bundle --builtin-meta-only`），保持 0 TypeScript 错误、全部单测 100% 绿灯；
2. **Git 子树推送规范**：独立 GitHub 仓库 `path-planning-gh` 只跟踪 `path-planning/` 子目录，推送时必须使用 `git subtree split --prefix=path-planning HEAD` + 临时 worktree 线性 `cherry-pick` 到 `path-planning-gh/main`，禁止强推外层 monorepo；
3. **风格红线**：严守 P5 × 构成主义重工业视觉体系（宣传红 `#cc0000` / 墨黑 `#1a1a1a` / 旧纸 `#f2e8d5` / 工业金 `#d4a843`，零圆角硬边投影、离线字体、不增重型外部依赖）。
