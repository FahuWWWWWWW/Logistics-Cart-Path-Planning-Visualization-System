import { describe, expect, it } from 'vitest';
import { getStationPositions } from '../src/core/constants';
import { planTopologySegment } from '../src/core/topology';
import { planAStarSegment } from '../src/core/astar';
import { buildSegmentTrajectory } from '../src/core/trajectory';
import { checkSegmentCollision, evaluatePoseClearance } from '../src/core/collision';
import { generatePresetRouteHeader } from '../src/core/exporter';
import { buildStationCalibrationPreview } from '../src/core/blackboxCalibration';
import {
  createBuiltinRouteGroups,
  hasLegacyOuterCornerCache,
  migrateGroupToLatestBaseline,
} from '../src/core/routeGroupBuilder';
import { parseTaskCode } from '../src/utils/taskCode';
import { BlackboxReport, RouteSegmentConfig } from '../src/types';

function makeSegment(overrides: Partial<RouteSegmentConfig> = {}): RouteSegmentConfig {
  const stations = getStationPositions(5, undefined, 24);
  const topo = planTopologySegment('parking1', 'qrcode', stations, new Set());
  return {
    id: 'seg-1',
    name: '启停区1 → 二维码区',
    fromStation: 'parking1',
    toStation: 'qrcode',
    waypoints: topo.waypoints,
    goalYawDeg: 180,
    cornerRadiusM: 0.16,
    maxVelMps: 0.88,
    dwellMs: 800,
    action: 'ACT_SCAN_QR',
    manualEdited: false,
    ...overrides,
  };
}

