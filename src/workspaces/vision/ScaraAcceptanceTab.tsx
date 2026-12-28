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
 * ④ 2.1 SCARA 落点可达性雷达 & 视觉→执行验收子页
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

  const ik = useMemo(() => solveScara21IK(targetX, targetY, 0), [targetX, targetY]);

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
      {/* 2.1 SCARA 2D 落点可达性雷达 */}
      <div
        className="p-2.5 rounded-xl border space-y-2"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: ik.safe ? 'var(--border-subtle)' : 'var(--danger)' }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            {ik.safe ? (
              <ShieldCheck className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
            )}
            <span>2.1 落点可达性雷达</span>
          </span>
          <span className="text-[10px] font-mono-num font-bold" style={{ color: statusColor }}>
            {ik.safe ? `安全 · μ=${ik.muMinDeg.toFixed(0)}°` : ik.status}
          </span>
        </div>

        {/* 2D SVG 五连杆 + 三环 + 转盘 + 300检具框简图 */}
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-[186px] rounded-xl border block"
          style={{ backgroundColor: '#070a10', borderColor: 'var(--border-subtle)' }}
        >
          {/* 300×300 检具框 */}
          <rect
            x={toSvgX(SCARA_21_CFG.cage.xMin)}
            y={toSvgY(SCARA_21_CFG.cage.yMax)}
            width={toSvgX(SCARA_21_CFG.cage.xMax) - toSvgX(SCARA_21_CFG.cage.xMin)}
            height={toSvgY(SCARA_21_CFG.cage.yMin) - toSvgY(SCARA_21_CFG.cage.yMax)}
            fill="rgba(148, 163, 184, 0.05)"
            stroke="rgba(148, 163, 184, 0.35)"
            strokeDasharray="4 3"
            strokeWidth={1}
          />

          {/* Ø200 转盘参考圆 */}
          <circle
            cx={toSvgX(SCARA_21_CFG.turntable.cx)}
            cy={toSvgY(SCARA_21_CFG.turntable.cy)}
            r={(SCARA_21_CFG.turntable.r / (X_MAX - X_MIN)) * SVG_W}
            fill="rgba(34, 211, 238, 0.05)"
            stroke="rgba(34, 211, 238, 0.45)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />

          {/* 三环参考位 (1/2/3) */}
          {SCARA_21_CFG.rings.map((ring) => (
            <g key={ring.id}>
              <circle
                cx={toSvgX(ring.x)}
                cy={toSvgY(ring.y)}
                r={10}
                fill="none"
                stroke="rgba(255, 208, 31, 0.45)"
                strokeWidth={1.2}
              />
              <text
                x={toSvgX(ring.x)}
                y={toSvgY(ring.y) + 3}
                textAnchor="middle"
                fill="rgba(255, 208, 31, 0.75)"
                fontSize={8}
                fontFamily="monospace"
              >
                {ring.id}
              </text>
            </g>
          ))}

          {/* 五连杆姿态简影（构成主义红黑金硬边机械示意） */}
          {ik.elbowL && ik.elbowR && (
            <g>
              <line
                x1={toSvgX(ik.baseL.x)}
                y1={toSvgY(ik.baseL.y)}
                x2={toSvgX(ik.elbowL.x)}
                y2={toSvgY(ik.elbowL.y)}
                stroke={ik.safe ? '#1a1a1a' : '#cc0000'}
                strokeWidth={3}
                strokeLinecap="square"
              />
              <line
                x1={toSvgX(ik.baseR.x)}
                y1={toSvgY(ik.baseR.y)}
                x2={toSvgX(ik.elbowR.x)}
                y2={toSvgY(ik.elbowR.y)}
                stroke={ik.safe ? '#d4a843' : '#cc0000'}
                strokeWidth={3}
                strokeLinecap="square"
              />
              <line
                x1={toSvgX(ik.elbowL.x)}
                y1={toSvgY(ik.elbowL.y)}
                x2={toSvgX(ik.ee.x)}
                y2={toSvgY(ik.ee.y)}
                stroke={ik.safe ? '#1a1a1a' : '#cc0000'}
                strokeWidth={2.2}
              />
              <line
                x1={toSvgX(ik.elbowR.x)}
                y1={toSvgY(ik.elbowR.y)}
                x2={toSvgX(ik.ee.x)}
                y2={toSvgY(ik.ee.y)}
                stroke={ik.safe ? '#8b4513' : '#cc0000'}
                strokeWidth={2.2}
              />
              <rect x={toSvgX(ik.elbowL.x) - 3.5} y={toSvgY(ik.elbowL.y) - 3.5} width={7} height={7} fill="#cc0000" stroke="#1a1a1a" strokeWidth={1.5} />
              <rect x={toSvgX(ik.elbowR.x) - 3.5} y={toSvgY(ik.elbowR.y) - 3.5} width={7} height={7} fill="#d4a843" stroke="#1a1a1a" strokeWidth={1.5} />
            </g>
          )}

          {/* 双电机基座 M1(L) / M2(R) */}
          <rect x={toSvgX(ik.baseL.x) - 6} y={toSvgY(ik.baseL.y) - 6} width={12} height={12} fill="#1a1a1a" stroke="#cc0000" strokeWidth={2} />
          <rect x={toSvgX(ik.baseR.x) - 6} y={toSvgY(ik.baseR.y) - 6} width={12} height={12} fill="#1a1a1a" stroke="#d4a843" strokeWidth={2} />

          {/* 末端目标落点十字 */}
          <rect
            x={toSvgX(targetX) - 5}
            y={toSvgY(targetY) - 5}
            width={10}
            height={10}
            fill={ik.safe ? '#d4a843' : '#cc0000'}
            stroke="#1a1a1a"
            strokeWidth={2}
          />
        </svg>

        {/* 量化诊断行 */}
        <div className="grid grid-cols-3 gap-1 font-mono-num text-[10px]">
          <div className="px-1.5 py-1 rounded-lg border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>目标坐标</div>
            <div className="font-bold">{targetX.toFixed(0)},{targetY.toFixed(0)}</div>
          </div>
          <div className="px-1.5 py-1 rounded-lg border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>关节 L / R</div>
            <div className="font-bold">{ik.reachable ? `${ik.thetaLDeg.toFixed(0)}°/${ik.thetaRDeg.toFixed(0)}°` : '--'}</div>
          </div>
          <div className="px-1.5 py-1 rounded-lg border text-center" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <div className="text-[9px] font-sans" style={{ color: 'var(--text-muted)' }}>连杆净空</div>
            <div className="font-bold" style={{ color: statusColor }}>
              {ik.reachable ? `${ik.minClearanceMm.toFixed(1)}mm` : '超界'}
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
