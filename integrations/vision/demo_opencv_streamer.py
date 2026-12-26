#!/usr/bin/env python3
"""
GC-2027 自研 OpenCV 视觉程序串流 + H7 串口共享最小示例（可直接试跑）

用法：
  1. 真实 USB 摄像头推流：
     python integrations/vision/demo_opencv_streamer.py --cam 0 --port 8080
  2. 无摄像头合成测试画面（10 秒验通上位机画面 + 吸管取色 + 在线调参）：
     python integrations/vision/demo_opencv_streamer.py --mock --port 8080
"""

from __future__ import annotations

import argparse
import math
import time
from typing import Tuple

import cv2
import numpy as np

from gc_vision_streamer import H7BridgeClient, VisionStreamer


def make_mock_frame(t: float, width: int = 640, height: int = 480) -> np.ndarray:
    """生成带移动红/绿/蓝测试色块的合成帧（用于无摄像头验证串流链路）"""
    img = np.full((height, width, 3), (28, 32, 40), dtype=np.uint8)
    # 背景网格
    for x in range(0, width, 40):
        cv2.line(img, (x, 0), (x, height), (42, 48, 58), 1)
    for y in range(0, height, 40):
        cv2.line(img, (0, y), (width, y), (42, 48, 58), 1)

    cx = int(width * 0.5 + math.cos(t * 1.4) * 110)
    cy = int(height * 0.5 + math.sin(t * 1.1) * 80)
    cv2.circle(img, (cx, cy), 34, (36, 46, 225), -1)  # BGR 红色测试物块
    cv2.circle(img, (width // 2 - 140, height // 2 + 95), 26, (60, 195, 70), -1)  # 绿色
    cv2.circle(img, (width // 2 + 150, height // 2 - 90), 26, (220, 120, 40), -1)  # 蓝色
    return img


def detect_selected_color(
    frame: np.ndarray,
    lower: list[int],
    upper: list[int],
) -> Tuple[np.ndarray, np.ndarray, dict]:
    """极简 LAB 色块提取示例（实时响应上位机网页滑条调参）"""
    h, w = frame.shape[:2]
    lab = cv2.cvtColor(cv2.GaussianBlur(frame, (5, 5), 0), cv2.COLOR_BGR2LAB)
    mask = cv2.inRange(lab, np.array(lower, dtype=np.uint8), np.array(upper, dtype=np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))

    annotated = frame.copy()
    cv2.drawMarker(annotated, (w // 2, h // 2), (255, 215, 0), cv2.MARKER_CROSS, 24, 1)

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    target = {"found": False, "mode": "color"}
    if contours:
        largest = max(contours, key=cv2.contourArea)
        area = cv2.contourArea(largest)
        if area >= 250:
            x, y, bw, bh = cv2.boundingRect(largest)
            u = x + bw / 2.0
            v = y + bh / 2.0
            dx_px = u - w / 2.0
            dy_px = v - h / 2.0
            # 示例换算比例 0.35 mm/px，实际请替换为你标定好的透视映射矩阵
            phys_x_mm = round(dx_px * 0.35, 2)
            phys_y_mm = round(-dy_px * 0.35, 2)

            cv2.rectangle(annotated, (x, y), (x + bw, y + bh), (0, 220, 140), 2)
            cv2.circle(annotated, (int(u), int(v)), 4, (0, 220, 140), -1)
            cv2.putText(
                annotated,
                f"d=({phys_x_mm:+.1f},{phys_y_mm:+.1f})mm",
                (x, max(20, y - 8)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (0, 240, 180),
                2,
            )
            target = {
                "found": True,
                "mode": "color",
                "u": round(u, 1),
                "v": round(v, 1),
                "dx_px": round(dx_px, 1),
                "dy_px": round(dy_px, 1),
                "phys_x_mm": phys_x_mm,
                "phys_y_mm": phys_y_mm,
                "area": round(float(area), 1),
            }

    return annotated, mask, target


def main() -> None:
    parser = argparse.ArgumentParser(description="GC-2027 通用 OpenCV 视觉串流示例")
    parser.add_argument("--cam", type=int, default=0, help="USB 摄像头索引（默认 0）")
    parser.add_argument("--width", type=int, default=640, help="画面宽度")
    parser.add_argument("--height", type=int, default=480, help="画面高度")
    parser.add_argument("--port", type=int, default=8080, help="串流 HTTP 端口（默认 8080）")
    parser.add_argument("--bridge", default="http://127.0.0.1:8899", help="上位机串口桥地址")
    parser.add_argument("--mock", action="store_true", help="无摄像头合成模拟画面模式")
    args = parser.parse_args()

    cap = None
    if not args.mock:
        cap = cv2.VideoCapture(args.cam)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)
        if not cap.isOpened():
            raise SystemExit(f"无法打开摄像头 {args.cam}（若仅测试串流可加 --mock 参数）")

    streamer = VisionStreamer(port=args.port).start()
    h7 = H7BridgeClient(args.bridge)

    print(f"[GC-Vision] 视觉串流已就绪 -> http://0.0.0.0:{args.port}/stream/annotated")
    print(f"[GC-Vision] 共享 H7 串口桥 -> {args.bridge} (按 Ctrl+C 退出)")

    t_start = time.monotonic()
    last_rx_poll = 0.0
    try:
        while True:
            if args.mock:
                frame = make_mock_frame(time.monotonic() - t_start, args.width, args.height)
                time.sleep(0.03)
            else:
                ok, frame = cap.read()
                if not ok:
                    time.sleep(0.01)
                    continue

            color_name = streamer.selected_color
            colors = streamer.get_colors()
            rng = colors.get(color_name, {"lower": [0, 160, 120], "upper": [255, 220, 255]})
            annotated, mask, target = detect_selected_color(frame, rng["lower"], rng["upper"])
            target["label"] = color_name

            streamer.push(
                raw=frame,
                annotated=annotated,
                mask=mask,
                fsm_state="DEMO_MOCK" if args.mock else "LIVE_TRACK",
                target=target,
            )

            # 示例：每 0.5 秒通过上位机串口桥轮询一次 H7 下发帧（不与上位机抢占物理串口）
            now = time.monotonic()
            if now - last_rx_poll >= 0.5:
                last_rx_poll = now
                rx = h7.poll_rx()
                if rx.get("ok"):
                    for item in rx.get("frames", []):
                        f = item.get("frame") or {}
                        if f.get("type") in ("FIND_BLOCK", "FIND_RING") and target.get("found"):
                            h7.send_arm_offset(target["phys_x_mm"], target["phys_y_mm"], found=True)
    except KeyboardInterrupt:
        print("\n[GC-Vision] 正在退出...")
    finally:
        streamer.stop()
        if cap is not None:
            cap.release()


if __name__ == "__main__":
    main()
