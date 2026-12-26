# 2027 并联 SCARA 视觉工程实战与赛场防坑手册

> 面向载体：并联式 SCARA 双工作区间物流小车（Eye-in-Hand 末端下视 UVC 摄像头 + 树莓派 5 + STM32H7）  
> 配套可插拔工具箱：[integrations/vision/gc_scara_toolkit.py](../integrations/vision/gc_scara_toolkit.py) · 推流 SDK：[integrations/vision/gc_vision_streamer.py](../integrations/vision/gc_vision_streamer.py)

本手册沉淀了针对 2027 国赛 **6 色识别、Ø300 转盘抓取、粗加工/暂存 `±1.5mm` 三环精放与码垛** 的核心工程经验，所有算法模块均已拆为独立纯类，按需 `import` 即可接入你自己的主程序。

---

## 一、光学采集与 `640×480 YUY2` 低延迟规范

### 1. 为什么首选 `640×480 YUY2 @ 30fps` 而不是 `MJPG`？
- **4:3 画幅天然契合圆形转盘**：高位俯瞰 Ø300mm 转盘时，短边 `480px` 需要覆盖 `≥ 340mm`（约 `0.70 mm/px`），比 16:9 画面视野利用率更高；
- **零色度压缩失真**：`YUY2 (YUV 4:2:2)` 为未压缩帧，避免了 `MJPG` 4:2:0 压缩块效应，对 **浅蓝(6) vs 深蓝(3)**、**黑块(5) vs 阴影** 的边缘纯度提升非常明显；
- **零软解延迟 + 必设 `BUFFERSIZE = 1`**：树莓派免 MJPEG 解码，配合 `cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)` 防止 OpenCV 队列缓存 3~4 帧过期图像导致动态转盘抓空。

### 2. 装车前 5 分钟光学核验清单
1. **高位视野（FOV）核验**：相机升至 `high` 档（距转盘顶面 `250~400mm`）拍尺子，确认短边覆盖 `≥ 340mm`（不足则换 `2.8mm` 或 `2.1mm` 无畸变 M12 镜头）；
2. **双高度定焦景深折中**：手动调焦至 `200~240mm` 处锁紧锁紧环，实测 `low`（`100~200mm`，`1.5mm` 线宽圆环）和 `high`（`250~400mm`，物料块）两端均无明显虚焦；
3. **固定摄像头别名**：运行 `./scripts/setup-rpi-udev.sh` 绑定 `/dev/gc_cam`（严格匹配 `ATTR{index}=="0"` 避开 Linux metadata 假节点，并自动禁用 USB 自动休眠）。

---

## 二、赛场灯光防飘色：UVC ISP 硬件锁参

赛场顶部 LED 射灯 + 自然窗光会导致默认自动曝光/自动白平衡剧烈漂移（白场变黄、蓝块偏青、黑块提亮）。建议流程：
1. 进场检录后打开上位机顶栏「视觉浮窗 → **相机/联测**」页签；
2. 勾选 **「50Hz 防频闪」**（消除国内 50Hz 交流灯频闪条纹）；
3. 先用自动曝光观察稳定亮度，再勾选 **「锁定曝光」**（Sonix `0C45:6366` 典型值 `-7 ~ -5`，手动 `-7` 下实测稳跑 `30.0 FPS` 且无转盘运动拖影）与 **「锁定色温」**（典型 `4400K ~ 5000K`）；
4. 点底部 **「保存参数至树莓派」** 落盘，随后再用「LAB 吸管取色」微调 6 色阈值。

Python 直接复用 `UvcCameraController`：
```python
from gc_scara_toolkit import UvcCameraController, CameraIspConfig

cam = UvcCameraController(
    device="/dev/gc_cam", width=640, height=480, fps=30, pixel_format="YUYV",
    isp=CameraIspConfig(auto_exposure=False, exposure=-7, auto_wb=False, wb_temp=4600, gain=0, anti_flicker_50hz=True),
)
cam.open()
```

---

## 三、2027 国赛 6 色识别核心防坑

2027 赛规 6 色编号：`1红 / 2黄 / 3蓝 / 4绿 / 5黑 / 6浅蓝`。实战最容易翻车的两个点：

