/**
 * 2.1 并联五连杆 SCARA 三环落点双模型归因 & 多点手眼外参标定纯数学核心
 * 严格同源于 Tools/scara_calibrator/index.html 与 src/core/scaraKinematics.ts
 * 零 DOM / React 依赖，供前端 UI、单测及三格式代码导出复用
 */

import { SCARA_21_CFG, ScaraIkResult, solveScara21FK, solveScara21IK } from './scaraKinematics';

export interface RingErrorInput {
  ex: number; // 实测 - 名义 X (mm)
  ey: number; // 实测 - 名义 Y (mm)
}

export interface RingScoreResult {
  level: number; // 1..6 环, 0=脱环
  maxErrMm: number;
  score: number; // 15 / 12 / 9 / 6 / 3 / 1 / 0
  color: string;
  label: string;
  rMm: number;
}

/** 2027 附件 5 表 3：单环 1~6 环精度分档（三环满分 45 分） */
export const RING_LEVELS: ReadonlyArray<{
  level: number;
  maxErrMm: number;
  score: number;
  color: string;
  label: string;
}> = [
  { level: 1, maxErrMm: 1.5, score: 15, color: '#22a06b', label: '1环' },
  { level: 2, maxErrMm: 4.0, score: 10, color: '#f59e0b', label: '2环' },
  { level: 3, maxErrMm: 7.5, score: 7, color: '#fb923c', label: '3环' },
  { level: 4, maxErrMm: 12.5, score: 5, color: '#38bdf8', label: '4环' },
  { level: 5, maxErrMm: 17.5, score: 3, color: '#a78bfa', label: '5环' },
  { level: 6, maxErrMm: 22.5, score: 1, color: '#9ca3af', label: '6环' },
];

/** 原版 scara_calibrator 典型示范样本生成 */
export function makeDemoRingErrors(
  kind: 'yaw' | 'motor' | 'scale',
  opts: { pitchMm?: number; ringYMm?: number } = {}
): RingErrorInput[] {
  const pitch = opts.pitchMm ?? 150;
  const y0 = opts.ringYMm ?? 245;
  if (kind === 'yaw') {
    const yawRad = (1.4 * Math.PI) / 180;
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);
    return [-1, 0, 1].map((k) => {
      const px = k * pitch;
      return {
        ex: Number((c * px - px + 1.2).toFixed(2)),
        ey: Number((s * px - 0.8).toFixed(2)),
      };
    });
  }
  if (kind === 'motor') {
    // 真实五连杆 FK 模拟左主动电机零点偏移 +1.2°
    return [-1, 0, 1].map((k) => {
      const x = k * pitch;
      const ik = solveScara21IK(x, y0, 0);
      const fk = solveScara21FK(ik.thetaLDeg + 1.2, ik.thetaRDeg, 1);
      return {
        ex: Number((fk.ee.x - x).toFixed(2)),
        ey: Number((fk.ee.y - y0).toFixed(2)),
      };
    });
  }
  // 模拟 mm_per_px 比例偏差 +3%
  return [
    { ex: Number((-0.03 * pitch).toFixed(2)), ey: 0.4 },
    { ex: 0.1, ey: 0.5 },
    { ex: Number((0.03 * pitch + 0.1).toFixed(2)), ey: 0.4 },
  ];
}

export const DEFAULT_HANDEYE_SAMPLE_LOW: HandEyePoint[] = [
  { id: 1, u: 320, v: 240, x: 4.2, y: -12.5 },
  { id: 2, u: 140, v: 150, x: -46.8, y: 12.1 },
  { id: 3, u: 500, v: 150, x: 54.0, y: 13.7 },
  { id: 4, u: 140, v: 330, x: -45.2, y: -38.3 },
  { id: 5, u: 500, v: 330, x: 55.6, y: -36.9 },
];

export const DEFAULT_HANDEYE_SAMPLE_HIGH: HandEyePoint[] = [
  { id: 1, u: 320, v: 240, x: 4.5, y: -12.0 },
  { id: 2, u: 166, v: 240, x: -95.6, y: -13.8 },
  { id: 3, u: 474, v: 240, x: 104.5, y: -10.3 },
  { id: 4, u: 320, v: 86, x: 2.7, y: 88.1 },
  { id: 5, u: 320, v: 394, x: 6.2, y: -112.1 },
];

/**
 * Eye-in-Hand 末端相机固定靶心求差：
 * 靶标固定在物理坐标 refTarget (X_靶, Y_靶)，当夹爪位于 eePose (X_ee, Y_ee) 时，
 * 夹爪对准靶心所需移动的物理偏移为 (dx = X_靶 - X_ee, dy = Y_靶 - Y_ee)。
 */
export function computeEyeInHandOffset(
  refTarget: { x: number; y: number },
  eePose: { x: number; y: number }
): { dx: number; dy: number } {
  return {
    dx: Number((refTarget.x - eePose.x).toFixed(2)),
    dy: Number((refTarget.y - eePose.y).toFixed(2)),
  };
}

