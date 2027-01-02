import { ScaraState } from '../types';

export interface ScaraDisplayPose {
  j1Deg: number;
  j2Deg: number;
  xMm: number;
  yMm: number;
}

export interface ScaraFilterResult {
  state: ScaraState | null;
  glitchDelta: number;
  heldPending: boolean;
}

/**
 * 校验 SCARA_STATE 原始 data 中是否携带合法有限的 j1_deg / j2_deg 数值字段
 * 防止串口偶发残包或缺字段时被 finiteNumber(..., 0) 静默归零引发闪跳
 */
export function hasValidScaraJointFields(
  data: Record<string, unknown> | null | undefined
): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  if (data.j1_deg === undefined || data.j2_deg === undefined) {
    return false;
  }
  if (data.j1_deg === null || data.j2_deg === null) {
    return false;
  }
  const j1 = Number(data.j1_deg);
  const j2 = Number(data.j2_deg);
  return Number.isFinite(j1) && Number.isFinite(j2);
}

/**
 * 2.1 并联 SCARA 遥测单帧毛刺护栏
 * - 遇到单帧异常角度突跳时先暂扣 1 帧待下一帧复核：
 *   - 若下一帧回弹至原稳定位置 → 实锤单帧毛刺，彻底丢弃并计次（不污染 UI/示波器）
 *   - 若连续第二帧确认已在新位置 → 立即放行，绝不锁死
 * - 安全/使能/状态机/零偏边沿变化或长间隔帧 0 延迟无条件直通
 */
export class ScaraTelemetryFilter {
  private lastAccepted: ScaraState | null = null;
  private pendingJump: ScaraState | null = null;
  private glitchCount = 0;

  reset(): void {
    this.lastAccepted = null;
    this.pendingJump = null;
    this.glitchCount = 0;
  }

  getGlitchCount(): number {
    return this.glitchCount;
  }

  recordMalformedGlitch(): number {
    this.glitchCount += 1;
    return this.glitchCount;
  }

  ingest(next: ScaraState): ScaraFilterResult {
    if (!this.lastAccepted) {
      this.lastAccepted = next;
      return { state: next, glitchDelta: 0, heldPending: false };
    }

    const prev = this.lastAccepted;
    const dtMs = next.updatedAtMs - prev.updatedAtMs;
    const safetyEdge =
      next.fsm !== prev.fsm ||
      next.faultCode !== prev.faultCode ||
      next.guardHit !== prev.guardHit ||
      next.enL !== prev.enL ||
      next.enR !== prev.enR ||
      next.onlineL !== prev.onlineL ||
      next.onlineR !== prev.onlineR ||
      Math.abs(next.zoffL - prev.zoffL) >= 0.01 ||
      Math.abs(next.zoffR - prev.zoffR) >= 0.01;

    if (safetyEdge || dtMs <= 0 || dtMs > 600) {
      this.pendingJump = null;
      this.lastAccepted = next;
      return { state: next, glitchDelta: 0, heldPending: false };
    }

    const maxDelta = Math.max(
      Math.abs(next.j1Deg - prev.j1Deg),
      Math.abs(next.j2Deg - prev.j2Deg)
    );
    const thresholdDeg =
      !next.busy && !prev.busy
        ? 45
        : Math.max(65, (dtMs / 1000) * 360);

    if (this.pendingJump) {
      this.pendingJump = null;
      this.lastAccepted = next;
      if (maxDelta <= thresholdDeg) {
        // 下一帧回到原稳定位置 → 确认前帧为单帧毛刺并计次
        this.glitchCount += 1;
        return { state: next, glitchDelta: 1, heldPending: false };
      }
      // 连续第二帧确认已在新位置 → 正常放行
      return { state: next, glitchDelta: 0, heldPending: false };
    }

    if (maxDelta > thresholdDeg) {
      this.pendingJump = next;
      return { state: null, glitchDelta: 0, heldPending: true };
    }

    this.lastAccepted = next;
    return { state: next, glitchDelta: 0, heldPending: false };
  }
}

/**
 * 静止态 ±0.05° 显示消抖（运动中 / 故障 / 软墙拦截态 0 延迟直通）
 * 仅过滤 UI 显示微颤，不影响真实误差 err / 力矩 tau / 温度遥测
 */
export function applyScaraDisplayDeadband(
  prev: ScaraDisplayPose | null,
  next: ScaraState,
  deadbandDeg = 0.05
): ScaraDisplayPose {
  if (!prev || next.busy || next.faultCode !== 0 || next.guardHit) {
    return {
      j1Deg: next.j1Deg,
      j2Deg: next.j2Deg,
      xMm: next.xMm,
      yMm: next.yMm,
    };
  }

  const keepJ1 = Math.abs(next.j1Deg - prev.j1Deg) < deadbandDeg;
  const keepJ2 = Math.abs(next.j2Deg - prev.j2Deg) < deadbandDeg;
  const j1Deg = keepJ1 ? prev.j1Deg : next.j1Deg;
  const j2Deg = keepJ2 ? prev.j2Deg : next.j2Deg;

  const keepXy =
    keepJ1 &&
    keepJ2 &&
    Math.hypot(next.xMm - prev.xMm, next.yMm - prev.yMm) < 0.15;

  return {
    j1Deg,
    j2Deg,
    xMm: keepXy ? prev.xMm : next.xMm,
    yMm: keepXy ? prev.yMm : next.yMm,
  };
}
