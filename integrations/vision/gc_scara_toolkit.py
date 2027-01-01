#!/usr/bin/env python3
"""
GC-2027 并联 SCARA 视觉可插拔算法工具箱（单文件、纯标准库 + OpenCV + NumPy）

五个完全解耦的工程组件，可按需单独 import 进你自己的任意 Python 视觉主程序：
  1. UvcCameraController : YUY2 640×480 @ 30fps 低延迟采图 + UVC ISP 在线锁定（曝光/色温/增益/50Hz 防频闪）
  2. SixColorClassifier  : 2027 国赛 6 色提取（禁黑/浅蓝全局 CLAHE 污染 + 转盘圆形 ROI + 多帧滑动投票）
  3. DualHeightMapper    : 高位(250~400mm)/低位(100~200mm) 双外参比例尺 + 相机-夹爪偏置 + end_yaw_deg 旋转变换
  4. TurntableTracker    : Ø300 转盘三点圆心/角速度 ω(t) EMA 滤波 + 静止优先 / t_lead 提前量双模拦截判定
  5. ThreeRingAligner    : 粗加工/暂存区 ±1.5mm 三环连放（中环/底块基准 + 边缘直线偏航角 Δθ 杠杆补偿）
"""

from __future__ import annotations

import json
import math
import os
import platform
import shutil
import subprocess
import threading
import time
from collections import Counter, deque
from dataclasses import dataclass, field
from typing import Any, Callable, Deque, Dict, Iterable, List, Optional, Sequence, Tuple

import cv2
import numpy as np

# 2027 国赛初赛 6 色编号映射（严格对齐任务码 1..6）
COLOR_ID_TO_NAME: Dict[int, str] = {
    1: "red_cube",
    2: "yellow_cube",
    3: "blue_cube",
    4: "green_cube",
    5: "black_cube",
    6: "cyan_cube",
}
COLOR_NAME_TO_ID: Dict[str, int] = {v: k for k, v in COLOR_ID_TO_NAME.items()}

# 对亮暗极为敏感、严禁开启全局 CLAHE 拉伸亮度的颜色集合
NO_CLAHE_COLORS = frozenset({"black_cube", "cyan_cube"})


# ==============================================================================
# 1. UVC 相机 YUY2 低延迟采图与 ISP 硬件锁定控制器
# ==============================================================================
@dataclass
class CameraIspConfig:
    auto_exposure: bool = True
    exposure: int = -6           # 典型范围 -13 ~ -1（对应 Sonix 0C45:6366 实测）
    auto_wb: bool = True
    wb_temp: int = 4600          # 2800K ~ 6500K
    gain: int = 0                # 0 ~ 100
    anti_flicker_50hz: bool = True

    def to_dict(self) -> Dict[str, Any]:
        return {
            "auto_exposure": bool(self.auto_exposure),
            "exposure": int(self.exposure),
            "auto_wb": bool(self.auto_wb),
            "wb_temp": int(self.wb_temp),
            "gain": int(self.gain),
            "anti_flicker_50hz": bool(self.anti_flicker_50hz),
        }

    def update(self, patch: Dict[str, Any]) -> "CameraIspConfig":
        if "auto_exposure" in patch:
            self.auto_exposure = bool(patch["auto_exposure"])
        if "exposure" in patch:
            self.exposure = max(-13, min(-1, int(round(float(patch["exposure"])))))
        if "auto_wb" in patch:
            self.auto_wb = bool(patch["auto_wb"])
        if "wb_temp" in patch:
            self.wb_temp = max(2800, min(6500, int(round(float(patch["wb_temp"])))))
        if "gain" in patch:
            self.gain = max(0, min(100, int(round(float(patch["gain"])))))
        if "anti_flicker_50hz" in patch:
            self.anti_flicker_50hz = bool(patch["anti_flicker_50hz"])
        return self


