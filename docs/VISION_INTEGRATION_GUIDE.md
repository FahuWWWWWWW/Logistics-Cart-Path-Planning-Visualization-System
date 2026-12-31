# GC-2027 视觉算法接入与视频流 / 串口桥协同指南

> 本文档面向视觉开发队友，提供**可直接照抄落地**的接入规范。所有接口、字段名与端口均已 1:1 对齐当前车端上位机（`path-planning`）与树莓派 5 实机环境。

---

## 一、车端总览与三条铁律

```mermaid
flowchart LR
    MCU["STM32H7 底盘/SCARA"] <-->|"/dev/gc_mcu (115200)"| NODE["Node 串口桥 :8899"]
    QR["独立扫码模块"] -->|"/dev/gc_qr (9600)"| NODE
    NODE <-->|"ws-bridge / REST"| PI["7 寸屏驾驶舱 (?mode=pi)"]
    NODE <-->|"ws-bridge / 协同锁"| PC["远程 PC 工程台"]
    NODE <-->|"HTTP /api/serial/*"| VIS["视觉主程序 (:8080)"]
    CAM["UVC 摄像头 (/dev/gc_cam)"] -->|"YUY2 640×480"| VIS
    VIS -->|"MJPEG /stream/* + /api/vision/*"| PI
    VIS -->|"MJPEG /stream/* + /api/vision/*"| PC
```

上车打比赛与联调前请务必遵守以下 **3 条车端铁律**：

1. **统一底座**：以 `path-planning/integrations/vision/` 作为车端唯一正式运行底座，无需自行搭建 Flask/FastAPI 或 WebSocket 服务；直接 `import` 现成模块，只把注意力放在识别、标定与时序算法上。
2. **严禁抢串口**：树莓派上的 `/dev/gc_mcu`（`STM32H7`）和 `/dev/gc_qr`（扫码模块）由 Node 串口桥（`:8899`）**唯一独占**。视觉程序**严禁**使用 `pyserial` 直接打开 `/dev/gc_mcu` 或 `/dev/ttyACM*`，一律通过 `H7BridgeClient("http://127.0.0.1:8899")` 读写 H7 指令与读取扫码结果。
3. **单实例托管相机**：树莓派端视觉服务统一由 systemd 服务 `gc-vision.service` 托管。手工跑测试脚本前，必须先停服务（`sudo systemctl stop gc-vision.service`），禁止双开抢占 `/dev/gc_cam`。

---

## 二、底座复用清单（`integrations/vision/`）

| 文件 | 职责 | 使用建议 |
| :--- | :--- | :--- |
| `integrations/vision/gc_vision_streamer.py` | 零 Web 框架依赖的 HTTP 串流与共享串口 SDK，内置 `VisionStreamer`（`:8080` MJPEG + REST 调参 + 吸管取色 + 抓拍）和 `H7BridgeClient`（`:8899` 单线共享 H7 串口） | **零改动直接 `import`** |
| `integrations/vision/gc_scara_toolkit.py` | 5 个完全解耦的可插拔组件：`UvcCameraController`、`SixColorClassifier`、`DualHeightMapper`、`TurntableTracker`、`ThreeRingAligner` | 按需复用；任一模块都可随时替换为队友自研算法 |
| `integrations/vision/demo_opencv_streamer.py` | 完整参考入口（含 `--mock` 仿真、`auto` 相机热插拔重探、低频节能与按需提频逻辑） | 建议复制为 `gc_vision_main.py` 后把识别核心替换为正式算法 |

---

## 三、最小接入模板（直接可跑）

