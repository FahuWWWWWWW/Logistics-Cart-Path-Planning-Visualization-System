# 2027 工创赛 STM32H7 下位机固件 · 下一阶段开发交接文档

> **对齐上位机版本**：`path-planning v2.5.0`  
> **适用对象**：STM32H7 嵌入式固件研发队友，或**直接整份投喂给 MCU 固件 AI 对话窗口开工**  
> **硬件架构**：STM32H7 主控 + 创源启明（CYQM V1.3）智能雷达（UART 直连 H7）+ 雷达伸收舵机 + 车载树莓派 7 寸触控屏（唯一赛场发车触发源）。

---

## 一、已稳定封板的底盘能力（切勿破坏）

经上一轮 50Hz 黑匣子 × 10Hz 录包交叉验证，当前固件 `firmware/gcLogisticCar_h7` 以下模块已稳定封板：
- **底盘纯运动本体**：`P1 STD (0.88 m/s)` 整圈 8 段实测 `34.18 s`（与上位机仿真偏差仅 `+0.35%`），全 8 段到站误差 `≤ 10 mm`、航向误差 `≤ 0.7°`、`A(0.290, 2.110) / C(2.110, 2.110) / R=0.200 m`；
- **栈安全与刹停看门狗**：`chassis_route_store.c` 已改为静态 `s_io_img`（全工程最大任务栈帧 `≤ 520 B`）；到点 `+20/+40 ms` 二次硬刹 + `IDLE/DONE` 空转保护已生效；
- **四轮相电流与状态复位**：`bsp_can_zdt.c` `0x27 (S_CPHA)` 实时相电流已上线至 `HW_DIAG`；完赛/中止/失败统一 `VMS_SetMatchReady()` 将 `match_phase` 复位回 `1 (READY)`。

---

## 二、下一阶段 4 大固件开发主题（按优先级排序）

### 主题 1（P0 · 最高优先级）：创源启明 CYQM V1.3 雷达驱动 + 舵机伸收 + `LIDAR_SCAN` 上报
> **物理接线**：雷达 UART（3.3V TTL）直连 STM32H7 独立串口，**`115200 bps，8N1，无流控`**；雷达 **5V 独立稳压供电**，仅 `TX/RX/GND` 接 H7（严禁 5V 接 3.3V IO，必须共地）；DMA/中断 RX 环形缓冲 **`>= 512 B`**。

#### 1.1 CYQM 协议 v6 帧规格（源自《雷达调用与使用说明 V1.3》）
- **编码与分帧**：原始帧经 **COBS 编码** 后末尾追加 `0x00` 分隔符；解码失败时丢弃至下一个 `0x00` 重新同步，**不得关闭串口或阻塞任务**。
- **COBS 前原始帧（小端序 `<`）**：
  ```text
  magic[2] ("LR" = 0x4C 0x52)
  | version[1] (固定 0x06)
  | node_id[1] (单雷达默认 1；0 仅广播 STOP；255 无效)
  | type[1]
  | sequence[2] (uint16 发送递增)
  | payload_length[2] (uint16, 必须 <= 224)
  | payload[N]
  | crc16[2] (CRC16-CCITT: 初值 0xFFFF, 多项式 0x1021, 不反射, 不异或, 覆盖 magic..payload)
  ```
- **严格白名单（仅用以下必需命令/事件，绝不开启点云 `0x19`！）**：
  - `0x01 CMD_HELLO`（空） → `0x81 EVT_HELLO`（13B: `<BBBBhhHBH>` 校验 `protocol==6`、`zone`）+ `0x82 EVT_ACK`（2B: `<BB command, result>`，`result==0` 成功）
  - `0x02 CMD_HEARTBEAT`（空） → **无回复**，连接期每 `500 ms` 发送一次
  - `0x04 CMD_STOP`（空） → 终止当前扫描，保留连接与心跳
  - `0x05 CMD_SELECT_ZONE`（`<B zone>`，`1` 或 `2`） → 必须收到成功 `EVT_ACK` + `zone` 匹配的新 `EVT_HELLO`
  - `0x07 CMD_SCAN_LOCKED`（空） → **发车核心命令：执行单次 14 圈完整障碍扫描**
  - `0x13 CMD_GET_PERSISTED_STATE`（空） → `0x8E EVT_PERSISTED_STATE`（握手必做步骤）
  - `0x83 EVT_STATUS`（5B: `<BBBBB status, mode, running, frame_count, overflow>`）：`frame_count` 为 `0..14`，`status == 4` 表示结果锁定完成，`overflow == 1` 本次结果作废！
  - `0x8D EVT_OBSTACLE_GRID`（`5 + count` B: `<IB scan_sequence, count>` + `uint8[count]`）：`0..24` 方格号，`0xFF` 为区外
  - `0x87 EVT_RESULT`（`8 + obstacle_count * 8` B: `<IBBBB scan_sequence, frame_count, locked, overflow, obstacle_count>` + 每障碍 `<hhBBH x_mm, y_mm, frame_hits, confidence_percent, point_count>`）