class UvcCameraController:
    """
    面向树莓派 5 (V4L2) 与 Windows (DirectShow) 的免驱 UVC 摄像头控制器。
    默认强制请求 YUY2 640×480 @ 30fps（零 JPEG 色度模糊，兼顾 6 色纯度与最低延迟）。
    """

    def __init__(
        self,
        device: Any = "/dev/gc_cam",
        width: int = 640,
        height: int = 480,
        fps: int = 30,
        pixel_format: str = "YUYV",
        isp: Optional[CameraIspConfig] = None,
        threaded: bool = False,
    ) -> None:
        self.device = device
        self.width = int(width)
        self.height = int(height)
        self.fps = int(fps)
        self.pixel_format = pixel_format.upper()
        self.isp = isp if isp is not None else CameraIspConfig()
        self.threaded = bool(threaded)
        self.cap: Optional[cv2.VideoCapture] = None
        self._resolved_dev_path: Optional[str] = None
        self._cap_lock = threading.Lock()
        self._frame_cond = threading.Condition()
        self._latest_frame: Optional[np.ndarray] = None
        self._latest_ok: bool = False
        self._latest_seq: int = 0
        self._last_read_seq: int = 0
        self._grab_stop = threading.Event()
        self._grab_thread: Optional[threading.Thread] = None

    def open(self) -> bool:
        is_linux = platform.system() == "Linux"
        dev_arg = self.device
        if is_linux and isinstance(dev_arg, str):
            if os.path.exists(dev_arg):
                self._resolved_dev_path = os.path.realpath(dev_arg)
                dev_arg = self._resolved_dev_path
            else:
                # /dev/gc_cam 不存在时优雅回退到索引 0
                dev_arg = 0
                self._resolved_dev_path = "/dev/video0"
        elif is_linux and isinstance(dev_arg, int):
            self._resolved_dev_path = f"/dev/video{dev_arg}"

        backend = cv2.CAP_V4L2 if is_linux else cv2.CAP_DSHOW
        cap = cv2.VideoCapture(dev_arg, backend)
        if not cap.isOpened():
            cap = cv2.VideoCapture(dev_arg)
        if not cap.isOpened():
            return False

        # 尽量减小内核帧队列缓冲，避免视觉拿到 2~3 帧之前的过期画面
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        fourcc_code = "YUY2" if (not is_linux and self.pixel_format == "YUYV") else self.pixel_format
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*fourcc_code))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.height)
        cap.set(cv2.CAP_PROP_FPS, self.fps)

        self.cap = cap
        self.apply_isp(self.isp)
        if self.threaded:
            self.start_capture_thread()
        return True

    def start_capture_thread(self) -> None:
        """启动后台最新帧抓图线程，持续丢弃驱动旧帧以消除 V4L2 排队延迟。"""
        if self._grab_thread is not None and self._grab_thread.is_alive():
            return
        self.threaded = True
        self._grab_stop.clear()
        self._grab_thread = threading.Thread(
            target=self._capture_loop,
            name="gc2027-uvc-grabber",
            daemon=True,
        )
        self._grab_thread.start()

    def _capture_loop(self) -> None:
        while not self._grab_stop.is_set():
            with self._cap_lock:
                cap = self.cap
                if cap is None:
                    break
                ok, frame = cap.read()
            if ok and frame is not None:
                with self._frame_cond:
                    self._latest_ok = True
                    self._latest_frame = frame
                    self._latest_seq += 1
                    self._frame_cond.notify_all()
            else:
                with self._frame_cond:
                    self._latest_ok = False
                    self._frame_cond.notify_all()
                time.sleep(0.01)

    def read(self, wait_new: bool = True, timeout: float = 0.25) -> Tuple[bool, Optional[np.ndarray]]:
        if self._grab_thread is not None and self._grab_thread.is_alive():
            with self._frame_cond:
                if wait_new and self._latest_seq == self._last_read_seq and not self._grab_stop.is_set():
                    self._frame_cond.wait(timeout=timeout)
                self._last_read_seq = self._latest_seq
                return self._latest_ok, self._latest_frame
        if self.cap is None:
            return False, None
        with self._cap_lock:
            if self.cap is None:
                return False, None
            return self.cap.read()

    def apply_isp(self, cfg: Optional[CameraIspConfig] = None) -> Dict[str, Any]:
        """热下发曝光/白平衡/增益/50Hz 防频闪（Linux 下额外调用 v4l2-ctl 确保真实生效）。"""
        if cfg is not None:
            self.isp = cfg
        if self.cap is None:
            return self.isp.to_dict()

        is_linux = platform.system() == "Linux"
        with self._cap_lock:
            if self.cap is None:
                return self.isp.to_dict()
            if is_linux:
                # V4L2 OpenCV: auto_exposure 3=Auto, 1=Manual
                self.cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 3 if self.isp.auto_exposure else 1)
                if not self.isp.auto_exposure:
                    # 将 -13..-1 指数档近似映射到 V4L2 100us 单位 (2^exp * 10000)
                    v4l2_exp = max(1, min(5000, int(round((2.0 ** self.isp.exposure) * 10000.0))))
                    self.cap.set(cv2.CAP_PROP_EXPOSURE, v4l2_exp)
                self.cap.set(cv2.CAP_PROP_AUTO_WB, 1 if self.isp.auto_wb else 0)
                if not self.isp.auto_wb:
                    self.cap.set(cv2.CAP_PROP_WB_TEMPERATURE, self.isp.wb_temp)
                self.cap.set(cv2.CAP_PROP_GAIN, self.isp.gain)
            else:
                # Windows DirectShow
                self.cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 0.75 if self.isp.auto_exposure else 0.25)
                if not self.isp.auto_exposure:
                    self.cap.set(cv2.CAP_PROP_EXPOSURE, self.isp.exposure)
                self.cap.set(cv2.CAP_PROP_AUTO_WB, 1 if self.isp.auto_wb else 0)
                if not self.isp.auto_wb:
                    self.cap.set(cv2.CAP_PROP_WB_TEMPERATURE, self.isp.wb_temp)
                self.cap.set(cv2.CAP_PROP_GAIN, self.isp.gain)

        if is_linux:
            self._apply_v4l2_ctl()

        return self.isp.to_dict()

    def _apply_v4l2_ctl(self) -> None:
        if not self._resolved_dev_path or shutil.which("v4l2-ctl") is None:
            return
        ctrls: List[str] = []
        if self.isp.anti_flicker_50hz:
            ctrls.append("power_line_frequency=1")
        ctrls.append(f"auto_exposure={3 if self.isp.auto_exposure else 1}")
        if not self.isp.auto_exposure:
            v4l2_exp = max(1, min(5000, int(round((2.0 ** self.isp.exposure) * 10000.0))))
            ctrls.append(f"exposure_time_absolute={v4l2_exp}")
        ctrls.append(f"white_balance_automatic={1 if self.isp.auto_wb else 0}")
        if not self.isp.auto_wb:
            ctrls.append(f"white_balance_temperature={self.isp.wb_temp}")
        ctrls.append(f"gain={self.isp.gain}")
        try:
            subprocess.run(
                ["v4l2-ctl", "-d", self._resolved_dev_path, "-c", ",".join(ctrls)],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=1.0,
            )
        except Exception:
            pass

    def close(self) -> None:
        self._grab_stop.set()
        with self._frame_cond:
            self._frame_cond.notify_all()
        if self._grab_thread is not None:
            self._grab_thread.join(timeout=1.0)
            self._grab_thread = None
        with self._cap_lock:
            if self.cap is not None:
                self.cap.release()
                self.cap = None