```python
#!/usr/bin/env python3
import time
import cv2
import numpy as np

from gc_scara_toolkit import CameraIspConfig, DualHeightMapper, UvcCameraController
from gc_vision_streamer import H7BridgeClient, VisionStreamer


def my_detect_algorithm(frame: np.ndarray, streamer: VisionStreamer):
    """替换为你的正式识别算法，返回 (annotated, mask, target, turntable, align)。"""
    h, w = frame.shape[:2]
    annotated = frame.copy()
    mask = np.zeros((h, w), dtype=np.uint8)

    # 读取网页端实时下发的颜色 / 圆环参数与高度模式
    colors = streamer.get_colors()
    ring_cfg = streamer.get_ring_params()
    target_color = streamer.selected_color
    height_mode = streamer.height_mode  # "high" | "low"

    # TODO: 填入你的识别与标定逻辑
    _ = (colors, ring_cfg, height_mode)
    target = {
        "found": False,
        "mode": "ring" if height_mode == "low" else "color",
        "label": target_color,
        "u": 0.0,
        "v": 0.0,
        "dx_px": 0.0,
        "dy_px": 0.0,
        "phys_x_mm": None,
        "phys_y_mm": None,
    }
    return annotated, mask, target, None, None


def main() -> None:
    cv2.setNumThreads(2)  # 树莓派 5 限线程避免抢占 Node / Chromium CPU

    cam = UvcCameraController(device="/dev/gc_cam", width=640, height=480, fps=30, pixel_format="YUYV", threaded=True)
    cam.open()

    mapper = DualHeightMapper()

    def on_isp_change(isp_dict: dict) -> None:
        cam.apply_isp(CameraIspConfig().update(isp_dict))

    def on_params_change(snapshot: dict) -> None:
        # 可在此热更新你的算法内部阈值/缓存
        pass

    streamer = VisionStreamer(
        port=8080,
        params_save_path="vision_params.json",
        capture_dir="captures",
        on_isp_change=on_isp_change,
        on_params_change=on_params_change,
        pixel_to_mm=lambda u, v: mapper.pixel_to_arm_mm(u, v),
    ).start()

    h7 = H7BridgeClient("http://127.0.0.1:8899", timeout=0.15)
    active_task = None
    last_rx_poll = 0.0

    try:
        while True:
            t0 = time.monotonic()

            # 1) 每 100ms 增量轮询 H7 发来的视觉指令（不会重复消费）
            if t0 - last_rx_poll >= 0.1:
                last_rx_poll = t0
                rx = h7.poll_rx()
                if rx.get("ok"):
                    for item in rx.get("frames", []):
                        frame_obj = item.get("frame", item)
                        ftype = frame_obj.get("type")
                        if ftype in ("FIND_BLOCK", "FIND_RING"):
                            active_task = frame_obj
                        elif ftype == "ARRIVED":
                            # 可按站号切换高位/低位模式或准备下一动作
                            pass

            # 2) 读取相机帧
            ok, frame = cam.read()
            if not ok or frame is None:
                time.sleep(0.05)
                continue

            # 3) 执行算法并推给上位机（无人看网页时 JPEG 编码开销为 0%）
            annotated, mask, target, turntable, align = my_detect_algorithm(frame, streamer)
            streamer.push(
                raw=frame,
                annotated=annotated,
                mask=mask,
                fsm_state="TRACK" if active_task else "IDLE",
                target=target,
                turntable=turntable,
                align=align,
            )

            # 4) 收到 H7 查找请求时回发 ARM_OFFSET（未找到也必须显式报 found=False）
            if active_task is not None:
                if target.get("found") and target.get("phys_x_mm") is not None:
                    h7.send_arm_offset(target["phys_x_mm"], target["phys_y_mm"], found=True)
                    active_task = None
                # 实际业务可加超时阈值（如 2.5s 未找到则 send_arm_offset(0, 0, found=False)）

            # 5) 按需调频：有任务 25fps，有人看流随请求上限，待机无人看流降到 4fps 省电
            if active_task is not None or streamer.active_sim_task != "idle":
                target_fps = 25.0
            elif streamer.active_streams > 0:
                target_fps = min(15.0, max(4.0, streamer.requested_max_fps + 1.0))
            else:
                target_fps = 4.0

            sleep_s = (1.0 / target_fps) - (time.monotonic() - t0)
            if sleep_s > 0.002:
                time.sleep(sleep_s)
    finally:
        streamer.stop()
        cam.close()


if __name__ == "__main__":
    main()
```

### 三路画面插槽说明

`streamer.push(raw=..., annotated=..., mask=..., ...)` 仅保存最新帧引用，无人拉流时 **0% JPEG 编码开销**。

| 视图 | 用途 | 要求 |
| :--- | :--- | :--- |
| `raw` | 原始无叠加 BGR 图像；供 PC `WS-02` 网页吸管取色（`POST /api/vision/sample_lab`）与存数据集 | 必须为纯净原图，勿画框 |
| `annotated` | 叠加目标框、中心十字、偏差文字的调试图；7 寸屏默认拉此路 | 未传时自动回退显示 `raw` |
| `mask` | 二值/三通道分割掩膜图；用于快速排查 LAB 阈值与反光误检 | 可传 `uint8` 单通道或 BGR 图 |

---

## 四、`/api/vision/health` 结构化字段契约

上位机（7 寸屏 & PC `WS-02`）定时轮询 `GET /api/vision/health`。以下字段严格对齐 `src/core/visionClient.ts`：

