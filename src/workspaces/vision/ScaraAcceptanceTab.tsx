import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Crosshair,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { SCARA_21_CFG, solveScara21IK } from '../../core/scaraKinematics';
import {
  computeFrontTrayDocking,
  normalizeDeg360,
  Scara4DofPose,
} from '../../core/scaraMotion';
import { VisionHealthResponse } from '../../core/visionClient';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { useScaraState, useTelemetrySnapshot } from '../../core/telemetryStore';
import { ScaraLiveFrame } from './Scara4DofStageDeck';

interface AcceptanceRecord {
  id: number;
  time: string;
  summary: string;
  ok: boolean;
}

interface ScaraAcceptanceTabProps {
  visionHealth: VisionHealthResponse | null;
  visionOnline: boolean;
  /** 来自左下 4DOF TWIN 的 60fps 实时姿态（驱动右侧正交 YZ 侧视剖面图同步运动） */
  liveFrame?: ScaraLiveFrame | null;
  /** 点击右侧基准工位或视觉偏置时，反向驱动左下 XY 俯视 + 右侧 YZ 侧视双图同步摆臂 */
  onPreviewTarget?: (pose: Scara4DofPose, label: string) => void;
}

const ANCHOR_PRESETS = [
  { id: 'ring2', label: '中环 2', x: 0, y: 245, z: 0, liftServoDeg: 120, trayServoDeg: 0, gripperRatio: 0 },
  { id: 'ring1', label: '左环 1', x: -150, y: 245, z: 0, liftServoDeg: 120, trayServoDeg: 0, gripperRatio: 0 },
  { id: 'ring3', label: '右环 3', x: 150, y: 245, z: 0, liftServoDeg: 120, trayServoDeg: 0, gripperRatio: 0 },
  { id: 'turntable', label: '转盘心', x: 0, y: 278, z: 30, liftServoDeg: 65, trayServoDeg: 0, gripperRatio: 1 },
  { id: 'tray_s1', label: '载台 S1', x: 0, y: 145, z: 40, liftServoDeg: 55, trayServoDeg: 90, gripperRatio: 0 },
  { id: 'fold', label: '折叠位', x: 0, y: 100, z: 90, liftServoDeg: 15, trayServoDeg: 0, gripperRatio: 0.45 },
] as const;

// YZ 侧视剖面图视口映射：横轴 Y ∈ [-25, 395] mm（车体基座 → 转盘远端），纵轴 Z ∈ [-12, 122] mm（地面 → 巡航高空）
const SVG_W = 296;
const SVG_H = 192;
const Y_MIN = -25;
const Y_MAX = 395;
const Z_MIN = -12;
const Z_MAX = 122;

function toSvgYAxis(yMm: number): number {
  return ((yMm - Y_MIN) / (Y_MAX - Y_MIN)) * SVG_W;
}

function toSvgZAxis(zMm: number): number {
  return SVG_H - ((zMm - Z_MIN) / (Z_MAX - Z_MIN)) * SVG_H;
}

const DEFAULT_FALLBACK_POSE: Scara4DofPose = {
  x_mm: 0,
  y_mm: 145,
  z_mm: 90,
  liftServoDeg: 15,
  trayServoDeg: 0,
  gripperRatio: 0.45,
};

/**
 * ④ 2.1 SCARA YZ 侧视剖面 & 视觉→执行验收子页
 * - 与左下 4DOF TWIN（XY 俯视）组成 60fps 双向联动的「正交双投影」：
 *   左侧看五连杆展开与储物盘旋位，右侧看 Z 轴升降、门型越障、载台托杯(0°避让/90°~270°对接)与转盘台阶剖面
 */
