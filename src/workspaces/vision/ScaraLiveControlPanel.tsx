import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Cpu,
  Crosshair,
  FolderClosed,
  Lock,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Target,
  Trash2,
  UnfoldVertical,
} from 'lucide-react';
import {
  SCARA_FAULT_LABELS,
  SCARA_FSM_LABELS,
  SCARA_RES_LABELS,
  ScaraCtrlAxis,
} from '../../types';
import { SCARA_PID_LIMITS } from '../../core/protocolSchema';
import { solveScara21IK } from '../../core/scaraKinematics';
import {
  createAcceptanceSample,
  formatAcceptanceReportText,
  loadAcceptanceSamples,
  saveAcceptanceSamples,
  ScaraAcceptanceSample,
  summarizeAcceptanceSamples,
} from '../../core/scaraAcceptanceStats';
import { useScaraGlitchCount, useScaraState, useVisionSnapshot } from '../../core/telemetryStore';
import { applyScaraDisplayDeadband, ScaraDisplayPose } from '../../core/scaraTelemetryFilter';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { ModuleManualButton } from '../../components/ModuleManualModal';

const JOG_STEPS = [-15, -5, -1, 1, 5, 15] as const;
const TRAY_SLOTS: ReadonlyArray<{ slot: 0 | 1 | 2 | 3; label: string; deg: number }> = [
  { slot: 0, label: '0° 避让', deg: 0 },
  { slot: 1, label: '90° S1', deg: 90 },
  { slot: 2, label: '180° S2', deg: 180 },
  { slot: 3, label: '270° S3', deg: 270 },
];

const LIFT_PRESETS: ReadonlyArray<{ label: string; deg: number; zMm: number }> = [
  { label: '巡航90', deg: 15, zMm: 90 },
  { label: '载台40', deg: 55, zMm: 40 },
  { label: '转盘30', deg: 65, zMm: 30 },
  { label: '二层70', deg: 85, zMm: 70 },
  { label: '地面0', deg: 120, zMm: 0 },
];

const FSM_BADGE_STYLE: Record<string, React.CSSProperties> = {
  neutral: { backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)', borderColor: 'var(--border-subtle)' },
  success: { backgroundColor: 'rgba(22,101,52,0.16)', color: '#166534', borderColor: '#22a06b' },
  cyan: { backgroundColor: 'rgba(14,116,144,0.14)', color: 'var(--cyan)', borderColor: 'var(--cyan)' },
  warning: { backgroundColor: 'rgba(212,168,67,0.2)', color: '#92400e', borderColor: 'var(--color-gold)' },
  danger: { backgroundColor: 'rgba(204,0,0,0.14)', color: 'var(--danger)', borderColor: 'var(--danger)' },
};

export interface ScaraLiveControlPanelProps {
  pickedXy?: { x: number; y: number; nonce: number } | null;
}

/**
 * 2.1 并联 SCARA 双达妙 DM-J4310-2EC & 270° 储物盘实机统一 JSON 直控面板
 * - 所有运动与标定按钮在 RC_MANUAL / RC_ESTOP 下自动禁用；卸力/清错/停轨/查态始终放行
 * - 所有读数锁定 font-mono-num tabular-nums 固定格宽，杜绝 5Hz 遥测跳宽抖动
 */
