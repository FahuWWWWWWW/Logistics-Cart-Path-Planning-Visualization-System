import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  Crosshair,
  FolderClosed,
  Lock,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Trash2,
  UnfoldVertical,
} from 'lucide-react';
import {
  SCARA_FAULT_LABELS,
  SCARA_FSM_LABELS,
  SCARA_ONBOARD_ACTIONS,
  SCARA_RES_LABELS,
  ScaraCtrlAxis,
} from '../../types';
import { SCARA_PID_LIMITS } from '../../core/protocolSchema';
import { solveScara21IK } from '../../core/scaraKinematics';
import { useScaraState, useVisionSnapshot } from '../../core/telemetryStore';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';

const JOG_STEPS = [-15, -5, -1, 1, 5, 15] as const;
const TRAY_SLOTS: ReadonlyArray<{ slot: 0 | 1 | 2 | 3; label: string; deg: number }> = [
  { slot: 0, label: '0° 避让', deg: 0 },
  { slot: 1, label: '90° S1', deg: 90 },
  { slot: 2, label: '180° S2', deg: 180 },
  { slot: 3, label: '270° S3', deg: 270 },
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

interface WaveSample {
  errL: number;
  errR: number;
  tauL: number;
  tauR: number;
}

const MAX_WAVE_SAMPLES = 75; // 5Hz * 15s

/**
 * 2.1 并联 SCARA 双达妙 DM-J4310-2EC & 270° 储物盘实机统一 JSON 直控面板
 * - 所有运动与标定按钮在 RC_MANUAL / RC_ESTOP 下自动禁用；卸力/清错/停轨/查态始终放行
 * - 所有读数锁定 font-mono-num tabular-nums 固定格宽，杜绝 5Hz 遥测跳宽抖动
 */
export const ScaraLiveControlPanel: React.FC<ScaraLiveControlPanelProps> = ({ pickedXy = null }) => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const scara = useScaraState();
  const visionSnap = useVisionSnapshot();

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
  const [waveOpen, setWaveOpen] = useState(true);
  const [waveMode, setWaveMode] = useState<'err' | 'tau'>('err');
  const [waveSamples, setWaveSamples] = useState<WaveSample[]>([]);
  const lastPickNonceRef = useRef<number>(0);

  // 接收左侧 2D 蓝图点图选点结果（仅预填输入框 + 提示安全性，不自动发运动指令）
  useEffect(() => {
    if (!pickedXy || pickedXy.nonce === lastPickNonceRef.current) return;
    lastPickNonceRef.current = pickedXy.nonce;
    setXyX(pickedXy.x);
    setXyY(pickedXy.y);
  }, [pickedXy]);

  // 订阅 5Hz SCARA_STATE 更新双轴实时误差/力矩环形缓冲（15s）
  useEffect(() => {
    if (!scara) return;
    setWaveSamples((prev) => {
      const next = [
        ...prev,
        { errL: scara.errL, errR: scara.errR, tauL: scara.tauL, tauR: scara.tauR },
      ];
      return next.length > MAX_WAVE_SAMPLES ? next.slice(next.length - MAX_WAVE_SAMPLES) : next;
    });
  }, [scara]);

  const waveStats = useMemo(() => {
    let maxErr = 0;
    let maxTau = 0;
    for (const s of waveSamples) {
      maxErr = Math.max(maxErr, Math.abs(s.errL), Math.abs(s.errR));
      maxTau = Math.max(maxTau, Math.abs(s.tauL), Math.abs(s.tauR));
    }
    return { maxErr, maxTau };
  }, [waveSamples]);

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

        {/* M1(L) / M2(R) 双列固定宽读数 */}
        <div className="grid grid-cols-2 gap-1.5 font-mono-num tabular-nums text-[9.5px]">
          {(
            [
              {
                name: 'M1 左轴 (L)',
                online: scara?.onlineL ?? false,
                en: scara?.enL ?? false,
                deg: scara?.j1Deg,
                err: scara?.errL,
                tau: scara?.tauL,
                temp: scara?.tempL,
                state: scara?.stateL,
              },
              {
                name: 'M2 右轴 (R)',
                online: scara?.onlineR ?? false,
                en: scara?.enR ?? false,
                deg: scara?.j2Deg,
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
            EE <strong>{scara ? `${scara.xMm.toFixed(1)}, ${scara.yMm.toFixed(1)}` : '--'}</strong> mm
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
            className="wb-input !w-[40px] !py-0.5 !px-1 text-[9.5px] font-mono-num text-center shrink-0"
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

        {/* 双轴实时误差 / 力矩波形示波器 (15s @ 5Hz) */}
        <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between gap-1 text-[9.5px]">
            <button
              type="button"
              onClick={() => setWaveOpen((v) => !v)}
              className="inline-flex items-center gap-1 font-semibold cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Activity className="w-2.5 h-2.5" style={{ color: 'var(--cyan)' }} />
              <span>双轴实时波形 (15s)</span>
              {waveOpen ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
            </button>
            <div className="flex items-center gap-1">
              <div className="wb-segmented !shadow-none !border">
                <button
                  type="button"
                  onClick={() => setWaveMode('err')}
                  className={`wb-seg-btn !py-0 !px-1.5 text-[8.5px] ${waveMode === 'err' ? 'active' : ''}`}
                >
                  误差°
                </button>
                <button
                  type="button"
                  onClick={() => setWaveMode('tau')}
                  className={`wb-seg-btn !py-0 !px-1.5 text-[8.5px] ${waveMode === 'tau' ? 'active' : ''}`}
                >
                  力矩Nm
                </button>
              </div>
              <button
                type="button"
                onClick={() => setWaveSamples([])}
                className="p-0.5 cursor-pointer opacity-75 hover:opacity-100"
                title="清空波形缓冲"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>

          {waveOpen && (() => {
            const w = 260;
            const h = 58;
            const rawMax = waveMode === 'err' ? waveStats.maxErr : waveStats.maxTau;
            const yLimit = Math.max(waveMode === 'err' ? 1.0 : 0.25, rawMax * 1.15);
            const toPts = (sel: (s: WaveSample) => number) =>
              waveSamples
                .map((s, idx) => {
                  const px = waveSamples.length > 1 ? (idx / (MAX_WAVE_SAMPLES - 1)) * w : w;
                  const val = Math.max(-yLimit, Math.min(yLimit, sel(s)));
                  const py = h * 0.5 - (val / yLimit) * (h * 0.44);
                  return `${px.toFixed(1)},${py.toFixed(1)}`;
                })
                .join(' ');
            return (
              <div
                className="p-1 border space-y-0.5"
                style={{ backgroundColor: '#141414', borderColor: 'var(--border-strong)' }}
              >
                <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[54px] block">
                  <line x1={0} y1={h * 0.5} x2={w} y2={h * 0.5} stroke="rgba(242,232,213,0.22)" strokeDasharray="3 3" strokeWidth={1} />
                  <line x1={0} y1={h * 0.06} x2={w} y2={h * 0.06} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
                  <line x1={0} y1={h * 0.94} x2={w} y2={h * 0.94} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
                  {waveSamples.length >= 2 && (
                    <>
                      <polyline
                        fill="none"
                        stroke="#4ade80"
                        strokeWidth={1.5}
                        points={toPts((s) => (waveMode === 'err' ? s.errL : s.tauL))}
                      />
                      <polyline
                        fill="none"
                        stroke="#ffd166"
                        strokeWidth={1.5}
                        points={toPts((s) => (waveMode === 'err' ? s.errR : s.tauR))}
                      />
                    </>
                  )}
                  <text x={3} y={9} fill="rgba(242,232,213,0.55)" fontSize={7.5} fontFamily="monospace">
                    +{yLimit.toFixed(2)}
                  </text>
                  <text x={3} y={h - 3} fill="rgba(242,232,213,0.55)" fontSize={7.5} fontFamily="monospace">
                    -{yLimit.toFixed(2)}
                  </text>
                </svg>
                <div className="flex items-center justify-between text-[8.5px] font-mono-num tabular-nums px-0.5" style={{ color: 'var(--color-aged-paper)' }}>
                  <span className="inline-flex items-center gap-2">
                    <span style={{ color: '#4ade80' }}>━ M1(L)</span>
                    <span style={{ color: '#ffd166' }}>━ M2(R)</span>
                  </span>
                  <span>
                    Max|err| <strong>{waveStats.maxErr.toFixed(2)}°</strong> · Max|τ| <strong>{waveStats.maxTau.toFixed(2)}Nm</strong>
                  </span>
                </div>
              </div>
            );
          })()}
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

        {/* 来自『视觉』板块的闭环偏置快捷衔接条 */}
        <div
          className="px-1.5 py-1 border flex flex-col gap-1"
          style={{
            backgroundColor: hasVisionOffset ? 'rgba(34,160,107,0.08)' : 'var(--bg-surface)',
            borderColor: hasVisionOffset ? '#22a06b' : 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono-num tabular-nums">
            <span className="font-sans font-semibold" style={{ color: 'var(--text-secondary)' }}>
              视觉闭环偏置
            </span>
            <span style={{ color: hasVisionOffset ? 'var(--success)' : 'var(--text-muted)' }}>
              {hasVisionOffset
                ? `${visionTarget!.phys_x_mm! >= 0 ? '+' : ''}${visionTarget!.phys_x_mm!.toFixed(1)}, ${visionTarget!.phys_y_mm! >= 0 ? '+' : ''}${visionTarget!.phys_y_mm!.toFixed(1)} mm`
                : visionSnap.online
                  ? '搜索目标中…'
                  : '视觉离线'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              disabled={!hasVisionOffset}
              onClick={handleApplyVisionOffsetToXy}
              className="wb-btn !py-0.5 !px-1 text-[9.5px] justify-center"
              title="将实时视觉 (dx, dy) 叠加到当前实机 EE 坐标填入上方 XY 框（经 IK 预检后手动下发）"
            >
              叠加EE填入XY
            </button>
            <button
              type="button"
              disabled={!canMotion || !hasVisionOffset}
              onClick={handleSendDirectArmOffset}
              className="wb-btn wb-btn-cyan !py-0.5 !px-1 text-[9.5px] justify-center"
              title="将实时视觉物理偏差直接通过 ARM_OFFSET 帧下发给 STM32H7"
            >
              直发ARM_OFFSET
            </button>
          </div>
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
            <span>错峰折叠</span>
          </button>
          <button
            type="button"
            disabled={!canMotion}
            onClick={() => void serial.sendScaraCtrl({ action: 'unfold' })}
            className="wb-btn !py-1 text-[9.5px] justify-center"
            title="展臂至作业待命位"
          >
            <UnfoldVertical className="w-3 h-3" />
            <span>展臂</span>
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

        {/* 4 组板载动作 trigger */}
        <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[9.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            板载动作组演示 (run_action 0..3)
          </div>
          <div className="grid grid-cols-2 gap-1">
            {SCARA_ONBOARD_ACTIONS.map((a) => (
              <button
                key={a.id}
                type="button"
                disabled={!canMotion}
                onClick={() => void serial.sendScaraCtrl({ action: 'run_action', actionId: a.id })}
                className="wb-btn !py-1 !px-1.5 text-[9.5px] justify-start"
                title={a.code}
              >
                <Play className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">
                  {a.id} · {a.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