export const ScaraAcceptanceTab: React.FC<ScaraAcceptanceTabProps> = ({
  visionHealth,
  visionOnline,
  liveFrame = null,
  onPreviewTarget,
}) => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const telemetry = useTelemetrySnapshot();
  const scara = useScaraState();

  const [anchorId, setAnchorId] = useState<(typeof ANCHOR_PRESETS)[number]['id']>('ring2');
  const [dxMm, setDxMm] = useState(0);
  const [dyMm, setDyMm] = useState(0);
  const [records, setRecords] = useState<AcceptanceRecord[]>([]);

  const anchor = ANCHOR_PRESETS.find((a) => a.id === anchorId) ?? ANCHOR_PRESETS[0];
  const targetX = anchor.x + dxMm;
  const targetY = anchor.y + dyMm;

  // 触发左 XY 俯视 + 右 YZ 侧视双图同步丝滑摆臂
  const pushPreviewToDualViews = (
    nextAnchor: (typeof ANCHOR_PRESETS)[number],
    nextDx: number,
    nextDy: number
  ) => {
    onPreviewTarget?.(
      {
        x_mm: nextAnchor.x + nextDx,
        y_mm: nextAnchor.y + nextDy,
        z_mm: nextAnchor.z,
        liftServoDeg: nextAnchor.liftServoDeg,
        trayServoDeg: nextAnchor.trayServoDeg,
        gripperRatio: nextAnchor.gripperRatio,
      },
      `${nextAnchor.label}${nextDx || nextDy ? ` Δ(${nextDx},${nextDy})` : ''}`
    );
  };

  // 目标落点 IK（用于下发安全拦截）
  const targetIk = useMemo(() => solveScara21IK(targetX, targetY, 0), [targetX, targetY]);

  // 实时 60fps 姿态（来自左下 4DOF 引擎，左右双图严格同源）
  const livePose = liveFrame?.pose ?? DEFAULT_FALLBACK_POSE;
  const liveBranch = liveFrame?.branch ?? 0;
  const liveIk = useMemo(
    () => solveScara21IK(livePose.x_mm, livePose.y_mm, liveBranch),
    [livePose.x_mm, livePose.y_mm, liveBranch]
  );

  // 储物盘正前对接几何（0° 避让无阻挡 vs S1/S2/S3 托杯旋至正前 Y=145, Z=0~40mm）
  const trayDock = useMemo(
    () => computeFrontTrayDocking(livePose.trayServoDeg),
    [livePose.trayServoDeg]
  );
  const trayDegNorm = normalizeDeg360(livePose.trayServoDeg);

  // 托杯物理防碰告警：当有托杯位于正前 (Y=145±24mm) 且末端低探至 Z<35mm（杯体内部而非上方载台 Z=40）时警示
  const trayInterference =
    trayDock.frontPresence > 0.6 &&
    Math.abs(livePose.x_mm) < 35 &&
    Math.abs(livePose.y_mm - 145) < 28 &&
    livePose.z_mm < 32;

  const isAllSafe = liveIk.safe && !trayInterference;
  const statusColor = isAllSafe ? 'var(--success)' : 'var(--danger)';

  const visionTarget = visionOnline ? visionHealth?.target : undefined;
  const hasVisionPhys =
    Boolean(visionTarget?.found) &&
    visionTarget?.phys_x_mm !== null &&
    visionTarget?.phys_x_mm !== undefined &&
    visionTarget?.phys_y_mm !== null &&
    visionTarget?.phys_y_mm !== undefined;

  const appendRecord = (summary: string, ok: boolean) => {
    const time = new Date().toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setRecords((prev) => [{ id: Date.now() + Math.random(), time, summary, ok }, ...prev].slice(0, 8));
  };

  const handleSyncFromVision = () => {
    if (!hasVisionPhys || !visionTarget) return;
    const nx = Number(visionTarget.phys_x_mm!.toFixed(1));
    const ny = Number(visionTarget.phys_y_mm!.toFixed(1));
    setDxMm(nx);
    setDyMm(ny);
    pushPreviewToDualViews(anchor, nx, ny);
    pushToast(
      `已同步视觉物理偏置 (${nx.toFixed(1)}, ${ny.toFixed(1)} mm) 并联动双视图预览`,
      'info'
    );
  };

  const handleSendArmOffset = async (found: boolean) => {
    if (found && !targetIk.safe) {
      pushToast(`拦截下发：目标 (${targetX.toFixed(1)}, ${targetY.toFixed(1)}mm) ${targetIk.reason}`, 'warning');
      appendRecord(`拦截危险偏置 (${dxMm},${dyMm}) · ${targetIk.reason}`, false);
      return;
    }
    try {
      await serial.sendArmOffset(found ? dxMm : 0, found ? dyMm : 0, found);
      appendRecord(
        found
          ? `ARM_OFFSET (${dxMm >= 0 ? '+' : ''}${dxMm}, ${dyMm >= 0 ? '+' : ''}${dyMm}mm) @ ${anchor.label}`
          : 'ARM_OFFSET found=false (唤醒重试)',
        true
      );
    } catch (err: any) {
      appendRecord(`发送失败: ${err?.message ?? err}`, false);
    }
  };

  const handleActionCheck = async (cmd: 'HOME' | 'PICK_TEST' | 'PLACE_TEST', label: string) => {
    try {
      await serial.client.sendFrame('SCARA_ACTION', { cmd });
      appendRecord(`执行验收：${label}`, true);
      pushToast(`已下发验收动作：${label}`, 'info');
    } catch (err: any) {
      appendRecord(`${label} 失败: ${err?.message ?? err}`, false);
      pushToast(`动作下发失败: ${err?.message ?? err}`, 'error');
    }
  };

  // 计算侧视连杆关节投影：基座 (Y=0, Z=96 机架顶梁) → 肘部 Y 投影 → 末端垂直 Z 升降杆 → 夹爪尖端 (livePose.y_mm, livePose.z_mm)
  const beamZ = 102;
  const elbowAvgY = liveIk.elbowL && liveIk.elbowR ? (liveIk.elbowL.y + liveIk.elbowR.y) / 2 : livePose.y_mm * 0.45;
  const eeSvgY = toSvgYAxis(livePose.y_mm);
  const eeSvgZ = toSvgZAxis(livePose.z_mm);
  const beamSvgZ = toSvgZAxis(beamZ);
  const jawHalfSpread = 8 - livePose.gripperRatio * 3.8;

  const liveTrail = liveFrame?.trail ?? [];

  return (
    <div className="space-y-2.5 text-[11px]">
      {/* 2.1 SCARA 正交侧视剖面图（YZ 平面 · 储物盘 Z 轴干涉实时校验） */}
      <div
        className="p-2.5 border-2 space-y-2"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: isAllSafe ? 'var(--border-strong)' : 'var(--danger)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-bold flex items-center gap-1.5 text-[11.5px] min-w-0" style={{ color: 'var(--text-primary)' }}>
            {isAllSafe ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
            )}
            <span className="truncate">2.1 YZ 侧视剖面</span>
          </span>
          <span
            className="px-1.5 py-0.5 text-[10px] font-mono-num font-bold tracking-tight shrink-0"
            style={{
              backgroundColor: isAllSafe ? '#1a1a1a' : 'var(--danger)',
              color: isAllSafe ? '#e6bc5a' : '#fff',
            }}
          >
            {trayInterference
              ? '⚠ 托杯干涉'
              : liveIk.safe
                ? `安全 · μ=${liveIk.muMinDeg.toFixed(0)}°`
                : `⚠ ${liveIk.status}`}
          </span>
        </div>

        {/* 2D SVG YZ 正交侧视剖面图 */}
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-[184px] border-2 block"
          style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}
        >
          {/* 背景 Y / Z 坐标网格 */}
          {[0, 100, 150, 245, 300, 378].map((gy) => (
            <line
              key={`ygrid-${gy}`}
              x1={toSvgYAxis(gy)}
              y1={0}
              x2={toSvgYAxis(gy)}
              y2={toSvgZAxis(0)}
              stroke={gy === 150 ? 'rgba(242, 232, 213, 0.36)' : 'rgba(242, 232, 213, 0.08)'}
              strokeDasharray={gy === 150 ? '4 3' : undefined}
              strokeWidth={gy === 150 ? 1.2 : 1}
            />
          ))}
          {[20, 30, 40, 90].map((gz) => (
            <line
              key={`zgrid-${gz}`}
              x1={toSvgYAxis(0)}
              y1={toSvgZAxis(gz)}
              x2={SVG_W}
              y2={toSvgZAxis(gz)}
              stroke={gz === 90 ? 'rgba(230, 188, 90, 0.28)' : 'rgba(242, 232, 213, 0.09)'}
              strokeDasharray={gz === 90 ? '3 3' : '2 3'}
              strokeWidth={1}
            />
          ))}

          {/* 左侧 Z 轴高度刻度 (mm) */}
          {[0, 40, 90].map((gz) => (
            <text
              key={`zlbl-${gz}`}
              x={3}
              y={toSvgZAxis(gz) + 2.5}
              fill="rgba(242, 232, 213, 0.50)"
              fontSize={7.5}
              fontFamily="monospace"
            >
              Z{gz}
            </text>
          ))}

          {/* 巡航安全高空标注 */}
          <text
            x={SVG_W - 4}
            y={toSvgZAxis(90) - 3}
            textAnchor="end"
            fill="rgba(230, 188, 90, 0.72)"
            fontSize={7.2}
            fontFamily="sans-serif"
          >
            巡航安全线 Z=90 (15°)
          </text>

          {/* 车体前缘 Y=150 标注 */}
          <text
            x={toSvgYAxis(150) - 3}
            y={11}
            textAnchor="end"
            fill="rgba(242, 232, 213, 0.52)"
            fontSize={7.2}
            fontFamily="sans-serif"
          >
            车体前缘 Y150
          </text>

          {/* 地面基准面 Z=0 */}
          <rect
            x={0}
            y={toSvgZAxis(0)}
            width={SVG_W}
            height={SVG_H - toSvgZAxis(0)}
            fill="rgba(242, 232, 213, 0.08)"
          />
          <line
            x1={0}
            y1={toSvgZAxis(0)}
            x2={SVG_W}
            y2={toSvgZAxis(0)}
            stroke="#f5ebd6"
            strokeOpacity={0.55}
            strokeWidth={1.5}
          />

          {/* 原料转盘台面轮廓 (Y = 178 ~ 378mm, Z = 0 ~ 30mm) */}
          <rect
            x={toSvgYAxis(SCARA_21_CFG.turntable.cy - SCARA_21_CFG.turntable.r)}
            y={toSvgZAxis(30)}
            width={
              toSvgYAxis(SCARA_21_CFG.turntable.cy + SCARA_21_CFG.turntable.r) -
              toSvgYAxis(SCARA_21_CFG.turntable.cy - SCARA_21_CFG.turntable.r)
            }
            height={toSvgZAxis(0) - toSvgZAxis(30)}
            fill="rgba(204, 0, 0, 0.14)"
            stroke="rgba(255, 92, 92, 0.72)"
            strokeDasharray="3 2"
            strokeWidth={1.2}
          />
          <text
            x={toSvgYAxis(SCARA_21_CFG.turntable.cy)}
            y={toSvgZAxis(15) + 3}
            textAnchor="middle"
            fill="rgba(255, 138, 138, 0.92)"
            fontSize={7.8}
            fontWeight="bold"
            fontFamily="sans-serif"
          >
            原料转盘 Z=30
          </text>

          {/* 地面圆环落点标尺 (Y = 245, Z = 0) & 二层参考 (Z = 20) */}
          <line
            x1={toSvgYAxis(233)}
            y1={toSvgZAxis(0)}
            x2={toSvgYAxis(257)}
            y2={toSvgZAxis(0)}
            stroke="#ffd166"
            strokeWidth={3}
          />
          <text
            x={toSvgYAxis(245)}
            y={SVG_H - 3}
            textAnchor="middle"
            fill="#ffd166"
            fontSize={7.5}
            fontWeight="bold"
            fontFamily="monospace"
          >
            环Y245
          </text>

          {/* 载台储物盘托杯剖面 (Y = 145mm, Z = 0 ~ 40mm)：随 trayServoDeg 平滑旋入/旋出 */}
          {(() => {
            const cupX = toSvgYAxis(145) - 13;
            const cupY = toSvgZAxis(40);
            const cupW = 26;
            const cupH = toSvgZAxis(0) - toSvgZAxis(40);
            if (trayDock.frontPresence > 0.15) {
              return (
                <g opacity={0.25 + trayDock.frontPresence * 0.75}>
                  <rect
                    x={cupX}
                    y={cupY}
                    width={cupW}
                    height={cupH}
                    fill={trayInterference ? 'rgba(255, 59, 48, 0.35)' : 'rgba(230, 188, 90, 0.22)'}
                    stroke={trayInterference ? '#ff3b30' : '#e6bc5a'}
                    strokeWidth={trayDock.dockedSlot > 0 ? 1.8 : 1.2}
                  />
                  {/* 托杯 U 型槽口 */}
                  <line x1={cupX} y1={cupY} x2={cupX + cupW} y2={cupY} stroke="#141414" strokeWidth={2.4} />
                  <text
                    x={toSvgYAxis(145)}
                    y={toSvgZAxis(20) + 3}
                    textAnchor="middle"
                    fill={trayInterference ? '#ffd166' : '#f5ebd6'}
                    fontSize={8}
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    S{trayDock.nearestSlot}
                  </text>
                  <text
                    x={toSvgYAxis(145)}
                    y={SVG_H - 3}
                    textAnchor="middle"
                    fill="#e6bc5a"
                    fontSize={7.2}
                    fontFamily="monospace"
                  >
                    载台145
                  </text>
                </g>
              );
            }
            return (
              <g>
                <rect
                  x={cupX}
                  y={cupY}
                  width={cupW}
                  height={cupH}
                  fill="none"
                  stroke="rgba(242, 232, 213, 0.28)"
                  strokeDasharray="2 2"
                  strokeWidth={1}
                />
                <text
                  x={toSvgYAxis(145)}
                  y={toSvgZAxis(22) + 3}
                  textAnchor="middle"
                  fill="rgba(242, 232, 213, 0.50)"
                  fontSize={7}
                  fontFamily="sans-serif"
                >
                  0°避让
                </text>
                <text
                  x={toSvgYAxis(145)}
                  y={SVG_H - 3}
                  textAnchor="middle"
                  fill="rgba(242, 232, 213, 0.45)"
                  fontSize={7.2}
                  fontFamily="monospace"
                >
                  Y145
                </text>
              </g>
            );
          })()}

          {/* SCARA 车体基座立柱 (Y = 0) */}
          <rect
            x={toSvgYAxis(0) - 5}
            y={beamSvgZ - 4}
            width={10}
            height={toSvgZAxis(0) - (beamSvgZ - 4)}
            fill="#242424"
            stroke="#f5ebd6"
            strokeWidth={1.4}
          />
          <text
            x={toSvgYAxis(0)}
            y={SVG_H - 3}
            textAnchor="middle"
            fill="#f5ebd6"
            fontSize={7.2}
            fontWeight="bold"
            fontFamily="monospace"
          >
            M1/2
          </text>

          {/* 门型 Y-Z 实时运动轨迹弧线 */}
          {liveTrail.length >= 2 && (
            <polyline
              fill="none"
              stroke="#ffd166"
              strokeOpacity={0.85}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={liveTrail
                .map((p) => `${toSvgYAxis(p.y).toFixed(1)},${toSvgZAxis(p.z).toFixed(1)}`)
                .join(' ')}
            />
          )}

          {/* 五连杆水平臂 YZ 投影（基座 → 肘部 → 末端滑座） */}
          <line
            x1={toSvgYAxis(0)}
            y1={beamSvgZ}
            x2={toSvgYAxis(elbowAvgY)}
            y2={beamSvgZ}
            stroke={isAllSafe ? '#e6bc5a' : '#ff3b30'}
            strokeWidth={3.6}
            strokeLinecap="round"
          />
          <line
            x1={toSvgYAxis(elbowAvgY)}
            y1={beamSvgZ}
            x2={eeSvgY}
            y2={beamSvgZ}
            stroke={isAllSafe ? '#f5ebd6' : '#ff6b6b'}
            strokeWidth={2.6}
            strokeLinecap="round"
          />
          <rect
            x={toSvgYAxis(elbowAvgY) - 3.5}
            y={beamSvgZ - 3.5}
            width={7}
            height={7}
            fill="#e02424"
            stroke="#f5ebd6"
            strokeWidth={1.2}
          />

          {/* Z 轴垂直升降杆 + 实时动态开合机械钳口 */}
          <line
            x1={eeSvgY}
            y1={beamSvgZ}
            x2={eeSvgY}
            y2={eeSvgZ}
            stroke="#f5ebd6"
            strokeWidth={2.4}
          />
          <rect
            x={eeSvgY - 4.5}
            y={beamSvgZ - 4}
            width={9}
            height={8}
            fill="#141414"
            stroke="#e6bc5a"
            strokeWidth={1.4}
          />
          {/* 机械钳口：横梁 + 左/右爪指（间距随 gripperRatio 收缩/张开） */}
          <line
            x1={eeSvgY - jawHalfSpread}
            y1={eeSvgZ - 6}
            x2={eeSvgY + jawHalfSpread}
            y2={eeSvgZ - 6}
            stroke="#ffd166"
            strokeWidth={2}
          />
          <line
            x1={eeSvgY - jawHalfSpread}
            y1={eeSvgZ - 6}
            x2={eeSvgY - jawHalfSpread}
            y2={eeSvgZ}
            stroke={livePose.gripperRatio > 0.72 ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />
          <line
            x1={eeSvgY + jawHalfSpread}
            y1={eeSvgZ - 6}
            x2={eeSvgY + jawHalfSpread}
            y2={eeSvgZ}
            stroke={livePose.gripperRatio > 0.72 ? '#ff4d4f' : '#ffd166'}
            strokeWidth={2.2}
          />
          <circle
            cx={eeSvgY}
            cy={eeSvgZ}
            r={3.2}
            fill={livePose.gripperRatio > 0.72 ? '#cc0000' : '#ffd166'}
            stroke="#141414"
            strokeWidth={1.2}
          />
        </svg>

        {/* 紧凑单行图例 + 同步来源 */}
        <div
          className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-1 text-[9.5px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
            同步：{liveFrame?.label ?? '待命'} · 盘 {Math.round(trayDegNorm)}°
          </span>
          <span className="font-mono-num shrink-0" style={{ color: trayDock.dockedSlot > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}>
            {trayDock.dockedSlot > 0 ? `S${trayDock.dockedSlot} 对接中` : '正前无阻挡'}
          </span>
        </div>

        {/* 量化诊断行（60fps 随双视图实时刷新） */}
        <div className="grid grid-cols-3 gap-1.5 font-mono-num text-[10px]">
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>实时 XYZ (mm)</div>
            <div className="font-bold whitespace-nowrap">
              {Math.round(livePose.x_mm)},{Math.round(livePose.y_mm)},{Math.round(livePose.z_mm)}
            </div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>关节 L / R</div>
            <div className="font-bold">
              {liveIk.reachable ? `${liveIk.thetaLDeg.toFixed(0)}°/${liveIk.thetaRDeg.toFixed(0)}°` : '--'}
            </div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>连杆净空</div>
            <div className="font-bold" style={{ color: statusColor }}>
              {liveIk.reachable ? `${liveIk.minClearanceMm.toFixed(1)} mm` : '超界'}
            </div>
          </div>
        </div>
        {!liveIk.safe && (
          <div className="text-[10px] font-semibold" style={{ color: 'var(--danger)' }}>
            ⚠ {liveIk.reason}
          </div>
        )}
        {trayInterference && (
          <div className="text-[10px] font-semibold" style={{ color: 'var(--danger)' }}>
            ⚠ 末端低位进入 S{trayDock.nearestSlot} 托杯区（Z={Math.round(livePose.z_mm)}mm &lt; 32mm），请先归 0° 避让或抬升至 Z=40mm 以上
          </div>
        )}
      </div>

      {/* 基准工位 + 视觉偏置转发（点选工位或修改 dX/dY 双向联动左 XY 俯视 + 右 YZ 侧视） */}
      <div
        className="p-2.5 border-2 space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            基准位 + 视觉偏置 (ARM_OFFSET)
          </span>
          {hasVisionPhys && (
            <button
              type="button"
              onClick={handleSyncFromVision}
              className="wb-btn !py-0.5 !px-1.5 text-[10px]"
              style={{ color: 'var(--cyan)' }}
            >
              <Crosshair className="w-3 h-3" />
              <span>填入视觉实测</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {ANCHOR_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setAnchorId(p.id);
                pushPreviewToDualViews(p, dxMm, dyMm);
              }}
              className={`wb-btn !py-0.5 !px-2 text-[10px] ${anchorId === p.id ? 'wb-btn-active' : ''}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono-num">
          <div>
            <label className="wb-label">视觉偏置 dX (mm)</label>
            <input
              type="number"
              step={1}
              value={dxMm}
              onChange={(e) => {
                const v = Number(e.target.value) || 0;
                setDxMm(v);
                pushPreviewToDualViews(anchor, v, dyMm);
              }}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">视觉偏置 dY (mm)</label>
            <input
              type="number"
              step={1}
              value={dyMm}
              onChange={(e) => {
                const v = Number(e.target.value) || 0;
                setDyMm(v);
                pushPreviewToDualViews(anchor, dxMm, v);
              }}
              className="wb-input font-mono-num"
            />
          </div>
        </div>

        {!serial.isConnected ? (
          <button type="button" onClick={serial.connectLocalMock} className="wb-btn wb-btn-cyan w-full text-[11px]">
            <Cpu className="w-3.5 h-3.5" />
            <span>未连 H7 · 点此启动离线虚拟车验收</span>
          </button>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => handleSendArmOffset(true)}
                className="wb-btn wb-btn-primary col-span-2 text-[11px]"
              >
                <Send className="w-3 h-3" />
                <span>下发偏置验收</span>
              </button>
              <button
                type="button"
                onClick={() => handleSendArmOffset(false)}
                className="wb-btn text-[11px]"
                title="通知 H7 目标未检出，立即重试识图"
              >
                未找到
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              <button type="button" onClick={() => handleActionCheck('HOME', '回零 HOME')} className="wb-btn !py-1 text-[10px]">
                回零
              </button>
              <button type="button" onClick={() => handleActionCheck('PICK_TEST', '夹取测试')} className="wb-btn !py-1 text-[10px]">
                夹取验收
              </button>
              <button type="button" onClick={() => handleActionCheck('PLACE_TEST', '放置测试')} className="wb-btn !py-1 text-[10px]">
                放置验收
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 执行状态回显 + 验收流水 */}
      <div
        className="p-2.5 border-2 space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            <Crosshair className="w-3 h-3" style={{ color: 'var(--cyan)' }} />
            <span>执行验收流水</span>
          </span>
          <div className="flex items-center gap-2 font-mono-num">
            <span style={{ color: 'var(--text-muted)' }}>
              抓 {telemetry.picked} · 放 {telemetry.placed}
              {scara ? ` · ${scara.gripperOpen ? '爪开' : '爪闭'}` : ''}
            </span>
            {records.length > 0 && (
              <button type="button" onClick={() => setRecords([])} title="清空验收流水">
                <Trash2 className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
              </button>
            )}
          </div>
        </div>

        {records.length === 0 ? (
          <div className="text-[10px] py-1" style={{ color: 'var(--text-muted)' }}>
            暂无验收记录；底层电机 MIT 调参/2EC 写零点请使用独立实验室工装 `Tools/scara_sim/scara_visualizer.html`。
          </div>
        ) : (
          <div className="space-y-1 max-h-28 overflow-y-auto font-mono-num text-[10px]">
            {records.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-1.5 px-1.5 py-0.5 border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <CheckCircle2
                  className="w-3 h-3 shrink-0"
                  style={{ color: r.ok ? 'var(--success)' : 'var(--danger)' }}
                />
                <span style={{ color: 'var(--text-muted)' }}>{r.time}</span>
                <span className="truncate" style={{ color: r.ok ? 'var(--text-primary)' : 'var(--danger)' }}>
                  {r.summary}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