# ==============================================================================
# 2. 2027 六色防 CLAHE 污染提取器 + 多帧投票器
# ==============================================================================
@dataclass
class ColorBlob:
    color: str
    color_id: int
    u: float
    v: float
    area: float
    bbox: Tuple[int, int, int, int]  # (x, y, w, h)


class SixColorClassifier:
    """
    2027 工创赛 6 色（红/黄/蓝/绿/黑/浅蓝）抗干扰色块提取器：
    - 强制对 black_cube / cyan_cube 禁用全局 CLAHE，保留真实亮度 L 区分度；
    - 支持转盘圆形 ROI 遮罩，过滤车体支架与场地边缘杂色；
    - 内置多帧投票器稳定标签输出。
    """

    def __init__(
        self,
        colors_cfg: Dict[str, Dict[str, List[int]]],
        min_area: float = 280.0,
        use_clahe_for_vivid: bool = False,
        vote_window: int = 5,
    ) -> None:
        self.colors_cfg = colors_cfg
        self.min_area = float(min_area)
        self.use_clahe_for_vivid = bool(use_clahe_for_vivid)
        self._clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        self._kernel = np.ones((5, 5), np.uint8)
        self._votes: Dict[str, Deque[str]] = {}
        self._vote_window = max(1, int(vote_window))

    def _prepare_lab(self, bgr: np.ndarray, apply_clahe: bool) -> np.ndarray:
        blurred = cv2.GaussianBlur(bgr, (5, 5), 0)
        lab = cv2.cvtColor(blurred, cv2.COLOR_BGR2LAB)
        if not apply_clahe:
            return lab
        l_ch, a_ch, b_ch = cv2.split(lab)
        l_eq = self._clahe.apply(l_ch)
        return cv2.merge((l_eq, a_ch, b_ch))

    def detect_color(
        self,
        bgr: np.ndarray,
        color_name: str,
        roi_circle: Optional[Tuple[float, float, float]] = None,
        precomputed_lab: Optional[np.ndarray] = None,
    ) -> Tuple[List[ColorBlob], np.ndarray]:
        """提取指定颜色在画面（或转盘圆形 ROI）内的全部候选色块（按面积降序）。"""
        h, w = bgr.shape[:2]
        rng = self.colors_cfg.get(color_name)
        if not rng:
            return [], np.zeros((h, w), dtype=np.uint8)

        # 关键防坑：黑色与浅蓝色严禁全局 CLAHE，避免黑块变灰或浅蓝/深蓝亮度塌缩
        if precomputed_lab is not None:
            lab = precomputed_lab
        else:
            allow_clahe = self.use_clahe_for_vivid and (color_name not in NO_CLAHE_COLORS)
            lab = self._prepare_lab(bgr, apply_clahe=allow_clahe)

        lower = np.array(rng["lower"], dtype=np.uint8)
        upper = np.array(rng["upper"], dtype=np.uint8)
        mask = cv2.inRange(lab, lower, upper)

        if roi_circle is not None:
            cx, cy, r = roi_circle
            roi_mask = np.zeros((h, w), dtype=np.uint8)
            cv2.circle(roi_mask, (int(round(cx)), int(round(cy))), int(round(r)), 255, -1)
            mask = cv2.bitwise_and(mask, roi_mask)

        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, self._kernel)
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, self._kernel)

        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        blobs: List[ColorBlob] = []
        cid = COLOR_NAME_TO_ID.get(color_name, 0)
        for cnt in contours:
            area = float(cv2.contourArea(cnt))
            if area < self.min_area:
                continue
            x, y, bw, bh = cv2.boundingRect(cnt)
            m = cv2.moments(cnt)
            if m["m00"] > 1e-3:
                u = m["m10"] / m["m00"]
                v = m["m01"] / m["m00"]
            else:
                u = x + bw * 0.5
                v = y + bh * 0.5
            blobs.append(ColorBlob(color=color_name, color_id=cid, u=u, v=v, area=area, bbox=(x, y, bw, bh)))

        blobs.sort(key=lambda b: b.area, reverse=True)
        return blobs, mask

    def detect_all_colors(
        self,
        bgr: np.ndarray,
        roi_circle: Optional[Tuple[float, float, float]] = None,
        max_per_color: int = 1,
    ) -> List[ColorBlob]:
        """在转盘 ROI 内一次性扫描全部已配置颜色，按面积排序返回（单帧共享 LAB 计算）。"""
        blobs, _ = self.detect_all_with_mask(
            bgr, target_color="", roi_circle=roi_circle, max_per_color=max_per_color
        )
        return blobs

    def detect_all_with_mask(
        self,
        bgr: np.ndarray,
        target_color: str,
        roi_circle: Optional[Tuple[float, float, float]] = None,
        max_per_color: int = 1,
    ) -> Tuple[List[ColorBlob], np.ndarray]:
        """单次遍历全部已配置颜色并同步返回 target_color 的二值 mask，避免每帧重复模糊与 BGR2LAB。"""
        h, w = bgr.shape[:2]
        out: List[ColorBlob] = []
        target_mask: Optional[np.ndarray] = None

        lab_plain: Optional[np.ndarray] = None
        lab_clahe: Optional[np.ndarray] = None
        need_clahe = self.use_clahe_for_vivid and any(c not in NO_CLAHE_COLORS for c in self.colors_cfg.keys())
        need_plain = (not self.use_clahe_for_vivid) or any(c in NO_CLAHE_COLORS for c in self.colors_cfg.keys())
        if need_plain:
            lab_plain = self._prepare_lab(bgr, apply_clahe=False)
        if need_clahe:
            lab_clahe = self._prepare_lab(bgr, apply_clahe=True)

        for cname in self.colors_cfg.keys():
            use_clahe = self.use_clahe_for_vivid and (cname not in NO_CLAHE_COLORS)
            lab = lab_clahe if (use_clahe and lab_clahe is not None) else lab_plain
            blobs, mask = self.detect_color(bgr, cname, roi_circle=roi_circle, precomputed_lab=lab)
            out.extend(blobs[:max_per_color])
            if cname == target_color:
                target_mask = mask

        out.sort(key=lambda b: b.area, reverse=True)
        if target_mask is None:
            target_mask = np.zeros((h, w), dtype=np.uint8)
        return out, target_mask

    def vote_slot(self, slot_key: str, observed_color: str) -> str:
        """对同一槽位进行 N 帧滑动多数投票，消除单帧反光误判。"""
        q = self._votes.setdefault(slot_key, deque(maxlen=self._vote_window))
        q.append(observed_color)
        return Counter(q).most_common(1)[0][0]