export const ScaraLiveControlPanel: React.FC<ScaraLiveControlPanelProps> = ({ pickedXy = null }) => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const scara = useScaraState();
  const glitchCount = useScaraGlitchCount();
  const visionSnap = useVisionSnapshot();
  const stablePoseRef = useRef<ScaraDisplayPose | null>(null);
  const stableDisplay = useMemo<ScaraDisplayPose | null>(() => {
    if (!scara) {
      stablePoseRef.current = null;
      return null;
    }
    const next = applyScaraDisplayDeadband(stablePoseRef.current, scara, 0.05);
    stablePoseRef.current = next;
    return next;
  }, [scara]);

  const visionTarget = visionSnap.online ? visionSnap.health?.target : undefined;
  const hasVisionOffset =
    Boolean(visionTarget?.found) &&
    visionTarget?.phys_x_mm !== null &&
    visionTarget?.phys_x_mm !== undefined &&
    visionTarget?.phys_y_mm !== null &&
    visionTarget?.phys_y_mm !== undefined;

  const [axis, setAxis] = useState<ScaraCtrlAxis>('B');
  const [jogDurS, setJogDurS] = useState(0.6);
  const [xyX, setXyX] = useState(0);
  const [xyY, setXyY] = useState(245);
  const [xyDurS, setXyDurS] = useState(0);
  const [kpInput, setKpInput] = useState(15.0);
  const [kdInput, setKdInput] = useState(1.0);
  const [kiInput, setKiInput] = useState(0.8);
  const [confirmSaveZero, setConfirmSaveZero] = useState(false);
  const [acceptanceSamples, setAcceptanceSamples] = useState<ScaraAcceptanceSample[]>(() =>
    loadAcceptanceSamples()
  );
  const [showAcceptanceDetail, setShowAcceptanceDetail] = useState(false);
  const [manualEx, setManualEx] = useState(0);
  const [manualEy, setManualEy] = useState(0);
  const lastPickNonceRef = useRef<number>(0);

  useEffect(() => {
    saveAcceptanceSamples(acceptanceSamples);
  }, [acceptanceSamples]);

  const acceptanceSummary = useMemo(
    () => summarizeAcceptanceSamples(acceptanceSamples),
    [acceptanceSamples]
  );

  const visionRadialMm = useMemo(() => {
    if (!hasVisionOffset || !visionTarget) return null;
    return Math.hypot(visionTarget.phys_x_mm!, visionTarget.phys_y_mm!);
  }, [hasVisionOffset, visionTarget]);

  // 接收左侧 2D 蓝图点图选点 / 工位预览结果（仅预填输入框 + 提示安全性，不自动发运动指令）
  useEffect(() => {
    if (!pickedXy || pickedXy.nonce === lastPickNonceRef.current) return;
    lastPickNonceRef.current = pickedXy.nonce;
    setXyX(pickedXy.x);
    setXyY(pickedXy.y);
  }, [pickedXy]);

  const isConnected = serial.isConnected;
  const isRcLocked = serial.isRcOverride;
  const canMotion = isConnected && !isRcLocked;

  const xyIk = useMemo(() => solveScara21IK(xyX, xyY, 0), [xyX, xyY]);

  const fsmMeta = scara
    ? SCARA_FSM_LABELS[scara.fsm] ?? { label: `FSM_${scara.fsm}`, tone: 'neutral' as const }
    : { label: 'OFFLINE', tone: 'neutral' as const };

  const targetAxisEnabled = useMemo(() => {
    if (!scara) return false;
    if (axis === 'L') return scara.enL;
    if (axis === 'R') return scara.enR;
    return scara.enL || scara.enR;
  }, [scara, axis]);

  const handleSendXy = async () => {
    if (!xyIk.safe) {
      pushToast(`已拦截危险 XY (${xyX}, ${xyY}mm)：${xyIk.reason}`, 'warning');
      return;
    }
    const ok = await serial.sendScaraCtrl({
      action: 'xy',
      xMm: xyX,
      yMm: xyY,
      durS: xyDurS > 0 ? xyDurS : 0,
    });
    if (ok) {
      pushToast(`已下发 SCARA XY (${xyX.toFixed(1)}, ${xyY.toFixed(1)}mm)`, 'info');
    }
  };

  const handleSendPid = async () => {
    const kp = Math.max(0, Math.min(SCARA_PID_LIMITS.MAX_KP, Number(kpInput) || 0));
    const kd = Math.max(0, Math.min(SCARA_PID_LIMITS.MAX_KD, Number(kdInput) || 0));
    const ki = Math.max(0, Math.min(SCARA_PID_LIMITS.MAX_KI, Number(kiInput) || 0));
    setKpInput(kp);
    setKdInput(kd);
    setKiInput(ki);
    const ok = await serial.sendScaraCtrl({ action: 'set_pid', kp, kd, ki });
    if (ok) {
      pushToast(`已下发 MIT PID: Kp=${kp.toFixed(1)} Kd=${kd.toFixed(2)} Ki=${ki.toFixed(2)}`, 'success');
    }
  };

  const handleConfirmSaveZero = async () => {
    setConfirmSaveZero(false);
    if (targetAxisEnabled) {
      pushToast(`请先对 ${axis === 'B' ? '双轴' : axis === 'L' ? '左轴 M1' : '右轴 M2'} 执行「卸力」，再写入 2EC 掉电零点`, 'warning');
      return;
    }
    const ok = await serial.sendScaraCtrl({ action: 'save_zero', axis, confirm: 1 });
    if (ok) {
      pushToast(`已请求写入 ${axis === 'B' ? '双轴' : axis} 2EC 掉电零点 (confirm=1)`, 'success');
    }
  };

  const handleApplyVisionOffsetToXy = () => {
    if (!hasVisionOffset || !visionTarget) return;
    const baseX = scara ? scara.xMm : xyX;
    const baseY = scara ? scara.yMm : xyY;
    const nx = Number((baseX + visionTarget.phys_x_mm!).toFixed(1));
    const ny = Number((baseY + visionTarget.phys_y_mm!).toFixed(1));
    setXyX(nx);
    setXyY(ny);
    const ik = solveScara21IK(nx, ny, 0);
    pushToast(
      ik.safe
        ? `已将视觉偏置叠加至当前 EE → (${nx}, ${ny})mm，确认后点「下发XY」执行`
        : `已填入 (${nx}, ${ny})mm，但 IK 预警：${ik.reason}`,
      ik.safe ? 'info' : 'warning'
    );
  };

  const handleSendDirectArmOffset = async () => {
    if (!hasVisionOffset || !visionTarget) return;
    await serial.sendArmOffset(visionTarget.phys_x_mm!, visionTarget.phys_y_mm!, true);
  };

  // 视觉 → SCARA 一键闭环对准 XY（先预检 IK，安全后直接下发）
  const handleAutoAlignVisionXy = async () => {
    if (!hasVisionOffset || !visionTarget) return;
    const baseX = scara ? scara.xMm : xyX;
    const baseY = scara ? scara.yMm : xyY;
    const nx = Number((baseX + visionTarget.phys_x_mm!).toFixed(1));
    const ny = Number((baseY + visionTarget.phys_y_mm!).toFixed(1));
    setXyX(nx);
    setXyY(ny);
    const ik = solveScara21IK(nx, ny, 0);
    if (!ik.safe) {
      pushToast(`已拦截视觉对准 (${nx}, ${ny}mm)：${ik.reason}`, 'warning');
      return;
    }
    const ok = await serial.sendScaraCtrl({
      action: 'xy',
      xMm: nx,
      yMm: ny,
      durS: xyDurS > 0 ? xyDurS : 0,
    });
    if (ok) {
      pushToast(
        `已一键对准视觉目标 → (${nx.toFixed(1)}, ${ny.toFixed(1)})mm`,
        'success'
      );
    }
  };

  const appendAcceptance = (sample: ScaraAcceptanceSample) => {
    setAcceptanceSamples((prev) => {
      const next = [...prev, sample];
      return next.length > 50 ? next.slice(next.length - 50) : next;
    });
    const tag = sample.ringLevel > 0 ? `${sample.ringLevel}环(${sample.ringScore}分)` : '脱环(0分)';
    pushToast(
      `已记入 ${sample.label}：r=${sample.radialMm.toFixed(2)}mm · ${tag}`,
      sample.ringLevel === 1 ? 'success' : sample.ringLevel === 2 ? 'info' : 'warning'
    );
  };

  const handleRecordVisionAcceptance = () => {
    if (!hasVisionOffset || !visionTarget) {
      setShowAcceptanceDetail(true);
      pushToast('当前未锁定视觉目标，已展开手录验靶栏', 'info');
      return;
    }
    const sample = createAcceptanceSample({
      source: 'vision',
      targetXMm: scara ? scara.xMm : xyX,
      targetYMm: scara ? scara.yMm : xyY,
      errXMm: visionTarget.phys_x_mm!,
      errYMm: visionTarget.phys_y_mm!,
      indexHint: acceptanceSamples.length + 1,
    });
    appendAcceptance(sample);
  };

  const handleRecordManualAcceptance = () => {
    const sample = createAcceptanceSample({
      source: 'manual',
      targetXMm: scara ? scara.xMm : xyX,
      targetYMm: scara ? scara.yMm : xyY,
      errXMm: Number(manualEx) || 0,
      errYMm: Number(manualEy) || 0,
      indexHint: acceptanceSamples.length + 1,
    });
    appendAcceptance(sample);
  };

  const handleCopyAcceptanceReport = async () => {
    const text = formatAcceptanceReportText(acceptanceSamples, acceptanceSummary);
    try {
      await navigator.clipboard.writeText(text);
      pushToast('已复制 SCARA 闭环验靶报告到剪贴板', 'success');
    } catch {
      pushToast('剪贴板不可用，请检查浏览器权限', 'warning');
    }
  };

  const axisBadgeLabel = axis === 'L' ? 'M1 左' : axis === 'R' ? 'M2 右' : '双轴';

  return (
    <div className="space-y-2 text-[10.5px]">
      {/* 离线引导 / RC 最高控制权锁止条 */}
      {!isConnected && (
        <button
          type="button"
          onClick={serial.connectLocalMock}
          className="wb-btn wb-btn-cyan w-full text-[11px]"
        >
          <Cpu className="w-3.5 h-3.5" />
          <span>未连 H7 · 点此启动虚拟车直控联调</span>
        </button>
      )}

      {isRcLocked && (
        <div
          className="px-2 py-1.5 border-2 flex items-center gap-1.5 text-[10px] font-bold"
          style={{
            backgroundColor: 'rgba(204,0,0,0.12)',
            borderColor: 'var(--danger)',
            color: 'var(--danger)',
          }}
        >
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>航模遥控器接管 ({serial.rcMode}) · 仅保留卸力 / 清错 / 停轨 / 查态</span>
        </div>
      )}

      {/* ① 实时双轴诊断卡片 */}
      <div
        className="p-2 border-2 space-y-1.5"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: scara?.guardHit || scara?.faultCode ? 'var(--danger)' : 'var(--border-strong)',
          boxShadow: '2px 2px 0 var(--border-strong)',
        }}
      >
        <div className="flex items-center justify-between gap-1 flex-nowrap">
          <div className="flex items-center gap-1 min-w-0 flex-wrap">
            <span
              className="px-1.5 py-px border font-mono-num font-black text-[9.5px]"
              style={FSM_BADGE_STYLE[fsmMeta.tone]}
            >
              {fsmMeta.label}
            </span>
            {scara?.foldedSafe && (
              <span
                className="px-1 py-px border font-mono-num font-black text-[9px] inline-flex items-center gap-0.5"
                style={{ backgroundColor: 'rgba(22,101,52,0.16)', borderColor: '#22a06b', color: '#166534' }}
              >
                <ShieldCheck className="w-2.5 h-2.5" />
                300×300
              </span>
            )}
            {scara?.guardHit && (
              <span
                className="px-1 py-px border font-mono-num font-black text-[9px] inline-flex items-center gap-0.5"
                style={{ backgroundColor: '#cc0000', borderColor: '#141414', color: '#ffd166' }}
              >
                <ShieldAlert className="w-2.5 h-2.5" />
                GUARD_WALL
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {glitchCount > 0 && (
              <span
                className="px-1 py-px border font-mono-num font-black text-[9px] whitespace-nowrap"
                style={{
                  backgroundColor: 'rgba(212,168,67,0.2)',
                  borderColor: 'var(--color-gold)',
                  color: '#92400e',
                }}
                title="已拦截单帧角度异常突跳或残包，若持续增长请核查 FDCAN2 接线/串口干扰"
              >
                滤毛刺 {glitchCount}
              </span>
            )}
            <button
              type="button"
              disabled={!isConnected}
              onClick={() => void serial.sendScaraCtrl({ action: 'status' }, { silent: true })}
              className="wb-btn !py-0.5 !px-1.5 text-[9.5px] shrink-0"
              title="立即请求 H7 回推一帧 SCARA_STATE"
            >
              <RefreshCw className="w-2.5 h-2.5" />
              <span>查态</span>
            </button>
          </div>
        </div>

        {/* M1(L) / M2(R) 双列固定宽读数 */}
        <div className="grid grid-cols-2 gap-1.5 font-mono-num tabular-nums text-[9.5px]">
          {(
            [
              {
                name: 'M1 左轴 (L)',
                online: scara?.onlineL ?? false,
                en: scara?.enL ?? false,
                deg: stableDisplay?.j1Deg,
                err: scara?.errL,
                tau: scara?.tauL,
                temp: scara?.tempL,
                state: scara?.stateL,
              },
              {
                name: 'M2 右轴 (R)',
                online: scara?.onlineR ?? false,
                en: scara?.enR ?? false,
                deg: stableDisplay?.j2Deg,
                err: scara?.errR,
                tau: scara?.tauR,
                temp: scara?.tempR,
                state: scara?.stateR,
              },
            ] as const
          ).map((m) => (
            <div
              key={m.name}
              className="p-1.5 border space-y-0.5"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-1 font-sans font-bold text-[9.5px]">
                <span className="truncate">{m.name}</span>
                <span
                  className="px-1 font-mono-num text-[8.5px] font-black shrink-0"
                  style={{
                    backgroundColor: !scara
                      ? 'var(--bg-elevated)'
                      : !m.online
                        ? '#991b1b'
                        : m.en
                          ? '#166534'
                          : '#92400e',
                    color: !scara ? 'var(--text-muted)' : '#f2e8d5',
                  }}
                >
                  {!scara ? '--' : !m.online ? '离线' : m.en ? '使能' : '失能'}
                </span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>角</span>
                <span className="font-bold">{m.deg !== undefined ? `${m.deg.toFixed(2)}°` : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>误差</span>
                <span>{m.err !== undefined ? `${m.err >= 0 ? '+' : ''}${m.err.toFixed(2)}°` : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>力矩</span>
                <span>{m.tau !== undefined ? `${m.tau >= 0 ? '+' : ''}${m.tau.toFixed(2)}Nm` : '--'}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>温/态</span>
                <span style={{ color: (m.temp ?? 0) >= 65 ? 'var(--danger)' : undefined }}>
                  {scara ? `${m.temp}°C · S${m.state}` : '--'}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* 末端坐标 + 储物盘 + 动作进度 */}
        <div
          className="px-1.5 py-1 border flex items-center justify-between gap-1 font-mono-num tabular-nums text-[9.5px]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="truncate">
            EE <strong>{stableDisplay ? `${stableDisplay.xMm.toFixed(1)}, ${stableDisplay.yMm.toFixed(1)}` : '--'}</strong> mm
            {scara ? ` · Z${Math.round(scara.zMm)} · ${scara.gripperOpen ? '开' : '闭'}` : ''}
          </span>
          <span className="shrink-0">
            盘 <strong>{scara ? `${Math.round(scara.trayDeg)}°` : '--'}</strong>
          </span>
          <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
            A{scara?.actionId ?? '-'} {scara && scara.actionEtaS > 0 ? `${scara.actionEtaS.toFixed(1)}s` : ''}
          </span>
        </div>

        {/* 异常/上次执行结果提示条（仅在非 0 时高亮） */}
        {scara && (scara.faultCode !== 0 || scara.lastRes !== 0) && (
          <div
            className="px-1.5 py-1 border flex items-center gap-1 text-[9.5px] font-bold"
            style={{
              backgroundColor: 'rgba(204,0,0,0.1)',
              borderColor: 'var(--danger)',
              color: 'var(--danger)',
            }}
          >
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {scara.faultCode !== 0 ? `故障: ${SCARA_FAULT_LABELS[scara.faultCode] ?? scara.faultCode}` : ''}
              {scara.faultCode !== 0 && scara.lastRes !== 0 ? ' · ' : ''}
              {scara.lastRes !== 0 ? `上次结果: ${SCARA_RES_LABELS[scara.lastRes] ?? scara.lastRes}` : ''}
            </span>
          </div>
        )}
      </div>

      {/* ② 安全控制 + 单/双轴点动 + 零点标定 + PID */}
      <div
        className="p-2 border-2 space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-bold text-[10px]" style={{ color: 'var(--text-primary)' }}>
            安全控制 &amp; 关节相对点动
          </span>
          <div className="wb-segmented !shadow-none !border">
            {(
              [
                { id: 'L', label: 'L' },
                { id: 'R', label: 'R' },
                { id: 'B', label: '双轴' },
              ] as const
            ).map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setAxis(it.id)}
                className={`wb-seg-btn !py-0 !px-1.5 text-[9.5px] ${axis === it.id ? 'active' : ''}`}
              >
                {it.label}
              </button>
            ))}
          </div>
        </div>

        {/* 安全操作 4 键（卸力/清错/停轨始终放行） */}
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            disabled={!canMotion}
            onClick={() => void serial.sendScaraCtrl({ action: 'enable', axis })}
            className="wb-btn wb-btn-cyan !py-1 !px-1 text-[9.5px] justify-center"
            title={`无扰使能 ${axisBadgeLabel}`}
          >
            <Power className="w-2.5 h-2.5" />
            <span>使能</span>
          </button>
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => void serial.sendScaraCtrl({ action: 'disable', axis })}
            className="wb-btn wb-btn-primary !py-1 !px-1 text-[9.5px] justify-center"
            title={`立即卸力 ${axisBadgeLabel}（RC 接管态同样放行）`}
          >
            卸力
          </button>
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => void serial.sendScaraCtrl({ action: 'clear_err', axis })}
            className="wb-btn !py-1 !px-1 text-[9.5px] justify-center"
            title="清错并尝试退出 FAULT"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>清错</span>
          </button>
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => void serial.sendScaraCtrl({ action: 'stop' })}
            className="wb-btn !py-1 !px-1 text-[9.5px] justify-center"
            title="立即停轨并在当前角保持"
          >
            <Square className="w-2.5 h-2.5" />
            <span>停轨</span>
          </button>
        </div>

        {/* 相对点动 6 键 + 时长 */}
        <div className="flex items-center gap-1">
          <div className="grid grid-cols-6 gap-1 flex-1 font-mono-num">
            {JOG_STEPS.map((deg) => (
              <button
                key={deg}
                type="button"
                disabled={!canMotion}
                onClick={() => void serial.sendScaraCtrl({ action: 'jog', axis, deg, durS: jogDurS })}
                className="wb-btn !py-1 !px-0.5 text-[9.5px] justify-center"
                title={`相对点动 ${axisBadgeLabel} ${deg > 0 ? '+' : ''}${deg}° (${jogDurS}s)`}
              >
                {deg > 0 ? `+${deg}` : deg}°
              </button>
            ))}
          </div>
          <input
            type="number"
            min={0.1}
            max={5}
            step={0.1}
            value={jogDurS}
            onChange={(e) => setJogDurS(Math.max(0.1, Number(e.target.value) || 0.6))}
            className="wb-input !w-[48px] !py-0.5 !px-1 text-[9.5px] font-mono-num text-center shrink-0"
            title="点动平滑插值时长 dur_s (秒)"
          />
        </div>

        {/* 零点标定与基准位块（装臂安全版：不暴露危险「回 0°」，仅提供 +90° 基准 / 设零偏 / 失能写 2EC 零点） */}
        <div
          className="p-1.5 border space-y-1"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono-num tabular-nums">
            <span className="font-sans font-semibold" style={{ color: 'var(--text-secondary)' }}>
              零点 / 基准位
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ZOFF {scara ? `L ${scara.zoffL.toFixed(1)}° / R ${scara.zoffR.toFixed(1)}°` : '--'}
            </span>
          </div>
          <div className="text-[9px] leading-tight" style={{ color: 'var(--text-muted)' }}>
            2EC 绝对值编码器掉电记忆；装臂后勿盲目回 0°（水平朝右易撞），请用 +90° 垂直向前基准对零。
          </div>
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              disabled={!canMotion}
              onClick={() =>
                void serial
                  .sendScaraCtrl({ action: 'goto', axis: 'B', lDeg: 90, rDeg: 90, durS: 0.8 })
                  .then((ok) => ok && pushToast('已下发回 +90°/+90° 垂直向前基准位 (dur=0.8s)', 'info'))
              }
              className="wb-btn wb-btn-cyan !py-1 !px-1 text-[9.5px] justify-center"
              title="双大臂平滑回 +90°/+90° 垂直朝前 (+Y) 基准位验证对零"
            >
              回 +90° 基准
            </button>
            <button
              type="button"
              disabled={!canMotion}
              onClick={() =>
                void serial
                  .sendScaraCtrl({ action: 'set_zoff', lDeg: 90, rDeg: 90 })
                  .then((ok) => ok && pushToast('已将当前姿态无扰设为软件零偏 +90°/+90°', 'success'))
              }
              className="wb-btn !py-1 !px-1 text-[9.5px] justify-center"
              title="配合双臂垂直向前 (+Y) 对零 SOP，无扰设软件零偏为 +90°/+90°"
            >
              设 +90° 零偏
            </button>
            <button
              type="button"
              disabled={!canMotion}
              onClick={() => setConfirmSaveZero(true)}
              className="wb-btn !py-1 !px-1 text-[9.5px] justify-center"
              style={{ color: canMotion ? 'var(--danger)' : undefined }}
              title="写入 DM-J4310-2EC 掉电零点（固件强校验失能态 + confirm=1）"
            >
              写 2EC 零点
            </button>
          </div>
        </div>

        {confirmSaveZero && (
          <div
            className="p-1.5 border-2 space-y-1 text-[9.5px]"
            style={{
              backgroundColor: 'rgba(204,0,0,0.08)',
              borderColor: 'var(--danger)',
            }}
          >
            <div className="font-bold" style={{ color: 'var(--danger)' }}>
              {targetAxisEnabled
                ? `⚠ 当前 ${axisBadgeLabel} 仍处于使能态，请先点「卸力」再写零！`
                : `确认将 ${axisBadgeLabel} 当前机械位置写入 2EC 掉电零点？`}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={!canMotion || targetAxisEnabled}
                onClick={handleConfirmSaveZero}
                className="wb-btn wb-btn-primary flex-1 !py-0.5 text-[9.5px] justify-center"
              >
                确认写零 (confirm=1)
              </button>
              <button
                type="button"
                onClick={() => setConfirmSaveZero(false)}
                className="wb-btn flex-1 !py-0.5 text-[9.5px] justify-center"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* 在线 MIT Kp/Kd + 外环 Ki */}
        <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between text-[9.5px]">
            <span className="font-semibold flex items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
              <Sliders className="w-2.5 h-2.5" />
              MIT 参数 (Kp/Kd/Ki)
            </span>
            {scara && (
              <button
                type="button"
                onClick={() => {
                  setKpInput(scara.kp);
                  setKdInput(scara.kd);
                  setKiInput(scara.ki);
                }}
                className="font-mono-num underline cursor-pointer"
                style={{ color: 'var(--cyan)' }}
                title="回填 H7 实机当前 Kp/Kd/Ki"
              >
                回填 {scara.kp.toFixed(1)}/{scara.kd.toFixed(2)}/{scara.ki.toFixed(2)}
              </button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1 font-mono-num">
            <input
              type="number"
              min={0}
              max={SCARA_PID_LIMITS.MAX_KP}
              step={0.5}
              value={kpInput}
              onChange={(e) => setKpInput(Number(e.target.value))}
              className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
              title={`Kp (0~${SCARA_PID_LIMITS.MAX_KP})`}
            />
            <input
              type="number"
              min={0}
              max={SCARA_PID_LIMITS.MAX_KD}
              step={0.05}
              value={kdInput}
              onChange={(e) => setKdInput(Number(e.target.value))}
              className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
              title={`Kd (0~${SCARA_PID_LIMITS.MAX_KD})`}
            />
            <input
              type="number"
              min={0}
              max={SCARA_PID_LIMITS.MAX_KI}
              step={0.1}
              value={kiInput}
              onChange={(e) => setKiInput(Number(e.target.value))}
              className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
              title={`Ki (0~${SCARA_PID_LIMITS.MAX_KI})`}
            />
            <button
              type="button"
              disabled={!canMotion}
              onClick={handleSendPid}
              className="wb-btn wb-btn-cyan !py-0.5 !px-1 text-[9.5px] justify-center"
            >
              下发
            </button>
          </div>
        </div>
      </div>

      {/* ③ 笛卡尔 XY + 折叠/展臂 + 270° 储物盘 + 4 组板载动作 */}
      <div
        className="p-2 border-2 space-y-1.5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-bold flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            <Crosshair className="w-3 h-3" style={{ color: 'var(--cyan)' }} />
            笛卡尔直线 &amp; 折叠/展臂
          </span>
          <span
            className="font-mono-num text-[9px] font-bold"
            style={{ color: xyIk.safe ? 'var(--success)' : 'var(--danger)' }}
          >
            {xyIk.safe ? `净空 +${xyIk.minClearanceMm.toFixed(0)}mm` : xyIk.status}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1 font-mono-num">
          <input
            type="number"
            step={5}
            value={xyX}
            onChange={(e) => setXyX(Number(e.target.value) || 0)}
            className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
            title="目标 X (mm)"
          />
          <input
            type="number"
            step={5}
            value={xyY}
            onChange={(e) => setXyY(Number(e.target.value) || 0)}
            className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
            title="目标 Y (mm)"
          />
          <input
            type="number"
            min={0}
            max={5}
            step={0.1}
            value={xyDurS}
            onChange={(e) => setXyDurS(Math.max(0, Number(e.target.value) || 0))}
            className="wb-input !py-0.5 !px-1 text-[9.5px] text-center"
            title="时长 dur_s (0=自动规划)"
          />
          <button
            type="button"
            disabled={!canMotion}
            onClick={handleSendXy}
            className="wb-btn wb-btn-primary !py-0.5 !px-1 text-[9.5px] justify-center"
          >
            下发XY
          </button>
        </div>

        {/* 视觉闭环 & 重复定位精度验靶统计卡 */}
        <div
          className="px-1.5 py-1.5 border-[2px] flex flex-col gap-1"
          style={{
            backgroundColor: hasVisionOffset ? 'rgba(34,160,107,0.08)' : 'var(--bg-surface)',
            borderColor: hasVisionOffset ? '#22a06b' : 'var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono-num tabular-nums">
            <span className="font-sans font-black flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
              <Target className="w-3 h-3 shrink-0" style={{ color: hasVisionOffset ? '#22a06b' : 'var(--text-muted)' }} />
              视觉闭环 &amp; 验靶统计
              <ModuleManualButton manualId="scara-vision-acceptance" className="ml-0.5" />
            </span>
            <span style={{ color: hasVisionOffset ? (visionRadialMm !== null && visionRadialMm <= 1.5 ? '#15803d' : '#92400e') : 'var(--text-muted)' }}>
              {hasVisionOffset
                ? `(${visionTarget!.phys_x_mm! >= 0 ? '+' : ''}${visionTarget!.phys_x_mm!.toFixed(1)},${visionTarget!.phys_y_mm! >= 0 ? '+' : ''}${visionTarget!.phys_y_mm!.toFixed(1)}) r=${visionRadialMm!.toFixed(1)}mm`
                : visionSnap.online
                  ? '搜索目标中…'
                  : '视觉离线'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              disabled={!canMotion || !hasVisionOffset}
              onClick={() => void handleAutoAlignVisionXy()}
              className="wb-btn wb-btn-primary !py-0.5 !px-1 text-[9px] justify-center"
              title="将实时视觉 (dx, dy) 叠加到当前 EE，经 IK 安全预检后直接下发 XY 对准"
            >
              一键对准XY
            </button>
            <button
              type="button"
              disabled={!canMotion || !hasVisionOffset}
              onClick={() => void handleSendDirectArmOffset()}
              className="wb-btn wb-btn-cyan !py-0.5 !px-1 text-[9px] justify-center"
              title="将实时视觉物理偏差直接通过 ARM_OFFSET 帧下发给 STM32H7"
            >
              直发偏置
            </button>
            <button
              type="button"
              onClick={handleRecordVisionAcceptance}
              className="wb-btn !py-0.5 !px-1 text-[9px] justify-center"
              title={hasVisionOffset ? '将当前视觉残差记入重复定位精度统计' : '视觉离线，点击展开手录验靶'}
            >
              记入验靶
            </button>
          </div>

          {/* 3 格等宽验靶统计 KPI */}
          <div className="grid grid-cols-3 gap-1 font-mono-num tabular-nums text-[9px]">
            <div
              className="px-1 py-0.5 border text-center"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              title="累计验靶次数（最多保留最近 50 条）"
            >
              <div className="font-sans text-[8px]" style={{ color: 'var(--text-muted)' }}>验靶</div>
              <div className="font-black" style={{ color: 'var(--text-primary)' }}>{acceptanceSummary.count}次</div>
            </div>
            <div
              className="px-1 py-0.5 border text-center"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              title={`1环(≤1.5mm): ${acceptanceSummary.ring1Hits}/${acceptanceSummary.count} · 均分: ${acceptanceSummary.avgScore.toFixed(1)}/15`}
            >
              <div className="font-sans text-[8px]" style={{ color: 'var(--text-muted)' }}>1环率</div>
              <div
                className="font-black"
                style={{
                  color:
                    acceptanceSummary.count === 0
                      ? 'var(--text-muted)'
                      : acceptanceSummary.ring1HitRatePct >= 80
                        ? '#15803d'
                        : '#b45309',
                }}
              >
                {acceptanceSummary.count > 0 ? `${acceptanceSummary.ring1HitRatePct.toFixed(0)}%` : '--'}
              </div>
            </div>
            <div
              className="px-1 py-0.5 border text-center"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              title={`均值偏差: (${acceptanceSummary.meanXMm.toFixed(2)}, ${acceptanceSummary.meanYMm.toFixed(2)})mm · 总体RMS: ±${acceptanceSummary.rmsMm.toFixed(2)}mm · 最大: ${acceptanceSummary.maxRadialMm.toFixed(2)}mm`}
            >
              <div className="font-sans text-[8px]" style={{ color: 'var(--text-muted)' }}>±重复RMS</div>
              <div className="font-black" style={{ color: 'var(--text-primary)' }}>
                {acceptanceSummary.count > 0 ? `${acceptanceSummary.repeatabilityRmsMm.toFixed(2)}mm` : '--'}
              </div>
            </div>
          </div>

          {/* 验靶工具条 */}
          <div className="flex items-center justify-between gap-1 text-[9px]">
            <button
              type="button"
              onClick={() => setShowAcceptanceDetail((v) => !v)}
              className="wb-btn !py-0.5 !px-1.5 text-[8.5px]"
            >
              {showAcceptanceDetail ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
              <span>明细/手录</span>
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!hasVisionOffset}
                onClick={handleApplyVisionOffsetToXy}
                className="wb-btn !py-0.5 !px-1 text-[8.5px]"
                title="仅将视觉偏置叠加至当前 EE 填入上方 XY 框，不自动动车"
              >
                填XY
              </button>
              <button
                type="button"
                disabled={acceptanceSamples.length === 0}
                onClick={() => void handleCopyAcceptanceReport()}
                className="wb-btn !py-0.5 !px-1 text-[8.5px]"
                title="复制中文验靶统计报告"
              >
                <ClipboardCopy className="w-2.5 h-2.5" />
                <span>报告</span>
              </button>
              <button
                type="button"
                disabled={acceptanceSamples.length === 0}
                onClick={() => setAcceptanceSamples([])}
                className="wb-btn !py-0.5 !px-1 text-[8.5px]"
                title="清空验靶记录"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>

          {/* 折叠展开区：手录残差 + 最近 8 条明细 */}
          {showAcceptanceDetail && (
            <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="grid grid-cols-3 gap-1 font-mono-num">
                <input
                  type="number"
                  step={0.1}
                  value={manualEx}
                  onChange={(e) => setManualEx(Number(e.target.value) || 0)}
                  className="wb-input !py-0.5 !px-1 text-[9px] text-center"
                  title="手录 X 误差 ex (mm)"
                />
                <input
                  type="number"
                  step={0.1}
                  value={manualEy}
                  onChange={(e) => setManualEy(Number(e.target.value) || 0)}
                  className="wb-input !py-0.5 !px-1 text-[9px] text-center"
                  title="手录 Y 误差 ey (mm)"
                />
                <button
                  type="button"
                  onClick={handleRecordManualAcceptance}
                  className="wb-btn wb-btn-gold !py-0.5 !px-1 text-[8.5px] justify-center"
                >
                  手录记入
                </button>
              </div>

              {acceptanceSamples.length > 0 ? (
                <div className="max-h-24 overflow-y-auto space-y-0.5 font-mono-num tabular-nums text-[8.5px]">
                  {[...acceptanceSamples].reverse().slice(0, 8).map((s) => (
                    <div
                      key={s.id}
                      className="px-1 py-0.5 border flex items-center justify-between gap-1"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span
                        className="px-1 font-black shrink-0"
                        style={{
                          backgroundColor:
                            s.ringLevel === 1 ? '#22a06b' : s.ringLevel === 2 ? '#d4a843' : '#cc0000',
                          color: s.ringLevel === 2 ? '#141414' : '#f2e8d5',
                        }}
                      >
                        {s.ringLevel > 0 ? `${s.ringLevel}环` : '脱'}
                      </span>
                      <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                        ({s.errXMm >= 0 ? '+' : ''}{s.errXMm.toFixed(1)},{s.errYMm >= 0 ? '+' : ''}{s.errYMm.toFixed(1)}) r={s.radialMm.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAcceptanceSamples((prev) => prev.filter((item) => item.id !== s.id))}
                        className="px-0.5 opacity-60 hover:opacity-100 shrink-0"
                        title="删除此条"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[8.5px] text-center py-0.5" style={{ color: 'var(--text-muted)' }}>
                  暂无验靶记录（可在上方直接手录卡尺偏差）
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            disabled={!canMotion}
            onClick={() => void serial.sendScaraCtrl({ action: 'fold' })}
            className="wb-btn !py-1 text-[9.5px] justify-center"
            title="2.1 错峰收拢进 300×300 检具框"
          >
            <FolderClosed className="w-3 h-3" />
            <span>半错峰收拢</span>
          </button>
          <button
            type="button"
            disabled={!canMotion}
            onClick={() => void serial.sendScaraCtrl({ action: 'unfold' })}
            className="wb-btn !py-1 text-[9.5px] justify-center"
            title="半错峰展臂至作业待命位（~1.3s，自动归 0° 避让）"
          >
            <UnfoldVertical className="w-3 h-3" />
            <span>半错峰展臂</span>
          </button>
        </div>

        {/* 270° 储物盘四槽直测 */}
        <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[9.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            270° 储物盘舵机点动
          </div>
          <div className="grid grid-cols-4 gap-1 font-mono-num">
            {TRAY_SLOTS.map((s) => (
              <button
                key={s.slot}
                type="button"
                disabled={!canMotion}
                onClick={() => void serial.sendScaraCtrl({ action: 'tray', slot: s.slot, moveMs: 220 })}
                className={`wb-btn !py-1 !px-0.5 text-[9px] justify-center ${
                  scara && Math.abs(scara.trayDeg - s.deg) < 5 ? 'wb-btn-active' : ''
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Z 轴升降 (PE13) & 夹爪 (PA2) 点动 */}
        <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between text-[9.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <span>Z 轴升降 (PE13) &amp; 夹爪 (PA2)</span>
            <span className="font-mono-num text-[9px]" style={{ color: 'var(--text-muted)' }}>
              {scara ? `Z ${Math.round(scara.zMm)}mm · ${scara.gripperOpen ? '开' : '闭'}` : '--'}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1 font-mono-num">
            {LIFT_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={!canMotion}
                onClick={() => void serial.sendScaraCtrl({ action: 'lift', deg: p.deg, zMm: p.zMm, moveMs: 220 })}
                className={`wb-btn !py-1 !px-0.5 text-[8.5px] justify-center ${
                  scara && Math.abs(scara.zMm - p.zMm) < 4 ? 'wb-btn-active' : ''
                }`}
                title={`下发 SCARA_CTRL lift deg=${p.deg}° / z_mm=${p.zMm}mm`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1 font-mono-num">
            <button
              type="button"
              disabled={!canMotion}
              onClick={() => void serial.sendScaraCtrl({ action: 'grip', open: true, deg: 35, moveMs: 160 })}
              className={`wb-btn !py-1 !px-1 text-[9.5px] justify-center ${
                scara && scara.gripperOpen ? 'wb-btn-active' : ''
              }`}
              title="下发 SCARA_CTRL grip open=true deg=35°"
            >
              张开 35°
            </button>
            <button
              type="button"
              disabled={!canMotion}
              onClick={() => void serial.sendScaraCtrl({ action: 'grip', open: false, deg: 115, moveMs: 160 })}
              className={`wb-btn !py-1 !px-1 text-[9.5px] justify-center ${
                scara && !scara.gripperOpen ? 'wb-btn-active' : ''
              }`}
              title="下发 SCARA_CTRL grip open=false deg=115°"
            >
              夹紧 115°
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
