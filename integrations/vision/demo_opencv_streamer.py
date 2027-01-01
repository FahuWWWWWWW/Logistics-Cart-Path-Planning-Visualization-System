#!/usr/bin/env python3
"""
GC-2027 并联 SCARA 视觉推流 + 算法工具箱 + H7 单线共享串口演示程序

用法：
  1. 无摄像头全场景仿真（可直接在网页端切换 High 高位转盘 / Low 低位三环并点模拟触发）：
     python integrations/vision/demo_opencv_streamer.py --mock --port 8080
  2. 真实 USB 摄像头（强制 YUY2 640×480 @ 30fps + 网页在线锁曝光/色温/50Hz 防频闪）：
     python integrations/vision/demo_opencv_streamer.py --cam /dev/gc_cam --port 8080
"""

from __future__ import annotations

import argparse
import glob
import math
import os
import time
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

from gc_scara_toolkit import (
    CameraIspConfig,
    DualHeightMapper,
    SixColorClassifier,
    ThreeRingAligner,
    TurntableTracker,
    UvcCameraController,
)
from gc_vision_streamer import H7BridgeClient, VisionStreamer


def make_mock_turntable_frame(t: float, width: int = 640, height: int = 480) -> np.ndarray:
    """高位模拟：Ø300 转盘 3×120° 物块匀速旋转（8 秒/圈，每转 3 秒停顿 1.5 秒模拟停位）"""
    img = np.full((height, width, 3), (30, 34, 42), dtype=np.uint8)
    cx, cy = width // 2 + 12, height // 2 - 8
    cv2.circle(img, (cx, cy), 190, (54, 60, 72), -1)
    cv2.circle(img, (cx, cy), 190, (120, 130, 145), 2)

    cycle = t % 4.5
    phase = min(cycle, 3.0) * (2.0 * math.pi / 8.0) + math.floor(t / 4.5) * (3.0 * 2.0 * math.pi / 8.0)
    slot_r = 128
    # 3 槽色块（BGR：红、绿、蓝）
    slots = [
        (0.0, (36, 46, 225)),
        (2.0 * math.pi / 3.0, (95, 185, 65)),
        (4.0 * math.pi / 3.0, (220, 118, 42)),
    ]
    for offset, bgr in slots:
        ang = phase + offset
        px = int(cx + slot_r * math.cos(ang))
        py = int(cy - slot_r * math.sin(ang))
        cv2.circle(img, (px, py), 28, bgr, -1)
    return img


def make_mock_ring_frame(t: float, width: int = 640, height: int = 480) -> np.ndarray:
    """低位模拟：粗加工/暂存区白底黑框 + 带 2.2° 微偏角 Δθ 的三圆环场景"""
    img = np.full((height, width, 3), (225, 228, 232), dtype=np.uint8)
    yaw_deg = 2.2 + 0.3 * math.sin(t * 0.8)
    rad = math.radians(yaw_deg)
    cx, cy = width // 2 + 18, height // 2 - 10
    ux, uy = math.cos(rad), -math.sin(rad)
    nx, ny = -uy, ux

    # 绘制带偏航角的放置区边界黑线（用于 ThreeRingAligner 估计 Δθ）
    for side in (-110, 110):
        p1 = (int(cx - 260 * ux + side * nx), int(cy - 260 * uy + side * ny))
        p2 = (int(cx + 260 * ux + side * nx), int(cy + 260 * uy + side * ny))
        cv2.line(img, p1, p2, (28, 30, 34), 3)

    # 3 个靶环（左红、中绿、右蓝；加粗环壁便于演示提取与圆环识别）
    for idx, bgr in ((-1, (40, 50, 215)), (0, (95, 185, 65)), (1, (210, 110, 40))):
        rx = int(cx + idx * 170 * ux)
        ry = int(cy + idx * 170 * uy)
        cv2.circle(img, (rx, ry), 44, bgr, 10)
        cv2.circle(img, (rx, ry), 14, bgr, -1)
    return img


