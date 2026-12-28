import { describe, expect, it } from 'vitest';
import {
  analyzeTelemetryRecording,
  generateTelemetryMarkdownReport,
  TelemetryRecordFrame,
  TelemetryRecordingFile,
} from '../src/core/telemetryAnalysis';
import { BuiltSegmentTrajectory, RouteSegmentConfig } from '../src/types';

function makeStraightSegmentWithPivot(): {
  segments: RouteSegmentConfig[];
  trajectories: BuiltSegmentTrajectory[];
} {
  const seg: RouteSegmentConfig = {
    id: 'seg-0',
    index: 0,
    name: '测试段（含原地 180° Pivot + 站点停留）',
    fromStation: 'qrcode',
    toStation: 'material',
    color: '#38bdf8',
    waypoints: [
      { x: 1.0, y: 1.0 },
      { x: 2.0, y: 1.0 },
    ],
    cornerRadiusM: 0.16,
    maxVelMps: 0.88,
    goalYawDeg: 0,
    dwellMs: 1200,
    action: 'PRESET_ACT_GRAB_BATCH1',
    isManualLocked: false,
  };

  // 参考轨迹：沿 y=1.0 从 x=1.0 到 x=2.0，均以 yaw=0 rad (0°) 巡航，在 x=1.0 处原地 180° 甩头 (180° -> 0°)
  const samples = Array.from({ length: 11 }, (_, i) => {
    const x = 1.0 + i * 0.1;
    return {
      x,
      y: 1.0,
      s: i * 0.1,
      curvature: 0,
      vRef: 0.5,
      t: i * 0.2,
      yawRad: 0,
      omegaRad: 0,
      isRotating: false,
      wheelRpm: [0, 0, 0, 0] as [number, number, number, number],
    };
  });

  const traj: BuiltSegmentTrajectory = {
    valid: true,
    samples,
    totalLengthM: 1.0,
    travelTimeS: 2.4,
    totalTimeS: 3.6,
    pivot: {
      x: 1.0,
      y: 1.0,
      s: 0,
      tStart: 0,
      durationS: 0.6,
      effectiveTimeS: 0.6,
      fromYawRad: Math.PI,
      toYawRad: 0,
      deltaYawRad: -Math.PI,
    },
  };

  return { segments: [seg], trajectories: [traj] };
}

describe('telemetryAnalysis: Pivot 甩头帧过滤与实测纯动耗时分离', () => {
  it('原地 Pivot 100mm 半径内的 180° 甩头过渡帧不污染巡航航向差，并正确剔除站点停留与完赛静置时间', () => {
    const { segments, trajectories } = makeStraightSegmentWithPivot();

    const frames: TelemetryRecordFrame[] = [];
    let t = 0;
    const pushFrame = (x: number, y: number, yawDeg: number) => {
      frames.push({
        tMs: t,
        x,
        y,
        yawDeg,
        vol: 24.6,
        matchPhase: 2,
        picked: 0,
        placed: 0,
        segHint: 0,
      });
      t += 100; // 10Hz
    };

    // 1) 在 Pivot (1.0, 1.0) 原地 180° -> 0° 旋转（6 帧，每帧转 30°，角速 300°/s -> 计入纯动，但应过滤航向误差假警报）
    for (const yaw of [180, 150, 120, 90, 60, 30]) {
      pushFrame(1.0, 1.0, yaw);
    }

    // 2) 沿参考线匀速直线行进 1.0m -> 2.0m（10 帧，每帧 0.1m，线速 1.0m/s，航向微差 0.6°）
    for (let i = 1; i <= 10; i++) {
      pushFrame(1.0 + i * 0.1, 1.0, 0.6);
    }

    // 3) 到站后静置 + 完赛多余停留 13 秒（130 帧原地不动，线速=0、角速=0 -> 必须被 movingDurationS 彻底剔除）
    for (let i = 0; i < 130; i++) {
      pushFrame(2.0, 1.0, 0.5);
    }

    const rec: TelemetryRecordingFile = {
      version: '1.0',
      recordedAt: '2026-12-27T12:00:00.000Z',
      startParking: 'parking1',
      frames,
      arrivedEvents: [{ tMs: 1500, step: 0, x: 2.0, y: 1.0, yawDeg: 0.5 }],
    };

    const report = analyzeTelemetryRecording(rec, segments, trajectories);
    expect(report).not.toBeNull();
    if (!report) return;

    // 原地 180° Pivot 帧应被过滤（6 帧全在 100mm 内），绝不报 ~179° 巡航航向误差
    expect(report.pivotSkippedYawFrames).toBe(6);
    expect(report.maxAbsYawErrDeg).toBeLessThan(1.0);
    expect(report.rmsYawErrDeg).toBeLessThan(1.0);
    expect(report.points.slice(0, 6).every((p) => p.isPivotTransition)).toBe(true);

    // 含停留总时长约 14.5s，但实测纯动耗时应仅约 1.5s（0.5s 原地旋转 + 1.0s 直线运动），彻底剔除 13s 静置
    expect(report.durationS).toBeGreaterThan(14.0);
    expect(report.movingDurationS).toBeGreaterThanOrEqual(1.4);
    expect(report.movingDurationS).toBeLessThanOrEqual(1.7);
    expect(report.perSegment[0].movingDurationS).toBeCloseTo(report.movingDurationS, 2);

    // Markdown 报告应包含三列耗时对照与 Pivot 过滤说明
    const md = generateTelemetryMarkdownReport(rec, report);
    expect(md).toContain('实测纯动(s)');
    expect(md).toContain('含停留总时(s)');
    expect(md).toContain('仿真纯动(s)');
    expect(md).toContain('已自动过滤 6 帧原地 Pivot 旋转过渡');
  });
});
