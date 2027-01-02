# GC-2027 视觉算法接入交接指南（`vision_fsm_template.py`）

> 给视觉同学的零门槛对接说明：只需要把现有 `Vision/` 里的检测算法填进模板预留的 3 个函数里，就能直接享受到 **WS-02 实时流/光照预设/6色体检/离线调图**、**WS-03 5点透视标定/闭环验靶** 以及 **树莓派单线串口零冲突共享**。

---

## 一、核心架构铁律（严禁踩坑）

```
  USB 摄像头 ──► vision_fsm_template.py (:8080) ◄──► 上位机 WS-02 / WS-03 (PC / 7寸屏)
                        │
                        │ HTTP JSON (H7BridgeClient)
                        ▼
               Node 串口桥 (:8899)  ◄──►  STM32H7 (/dev/gc_mcu)
                        ▲
                        └──► 树莓派 7 寸驾驶舱 + 远程 PC 共享同一根线
```

- **绝对禁止在 Python 里用 `pyserial` 直接打开 `/dev/gc_mcu`**（会导致上位机 7 寸屏和远程 PC 全部断连！）。
- 所有与 STM32H7 的交互统一走 `H7BridgeClient("http://127.0.0.1:8899")`：
  - `bridge.poll_rx()`：增量读取 H7 发来的 `FIND_BLOCK` / `FIND_RING` 指令；
  - `bridge.get_task_code()`：读取独立扫码串口已校验好的 2027 四组任务码；
  - `bridge.send_arm_offset(dx_mm, dy_mm, found=True)`：下发视觉偏差给 H7。

---

## 二、1 分钟无车本地自测

在电脑上直接启动合成测试画面（不需要摄像头、不需要树莓派）：

```bash
python integrations/vision/vision_fsm_template.py --mock-cam
```

启动后打开上位机：
1. 切到 **`WS-02 树莓派视觉流与调参台`**，地址填 `http://127.0.0.1:8080` 点连接 → 即可看到 30fps 合成色块与圆环、点击吸管取色、切换 6 色 LAB 掩膜与光照预设；
2. 切到 **`WS-03 并联 SCARA 直控与标定台`** → 2D 俯视蓝图会实时画出 `EE → 目标` 偏移矢量箭头与径向误差 `r=X.Xmm`。

---

## 三、3 步把现有 `Vision/` 算法迁入模板

打开 [vision_fsm_template.py](file:///e:/Learning/Competition/GC_Competition/2027_GC_C/path-planning/integrations/vision/vision_fsm_template.py)，按注释替换这 3 个函数即可：

| 替换函数 | 对应旧模块 | 输入 / 输出约定 |
| :--- | :--- | :--- |
| `apply_camera_isp(cap, isp)` | 摄像头初始化 | 接收 `WS-02 → ISP` 的 `auto_exposure / exposure / auto_wb / wb_temp / gain`，写入 `cap.set(...)` |
| `detect_color_block(frame_bgr, lab_range)` | `RobustColorExtractor` | 输入 BGR 帧与 `{lower, upper}`，返回 `(found, u, v, area, mask)` |
| `detect_target_ring(frame_bgr, ring_params)` | `RingDetector` | 输入 BGR 帧与 `{block_size, c_val, min_area, min_circularity}`，返回 `(found, u, v, circularity, mask)` |

> 其余均已接好：无需再调用旧版 `utils/web_debug_server.py` 或 `utils/serial_comm.py`。

---

## 四、上车联调数据约定

1. **像素 → 物理毫米偏移（`mapper`）**：
   - 模板内置 `DualHeightMapper`，已接入 `/api/vision/mapper`；
   - 电控与视觉同学在 **`WS-03 → 标定归因`** 做完 **5 点 3×3 Homography 透视标定** 后点推送，树莓派会自动热更新并写入 `vision_mapper.json`（无需重启 Python）。
2. **光照预设与防闪烁**：
   - 上场后在 `WS-02 → ISP` **关闭自动曝光并锁定手动曝光**；
   - 点 **`全量同步当前参数至树莓派`** 再点保存，阈值会原子写盘到 `vision_params.json`。
3. **树莓派降温建议**：
   - 树莓派系统安装 `libturbojpeg0` 后，`gc_vision_streamer.py` 会自动启用 ARM64 NEON 硬件加速 JPEG 编码（`/api/vision/health` 的 `encoder` 字段显示 `turbojpeg`）；
   - 无人拉流时 `active_streams == 0`，自动跳过全部 JPEG 编码，比赛主循环零额外负担。
