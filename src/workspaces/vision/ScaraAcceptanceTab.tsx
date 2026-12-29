import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { cubicEaseInOut, lerp } from '../../core/scaraMotion';
import { VisionHealthResponse } from '../../core/visionClient';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { useScaraState, useTelemetrySnapshot } from '../../core/telemetryStore';

interface AcceptanceRecord {
  id: number;
  time: string;
  summary: string;
  ok: boolean;
}

interface ScaraAcceptanceTabProps {
  visionHealth: VisionHealthResponse | null;
  visionOnline: boolean;
}

const ANCHOR_PRESETS = [
  { id: 'ring2', label: '中环 2', x: 0, y: 245 },
  { id: 'ring1', label: '左环 1', x: -150, y: 245 },
  { id: 'ring3', label: '右环 3', x: 150, y: 245 },
  { id: 'turntable', label: '转盘心', x: 0, y: 278 },
  { id: 'fold', label: '折叠位', x: 0, y: 100 },
] as const;

// SVG 视口坐标映射：X ∈ [-240, 240] mm, Y ∈ [-190, 420] mm（Y 向上为正）
const SVG_W = 280;
const SVG_H = 220;
const X_MIN = -240;
const X_MAX = 240;
const Y_MIN = -140;
const Y_MAX = 415;

function toSvgX(xMm: number): number {
  return ((xMm - X_MIN) / (X_MAX - X_MIN)) * SVG_W;
}

function toSvgY(yMm: number): number {
  return SVG_H - ((yMm - Y_MIN) / (Y_MAX - Y_MIN)) * SVG_H;
}

/**
 * ④ 2.1 SCARA 末端可达性图 & 视觉→执行验收子页
 * 职责严格聚焦赛场验收：核验落点是否在 2.1 工作空间内、转发视觉偏置 ARM_OFFSET、查看执行结果流水
 * （电机 MIT PID / 2EC 写零点保留在独立 Tools/scara_sim 实验室工装，避免赛场误触）
 */