# ==============================================================================
# 3. 高低双高度外参映射 + 末端偏航角 end_yaw_deg 坐标变换
# ==============================================================================
@dataclass
class HeightExtrinsic:
    mm_per_px: float
    cam_offset_x_mm: float = 0.0  # 相机光轴相对夹爪中心的机械偏置 X (mm, 末端局部系)
    cam_offset_y_mm: float = 0.0  # 相机光轴相对夹爪中心的机械偏置 Y (mm, 末端局部系)
    cam_rot_deg: float = 0.0      # 相机相对机械臂基座系的安装旋转角 (°)
    image_cx: float = 320.0
    image_cy: float = 240.0
    flip_y: bool = True           # 图像 +v 向下 -> 机械臂 +Y 向上时取 True
    homography: Optional[List[float]] = None  # 可选 3×3 单应性透视矩阵（行优先 9 元素，兼容镜头倾斜补偿）

    def to_dict(self) -> Dict[str, Any]:
        h_out = (
            [round(float(x), 8) for x in self.homography]
            if isinstance(self.homography, list) and len(self.homography) == 9
            else None
        )
        return {
            "mm_per_px": round(float(self.mm_per_px), 6),
            "cam_offset_x_mm": round(float(self.cam_offset_x_mm), 3),
            "cam_offset_y_mm": round(float(self.cam_offset_y_mm), 3),
            "cam_rot_deg": round(float(self.cam_rot_deg), 3),
            "image_cx": round(float(self.image_cx), 2),
            "image_cy": round(float(self.image_cy), 2),
            "flip_y": bool(self.flip_y),
            "homography": h_out,
        }

    def update(self, patch: Dict[str, Any]) -> "HeightExtrinsic":
        if "mm_per_px" in patch:
            val = float(patch["mm_per_px"])
            if math.isfinite(val) and 0.01 <= val <= 10.0:
                self.mm_per_px = val
        for k in ("cam_offset_x_mm", "cam_offset_y_mm", "cam_rot_deg", "image_cx", "image_cy"):
            if k in patch:
                val = float(patch[k])
                if math.isfinite(val):
                    setattr(self, k, val)
        if "flip_y" in patch:
            self.flip_y = bool(patch["flip_y"])
        if "homography" in patch:
            hv = patch["homography"]
            if hv is None:
                self.homography = None
            elif isinstance(hv, (list, tuple)) and len(hv) == 9:
                vals = [float(x) for x in hv]
                if all(math.isfinite(x) for x in vals) and abs(vals[8]) > 1e-6:
                    self.homography = [x / vals[8] for x in vals]
        return self