#### 1.2 开机后台握手与保活（绝不等按下 START 才连雷达！）
1. 上电后由低优先级雷达任务自动完成：
   `CMD_HELLO(0x01)` → 等 `EVT_HELLO(ver=6)` & `EVT_ACK` → `CMD_GET_PERSISTED_STATE(0x13)` → 若 `zone == 0` 发 `CMD_SELECT_ZONE(1或2)`；
2. 连接建立后每 `500 ms` 发 `CMD_HEARTBEAT(0x02)`，每 `2000 ms` 补发一次 `CMD_HELLO(0x01)` 验活；连续 `5 s` 无回复则清空半帧自动重连；
3. **禁止开启点云**（`CMD_SET_POINT_CLOUD_OUTPUT` 永远为 `0`），防止 115200 串口被点云打爆。

#### 1.3 启停区 START 发车闭环时序（严格对齐 7 寸屏）
```text
[收到上位机/7寸屏 START {parking, route_idx, lidar, servo_ms, timeout_ms}]
   ├─ lidar == 0 → 直接按 Flash/当前槽发车（保持 100% 向后兼容）
   └─ lidar == 1 →
       1. 底盘保持硬刹锁死；
       2. 若当前雷达 zone != parking，先发 CMD_SELECT_ZONE(parking) 并确认；
       3. 控制雷达舵机旋至「伸出扫描位」，延时 servo_ms (默认 300ms)；
          上报上位机: {"ver":"1.0","type":"LIDAR_STATUS","seq":...,"data":{"stage":"extending","frame":0,"total":14}}
       4. 向雷达发 CMD_SCAN_LOCKED (0x07)：
          - 收到 EVT_STATUS.frame_count 变化时上报 LIDAR_STATUS(stage:"scanning", frame:N, total:14)
          - 收齐同 scan_sequence 的 EVT_OBSTACLE_GRID + EVT_RESULT，校验数量一致 && overflow==0 && status==4
       5. 立即做两件事（并行节省 300ms！）：
          a) 原样打包整数上报单帧 JSON（H7 不做浮点坐标变换！）：
             {"ver":"1.0","type":"LIDAR_SCAN","seq":42,"ts":12345,"data":{"zone":1,"scan_seq":7,"ok":1,"grids":[3,21],"obs":[{"x_mm":240,"y_mm":1620,"grid":3,"conf":95,"hits":14}]}}
          b) 同步控制舵机「收回到安全藏匿位」
       6. 等待上位机 ~150ms 内回传 ROUTE_BEGIN(persist:0) + ROUTE_SEG(0..7) + ROUTE_COMMIT(auto_run:1)，
          确认舵机已收回后立即按 RAM 新路线槽起跑！
       7. ⚠️ 超时兜底（防趴窝红线）：
          若 14 圈扫描超时 / overflow==1 / EVT_ERROR，或上报 LIDAR_SCAN 后超过 timeout_ms (默认 3500ms) 未收到 ROUTE_COMMIT：
          → 发 CMD_STOP(0x04) → 强制收回舵机 → 上报 LIDAR_STATUS(stage:"fallback") → 自动退化执行 W25Q64 Flash 默认路线直接发车！
```

---