export function evalRingScore(ex: number, ey: number): RingScoreResult {
  const r = Math.hypot(ex, ey);
  for (const lv of RING_LEVELS) {
    if (r <= lv.maxErrMm + 1e-9) {
      return { ...lv, rMm: r };
    }
  }
  return { level: 0, maxErrMm: Infinity, score: 0, color: '#cc0000', label: '脱环', rMm: r };
}

export interface PointResidual {
  rx: number;
  ry: number;
  err: number;
  predX: number;
  predY: number;
}

export interface SimilarityFitResult {
  scale: number;
  thetaRad: number;
  thetaDeg: number;
  tx: number;
  ty: number;
  rms: number;
  maxErr: number;
  residuals: PointResidual[];
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

/**
 * 2D 刚体 / 相似变换闭式最小二乘拟合（Umeyama 解法）
 * 求 q ≈ s * R(theta) * p + t
 */
export function fitSimilarity2D(
  src: ReadonlyArray<{ x: number; y: number }>,
  dst: ReadonlyArray<{ x: number; y: number }>,
  allowScale = true
): SimilarityFitResult {
  const n = Math.min(src.length, dst.length);
  if (n === 0) {
    return { scale: 1, thetaRad: 0, thetaDeg: 0, tx: 0, ty: 0, rms: 0, maxErr: 0, residuals: [] };
  }
  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i].x;
    sy += src[i].y;
    dx += dst[i].x;
    dy += dst[i].y;
  }
  const smx = sx / n;
  const smy = sy / n;
  const dmx = dx / n;
  const dmy = dy / n;

  let A = 0;
  let B = 0;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i].x - smx;
    const py = src[i].y - smy;
    const qx = dst[i].x - dmx;
    const qy = dst[i].y - dmy;
    A += px * qx + py * qy;
    B += px * qy - py * qx;
    denom += px * px + py * py;
  }

  const thetaRad = denom > 1e-9 ? Math.atan2(B, A) : 0;
  const rawScale = denom > 1e-9 ? Math.hypot(A, B) / denom : 1.0;
  const scale = allowScale ? rawScale : 1.0;
  const c = Math.cos(thetaRad);
  const s = Math.sin(thetaRad);

  const tx = dmx - scale * (c * smx - s * smy);
  const ty = dmy - scale * (s * smx + c * smy);

  const residuals: PointResidual[] = [];
  let sumSq = 0;
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    const predX = scale * (c * src[i].x - s * src[i].y) + tx;
    const predY = scale * (s * src[i].x + c * src[i].y) + ty;
    const rx = dst[i].x - predX;
    const ry = dst[i].y - predY;
    const err = Math.hypot(rx, ry);
    residuals.push({ rx, ry, err, predX, predY });
    sumSq += rx * rx + ry * ry;
    if (err > maxErr) maxErr = err;
  }

  return {
    scale,
    thetaRad,
    thetaDeg: thetaRad * RAD_TO_DEG,
    tx,
    ty,
    rms: Math.sqrt(sumSq / n),
    maxErr,
    residuals,
  };
}

export interface MotorZeroFitResult {
  valid: boolean;
  dLDeg: number;
  dRDeg: number;
  rms: number;
  maxErr: number;
  residuals: PointResidual[];
}

/**
 * 模型 B：SCARA 2.1 主动电机零点偏移 (dLDeg, dRDeg) 阻尼 Gauss-Newton 最小二乘求解
 * 目标：min Σ || FK(thetaL_cmd + dL, thetaR_cmd + dR) - actual_i ||²
 * 对应固件：theta_joint = motor_zero + dir * motor_pos；若实测落点等效为多偏 +d，
 * 则真实机械对应新软件零偏 = 当前 zoff + d。
 */