### 1. `target`（核心目标对象）

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `found` | `bool` | 是否锁定目标（直接驱动 7 寸屏/PC 绿框与 `LOCKED/SEARCH` 状态） |
| `mode` | `str` | `"color"` / `"ring"` / `"qr"` / `"idle"` |
| `label` | `str` | 目标标签（如 `"red_cube"`、`"center_slot"`） |
| `u`, `v` | `float` | 目标中心像素坐标 |
| `dx_px`, `dy_px` | `float` | 相对画面中心的像素偏差（无标定时界面兜底显示） |
| `phys_x_mm`, `phys_y_mm` | `float \| null` | **并联 SCARA 物理偏差（mm）**，优先显示在 7 寸屏与 PC `WS-02` |
| `area` | `float` | 目标轮廓面积（可选） |
| `circularity` | `float` | 圆环圆度 `0~1`（可选，界面直接显示） |
| `ring_count` | `int` | 检测到的圆环数量（可选，界面直接显示） |
| `qr_text` | `str` | 视觉预扫二维码文本（可选，会透传至 7 寸屏等待区提示） |

### 2. `turntable`（可选，高位转盘追踪遥测）

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `omega_deg_s` | `float` | 转盘角速度 `°/s`（正负区分方向） |
| `is_static` | `bool` | 当前是否处于静止停位 |
| `mode` | `str` | `"static"` / `"dynamic"` / `"wait"` |
| `eta_s` | `float \| null` | 预计到达抓取点的剩余秒数 |
| `trigger_ready` | `bool` | 为 `true` 时界面亮绿色 `GRAB` 提示 |

### 3. `align`（可选，低位三环/码垛对准遥测）

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `delta_theta_deg` | `float` | 场地边框偏航角 `Δθ`（`°`） |
| `slots_mm` | `dict` | 如 `{"1": [x, y], "2": [x, y], "3": [x, y]}`，界面直接显示中环坐标 |

---

## 五、`:8080` HTTP 接口与在线调参回调

> 注意：健康检查路由是 **`GET /api/vision/health`**（不是 `/api/health`）。

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /api/vision/health` | 返回 FPS、`active_streams`、`mapper_valid`、`fsm_state`、`target`、`turntable`、`align` |
| `GET /stream/{raw\|annotated\|mask}?fps=20&q=75` | MJPEG 实时流（内置 Encode-Once-Fan-Out 单帧共享编码缓存）；支持 `fps`（1~30）、`q`（30~95）、`w`（可选缩放宽）；Pi 7 寸屏与 PC 三端默认统一拉原生 `640×480 · q=75 · 20fps` 100% 命中共享缓存 |
| `GET /api/vision/snapshot?view=annotated` | 抓拍单张无缓存 PNG |
| `GET /api/vision/params` | 获取当前 `colors`、`ring`、`isp`、`height_mode`、`t_lead_ms`、`preview_mode`、`selected_color`、`show_crosshair` |
| `POST /api/vision/params` | 在线热更新上述任意字段（支持 `ensure_2027_six_colors: true`、`delete_color: "..."`） |
| `POST /api/vision/save` | 将当前参数原子写入 `vision_params.json`（或触发 `on_save` 回调） |
| `POST /api/vision/sample_lab` | 网页吸管取色：`{"u_norm":0.5,"v_norm":0.5,"radius":5}` → 返回均值 `lab`、`hex` 及 `phys_x_mm / phys_y_mm` |
| `POST /api/vision/capture` | 将当前 `raw / annotated / mask` 三图保存至 `captures/` 目录（可传 `{"tag":"red"}`） |
| `POST /api/vision/sim_task` | 桌面单测模拟触发：`task` ∈ `idle / turntable_grab / ring_align / stack_align` |

### 4 个构造函数回调与 `pixel_to_mm`

- `on_params_change(snapshot)`：网页改色阈值、圆环参数、`height_mode`、`t_lead_ms` 后触发，可在此同步更新内部检测器参数。
- `on_isp_change(isp_dict)`：网页改曝光 / 白平衡 / 增益 / 50Hz 防频闪后触发，调用 `cam.apply_isp(...)` 真实写入 V4L2/DirectShow。
- `on_sim_task(req)`：点击 PC 端模拟触发按钮时调用，用于重置转盘滤波器等状态。
- `on_save(snapshot) -> list[str]`：自定义保存路径与格式（例如同步写入你自己的 YAML 配置文件），未传时默认原子写入 `params_save_path`（`vision_params.json`）。
- `pixel_to_mm(u, v) -> (x_mm, y_mm) | None`：挂载后网页吸管取色会自动换算并返回并联臂物理坐标。

`vision_params.json` 默认持久化结构：

```json
{
  "colors": {
    "red_cube": { "lower": [0, 160, 120], "upper": [255, 220, 255] }
  },
  "ring": { "block_size": 19, "c_val": 6, "min_area": 800, "min_circularity": 0.65 },
  "isp": {
    "auto_exposure": true, "exposure": -6,
    "auto_wb": true, "wb_temp": 4600,
    "gain": 0, "anti_flicker_50hz": true
  },
  "height_mode": "high",
  "t_lead_ms": 280
}
```

---

## 六、通过 `:8899` 串口桥与 STM32H7 闭环联调

`H7BridgeClient` 零第三方依赖，仅调用上位机本机 Node 串口桥（`http://127.0.0.1:8899`）：