### 主题 2（P0 · 极速收路）：`ROUTE_BEGIN / ROUTE_COMMIT` 支持 RAM 活动槽（不擦 Flash）
- **原因**：W25Q64 扇区擦除 + 写入耗时数百毫秒且磨损 Flash；启停区扫障后需要 `~150 ms` 极速收完 8 段路径直接发车。
- **改动要求（100% 向后兼容）**：
  1. `ROUTE_BEGIN` 解析新增可选整型字段 **`"persist"`**（缺省为 `1`）：
     - `persist == 1`：保持现有逻辑，收完 `ROUTE_COMMIT` 写入 W25Q64 Flash；
     - `persist == 0`：仅写入静态 RAM 活动路线槽（`s_ram_route_img`），**跳过 Flash 擦写**，直接返回 `ACK(status:0)`；
  2. `ROUTE_COMMIT` 解析新增可选字段 **`"auto_run"`**（缺省为 `0`）：
     - 当 `persist == 0 && auto_run == 1` 时，待雷达舵机收回完毕后自动调用底盘起跑函数执行 RAM 活动槽（无需再额外等一轮 `START`）；
  3. 同步确保 **`RESET`** 帧可随时将状态机、雷达等待计时与活动槽状态干净复位回 `READY`，配合树莓派 7 寸屏【复位 / 重开新圈】按钮连续复跑。

---

### 主题 3（P1 · 整机合流）：2.1 SCARA 动作组 & 视觉 `ARM_OFFSET` 实车联动
1. 对齐《物流车 2.1.STEP》最新舵机零偏置规范：**储物盘 `0°` 正前避让、`90°(S1) / 180°(S2) / 270°(S3)` 三槽对接**，Z 轴升降 5 档（`15°巡航 / 55°载台 / 65°转盘 / 85°二层 / 120°地面`）；
2. 核对 `vms_station_exec.c` 中 32-bit `task_word` 解码与 `ARM_OFFSET` 混合智能阈值（`25 mm / 3°`），确保实车工作点与上位机剧本总表及 `WS-02` 验收流水一致；
3. 补齐并确认 `SCARA_STATE` 与 `FSM_STATE` 周期/事件上报，使上位机 `WS-03` 一屏诊断台与树莓派 7 寸屏实时显示当前步骤与阻塞原因。

---

### 主题 4（P2 · 赛场标定红线）：CYQM 官方上位机赛前标定清单
用创源启明官方上位机（《上位机操作说明 V1.3》）标定真机雷达时，**必须按以下 4 条执行**：
1. **方格布局对齐真实赛场**：在「路径 → 方格布局」将中心 12 号格设为 **`400×400 mm`**、外环 550mm 走廊与四角设为 **`550 mm`**、4 个加工台格（`6 / 8 / 16 / 18`）设为 **`450×450 mm`** 并标为「永久障碍」后点「发送并保存」——与我方 `550/450/400/450/550 mm` 赛场 **0 mm 误差完全重合**；
2. **双区独立校准**：启停区 1 与启停区 2 必须分别执行「两点校准（14 圈）」并保存（手册强调两区独立保存，互不推导）；
3. **安装朝向**：雷达后方物理扫描死区必须朝向场地外墙，且伸出高度确保水平无晃动；
4. **坐标系无需 MCU 处理**：CYQM 启停区 1 为 `(150, 2250)`、启停区 2 为 `(150, 150)`，与我方世界系为严格 X/Y 转置（$x_w = y_r/1000,\; y_w = x_r/1000$），统一由上位机/树莓派端转换，MCU 保持零浮点原样透传整数即可。

---

## 三、联调验收检查清单
- [ ] `cmake --build` 0 Error / 0 Warning，确认新增 CYQM 接收缓冲与静态 RAM 路线槽无 FreeRTOS 任务栈溢出；
- [ ] 上电 2 秒内自动完成 CYQM `HELLO → PERSISTED_STATE → SELECT_ZONE` 与 `500ms` 心跳保活，断线 5 秒可自动重连；
- [ ] 收到 `START(lidar:1)` 后舵机平稳伸出 → 14 圈锁果 → 正确打印单行 `LIDAR_SCAN` JSON 并同步收回舵机；
- [ ] 收到 `ROUTE_BEGIN(persist:0)` + 8 段 `ROUTE_SEG` + `ROUTE_COMMIT(auto_run:1)` 在 `≤ 250 ms` 内写入 RAM 并起跑（不擦 Flash）；
- [ ] 拔掉雷达或阻断上位机回包后，超过 `3.5 s` 自动收回舵机并无缝退化跑 Flash 默认路线，绝不卡死。