describe('核心算法回归护栏（任务码 / 拓扑与A* / 物理轨迹 / SAT碰撞 / .h导出 / 黑匣子补偿）', () => {
  it('2027 任务码校验：组1/3颜色1..6互不重复，组2/4位号严格为1..3全排列', () => {
    const ok = parseTaskCode('156+123+516+231');
    expect(ok.valid).toBe(true);
    expect(ok.batch1.colorIds).toEqual([1, 5, 6]);
    expect(ok.batch1.positions).toEqual([1, 2, 3]);
    expect(ok.batch2.colorIds).toEqual([5, 1, 6]);
    expect(ok.batch2.positions).toEqual([2, 3, 1]);

    expect(parseTaskCode('123+456').valid).toBe(false);
    expect(parseTaskCode('127+123+456+321').valid).toBe(false); // 组1含7
    expect(parseTaskCode('112+123+456+321').valid).toBe(false); // 组1重复
    expect(parseTaskCode('012+123+456+321').valid).toBe(false); // 组1含0
    expect(parseTaskCode('134+341+256+652').valid).toBe(false); // 组2/4位号含4/5/6必须拦截
    expect(parseTaskCode('156+122+516+231').valid).toBe(false); // 组2位号重复必须拦截
  });

  it('拓扑规划与栅格 A* 在无障碍场地均可连通规划', () => {
    const stations = getStationPositions(5, undefined, 24);
    const topo = planTopologySegment('parking1', 'material', stations, new Set());
    expect(topo.reachable).toBe(true);
    expect(topo.waypoints.length).toBeGreaterThanOrEqual(2);

    const astar = planAStarSegment(stations.parking1, stations.roughProcess, []);
    expect(astar.reachable).toBe(true);
    expect(astar.waypoints.length).toBeGreaterThanOrEqual(2);
  });

  it('标准启停区1 → 二维码区物理轨迹有效且 SAT 旋转碰撞零碰擦', () => {
    const seg = makeSegment();
    const traj = buildSegmentTrajectory(seg, 180, []);
    expect(traj.valid).toBe(true);
    expect(traj.samples.length).toBeGreaterThan(10);
    expect(traj.totalLengthM).toBeGreaterThan(0.5);

    const col = checkSegmentCollision(traj, []);
    expect(col.isSafe).toBe(true);
    expect(col.minClearanceMm).toBeGreaterThanOrEqual(0);

    // 紧贴墙外/撞墙位姿必须被 SAT 检出负净空
    const badPose = evaluatePoseClearance(0.05, 0.05, 0, []);
    expect(badPose.clearanceMm).toBeLessThan(0);
  });

  it('离线导出 chassis_preset_route.h 保持固件兼容结构与发车位姿偏置', () => {
    const seg = makeSegment();
    const header = generatePresetRouteHeader({
      routeName: 'P1 STD Test',
      startParking: 'parking1',
      qrBoardYGrid: 5,
      materialYGrid: 24,
      startPoseOffset: { dxMm: 10, dyMm: -5, dyawDeg: 0 },
      blockedEdges: [],
      narrowCorridorPenalty: 1.15,
      segments: [seg],
    });
    expect(header).toContain('#ifndef CHASSIS_PRESET_ROUTE_H');
    expect(header).toContain('g_preset_route');
    expect(header).toContain('2.260f'); // 2.250 + 0.010
    expect(header).toContain('0.145f'); // 0.150 - 0.005
    expect(header).toContain('ACT_SCAN_QR');
    expect(header).toContain('#endif');
  });

  it('黑匣子 + 尺子双源反向补偿遵循符号契约且受 ±50mm 限幅保护', () => {
    const seg = makeSegment({ toStation: 'qrcode' });
    const bb: BlackboxReport = {
      valid: true,
      lap: 1,
      grp: 0,
      grpName: 'P1 STD',
      flash: false,
      locked: false,
      done: 1,
      planned: 1,
      finished: true,
      runMs: 2000,
      wallMs: 2800,
      receivedAtMs: Date.now(),
      segs: [
        {
          segIdx: 1, // 1-based 对应 segments[0]
          pathLenMm: 1050,
          runMs: 2000,
          gateMs: 0,
          alignMs: 100,
          pivotMs: 0,
          odomXMm: 1210,
          odomYMm: 240,
          odomYawDeg: 180,
          errXMm: 10, // 实际偏右 +10mm -> 应反向补 -10mm
          errYMm: -8, // 实际偏下 -8mm -> 应反向补 +8mm
          yawErrDeg: 0.2,
          maxCteMm: 9,
          battMv: 24100,
          hwtOk: true,
        },
      ],
    };

    const preview = buildStationCalibrationPreview({
      blackbox: bb,
      segments: [seg],
      currentOffsets: { qrcode: { dxMm: 0, dyMm: 0 } },
      useBlackboxResidual: true,
      blackboxGain: 1.0,
      rulerMeasurements: { qrcode: { dxMm: 5, dyMm: 0 } }, // 尺子多偏右 5mm -> 再补 -5mm
    });

    const qr = preview.find((p) => p.stationId === 'qrcode')!;
    expect(qr.bbDelta).toEqual({ dxMm: -10, dyMm: 8 });
    expect(qr.rulerDelta).toEqual({ dxMm: -5, dyMm: 0 });
    expect(qr.proposed).toEqual({ dxMm: -15, dyMm: 8 });
    expect(qr.clamped).toBe(false);

    // 超出 ±50mm 时必须钳位
    const clamped = buildStationCalibrationPreview({
      blackbox: bb,
      segments: [seg],
      currentOffsets: { qrcode: { dxMm: -45, dyMm: 0 } },
      useBlackboxResidual: true,
      blackboxGain: 1.0,
      rulerMeasurements: { qrcode: { dxMm: 20, dyMm: 0 } },
    }).find((p) => p.stationId === 'qrcode')!;
    expect(clamped.proposed.dxMm).toBe(-50);
    expect(clamped.clamped).toBe(true);
  });

  it('旧版 localStorage A/C 外角缓存检测与一键迁移至 A(0.290,2.110)/C(2.110,2.110) + R=0.20m', () => {
    const fresh = createBuiltinRouteGroups()[0];
    expect(hasLegacyOuterCornerCache(fresh)).toBe(false);

    // 模拟旧版 schemaVersion=5 缓存：S4 (粗加工->暂存) 经过旧 A(0.320, 2.080) 且圆角仍为 0.16m
    const legacyGroup = {
      ...fresh,
      segments: fresh.segments.map((s, idx) =>
        idx === 3
          ? {
              ...s,
              cornerRadiusM: 0.16,
              waypoints: s.waypoints.map((w) =>
                Math.hypot(w.x - 0.29, w.y - 2.11) < 0.02 ? { x: 0.32, y: 2.08 } : w
              ),
            }
          : s
      ),
    };
    expect(hasLegacyOuterCornerCache(legacyGroup)).toBe(true);

    const migrated = migrateGroupToLatestBaseline(legacyGroup);
    expect(hasLegacyOuterCornerCache(migrated)).toBe(false);
    expect(migrated.segments[3].cornerRadiusM).toBeCloseTo(0.2, 3);
    expect(migrated.segments[3].waypoints.some((w) => Math.hypot(w.x - 0.29, w.y - 2.11) < 0.005)).toBe(true);
  });

  it('Run 19 封板自动迁移：旧缓存 (narrow=1.15, Vmax=0.88, 旧DEF/B坐标) 升至 schema v8 后 0 碰撞且 D→B 不误切窄道 E', () => {
    const fresh = createBuiltinRouteGroups()[0];
    const legacyV7 = {
      ...fresh,
      narrowCorridorPenalty: 1.15,
      segments: fresh.segments.map((s) => ({
        ...s,
        maxVelMps: 0.88,
        waypoints: s.waypoints.map((w) =>
          Math.abs(w.y - 1.16) < 0.01 ? { ...w, y: 1.2 } : w
        ),
      })),
    };
    expect(hasLegacyOuterCornerCache(legacyV7)).toBe(true);

    const migrated = migrateGroupToLatestBaseline(legacyV7);
    expect(migrated.narrowCorridorPenalty).toBeCloseTo(1.22, 3);
    expect(migrated.segments.every((s) => Math.abs(s.maxVelMps - 1.35) < 0.005)).toBe(true);
    expect(hasLegacyOuterCornerCache(migrated)).toBe(false);
    // S4 (粗加工 D -> 暂存 B) 必须走外环 D->A->B，不误切中央窄道 E
    const seg4 = migrated.segments[3];
    expect(seg4.topoNodes).toContain('A');
    expect(seg4.topoNodes).not.toContain('E');
  });

  it('全部内置路线组（含 P1 STD / P2 STD / P1 MAX / 绕障组）全 8 段 0 碰撞（消除 P2 返航擦粗加工区）', () => {
    const groups = createBuiltinRouteGroups();
    expect(groups.length).toBeGreaterThanOrEqual(4);
    for (const g of groups) {
      let prevYaw = g.startParking === 'parking2' ? 180 : 180;
      for (const seg of g.segments) {
        const traj = buildSegmentTrajectory(seg, prevYaw, g.obstacles);
        const col = checkSegmentCollision(traj, g.obstacles);
        expect(col.isSafe, `${g.name} SEG${seg.index + 1} (${seg.name}) 碰擦 ${col.worstSample?.blockerName}`).toBe(true);
        prevYaw = seg.goalYawDeg;
      }
    }
  });
});