export function fitMotorZeroOffsets(
  nominalPts: ReadonlyArray<{ x: number; y: number }>,
  actualPts: ReadonlyArray<{ x: number; y: number }>
): MotorZeroFitResult {
  const n = Math.min(nominalPts.length, actualPts.length);
  const iks = nominalPts.slice(0, n).map((p) => solveScara21IK(p.x, p.y, 0));
  if (n < 2 || iks.some((k) => !k.reachable)) {
    return { valid: false, dLDeg: 0, dRDeg: 0, rms: Infinity, maxErr: Infinity, residuals: [] };
  }

  let dLDeg = 0;
  let dRDeg = 0;
  const epsDeg = 1e-3;
  const lambda = 1e-4;

  for (let iter = 0; iter < 20; iter++) {
    let h00 = 0;
    let h01 = 0;
    let h11 = 0;
    let g0 = 0;
    let g1 = 0;

    for (let i = 0; i < n; i++) {
      const baseL = iks[i].thetaLDeg + dLDeg;
      const baseR = iks[i].thetaRDeg + dRDeg;
      const fk0 = solveScara21FK(baseL, baseR, 1);
      const fkL = solveScara21FK(baseL + epsDeg, baseR, 1);
      const fkR = solveScara21FK(baseL, baseR + epsDeg, 1);
      if (!fk0.reachable || !fkL.reachable || !fkR.reachable) {
        return { valid: false, dLDeg: 0, dRDeg: 0, rms: Infinity, maxErr: Infinity, residuals: [] };
      }

      const rx = actualPts[i].x - fk0.ee.x;
      const ry = actualPts[i].y - fk0.ee.y;
      const jxL = (fkL.ee.x - fk0.ee.x) / epsDeg;
      const jyL = (fkL.ee.y - fk0.ee.y) / epsDeg;
      const jxR = (fkR.ee.x - fk0.ee.x) / epsDeg;
      const jyR = (fkR.ee.y - fk0.ee.y) / epsDeg;

      h00 += jxL * jxL + jyL * jyL;
      h01 += jxL * jxR + jyL * jyR;
      h11 += jxR * jxR + jyR * jyR;
      g0 += jxL * rx + jyL * ry;
      g1 += jxR * rx + jyR * ry;
    }

    const a00 = h00 + lambda;
    const a11 = h11 + lambda;
    const det = a00 * a11 - h01 * h01;
    if (Math.abs(det) < 1e-12) break;

    const stepL = (a11 * g0 - h01 * g1) / det;
    const stepR = (-h01 * g0 + a00 * g1) / det;
    dLDeg += stepL;
    dRDeg += stepR;

    if (Math.hypot(stepL, stepR) < 1e-6) break;
  }

  const residuals: PointResidual[] = [];
  let sumSq = 0;
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = solveScara21FK(iks[i].thetaLDeg + dLDeg, iks[i].thetaRDeg + dRDeg, 1);
    if (!pred.reachable) {
      return { valid: false, dLDeg: 0, dRDeg: 0, rms: Infinity, maxErr: Infinity, residuals: [] };
    }
    const rx = actualPts[i].x - pred.ee.x;
    const ry = actualPts[i].y - pred.ee.y;
    const err = Math.hypot(rx, ry);
    residuals.push({ rx, ry, err, predX: pred.ee.x, predY: pred.ee.y });
    sumSq += rx * rx + ry * ry;
    if (err > maxErr) maxErr = err;
  }

  return {
    valid: true,
    dLDeg,
    dRDeg,
    rms: Math.sqrt(sumSq / n),
    maxErr,
    residuals,
  };
}

export type CalibModelKey = 'rigid' | 'sim' | 'motor';
export type CalibVerdictKey =
  | 'nominal'
  | 'motor_zero'
  | 'vision_rigid'
  | 'vision_scale'
  | 'mechanical_backlash';

export interface ThreeRingVerdict {
  key: CalibVerdictKey;
  recommendedModel: CalibModelKey;
  severity: 'ok' | 'info' | 'warn' | 'err';
  badge: string;
  title: string;
  desc: string;
}

export interface ThreeRingAnalysisOpts {
  pitchMm?: number;
  ringYMm?: number;
  curMmPx?: number;
  curZoffLDeg?: number;
  curZoffRDeg?: number;
  applyModelPref?: 'auto' | CalibModelKey;
}

export interface ThreeRingAnalysisResult {
  nominal: Array<{ id: 1 | 2 | 3; label: string; x: number; y: number }>;
  actual: Array<{ x: number; y: number }>;
  rigid: SimilarityFitResult;
  sim: SimilarityFitResult;
  motor: MotorZeroFitResult;
  verdict: ThreeRingVerdict;
  activeModelKey: CalibModelKey;
  rawScores: RingScoreResult[];
  rawTotalScore: number;
  compErrors: RingErrorInput[];
  compScores: RingScoreResult[];
  compTotalScore: number;
  compTargets: Array<{ x: number; y: number }>;
  compIKs: ScaraIkResult[];
  minMuDeg: number;
  allSafe: boolean;
  suggestedMmPx: number;
  suggestedZoffLDeg: number;
  suggestedZoffRDeg: number;
}