class DualHeightMapper:
    """
    管理并联 SCARA 高位(high, 转盘)与低位(low, 圆环/码垛)双高度标定外参：
    将像素 (u, v) 换算为机械臂基座平面偏差 (dx_mm, dy_mm)，原生支持 cam_rot_deg + end_yaw_deg 旋转兼容。
    """

    def __init__(
        self,
        high: Optional[HeightExtrinsic] = None,
        low: Optional[HeightExtrinsic] = None,
    ) -> None:
        self.high = high if high is not None else HeightExtrinsic(mm_per_px=0.65)
        self.low = low if low is not None else HeightExtrinsic(mm_per_px=0.28)
        self.mode: str = "high"

    def set_mode(self, mode: str) -> None:
        if mode in ("high", "low"):
            self.mode = mode

    def active_extrinsic(self, mode: Optional[str] = None) -> HeightExtrinsic:
        m = mode or self.mode
        return self.low if m == "low" else self.high

    def to_dict(self) -> Dict[str, Any]:
        return {
            "height_mode": self.mode,
            "high": self.high.to_dict(),
            "low": self.low.to_dict(),
        }

    def update_from_dict(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        if isinstance(patch.get("high"), dict):
            self.high.update(patch["high"])
        if isinstance(patch.get("low"), dict):
            self.low.update(patch["low"])
        if patch.get("height_mode") in ("high", "low"):
            self.mode = str(patch["height_mode"])
        return self.to_dict()

    def save_json(self, path: str) -> str:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.to_dict(), f, ensure_ascii=False, indent=2)
        return path

    def load_json(self, path: str) -> bool:
        if not os.path.exists(path):
            return False
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                self.update_from_dict(data)
                return True
        except Exception:
            pass
        return False

    def pixel_to_arm_mm(
        self,
        u: float,
        v: float,
        mode: Optional[str] = None,
        end_yaw_deg: float = 0.0,
    ) -> Tuple[float, float]:
        """
        将目标像素坐标 (u, v) 转换为 SCARA 夹爪需要移动的物理偏移 (dx_mm, dy_mm)：
        1. 先在末端局部坐标系计算相对光心的毫米偏移，再按 cam_rot_deg 旋转并叠加安装偏置；
        2. 按末端姿态角 end_yaw_deg（保姿态连杆直接传 0.0）旋转到机械臂基座平面坐标系。
        """
        ext = self.active_extrinsic(mode)
        # 优先使用 3×3 单应性透视矩阵（兼容支架倾斜梯形畸变），奇异或缺失时自动回落至 4DOF 相似变换
        if isinstance(ext.homography, list) and len(ext.homography) == 9:
            h = ext.homography
            w = h[6] * float(u) + h[7] * float(v) + h[8]
            if math.isfinite(w) and abs(w) > 1e-6:
                lx = (h[0] * float(u) + h[1] * float(v) + h[2]) / w
                ly = (h[3] * float(u) + h[4] * float(v) + h[5]) / w
                if math.isfinite(lx) and math.isfinite(ly):
                    if abs(end_yaw_deg) < 1e-6:
                        return round(lx, 2), round(ly, 2)
                    rad = math.radians(end_yaw_deg)
                    c, s = math.cos(rad), math.sin(rad)
                    return round(lx * c - ly * s, 2), round(lx * s + ly * c, 2)

        px = float(u) - ext.image_cx
        dy_sign = -1.0 if ext.flip_y else 1.0
        py = (float(v) - ext.image_cy) * dy_sign

        rot_deg = float(ext.cam_rot_deg) + float(end_yaw_deg)
        if abs(rot_deg) < 1e-6:
            bx = px * ext.mm_per_px + ext.cam_offset_x_mm
            by = py * ext.mm_per_px + ext.cam_offset_y_mm
            return round(bx, 2), round(by, 2)

        rad_cam = math.radians(ext.cam_rot_deg)
        cc, sc = math.cos(rad_cam), math.sin(rad_cam)
        lx = ext.mm_per_px * (cc * px - sc * py) + ext.cam_offset_x_mm
        ly = ext.mm_per_px * (sc * px + cc * py) + ext.cam_offset_y_mm
        if abs(end_yaw_deg) < 1e-6:
            return round(lx, 2), round(ly, 2)

        rad = math.radians(end_yaw_deg)
        c, s = math.cos(rad), math.sin(rad)
        bx = lx * c - ly * s
        by = lx * s + ly * c
        return round(bx, 2), round(by, 2)