def resolve_camera_candidates(cam_arg: str) -> List[object]:
    """按优先级解析真实 USB 摄像头候选列表，避免欠压/插拔后 /dev/video0 漂移成 /dev/video1 导致永久黑屏。"""
    candidates: List[object] = []

    def _add(item: object) -> None:
        if item not in candidates:
            candidates.append(item)

    raw = str(cam_arg or "auto").strip()
    if raw and raw.lower() != "auto":
        if raw.isdigit():
            _add(int(raw))
        elif os.path.exists(raw):
            _add(raw)

    if os.path.exists("/dev/gc_cam"):
        _add("/dev/gc_cam")

    for p in sorted(glob.glob("/dev/v4l/by-id/*-video-index0")):
        _add(os.path.realpath(p) if os.path.islink(p) else p)

    for idx in range(10):
        dev = f"/dev/video{idx}"
        if os.path.exists(dev):
            _add(dev)

    return candidates


def open_best_camera(
    cam_arg: str,
    width: int,
    height: int,
    isp_dict: Optional[dict] = None,
) -> Tuple[Optional[UvcCameraController], Optional[object]]:
    """依次探测候选设备并实测能否读出有效图像帧，同时自动恢复 ISP 参数。"""
    for dev in resolve_camera_candidates(cam_arg):
        cand = UvcCameraController(device=dev, width=width, height=height, fps=30, pixel_format="YUYV", threaded=False)
        if not cand.open():
            cand.close()
            continue
        if isp_dict:
            try:
                cand.apply_isp(CameraIspConfig().update(isp_dict))
            except Exception:
                pass
        ok, frame = cand.read()
        if ok and frame is not None and getattr(frame, "size", 0) > 0:
            cand.start_capture_thread()
            print(f"[GC-Vision] 摄像头已锁定(最新帧线程): {dev} ({frame.shape[1]}x{frame.shape[0]})", flush=True)
            return cand, dev
        cand.close()
    return None, None