export function analyzeThreeRingErrors(
  ringErrors: ReadonlyArray<RingErrorInput>,
  opts: ThreeRingAnalysisOpts = {}
): ThreeRingAnalysisResult {
  const pitch = opts.pitchMm ?? 150;
  const y0 = opts.ringYMm ?? 245;
  const curMmPx = opts.curMmPx ?? 0.28;
  const curZoffL = opts.curZoffLDeg ?? 90;
  const curZoffR = opts.curZoffRDeg ?? 90;
  const applyModelPref = opts.applyModelPref ?? 'auto';

  const nominal: Array<{ id: 1 | 2 | 3; label: string; x: number; y: number }> = [
    { id: 1, label: '左环 1', x: -pitch, y: y0 },
    { id: 2, label: '中环 2', x: 0, y: y0 },
    { id: 3, label: '右环 3', x: pitch, y: y0 },
  ];
  const errs: RingErrorInput[] = [0, 1, 2].map((i) => ({
    ex: Number(ringErrors[i]?.ex) || 0,
    ey: Number(ringErrors[i]?.ey) || 0,
  }));
  const actual = nominal.map((p, i) => ({ x: p.x + errs[i].ex, y: p.y + errs[i].ey }));

  const relSrc = nominal.map((p) => ({ x: p.x, y: p.y - y0 }));
  const relDst = actual.map((q) => ({ x: q.x, y: q.y - y0 }));

  const rigid = fitSimilarity2D(relSrc, relDst, false);
  const sim = fitSimilarity2D(relSrc, relDst, true);
  const motor = fitMotorZeroOffsets(nominal, actual);

  const rawScores = errs.map((e) => evalRingScore(e.ex, e.ey));
  const rawTotalScore = rawScores.reduce((s, x) => s + x.score, 0);
  const rawMaxErr = Math.max(...rawScores.map((x) => x.rMm));

  let verdict: ThreeRingVerdict = {
    key: 'nominal',
    recommendedModel: 'rigid',
    severity: 'ok',
    badge: '达标 · 满分区间',
    title: '三环落点全部落入 1 环 (±1.5mm) 满分区间',
    desc: '当前机械零点与视觉外参均处于高精度区间（45/45 分），无需大改参数。',
  };

  const scaleDriftPct = (sim.scale - 1) * 100;
  const motorErrDeg = Math.max(Math.abs(motor.dLDeg), Math.abs(motor.dRDeg));

  if (rawMaxErr > 1.5) {
    if (
      motor.valid &&
      motor.rms < 0.55 &&
      motor.rms < rigid.rms * 0.65 &&
      motor.rms < sim.rms * 0.85 &&
      motorErrDeg >= 0.2
    ) {
      verdict = {
        key: 'motor_zero',
        recommendedModel: 'motor',
        severity: 'err',
        badge: '电机零点偏移',
        title: '确诊：并联五连杆主动电机零点偏移',
        desc: `仅 2 自由度 (ΔθL=${motor.dLDeg >= 0 ? '+' : ''}${motor.dLDeg.toFixed(2)}°, ΔθR=${motor.dRDeg >= 0 ? '+' : ''}${motor.dRDeg.toFixed(2)}°) 即把三环残差压至 ${motor.rms.toFixed(2)}mm，优于刚体手眼 (${rigid.rms.toFixed(2)}mm)。切勿硬改视觉偏置，请修正软件零偏 ZOFF。`,
      };
    } else if (rigid.rms < 0.55 && Math.abs(scaleDriftPct) < 0.8) {
      verdict = {
        key: 'vision_rigid',
        recommendedModel: 'rigid',
        severity: 'info',
        badge: '平移 / 偏航偏差',
        title: '确诊：底盘/相机刚体平移与偏航角 Δθ 偏差',
        desc: `中环偏置 (${rigid.tx >= 0 ? '+' : ''}${rigid.tx.toFixed(2)}, ${rigid.ty >= 0 ? '+' : ''}${rigid.ty.toFixed(2)})mm，偏航 Δθ=${rigid.thetaDeg >= 0 ? '+' : ''}${rigid.thetaDeg.toFixed(2)}°（150mm 侧环杠杆误差 ≈${Math.abs(Math.sin(rigid.thetaRad) * pitch).toFixed(2)}mm），补偿后残差 ${rigid.rms.toFixed(2)}mm。`,
      };
    } else if (sim.rms < 0.6 && Math.abs(scaleDriftPct) >= 0.8) {
      const nextMmPx = curMmPx / sim.scale;
      verdict = {
        key: 'vision_scale',
        recommendedModel: 'sim',
        severity: 'warn',
        badge: '比例尺失配',
        title: '确诊：手眼缩放比例（mm_per_px / 环距）失配',
        desc: `实测三环跨度偏移 ${scaleDriftPct >= 0 ? '+' : ''}${scaleDriftPct.toFixed(2)}%（等效环距 ${(pitch * sim.scale).toFixed(2)}mm）。建议将低位 mm_per_px 从 ${curMmPx.toFixed(4)} 修正为 ${nextMmPx.toFixed(4)}。`,
      };
    } else {
      let worstIdx = 0;
      for (let i = 1; i < 3; i++) {
        if (sim.residuals[i].err > sim.residuals[worstIdx].err) worstIdx = i;
      }
      verdict = {
        key: 'mechanical_backlash',
        recommendedModel: sim.rms <= motor.rms ? 'sim' : 'motor',
        severity: 'warn',
        badge: '复合 / 背隙异常',
        title: `告警：存在非线性残差（${nominal[worstIdx].label} 异常最大）`,
        desc: `相似模型残差 ${sim.rms.toFixed(2)}mm 与电机模型残差 ${motor.valid ? motor.rms.toFixed(2) : 'N/A'}mm 均偏高，疑似复合误差或机械背隙/碳管弹性形变。`,
      };
    }
  }

  const activeModelKey: CalibModelKey =
    applyModelPref === 'auto' ? verdict.recommendedModel : applyModelPref;
  const activeRes =
    activeModelKey === 'motor' && motor.valid
      ? motor.residuals
      : activeModelKey === 'sim'
        ? sim.residuals
        : rigid.residuals;

  const compErrors = activeRes.map((r) => ({ ex: r.rx, ey: r.ry }));
  const compScores = compErrors.map((e) => evalRingScore(e.ex, e.ey));
  const compTotalScore = compScores.reduce((s, x) => s + x.score, 0);

  const compTargets = nominal.map((p) => {
    if (activeModelKey === 'motor' && motor.valid) {
      return { x: p.x, y: p.y };
    }
    const m = activeModelKey === 'sim' ? sim : rigid;
    const c = Math.cos(-m.thetaRad);
    const s = Math.sin(-m.thetaRad);
    const invS = 1 / m.scale;
    const dx = p.x - m.tx;
    const dy = p.y - y0 - m.ty;
    return {
      x: invS * (c * dx - s * dy),
      y: y0 + invS * (s * dx + c * dy),
    };
  });

  const compIKs = compTargets.map((pt) => solveScara21IK(pt.x, pt.y, 0));
  const minMuDeg = Math.min(...compIKs.map((k) => k.muMinDeg));
  const allSafe = compIKs.every((k) => k.safe);

  // 严格对齐固件 arm_scara_task.c SET_ZOFF：
  // 实测 FK(theta_cmd + d) = actual  =>  需要把当前软件零偏 zoff_cur 平移至 zoff_cur + d
  const suggestedZoffLDeg = motor.valid ? Number((curZoffL + motor.dLDeg).toFixed(2)) : curZoffL;
  const suggestedZoffRDeg = motor.valid ? Number((curZoffR + motor.dRDeg).toFixed(2)) : curZoffR;

  return {
    nominal,
    actual,
    rigid,
    sim,
    motor,
    verdict,
    activeModelKey,
    rawScores,
    rawTotalScore,
    compErrors,
    compScores,
    compTotalScore,
    compTargets,
    compIKs,
    minMuDeg,
    allSafe,
    suggestedMmPx: sim.scale > 1e-6 ? curMmPx / sim.scale : curMmPx,
    suggestedZoffLDeg,
    suggestedZoffRDeg,
  };
}