| 方法 | 作用 |
| :--- | :--- |
| `get_status()` | 查询 `/api/serial/status`，确认 H7 串口桥是否在线及已打开端口 |
| `poll_rx(since_id=None)` | 增量拉取 `/api/serial/rx?since=...`（内部自动维护游标，不重复消费 `FIND_BLOCK / FIND_RING / ARRIVED`） |
| `send_arm_offset(dx_mm, dy_mm, found=True)` | 回发 `ARM_OFFSET`；**未识别到目标时务必调用 `send_arm_offset(0, 0, found=False)`** |
| `send_coord_result(x_mm, y_mm, color="", extra=None)` | 上报 `COORD_RESULT` 物理坐标（mm） |
| `get_task_code()` | 查询 `/api/qr/status`，直接复用独立扫码口已校验的 2027 四组任务码，免去视觉重复扫二维码 |

### 2027 国赛 6 色编号映射（严格对齐任务码）

| 编号 | 标签 | 注意事项 |
| :--- | :--- | :--- |
| `1` | `red_cube` | 常规 LAB 提取 |
| `2` | `yellow_cube` | 常规 LAB 提取 |
| `3` | `blue_cube` | 常规 LAB 提取 |
| `4` | `green_cube` | 常规 LAB 提取 |
| `5` | `black_cube` | **严禁开启全局 CLAHE 亮度拉伸** |
| `6` | `cyan_cube` | **严禁开启全局 CLAHE 亮度拉伸** |

---

## 七、树莓派 5 算力与散热纪律

1. **按需调频（最重要）**：无人拉流且处于 `IDLE` 时将主循环休眠降频至 `4~6 fps`；收到 H7 触发指令或 `streamer.active_streams > 0` 时提频至 `12~30 fps`。
2. **采集参数锁死**：优先请求 `YUY2 640×480 @ 30fps` + `cv2.CAP_PROP_BUFFERSIZE = 1`（杜绝读到 2~3 帧前的陈旧画面与 JPEG 色度模糊）。
3. **限制 OpenCV 线程**：入口处调用 `cv2.setNumThreads(2)`，给 Node `:8899` 与 7 寸屏 Chromium 留足余量。
4. **固定相机别名与热插拔**：优先打开 `/dev/gc_cam`，连续读帧失败（如 15 次）自动关闭并重新探测，避免偶发欠压或松动后黑屏。

---

## 八、开发 → PC 联调 → 树莓派部署验收

### 1. 本机无车离线联调

```bash
# 无摄像头仿真模式（可直接验证 WS-02 网页调参、取色、抓拍与状态机）
python integrations/vision/demo_opencv_streamer.py --mock --port 8080
```

打开 PC 上位机左侧 **`WS-02 (SCARA)`**，地址填 `http://127.0.0.1:8080` 点击连接即可调试。

### 2. 上车部署到树莓派 `gc-pi`

- 树莓派代码目录：`/home/gc/文档/deepseek-harness/default-workspace/Logistics-Cart-Path-Planning-Visualization-System/integrations/vision/`
- 调试期间如需手动运行新脚本，先停托管服务：
  ```bash
  sudo systemctl stop gc-vision.service
  python3 gc_vision_main.py --cam /dev/gc_cam --port 8080
  ```
- 验收通过后更新 `gc-vision.service` 的 `ExecStart` 并重启：
  ```bash
  sudo systemctl daemon-reload
  sudo systemctl restart gc-vision.service
  sudo systemctl status gc-vision.service --no-pager
  ```
- 一键健康检查：
  ```bash
  curl -s http://127.0.0.1:8080/api/vision/health | python3 -m json.tool
  curl -s http://127.0.0.1:8899/api/serial/status | python3 -m json.tool
  ```
  确认 `"ok": true`、`"fps"` 正常、`"open": true`（H7 串口在线），即可在 PC `WS-02` 与树莓派 7 寸屏上实时联调。
