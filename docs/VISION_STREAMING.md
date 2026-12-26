# GC-2027 自研视觉程序串流与 H7 单线串口共享指南

> 算法实战建议（`YUY2`/ISP 锁曝光、6 色禁全局 CLAHE、Ø300 转盘提前量拦截、低位 `±1.5mm` 三环 `Δθ` 补偿）与可插拔工具箱 `gc_scara_toolkit.py` 请同时参阅：**[2027 并联 SCARA 视觉工程实战与赛场防坑手册 (SCARA_VISION_PLAYBOOK.md)](SCARA_VISION_PLAYBOOK.md)**。

本指南说明如何将**任意自研 Python OpenCV 视觉程序**（或 C++/YOLO/ROS 视觉节点）接入 **GC-2027 路径规划与遥测 HUD 工作台**（PC 调试端视觉浮窗 & 树莓派 7 寸驾驶舱右侧实流），并解决**视觉程序与上位机共用同一根 STM32H7 串口线**时的 Linux 串口争抢问题。

---

## 一、整体通信架构（零串口冲突）

Linux 下两个进程不能同时直接 `open("/dev/ttyACM0")`，否则内核会把字节随机切分给两边导致 JSON 残包。推荐架构如下：

```mermaid
flowchart LR
  Cam["USB 摄像头"] --> Py["自研 Python OpenCV<br/>import gc_vision_streamer"]
  Py -- "HTTP :8080<br/>MJPEG + /api/vision/*" --> HUD["上位机工作台<br/>Pi 7寸屏 / 远程 PC"]
  Py <-- "HTTP :8899<br/>/api/serial/send & /rx<br/>/api/qr/status" --> Bridge["Node 双串口桥<br/>server/index.mjs :8899"]
  HUD <-- "WS /ws/serial & /ws/qr" --> Bridge
  Bridge <-- "/dev/gc_mcu" --> H7["STM32H7 底盘/SCARA"]
  Bridge <-- "/dev/gc_qr" --> QR["9600 二维码模块"]
```

- **画面推流走 `:8080`**：由视觉脚本内置的 `VisionStreamer`（零 Web 框架依赖）直接提供 MJPEG + REST 接口，**无人打开网页看流时 `active_streams == 0`，绝对 0% JPEG 编码开销**；
- **H7 串口走 `:8899` 共享代理**：Node 串口桥独占物理串口 `/dev/gc_mcu`，视觉脚本通过 `H7BridgeClient` 收发 `ARM_OFFSET` / `COORD_RESULT` / `FIND_BLOCK` 与 2027 四组任务码，与 7 寸屏及远程笔记本零冲突并发工作。

---

## 二、5 分钟接入你的 Python OpenCV 程序

仓库已内置单文件零框架 SDK：[integrations/vision/gc_vision_streamer.py](../integrations/vision/gc_vision_streamer.py)（仅依赖 Python 3 标准库 + `opencv-python` + `numpy`，无需安装 Flask / FastAPI）。

### 第 1 步：10 秒试跑演示脚本（可无摄像头验证）

```bash
# 1. 无摄像头合成画面试跑（立刻验通上位机画面、吸管取色和滑条调参）
python3 integrations/vision/demo_opencv_streamer.py --mock --port 8080

# 2. 接真实 USB 摄像头试跑
python3 integrations/vision/demo_opencv_streamer.py --cam 0 --width 640 --height 480 --port 8080
```

启动后：
- **树莓派 7 寸端（`http://127.0.0.1:8899/?mode=pi`）**：右侧「并联 SCARA 实时视觉」自动连上并显示标注画面、FPS 与物理偏差；
- **PC 远程端（`http://<树莓派IP>:8899/?mode=pc`）**：点击顶栏摄像头图标打开视觉调试浮窗，可切换 `标注 / 原图 / 掩膜`、点击画面吸管取 LAB 色值、实时拖滑条调 6 色阈值与圆环参数并一键落盘。

### 第 2 步：3 行代码集成进你自己的 OpenCV 主循环

把 `gc_vision_streamer.py` 复制到你的视觉工程目录（或加入 `PYTHONPATH`）：

```python
import cv2
from gc_vision_streamer import VisionStreamer, H7BridgeClient

# 1. 后台线程启动串流服务（非阻塞，无人看画面时 0 编码开销）
streamer = VisionStreamer(port=8080).start()

# 2. （可选）通过上位机串口桥与 H7 共享同一根 USB 线
h7 = H7BridgeClient("http://127.0.0.1:8899")

cap = cv2.VideoCapture(0)
while True:
    ok, frame = cap.read()
    if not ok:
        continue

    # --- 你的视觉检测逻辑 ---
    # 可直接读取网页滑条实时修改后的 LAB/圆环参数：
    # cur_color = streamer.selected_color
    # lab_rng = streamer.get_colors()[cur_color]  # {"lower": [L,A,B], "upper": [L,A,B]}
    annotated = frame.copy()
    mask = None
    dx_mm, dy_mm = 3.2, -1.8  # 你的透视映射物理偏差

    # 3. 推送最新帧与识别结果到上位机
    streamer.push(
        raw=frame,
        annotated=annotated,
        mask=mask,
        fsm_state="TRACK",
        target={
            "found": True,
            "mode": "color",         # color | ring | qr
            "label": "red_cube",
            "dx_px": 9.1,
            "dy_px": -5.2,
            "phys_x_mm": dx_mm,
            "phys_y_mm": dy_mm,
        },
    )

    # 4. （可选）增量接收 H7 指令并回传 SCARA 对中偏差
    rx = h7.poll_rx()
    for item in rx.get("frames", []):
        msg = item.get("frame") or {}
        if msg.get("type") == "FIND_BLOCK":
            h7.send_arm_offset(dx_mm, dy_mm, found=True)
```