export interface HandEyePoint {
  id: number;
  u: number;
  v: number;
  x: number;
  y: number;
}

export interface HandEyeOpts {
  imageCx?: number;
  imageCy?: number;
  flipY?: boolean;
  endYawDeg?: number;
}

export interface HomographyFitResult {
  valid: boolean;
  error?: string;
  matrix: number[]; // 行优先 3×3 矩阵 [h00..h22], h22=1
  rms: number;
  maxErr: number;
  residuals: PointResidual[];
}

export interface HandEyeFitResult {
  valid: boolean;
  error?: string;
  mm_per_px: number;
  cam_rot_deg: number;
  cam_offset_x_mm: number;
  cam_offset_y_mm: number;
  rms: number;
  maxErr: number;
  residuals: PointResidual[];
  dstLocal: Array<{ x: number; y: number }>;
  homography: HomographyFitResult;
  recommendedMode: 'similarity' | 'homography';
  outlierIndices: number[];
}

/** 将 3×3 单应性透视矩阵应用于像素点 (u, v) */
export function applyHomography2D(
  matrix: ReadonlyArray<number>,
  u: number,
  v: number
): { x: number; y: number } | null {
  if (matrix.length !== 9) return null;
  const w = matrix[6] * u + matrix[7] * v + matrix[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-6) return null;
  const x = (matrix[0] * u + matrix[1] * v + matrix[2]) / w;
  const y = (matrix[3] * u + matrix[4] * v + matrix[5]) / w;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function solveLinear8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivot = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (Math.abs(f) < 1e-15) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function buildNormMatrix(pts: ReadonlyArray<{ x: number; y: number }>): {
  normPts: Array<{ x: number; y: number }>;
  T: number[]; // [s, 0, -s*mx, 0, s, -s*my, 0, 0, 1]
  invT: number[]; // [1/s, 0, mx, 0, 1/s, my, 0, 0, 1]
} | null {
  const n = pts.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += pts[i].x;
    my += pts[i].y;
  }
  mx /= n;
  my /= n;
  let meanDist = 0;
  for (let i = 0; i < n; i++) {
    meanDist += Math.hypot(pts[i].x - mx, pts[i].y - my);
  }
  meanDist /= n;
  if (!Number.isFinite(meanDist) || meanDist < 1e-6) return null;
  const s = Math.SQRT2 / meanDist;
  const normPts = pts.map((p) => ({ x: s * (p.x - mx), y: s * (p.y - my) }));
  return {
    normPts,
    T: [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1],
    invT: [1 / s, 0, mx, 0, 1 / s, my, 0, 0, 1],
  };
}

