# GC-2027 上位机 `v2.6.0` ↔ STM32H7 固件进度同步文档

> **用途**：供电控/固件开发同学（或直接投喂 MCU 固件 AI 对话窗口）一次性对齐上位机近期 `Sprint 1~3`、`WS-01 ~ WS-05` 规范化以及 `v2.6.0` 封板的全部改动、协议实测状态与后续预留核查项。  
> **红线声明**：本次全部上位机迭代均**未改动** `src/core/constants.ts`、`firmware/gcLogisticCar_h7/` 与外层 `Vision/`；Run 19 已封板的 `D/E/F/B/QR` 坐标、`WORLD_ZONES` 及抗打滑标定常量 1:1 保持不变。

---

## 一、双端封板基线速览

| 端侧 | 当前版本 / 基线 | 关键指标与状态 |
| :--- | :--- | :--- |
| **上位机** (`path-planning`) | **`v2.6.0`**（`master @ 1543d17` / GH `main @ 98b58ce`） | `WS-01 ~ WS-05` 五大工作台 + 树莓派 7 寸赛场独立舱 + `:8899` 串口桥 + 视觉模板；`npm run check` **20 文件 / 98 项单测全绿** |
| **下位机** (`firmware/gcLogisticCar_h7`) | Run 19 纯底盘定型 + 统一 JSON 闭环 | 纯动 `35.64 s`、`8/8` 段误差 `≤ 2 mm`；`USART1 921600 / USB-CDC 115200` 统一 JSON 协议已全量上线（`SCARA_CTRL`、`LIDAR_CTRL`、`MANUAL_VEL`、`REQ_RC`、`REQ_DIAG` 等） |
| **视觉侧** (`integrations/vision/`) | `vision_fsm_template.py` + `VISION_HANDOFF.md` | 内建 `VisionStreamer (:8080)`、`DualHeightMapper`（3×3 Homography）、`H7BridgeClient (:8899)`；已对齐 H7 `FIND_BLOCK` 真实字段 |

---

## 二、上位机近期 6 大核心改动（MCU 视角摘要）

### 1. 工作台规范化（`WS-01 ~ WS-05`）与 `:8899` 单线三端共享
- 全站 5 个独立懒加载工作台已统一编号、侧栏短名、报头与内嵌 `[? 说明]` 矢量图示手册：
  - **`WS-01` 底盘路径与实车联调台**（`路径`）
  - **`WS-02` 树莓派视觉流与调参台**（`视觉`）
  - **`WS-03` 并联 SCARA 直控与标定台**（`SCARA`）
  - **`WS-04` 整车状态机与硬件诊断台**（`诊断`）
  - **`WS-05` HT-10A 遥控监视与应急挪车台**（`遥控`）
- **多端共享写锁在树莓派 Node 串口桥（`:8899`）侧实现**（`1 主控 + N 只读围观`），MCU 侧无需改任何多客户端逻辑；`EMERGENCY_STOP` 与只读 `REQ_*` / `SCARA_CTRL(status)` 永不拦截。

### 2. 树莓派 7 寸赛场屏升级（雷达看门狗 + 发车分级软门禁）
- **修复雷达超时提前误报**：7 寸屏前端兜底定时器放宽至 `Math.max(timeoutMs + 6500, 10000)`，且每次收到 `LIDAR_STATUS(stage:"extending"|"scanning")` 都会续命看门狗，彻底适配真机 14 圈扫描与 overflow 自动重扫 1 次。
- **新增发车分级软门禁（防唯一启动机会误发且绝不死锁）**：
  - 连上 H7 且处于待命态 `ready` 时，7 寸屏会按 `80 / 160 / 240 ms` 间隔静默串行发一次 `REQ_DIAG` → `SCARA_CTRL(status)` → `LIDAR_CTRL(status)`；
  - 正常态零占地（底栏显示 `24.xV · 300✓`），按住 **`0.5 s`** 发车；
  - 检测到 `batt_v < 21.6V` / `!hwt_ok` / `SCARA fault_code != 0 || fsm == 5` / `online_l && online_r && !folded_safe` / `servo_ext == 1` 时，自动弹出 **`[收臂入框]`** / **`[收回齿条]`** 大触控钮，并将发车键切为 **`异常预警 · 按住 1.2s 强发`**。