# ==============================================================================
# 4. Ø300 转盘三点圆心 / 角速度 ω 拟合 + 静止优先 / 提前量双模拦截器
# ==============================================================================
def fit_circle_kasa(points: Sequence[Tuple[float, float]]) -> Optional[Tuple[float, float, float]]:
    """
    通过 ≥3 个二维点（如转盘上 3 个 120° 均布物料或历史轨迹点）进行代数最小二乘圆拟合，
    返回 (xc, yc, radius)。三点共线时返回 None。
    """
    if len(points) < 3:
        return None
    pts = np.asarray(points, dtype=np.float64)
    x = pts[:, 0]
    y = pts[:, 1]
    a_mat = np.column_stack([2.0 * x, 2.0 * y, np.ones(len(pts))])
    b_vec = x * x + y * y
    try:
        sol, _, rank, _ = np.linalg.lstsq(a_mat, b_vec, rcond=None)
        if rank < 3:
            return None
        xc, yc, c_val = float(sol[0]), float(sol[1]), float(sol[2])
        r2 = c_val + xc * xc + yc * yc
        if r2 <= 1e-6:
            return None
        return xc, yc, math.sqrt(r2)
    except np.linalg.LinAlgError:
        return None


def _wrap_angle_rad(rad: float) -> float:
    return (rad + math.pi) % (2.0 * math.pi) - math.pi


@dataclass
class TurntableTriggerResult:
    trigger_ready: bool
    mode: str                     # "static" | "dynamic" | "wait"
    omega_deg_s: float
    is_static: bool
    eta_s: Optional[float]
    intercept_mm: Optional[Tuple[float, float]] = None
    center_mm: Optional[Tuple[float, float]] = None
    radius_mm: Optional[float] = None

    def to_health_dict(self) -> Dict[str, Any]:
        return {
            "omega_deg_s": round(self.omega_deg_s, 1),
            "is_static": bool(self.is_static),
            "mode": self.mode,
            "eta_s": None if self.eta_s is None else round(self.eta_s, 3),
            "trigger_ready": bool(self.trigger_ready),
        }