function mulMat3(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number[] {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

/**
 * 3×3 单应性透视变换拟合（Hartley 归一化 + DLT 正规方程 8×8 高斯消元）
 * 专治 3D 打印相机支架倾斜造成的梯形近大远小误差（需 ≥4 组不共线点）
 */
export function fitHomography2D(
  src: ReadonlyArray<{ x: number; y: number }>,
  dst: ReadonlyArray<{ x: number; y: number }>
): HomographyFitResult {
  const empty = (error: string): HomographyFitResult => ({
    valid: false,
    error,
    matrix: [],
    rms: Infinity,
    maxErr: Infinity,
    residuals: [],
  });
  const n = Math.min(src.length, dst.length);
  if (n < 4) return empty('单应性透视至少需要 4 组不共线点');

  const ns = buildNormMatrix(src.slice(0, n));
  const nd = buildNormMatrix(dst.slice(0, n));
  if (!ns || !nd) return empty('标定点分布退化（重合），无法求解透视矩阵');

  // 最小二乘正规方程: (J^T J) h = J^T y，固定 h22 = 1
  const jtj: number[][] = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const jty: number[] = new Array<number>(8).fill(0);

  for (let i = 0; i < n; i++) {
    const x = ns.normPts[i].x;
    const y = ns.normPts[i].y;
    const xp = nd.normPts[i].x;
    const yp = nd.normPts[i].y;
    const row1 = [x, y, 1, 0, 0, 0, -x * xp, -y * xp];
    const row2 = [0, 0, 0, x, y, 1, -x * yp, -y * yp];
    for (let r = 0; r < 8; r++) {
      jty[r] += row1[r] * xp + row2[r] * yp;
      for (let c = 0; c < 8; c++) {
        jtj[r][c] += row1[r] * row1[c] + row2[r] * row2[c];
      }
    }
  }
  // 极小岭正则提高数值稳定性
  for (let i = 0; i < 8; i++) jtj[i][i] += 1e-10;

  const hNorm = solveLinear8x8(jtj, jty);
  if (!hNorm) return empty('标定点疑似共线，透视矩阵不可逆');

  const Hnorm = [...hNorm, 1];
  const rawH = mulMat3(nd.invT, mulMat3(Hnorm, ns.T));
  if (Math.abs(rawH[8]) < 1e-9 || !rawH.every(Number.isFinite)) {
    return empty('透视矩阵归一化失败');
  }
  const matrix = rawH.map((v) => v / rawH[8]);

  const residuals: PointResidual[] = [];
  let sumSq = 0;
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    const pred = applyHomography2D(matrix, src[i].x, src[i].y);
    if (!pred) return empty('透视投影出现奇异分母，请检查离群坏点');
    const rx = dst[i].x - pred.x;
    const ry = dst[i].y - pred.y;
    const err = Math.hypot(rx, ry);
    residuals.push({ rx, ry, err, predX: pred.x, predY: pred.y });
    sumSq += rx * rx + ry * ry;
    if (err > maxErr) maxErr = err;
  }

  return {
    valid: true,
    matrix,
    rms: Math.sqrt(sumSq / n),
    maxErr,
    residuals,
  };
}

function detectOutliersLOO(
  srcPx: ReadonlyArray<{ x: number; y: number }>,
  dstLocal: ReadonlyArray<{ x: number; y: number }>,
  baseFit: SimilarityFitResult
): number[] {
  const n = srcPx.length;
  if (n < 4) return [];
  const errs = baseFit.residuals.map((r) => r.err);
  const sorted = [...errs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) * 0.5 : sorted[mid];
  const medFloor = Math.max(0.35, median);

  const flagged: Array<{ idx: number; err: number }> = [];
  for (let i = 0; i < n; i++) {
    const err = errs[i];
    const subSrc = srcPx.filter((_, j) => j !== i);
    const subDst = dstLocal.filter((_, j) => j !== i);
    const subFit = fitSimilarity2D(subSrc, subDst, true);
    const isStrongSpike = err > Math.max(1.5, 2.5 * medFloor);
    const isLeverOutlier = err > 1.8 && subFit.rms < baseFit.rms * 0.55;
    if (isStrongSpike || isLeverOutlier) {
      flagged.push({ idx: i, err });
    }
  }
  return flagged.sort((a, b) => b.err - a.err).map((f) => f.idx);
}

/**
 * 模式 2：多点像素 (u, v) <-> 机械臂坐标 (x, y) 手眼外参拟合
 * 同步输出：4DOF 相似变换 + 3×3 单应性透视变换 + 留一法坏点自动检出
 * 严格对齐 gc_scara_toolkit.py DualHeightMapper.pixel_to_arm_mm
 */
export function solveMultiPointHandEye(
  points: ReadonlyArray<HandEyePoint>,
  opts: HandEyeOpts = {}
): HandEyeFitResult {
  const imageCx = opts.imageCx ?? 320;
  const imageCy = opts.imageCy ?? 240;
  const flipY = opts.flipY ?? true;
  const endYawDeg = opts.endYawDeg ?? 0;

  const emptyH: HomographyFitResult = {
    valid: false,
    error: '单应性透视至少需要 4 组不共线点',
    matrix: [],
    rms: Infinity,
    maxErr: Infinity,
    residuals: [],
  };

  if (points.length < 3) {
    return {
      valid: false,
      error: '至少需要 3 组不共线标定点',
      mm_per_px: 0,
      cam_rot_deg: 0,
      cam_offset_x_mm: 0,
      cam_offset_y_mm: 0,
      rms: Infinity,
      maxErr: Infinity,
      residuals: [],
      dstLocal: [],
      homography: emptyH,
      recommendedMode: 'similarity',
      outlierIndices: [],
    };
  }

  const dySign = flipY ? -1.0 : 1.0;
  const srcPx = points.map((pt) => ({
    x: pt.u - imageCx,
    y: (pt.v - imageCy) * dySign,
  }));

  const invRad = -endYawDeg * DEG_TO_RAD;
  const cInv = Math.cos(invRad);
  const sInv = Math.sin(invRad);
  const dstLocal = points.map((pt) => ({
    x: pt.x * cInv - pt.y * sInv,
    y: pt.x * sInv + pt.y * cInv,
  }));

  const fit = fitSimilarity2D(srcPx, dstLocal, true);
  if (!Number.isFinite(fit.scale) || fit.scale <= 1e-6) {
    return {
      valid: false,
      error: '标定点像素坐标退化（重合），请分散采集',
      mm_per_px: 0,
      cam_rot_deg: 0,
      cam_offset_x_mm: 0,
      cam_offset_y_mm: 0,
      rms: Infinity,
      maxErr: Infinity,
      residuals: [],
      dstLocal,
      homography: emptyH,
      recommendedMode: 'similarity',
      outlierIndices: [],
    };
  }

  const rawUv = points.map((pt) => ({ x: pt.u, y: pt.v }));
  const homography = points.length >= 4 ? fitHomography2D(rawUv, dstLocal) : emptyH;
  const outlierIndices = detectOutliersLOO(srcPx, dstLocal, fit);
  const recommendedMode: 'similarity' | 'homography' =
    homography.valid &&
    points.length >= 5 &&
    homography.rms < fit.rms * 0.72 &&
    fit.rms - homography.rms >= 0.25
      ? 'homography'
      : 'similarity';

  return {
    valid: true,
    mm_per_px: fit.scale,
    cam_rot_deg: fit.thetaDeg,
    cam_offset_x_mm: fit.tx,
    cam_offset_y_mm: fit.ty,
    rms: fit.rms,
    maxErr: fit.maxErr,
    residuals: fit.residuals,
    dstLocal,
    homography,
    recommendedMode,
    outlierIndices,
  };
}

export interface CalibExportContext {
  activeSubMode: 'rings' | 'handeye';
  ringAnalysis: ThreeRingAnalysisResult;
  highFit: HandEyeFitResult;
  lowFit: HandEyeFitResult;
  imageCx?: number;
  imageCy?: number;
  flipY?: boolean;
  endYawDeg?: number;
  curMmPx?: number;
  pitchMm?: number;
  ringYMm?: number;
  useHomography?: boolean;
}

export function generateCalibrationExportCode(
  format: 'python' | 'yaml' | 'c',
  ctx: CalibExportContext
): string {
  const { activeSubMode, ringAnalysis: a, highFit, lowFit } = ctx;
  const cx = ctx.imageCx ?? 320;
  const cy = ctx.imageCy ?? 240;
  const flipY = ctx.flipY ?? true;
  const curMmPx = ctx.curMmPx ?? 0.28;
  const pitchMm = ctx.pitchMm ?? 150;
  const ringYMm = ctx.ringYMm ?? 245;
  const endYawDeg = ctx.endYawDeg ?? 0;
  const useH = Boolean(ctx.useHomography);
  const fmtH = (f: HandEyeFitResult) =>
    useH && f.homography.valid
      ? `[${f.homography.matrix.map((v) => v.toFixed(7)).join(', ')}]`
      : 'None';

  if (format === 'python') {
    if (activeSubMode === 'handeye') {
      return (
        `# gc_scara_toolkit.py // DualHeightMapper 双高度外参 (end_yaw=${endYawDeg.toFixed(1)}°)\n` +
        `from gc_scara_toolkit import DualHeightMapper, HeightExtrinsic\n\n` +
        `mapper = DualHeightMapper(\n` +
        `    high=HeightExtrinsic(\n` +
        `        mm_per_px=${highFit.valid ? highFit.mm_per_px.toFixed(5) : '0.65000'},\n` +
        `        cam_offset_x_mm=${highFit.valid ? highFit.cam_offset_x_mm.toFixed(2) : '0.00'},\n` +
        `        cam_offset_y_mm=${highFit.valid ? highFit.cam_offset_y_mm.toFixed(2) : '0.00'},\n` +
        `        cam_rot_deg=${highFit.valid ? highFit.cam_rot_deg.toFixed(2) : '0.00'},\n` +
        `        image_cx=${cx}.0, image_cy=${cy}.0, flip_y=${flipY ? 'True' : 'False'},\n` +
        `        homography=${fmtH(highFit)},\n` +
        `    ),\n` +
        `    low=HeightExtrinsic(\n` +
        `        mm_per_px=${lowFit.valid ? lowFit.mm_per_px.toFixed(5) : '0.28000'},\n` +
        `        cam_offset_x_mm=${lowFit.valid ? lowFit.cam_offset_x_mm.toFixed(2) : '0.00'},\n` +
        `        cam_offset_y_mm=${lowFit.valid ? lowFit.cam_offset_y_mm.toFixed(2) : '0.00'},\n` +
        `        cam_rot_deg=${lowFit.valid ? lowFit.cam_rot_deg.toFixed(2) : '0.00'},\n` +
        `        image_cx=${cx}.0, image_cy=${cy}.0, flip_y=${flipY ? 'True' : 'False'},\n` +
        `        homography=${fmtH(lowFit)},\n` +
        `    ),\n` +
        `)`
      );
    }
    return (
      `# gc_scara_toolkit.py // ThreeRingAligner 三环反向补偿建议\n` +
      `from gc_scara_toolkit import ThreeRingAligner\n\n` +
      `aligner = ThreeRingAligner(pitch_mm=${(pitchMm / (a.sim.scale || 1)).toFixed(2)})\n` +
      `# 实测偏置: dx=${a.rigid.tx.toFixed(2)}mm, dy=${a.rigid.ty.toFixed(2)}mm, yaw=${a.rigid.thetaDeg.toFixed(2)}deg\n` +
      `comp_dx_mm = ${(-a.rigid.tx).toFixed(2)}\n` +
      `comp_dy_mm = ${(-a.rigid.ty).toFixed(2)}\n` +
      `comp_yaw_deg = ${(-a.rigid.thetaDeg).toFixed(2)}\n` +
      `slots = aligner.compute_three_slots(comp_dx_mm, comp_dy_mm, delta_theta_deg=comp_yaw_deg)\n` +
      `# 低位建议修正 mm_per_px = ${a.suggestedMmPx.toFixed(5)} (原 ${curMmPx})`
    );
  }

  if (format === 'yaml') {
    const lowScale = activeSubMode === 'handeye' && lowFit.valid ? lowFit.mm_per_px : a.suggestedMmPx;
    const lowOx = activeSubMode === 'handeye' && lowFit.valid ? lowFit.cam_offset_x_mm : -a.rigid.tx;
    const lowOy = activeSubMode === 'handeye' && lowFit.valid ? lowFit.cam_offset_y_mm : -a.rigid.ty;
    const lowRot = activeSubMode === 'handeye' && lowFit.valid ? lowFit.cam_rot_deg : -a.rigid.thetaDeg;
    const activeFitForYaml = activeSubMode === 'handeye' ? lowFit : null;
    const hLowYaml =
      useH && activeFitForYaml?.homography.valid
        ? `\n    homography: [${activeFitForYaml.homography.matrix.map((v) => v.toFixed(7)).join(', ')}]`
        : '';
    const hHighYaml =
      useH && highFit.homography.valid
        ? `\n    homography: [${highFit.homography.matrix.map((v) => v.toFixed(7)).join(', ')}]`
        : '';
    return (
      `scara_handeye:\n` +
      `  geometry: { l0_mm: ${SCARA_21_CFG.l0}, l1_mm: ${SCARA_21_CFG.l1}, l2_mm: ${SCARA_21_CFG.l2}, pitch_mm: ${pitchMm}, ring_y_mm: ${ringYMm} }\n` +
      `  low:\n` +
      `    mm_per_px: ${lowScale.toFixed(5)}\n` +
      `    cam_offset_x_mm: ${lowOx.toFixed(2)}\n` +
      `    cam_offset_y_mm: ${lowOy.toFixed(2)}\n` +
      `    cam_rot_deg: ${lowRot.toFixed(2)}${hLowYaml}\n` +
      `  high:\n` +
      `    mm_per_px: ${(highFit.valid ? highFit.mm_per_px : 0.65).toFixed(5)}\n` +
      `    cam_offset_x_mm: ${(highFit.valid ? highFit.cam_offset_x_mm : 0).toFixed(2)}\n` +
      `    cam_offset_y_mm: ${(highFit.valid ? highFit.cam_offset_y_mm : 0).toFixed(2)}\n` +
      `    cam_rot_deg: ${(highFit.valid ? highFit.cam_rot_deg : 0).toFixed(2)}${hHighYaml}`
    );
  }

  if (!a.motor.valid) {
    return `/* 当前三环坐标超出五连杆可达范围，无法计算电机零点补偿 */`;
  }
  return (
    `/* STM32H7 // SCARA 2.1 主动电机零偏核验 (${a.verdict.badge}) */\n` +
    `#define SCARA_ZERO_ERR_L_DEG   (${a.motor.dLDeg.toFixed(3)}f)\n` +
    `#define SCARA_ZERO_ERR_R_DEG   (${a.motor.dRDeg.toFixed(3)}f)\n` +
    `#define SCARA_NEW_ZOFF_L_DEG   (${a.suggestedZoffLDeg.toFixed(2)}f)  /* SET_ZOFF 直发 */\n` +
    `#define SCARA_NEW_ZOFF_R_DEG   (${a.suggestedZoffRDeg.toFixed(2)}f)\n` +
    `/* RMS=${a.motor.rms.toFixed(3)}mm | min_mu=${a.minMuDeg.toFixed(1)}deg | safe=${a.allSafe ? 'YES' : 'NO'} */`
  );
}
