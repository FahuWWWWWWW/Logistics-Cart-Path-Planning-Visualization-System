#!/usr/bin/env python3
"""
GC-2027 通用 Python OpenCV 视觉串流 & H7 单线串口共享 SDK（单文件、零 Web 框架依赖）

仅依赖 Python 3 标准库 + OpenCV (cv2) + NumPy，可直接复制到任意自研视觉工程中 import 使用：
  1. VisionStreamer : 向 GC-2027 上位机工作台（PC 调试端 & 树莓派 7 寸驾驶舱）推送
                      raw / annotated / mask 三路 MJPEG 视频流 + 实时健康/目标偏差 +
                      吸管取色 + 在线 LAB/圆环调参；无人查看画面时 0% JPEG 编码开销。
  2. H7BridgeClient : 走上位机本机 Node 串口桥（:8899）与 7 寸屏/远程 PC 无冲突共享
                      同一根 STM32H7 串口线，支持发 ARM_OFFSET/COORD_RESULT、增量读 H7 指令
                      及读取扫码模块已校验的 2027 四组任务码。

最小接入示例（3 行推流）：
    from gc_vision_streamer import VisionStreamer
    streamer = VisionStreamer(port=8080).start()
    streamer.push(raw=frame, annotated=vis, mask=mask, fsm_state="TRACK", target={
        "found": True, "mode": "color", "label": "red_cube",
        "dx_px": 12.0, "dy_px": -8.0, "phys_x_mm": 6.4, "phys_y_mm": -4.2,
    })
"""

from __future__ import annotations

import copy
import ctypes
import json
import os
import socket
import threading
import time
from collections import deque
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

import cv2
import numpy as np

# 2027 工创赛 6 色默认 LAB 初始预设（一键补齐时仅补充缺失项，不覆盖已有标定）
DEFAULT_2027_COLORS: Dict[str, Dict[str, List[int]]] = {
    "red_cube": {"lower": [0, 160, 120], "upper": [255, 220, 255]},
    "yellow_cube": {"lower": [100, 105, 155], "upper": [255, 155, 255]},
    "blue_cube": {"lower": [0, 115, 0], "upper": [255, 165, 115]},
    "green_cube": {"lower": [60, 0, 110], "upper": [255, 110, 175]},
    "black_cube": {"lower": [0, 110, 110], "upper": [75, 145, 145]},
    "cyan_cube": {"lower": [80, 70, 70], "upper": [255, 125, 125]},
}

DEFAULT_RING_PARAMS: Dict[str, Any] = {
    "block_size": 19,
    "c_val": 6,
    "min_area": 800,
    "min_circularity": 0.65,
}

DEFAULT_ISP_PARAMS: Dict[str, Any] = {
    "auto_exposure": True,
    "exposure": -6,
    "auto_wb": True,
    "wb_temp": 4600,
    "gain": 0,
    "anti_flicker_50hz": True,
}

_UNSET = object()


class _TurboJpegEncoder:
    """零依赖 ctypes 封装 libturbojpeg（ARM64 NEON SIMD 加速 JPEG 编码，不可用时返回 None 自动回退 OpenCV）。"""

    _TJPF_BGR = 1
    _TJPF_GRAY = 6
    _TJSAMP_420 = 2
    _TJSAMP_GRAY = 3
    _TJFLAG_FASTDCT = 2048

    def __init__(self) -> None:
        self._lib: Any = None
        self._handle: Any = None
        for cand in (
            "/usr/lib/aarch64-linux-gnu/libturbojpeg.so.0",
            "libturbojpeg.so.0",
            "libturbojpeg.so",
        ):
            try:
                lib = ctypes.CDLL(cand)
                lib.tjInitCompress.argtypes = []
                lib.tjInitCompress.restype = ctypes.c_void_p
                lib.tjDestroy.argtypes = [ctypes.c_void_p]
                lib.tjDestroy.restype = ctypes.c_int
                lib.tjFree.argtypes = [ctypes.c_void_p]
                lib.tjFree.restype = None
                lib.tjCompress2.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_int,
                    ctypes.c_int,
                    ctypes.c_int,
                    ctypes.c_int,
                    ctypes.POINTER(ctypes.c_void_p),
                    ctypes.POINTER(ctypes.c_ulong),
                    ctypes.c_int,
                    ctypes.c_int,
                    ctypes.c_int,
                ]
                lib.tjCompress2.restype = ctypes.c_int
                handle = lib.tjInitCompress()
                if handle:
                    self._lib = lib
                    self._handle = handle
                    break
            except Exception:
                continue

    @property
    def available(self) -> bool:
        return self._lib is not None and bool(self._handle)

    def encode(self, img: np.ndarray, quality: int) -> Optional[bytes]:
        if not self.available or img.dtype != np.uint8:
            return None
        if img.ndim == 2:
            pf, subsamp = self._TJPF_GRAY, self._TJSAMP_GRAY
        elif img.ndim == 3 and img.shape[2] == 3:
            pf, subsamp = self._TJPF_BGR, self._TJSAMP_420
        else:
            return None
        contig = np.ascontiguousarray(img)
        h, w = contig.shape[:2]
        pitch = int(contig.strides[0])
        buf_ptr = ctypes.c_void_p()
        buf_size = ctypes.c_ulong(0)
        try:
            rc = self._lib.tjCompress2(
                self._handle,
                contig.ctypes.data_as(ctypes.c_void_p),
                int(w),
                pitch,
                int(h),
                pf,
                ctypes.byref(buf_ptr),
                ctypes.byref(buf_size),
                subsamp,
                int(quality),
                self._TJFLAG_FASTDCT,
            )
            if rc != 0 or not buf_ptr.value or buf_size.value == 0:
                return None
            return ctypes.string_at(buf_ptr.value, int(buf_size.value))
        except Exception:
            return None
        finally:
            if buf_ptr.value:
                try:
                    self._lib.tjFree(buf_ptr)
                except Exception:
                    pass

    def close(self) -> None:
        if self._lib is not None and self._handle:
            try:
                self._lib.tjDestroy(self._handle)
            except Exception:
                pass
            self._handle = None