class TurntableTracker:
    """
    2027 原料区 Ø300 转盘状态估计与双模式触发器（坐标统一在机械臂平面 mm 系）：
    - 自动从 3 物料或单物料轨迹拟合圆心 (xc, yc) 与半径 R（带 EMA 平滑）；
    - 追踪目标颜色的极角 θ(t) 计算平滑角速度 ω(t)；
    - 静止优先：连续 static_confirm_frames 帧 |ω| < static_omega_deg_s 且落在可达区即刻抓取；
    - 动态提前量：持续旋转时按拦截点极角 hit_angle_deg 计算 ETA，当 0 <= ETA <= t_lead_s 瞬间触发。
    """

    def __init__(
        self,
        nominal_radius_mm: float = 95.0,
        static_omega_deg_s: float = 4.0,
        static_confirm_frames: int = 5,
        ema_alpha: float = 0.25,
    ) -> None:
        self.nominal_radius_mm = float(nominal_radius_mm)
        self.static_omega_deg_s = float(static_omega_deg_s)
        self.static_confirm_frames = max(1, int(static_confirm_frames))
        self.ema_alpha = float(ema_alpha)

        self.center_mm: Optional[Tuple[float, float]] = None
        self.radius_mm: float = self.nominal_radius_mm
        self.omega_rad_s: float = 0.0
        self._static_streak: int = 0
        self._last_angles: Dict[str, Tuple[float, float]] = {}  # color -> (ts, angle_rad)
        self._history_pts: Deque[Tuple[float, float]] = deque(maxlen=40)

    def reset(self) -> None:
        self.center_mm = None
        self.radius_mm = self.nominal_radius_mm
        self.omega_rad_s = 0.0
        self._static_streak = 0
        self._last_angles.clear()
        self._history_pts.clear()

    def update(
        self,
        blobs_mm: Dict[str, Tuple[float, float]],
        ts: Optional[float] = None,
        fixed_center_mm: Optional[Tuple[float, float]] = None,
    ) -> None:
        """
        输入当前帧检测到的盘面色块字典 {color_name: (x_mm, y_mm)}，更新圆心、半径与角速度。
        """
        now = time.monotonic() if ts is None else float(ts)

        # 1. 圆心与半径估计
        if fixed_center_mm is not None:
            self.center_mm = (float(fixed_center_mm[0]), float(fixed_center_mm[1]))
        else:
            pts = list(blobs_mm.values())
            for p in pts:
                self._history_pts.append(p)
            fit = fit_circle_kasa(pts) if len(pts) >= 3 else None
            if fit is None and len(self._history_pts) >= 8:
                fit = fit_circle_kasa(list(self._history_pts))
            if fit is not None:
                xc, yc, r = fit
                if 45.0 <= r <= 180.0:
                    if self.center_mm is None:
                        self.center_mm = (xc, yc)
                        self.radius_mm = r
                    else:
                        a = 0.2
                        self.center_mm = (
                            self.center_mm[0] * (1 - a) + xc * a,
                            self.center_mm[1] * (1 - a) + yc * a,
                        )
                        self.radius_mm = self.radius_mm * (1 - a) + r * a

        if self.center_mm is None:
            return

        # 2. 用所有同时在上一帧和本帧出现的颜色求中位角速度（抗单色跳变）
        cx, cy = self.center_mm
        omegas: List[float] = []
        for cname, (px, py) in blobs_mm.items():
            ang = math.atan2(py - cy, px - cx)
            prev = self._last_angles.get(cname)
            if prev is not None:
                dt = now - prev[0]
                if 0.008 <= dt <= 0.5:
                    d_ang = _wrap_angle_rad(ang - prev[1])
                    omegas.append(d_ang / dt)
            self._last_angles[cname] = (now, ang)

        if omegas:
            inst_omega = float(np.median(omegas))
            # 过滤非物理突变（> 180 deg/s 视为异常噪点）
            if abs(math.degrees(inst_omega)) <= 180.0:
                self.omega_rad_s = self.omega_rad_s * (1.0 - self.ema_alpha) + inst_omega * self.ema_alpha

        if abs(math.degrees(self.omega_rad_s)) < self.static_omega_deg_s:
            self._static_streak += 1
        else:
            self._static_streak = 0

    def evaluate_trigger(
        self,
        target_color: str,
        blobs_mm: Dict[str, Tuple[float, float]],
        t_lead_s: float = 0.28,
        hit_angle_deg: float = -90.0,
        reachable_fn: Optional[Callable[[float, float], bool]] = None,
    ) -> TurntableTriggerResult:
        """
        评估目标色块是否满足立即抓取条件：
        - 静止优先：已停稳且在可达区，直接返回实测坐标；
        - 动态提前量：计算沿当前转向 ω 到达 hit_angle_deg 所需剩余时间 ETA，当 ETA <= t_lead_s 时输出拦截点坐标。
        """
        omega_deg = math.degrees(self.omega_rad_s)
        is_static = self._static_streak >= self.static_confirm_frames
        if target_color not in blobs_mm or self.center_mm is None:
            return TurntableTriggerResult(
                trigger_ready=False,
                mode="wait",
                omega_deg_s=omega_deg,
                is_static=is_static,
                eta_s=None,
                center_mm=self.center_mm,
                radius_mm=self.radius_mm,
            )

        tx, ty = blobs_mm[target_color]
        cx, cy = self.center_mm
        is_reach = True if reachable_fn is None else bool(reachable_fn(tx, ty))

        # 模式 A：静止优先（零预测误差）
        if is_static and is_reach:
            return TurntableTriggerResult(
                trigger_ready=True,
                mode="static",
                omega_deg_s=omega_deg,
                is_static=True,
                eta_s=0.0,
                intercept_mm=(round(tx, 2), round(ty, 2)),
                center_mm=self.center_mm,
                radius_mm=self.radius_mm,
            )

        # 模式 B：匀速运动提前量拦截
        if abs(self.omega_rad_s) >= math.radians(self.static_omega_deg_s):
            cur_ang = math.atan2(ty - cy, tx - cx)
            hit_ang = math.radians(hit_angle_deg)
            if self.omega_rad_s > 0:
                delta_ang = (hit_ang - cur_ang) % (2.0 * math.pi)
            else:
                delta_ang = -((cur_ang - hit_ang) % (2.0 * math.pi))
            eta_s = delta_ang / self.omega_rad_s  # >= 0
            r_cur = math.hypot(tx - cx, ty - cy)
            ix = cx + r_cur * math.cos(hit_ang)
            iy = cy + r_cur * math.sin(hit_ang)
            ready = (0.0 <= eta_s <= max(0.05, float(t_lead_s))) and (
                True if reachable_fn is None else bool(reachable_fn(ix, iy))
            )
            return TurntableTriggerResult(
                trigger_ready=ready,
                mode="dynamic",
                omega_deg_s=omega_deg,
                is_static=False,
                eta_s=eta_s,
                intercept_mm=(round(ix, 2), round(iy, 2)),
                center_mm=self.center_mm,
                radius_mm=self.radius_mm,
            )

        return TurntableTriggerResult(
            trigger_ready=False,
            mode="wait",
            omega_deg_s=omega_deg,
            is_static=is_static,
            eta_s=None,
            center_mm=self.center_mm,
            radius_mm=self.radius_mm,
        )