### 3. `WS-02` 视觉预设、6 色 LAB 串扰体检、离线调图与对接模板
- 上位机新增 3 套光照预设档案（热切并可全量同步树莓派）、15 对 6 色 LAB 盒子零重叠体检、浏览器本地 `≤640px` 离线静态图回放调参；
- 交付 [vision_fsm_template.py](file:///e:/Learning/Competition/GC_Competition/2027_GC_C/path-planning/integrations/vision/vision_fsm_template.py) 与 [VISION_HANDOFF.md](file:///e:/Learning/Competition/GC_Competition/2027_GC_C/path-planning/integrations/vision/VISION_HANDOFF.md)，视觉通过 `H7BridgeClient(:8899)` 轮询 H7 的 `FIND_BLOCK {color, mode, surface, op}` 并回发 `ARM_OFFSET`，**不再直占 `/dev/gc_mcu`**。

### 4. `WS-03` 并联 SCARA 22 组中文动作台、5 点透视标定与闭环验靶
- **22 组全中文 5 分类动作库**（`板载4 / 安全4 / 单点10 / 标定2 / 决赛2+自定`）：
  - 板载动作组直发 `SCARA_CTRL(run_action, action_id: 0..3)`；
  - 半错峰折展直发 `SCARA_CTRL(fold|unfold)`（对齐固件 `overlap_delay=0.45, ω=5.0, α=15.0, ~1.31s`）；
  - 单点/标定/决赛自定义动作走上位机步进直推 `tray(slot)` + `xy(x_mm, y_mm)` 并轮询 `SCARA_STATE.busy`；
- **3×3 Homography 透视标定**：矩阵求解与留一法（LOO）剔坏点全部在上位机与树莓派 `DualHeightMapper` 内完成，MCU 仍仅接收毫米级 `ARM_OFFSET`，**零浮点矩阵开销**；
- **视觉 → SCARA 一键闭环验靶**：蓝图实时叠加 `EE → EE+(dx,dy)` 偏移矢量箭头与 IK 安全色标，支持一键对准 XY、统计 1 环（`≤1.5mm`）命中率、`总体 RMS` 与 `±重复RMS`。

### 5. `WS-04` 11 项全车主动体检 + 整圈 4 泳道黑匣子时间轴
- **一键 10 秒全车主动体检**：按 `70 ms` 间隔串行发 `REQ_DIAG` → `REQ_RC` → `SCARA_CTRL(status)` → `LIDAR_CTRL(status)`，并探测视觉服务；红/黄项自带一步快捷修复（`半错峰收拢`、`一键清错`、`收回检录`、`复位恢复`、`重探视觉`）；
- **整圈赛程 4 泳道黑匣子时间轴**：后台常驻订阅 `telemetryStore`，进入 `match_phase == 2` 自动开录、退出自动封包；自动边沿打点 `guard_hit == 1`、`batt_v < 21.6V`、`RC_MANUAL / RC_ESTOP`、`ACK(status:1)`、`FSM_STATE.blocked_by >= 1.5s`，右侧附 `2.4×2.4m` 迷你场地轨迹定位预览。

### 6. `WS-05` 键盘 WASD / 小陀螺挪车与 HT-10A SBUS 10 通道监视
- 修复了旧版 `TELEMETRY` 10Hz 触发 React cleanup 误杀清键的问题；
- `MANUAL_VEL` 默认 `ttl_ms` 由 `300` 调至 **`450`**（配合固件平滑减速斜坡抗无线丢包，松键仍立即补发全零停车）；
- 小陀螺模式直接复用固件已有的 `frame:"field"` 实时 IMU 航向解耦，**无需改动固件**。

---

## 三、双端 JSON 协议逐帧对齐核查表（基于源码实测）

| 帧类型 | 方向 | 固件实现位置 (`firmware/gcLogisticCar_h7/Task/`) | 对齐状态 |
| :--- | :---: | :--- | :---: |
| `START` (`parking`, `route_idx`, `lidar`, `servo_ms`, `timeout_ms`) | TX | `Comm/json_protocol_dispatch.c` | ✅ 1:1 兼容 |
| `ROUTE_BEGIN` / `ROUTE_SEG` / `ROUTE_COMMIT` (`persist:0`, `auto_run:1`) | TX | `Comm/json_protocol_dispatch.c:720-850` | ✅ 1:1 兼容 |
| `TELEMETRY` (`vol`, `match_phase`, `picked`, `placed`, `odom_x/y`, `yaw`, `rc_online`, `rc_mode`) | RX | `VMS/T0_VMS.c:320-355`（10Hz） | ✅ 1:1 兼容 |
| `REQ_DIAG` → `HW_DIAG` (`batt_v`, `imu_temp_c`, `hwt_ok`, `wheel_rpm`, `wheel_curr_ma`, `arm_temp_c`, `fault_flags`) | 双向 | `Comm/json_protocol_dispatch.c:420-515` | ✅ 1:1 兼容 |
| `FSM_STATE` (`state`, `step_idx`, `sub_step`, `blocked_by`, `elapsed_ms`, `error_msg`) | RX | `VMS/T0_VMS.c:75-135`（事件驱动） | ✅ 1:1 兼容 |
| `LIDAR_CTRL` (`extend`/`retract`/`calibrate`/`status`) → `LIDAR_CALIB` (`ok`, `online`, `fw`, `z1/z2`, `servo_ext`, `residual_mm`) | 双向 | `Comm/json_protocol_dispatch.c:878-936` + `bsp_cyqm_lidar.c:507-575` | ✅ 1:1 兼容 |
| `LIDAR_STATUS` / `LIDAR_SCAN` | RX | `bsp_cyqm_lidar.c:507` | ✅ 1:1 兼容 |
| `MANUAL_VEL` (`vx`, `vy`, `wz`, `frame:"body"\|"field"`, `ttl_ms`) | TX | `Comm/json_protocol_dispatch.c:942-985` | ✅ 1:1 兼容 |
| `REQ_RC` → `RC_STATE` (`online`, `failsafe`, `rx_inv`, `frames`, `mode`, `frame`, `speed_pct`, `ch[10]`) | 双向 | `Comm/json_protocol_dispatch.c:988` | ✅ 1:1 兼容 |
| `SCARA_CTRL` (`status`/`enable`/`disable`/`clear_err`/`stop`/`jog`/`goto`/`xy`/`fold`/`unfold`/`save_zero`/`set_zoff`/`set_pid`/`run_action`/`tray`) | TX | `Comm/json_protocol_dispatch.c:1012-1215` | ✅ 1:1 兼容 |
| `SCARA_STATE`（基础位姿 + `fsm`/`last_res`/`online_*`/`en_*`/`tau_*`/`err_*`/`temp_*`/`kp`/`kd`/`ki`/`zoff_*`/`tray_deg`/`folded_safe`/`guard_hit`/`action_*`） | RX | `Arm_Scara/arm_scara_task.c:1556-1604`（在线 5Hz） | ✅ 1:1 兼容 |
| `TASK_CODE` (`digits` / `code` / `groups`) | TX | `Comm/json_protocol_dispatch.c:1265-1365` | ✅ 1:1 兼容 |
| `FIND_BLOCK` (`color`, `mode`, `surface`, `op`) → `ARM_OFFSET` (`found`, `dx_mm`, `dy_mm`, `delta_theta_deg`, `mode`) | 双向 | `VMS/vms_station_exec.c:371-388` + `json_protocol_dispatch.c:615-668` | ✅ 已对齐模板 |

---

## 四、MCU 侧接下来仅需核查 / 预留的 4 个细节点

1. **Z 轴升降 (`PE13`) 与夹爪 (`PA2`) 装车后的 `SCARA_CTRL` 扩展预留**
   - 目前 [arm_scara_cfg.h](file:///e:/Learning/Competition/GC_Competition/2027_GC_C/firmware/gcLogisticCar_h7/Task/Arm_Scara/arm_scara_cfg.h) 中 `ARM_LIFT_SERVO_ENABLE` 与 `ARM_GRIPPER_SERVO_ENABLE` 均为 `0U`；
   - 结构定型置 `1U` 后，建议在 `handle_scara_ctrl` 顺手增加 `{"action":"lift","deg":55,"move_ms":220}` 与 `{"action":"grip","open":1,"move_ms":160}`，并在 `ArmScara_SendStateJson` 中回填真实 `z_mm` 与 `gripper_open`（上位机无需改框架即可直显与联控）。

2. **突发串行查态下的 TX 环形缓冲核查**
   - 上位机 `WS-04` 一键体检（`70ms` 间隔）和 7 寸屏待命预查（`80ms` 间隔）会在 `~250ms` 内连续请求：`REQ_DIAG` → `REQ_RC` → `SCARA_CTRL(status)` → `LIDAR_CTRL(status)`；
   - 合计回包 `HW_DIAG + RC_STATE + SCARA_STATE + ACK + LIDAR_CALIB + ACK` 约 **`700 ~ 900 B`**（叠加 10Hz `TELEMETRY`），请确认 `T5_Comm` 的 USART1/USB-CDC TX 环形缓冲足够大且非阻塞，避免偶发丢行或半包粘连。

3. **完赛 / 中止时 `match_phase` 与 `FSM_STATE` 收尾一致性**
   - `WS-04` 黑匣子严格依赖 `TELEMETRY.match_phase`（`2` 开录、回 `1` 自动封包）和 `FSM_STATE.blocked_by`（持续 `>=1.5s` 自动黄三角预警）；
   - 请核查非阻塞跑图在正常完赛、`RESET`、`EMERGENCY_STOP` 后均已将 `match_phase` 归 `1`（或 `3`）且清空 `blocked_by`，避免黑匣子漏封包或误报阻塞超时。

4. **纯底盘盲跑（未接双达妙电机）时的 `SCARA_CTRL(status)` 静默兼容**
   - 7 寸屏发车软门禁 `evaluatePiLaunchGate` 仅在 `online_l && online_r` 时才判定 `folded_safe`，但只要 `fault_code != 0 || fsm == 5` 就会触发告警；
   - 请确认拆臂纯跑底盘时，响应 `SCARA_CTRL(status)` 保持 `online_l=0, online_r=0, fault_code=0`，不会把“未插机械臂”误报成故障码锁红。

---

## 五、直接复制给 MCU 固件 AI 窗口的同步提示词

```text
【上位机 v2.6.0 进度同步与 4 项轻量核查请求】

上位机 path-planning 已完成 v2.6.0 封板并推送远端（main @ 98b58ce，20 文件 / 98 项单测全绿），未改动 Run 19 的 D/E/F/B/QR 坐标、WORLD_ZONES 与固件代码；详情见 `path-planning/docs/MCU_SYNC_V2_6_0.md`。

本次升级全部复用现有 JSON 协议，你只需按以下 4 点做一次轻量核查（无需大改架构）：
1. 【TX 缓冲核查】WS-04 一键体检和 7 寸屏待命预查会在 ~250ms 内按 70~80ms 间隔串行发送 REQ_DIAG / REQ_RC / SCARA_CTRL(status) / LIDAR_CTRL(status)，连同 ACK 与 10Hz TELEMETRY 合计回包约 700~900 B，请核查 T5_Comm 的 TX 缓冲与 USB/USART1 非阻塞发送不丢行、不截断；
2. 【黑匣子边界核查】WS-04 4 泳道黑匣子依赖 TELEMETRY.match_phase（进 2 开录、退 2 封包）和 FSM_STATE.blocked_by（>=1.5s 自动打点），请确认完赛 / RESET / 中止时 match_phase 正确归 READY 且清空 blocked_by；
3. 【纯底盘兼容核查】7 寸屏发车软门禁在 fault_code != 0 或 fsm == 5 时会弹出异常预警并把发车键延长到 1.2s，请确认未接双达妙电机时 SCARA_CTRL(status) 回报 online_l=0, online_r=0, fault_code=0（不误报故障）；
4. 【后续预留】等 Z 轴升降 (PE13) 与夹爪 (PA2) 装车将 ARM_LIFT_SERVO_ENABLE / ARM_GRIPPER_SERVO_ENABLE 置 1U 后，建议在 handle_scara_ctrl 补充 action:"lift" 和 action:"grip" 并回填真实 z_mm / gripper_open 到 SCARA_STATE。

核查后若有改动请编译 Debug 确认 0 Error，并回告最终改动摘要。
```