1. **严禁对「5黑」与「6浅蓝」开启全局 CLAHE（直方图均衡）**：
   - 全局 CLAHE 会把黑色物块（低 `L`）强行拉亮成中灰，直接落出黑色阈值并混入背景阴影；
   - 浅蓝与深蓝在 `A/B` 通道高度接近，核心区分维度正是亮度 `L` 通道——CLAHE 会压缩两者亮度差引发误判；
   - **正确做法**：直接使用 `SixColorClassifier`（已强制把 `black_cube` 与 `cyan_cube` 加入 `NO_CLAHE_COLORS`，保留真实物理亮度），并配合 `vote_slot()` 做 `3~5` 帧多数投票。
2. **必加转盘圆形 ROI 约束**：
   - 高位俯瞰时，用 `roi_circle=(cx, cy, r_px)` 屏蔽车体碳板/铝型材反光与场地背景，盘内只保留 3 个候选区域，误检率直接归零。

---

## 四、Ø300 转盘：静止优先 + 提前量拦截双模式

2027 转盘为 `Ø300mm`、3 料 `120°` 均布、转速约 `6~10 s/圈`（`36~60 °/s`）、转向与停顿随机。直接复用 `TurntableTracker`：

1. **圆心与角速度估计**：
   - 单帧 3 个物料中心经 Kasa 最小二乘圆拟合 `fit_circle_kasa()`（EMA 平滑）实时锁定转盘中心 $(x_c, y_c)$ 与轨迹半径 $R$；
   - 取相邻帧同时可见色块的极角变化中位数计算瞬时角速度 $\omega(t)$，抗单色反光抖动。
2. **静止优先（零预测误差）**：
   - 当连续 `5` 帧 $|\omega| < 4^\circ/\text{s}$ 且目标色块落在 SCARA 可达扇区内，立刻返回 `mode="static"` 与实测坐标 $(x, y)$ 下抓。
3. **动态提前量拦截（`t_lead`）**：
   - 持续匀速转动时，沿当前旋转方向计算目标转到最佳拦截极角 $\theta_{\text{hit}}$ 的剩余时间：
     $$\text{ETA} = \frac{\Delta\theta_{\text{dir}}}{\omega}$$
   - 当 $0 \le \text{ETA} \le t_{\text{lead}}$（典型值 `220~320 ms`，可在上位机「相机/联测」页签实时微调）瞬间触发下抓，下发拦截点 $(x_c + R\cos\theta_{\text{hit}},\, y_c + R\sin\theta_{\text{hit}})$。

---

## 五、低位 `±1.5mm` 三环连放：偏航角 $\Delta\theta$ 杠杆补偿与双高度标定

### 1. 为什么必须做偏航角 $\Delta\theta$ 补偿？
粗加工/暂存区 1 环外径仅比物块大 `3mm`（允许误差 `±1.5mm`），三环间距 `150mm`。  
**即使底盘精停仅偏歪 `1.0°`**，仅对准中间环就盲推左右侧环会产生：
$$150\text{ mm} \times \sin(1.0^\circ) \approx \mathbf{2.62\text{ mm}} > 1.5\text{ mm}$$
必然掉出 1 环！

### 2. 标准解法（`DualHeightMapper` + `ThreeRingAligner`）
1. 底盘到达工位后直接锁死，**不再反复挪底盘**；
2. SCARA 降至 `low` 档（`100~200mm`），对准**中间圆环**（第一批）或**中间底层物块顶面**（第二批码垛），测得中心偏移 $(dx_0, dy_0)$；
3. 同帧调用 `ThreeRingAligner.estimate_yaw_from_border_lines(frame)` 提取放置区黑框边界偏航角 $\Delta\theta$（若光线差边界断裂，则快速扫一眼相邻圆环用 `estimate_yaw_from_two_centers()` 兜底）；
4. 调用 `aligner.compute_three_slots(dx0, dy0, delta_theta)` 一次性算出左/中/右三点精确坐标下发 H7 连续放置，将侧环杠杆误差压回 `±0.5mm` 以内！

### 3. 末端姿态角 `end_yaw_deg` 兼容
调用 `DualHeightMapper.pixel_to_arm_mm(u, v, mode="high"|"low", end_yaw_deg=...)`：
- 保姿态并联连杆直接传 `0.0`；
- 非保姿态五连杆由 H7 附带当前末端偏航角 `end_yaw_deg`，自动完成 2D 旋转变换与相机-夹爪安装偏置补偿。
