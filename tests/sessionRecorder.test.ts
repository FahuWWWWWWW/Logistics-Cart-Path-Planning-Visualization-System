import { describe, expect, it } from 'vitest';
import {
  analyzeMatchBlackbox,
  createDemoMatchBlackbox,
  findBlackboxSampleAt,
  MatchSessionRecorder,
  parseMatchBlackboxJson,
} from '../src/core/sessionRecorder';

describe('Sprint 3 整圈赛程时间轴黑匣子录制与分析引擎', () => {
  it('自动随 matchPhase=2 开录并在退出 2 时自动封包，同时合并三泳道区间', () => {
    const rec = new MatchSessionRecorder();
    const t0 = 1_000_000;

    // 1. 进入 RUNNING 自动开录
    rec.ingestSnapshot({
      nowMs: t0,
      matchPhase: 2,
      x: 2.1,
      y: 0.25,
      yawDeg: 180,
      battV: 24.2,
      rcMode: 'AUTO',
      fsmState: 'NAVIGATING',
      scaraFsm: 2,
      scaraGuardHit: false,
      scaraFaultCode: 0,
      visionOnline: true,
      visionFound: false,
      visionDistMm: null,
    });
    expect(rec.getSnapshot().recording).toBe(true);

    // 2. 持续 1.2s 导航 + 视觉精锁 + SCARA 运动
    rec.ingestSnapshot({
      nowMs: t0 + 600,
      matchPhase: 2,
      x: 1.5,
      y: 0.25,
      yawDeg: 180,
      battV: 24.1,
      rcMode: 'AUTO',
      fsmState: 'NAVIGATING',
      scaraFsm: 3,
      scaraGuardHit: false,
      scaraFaultCode: 0,
      visionOnline: true,
      visionFound: true,
      visionDistMm: 1.1,
    });

    // 3. 退出 RUNNING 自动封包
    rec.ingestSnapshot({
      nowMs: t0 + 1600,
      matchPhase: 1,
      x: 1.2,
      y: 0.25,
      yawDeg: 180,
      battV: 24.0,
      rcMode: 'AUTO',
      fsmState: 'READY',
      scaraFsm: 2,
      scaraGuardHit: false,
      scaraFaultCode: 0,
      visionOnline: true,
      visionFound: false,
      visionDistMm: null,
    });

    const snap = rec.getSnapshot();
    expect(snap.recording).toBe(false);
    expect(snap.activeFile).not.toBeNull();
    expect(snap.activeFile!.durationMs).toBe(1600);
    expect(snap.activeFile!.segments.length).toBeGreaterThanOrEqual(3);
  });

  it('精准边沿触发 5 类异常打点：软墙 / 欠压 / RC 接管 / NACK / 阻塞超时 1.5s', () => {
    const rec = new MatchSessionRecorder();
    rec.setAutoTrigger(false);
    const t0 = 2_000_000;
    rec.startRecording(t0);

    // 阻塞起点
    rec.ingestSnapshot({
      nowMs: t0 + 200,
      matchPhase: 2,
      x: 1,
      y: 1,
      yawDeg: 90,
      battV: 24.0,
      rcMode: 'AUTO',
      fsmState: 'VISION_ALIGN',
      blockedBy: 'WAIT_ARM_OFFSET',
      scaraFsm: 2,
      scaraGuardHit: false,
      scaraFaultCode: 0,
      visionOnline: true,
      visionFound: false,
      visionDistMm: null,
    });

    // 1.8s 后触发阻塞超时 + 软墙 + 欠压 + RC 接管
    rec.ingestSnapshot({
      nowMs: t0 + 2000,
      matchPhase: 2,
      x: 1,
      y: 1,
      yawDeg: 90,
      battV: 20.9,
      rcMode: 'RC_MANUAL',
      fsmState: 'VISION_ALIGN',
      blockedBy: 'WAIT_ARM_OFFSET',
      scaraFsm: 3,
      scaraGuardHit: true,
      scaraFaultCode: 0,
      visionOnline: true,
      visionFound: false,
      visionDistMm: null,
    });

    // NACK 打点
    rec.recordAck({ seq: 42, status: 1, msg: 'rc_override_active', ok: false }, t0 + 2200);

    const file = rec.stopRecording(t0 + 2500)!;
    const kinds = new Set(file.markers.map((m) => m.kind));
    expect(kinds.has('blocked_timeout')).toBe(true);
    expect(kinds.has('guard_wall')).toBe(true);
    expect(kinds.has('low_batt')).toBe(true);
    expect(kinds.has('rc_override')).toBe(true);
    expect(kinds.has('nack')).toBe(true);

    const report = analyzeMatchBlackbox(file);
    expect(report.failMarkerCount).toBe(3);
    expect(report.warnMarkerCount).toBe(2);
    expect(report.minBattV).toBeCloseTo(20.9, 1);
  });

  it('示范黑匣子导出 JSON 并回读解析后完全一致，且瓶颈分析正常', () => {
    const demo = createDemoMatchBlackbox();
    const raw = JSON.stringify(demo);
    expect(raw.length).toBeLessThan(120_000); // 严控体积，远小于 200KB

    const parsed = parseMatchBlackboxJson(raw);
    expect(parsed.durationMs).toBe(54000);
    expect(parsed.segments.length).toBe(demo.segments.length);
    expect(parsed.markers.length).toBe(demo.markers.length);
    expect(parsed.samples.length).toBe(demo.samples.length);

    const analysis = analyzeMatchBlackbox(parsed);
    expect(analysis.chassisActiveMs).toBeGreaterThan(15000);
    expect(analysis.visionLockMs).toBeGreaterThan(15000);
    expect(analysis.scaraActiveMs).toBeGreaterThan(15000);
    expect(analysis.topBottleneck).not.toBeNull();
    expect(analysis.verdict).toContain('异常打点');

    const hit = findBlackboxSampleAt(parsed.samples, 42400);
    expect(hit).not.toBeNull();
    expect(Math.abs(hit!.tMs - 42400)).toBeLessThanOrEqual(400);
    expect(findBlackboxSampleAt([], 1000)).toBeNull();
  });
});