### 常用进阶回调（可选）

| 能力 | 用法 |
| :--- | :--- |
| **网页调参回调同步回你的算法** | `VisionStreamer(on_params_change=lambda p: my_update(p))` |
| **点「保存到树莓派」写入你的 YAML** | `VisionStreamer(on_save=lambda p: save_my_yaml(p))` |
| **吸管取色时同步算出物理坐标 (mm)** | `VisionStreamer(pixel_to_mm=lambda u, v: mapper.map(u, v))` |
| **获取扫码模块扫到的 2027 四组任务码** | `scan = h7.get_task_code()`（返回 `code / groups / digits`） |
| **自定义发任意 JSON 帧给 H7** | `h7.send_frame("COORD_RESULT", {"x_mm": 12.5, "y_mm": -4.0})` |

---

## 三、HTTP 协议速查（便于 C++ / YOLO / ROS 节点自实现）

如果你的视觉程序不是 Python，只需在任意端口（默认 `:8080`）提供以下带 `Access-Control-Allow-Origin: *` 头的接口，即可无缝接入上位机：

| 方法与路径 | 用途 | 关键响应格式 |
| :--- | :--- | :--- |
| `GET /stream/annotated?fps=15&q=75` | 标注结果 MJPEG 流（同样支持 `/stream/raw`、`/stream/mask`） | `multipart/x-mixed-replace; boundary=...` |
| `GET /api/vision/health` | 1~2Hz 健康状态与目标检测结果 | `{"ok":true,"fps":29.5,"active_streams":1,"encode_count":120,"frame_size":[640,480],"fsm_state":"TRACK","preview_mode":"color","selected_color":"red_cube","show_crosshair":true,"mapper_valid":true,"target":{"found":true,"mode":"color","label":"red_cube","phys_x_mm":3.2,"phys_y_mm":-1.8}}` |
| `GET /api/vision/params` | 读取当前 6 色 LAB 与圆环参数 | `{"ok":true,"colors":{...},"ring":{...},"preview_mode":"color","selected_color":"red_cube","show_crosshair":true}` |
| `POST /api/vision/params` | 在线热更新阈值/ISP/工况 | 请求体传 `colors / ring / isp / height_mode / t_lead_ms / preview_mode / selected_color / show_crosshair` |
| `POST /api/vision/sim_task` | 桌面免底盘单测触发视觉状态机 | 请求 `{"task":"turntable_grab"\|"ring_align"\|"stack_align"\|"idle","target_color":"red_cube"}` |
| `POST /api/vision/sample_lab` | 网页点击画面吸管取色 | 请求 `{"u_norm":0.5,"v_norm":0.5,"radius":5}` → 返回 `{"ok":true,"u":320,"v":240,"lab":[140,180,150],"hex":"#c83228","phys_x_mm":0.0,"phys_y_mm":0.0}` |
| `POST /api/vision/capture` | 抓拍三视图到树莓派本地 | 返回 `{"ok":true,"prefix":"...","files":[...]}` |
| `GET /api/vision/snapshot?view=annotated` | 获取单帧无损 PNG 快照 | `image/png` |

### 上位机 Node 串口桥共享接口（`:8899`）

| 方法与路径 | 用途 | 示例 |
| :--- | :--- | :--- |
| `POST /api/serial/send` | 向当前已连 H7 发送一帧 JSON | `{"type":"ARM_OFFSET","data":{"found":true,"dx_mm":2.5,"dy_mm":-1.0}}` |
| `GET /api/serial/rx?since=0` | 增量拉取 H7 回传帧 + 最新遥测 | 返回 `{"ok":true,"latestId":42,"open":true,"telemetry":{...},"frames":[...]}` |
| `GET /api/qr/status` | 查询独立扫码口最新 2027 四组任务码 | 返回 `{"ok":true,"lastValidScan":{"raw":"134+341+256+652",...}}` |

---

## 四、树莓派低延迟调优建议

1. **分辨率与帧率**：树莓派 4B/5 推荐摄像头采集 `640×480 @ 30fps`，网页拉流默认 `fps=15, q=75`（单路带宽仅约 `300~500 KB/s`，Wi-Fi 局域网延迟 `< 80ms`）；
2. **比赛零负担**：无人打开视觉画面时 `active_streams == 0`，`VisionStreamer` 不会调用 `cv2.imencode`；7 寸车体屏仅渲染一路 `annotated`，CPU 额外占用通常 `< 4%`；
3. **跨机访问**：笔记本打开 `http://<树莓派IP>:8899/?mode=pc` 时，前端会自动将默认视觉地址设为 `http://<树莓派IP>:8080`；若视觉跑在另一台机器上，在视觉浮窗顶部输入框填入 `http://<视觉机IP>:8080` 即可自动记住。
