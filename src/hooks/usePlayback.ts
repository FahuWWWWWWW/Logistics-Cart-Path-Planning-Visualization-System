import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { BuiltSegmentTrajectory, RouteSegmentConfig } from '../types';
import { clamp, radToDeg, wrapRad } from '../core/coords';
import { computeMecanumWheelRpm } from '../core/trajectory';

export type PlaybackScope = 'all' | 'selected';
export type PlaybackSpeed = 0.5 | 1 | 2;

export interface PlaybackPose {
  segmentIndex: number;
  segmentName: string;
  x: number;
  y: number;
  yawRad: number;
  yawDeg: number;
  vRef: number;
  omegaRad: number;
  curvature: number;
  wheelRpm: [number, number, number, number];
  isDwelling: boolean;
  dwellRemainingS: number;
  isPivoting: boolean;
  pivotProgress: number; // 0..1 during Branch A in-place C1 S-curve pivot
  isMovingRotate: boolean;
}

export type SimCarSnapshot = PlaybackPose;

interface TimelineSlice {
  segIdx: number;
  startS: number;
  travelEndS: number;
  endS: number;
}

export function usePlayback(
  segments: RouteSegmentConfig[],
  trajectories: BuiltSegmentTrajectory[],
  selectedSegmentIndex: number
) {
  const [scope, setScope] = useState<PlaybackScope>('all');
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeS, setCurrentTimeS] = useState(0);

  const { slices, totalDurationS } = useMemo(() => {
    const out: TimelineSlice[] = [];
    let cursor = 0;
    const indices =
      scope === 'selected'
        ? [Math.min(selectedSegmentIndex, segments.length - 1)]
        : segments.map((_, i) => i);

    for (const idx of indices) {
      const tr = trajectories[idx];
      if (!tr || !tr.valid) continue;
      const travelEnd = cursor + tr.travelTimeS;
      const dwellS = (segments[idx]?.dwellMs ?? 0) / 1000;
      const end = travelEnd + dwellS;
      out.push({ segIdx: idx, startS: cursor, travelEndS: travelEnd, endS: end });
      cursor = end;
    }
    return { slices: out, totalDurationS: cursor };
  }, [scope, selectedSegmentIndex, segments, trajectories]);

  useEffect(() => {
    if (currentTimeS > totalDurationS) {
      setCurrentTimeS(0);
      setIsPlaying(false);
    }
  }, [totalDurationS, currentTimeS]);

  const rafRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);

  useEffect(() => {
    if (!isPlaying) return;
    if (totalDurationS <= 0) {
      setIsPlaying(false);
      return;
    }
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastFrameRef.current) / 1000, 0.1);
      lastFrameRef.current = now;

      setCurrentTimeS((prev) => {
        const next = prev + dt * speed;
        if (next >= totalDurationS) {
          setIsPlaying(false);
          return totalDurationS;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, speed, totalDurationS]);

  // 采样插值当前物理位姿（支持分支 A 中心定点 C1 S 曲线原地转身）
  const pose = useMemo<PlaybackPose | null>(() => {
    if (slices.length === 0) return null;
    const t = Math.max(0, Math.min(currentTimeS, totalDurationS));

    let active = slices[slices.length - 1];
    for (const sl of slices) {
      if (t <= sl.endS + 1e-6) {
        active = sl;
        break;
      }
    }

    const tr = trajectories[active.segIdx];
    const seg = segments[active.segIdx];
    if (!tr || tr.samples.length === 0 || !seg) return null;

    // 1. 到达终点后的作业停留期
    if (t >= active.travelEndS && active.endS > active.travelEndS) {
      const last = tr.samples[tr.samples.length - 1];
      return {
        segmentIndex: active.segIdx,
        segmentName: seg.name,
        x: last.x,
        y: last.y,
        yawRad: last.yawRad,
        yawDeg: Math.round(radToDeg(last.yawRad) * 10) / 10,
        vRef: 0,
        omegaRad: 0,
        curvature: 0,
        wheelRpm: [0, 0, 0, 0],
        isDwelling: true,
        dwellRemainingS: Math.max(0, active.endS - t),
        isPivoting: false,
        pivotProgress: 0,
        isMovingRotate: false,
      };
    }

    const localT = Math.max(0, t - active.startS);

    // 2. 分支 A：中心定点纯原地 C1 S 曲线转身（停顿 20ms + 3u^2 - 2u^3 + 尾段提前出区）
    if (tr.pivot && localT >= tr.pivot.enterTimeS && localT <= tr.pivot.exitTimeS) {
      const piv = tr.pivot;
      const inPivotT = localT - piv.enterTimeS;

      if (inPivotT <= piv.pauseTimeS) {
        const yawRad = wrapRad(piv.startYawRad);
        return {
          segmentIndex: active.segIdx,
          segmentName: seg.name,
          x: piv.x,
          y: piv.y,
          yawRad,
          yawDeg: Math.round(radToDeg(yawRad) * 10) / 10,
          vRef: 0,
          omegaRad: 0,
          curvature: 0,
          wheelRpm: [0, 0, 0, 0],
          isDwelling: false,
          dwellRemainingS: 0,
          isPivoting: true,
          pivotProgress: 0,
          isMovingRotate: false,
        };
      }

      const tElap = inPivotT - piv.pauseTimeS;
      const u = clamp(tElap / piv.nominalRotTimeS, 0, piv.blendExitU);
      const smoothU = u * u * (3 - 2 * u);
      const dsmoothDu = 6 * u * (1 - u);
      const yawRad = wrapRad(piv.startYawRad + smoothU * piv.deltaYawRad);
      const omegaRad = u < 1 ? (dsmoothDu / piv.nominalRotTimeS) * piv.deltaYawRad : 0;

      return {
        segmentIndex: active.segIdx,
        segmentName: seg.name,
        x: piv.x,
        y: piv.y,
        yawRad,
        yawDeg: Math.round(radToDeg(yawRad) * 10) / 10,
        vRef: 0,
        omegaRad,
        curvature: 0,
        wheelRpm: computeMecanumWheelRpm(0, 0, omegaRad, yawRad),
        isDwelling: false,
        dwellRemainingS: 0,
        isPivoting: true,
        pivotProgress: clamp(u / Math.max(piv.blendExitU, 1e-4), 0, 1),
        isMovingRotate: false,
      };
    }

    // 3. 连续平移 / 宽区边走边转插值（严格隔离 pivot_idx 前后两段，避免跨阶跃点插值）
    const samples = tr.samples;
    let searchLo = 0;
    let searchHi = samples.length - 1;
    if (tr.pivot) {
      if (localT < tr.pivot.enterTimeS) {
        searchHi = Math.max(0, tr.pivot.sampleIdx - 1);
      } else {
        searchLo = tr.pivot.sampleIdx;
      }
    }

    // 在抵达 pivot_idx 最后一小步 [pivot_idx - 1 -> pivot_idx] 间线性逼近中心并锁死起始朝向
    if (tr.pivot && localT < tr.pivot.enterTimeS && searchHi === tr.pivot.sampleIdx - 1 && localT > samples[searchHi].t) {
      const a = samples[searchHi];
      const piv = tr.pivot;
      const span = piv.enterTimeS - a.t;
      const alpha = span > 1e-5 ? clamp((localT - a.t) / span, 0, 1) : 1;
      const yawRad = wrapRad(piv.startYawRad);
      return {
        segmentIndex: active.segIdx,
        segmentName: seg.name,
        x: a.x + (piv.x - a.x) * alpha,
        y: a.y + (piv.y - a.y) * alpha,
        yawRad,
        yawDeg: Math.round(radToDeg(yawRad) * 10) / 10,
        vRef: a.vRef * (1 - alpha),
        omegaRad: 0,
        curvature: a.curvature,
        wheelRpm: a.wheelRpm,
        isDwelling: false,
        dwellRemainingS: 0,
        isPivoting: false,
        pivotProgress: 0,
        isMovingRotate: false,
      };
    }

    let lo = searchLo;
    let hi = searchHi;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].t <= localT) lo = mid;
      else hi = mid;
    }

    const a = samples[lo];
    const b = samples[Math.min(lo + 1, searchHi)];
    const span = b.t - a.t;
    const alpha = span > 1e-5 ? clamp((localT - a.t) / span, 0, 1) : 0;

    const yawRad = wrapRad(a.yawRad + alpha * wrapRad(b.yawRad - a.yawRad));
    const lerp = (u: number, v: number) => u + (v - u) * alpha;

    return {
      segmentIndex: active.segIdx,
      segmentName: seg.name,
      x: lerp(a.x, b.x),
      y: lerp(a.y, b.y),
      yawRad,
      yawDeg: Math.round(radToDeg(yawRad) * 10) / 10,
      vRef: lerp(a.vRef, b.vRef),
      omegaRad: lerp(a.omegaRad, b.omegaRad),
      curvature: lerp(a.curvature, b.curvature),
      wheelRpm: [
        Math.round(lerp(a.wheelRpm[0], b.wheelRpm[0])),
        Math.round(lerp(a.wheelRpm[1], b.wheelRpm[1])),
        Math.round(lerp(a.wheelRpm[2], b.wheelRpm[2])),
        Math.round(lerp(a.wheelRpm[3], b.wheelRpm[3])),
      ],
      isDwelling: false,
      dwellRemainingS: 0,
      isPivoting: false,
      pivotProgress: 0,
      isMovingRotate: a.isRotating || b.isRotating,
    };
  }, [slices, currentTimeS, totalDurationS, trajectories, segments]);

  const togglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && currentTimeS >= totalDurationS - 0.01) {
        setCurrentTimeS(0);
      }
      return !prev;
    });
  }, [currentTimeS, totalDurationS]);

  const pause = useCallback(() => setIsPlaying(false), []);
  const reset = useCallback(() => {
    setIsPlaying(false);
    setCurrentTimeS(0);
  }, []);

  const seekToTime = useCallback(
    (t: number) => {
      setCurrentTimeS(Math.max(0, Math.min(t, totalDurationS)));
    },
    [totalDurationS]
  );

  const seekToSegment = useCallback(
    (segIdx: number) => {
      const target = slices.find((s) => s.segIdx === segIdx);
      if (target) {
        setCurrentTimeS(target.startS);
      }
    },
    [slices]
  );

  return {
    scope,
    setScope,
    speed,
    setSpeed,
    isPlaying,
    currentTimeS,
    totalDurationS,
    slices,
    pose,
    togglePlay,
    pause,
    reset,
    seekToTime,
    seekToSegment,
  };
}
