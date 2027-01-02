#!/usr/bin/env python3
"""
GC-2027 视觉算法对接模板（开箱即跑 · 零抢串口 · 全链路兼容 WS-02 / WS-03）

定位：
  给负责视觉的同学作为主入口底座使用——你只需要替换下方标记了
  `# [TODO 视觉同学算法替换区]` 的 3 个函数即可，无需自己写 HTTP 流服务、
  手眼标定 API 或串口协议，彻底避免与上位机争抢 /dev/gc_mcu 串口。

已内置并打通的能力：
  1. VisionStreamer (端口 :8080) :
     - 推送 raw / annotated / mask 三路 MJPEG 视频流（无人观看时 0% JPEG 编码开销）；
     - 树莓派安装 libturbojpeg 时自动启用 ARM64 NEON 硬件加速编码降温；
     - 完整支持 WS-02 光照预设 / 6色LAB热更新 / 吸管取色 / ISP 锁定 / YAML或JSON持久化。
  2. DualHeightMapper (vision_mapper.json) :
     - 原生支持高位(转盘)/低位(三环)双外参 + WS-03「5点 3×3 Homography 透视标定」热推落盘。
  3. H7BridgeClient (默认 http://127.0.0.1:8899) :
     - 通过上位机本机 Node 串口桥无冲突共享 STM32H7 串口线；
     - 增量拉取 H7 指令 (FIND_BLOCK / FIND_RING)，读取独立扫码口任务码，下发 ARM_OFFSET。

快速运行：
  # 1) 无摄像头离车联调（合成运动色块 + 三环测试画面）
  python integrations/vision/vision_fsm_template.py --mock-cam

  # 2) 真机树莓派连接 USB 摄像头运行
  python integrations/vision/vision_fsm_template.py --cam 0 --port 8080 --bridge http://127.0.0.1:8899
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

# 确保直接从任意工作目录运行都能找到同目录 SDK
_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from gc_scara_toolkit import DualHeightMapper  # noqa: E402
from gc_vision_streamer import (  # noqa: E402
    DEFAULT_2027_COLORS,
    DEFAULT_ISP_PARAMS,
    DEFAULT_RING_PARAMS,
    H7BridgeClient,
    VisionStreamer,
)


# ==============================================================================
# [TODO 视觉同学算法替换区 1/3] 相机 ISP 硬件参数应用（锁曝光/白平衡防赛场闪烁）
# ==============================================================================
def apply_camera_isp(cap: Optional[cv2.VideoCapture], isp: Dict[str, Any]) -> None:
    """将 WS-02 → ISP 页签下发的参数同步到真实 USB 摄像头（V4L2 / DirectShow）。"""
    if cap is None or not cap.isOpened():
        return
    try:
        auto_exp = bool(isp.get("auto_exposure", True))
        # Linux V4L2 常用：0.25/1 为手动曝光，0.75/3 为自动曝光；请按实际摄像头驱动微调
        cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 3.0 if auto_exp else 1.0)
        if not auto_exp and "exposure" in isp:
            cap.set(cv2.CAP_PROP_EXPOSURE, float(isp["exposure"]))
        auto_wb = bool(isp.get("auto_wb", True))
        cap.set(cv2.CAP_PROP_AUTO_WB, 1.0 if auto_wb else 0.0)
        if not auto_wb and "wb_temp" in isp:
            cap.set(cv2.CAP_PROP_WB_TEMPERATURE, float(isp["wb_temp"]))
        if "gain" in isp:
            cap.set(cv2.CAP_PROP_GAIN, float(isp["gain"]))
    except Exception:
        pass


# ==============================================================================
# [TODO 视觉同学算法替换区 2/3] 色块检测（可替换为你的 CLAHE + 轮廓/YOLO 逻辑）
# 返回格式：(found, u, v, area, mask)
# ==============================================================================
def detect_color_block(
    frame_bgr: np.ndarray,
    lab_range: Dict[str, List[int]],
) -> Tuple[bool, float, float, float, np.ndarray]:
    lab = cv2.cvtColor(cv2.GaussianBlur(frame_bgr, (5, 5), 0), cv2.COLOR_BGR2LAB)
    lower = np.array(lab_range.get("lower", [0, 0, 0]), dtype=np.uint8)
    upper = np.array(lab_range.get("upper", [255, 255, 255]), dtype=np.uint8)
    mask = cv2.inRange(lab, lower, upper)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return False, 0.0, 0.0, 0.0, mask
    best = max(contours, key=cv2.contourArea)
    area = float(cv2.contourArea(best))
    if area < 400.0:
        return False, 0.0, 0.0, area, mask
    m = cv2.moments(best)
    if m["m00"] <= 1e-6:
        return False, 0.0, 0.0, area, mask
    u = float(m["m10"] / m["m00"])
    v = float(m["m01"] / m["m00"])
    return True, u, v, area, mask


# ==============================================================================
# [TODO 视觉同学算法替换区 3/3] 三环靶心检测（可替换为你的椭圆/同心圆精定位逻辑）
# 返回格式：(found, u, v, circularity, mask)
# ==============================================================================
def detect_target_ring(
    frame_bgr: np.ndarray,
    ring_params: Dict[str, Any],
) -> Tuple[bool, float, float, float, np.ndarray]:
    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
    bs = int(ring_params.get("block_size", 19))
    bs = max(3, bs if bs % 2 == 1 else bs + 1)
    c_val = int(ring_params.get("c_val", 6))
    min_area = float(ring_params.get("min_area", 800))
    min_circ = float(ring_params.get("min_circularity", 0.65))

    mask = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, bs, c_val
    )
    contours, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    best_score = -1.0
    best_res: Optional[Tuple[float, float, float]] = None
    for cnt in contours:
        area = float(cv2.contourArea(cnt))
        if area < min_area:
            continue
        peri = float(cv2.arcLength(cnt, True))
        if peri <= 1e-6:
            continue
        circ = 4.0 * math.pi * area / (peri * peri)
        if circ < min_circ:
            continue
        if circ * math.sqrt(area) > best_score:
            m = cv2.moments(cnt)
            if m["m00"] > 1e-6:
                best_score = circ * math.sqrt(area)
                best_res = (float(m["m10"] / m["m00"]), float(m["m01"] / m["m00"]), circ)

    if best_res is None:
        return False, 0.0, 0.0, 0.0, mask
    return True, best_res[0], best_res[1], best_res[2], mask


def make_mock_frame(t_s: float, width: int = 640, height: int = 480) -> np.ndarray:
    """无摄像头离车联调专用合成帧（包含缓慢移动的红/绿/蓝物块与同心圆环）。"""
    canvas = np.full((height, width, 3), 232, dtype=np.uint8)
    cx, cy = width // 2, height // 2
    # 三环靶心示意
    for r in (95, 62, 32):
        cv2.circle(canvas, (cx, cy), r, (45, 45, 45), 3)
    # 旋转的 3 个色块 (BGR)
    colors = [((36, 36, 224), 0.0), ((107, 160, 34), 2.094), ((235, 99, 37), 4.188)]
    for bgr, phase in colors:
        px = int(cx + math.cos(t_s * 0.7 + phase) * 120)
        py = int(cy + math.sin(t_s * 0.7 + phase) * 85)
        cv2.rectangle(canvas, (px - 28, py - 28), (px + 28, py + 28), bgr, -1)
    cv2.putText(canvas, "GC-2027 MOCK CAMERA", (14, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (20, 20, 20), 2)
    return canvas


def load_saved_params(path: str) -> Dict[str, Any]:
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {
        "colors": DEFAULT_2027_COLORS,
        "ring": DEFAULT_RING_PARAMS,
        "isp": DEFAULT_ISP_PARAMS,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="GC-2027 视觉 FSM 对接模板")
    parser.add_argument("--cam", type=int, default=0, help="USB 摄像头索引 (默认 0)")
    parser.add_argument("--mock-cam", action="store_true", help="使用合成测试画面（离车无摄像头联调）")
    parser.add_argument("--port", type=int, default=8080, help="MJPEG 视觉服务端口 (默认 8080)")
    parser.add_argument("--bridge", type=str, default="http://127.0.0.1:8899", help="上位机串口桥地址")
    parser.add_argument("--params", type=str, default="vision_params.json", help="视觉参数保存路径")
    parser.add_argument("--mapper", type=str, default="vision_mapper.json", help="双高度透视标定保存路径")
    args = parser.parse_args()

    # 1. 初始化双高度外参映射器（原生兼容 WS-03 5点 3×3 Homography）
    mapper = DualHeightMapper()
    if mapper.load_json(args.mapper):
        print(f"[视觉模板] 已加载手眼标定外参: {args.mapper}")
    else:
        print(f"[视觉模板] 未找到 {args.mapper}，使用默认高/低位外参（可在 WS-03 标定页热推更新）")

    # 2. 初始化摄像头
    cap: Optional[cv2.VideoCapture] = None
    if not args.mock_cam:
        cap = cv2.VideoCapture(args.cam)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        if not cap.isOpened():
            print(f"[视觉模板] 无法打开摄像头 /dev/video{args.cam}，自动切为 --mock-cam 合成测试画面")
            cap = None

    saved = load_saved_params(args.params)
    bridge = H7BridgeClient(args.bridge)

    # 3. 启动 VisionStreamer（与上位机 WS-02 / WS-03 100% 协议兼容）
    def _on_mapper_change(patch: Dict[str, Any]) -> Dict[str, Any]:
        updated = mapper.update_from_dict(patch)
        mapper.save_json(args.mapper)
        return updated

    def _on_save(_snapshot: Dict[str, Any]) -> List[str]:
        mapper.save_json(args.mapper)
        return [args.params, args.mapper]

    streamer = VisionStreamer(
        port=args.port,
        colors=saved.get("colors", DEFAULT_2027_COLORS),
        ring=saved.get("ring", DEFAULT_RING_PARAMS),
        isp=saved.get("isp", DEFAULT_ISP_PARAMS),
        params_save_path=args.params,
        on_isp_change=lambda isp: apply_camera_isp(cap, isp),
        pixel_to_mm=lambda u, v: mapper.pixel_to_arm_mm(u, v, mode=streamer.height_mode),
        get_mapper=lambda: mapper.to_dict(),
        on_mapper_change=_on_mapper_change,
        on_save=_on_save,
    ).start()

    apply_camera_isp(cap, streamer.get_isp())
    print(f"[视觉模板] 已启动 http://0.0.0.0:{args.port} (编码器: {streamer._encoder_name}) · 串口桥: {args.bridge}")

    fsm_state = "IDLE"
    active_track_color: Optional[str] = None
    last_rx_poll = 0.0
    t0 = time.monotonic()
    fps_est = 0.0
    last_frame_ts = time.monotonic()

    try:
        while True:
            now = time.monotonic()
            if cap is not None:
                ok, raw = cap.read()
                if not ok or raw is None:
                    time.sleep(0.02)
                    continue
            else:
                raw = make_mock_frame(now - t0)
                time.sleep(0.03)  # ~30fps

            # 定期通过 :8899 串口桥轮询 H7 指令（不直占串口！）
            if now - last_rx_poll >= 0.12:
                last_rx_poll = now
                rx = bridge.poll_rx()
                if rx.get("ok"):
                    for f in rx.get("frames", []):
                        ftype = f.get("type")
                        if ftype == "FIND_BLOCK":
                            f_data = f.get("data") or {}
                            surface = str(f_data.get("surface", "turntable"))
                            raw_color = str(f_data.get("color", "")).strip()
                            if surface == "ground_ring":
                                mapper.set_mode("low")
                                fsm_state = "TRACK_RING"
                            elif surface == "stack_l2":
                                mapper.set_mode("low")
                                fsm_state = "TRACK_BLOCK"
                            else:
                                mapper.set_mode("high")
                                fsm_state = "TRACK_BLOCK"
                            if raw_color:
                                cand = raw_color if raw_color.endswith("_cube") else f"{raw_color}_cube"
                                if cand in streamer.get_colors():
                                    active_track_color = cand
                        elif ftype == "FIND_RING":
                            mapper.set_mode("low")
                            fsm_state = "TRACK_RING"

            h, w = raw.shape[:2]
            cx, cy = w * 0.5, h * 0.5
            mode = streamer.preview_mode
            target: Dict[str, Any] = {"found": False, "mode": mode}
            annotated = raw.copy()
            mask = np.zeros((h, w), dtype=np.uint8)

            if mode == "ring" or fsm_state == "TRACK_RING":
                found, u, v, circ, mask = detect_target_ring(raw, streamer.get_ring_params())
                if found:
                    px_mm, py_mm = mapper.pixel_to_arm_mm(u, v, mode="low")
                    target = {
                        "found": True,
                        "mode": "ring",
                        "label": "target_ring",
                        "u": round(u, 1),
                        "v": round(v, 1),
                        "dx_px": round(u - cx, 1),
                        "dy_px": round(v - cy, 1),
                        "phys_x_mm": px_mm,
                        "phys_y_mm": py_mm,
                        "circularity": round(circ, 3),
                    }
                    cv2.circle(annotated, (int(u), int(v)), 10, (0, 220, 120), 2)
                    if fsm_state == "TRACK_RING":
                        bridge.send_arm_offset(px_mm, py_mm, found=True)
            else:
                sel_color = (
                    active_track_color
                    if fsm_state == "TRACK_BLOCK" and active_track_color
                    else streamer.selected_color
                )
                lab_range = streamer.get_colors().get(sel_color, DEFAULT_2027_COLORS["red_cube"])
                found, u, v, area, mask = detect_color_block(raw, lab_range)
                if found:
                    px_mm, py_mm = mapper.pixel_to_arm_mm(u, v, mode=streamer.height_mode)
                    target = {
                        "found": True,
                        "mode": "color",
                        "label": sel_color,
                        "u": round(u, 1),
                        "v": round(v, 1),
                        "dx_px": round(u - cx, 1),
                        "dy_px": round(v - cy, 1),
                        "phys_x_mm": px_mm,
                        "phys_y_mm": py_mm,
                        "area": round(area, 1),
                    }
                    cv2.circle(annotated, (int(u), int(v)), 10, (0, 215, 255), 2)
                    cv2.line(annotated, (int(cx), int(cy)), (int(u), int(v)), (0, 215, 255), 2)
                    if fsm_state == "TRACK_BLOCK":
                        bridge.send_arm_offset(px_mm, py_mm, found=True)

            if streamer.show_crosshair:
                cv2.line(annotated, (int(cx) - 14, int(cy)), (int(cx) + 14, int(cy)), (0, 0, 255), 1)
                cv2.line(annotated, (int(cx), int(cy) - 14), (int(cx), int(cy) + 14), (0, 0, 255), 1)

            dt = max(1e-3, now - last_frame_ts)
            last_frame_ts = now
            fps_est = 0.85 * fps_est + 0.15 * (1.0 / dt)

            streamer.push(
                raw=raw,
                annotated=annotated,
                mask=mask,
                fps=round(fps_est, 1),
                fsm_state=fsm_state,
                target=target,
            )
    except KeyboardInterrupt:
        print("\n[视觉模板] 收到退出信号，正在清理资源…")
    finally:
        if cap is not None:
            cap.release()
        streamer.stop()


if __name__ == "__main__":
    main()