def main() -> None:
    parser = argparse.ArgumentParser(description="GC-2027 并联 SCARA 视觉串流与工具箱示例")
    parser.add_argument("--cam", default="auto", help="摄像头设备路径、索引或 auto（自动探测 /dev/gc_cam 与 USB 相机）")
    parser.add_argument("--width", type=int, default=640, help="采集宽度（默认 640）")
    parser.add_argument("--height", type=int, default=480, help="采集高度（默认 480）")
    parser.add_argument("--port", type=int, default=8080, help="HTTP 串流端口（默认 8080）")
    parser.add_argument("--bridge", default="http://127.0.0.1:8899", help="上位机串口桥地址")
    parser.add_argument("--fps", type=float, default=25.0, help="有人看流或任务态帧率上限（默认 25.0）")
    parser.add_argument("--idle-fps", type=float, default=4.0, help="无人看流且 idle 时自动节能降频上限（默认 4.0）")
    parser.add_argument("--mock", action="store_true", help="无摄像头合成转盘/三环模拟模式")
    args = parser.parse_args()
    cv2.setNumThreads(2)

    latest_isp: dict = {}
    cam: Optional[UvcCameraController] = None
    active_cam_dev: Optional[object] = None
    if not args.mock:
        cam, active_cam_dev = open_best_camera(args.cam, args.width, args.height, latest_isp)
        if cam is None:
            print(f"[GC-Vision] 暂未检测到可用摄像头 (req={args.cam})，将持续后台重试热插拔…", flush=True)

    mapper = DualHeightMapper()
    mapper_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vision_mapper.json")
    if mapper.load_json(mapper_path):
        print(f"[GC-Vision] 已加载手眼外参: {mapper_path}", flush=True)
    tracker = TurntableTracker()
    aligner = ThreeRingAligner(pitch_mm=150.0)

    colors_dirty = True
    classifier: Optional[SixColorClassifier] = None

    def on_params_change(_snapshot: dict) -> None:
        nonlocal colors_dirty
        colors_dirty = True

    def on_isp_change(isp_dict: dict) -> None:
        latest_isp.update(isp_dict)
        if cam is not None:
            cam.apply_isp(CameraIspConfig().update(latest_isp))

    def on_sim_task(req: dict) -> dict:
        if req.get("task") == "turntable_grab":
            tracker.reset()
        return {"accepted": True}

    def on_mapper_change(patch: dict) -> dict:
        res = mapper.update_from_dict(patch)
        mapper.save_json(mapper_path)
        print(f"[GC-Vision] 已热更新并保存手眼外参 -> {mapper_path}", flush=True)
        return res

    streamer = VisionStreamer(
        port=args.port,
        on_params_change=on_params_change,
        on_isp_change=on_isp_change,
        on_sim_task=on_sim_task,
        pixel_to_mm=lambda u, v: mapper.pixel_to_arm_mm(u, v),
        get_mapper=mapper.to_dict,
        on_mapper_change=on_mapper_change,
    ).start()
    h7 = H7BridgeClient(args.bridge, timeout=0.15)

    print(f"[GC-Vision] SCARA 视觉串流已就绪 -> http://0.0.0.0:{args.port}/stream/annotated")
    print(f"[GC-Vision] 共享 H7 串口桥 -> {args.bridge} | 模式: {'MOCK 仿真' if args.mock else 'YUY2 实采'}")

    t_start = time.monotonic()
    last_rx_poll = 0.0
    read_fail_count = 0
    last_reopen_ts = 0.0
    try:
        while True:
            loop_t0 = time.monotonic()
            now = loop_t0
            h_mode = streamer.height_mode
            mapper.set_mode(h_mode)

            if args.mock:
                frame = (
                    make_mock_ring_frame(now - t_start, args.width, args.height)
                    if h_mode == "low"
                    else make_mock_turntable_frame(now - t_start, args.width, args.height)
                )
                time.sleep(0.03)
            else:
                if cam is None:
                    if now - last_reopen_ts >= 1.0:
                        last_reopen_ts = now
                        cam, active_cam_dev = open_best_camera(args.cam, args.width, args.height, latest_isp)
                        read_fail_count = 0
                    time.sleep(0.1)
                    continue
                ok, frame = cam.read()
                if not ok or frame is None:
                    read_fail_count += 1
                    if read_fail_count >= 15:
                        print(f"[GC-Vision] 摄像头 {active_cam_dev} 连续读帧失败 {read_fail_count} 次，自动重开热插拔探测…", flush=True)
                        cam.close()
                        cam = None
                        active_cam_dev = None
                        last_reopen_ts = now
                        time.sleep(0.5)
                    else:
                        time.sleep(0.02)
                    continue
                read_fail_count = 0

            h, w = frame.shape[:2]
            annotated = frame.copy()
            if streamer.show_crosshair:
                cv2.drawMarker(annotated, (w // 2, h // 2), (255, 215, 0), cv2.MARKER_CROSS, 24, 1)

            if colors_dirty or classifier is None:
                classifier = SixColorClassifier(streamer.get_colors(), min_area=260.0)
                colors_dirty = False
            target_color = streamer.selected_color
            sim_task = streamer.active_sim_task

            if streamer.preview_mode == "idle" and sim_task == "idle":
                # 待命节能模式：跳过 LAB 色彩转换 / 圆环边界拟合 / 转盘追踪，把算力留给需要时
                cv2.putText(
                    annotated,
                    "IDLE · ECO (no vision algo)",
                    (12, 24),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.52,
                    (180, 190, 200),
                    1,
                )
                streamer.push(
                    raw=frame,
                    annotated=annotated,
                    mask=None,
                    fsm_state="IDLE",
                    target={"found": False, "mode": "idle"},
                    turntable=None,
                    align=None,
                )
            elif h_mode == "low":
                # 低位精放模式：基准中心 + 边界偏航角 Δθ + 三环推算
                blobs, mask = classifier.detect_color(frame, "green_cube" if args.mock else target_color)
                delta_theta = aligner.estimate_yaw_from_border_lines(frame) or 0.0
                target: dict = {"found": False, "mode": "ring"}
                align_info: dict = {"delta_theta_deg": delta_theta}

                if blobs:
                    b0 = blobs[0]
                    dx_mm, dy_mm = mapper.pixel_to_arm_mm(b0.u, b0.v, mode="low")
                    slots = aligner.compute_three_slots(dx_mm, dy_mm, delta_theta)
                    align_info["slots_mm"] = {k: [v[0], v[1]] for k, v in slots.items()}
                    cv2.circle(annotated, (int(b0.u), int(b0.v)), 8, (0, 230, 140), 2)
                    cv2.putText(
                        annotated,
                        f"LOW center=({dx_mm:+.1f},{dy_mm:+.1f})mm dYaw={delta_theta:+.2f}deg",
                        (14, 26),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.55,
                        (20, 150, 40),
                        2,
                    )
                    target = {
                        "found": True,
                        "mode": "ring",
                        "label": "center_slot",
                        "u": round(b0.u, 1),
                        "v": round(b0.v, 1),
                        "dx_px": round(b0.u - w / 2.0, 1),
                        "dy_px": round(b0.v - h / 2.0, 1),
                        "phys_x_mm": dx_mm,
                        "phys_y_mm": dy_mm,
                    }

                streamer.push(
                    raw=frame,
                    annotated=annotated,
                    mask=mask,
                    fsm_state=f"LOW_{sim_task.upper()}",
                    target=target,
                    turntable=None,
                    align=align_info,
                )
            else:
                # 高位转盘模式：6 色识别 + 转盘 ω/提前量双模判定（单帧共享 LAB 计算）
                all_blobs, mask = classifier.detect_all_with_mask(frame, target_color, max_per_color=1)
                blobs_mm: Dict[str, Tuple[float, float]] = {}
                for b in all_blobs:
                    mx, my = mapper.pixel_to_arm_mm(b.u, b.v, mode="high")
                    blobs_mm[b.color] = (mx, my)
                    is_sel = b.color == target_color
                    col = (0, 235, 160) if is_sel else (180, 190, 210)
                    x, y, bw, bh = b.bbox
                    cv2.rectangle(annotated, (x, y), (x + bw, y + bh), col, 2 if is_sel else 1)
                    cv2.putText(
                        annotated,
                        f"{b.color.split('_')[0]} ({mx:+.0f},{my:+.0f})",
                        (x, max(18, y - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.45,
                        col,
                        1,
                    )

                tracker.update(blobs_mm, ts=now)
                trig = tracker.evaluate_trigger(
                    target_color=target_color,
                    blobs_mm=blobs_mm,
                    t_lead_s=streamer.t_lead_ms / 1000.0,
                    hit_angle_deg=-90.0,
                )

                hud_text = (
                    f"HIGH w={trig.omega_deg_s:+.1f}deg/s [{trig.mode.upper()}] "
                    f"ETA={'--' if trig.eta_s is None else f'{trig.eta_s:.2f}s'}"
                    + (" TRIGGER!" if trig.trigger_ready else "")
                )
                cv2.putText(
                    annotated,
                    hud_text,
                    (12, 24),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.52,
                    (0, 240, 180) if trig.trigger_ready else (255, 210, 50),
                    2,
                )

                target = {"found": False, "mode": "color", "label": target_color}
                if target_color in blobs_mm:
                    sel_blob = next((b for b in all_blobs if b.color == target_color), None)
                    mx, my = blobs_mm[target_color]
                    target = {
                        "found": True,
                        "mode": "color",
                        "label": target_color,
                        "u": round(sel_blob.u, 1) if sel_blob else 0.0,
                        "v": round(sel_blob.v, 1) if sel_blob else 0.0,
                        "dx_px": round((sel_blob.u - w / 2.0), 1) if sel_blob else 0.0,
                        "dy_px": round((sel_blob.v - h / 2.0), 1) if sel_blob else 0.0,
                        "phys_x_mm": mx,
                        "phys_y_mm": my,
                    }

                streamer.push(
                    raw=frame,
                    annotated=annotated,
                    mask=mask,
                    fsm_state=f"HIGH_{sim_task.upper()}",
                    target=target,
                    turntable=trig.to_health_dict(),
                    align=None,
                )

            if now - last_rx_poll >= 0.5:
                last_rx_poll = now
                h7.poll_rx()

            if not args.mock:
                if streamer.active_sim_task != "idle":
                    target_fps = max(1.0, args.fps)
                elif streamer.active_streams > 0:
                    req_fps = streamer.requested_max_fps
                    target_fps = min(args.fps, max(args.idle_fps, req_fps + 1.0)) if req_fps > 0 else args.fps
                else:
                    target_fps = max(1.0, args.idle_fps)
                sleep_s = (1.0 / target_fps) - (time.monotonic() - loop_t0)
                if sleep_s > 0.002:
                    time.sleep(sleep_s)
    except KeyboardInterrupt:
        print("\n[GC-Vision] 正在关闭...")
    finally:
        streamer.stop()
        if cam is not None:
            cam.close()


if __name__ == "__main__":
    main()