export const ScaraAcceptanceTab: React.FC<ScaraAcceptanceTabProps> = ({
  visionHealth,
  visionOnline,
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

  // 60fps 平滑摆臂动画状态（切换基准工位或填入视觉偏置时，从当前臂位丝滑摆动至目标落点）
  const [animXY, setAnimXY] = useState<{ x: number; y: number }>({ x: targetX, y: targetY });
  const [movingTrail, setMovingTrail] = useState<Array<{ x: number; y: number }>>([]);
  const animXYRef = useRef<{ x: number; y: number }>(animXY);
  animXYRef.current = animXY;
  const firstMountRef = useRef(true);

  useEffect(() => {
    if (firstMountRef.current) {
      firstMountRef.current = false;
      animXYRef.current = { x: targetX, y: targetY };
      setAnimXY({ x: targetX, y: targetY });
      return;
    }
    const from = { ...animXYRef.current };
    const dist = Math.hypot(targetX - from.x, targetY - from.y);
    if (dist < 0.5) {
      animXYRef.current = { x: targetX, y: targetY };
      setAnimXY({ x: targetX, y: targetY });
      setMovingTrail([]);
      return;
    }

    const durationMs = Math.max(220, Math.min(460, 180 + dist * 1.1));
    const t0 = performance.now();
    let rafId = 0;
    let cancelled = false;
    const pts: Array<{ x: number; y: number }> = [from];

    const stepFrame = (now: number) => {
      if (cancelled) return;
      const u = Math.min(1, (now - t0) / durationMs);
      const e = cubicEaseInOut(u);
      const nx = lerp(from.x, targetX, e);
      const ny = lerp(from.y, targetY, e);
      animXYRef.current = { x: nx, y: ny };
      setAnimXY({ x: nx, y: ny });

      const last = pts[pts.length - 1];
      if (!last || Math.hypot(nx - last.x, ny - last.y) >= 4) {
        pts.push({ x: nx, y: ny });
        if (pts.length > 20) pts.shift();
        setMovingTrail([...pts]);
      }

      if (u < 1) {
        rafId = window.requestAnimationFrame(stepFrame);
      } else {
        animXYRef.current = { x: targetX, y: targetY };
        setAnimXY({ x: targetX, y: targetY });
        setMovingTrail([]);
      }
    };

    rafId = window.requestAnimationFrame(stepFrame);
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [targetX, targetY]);

  // 最终落点安全校验（用于按钮拦截），以及当前动画帧实时五连杆 IK（用于平滑渲染）
  const ik = useMemo(() => solveScara21IK(targetX, targetY, 0), [targetX, targetY]);
  const liveIk = useMemo(() => solveScara21IK(animXY.x, animXY.y, 0), [animXY.x, animXY.y]);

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
    setDxMm(Number(visionTarget.phys_x_mm!.toFixed(1)));
    setDyMm(Number(visionTarget.phys_y_mm!.toFixed(1)));
    pushToast(
      `已同步视觉物理偏置 (${visionTarget.phys_x_mm!.toFixed(1)}, ${visionTarget.phys_y_mm!.toFixed(1)} mm)`,
      'info'
    );
  };

  const handleSendArmOffset = async (found: boolean) => {
    if (found && !ik.safe) {
      pushToast(`拦截下发：目标 (${targetX.toFixed(1)}, ${targetY.toFixed(1)}mm) ${ik.reason}`, 'warning');
      appendRecord(`拦截危险偏置 (${dxMm},${dyMm}) · ${ik.reason}`, false);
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

  const statusColor = ik.safe ? 'var(--success)' : 'var(--danger)';

  return (
    <div className="space-y-2.5 text-[11px]">
      {/* 2.1 SCARA 2D 末端可达性图 */}
      <div
        className="p-2.5 border-2 space-y-2"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: ik.safe ? 'var(--border-strong)' : 'var(--danger)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-bold flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--text-primary)' }}>
            {ik.safe ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
            )}
            <span>2.1 末端可达性图</span>
          </span>
          <span
            className="px-1.5 py-0.5 text-[10px] font-mono-num font-bold tracking-tight"
            style={{
              backgroundColor: ik.safe ? '#1a1a1a' : 'var(--danger)',
              color: ik.safe ? '#e6bc5a' : '#fff',
            }}
          >
            {ik.safe ? `安全 · μ=${ik.muMinDeg.toFixed(0)}°` : `⚠ ${ik.status}`}
          </span>
        </div>

        {/* 2D SVG 五连杆 + 三环 + 转盘 + 300检具框高清蓝图 */}
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-[204px] border-2 block"
          style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}
        >
          {/* 背景坐标网格 + 中轴线 */}
          {[-200, -100, 0, 100, 200].map((gx) => (
            <line
              key={`gx-${gx}`}
              x1={toSvgX(gx)}
              y1={0}
              x2={toSvgX(gx)}
              y2={SVG_H}
              stroke={gx === 0 ? 'rgba(242, 232, 213, 0.20)' : 'rgba(242, 232, 213, 0.08)'}
              strokeDasharray={gx === 0 ? '3 3' : undefined}
              strokeWidth={1}
            />
          ))}
          {[0, 100, 200, 300, 400].map((gy) => (
            <line
              key={`gy-${gy}`}
              x1={0}
              y1={toSvgY(gy)}
              x2={SVG_W}
              y2={toSvgY(gy)}
              stroke="rgba(242, 232, 213, 0.08)"
              strokeWidth={1}
            />
          ))}

          {/* 左侧 Y 轴刻度（mm） */}
          {[0, 150, 300].map((gy) => (
            <text
              key={`yl-${gy}`}
              x={4}
              y={toSvgY(gy) - 2}
              fill="rgba(242, 232, 213, 0.42)"
              fontSize={7.5}
              fontFamily="monospace"
            >
              {gy}
            </text>
          ))}

          {/* 300×300 车体检具框 */}
          <rect
            x={toSvgX(SCARA_21_CFG.cage.xMin)}
            y={toSvgY(SCARA_21_CFG.cage.yMax)}
            width={toSvgX(SCARA_21_CFG.cage.xMax) - toSvgX(SCARA_21_CFG.cage.xMin)}
            height={toSvgY(SCARA_21_CFG.cage.yMin) - toSvgY(SCARA_21_CFG.cage.yMax)}
            fill="rgba(242, 232, 213, 0.04)"
            stroke="rgba(242, 232, 213, 0.42)"
            strokeDasharray="4 3"
            strokeWidth={1.2}
          />
          <text
            x={toSvgX(SCARA_21_CFG.cage.xMax) - 4}
            y={toSvgY(SCARA_21_CFG.cage.yMax) + 10}
            textAnchor="end"
            fill="rgba(242, 232, 213, 0.50)"
            fontSize={7.5}
            fontFamily="sans-serif"
          >
            300×300 检具
          </text>

          {/* Ø200 转盘参考圆 */}
          <circle
            cx={toSvgX(SCARA_21_CFG.turntable.cx)}
            cy={toSvgY(SCARA_21_CFG.turntable.cy)}
            r={(SCARA_21_CFG.turntable.r / (X_MAX - X_MIN)) * SVG_W}
            fill="rgba(204, 0, 0, 0.10)"
            stroke="rgba(255, 82, 82, 0.72)"
            strokeDasharray="3 3"
            strokeWidth={1.3}
          />
          <text
            x={toSvgX(SCARA_21_CFG.turntable.cx)}
            y={toSvgY(SCARA_21_CFG.turntable.cy + SCARA_21_CFG.turntable.r) - 4}
            textAnchor="middle"
            fill="rgba(255, 118, 118, 0.90)"
            fontSize={8}
            fontWeight="bold"
            fontFamily="sans-serif"
          >
            转盘 Ø200
          </text>

          {/* 三环参考位 (R1 / R2 / R3)：编号置于外侧正上方，避免被末端靶心遮挡 */}
          {SCARA_21_CFG.rings.map((ring) => {
            const isTargetRing = Math.hypot(targetX - ring.x, targetY - ring.y) < 18;
            return (
              <g key={ring.id}>
                <circle
                  cx={toSvgX(ring.x)}
                  cy={toSvgY(ring.y)}
                  r={11.5}
                  fill={isTargetRing ? 'rgba(230, 188, 90, 0.16)' : 'rgba(20, 20, 20, 0.65)'}
                  stroke={isTargetRing ? '#ffd166' : '#d4a843'}
                  strokeWidth={isTargetRing ? 2 : 1.5}
                />
                <text
                  x={toSvgX(ring.x)}
                  y={toSvgY(ring.y) - 15}
                  textAnchor="middle"
                  fill={isTargetRing ? '#ffd166' : '#e6bc5a'}
                  fontSize={9}
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  环{ring.id}
                </text>
              </g>
            );
          })}

          {/* 摆臂过程微轨迹弧线 */}
          {movingTrail.length >= 2 && (
            <polyline
              fill="none"
              stroke="#ffd166"
              strokeOpacity={0.7}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={movingTrail.map((p) => `${toSvgX(p.x).toFixed(1)},${toSvgY(p.y).toFixed(1)}`).join(' ')}
            />
          )}

          {/* 2.1 并联五连杆高清姿态（60fps 实时随 liveIk 丝滑摆臂） */}
          {liveIk.elbowL && liveIk.elbowR && (
            <g>
              {/* 主动杆 L1 (左/右) */}
              <line
                x1={toSvgX(liveIk.baseL.x)}
                y1={toSvgY(liveIk.baseL.y)}
                x2={toSvgX(liveIk.elbowL.x)}
                y2={toSvgY(liveIk.elbowL.y)}
                stroke={liveIk.safe ? '#e6bc5a' : '#ff3b30'}
                strokeWidth={3.6}
                strokeLinecap="round"
              />
              <line
                x1={toSvgX(liveIk.baseR.x)}
                y1={toSvgY(liveIk.baseR.y)}
                x2={toSvgX(liveIk.elbowR.x)}
                y2={toSvgY(liveIk.elbowR.y)}
                stroke={liveIk.safe ? '#e6bc5a' : '#ff3b30'}
                strokeWidth={3.6}
                strokeLinecap="round"
              />
              {/* 从动杆 L2 (左/右) */}
              <line
                x1={toSvgX(liveIk.elbowL.x)}
                y1={toSvgY(liveIk.elbowL.y)}
                x2={toSvgX(liveIk.ee.x)}
                y2={toSvgY(liveIk.ee.y)}
                stroke={liveIk.safe ? '#f5ebd6' : '#ff6b6b'}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              <line
                x1={toSvgX(liveIk.elbowR.x)}
                y1={toSvgY(liveIk.elbowR.y)}
                x2={toSvgX(liveIk.ee.x)}
                y2={toSvgY(liveIk.ee.y)}
                stroke={liveIk.safe ? '#f5ebd6' : '#ff6b6b'}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
              {/* 左右肘关节节点 */}
              <rect
                x={toSvgX(liveIk.elbowL.x) - 4}
                y={toSvgY(liveIk.elbowL.y) - 4}
                width={8}
                height={8}
                fill="#e02424"
                stroke="#f5ebd6"
                strokeWidth={1.3}
              />
              <rect
                x={toSvgX(liveIk.elbowR.x) - 4}
                y={toSvgY(liveIk.elbowR.y) - 4}
                width={8}
                height={8}
                fill="#e02424"
                stroke="#f5ebd6"
                strokeWidth={1.3}
              />
            </g>
          )}

          {/* 双电机基座 M1(L) / M2(R) + 清晰文字标注 */}
          <g>
            <rect
              x={toSvgX(liveIk.baseL.x) - 6}
              y={toSvgY(liveIk.baseL.y) - 6}
              width={12}
              height={12}
              fill="#141414"
              stroke="#f5ebd6"
              strokeWidth={1.8}
            />
            <text
              x={toSvgX(liveIk.baseL.x)}
              y={toSvgY(liveIk.baseL.y) + 17}
              textAnchor="middle"
              fill="#f5ebd6"
              fontSize={8.5}
              fontWeight="bold"
              fontFamily="monospace"
            >
              M1(L)
            </text>
            <rect
              x={toSvgX(liveIk.baseR.x) - 6}
              y={toSvgY(liveIk.baseR.y) - 6}
              width={12}
              height={12}
              fill="#141414"
              stroke="#f5ebd6"
              strokeWidth={1.8}
            />
            <text
              x={toSvgX(liveIk.baseR.x)}
              y={toSvgY(liveIk.baseR.y) + 17}
              textAnchor="middle"
              fill="#f5ebd6"
              fontSize={8.5}
              fontWeight="bold"
              fontFamily="monospace"
            >
              M2(R)
            </text>
          </g>

          {/* 目标落点固定十字靶心 + 实时末端圆点 */}
          <g>
            <line
              x1={toSvgX(targetX) - 10}
              y1={toSvgY(targetY)}
              x2={toSvgX(targetX) + 10}
              y2={toSvgY(targetY)}
              stroke={ik.safe ? '#ffd166' : '#ff3b30'}
              strokeOpacity={0.75}
              strokeWidth={1.3}
            />
            <line
              x1={toSvgX(targetX)}
              y1={toSvgY(targetY) - 10}
              x2={toSvgX(targetX)}
              y2={toSvgY(targetY) + 10}
              stroke={ik.safe ? '#ffd166' : '#ff3b30'}
              strokeOpacity={0.75}
              strokeWidth={1.3}
            />
            <circle
              cx={toSvgX(animXY.x)}
              cy={toSvgY(animXY.y)}
              r={4.5}
              fill={liveIk.safe ? '#ffd166' : '#ff3b30'}
              stroke="#141414"
              strokeWidth={1.5}
            />
          </g>
        </svg>

        {/* 紧凑单行图例 */}
        <div
          className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-1 text-[9.5px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-1" style={{ backgroundColor: '#e6bc5a' }} />
            主动杆
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-1 border border-black/40" style={{ backgroundColor: '#f5ebd6' }} />
            从动杆
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2" style={{ backgroundColor: '#e02424' }} />
            肘关节
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full border border-dashed" style={{ borderColor: '#e02424' }} />
            转盘/检具
          </span>
        </div>

        {/* 量化诊断行 */}
        <div className="grid grid-cols-3 gap-1.5 font-mono-num text-[10px]">
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>目标 (mm)</div>
            <div className="font-bold">X{targetX.toFixed(0)} Y{targetY.toFixed(0)}</div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>关节 L / R</div>
            <div className="font-bold">{liveIk.reachable ? `${liveIk.thetaLDeg.toFixed(0)}° / ${liveIk.thetaRDeg.toFixed(0)}°` : '--'}</div>
          </div>
          <div className="px-1.5 py-1 border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>连杆净空</div>
            <div className="font-bold" style={{ color: statusColor }}>
              {liveIk.reachable ? `${liveIk.minClearanceMm.toFixed(1)} mm` : '超界'}
            </div>
          </div>
        </div>
        {!ik.safe && (
          <div className="text-[10px] font-semibold" style={{ color: 'var(--danger)' }}>
            ⚠ {ik.reason}
          </div>
        )}
      </div>

      {/* 基准工位 + 视觉偏置转发 */}
      <div
        className="p-2.5 rounded-xl border space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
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
              onClick={() => setAnchorId(p.id)}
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
              onChange={(e) => setDxMm(Number(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">视觉偏置 dY (mm)</label>
            <input
              type="number"
              step={1}
              value={dyMm}
              onChange={(e) => setDyMm(Number(e.target.value) || 0)}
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
        className="p-2.5 rounded-xl border space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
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
                className="flex items-center gap-1.5 px-1.5 py-0.5 rounded"
                style={{ backgroundColor: 'var(--bg-surface)' }}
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