def _clamp_lab(vals: Any, fallback: List[int]) -> List[int]:
    if not isinstance(vals, (list, tuple)) or len(vals) != 3:
        return list(fallback)
    out: List[int] = []
    for i in range(3):
        try:
            v = int(round(float(vals[i])))
        except (TypeError, ValueError):
            v = fallback[i]
        out.append(max(0, min(255, v)))
    return out


class VisionStreamer:
    """
    与 GC-2027 上位机 `src/core/visionClient.ts` 100% 协议兼容的轻量 HTTP MJPEG + REST 服务。
    """

    def __init__(
        self,
        port: int = 8080,
        host: str = "0.0.0.0",
        colors: Optional[Dict[str, Dict[str, List[int]]]] = None,
        ring: Optional[Dict[str, Any]] = None,
        isp: Optional[Dict[str, Any]] = None,
        height_mode: str = "high",
        t_lead_ms: int = 280,
        params_save_path: str = "vision_params.json",
        capture_dir: str = "captures",
        max_capture_files: int = 120,
        on_params_change: Optional[Callable[[Dict[str, Any]], None]] = None,
        on_isp_change: Optional[Callable[[Dict[str, Any]], None]] = None,
        on_sim_task: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
        on_save: Optional[Callable[[Dict[str, Any]], List[str]]] = None,
        pixel_to_mm: Optional[Callable[[float, float], Optional[Tuple[float, float]]]] = None,
        get_mapper: Optional[Callable[[], Dict[str, Any]]] = None,
        on_mapper_change: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    ) -> None:
        self.host = host
        self.port = int(port)
        self.params_save_path = params_save_path
        self.capture_dir = capture_dir
        self.max_capture_files = max(12, int(max_capture_files))
        self.on_params_change = on_params_change
        self.on_isp_change = on_isp_change
        self.on_sim_task = on_sim_task
        self.on_save = on_save
        self.pixel_to_mm = pixel_to_mm
        self.get_mapper = get_mapper
        self.on_mapper_change = on_mapper_change

        self._lock = threading.RLock()
        self._frame_cond = threading.Condition(self._lock)
        self._encode_lock = threading.Lock()
        self._jpeg_cache_seq = -1
        self._jpeg_cache: Dict[Tuple[str, int, int], bytes] = {}
        self._turbo = _TurboJpegEncoder()
        self._encoder_name = "turbojpeg" if self._turbo.available else "cv2"
        self._colors: Dict[str, Dict[str, List[int]]] = (
            copy.deepcopy(colors) if colors is not None else copy.deepcopy(DEFAULT_2027_COLORS)
        )
        self._ring: Dict[str, Any] = copy.deepcopy(DEFAULT_RING_PARAMS)
        if ring:
            self._ring.update(ring)
        self._isp: Dict[str, Any] = copy.deepcopy(DEFAULT_ISP_PARAMS)
        if isp:
            self._isp.update(isp)
        self._height_mode: str = "low" if height_mode == "low" else "high"
        self._t_lead_ms: int = max(0, min(1500, int(t_lead_ms)))
        self._active_sim_task: str = "idle"
        self._turntable: Optional[Dict[str, Any]] = None
        self._align: Optional[Dict[str, Any]] = None

        self._raw: Optional[np.ndarray] = None
        self._annotated: Optional[np.ndarray] = None
        self._mask: Optional[np.ndarray] = None
        self._frame_seq = 0
        self._frame_size: Tuple[int, int] = (0, 0)
        self._push_times: deque = deque(maxlen=24)
        self._fps = 0.0
        self._fsm_state = "IDLE"
        self._preview_mode = "color"  # idle | color | ring | qr
        self._selected_color = next(iter(self._colors.keys()), "red_cube")
        self._show_crosshair = True
        self._target: Dict[str, Any] = {"found": False, "mode": "idle"}

        # 流客户端与编码计数（无人拉流时 active_streams == 0，不触发任何 JPEG 编码）
        self._active_streams = 0
        self._stream_fps_reqs: Dict[int, float] = {}
        self.encode_count = 0

        self._httpd: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    # -------------------- 供自研视觉主循环调用的公开 API --------------------

    @property
    def active_streams(self) -> int:
        with self._lock:
            return self._active_streams

    @property
    def requested_max_fps(self) -> float:
        with self._lock:
            return max(self._stream_fps_reqs.values()) if self._stream_fps_reqs else 0.0

    @property
    def preview_mode(self) -> str:
        with self._lock:
            return self._preview_mode

    @property
    def selected_color(self) -> str:
        with self._lock:
            return self._selected_color

    @property
    def show_crosshair(self) -> bool:
        with self._lock:
            return self._show_crosshair

    @property
    def height_mode(self) -> str:
        with self._lock:
            return self._height_mode

    @property
    def t_lead_ms(self) -> int:
        with self._lock:
            return self._t_lead_ms

    @property
    def active_sim_task(self) -> str:
        with self._lock:
            return self._active_sim_task

    def get_isp(self) -> Dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._isp)

    def get_colors(self) -> Dict[str, Dict[str, List[int]]]:
        with self._lock:
            return copy.deepcopy(self._colors)

    def get_ring_params(self) -> Dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._ring)

    def push(
        self,
        raw: Optional[np.ndarray] = None,
        annotated: Optional[np.ndarray] = None,
        mask: Optional[np.ndarray] = None,
        fps: Optional[float] = None,
        fsm_state: Optional[str] = None,
        target: Optional[Dict[str, Any]] = None,
        turntable: Any = _UNSET,
        align: Any = _UNSET,
    ) -> None:
        """
        向串流器提交最新一帧。
        - 仅在内存中保存最新帧引用（无拷贝/无编码），在无人看网页时几乎零 CPU 耗时；
        - 若未传 annotated，自动回退显示 raw；
        - 若未传 fps，内部按滑动窗口自动估算真实帧率。
        """
        now = time.monotonic()
        with self._lock:
            if raw is not None:
                self._raw = raw
                h, w = raw.shape[:2]
                self._frame_size = (int(w), int(h))
            if annotated is not None:
                self._annotated = annotated
                if self._frame_size == (0, 0):
                    h, w = annotated.shape[:2]
                    self._frame_size = (int(w), int(h))
            elif raw is not None:
                self._annotated = raw
            if mask is not None:
                self._mask = mask

            self._frame_seq += 1
            self._jpeg_cache_seq = self._frame_seq
            self._jpeg_cache.clear()
            if fps is not None:
                self._fps = float(fps)
            else:
                self._push_times.append(now)
                if len(self._push_times) >= 2:
                    span = self._push_times[-1] - self._push_times[0]
                    if span > 1e-3:
                        self._fps = (len(self._push_times) - 1) / span

            if fsm_state is not None:
                self._fsm_state = str(fsm_state)
            if target is not None:
                self._target = dict(target)
            if turntable is not _UNSET:
                self._turntable = None if turntable is None else copy.deepcopy(turntable)
            if align is not _UNSET:
                self._align = None if align is None else copy.deepcopy(align)
            self._frame_cond.notify_all()

    def start(self) -> "VisionStreamer":
        """在后台守护线程启动 HTTP 服务（非阻塞），返回自身便于链式调用。"""
        if self._httpd is not None:
            return self
        streamer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_cors(self) -> None:
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")

            def _send_json(self, status: int, obj: Dict[str, Any]) -> None:
                body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self._send_cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _read_json(self) -> Dict[str, Any]:
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length <= 0:
                    return {}
                raw_bytes = self.rfile.read(min(length, 262144))
                return json.loads(raw_bytes.decode("utf-8"))

            def do_OPTIONS(self) -> None:
                self.send_response(204)
                self._send_cors()
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_GET(self) -> None:
                parsed = urlparse(self.path)
                path = parsed.path
                qs = parse_qs(parsed.query)

                if path == "/api/vision/health":
                    self._send_json(200, streamer.get_health())
                    return

                if path == "/api/vision/params":
                    self._send_json(200, streamer.get_params())
                    return

                if path == "/api/vision/mapper":
                    if streamer.get_mapper is None:
                        self._send_json(404, {"ok": False, "error": "当前视觉服务未绑定 DualHeightMapper"})
                        return
                    try:
                        self._send_json(200, {"ok": True, **streamer.get_mapper()})
                    except Exception as exc:
                        self._send_json(500, {"ok": False, "error": str(exc)})
                    return

                if path == "/api/vision/snapshot":
                    view = (qs.get("view", ["annotated"])[0] or "annotated").lower()
                    img = streamer.get_view_image(view)
                    if img is None:
                        self._send_json(503, {"ok": False, "error": "尚无可用视觉帧"})
                        return
                    ok, buf = cv2.imencode(".png", img)
                    if not ok:
                        self._send_json(500, {"ok": False, "error": "PNG 编码失败"})
                        return
                    data = buf.tobytes()
                    self.send_response(200)
                    self._send_cors()
                    self.send_header("Content-Type", "image/png")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return

                if path.startswith("/stream/"):
                    view = path.split("/stream/", 1)[1].strip("/").lower()
                    if view not in ("raw", "annotated", "mask"):
                        self._send_json(404, {"ok": False, "error": f"不支持的视图: {view}"})
                        return
                    try:
                        fps = float(qs.get("fps", ["15"])[0])
                    except ValueError:
                        fps = 15.0
                    try:
                        quality = int(qs.get("q", ["75"])[0])
                    except ValueError:
                        quality = 75
                    try:
                        raw_w = int(qs.get("w", ["0"])[0])
                    except ValueError:
                        raw_w = 0
                    fps = max(1.0, min(30.0, fps))
                    quality = max(30, min(95, quality))
                    max_width = max(160, min(1280, raw_w)) if raw_w > 0 else 0
                    self._serve_mjpeg(view, fps, quality, max_width)
                    return

                self._send_json(404, {"ok": False, "error": f"未知路径: {path}"})

            def do_POST(self) -> None:
                parsed = urlparse(self.path)
                path = parsed.path
                try:
                    body = self._read_json()
                except Exception as exc:
                    self._send_json(400, {"ok": False, "error": f"JSON 解析失败: {exc}"})
                    return

                if path == "/api/vision/params":
                    self._send_json(200, streamer.update_params(body))
                    return

                if path == "/api/vision/mapper":
                    if streamer.on_mapper_change is None:
                        self._send_json(404, {"ok": False, "error": "当前视觉服务未绑定外参热更新回调"})
                        return
                    try:
                        res = streamer.on_mapper_change(body)
                        self._send_json(200, {"ok": True, **res})
                    except Exception as exc:
                        self._send_json(400, {"ok": False, "error": str(exc)})
                    return

                if path == "/api/vision/save":
                    try:
                        saved = streamer.save_params()
                        self._send_json(200, {"ok": True, "saved": saved})
                    except Exception as exc:
                        self._send_json(500, {"ok": False, "error": str(exc)})
                    return

                if path == "/api/vision/sample_lab":
                    try:
                        u_norm = float(body.get("u_norm", 0.5))
                        v_norm = float(body.get("v_norm", 0.5))
                        radius = int(body.get("radius", 5))
                        res = streamer.sample_lab(u_norm, v_norm, radius)
                        self._send_json(200 if res.get("ok") else 400, res)
                    except Exception as exc:
                        self._send_json(400, {"ok": False, "error": str(exc)})
                    return

                if path == "/api/vision/capture":
                    try:
                        tag = str(body.get("tag", "") or "")
                        res = streamer.capture_to_disk(tag)
                        self._send_json(200 if res.get("ok") else 503, res)
                    except Exception as exc:
                        self._send_json(500, {"ok": False, "error": str(exc)})
                    return

                if path == "/api/vision/sim_task":
                    try:
                        res = streamer.trigger_sim_task(body)
                        self._send_json(200 if res.get("ok") else 400, res)
                    except Exception as exc:
                        self._send_json(400, {"ok": False, "error": str(exc)})
                    return

                self._send_json(404, {"ok": False, "error": f"未知路径: {path}"})

            def _serve_mjpeg(self, view: str, fps: float, quality: int, max_width: int = 0) -> None:
                boundary = "gc2027frame"
                try:
                    self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    self.connection.settimeout(2.5)
                except OSError:
                    pass
                self.send_response(200)
                self._send_cors()
                self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
                self.send_header("Pragma", "no-cache")
                self.send_header("Connection", "close")
                self.send_header("Content-Type", f"multipart/x-mixed-replace; boundary={boundary}")
                self.end_headers()

                stream_id = threading.get_ident()
                with streamer._lock:
                    streamer._stream_fps_reqs[stream_id] = fps
                streamer._inc_stream(1)
                interval = 1.0 / fps
                last_seq = -1
                last_send_ts = 0.0
                try:
                    while True:
                        t0 = time.monotonic()
                        # 零轮询等待新帧；停帧时最多 1.5s 超时主动发保活帧，快速剔除僵尸连接
                        seq = streamer.wait_for_frame(last_seq, timeout=1.5)
                        if seq == last_seq and (time.monotonic() - last_send_ts) < 1.5:
                            continue
                        payload, enc_seq = streamer.encode_view_jpeg(view, quality, max_width)
                        if payload is None:
                            time.sleep(0.05)
                            continue
                        last_seq = enc_seq
                        last_send_ts = time.monotonic()
                        header = (
                            f"--{boundary}\r\n"
                            f"Content-Type: image/jpeg\r\n"
                            f"Content-Length: {len(payload)}\r\n\r\n"
                        ).encode("ascii")
                        self.wfile.write(header)
                        self.wfile.write(payload)
                        self.wfile.write(b"\r\n")
                        self.wfile.flush()

                        elapsed = time.monotonic() - t0
                        if elapsed < interval:
                            time.sleep(interval - elapsed)
                except (
                    BrokenPipeError,
                    ConnectionResetError,
                    ConnectionAbortedError,
                    TimeoutError,
                    socket.timeout,
                    OSError,
                ):
                    pass
                finally:
                    with streamer._lock:
                        streamer._stream_fps_reqs.pop(stream_id, None)
                    streamer._inc_stream(-1)

        class ReusableThreadingHTTPServer(ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

        self._httpd = ReusableThreadingHTTPServer((self.host, self.port), Handler)
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            name="gc2027-vision-streamer",
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        with self._frame_cond:
            self._frame_cond.notify_all()
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None
        self._thread = None

    # -------------------- 内部状态与接口实现 --------------------

    def _inc_stream(self, delta: int) -> None:
        with self._lock:
            self._active_streams = max(0, self._active_streams + delta)

    def _inc_encode(self) -> None:
        with self._lock:
            self.encode_count += 1

    def wait_for_frame(self, last_seq: int, timeout: float = 1.5) -> int:
        """零轮询等待新帧序号推进，超时后返回当前序号用于发送保活帧。"""
        with self._frame_cond:
            if self._frame_seq == last_seq:
                self._frame_cond.wait(timeout=timeout)
            return self._frame_seq

    def _get_view_ref_with_seq(self, view: str) -> Tuple[Optional[np.ndarray], int]:
        with self._lock:
            seq = self._frame_seq
            if view == "raw":
                img = self._raw if self._raw is not None else self._annotated
            elif view == "mask":
                img = self._mask
            else:
                img = self._annotated if self._annotated is not None else self._raw
            return img, seq

    def encode_view_jpeg(self, view: str, quality: int, max_width: int = 0) -> Tuple[Optional[bytes], int]:
        """
        Encode-Once-Fan-Out 单帧共享 JPEG 编码：
        同一 frame_seq 下相同 (view, quality, max_width) 的多个客户端仅执行 1 次 cv2.imencode。
        """
        key = (view, int(quality), int(max_width))
        with self._lock:
            seq = self._frame_seq
            if self._jpeg_cache_seq == seq and key in self._jpeg_cache:
                return self._jpeg_cache[key], seq

        with self._encode_lock:
            with self._lock:
                seq = self._frame_seq
                if self._jpeg_cache_seq == seq and key in self._jpeg_cache:
                    return self._jpeg_cache[key], seq
                img, seq = self._get_view_ref_with_seq(view)
            if img is None:
                return None, seq
            encode_img = img
            if max_width > 0 and img.shape[1] > max_width:
                new_h = max(1, int(round(img.shape[0] * max_width / img.shape[1])))
                encode_img = cv2.resize(img, (max_width, new_h), interpolation=cv2.INTER_AREA)
            payload = self._turbo.encode(encode_img, int(quality)) if self._turbo.available else None
            if payload is None:
                ok, buf = cv2.imencode(".jpg", encode_img, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
                if not ok:
                    return None, seq
                payload = buf.tobytes()
            with self._lock:
                self.encode_count += 1
                if self._frame_seq == seq:
                    self._jpeg_cache_seq = seq
                    self._jpeg_cache[key] = payload
            return payload, seq

    def get_view_with_seq(self, view: str) -> Tuple[Optional[np.ndarray], int]:
        with self._lock:
            seq = self._frame_seq
            if view == "raw":
                img = self._raw if self._raw is not None else self._annotated
            elif view == "mask":
                img = self._mask
            else:
                img = self._annotated if self._annotated is not None else self._raw
            if img is None:
                return None, seq
            return img.copy(), seq

    def get_view_image(self, view: str) -> Optional[np.ndarray]:
        img, _ = self.get_view_with_seq(view)
        return img

    def get_health(self) -> Dict[str, Any]:
        with self._lock:
            payload: Dict[str, Any] = {
                "ok": True,
                "fps": round(self._fps, 1),
                "active_streams": self._active_streams,
                "encode_count": self.encode_count,
                "encoder": self._encoder_name,
                "frame_size": [self._frame_size[0], self._frame_size[1]],
                "fsm_state": self._fsm_state,
                "preview_mode": self._preview_mode,
                "selected_color": self._selected_color,
                "show_crosshair": self._show_crosshair,
                "mapper_valid": self.pixel_to_mm is not None,
                "height_mode": self._height_mode,
                "t_lead_ms": self._t_lead_ms,
                "active_sim_task": self._active_sim_task,
                "target": copy.deepcopy(self._target),
            }
            if self._turntable is not None:
                payload["turntable"] = copy.deepcopy(self._turntable)
            if self._align is not None:
                payload["align"] = copy.deepcopy(self._align)
            return payload

    def get_params(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "ok": True,
                "colors": copy.deepcopy(self._colors),
                "ring": copy.deepcopy(self._ring),
                "isp": copy.deepcopy(self._isp),
                "height_mode": self._height_mode,
                "t_lead_ms": self._t_lead_ms,
                "preview_mode": self._preview_mode,
                "selected_color": self._selected_color,
                "show_crosshair": self._show_crosshair,
            }

    def trigger_sim_task(self, req: Dict[str, Any]) -> Dict[str, Any]:
        """响应上位机「桌面单测模拟触发」请求（免底盘实车联测视觉状态机）。"""
        task = str(req.get("task", "idle") or "idle")
        if task not in ("idle", "turntable_grab", "ring_align", "stack_align"):
            return {"ok": False, "error": f"不支持的模拟任务: {task}"}
        with self._lock:
            self._active_sim_task = task
            if task == "turntable_grab":
                self._height_mode = "high"
                self._preview_mode = "color"
            elif task in ("ring_align", "stack_align"):
                self._height_mode = "low"
                self._preview_mode = "ring" if task == "ring_align" else "color"
            target_color = req.get("target_color")
            if isinstance(target_color, str) and target_color in self._colors:
                self._selected_color = target_color
            selected_color = self._selected_color
            height_mode = self._height_mode

        extra: Dict[str, Any] = {}
        if self.on_sim_task is not None:
            res = self.on_sim_task(
                {
                    "task": task,
                    "target_color": selected_color,
                    "height_mode": height_mode,
                    "end_yaw_deg": float(req.get("end_yaw_deg", 0.0) or 0.0),
                }
            )
            if isinstance(res, dict):
                extra = res
        return {
            "ok": True,
            "task": task,
            "height_mode": height_mode,
            "target_color": selected_color,
            **extra,
        }

    def update_params(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if patch.get("ensure_2027_six_colors"):
                for name, rng in DEFAULT_2027_COLORS.items():
                    if name not in self._colors:
                        self._colors[name] = copy.deepcopy(rng)

            del_name = patch.get("delete_color")
            if isinstance(del_name, str) and del_name in self._colors and len(self._colors) > 1:
                del self._colors[del_name]
                if self._selected_color == del_name:
                    self._selected_color = next(iter(self._colors.keys()))

            colors_patch = patch.get("colors")
            if isinstance(colors_patch, dict):
                for name, entry in colors_patch.items():
                    if not isinstance(entry, dict):
                        continue
                    cur = self._colors.get(name, {"lower": [0, 0, 0], "upper": [255, 255, 255]})
                    self._colors[name] = {
                        "lower": _clamp_lab(entry.get("lower"), cur["lower"]),
                        "upper": _clamp_lab(entry.get("upper"), cur["upper"]),
                    }

            ring_patch = patch.get("ring")
            if isinstance(ring_patch, dict):
                if "block_size" in ring_patch:
                    bs = max(3, int(ring_patch["block_size"]))
                    self._ring["block_size"] = bs if bs % 2 == 1 else bs + 1
                if "c_val" in ring_patch:
                    self._ring["c_val"] = int(ring_patch["c_val"])
                if "min_area" in ring_patch:
                    self._ring["min_area"] = max(50, int(ring_patch["min_area"]))
                if "min_circularity" in ring_patch:
                    self._ring["min_circularity"] = round(
                        float(np.clip(float(ring_patch["min_circularity"]), 0.1, 1.0)), 3
                    )

            pm = patch.get("preview_mode")
            if pm in ("idle", "color", "ring", "qr"):
                self._preview_mode = pm

            sc = patch.get("selected_color")
            if isinstance(sc, str) and sc in self._colors:
                self._selected_color = sc

            if "show_crosshair" in patch:
                self._show_crosshair = bool(patch["show_crosshair"])

            hm = patch.get("height_mode")
            if hm in ("high", "low"):
                self._height_mode = hm

            if "t_lead_ms" in patch:
                try:
                    self._t_lead_ms = max(0, min(1500, int(round(float(patch["t_lead_ms"])))))
                except (TypeError, ValueError):
                    pass

            isp_updated = False
            isp_patch = patch.get("isp")
            if isinstance(isp_patch, dict):
                if "auto_exposure" in isp_patch:
                    self._isp["auto_exposure"] = bool(isp_patch["auto_exposure"])
                    isp_updated = True
                if "exposure" in isp_patch:
                    self._isp["exposure"] = max(-13, min(-1, int(round(float(isp_patch["exposure"])))))
                    isp_updated = True
                if "auto_wb" in isp_patch:
                    self._isp["auto_wb"] = bool(isp_patch["auto_wb"])
                    isp_updated = True
                if "wb_temp" in isp_patch:
                    self._isp["wb_temp"] = max(2800, min(6500, int(round(float(isp_patch["wb_temp"])))))
                    isp_updated = True
                if "gain" in isp_patch:
                    self._isp["gain"] = max(0, min(100, int(round(float(isp_patch["gain"])))))
                    isp_updated = True
                if "anti_flicker_50hz" in isp_patch:
                    self._isp["anti_flicker_50hz"] = bool(isp_patch["anti_flicker_50hz"])
                    isp_updated = True

            snapshot = self.get_params()

        if isp_updated and self.on_isp_change is not None:
            try:
                self.on_isp_change(snapshot["isp"])
            except Exception:
                pass
        if self.on_params_change is not None:
            try:
                self.on_params_change(snapshot)
            except Exception:
                pass
        return snapshot

    def save_params(self) -> List[str]:
        snapshot = self.get_params()
        if self.on_save is not None:
            return list(self.on_save(snapshot))
        parent = os.path.dirname(os.path.abspath(self.params_save_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        payload = {
            "colors": snapshot["colors"],
            "ring": snapshot["ring"],
            "isp": snapshot["isp"],
            "height_mode": snapshot["height_mode"],
            "t_lead_ms": snapshot["t_lead_ms"],
        }
        tmp_path = f"{self.params_save_path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self.params_save_path)
        return [self.params_save_path]

    def sample_lab(self, u_norm: float, v_norm: float, radius: int = 5) -> Dict[str, Any]:
        raw = self.get_view_image("raw")
        if raw is None:
            return {"ok": False, "error": "尚无原图可用于取色"}
        h, w = raw.shape[:2]
        u = int(np.clip(round(u_norm * (w - 1)), 0, w - 1))
        v = int(np.clip(round(v_norm * (h - 1)), 0, h - 1))
        r = max(1, min(25, int(radius)))
        patch = raw[max(0, v - r) : min(h, v + r + 1), max(0, u - r) : min(w, u + r + 1)]
        lab_patch = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB)
        mean_lab = [int(round(float(x))) for x in lab_patch.reshape(-1, 3).mean(axis=0)]
        mean_bgr = [int(round(float(x))) for x in patch.reshape(-1, 3).mean(axis=0)]
        hex_color = f"#{mean_bgr[2]:02x}{mean_bgr[1]:02x}{mean_bgr[0]:02x}"

        phys_x_mm: Optional[float] = None
        phys_y_mm: Optional[float] = None
        if self.pixel_to_mm is not None:
            try:
                mapped = self.pixel_to_mm(float(u), float(v))
                if mapped is not None:
                    phys_x_mm = round(float(mapped[0]), 2)
                    phys_y_mm = round(float(mapped[1]), 2)
            except Exception:
                pass

        return {
            "ok": True,
            "u": u,
            "v": v,
            "lab": mean_lab,
            "hex": hex_color,
            "phys_x_mm": phys_x_mm,
            "phys_y_mm": phys_y_mm,
        }

    def capture_to_disk(self, tag: str = "") -> Dict[str, Any]:
        with self._lock:
            raw = self._raw.copy() if self._raw is not None else None
            ann = self._annotated.copy() if self._annotated is not None else None
            msk = self._mask.copy() if self._mask is not None else None
        if raw is None and ann is None:
            return {"ok": False, "error": "尚无画面可抓拍"}

        os.makedirs(self.capture_dir, exist_ok=True)
        safe_tag = "".join(ch for ch in tag if ch.isalnum() or ch in ("-", "_"))[:24]
        prefix = datetime.now().strftime("%Y%m%d_%H%M%S") + (f"_{safe_tag}" if safe_tag else "")
        files: List[str] = []
        for name, img in (("raw", raw), ("annotated", ann), ("mask", msk)):
            if img is None:
                continue
            fpath = os.path.join(self.capture_dir, f"{prefix}_{name}.png")
            cv2.imwrite(fpath, img)
            files.append(fpath)

        # 自动轮转清理超出容量上限的最旧抓拍图片，防止写满树莓派 SD 卡
        pruned = 0
        try:
            entries: List[Tuple[float, str]] = []
            for entry in os.scandir(self.capture_dir):
                if not entry.is_file():
                    continue
                if entry.name.lower().endswith((".png", ".jpg")):
                    entries.append((entry.stat().st_mtime, entry.path))
            overflow = len(entries) - self.max_capture_files
            if overflow > 0:
                entries.sort(key=lambda item: item[0])
                for _, old_path in entries[:overflow]:
                    try:
                        os.remove(old_path)
                        pruned += 1
                    except OSError:
                        pass
        except OSError:
            pass

        return {"ok": True, "prefix": prefix, "files": files, "pruned": pruned}


class H7BridgeClient:
    """
    通过上位机本机 Node 串口桥（默认 http://127.0.0.1:8899）与 STM32H7 通信的零依赖客户端。
    解决树莓派上「视觉 Python + 7 寸 HUD + 远程 PC」三端共享同一根 STM32H7 USB 串口线时的冲突问题。
    """

    def __init__(self, bridge_url: str = "http://127.0.0.1:8899", timeout: float = 1.5) -> None:
        self.base_url = bridge_url.rstrip("/")
        self.timeout = float(timeout)
        self._rx_cursor = 0

    def _req_json(self, method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = Request(url, data=data, headers=headers, method=method)
        try:
            with urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            try:
                return json.loads(exc.read().decode("utf-8"))
            except Exception:
                return {"ok": False, "error": f"HTTP {exc.code}"}
        except URLError as exc:
            return {"ok": False, "error": f"无法连接串口桥 {self.base_url}: {exc.reason}"}

    def get_status(self) -> Dict[str, Any]:
        """查询 H7 串口桥是否在线与当前已打开的端口。"""
        return self._req_json("GET", "/api/serial/status")

    def send_frame(
        self,
        frame_type: str,
        data: Optional[Dict[str, Any]] = None,
        priority: bool = False,
    ) -> Dict[str, Any]:
        """向 H7 发送标准 JSON 协议帧（后端自动补齐 ver / seq / ts）。"""
        return self._req_json(
            "POST",
            "/api/serial/send",
            {"type": frame_type, "data": data or {}, "priority": bool(priority)},
        )

    def send_arm_offset(self, dx_mm: float, dy_mm: float, found: bool = True) -> Dict[str, Any]:
        """向 H7 下发并联 SCARA 视觉对中偏差（ARM_OFFSET）。"""
        payload: Dict[str, Any] = {"found": bool(found)}
        if found:
            payload["dx_mm"] = round(float(dx_mm), 2)
            payload["dy_mm"] = round(float(dy_mm), 2)
        return self.send_frame("ARM_OFFSET", payload)

    def send_coord_result(
        self,
        x_mm: float,
        y_mm: float,
        color: str = "",
        extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """向 H7 上报识别到的目标物理坐标（COORD_RESULT）。"""
        payload: Dict[str, Any] = {
            "x_mm": round(float(x_mm), 2),
            "y_mm": round(float(y_mm), 2),
        }
        if color:
            payload["color"] = color
        if extra:
            payload.update(extra)
        return self.send_frame("COORD_RESULT", payload)

    def poll_rx(self, since_id: Optional[int] = None) -> Dict[str, Any]:
        """
        增量拉取 H7 发回的 JSON 帧（如 FIND_BLOCK / FIND_RING / TELEMETRY / ARRIVED）。
        默认自动维护游标，不重复消费旧帧。
        """
        cursor = self._rx_cursor if since_id is None else int(since_id)
        res = self._req_json("GET", f"/api/serial/rx?since={cursor}")
        if res.get("ok") and isinstance(res.get("latestId"), int):
            self._rx_cursor = res["latestId"]
        return res

    def get_task_code(self) -> Optional[Dict[str, Any]]:
        """获取上位机独立扫码口已校验的 2027 四组任务码（无任务码时返回 None）。"""
        res = self._req_json("GET", "/api/qr/status")
        if not res.get("ok"):
            return None
        return res.get("lastValidScan") or res.get("lastScan")
