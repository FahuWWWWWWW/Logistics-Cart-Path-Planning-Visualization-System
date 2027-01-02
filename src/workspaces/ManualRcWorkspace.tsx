import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Gamepad2,
  Lock,
  OctagonAlert,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldAlert,
} from 'lucide-react';
import { ManualVelFrame } from '../types';
import { MANUAL_VEL_LIMITS } from '../core/protocolSchema';
import { telemetryStore, useRcState } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';
import { ModuleManualButton } from '../components/ModuleManualModal';

const SEND_INTERVAL_MS = 80; // 12.5 Hz（对齐固件 10~15Hz 与 450ms 看门狗）
const MANUAL_TTL_MS = 450; // 配合 H7 平滑减速斜坡，抗无线串口偶发丢包（松键仍立即发 0 速）
const SBUS_POLL_INTERVAL_MS = 200; // 5 Hz 按需监视

// 1:1 对齐固件 bsp_sbus.h / chassis_manual_ctrl.h
const SBUS_MIN = 172;
const SBUS_MID = 992;
const SBUS_MAX = 1811;
const SBUS_SPAN = 820;
const SBUS_KNOB_SPAN = SBUS_MAX - SBUS_MIN; // 1639
const STICK_DEADBAND = 0.06; // CH3/CH4/CH1 摇杆死区 ±6%
const TRIM_DEADBAND = 0.15; // CH2 右摇杆上下 ±15% 死区（防打 CH1 转向误触）
const MANUAL_V_MIN_MPS = 0.15;
const MANUAL_V_MAX_MPS = 1.0;
const SPIN_KNOB_DEADBAND = 0.08; // VRB < 8% 视为 0 速静止，不空转
const SPIN_WZ_MIN_RADPS = 0.3;
const SPIN_WZ_MAX_RADPS = MANUAL_VEL_LIMITS.MAX_WZ; // 2.40 rad/s

type DriveKey = 'W' | 'S' | 'A' | 'D' | 'Q' | 'E';
type DriveMode = 'body' | 'spin_ccw' | 'spin_cw';