# ==============================================================================
# 5. 低位粗加工/暂存区 ±1.5mm 三环连放（偏航角 Δθ 杠杆补偿）
# ==============================================================================
class ThreeRingAligner:
    """
    2027 粗加工区 / 暂存区低位精对准与三环连放推算器：
    - 标准 3 环直线排布，相邻环中心距 pitch_mm = 150.0mm；
    - 实测中间环（或二层码垛时的底层中间物块）中心 (dx0_mm, dy0_mm) 与同帧边界偏航角 delta_theta_deg；
    - 旋转推算左(1)/中(2)/右(3)三点精确偏移，彻底消除底盘偏歪 1° 导致的 2.6mm 侧环杠杆误差。
    """

    def __init__(self, pitch_mm: float = 150.0) -> None:
        self.pitch_mm = float(pitch_mm)

    @staticmethod
    def estimate_yaw_from_border_lines(
        bgr: np.ndarray,
        max_abs_angle_deg: float = 15.0,
    ) -> Optional[float]:
        """
        从低位图像中提取放置区长边黑线（或白色边界线），通过霍夫线段角度中位数估计偏航角 Δθ (deg)。
        图像坐标系中线向右上方倾斜（逆时针）返回正值，与物理右手系 +Yaw 一致。
        """
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 50, 140)
        h, w = gray.shape[:2]
        lines = cv2.HoughLinesP(
            edges,
            rho=1.0,
            theta=np.pi / 360.0,
            threshold=60,
            minLineLength=int(w * 0.28),
            maxLineGap=16,
        )
        if lines is None:
            return None

        angles_deg: List[float] = []
        for seg in np.asarray(lines).reshape(-1, 4):
            x1, y1, x2, y2 = int(seg[0]), int(seg[1]), int(seg[2]), int(seg[3])
            dx = x2 - x1
            dy = y2 - y1
            if abs(dx) < 10:
                continue
            # 图像 +y 向下 -> 右手系 dy 取反
            ang = math.degrees(math.atan2(-dy, dx))
            if ang > 90.0:
                ang -= 180.0
            elif ang < -90.0:
                ang += 180.0
            if abs(ang) <= max_abs_angle_deg:
                angles_deg.append(ang)

        if not angles_deg:
            return None
        return round(float(np.median(angles_deg)), 2)

    @staticmethod
    def estimate_yaw_from_two_centers(
        center_a_mm: Tuple[float, float],
        center_b_mm: Tuple[float, float],
    ) -> float:
        """兜底方案：若边界线不可靠，由相邻两圆环中心直接算出偏航角 Δθ (deg)。"""
        dx = center_b_mm[0] - center_a_mm[0]
        dy = center_b_mm[1] - center_a_mm[1]
        if dx < 0:
            dx, dy = -dx, -dy
        return round(math.degrees(math.atan2(dy, dx)), 2)

    def compute_three_slots(
        self,
        center_dx_mm: float,
        center_dy_mm: float,
        delta_theta_deg: float = 0.0,
    ) -> Dict[str, Tuple[float, float]]:
        """
        依据中间基准点 (center_dx_mm, center_dy_mm) 与偏航角误差 delta_theta_deg，
        返回左("1")、中("2")、右("3")三工位在机械臂平面坐标系下的精确坐标 (mm)。
        """
        rad = math.radians(delta_theta_deg)
        ux = math.cos(rad) * self.pitch_mm
        uy = math.sin(rad) * self.pitch_mm
        cx = float(center_dx_mm)
        cy = float(center_dy_mm)
        return {
            "1": (round(cx - ux, 2), round(cy - uy, 2)),
            "2": (round(cx, 2), round(cy, 2)),
            "3": (round(cx + ux, 2), round(cy + uy, 2)),
        }
