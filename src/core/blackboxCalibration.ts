import {
  BlackboxReport,
  RouteSegmentConfig,
  StationOffsetMm,
  StationOffsetsMap,
  TunableStationId,
} from '../types';
import { STATION_OFFSET_MAX_MM, STATION_OFFSET_MIN_MM, TUNABLE_STATIONS } from './constants';

export interface StationBlackboxSummary {
  stationId: TunableStationId;
  label: string;
  segIndices: number[]; // 1-based 段号列表（如 [2, 5]）
  sampleCount: number;
  avgErrXMm: number;    // 固件定义：err = actual_odom - goal (+X 偏右, +Y 偏上)
  avgErrYMm: number;
  maxCteMm: number;
}

export interface StationCalibrationPreview {
  stationId: TunableStationId;
  label: string;
  summary: StationBlackboxSummary;
  current: StationOffsetMm;
  bbDelta: StationOffsetMm;    // -round(gain * avgErr)
  rulerDelta: StationOffsetMm; // -round(rulerMeas)
  totalDelta: StationOffsetMm;
  proposed: StationOffsetMm;
  clamped: boolean;
  changed: boolean;
}

export type RulerMeasurementsMap = Partial<Record<TunableStationId, StationOffsetMm>>;

const TUNABLE_SET = new Set<string>(TUNABLE_STATIONS.map((s) => s.id));

function clampStationMm(val: number): { value: number; clamped: boolean } {
  const rounded = Math.round(Number.isFinite(val) ? val : 0);
  if (rounded < STATION_OFFSET_MIN_MM) return { value: STATION_OFFSET_MIN_MM, clamped: true };
  if (rounded > STATION_OFFSET_MAX_MM) return { value: STATION_OFFSET_MAX_MM, clamped: true };
  return { value: rounded, clamped: false };
}

/**
 * 按当前路线各段终点归并黑匣子各工位终态残差
 * 符号契约（核对自 firmware/Task/Chassis_Motion/chassis_route_runner.c:223）：
 *   err_x_mm = (cur.x_m - goal->x_m) * 1000
 *   err_y_mm = (cur.y_m - goal->y_m) * 1000
 */
export function summarizeBlackboxByStation(
  blackbox: BlackboxReport | null,
  segments: RouteSegmentConfig[]
): Record<TunableStationId, StationBlackboxSummary> {
  const acc: Record<
    TunableStationId,
    { label: string; segIndices: number[]; sumX: number; sumY: number; count: number; maxCte: number }
  > = {
    qrcode: { label: '二维码区', segIndices: [], sumX: 0, sumY: 0, count: 0, maxCte: 0 },
    material: { label: '原料区', segIndices: [], sumX: 0, sumY: 0, count: 0, maxCte: 0 },
    roughProcess: { label: '粗加工区', segIndices: [], sumX: 0, sumY: 0, count: 0, maxCte: 0 },
    tempStorage: { label: '暂存区', segIndices: [], sumX: 0, sumY: 0, count: 0, maxCte: 0 },
  };

  for (const meta of TUNABLE_STATIONS) {
    acc[meta.id].label = meta.label;
  }

  if (blackbox?.valid && Array.isArray(blackbox.segs)) {
    for (const entry of blackbox.segs) {
      // 黑匣子 segIdx 为 1-based（1..16），对应 segments[segIdx - 1]
      const seg = segments[entry.segIdx - 1];
      if (!seg || !TUNABLE_SET.has(seg.toStation)) continue;
      const sid = seg.toStation as TunableStationId;
      const bucket = acc[sid];
      bucket.segIndices.push(entry.segIdx);
      bucket.sumX += entry.errXMm;
      bucket.sumY += entry.errYMm;
      bucket.count += 1;
      bucket.maxCte = Math.max(bucket.maxCte, entry.maxCteMm);
    }
  }

  const out = {} as Record<TunableStationId, StationBlackboxSummary>;
  for (const meta of TUNABLE_STATIONS) {
    const b = acc[meta.id];
    out[meta.id] = {
      stationId: meta.id,
      label: b.label,
      segIndices: b.segIndices,
      sampleCount: b.count,
      avgErrXMm: b.count > 0 ? b.sumX / b.count : 0,
      avgErrYMm: b.count > 0 ? b.sumY / b.count : 0,
      maxCteMm: b.maxCte,
    };
  }
  return out;
}

/**
 * 计算双源闭环工位补偿预览：
 *   delta = -round(gain * avgBlackboxErr) - round(rulerMeasuredOvershoot)
 * 其中 rulerMeasuredOvershoot 为「车体实际落点相对理想中心偏了多少 mm（偏右+X、偏上+Y）」
 */
export function buildStationCalibrationPreview(params: {
  blackbox: BlackboxReport | null;
  segments: RouteSegmentConfig[];
  currentOffsets: StationOffsetsMap;
  useBlackboxResidual: boolean;
  blackboxGain: number; // 0.5 / 0.75 / 1.0
  rulerMeasurements: RulerMeasurementsMap;
}): StationCalibrationPreview[] {
  const {
    blackbox,
    segments,
    currentOffsets,
    useBlackboxResidual,
    blackboxGain,
    rulerMeasurements,
  } = params;

  const summaries = summarizeBlackboxByStation(blackbox, segments);
  const safeGain = Math.max(0, Math.min(1, Number.isFinite(blackboxGain) ? blackboxGain : 0.75));

  return TUNABLE_STATIONS.map(({ id, label }) => {
    const summary = summaries[id];
    const current: StationOffsetMm = {
      dxMm: currentOffsets[id]?.dxMm ?? 0,
      dyMm: currentOffsets[id]?.dyMm ?? 0,
    };

    const bbDx = (useBlackboxResidual && summary.sampleCount > 0 ? -Math.round(summary.avgErrXMm * safeGain) : 0) || 0;
    const bbDy = (useBlackboxResidual && summary.sampleCount > 0 ? -Math.round(summary.avgErrYMm * safeGain) : 0) || 0;

    const ruler = rulerMeasurements[id] ?? { dxMm: 0, dyMm: 0 };
    const rDx = (-Math.round(Number.isFinite(ruler.dxMm) ? ruler.dxMm : 0)) || 0;
    const rDy = (-Math.round(Number.isFinite(ruler.dyMm) ? ruler.dyMm : 0)) || 0;

    const nextX = clampStationMm(current.dxMm + bbDx + rDx);
    const nextY = clampStationMm(current.dyMm + bbDy + rDy);

    return {
      stationId: id,
      label,
      summary,
      current,
      bbDelta: { dxMm: bbDx, dyMm: bbDy },
      rulerDelta: { dxMm: rDx, dyMm: rDy },
      totalDelta: { dxMm: nextX.value - current.dxMm, dyMm: nextY.value - current.dyMm },
      proposed: { dxMm: nextX.value, dyMm: nextY.value },
      clamped: nextX.clamped || nextY.clamped,
      changed: nextX.value !== current.dxMm || nextY.value !== current.dyMm,
    };
  });
}