const CODE_TO_KEY: Record<string, DriveKey | undefined> = {
  KeyW: 'W',
  KeyS: 'S',
  KeyA: 'A',
  KeyD: 'D',
  KeyQ: 'Q',
  KeyE: 'E',
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normSbus(raw: number): number {
  return clamp((raw - SBUS_MID) / SBUS_SPAN, -1, 1);
}

function applyDeadband(norm: number, db: number): number {
  const abs = Math.abs(norm);
  if (abs <= db) return 0;
  const scaled = (abs - db) / (1 - db);
  return norm >= 0 ? scaled : -scaled;
}

function describeCh2Trim(
  rawCh2: number | null,
  swbPos: -1 | 0 | 1 | null,
  vrbSpinWz: number | null
): { active: boolean; text: string } {
  if (rawCh2 === null) return { active: false, text: '±15% 死区' };
  const trim = applyDeadband(normSbus(rawCh2), TRIM_DEADBAND);
  const isSpin = swbPos === 0 || swbPos === 1;
  if (trim === 0) {
    return {
      active: false,
      text: isSpin ? '±0.00 r/s (死区)' : '1.00× 基准 (死区)',
    };
  }
  if (isSpin) {
    if ((vrbSpinWz ?? 0) > 0) {
      return { active: true, text: `陀螺 ${trim >= 0 ? '+' : ''}${trim.toFixed(2)} r/s` };
    }
    return trim > 0
      ? { active: true, text: `点动陀螺 +${(trim * 1.5).toFixed(2)} r/s` }
      : { active: false, text: '陀螺 0.00 r/s' };
  }
  return trim > 0
    ? { active: true, text: `提速 ${(1 + 0.8 * trim).toFixed(2)}×` }
    : { active: true, text: `慢挪 ${(1 + 0.75 * trim).toFixed(2)}×` };
}

function knobSbus01(raw: number): number {
  return clamp((raw - SBUS_MIN) / SBUS_KNOB_SPAN, 0, 1);
}

function switch3Pos(raw: number): -1 | 0 | 1 {
  const n = normSbus(raw);
  if (n < -0.4) return -1;
  if (n > 0.4) return 1;
  return 0;
}

function computeSpinWzFromKnob(knob01: number): number {
  if (knob01 < SPIN_KNOB_DEADBAND) return 0;
  const ratio = (knob01 - SPIN_KNOB_DEADBAND) / (1 - SPIN_KNOB_DEADBAND);
  return SPIN_WZ_MIN_RADPS + ratio * (SPIN_WZ_MAX_RADPS - SPIN_WZ_MIN_RADPS);
}

function readCurrentAnchorYawDeg(): number {
  const tel = telemetryStore.telemetryCell.get();
  if (tel.hasPose && Number.isFinite(tel.yawDeg)) {
    return tel.yawDeg;
  }
  return 180;
}

function computeVelocity(
  activeKeys: Set<DriveKey>,
  speedMps: number,
  mode: DriveMode,
  spinWzRadps: number,
  anchorYawDeg: number
): { vx: number; vy: number; wz: number; frame: ManualVelFrame } {
  const fwd = (activeKeys.has('W') ? 1 : 0) - (activeKeys.has('S') ? 1 : 0);
  const left = (activeKeys.has('A') ? 1 : 0) - (activeKeys.has('D') ? 1 : 0);
  const ccw = (activeKeys.has('Q') ? 1 : 0) - (activeKeys.has('E') ? 1 : 0);

  const vLin = clamp(speedMps, 0.15, 0.8);
  const vLatMax = Math.min(vLin, MANUAL_VEL_LIMITS.MAX_VY);
  const wzMax = Math.min(MANUAL_VEL_LIMITS.MAX_WZ, Number((vLin * 3.0).toFixed(2)));

  if (mode !== 'body') {
    // 小陀螺模式（底层复用 H7 frame:"field" 实时 IMU 航向解耦）：
    // 1) 合速度统一钳位 ≤ 0.68m/s，数学保证任意基准角投影后不因单轴饱和而跑偏
    // 2) 以切入瞬间锁定的 anchorYawDeg 为正前基准投影至场地系
    const len = Math.hypot(fwd, left);
    const scale = len > 1e-6 ? vLatMax / len : 0;
    const vFwd = fwd * scale;
    const vLeft = left * scale;
    const rad = (anchorYawDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const baseWz = (mode === 'spin_ccw' ? 1 : -1) * clamp(spinWzRadps, 0, MANUAL_VEL_LIMITS.MAX_WZ);
    const wz = clamp(baseWz + ccw * wzMax, -MANUAL_VEL_LIMITS.MAX_WZ, MANUAL_VEL_LIMITS.MAX_WZ);
    return {
      vx: Number((vFwd * c - vLeft * s).toFixed(3)),
      vy: Number((vFwd * s + vLeft * c).toFixed(3)),
      wz: Number(wz.toFixed(3)),
      frame: 'field',
    };
  }
  // 车体有头系：+vx 前进 (W)，+vy 左横移 (A)，+wz 逆时针 (Q)
  return {
    vx: Number((fwd * vLin).toFixed(3)),
    vy: Number((left * vLatMax).toFixed(3)),
    wz: Number((ccw * wzMax).toFixed(3)),
    frame: 'body',
  };
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

interface StickPadProps {
  title: string;
  xLabel: string;
  yLabel: string;
  rawX: number | null;
  rawY: number | null;
  failsafe: boolean;
  deadbandX?: number;
  deadbandY?: number;
  note?: string;
  noteActive?: boolean;
}

/** 2D 墨黑高对比摇杆十字靶盘（支持独立 X/Y 死区虚线框，对齐固件 CH1~CH4 死区定义） */
const StickPad: React.FC<StickPadProps> = ({
  title,
  xLabel,
  yLabel,
  rawX,
  rawY,
  failsafe,
  deadbandX = STICK_DEADBAND,
  deadbandY = STICK_DEADBAND,
  note,
  noteActive = false,
}) => {
  const hasData = rawX !== null && rawY !== null;
  const nx = hasData ? normSbus(rawX) : 0;
  const ny = hasData ? normSbus(rawY) : 0;
  const inDeadband = Math.abs(nx) <= deadbandX && Math.abs(ny) <= deadbandY;
  const leftPct = 50 + nx * 44;
  const topPct = 50 - ny * 44;
  const dbWPct = deadbandX * 88;
  const dbHPct = deadbandY * 88;

  return (
    <div
      className="p-2.5 border-2 flex flex-col gap-2"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-display font-black tracking-wide truncate">{title}</span>
        <span
          className="px-1.5 py-0.5 text-[9.5px] font-mono-num font-bold border shrink-0"
          style={{
            backgroundColor: hasData && !inDeadband ? 'var(--color-poster-red)' : 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: hasData && !inDeadband ? 'var(--color-aged-paper)' : 'var(--text-muted)',
          }}
        >
          {hasData ? (inDeadband ? '死区' : '输出中') : '待查询'}
        </span>
      </div>

      {/* 十字靶盘（固定正方形，防止窄屏压扁） */}
      <div className="flex items-center justify-center">
        <div
          className="relative w-full max-w-[164px] aspect-square border-2 overflow-hidden"
          style={{ backgroundColor: 'var(--color-ink)', borderColor: 'var(--border-strong)' }}
        >
          {/* 中心十字准星 */}
          <div
            className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2"
            style={{ backgroundColor: 'rgba(242, 232, 213, 0.28)' }}
          />
          <div
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2"
            style={{ backgroundColor: 'rgba(242, 232, 213, 0.28)' }}
          />
          {/* 独立 X/Y 死区虚线框 */}
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border border-dashed"
            style={{
              width: `${Math.max(12, dbWPct)}%`,
              height: `${Math.max(12, dbHPct)}%`,
              borderColor: 'rgba(212, 168, 67, 0.75)',
            }}
            title={`固件死区 X ±${Math.round(deadbandX * 100)}% / Y ±${Math.round(deadbandY * 100)}%`}
          />
          {/* 落点方块 */}
          {hasData && (
            <>
              <div
                className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 border-2 transition-[left,top] duration-75"
                style={{
                  left: `${leftPct.toFixed(1)}%`,
                  top: `${topPct.toFixed(1)}%`,
                  backgroundColor: failsafe
                    ? 'var(--danger)'
                    : inDeadband
                      ? 'var(--color-gold)'
                      : 'var(--color-poster-red)',
                  borderColor: 'var(--color-aged-paper)',
                }}
              />
            </>
          )}
          <span
            className="absolute top-1 left-1/2 -translate-x-1/2 text-[8.5px] font-mono-num"
            style={{ color: 'rgba(242, 232, 213, 0.5)' }}
          >
            +100%
          </span>
          <span
            className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[8.5px] font-mono-num"
            style={{ color: 'rgba(242, 232, 213, 0.5)' }}
          >
            -100%
          </span>
        </div>
      </div>

      {/* 轴向原始值与百分比（定宽 tabular-nums） */}
      <div className="grid grid-cols-2 gap-1.5 font-mono-num tabular-nums text-[10px]">
        <div
          className="px-2 py-1 border flex items-center justify-between gap-1"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="truncate" style={{ color: 'var(--text-muted)' }}>
            {xLabel}
          </span>
          <span className="font-black whitespace-nowrap">
            {hasData ? `${rawX} (${nx >= 0 ? '+' : ''}${Math.round(nx * 100)}%)` : '----'}
          </span>
        </div>
        <div
          className="px-2 py-1 border flex items-center justify-between gap-1"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="truncate" style={{ color: 'var(--text-muted)' }}>
            {yLabel}
          </span>
          <span className="font-black whitespace-nowrap">
            {hasData ? `${rawY} (${ny >= 0 ? '+' : ''}${Math.round(ny * 100)}%)` : '----'}
          </span>
        </div>
      </div>

      {note && (
        <div
          className="px-2 py-0.5 border font-mono-num text-[9.5px] font-bold text-center truncate"
          style={{
            backgroundColor: noteActive ? 'rgba(204,0,0,0.1)' : 'var(--bg-surface)',
            borderColor: noteActive ? 'var(--color-poster-red)' : 'var(--border-subtle)',
            color: noteActive ? 'var(--color-poster-red)' : 'var(--text-muted)',
          }}
        >
          {note}
        </div>
      )}
    </div>
  );
};

interface SwitchRowProps {
  chLabel: string;
  raw: number | null;
  options: [
    { pos: -1; label: string; danger?: boolean },
    { pos: 0; label: string; danger?: boolean },
    { pos: 1; label: string; danger?: boolean },
  ];
}

/** 三段拨杆档位高亮行（阈值 ±0.40，严格对齐 BSP_Sbus_GetSwitch3） */
const SwitchRow: React.FC<SwitchRowProps> = ({ chLabel, raw, options }) => {
  const pos = raw !== null ? switch3Pos(raw) : null;

  return (
    <div
      className="px-2.5 py-2 border-2 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
    >
      <div className="flex items-center justify-between sm:w-[146px] shrink-0 gap-2">
        <span className="font-display text-[11px] font-black whitespace-nowrap">{chLabel}</span>
        <span
          className="font-mono-num tabular-nums text-[10.5px] font-bold w-[36px] text-right"
          style={{ color: raw !== null ? 'var(--text-primary)' : 'var(--text-muted)' }}
        >
          {raw !== null ? raw : '----'}
        </span>
      </div>

      <div className="flex-1 grid grid-cols-3 gap-1">
        {options.map((opt) => {
          const active = pos === opt.pos;
          return (
            <div
              key={opt.pos}
              className="py-1 px-1.5 border text-center text-[10px] font-black whitespace-nowrap truncate"
              style={{
                backgroundColor: active
                  ? opt.danger
                    ? 'var(--color-poster-red)'
                    : 'var(--color-ink)'
                  : 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: active
                  ? opt.danger
                    ? 'var(--color-aged-paper)'
                    : 'var(--color-gold)'
                  : 'var(--text-muted)',
              }}
            >
              {opt.label}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/**
 * 独立懒加载子工作台 · WS-05 HT-10A 遥控监视与应急挪车台 (WASD / MANUAL_VEL / SBUS 10 通道)
 * - 不含虚拟车入口与顶部里程计 KPI（真机直连核对遥控器与应急挪车）
 * - 不订阅 10Hz 遥测，切离工作台自动停键盘遥控、发全零停车并停 SBUS 轮询，零冗余开销
 * - 右栏 1:1 映射 HT-10A 10 通道物理布局：双摇杆 2D 靶盘 + 四拨杆三段档位 + 双旋钮进度条
 */
const ManualRcWorkspace: React.FC = () => {
  const { serial } = useComm();
  const {
    isConnected,
    isReadonlyObserver,
    isRcOverride,
    rcMode,
    isMockSession,
    claimControl,
    sendManualVel,
    emergencyStop,
    sendReqRc,
  } = serial;
  const rcState = useRcState();

  const [driveEnabled, setDriveEnabled] = useState(false);
  const [driveMode, setDriveMode] = useState<DriveMode>('body');
  const [speedMps, setSpeedMps] = useState(0.35);
  const [spinWzRadps, setSpinWzRadps] = useState(0); // 默认 0.00，拧动滑块才开始自转
  const [anchorYawDeg, setAnchorYawDeg] = useState(180);
  const [sbusLive, setSbusLive] = useState(false);

  const isSpinMode = driveMode !== 'body';
  const targetFrame: ManualVelFrame = isSpinMode ? 'field' : 'body';

  const [activeKeysView, setActiveKeysView] = useState<string[]>([]);
  const [currentVel, setCurrentVel] = useState({ vx: 0, vy: 0, wz: 0 });

  const heldKbRef = useRef<Set<DriveKey>>(new Set());
  const heldPadRef = useRef<DriveKey | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasMovingRef = useRef(false);

  const canDrive = isConnected && !isReadonlyObserver && !isRcOverride;

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const getMergedKeys = useCallback((): Set<DriveKey> => {
    const merged = new Set<DriveKey>(heldKbRef.current);
    if (heldPadRef.current) merged.add(heldPadRef.current);
    return merged;
  }, []);

  const sendStopOnce = useCallback(
    (frameToSend: ManualVelFrame) => {
      if (wasMovingRef.current) {
        wasMovingRef.current = false;
        void sendManualVel(0, 0, 0, frameToSend, MANUAL_TTL_MS, true);
      }
      setCurrentVel({ vx: 0, vy: 0, wz: 0 });
    },
    [sendManualVel]
  );

  const flushVelocity = useCallback(() => {
    if (!canDrive) {
      stopTimer();
      heldKbRef.current.clear();
      heldPadRef.current = null;
      setActiveKeysView([]);
      setCurrentVel({ vx: 0, vy: 0, wz: 0 });
      return;
    }
    const keys = getMergedKeys();
    setActiveKeysView(Array.from(keys));
    const hasSpin = isSpinMode && spinWzRadps > 0.01;
    if (keys.size === 0 && !hasSpin) {
      stopTimer();
      sendStopOnce(targetFrame);
      return;
    }
    const vel = computeVelocity(keys, speedMps, driveMode, spinWzRadps, anchorYawDeg);
    wasMovingRef.current = true;
    setCurrentVel({ vx: vel.vx, vy: vel.vy, wz: vel.wz });
    void sendManualVel(vel.vx, vel.vy, vel.wz, vel.frame, MANUAL_TTL_MS, true);
  }, [
    anchorYawDeg,
    canDrive,
    driveMode,
    getMergedKeys,
    isSpinMode,
    sendManualVel,
    sendStopOnce,
    speedMps,
    spinWzRadps,
    stopTimer,
    targetFrame,
  ]);

  const flushVelocityRef = useRef(flushVelocity);
  flushVelocityRef.current = flushVelocity;

  const ensureDriveLoop = useCallback(() => {
    flushVelocityRef.current();
    const shouldLoop = getMergedKeys().size > 0 || (isSpinMode && spinWzRadps > 0.01);
    if (timerRef.current === null && shouldLoop && canDrive) {
      timerRef.current = setInterval(() => {
        flushVelocityRef.current();
      }, SEND_INTERVAL_MS);
    }
  }, [canDrive, getMergedKeys, isSpinMode, spinWzRadps]);

  const ensureDriveLoopRef = useRef(ensureDriveLoop);
  ensureDriveLoopRef.current = ensureDriveLoop;

  const hardStopAndClear = useCallback(() => {
    stopTimer();
    heldKbRef.current.clear();
    heldPadRef.current = null;
    setActiveKeysView([]);
    sendStopOnce(targetFrame);
  }, [sendStopOnce, stopTimer, targetFrame]);

  const hardStopRef = useRef(hardStopAndClear);
  hardStopRef.current = hardStopAndClear;

  const emergencyStopRef = useRef(emergencyStop);
  emergencyStopRef.current = emergencyStop;

  const handleSelectDriveMode = useCallback(
    (nextMode: DriveMode) => {
      hardStopRef.current();
      if (nextMode !== 'body' && driveMode === 'body') {
        setAnchorYawDeg(readCurrentAnchorYawDeg());
        setSpinWzRadps(0); // 刚切入小陀螺默认 0 速，不突然原地空转
      } else if (nextMode === 'body') {
        setSpinWzRadps(0);
      }
      setDriveMode(nextMode);
    },
    [driveMode]
  );

  // 小陀螺滑块 > 0 时自动启动 80ms 维持循环；归零时自动停转并补发全零停车
  useEffect(() => {
    if (!canDrive) return;
    if (isSpinMode && spinWzRadps > 0.01) {
      ensureDriveLoopRef.current();
    } else if (wasMovingRef.current && heldKbRef.current.size === 0 && !heldPadRef.current) {
      flushVelocityRef.current();
    }
  }, [canDrive, isSpinMode, spinWzRadps, driveMode, anchorYawDeg]);

  // 断连、降级为只读或遥控器接管：立刻刹停、陀螺转速归零并关闭键盘遥控
  useEffect(() => {
    if (!canDrive && (driveEnabled || spinWzRadps > 0)) {
      hardStopRef.current();
      setSpinWzRadps(0);
      if (driveEnabled) setDriveEnabled(false);
    }
  }, [canDrive, driveEnabled, spinWzRadps]);

  // 窗口失焦 / 页面隐藏 / 组件卸载：固定 [] 依赖，彻底避免被 10Hz 遥测重渲染误杀定时器与清键
  useEffect(() => {
    const onBlur = () => {
      if (heldKbRef.current.size > 0 || heldPadRef.current || wasMovingRef.current) {
        hardStopRef.current();
        setSpinWzRadps(0);
      }
    };
    const onVis = () => {
      if (document.hidden) onBlur();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      hardStopRef.current();
    };
  }, []);

  // 键盘捕获阶段监听：仅随 [driveEnabled, canDrive] 重建，避免与全局 Space 物理仿真快捷键冲突
  useEffect(() => {
    if (!driveEnabled || !canDrive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        hardStopRef.current();
        setSpinWzRadps(0);
        void emergencyStopRef.current();
        return;
      }

      const key = CODE_TO_KEY[e.code];
      if (!key) return;
      e.preventDefault();
      e.stopPropagation();
      if (!heldKbRef.current.has(key)) {
        heldKbRef.current.add(key);
        ensureDriveLoopRef.current();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = CODE_TO_KEY[e.code];
      if (!key) return;
      if (heldKbRef.current.has(key)) {
        e.preventDefault();
        e.stopPropagation();
        heldKbRef.current.delete(key);
        flushVelocityRef.current();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [driveEnabled, canDrive]);

  // 按需 5Hz 监视 SBUS 10 通道（精确依赖原始布尔值与稳定回调，切离卸载或断连自动停止）
  useEffect(() => {
    if (!sbusLive || !isConnected) return;
    void sendReqRc(true);
    const id = setInterval(() => {
      void sendReqRc(true);
    }, SBUS_POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [sbusLive, isConnected, sendReqRc]);

  useEffect(() => {
    if (!isConnected && sbusLive) {
      setSbusLive(false);
    }
  }, [isConnected, sbusLive]);

  const bindPad = (key: DriveKey) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!canDrive) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      heldPadRef.current = key;
      ensureDriveLoop();
    },
    onPointerUp: () => {
      if (heldPadRef.current === key) {
        heldPadRef.current = null;
        flushVelocity();
      }
    },
    onPointerCancel: () => {
      if (heldPadRef.current === key) {
        heldPadRef.current = null;
        flushVelocity();
      }
    },
    onPointerLeave: () => {
      if (heldPadRef.current === key) {
        heldPadRef.current = null;
        flushVelocity();
      }
    },
  });

  const isKeyActive = (key: DriveKey) => activeKeysView.includes(key);
  const linkedWz = Math.min(MANUAL_VEL_LIMITS.MAX_WZ, Number((speedMps * 3.0).toFixed(2)));

  // 提取 10 通道原始值（0-based 对齐 chassis_manual_ctrl.h）
  const chRaw = (idx: number): number | null =>
    rcState ? (rcState.ch[idx] ?? SBUS_MID) : null;
  const vraRaw = chRaw(8);
  const vra01 = vraRaw !== null ? knobSbus01(vraRaw) : null;
  const vraVel = vra01 !== null ? MANUAL_V_MIN_MPS + vra01 * (MANUAL_V_MAX_MPS - MANUAL_V_MIN_MPS) : null;
  const vrbRaw = chRaw(9);
  const vrb01 = vrbRaw !== null ? knobSbus01(vrbRaw) : null;
  const vrbGroup = vrb01 !== null ? Math.min(3, Math.floor(vrb01 * 4)) : null;
  const vrbSpinWz = vrb01 !== null ? computeSpinWzFromKnob(vrb01) : null;
  const swbRaw = chRaw(5);
  const swbPos = swbRaw !== null ? switch3Pos(swbRaw) : null;
  const ch2TrimInfo = describeCh2Trim(chRaw(1), swbPos, vrbSpinWz);
  const isRcManualActive = rcState?.mode === 'RC_MANUAL';

  return (
    <div
      className="flex-1 min-w-0 min-h-0 overflow-y-auto xl:overflow-hidden p-3 flex flex-col gap-2.5"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 1. 顶部构成主义精简报头 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-4 shrink-0"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="con-agitprop-tag text-[11px]">WS-05</span>
          <h2 className="font-display text-sm sm:text-base font-black tracking-wide truncate">
            HT-10A 遥控监视与应急挪车台
          </h2>
          <span
            className={`wb-badge text-[10px] ${
              isConnected
                ? isMockSession
                  ? 'wb-badge-cyan'
                  : 'wb-badge-success'
                : 'wb-badge-warning'
            }`}
          >
            {isConnected ? (isMockSession ? 'MOCK ONLINE' : 'H7 ONLINE') : 'OFFLINE'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ModuleManualButton manualId="manual-rc-sbus" compact={false} />
          {!isConnected && (
            <span className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
              请先在「WS-01 路径 → 实车联调」连接 H7 串口
            </span>
          )}
          {isConnected && isReadonlyObserver && (
            <button
              type="button"
              onClick={() => void claimControl()}
              className="wb-btn wb-btn-primary text-xs !py-1 !px-2.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>接管主控</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. 主双栏控制台：左 4 列（紧凑键盘 / 点动应急挪车），右 8 列（HT-10A 物理分组监视） */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
        {/* 左栏（4 列）：MANUAL_VEL 键盘/点动遥控 */}
        <section
          className="xl:col-span-4 min-h-0 p-3 border-[3px] flex flex-col gap-2.5 overflow-y-auto"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '4px 4px 0 var(--border-strong)',
          }}
        >
          <div
            className="flex items-center justify-between gap-2 pb-2 border-b-2 shrink-0"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Gamepad2 className="w-4 h-4 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
              <h3 className="font-display text-xs sm:text-sm font-black truncate">
                键盘 / 点动应急挪车
              </h3>
            </div>
            <span
              className={`wb-badge font-mono-num text-[10px] w-[62px] justify-center whitespace-nowrap shrink-0 ${
                isRcOverride
                  ? rcMode === 'RC_ESTOP'
                    ? 'wb-badge-danger'
                    : 'wb-badge-warning'
                  : driveEnabled && canDrive
                    ? 'wb-badge-danger'
                    : isReadonlyObserver && isConnected
                      ? 'wb-badge-warning'
                      : ''
              }`}
            >
              {!isConnected
                ? '离线'
                : isRcOverride
                  ? rcMode === 'RC_ESTOP'
                    ? 'RC急停'
                    : 'RC接管'
                  : isReadonlyObserver
                    ? '只读锁'
                    : driveEnabled
                      ? 'ACTIVE'
                      : 'OFF'}
            </span>
          </div>

          {isRcOverride && (
            <div
              className="px-2 py-1.5 border-2 text-[10.5px] font-bold flex items-center gap-1.5 shrink-0"
              style={{
                backgroundColor: rcMode === 'RC_ESTOP' ? 'var(--color-poster-red)' : 'var(--warning-soft)',
                borderColor: 'var(--border-strong)',
                color: rcMode === 'RC_ESTOP' ? 'var(--color-aged-paper)' : 'var(--color-ink)',
              }}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>
                航模遥控器最高权限接管中 ({rcMode}) · 已锁定电脑键盘与点动输入
              </span>
            </div>
          )}

          {isConnected && isReadonlyObserver && (
            <div
              className="px-2 py-1.5 border-2 text-[10.5px] flex items-center justify-between gap-2 shrink-0"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning)',
                color: 'var(--color-ink)',
              }}
            >
              <span className="flex items-center gap-1 min-w-0">
                <Lock className="w-3 h-3 shrink-0" />
                <span>只读围观态，接管主控后方可挪车。</span>
              </span>
              <button
                type="button"
                onClick={() => void claimControl()}
                className="wb-btn wb-btn-primary !py-0.5 !px-2 text-[10px] shrink-0"
              >
                接管
              </button>
            </div>
          )}

          {/* 启用开关 + 三段模式切换（车体系 / 逆转陀螺 / 顺转陀螺） */}
          <div className="flex flex-col gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!canDrive}
              onClick={() => {
                if (driveEnabled) {
                  hardStopAndClear();
                  setSpinWzRadps(0);
                  setDriveEnabled(false);
                } else {
                  setDriveEnabled(true);
                }
              }}
              className={`wb-btn w-full text-[11px] !py-1.5 whitespace-nowrap ${
                driveEnabled ? 'wb-btn-danger' : 'wb-btn-primary'
              }`}
              title="启用后捕获阶段接管 WASD/QE 与 Space（急停），输入框打字自动屏蔽"
            >
              <span>{driveEnabled ? '停止键盘遥控' : '启用键盘遥控'}</span>
            </button>

            <div className="wb-segmented grid grid-cols-3 w-full">
              <button
                type="button"
                onClick={() => handleSelectDriveMode('body')}
                className={`wb-seg-btn !py-1 !px-1.5 !text-[10px] ${driveMode === 'body' ? 'active' : ''}`}
                title="车体有头系：W前 / S后 / A左 / D右 / Q逆 / E顺"
              >
                车体系
              </button>
              <button
                type="button"
                onClick={() => handleSelectDriveMode('spin_ccw')}
                className={`wb-seg-btn !py-1 !px-1.5 !text-[10px] ${driveMode === 'spin_ccw' ? 'active' : ''}`}
                title="逆时针小陀螺：锁定切入瞬间车头朝向为正前，旋转滑块默认 0 不空转"
              >
                逆转陀螺
              </button>
              <button
                type="button"
                onClick={() => handleSelectDriveMode('spin_cw')}
                className={`wb-seg-btn !py-1 !px-1.5 !text-[10px] ${driveMode === 'spin_cw' ? 'active' : ''}`}
                title="顺时针小陀螺：锁定切入瞬间车头朝向为正前，旋转滑块默认 0 不空转"
              >
                顺转陀螺
              </button>
            </div>
          </div>

          {/* 平移速度滑块 */}
          <div className="space-y-1 shrink-0">
            <div className="flex items-center justify-between text-[10.5px] font-mono-num tabular-nums">
              <span className="font-bold" style={{ color: 'var(--text-muted)' }}>
                {isSpinMode ? '平移线速 (合速≤0.68)' : '线速 / 联动角速'}
              </span>
              <span className="font-black whitespace-nowrap">
                {isSpinMode
                  ? `${Math.min(speedMps, MANUAL_VEL_LIMITS.MAX_VY).toFixed(2)} m/s`
                  : `${speedMps.toFixed(2)} m/s · ${linkedWz.toFixed(2)} r/s`}
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={isSpinMode ? MANUAL_VEL_LIMITS.MAX_VY : 0.8}
              step={0.05}
              value={isSpinMode ? Math.min(speedMps, MANUAL_VEL_LIMITS.MAX_VY) : speedMps}
              onChange={(e) => setSpeedMps(parseFloat(e.target.value))}
              className="wb-range w-full"
            />
          </div>

          {/* 小陀螺专属：独立自转角速度滑块（默认 0.00 静止）+ 锁定车头基准 */}
          {isSpinMode && (
            <div
              className="p-2 border-2 space-y-1.5 shrink-0"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: spinWzRadps > 0.01 ? 'var(--color-poster-red)' : 'var(--border-strong)',
              }}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px] font-mono-num tabular-nums">
                <span className="font-bold" style={{ color: 'var(--text-muted)' }}>
                  陀螺转速 ({driveMode === 'spin_ccw' ? '逆转' : '顺转'})
                </span>
                <span
                  className="font-black whitespace-nowrap"
                  style={{ color: spinWzRadps > 0.01 ? 'var(--accent-text)' : 'var(--text-primary)' }}
                >
                  {spinWzRadps > 0.01
                    ? `${driveMode === 'spin_ccw' ? '+' : '-'}${spinWzRadps.toFixed(2)} rad/s`
                    : '0.00 (静止)'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={SPIN_WZ_MAX_RADPS}
                step={0.1}
                disabled={!canDrive}
                value={spinWzRadps}
                onChange={(e) => setSpinWzRadps(parseFloat(e.target.value))}
                className="wb-range w-full"
              />
              <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono-num tabular-nums">
                <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                  正前基准: <strong style={{ color: 'var(--text-primary)' }}>{anchorYawDeg.toFixed(1)}°</strong>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAnchorYawDeg(readCurrentAnchorYawDeg())}
                    className="wb-btn !py-0.5 !px-1.5 text-[9.5px]"
                    title="以车体当前 IMU 航向角重新锁定小陀螺正前方向"
                  >
                    重锁车头
                  </button>
                  <button
                    type="button"
                    disabled={spinWzRadps <= 0.01}
                    onClick={() => setSpinWzRadps(0)}
                    className="wb-btn !py-0.5 !px-1.5 text-[9.5px]"
                    title="将陀螺转速归零停转"
                  >
                    归零停转
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 定宽实时速度指令条 */}
          <div
            className="grid grid-cols-3 gap-1.5 px-2 py-1.5 border-2 text-[10.5px] font-mono-num tabular-nums text-center shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
          >
            <div>
              <div className="text-[9px] font-bold" style={{ color: 'var(--text-muted)' }}>
                VX
              </div>
              <div
                className="font-black"
                style={{
                  color: Math.abs(currentVel.vx) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.vx >= 0 ? '+' : ''}
                {currentVel.vx.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold" style={{ color: 'var(--text-muted)' }}>
                VY
              </div>
              <div
                className="font-black"
                style={{
                  color: Math.abs(currentVel.vy) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.vy >= 0 ? '+' : ''}
                {currentVel.vy.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9px] font-bold" style={{ color: 'var(--text-muted)' }}>
                WZ
              </div>
              <div
                className="font-black"
                style={{
                  color: Math.abs(currentVel.wz) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.wz >= 0 ? '+' : ''}
                {currentVel.wz.toFixed(2)}
              </div>
            </div>
          </div>

          {/* 紧凑 3×3 Pointer 点动方向垫 */}
          <div className="flex-1 min-h-[180px] grid grid-cols-3 grid-rows-3 gap-1.5 select-none">
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('Q')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('Q') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住逆时针旋转 (Q)"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Q 逆转</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('W')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('W') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={isSpinMode ? '按住沿锁定基准前进 (W)' : '按住前进 (W)'}
            >
              <ArrowUp className="w-4 h-4" />
              <span>{isSpinMode ? 'W 基准前' : 'W 前进'}</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('E')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('E') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住顺时针旋转 (E)"
            >
              <RotateCw className="w-4 h-4" />
              <span>E 顺转</span>
            </button>

            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('A')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('A') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={isSpinMode ? '按住沿锁定基准左横移 (A)' : '按住左横移 (A)'}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isSpinMode ? 'A 基准左' : 'A 左移'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                hardStopAndClear();
                setSpinWzRadps(0);
                void emergencyStop();
              }}
              className="wb-btn wb-btn-danger flex-col !gap-0.5 text-[10.5px] font-black"
              title="立即停车并发送最高优先级急停 (Space)"
            >
              <OctagonAlert className="w-4 h-4" />
              <span>急停</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('D')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('D') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={isSpinMode ? '按住沿锁定基准右横移 (D)' : '按住右横移 (D)'}
            >
              <ArrowRight className="w-4 h-4" />
              <span>{isSpinMode ? 'D 基准右' : 'D 右移'}</span>
            </button>

            <div
              className="flex flex-col items-center justify-center border border-dashed text-[9.5px] font-mono-num text-center px-1"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span className="font-bold">
                {driveMode === 'spin_ccw' ? '逆转陀螺' : driveMode === 'spin_cw' ? '顺转陀螺' : '车体系'}
              </span>
              <span>12.5Hz</span>
            </div>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('S')}
              className={`wb-btn flex-col !gap-0.5 text-[10.5px] font-mono-num ${isKeyActive('S') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={isSpinMode ? '按住沿锁定基准后退 (S)' : '按住后退 (S)'}
            >
              <ArrowDown className="w-4 h-4" />
              <span>{isSpinMode ? 'S 基准后' : 'S 后退'}</span>
            </button>
            <div
              className="flex flex-col items-center justify-center border border-dashed text-[9.5px] font-mono-num text-center px-1"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span className="font-bold">Space</span>
              <span>失焦刹停</span>
            </div>
          </div>

          <div
            className="mt-auto text-[10px] font-mono-num leading-snug pt-1 border-t shrink-0"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            发送帧：`MANUAL_VEL` · 看门狗 {MANUAL_TTL_MS}ms · 切离本页自动归零
          </div>
        </section>

        {/* 右栏（8 列）：HT-10A SBUS 10 通道物理分组视图 */}
        <section
          className="xl:col-span-8 min-h-0 p-3 border-[3px] flex flex-col gap-2.5 overflow-y-auto"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '4px 4px 0 var(--border-strong)',
          }}
        >
          {/* 顶部操作条 */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 shrink-0"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="w-4 h-4 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
              <h3 className="font-display text-xs sm:text-sm font-black truncate">
                HT-10A 物理分组监视 (REQ_RC / RC_STATE)
              </h3>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => void sendReqRc(false)}
                className="wb-btn !py-1 !px-2.5 text-[11px] whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>单次查询</span>
              </button>
              <button
                type="button"
                disabled={!isConnected}
                onClick={() => setSbusLive((v) => !v)}
                className={`wb-btn !py-1 !px-2.5 text-[11px] whitespace-nowrap ${
                  sbusLive ? 'wb-btn-cyan' : ''
                }`}
                title="按 5Hz 实时轮询 REQ_RC 监视摇杆与拨杆，切离工作台或断连自动停止"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${sbusLive ? 'animate-spin' : ''}`} />
                <span>{sbusLive ? '5Hz 监视中' : '5Hz 实时监视'}</span>
              </button>
            </div>
          </div>

          {/* 5 格定宽状态胶囊 */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 shrink-0 font-mono-num tabular-nums">
            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between"
              style={{
                backgroundColor: rcState?.failsafe ? 'var(--color-poster-red)' : 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: rcState?.failsafe ? 'var(--color-aged-paper)' : 'var(--text-primary)',
              }}
            >
              <span className="text-[9.5px] font-bold opacity-75">链路状态</span>
              <span
                className="text-xs font-black mt-0.5"
                style={{
                  color: !rcState
                    ? 'var(--text-muted)'
                    : rcState.failsafe
                      ? 'var(--color-aged-paper)'
                      : rcState.online
                        ? 'var(--success)'
                        : 'var(--text-muted)',
                }}
              >
                {rcState
                  ? rcState.online
                    ? rcState.failsafe
                      ? 'FAILSAFE'
                      : 'ONLINE'
                    : 'OFFLINE'
                  : '待查询'}
              </span>
            </div>

            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <span className="text-[9.5px] font-bold opacity-75">反相 (RX_INV)</span>
              <span className="text-xs font-black mt-0.5">
                {rcState ? (rcState.rxInv ? '1 (反相)' : '0 (正相)') : '--'}
              </span>
            </div>

            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <span className="text-[9.5px] font-bold opacity-75">控制模式</span>
              <span className="text-xs font-black mt-0.5" style={{ color: 'var(--accent-text)' }}>
                {rcState ? rcState.mode : '--'}
              </span>
            </div>

            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <span className="text-[9.5px] font-bold opacity-75">运动模式</span>
              <span className="text-xs font-black mt-0.5">
                {rcState ? (rcState.frame === 'field' ? 'SPIN 小陀螺' : 'BODY 车体') : '--'}
              </span>
            </div>

            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between col-span-2 sm:col-span-1"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <span className="text-[9.5px] font-bold opacity-75">油门 / 帧数</span>
              <span className="text-xs font-black mt-0.5 whitespace-nowrap">
                {rcState ? `${rcState.speedPct}% · #${rcState.frames}` : '--% · #0'}
              </span>
            </div>
          </div>

          {/* 物理分组区：双摇杆 + 四拨杆 + 双旋钮 */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-2.5 content-start">
            {/* 双摇杆 2D 十字靶盘 (左手平动 CH3/CH4 + 右手转向 CH1 / 调速 CH2) */}
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <StickPad
                title="左摇杆 · 平动控制"
                xLabel="CH4 左右"
                yLabel="CH3 前后"
                rawX={chRaw(3)}
                rawY={chRaw(2)}
                deadbandX={STICK_DEADBAND}
                deadbandY={STICK_DEADBAND}
                note="切入 MANUAL 须 CH3/CH4/CH1 回中解锁"
                failsafe={Boolean(rcState?.failsafe)}
              />
              <StickPad
                title="右摇杆 · 转向 / 调速"
                xLabel="CH1 转向"
                yLabel="CH2 调速"
                rawX={chRaw(0)}
                rawY={chRaw(1)}
                deadbandX={STICK_DEADBAND}
                deadbandY={TRIM_DEADBAND}
                note={ch2TrimInfo.text}
                noteActive={ch2TrimInfo.active}
                failsafe={Boolean(rcState?.failsafe)}
              />
            </div>

            {/* 四拨杆三段档位高亮 (CH5~CH8) */}
            <div className="lg:col-span-6 flex flex-col gap-2">
              <SwitchRow
                chLabel="CH5 · SWA 模式"
                raw={chRaw(4)}
                options={[
                  { pos: -1, label: 'AUTO' },
                  { pos: 0, label: 'MANUAL' },
                  { pos: 1, label: 'ESTOP', danger: true },
                ]}
              />
              <SwitchRow
                chLabel="CH6 · SWB 陀螺档"
                raw={chRaw(5)}
                options={[
                  { pos: -1, label: '车体系' },
                  { pos: 0, label: '逆转陀螺' },
                  { pos: 1, label: '顺转陀螺' },
                ]}
              />
              <SwitchRow
                chLabel="CH7 · SWC 启停"
                raw={chRaw(6)}
                options={[
                  { pos: -1, label: '待机' },
                  { pos: 0, label: '中位' },
                  { pos: 1, label: '启停触发' },
                ]}
              />
              <SwitchRow
                chLabel="CH8 · SWD 雷达齿条"
                raw={chRaw(7)}
                options={[
                  { pos: -1, label: '收回' },
                  { pos: 0, label: '保持' },
                  { pos: 1, label: '伸出' },
                ]}
              />
            </div>

            {/* 双旋钮进度条 (CH9~CH10) */}
            <div className="lg:col-span-12 grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono-num tabular-nums">
              {/* CH9 · VRA 速度倍率 */}
              <div
                className="p-2.5 border-2 flex flex-col gap-1.5"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-display font-black">CH9 · VRA 速度倍率</span>
                  <span className="font-black whitespace-nowrap">
                    {vra01 !== null && vraVel !== null
                      ? `${Math.round(vra01 * 100)}% · ${vraVel.toFixed(2)} m/s`
                      : '--% · -.-- m/s'}
                  </span>
                </div>
                <div
                  className="relative h-3.5 border-2 overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
                >
                  {vra01 !== null && (
                    <div
                      className="absolute inset-y-0 left-0 transition-[width] duration-75"
                      style={{
                        width: `${(vra01 * 100).toFixed(1)}%`,
                        backgroundColor: 'var(--color-poster-red)',
                      }}
                    />
                  )}
                </div>
                <div
                  className="flex items-center justify-between text-[9.5px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>0.15 m/s (172)</span>
                  <span>原始: {vraRaw !== null ? vraRaw : '----'}</span>
                  <span>1.00 m/s (1811)</span>
                </div>
              </div>

              {/* CH10 · VRB 双用旋钮：MANUAL 态控小陀螺转速 / AUTO 态选路线组 */}
              <div
                className="p-2.5 border-2 flex flex-col gap-1.5"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-display font-black truncate">
                    {isRcManualActive ? 'CH10 · VRB 陀螺转速' : 'CH10 · VRB 切组 / 陀螺转速'}
                  </span>
                  {isRcManualActive ? (
                    <span className="font-black whitespace-nowrap">
                      {vrbSpinWz !== null
                        ? vrbSpinWz > 0
                          ? `${vrbSpinWz.toFixed(2)} rad/s`
                          : '0.00 (静止)'
                        : '-.-- rad/s'}
                    </span>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      {[0, 1, 2, 3].map((g) => {
                        const active = vrbGroup === g;
                        return (
                          <span
                            key={g}
                            className="px-1.5 py-0.5 border text-[9.5px] font-black"
                            style={{
                              backgroundColor: active ? 'var(--color-ink)' : 'var(--bg-surface)',
                              borderColor: 'var(--border-strong)',
                              color: active ? 'var(--color-gold)' : 'var(--text-muted)',
                            }}
                          >
                            G{g}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div
                  className="relative h-3.5 border-2 overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
                >
                  {vrb01 !== null && (
                    <div
                      className="absolute inset-y-0 left-0 transition-[width] duration-75"
                      style={{
                        width: `${(vrb01 * 100).toFixed(1)}%`,
                        backgroundColor: isRcManualActive ? 'var(--color-poster-red)' : 'var(--color-gold)',
                      }}
                    />
                  )}
                  {isRcManualActive ? (
                    <span
                      className="absolute inset-y-0 w-[2px]"
                      style={{ left: `${SPIN_KNOB_DEADBAND * 100}%`, backgroundColor: 'var(--color-ink)' }}
                      title="8% 静止死区"
                    />
                  ) : (
                    [25, 50, 75].map((tick) => (
                      <span
                        key={tick}
                        className="absolute inset-y-0 w-px"
                        style={{ left: `${tick}%`, backgroundColor: 'var(--border-strong)' }}
                      />
                    ))
                  )}
                </div>
                <div
                  className="flex items-center justify-between text-[9.5px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>{isRcManualActive ? '静止 (<8%)' : 'G0 / 静止'}</span>
                  <span>
                    原始: {vrbRaw !== null ? vrbRaw : '----'}
                    {!isRcManualActive && vrbSpinWz !== null
                      ? ` · 陀螺${vrbSpinWz > 0 ? vrbSpinWz.toFixed(1) : '0'}r/s`
                      : ''}
                  </span>
                  <span>{isRcManualActive ? '2.40 rad/s' : 'G3 / 2.4r/s'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 底部简洁协议说明 */}
          <div
            className="mt-auto px-2.5 py-1.5 border-2 text-[10.5px] flex flex-wrap items-center justify-between gap-2 shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
              <span>
                脉宽 <strong>172 ~ 1811</strong>（中位 <strong>992</strong>）· 摇杆 CH3/CH4/CH1 死区{' '}
                <strong>±6%</strong> · CH2 调速死区 <strong>±15%</strong> · 切入 MANUAL 须回中防暴走 ·
                三段阈值 <strong>±0.40</strong>
              </span>
            </span>
            <span className="font-mono-num text-[10px]">
              只读围观端支持查询 REQ_RC · 切离本工作台自动停轮询
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};

export default ManualRcWorkspace;
