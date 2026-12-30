import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Cpu,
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
import { useRcState, useTelemetrySnapshot } from '../core/telemetryStore';
import { useComm } from '../contexts/CommContext';

const SEND_INTERVAL_MS = 80; // 12.5 Hz（对齐固件 10~15Hz 与 300ms 看门狗）
const SBUS_POLL_INTERVAL_MS = 200; // 5 Hz 按需监视
const SBUS_MIN = 172;
const SBUS_MID = 992;
const SBUS_MAX = 1811;

type DriveKey = 'W' | 'S' | 'A' | 'D' | 'Q' | 'E';

const CODE_TO_KEY: Record<string, DriveKey | undefined> = {
  KeyW: 'W',
  KeyS: 'S',
  KeyA: 'A',
  KeyD: 'D',
  KeyQ: 'Q',
  KeyE: 'E',
};

function computeVelocity(
  activeKeys: Set<DriveKey>,
  speedMps: number,
  frame: ManualVelFrame
): { vx: number; vy: number; wz: number } {
  const fwd = (activeKeys.has('W') ? 1 : 0) - (activeKeys.has('S') ? 1 : 0);
  const left = (activeKeys.has('A') ? 1 : 0) - (activeKeys.has('D') ? 1 : 0);
  const ccw = (activeKeys.has('Q') ? 1 : 0) - (activeKeys.has('E') ? 1 : 0);

  const vLin = Math.max(0.15, Math.min(0.8, speedMps));
  const vLatMax = Math.min(vLin, MANUAL_VEL_LIMITS.MAX_VY);
  const wzMax = Math.min(MANUAL_VEL_LIMITS.MAX_WZ, Number((vLin * 3.0).toFixed(2)));

  if (frame === 'field') {
    // 场地无头系：+vx 朝右墙 (D)，+vy 朝顶墙 (W)，+wz 逆时针 (Q)
    return {
      vx: Number((-left * vLin).toFixed(3)),
      vy: Number((fwd * vLatMax).toFixed(3)),
      wz: Number((ccw * wzMax).toFixed(3)),
    };
  }
  // 车体有头系：+vx 前进 (W)，+vy 左横移 (A)，+wz 逆时针 (Q)
  return {
    vx: Number((fwd * vLin).toFixed(3)),
    vy: Number((left * vLatMax).toFixed(3)),
    wz: Number((ccw * wzMax).toFixed(3)),
  };
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * 独立懒加载子工作台 · WS-04 手动遥控挪车 (WASD / MANUAL_VEL) & HT-10A SBUS 10 通道监视台
 * - 视觉对齐 FsmHardwareWorkspace（构成主义一屏工业控制台）
 * - 切离工作台即卸载，自动停止键盘遥控并补发全零停车、停止 5Hz SBUS 轮询零开销
 * - 严格遵守多端主控锁：只读围观态禁用运动发包，但允许查询 SBUS 10 通道并提供「接管主控」按钮
 */
const ManualRcWorkspace: React.FC = () => {
  const { serial } = useComm();
  const telemetry = useTelemetrySnapshot();
  const rcState = useRcState();

  const [driveEnabled, setDriveEnabled] = useState(false);
  const [frame, setFrame] = useState<ManualVelFrame>('body');
  const [speedMps, setSpeedMps] = useState(0.35);
  const [sbusLive, setSbusLive] = useState(false);

  const [activeKeysView, setActiveKeysView] = useState<string[]>([]);
  const [currentVel, setCurrentVel] = useState({ vx: 0, vy: 0, wz: 0 });

  const heldKbRef = useRef<Set<DriveKey>>(new Set());
  const heldPadRef = useRef<DriveKey | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasMovingRef = useRef(false);

  const canDrive = serial.isConnected && !serial.isReadonlyObserver;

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
    (targetFrame: ManualVelFrame) => {
      if (wasMovingRef.current) {
        wasMovingRef.current = false;
        void serial.sendManualVel(0, 0, 0, targetFrame, 300, true);
      }
      setCurrentVel({ vx: 0, vy: 0, wz: 0 });
    },
    [serial]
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
    if (keys.size === 0) {
      stopTimer();
      sendStopOnce(frame);
      return;
    }
    const vel = computeVelocity(keys, speedMps, frame);
    wasMovingRef.current = true;
    setCurrentVel(vel);
    void serial.sendManualVel(vel.vx, vel.vy, vel.wz, frame, 300, true);
  }, [canDrive, frame, getMergedKeys, sendStopOnce, serial, speedMps, stopTimer]);

  const ensureDriveLoop = useCallback(() => {
    flushVelocity();
    if (timerRef.current === null && getMergedKeys().size > 0 && canDrive) {
      timerRef.current = setInterval(() => {
        flushVelocity();
      }, SEND_INTERVAL_MS);
    }
  }, [canDrive, flushVelocity, getMergedKeys]);

  const hardStopAndClear = useCallback(() => {
    stopTimer();
    heldKbRef.current.clear();
    heldPadRef.current = null;
    setActiveKeysView([]);
    sendStopOnce(frame);
  }, [frame, sendStopOnce, stopTimer]);

  // 断连或降级为只读：立刻刹停并关闭键盘遥控
  useEffect(() => {
    if (!canDrive && driveEnabled) {
      hardStopAndClear();
      setDriveEnabled(false);
    }
  }, [canDrive, driveEnabled, hardStopAndClear]);

  // 窗口失焦 / 页面隐藏 / 组件卸载：补发全零停车
  useEffect(() => {
    const onBlur = () => {
      if (heldKbRef.current.size > 0 || heldPadRef.current || wasMovingRef.current) {
        hardStopAndClear();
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
      hardStopAndClear();
    };
  }, [hardStopAndClear]);

  // 键盘捕获阶段监听：启用遥控后拦截 WASD/QE/Space，避免 Space 与全局物理仿真冲突
  useEffect(() => {
    if (!driveEnabled || !canDrive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        hardStopAndClear();
        void serial.emergencyStop();
        return;
      }

      const key = CODE_TO_KEY[e.code];
      if (!key) return;
      e.preventDefault();
      e.stopPropagation();
      if (!heldKbRef.current.has(key)) {
        heldKbRef.current.add(key);
        ensureDriveLoop();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = CODE_TO_KEY[e.code];
      if (!key) return;
      if (heldKbRef.current.has(key)) {
        e.preventDefault();
        e.stopPropagation();
        heldKbRef.current.delete(key);
        flushVelocity();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [driveEnabled, canDrive, ensureDriveLoop, flushVelocity, hardStopAndClear, serial]);

  // 按需 5Hz 监视 SBUS 10 通道（切离工作台卸载或断连自动停止）
  useEffect(() => {
    if (!sbusLive || !serial.isConnected) return;
    void serial.sendReqRc(true);
    const id = setInterval(() => {
      void serial.sendReqRc(true);
    }, SBUS_POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [sbusLive, serial]);

  useEffect(() => {
    if (!serial.isConnected && sbusLive) {
      setSbusLive(false);
    }
  }, [serial.isConnected, sbusLive]);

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
  const battKnown =
    serial.isConnected && Number.isFinite(telemetry.busVoltage) && telemetry.busVoltage > 0;
  const battDanger = battKnown && telemetry.busVoltage < 21.6;
  const battWarn = battKnown && !battDanger && telemetry.busVoltage < 22.8;

  return (
    <div
      className="flex-1 min-w-0 min-h-0 overflow-y-auto xl:overflow-hidden p-3 flex flex-col gap-2.5"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 1. 顶部构成主义战情报头 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-4 shrink-0"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="con-agitprop-tag text-[11px]">WS-04</span>
          <h2 className="font-display text-sm sm:text-base font-black tracking-wide truncate">
            手动遥控挪车 &amp; HT-10A SBUS 10 通道监视
          </h2>
          <span
            className={`wb-badge text-[10px] ${
              serial.isConnected
                ? serial.isMockSession
                  ? 'wb-badge-cyan'
                  : 'wb-badge-success'
                : 'wb-badge-warning'
            }`}
          >
            {serial.isConnected ? (serial.isMockSession ? 'MOCK ONLINE' : 'H7 ONLINE') : 'OFFLINE'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!serial.isConnected && (
            <button
              type="button"
              onClick={serial.connectLocalMock}
              className="wb-btn wb-btn-cyan text-xs !py-1 !px-2.5"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>启动离线虚拟车联调</span>
            </button>
          )}
          {serial.isConnected && serial.isReadonlyObserver && (
            <button
              type="button"
              onClick={() => void serial.claimControl()}
              className="wb-btn wb-btn-primary text-xs !py-1 !px-2.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>接管主控</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. 顶部 4 格实时位姿 / 电源 KPI 仪表舱（等宽 tabular-nums，方便看坐标挪车入框） */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 shrink-0 font-mono-num">
        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              ODOM X / 实车横坐标
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {serial.isConnected ? `${telemetry.odomX.toFixed(3)} m` : '-.--- m'}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 text-[9.5px] font-display font-black border-2 shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
            }}
          >
            0~2.4m
          </span>
        </div>

        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              ODOM Y / 实车纵坐标
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {serial.isConnected ? `${telemetry.odomY.toFixed(3)} m` : '-.--- m'}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 text-[9.5px] font-display font-black border-2 shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
            }}
          >
            0~2.4m
          </span>
        </div>

        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              YAW / 实车航向角
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {serial.isConnected ? `${telemetry.yawDeg.toFixed(1)}°` : '---.-°'}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 text-[9.5px] font-display font-black border-2 shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
            }}
          >
            DEG
          </span>
        </div>

        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: battDanger
              ? 'var(--color-poster-red)'
              : battWarn
                ? 'var(--color-gold)'
                : 'var(--color-ink)',
            borderColor: 'var(--border-strong)',
            color: battWarn ? 'var(--color-ink)' : 'var(--color-aged-paper)',
            boxShadow: battDanger
              ? '3px 3px 0 var(--border-strong)'
              : '3px 3px 0 var(--color-poster-red)',
          }}
        >
          <div className="min-w-0">
            <div
              className="text-[9.5px] font-display font-black tracking-wider opacity-85"
              style={{ color: battWarn ? 'var(--color-ink)' : 'var(--color-gold)' }}
            >
              BUS 24V / 总线电压
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {battKnown ? `${telemetry.busVoltage.toFixed(2)} V` : '--.-- V'}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 text-[9.5px] font-display font-black shrink-0"
            style={{
              backgroundColor: battDanger ? 'var(--color-ink)' : 'transparent',
              color: battDanger
                ? 'var(--color-gold)'
                : battWarn
                  ? 'var(--color-ink)'
                  : 'var(--color-aged-paper)',
              border: `1.5px solid ${battWarn ? 'var(--color-ink)' : 'var(--color-gold)'}`,
            }}
          >
            {battDanger ? '欠压红警' : battWarn ? '偏低预警' : battKnown ? '正常' : '待采集'}
          </span>
        </div>
      </div>

      {/* 3. 主双栏控制台：左 5 列（键盘 / 鼠标遥控挪车），右 7 列（HT-10A SBUS 10 通道监视） */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
        {/* 左栏：MANUAL_VEL 键盘/点动遥控 */}
        <section
          className="xl:col-span-5 min-h-0 p-3.5 border-[3px] flex flex-col gap-3 overflow-y-auto"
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
            <div className="flex items-center gap-2 min-w-0">
              <Gamepad2 className="w-4 h-4 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
              <h3 className="font-display text-sm font-black truncate">
                键盘 / 点动遥控挪车 (MANUAL_VEL)
              </h3>
            </div>
            <span
              className={`wb-badge font-mono-num text-[10px] w-[66px] justify-center whitespace-nowrap shrink-0 ${
                driveEnabled && canDrive
                  ? 'wb-badge-danger'
                  : serial.isReadonlyObserver && serial.isConnected
                    ? 'wb-badge-warning'
                    : ''
              }`}
            >
              {!serial.isConnected
                ? '离线'
                : serial.isReadonlyObserver
                  ? '只读锁'
                  : driveEnabled
                    ? 'ACTIVE'
                    : 'OFF'}
            </span>
          </div>

          {serial.isConnected && serial.isReadonlyObserver && (
            <div
              className="px-2.5 py-2 border-2 text-[11px] flex items-center justify-between gap-2 shrink-0"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning)',
                color: 'var(--color-ink)',
              }}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>当前为只读围观，接管主控后方可发车（右侧仍可查 SBUS）。</span>
              </span>
              <button
                type="button"
                onClick={() => void serial.claimControl()}
                className="wb-btn wb-btn-primary !py-0.5 !px-2 text-[10px] shrink-0"
              >
                接管
              </button>
            </div>
          )}

          {/* 启用开关 + 坐标系切换 */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!canDrive}
              onClick={() => {
                if (driveEnabled) {
                  hardStopAndClear();
                  setDriveEnabled(false);
                } else {
                  setDriveEnabled(true);
                }
              }}
              className={`wb-btn flex-1 min-w-[140px] text-xs !py-2 whitespace-nowrap ${
                driveEnabled ? 'wb-btn-danger' : 'wb-btn-primary'
              }`}
              title="启用后捕获阶段接管 WASD/QE 与 Space（急停），输入框打字自动屏蔽"
            >
              <span>{driveEnabled ? '停止键盘遥控 (已激活)' : '启用键盘遥控'}</span>
            </button>

            <div className="wb-segmented shrink-0">
              <button
                type="button"
                onClick={() => {
                  hardStopAndClear();
                  setFrame('body');
                }}
                className={`wb-seg-btn !py-1.5 !px-2.5 !text-[11px] ${frame === 'body' ? 'active' : ''}`}
                title="车体有头系：W前 / S后 / A左 / D右 / Q逆 / E顺"
              >
                车体系
              </button>
              <button
                type="button"
                onClick={() => {
                  hardStopAndClear();
                  setFrame('field');
                }}
                className={`wb-seg-btn !py-1.5 !px-2.5 !text-[11px] ${frame === 'field' ? 'active' : ''}`}
                title="场地无头系：W顶墙(+Y) / S底墙(-Y) / D右墙(+X) / A左墙(-X)"
              >
                场地无头
              </button>
            </div>
          </div>

          {/* 单速度滑块（自动联动角速度 wz） */}
          <div className="space-y-1.5 shrink-0">
            <div className="flex items-center justify-between text-[11px] font-mono-num tabular-nums">
              <span className="font-bold" style={{ color: 'var(--text-muted)' }}>
                遥控速度（自动联动角速度）
              </span>
              <span className="font-black whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                {speedMps.toFixed(2)} m/s · {linkedWz.toFixed(2)} rad/s
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={0.8}
              step={0.05}
              value={speedMps}
              onChange={(e) => setSpeedMps(parseFloat(e.target.value))}
              className="wb-range w-full"
            />
          </div>

          {/* 定宽实时速度指令条 */}
          <div
            className="grid grid-cols-3 gap-2 px-3 py-2 border-2 text-xs font-mono-num tabular-nums text-center shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
          >
            <div>
              <div className="text-[9.5px] font-bold" style={{ color: 'var(--text-muted)' }}>
                VX (m/s)
              </div>
              <div
                className="text-sm font-black mt-0.5"
                style={{
                  color: Math.abs(currentVel.vx) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.vx >= 0 ? '+' : ''}
                {currentVel.vx.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-bold" style={{ color: 'var(--text-muted)' }}>
                VY (m/s)
              </div>
              <div
                className="text-sm font-black mt-0.5"
                style={{
                  color: Math.abs(currentVel.vy) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.vy >= 0 ? '+' : ''}
                {currentVel.vy.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-bold" style={{ color: 'var(--text-muted)' }}>
                WZ (rad/s)
              </div>
              <div
                className="text-sm font-black mt-0.5"
                style={{
                  color: Math.abs(currentVel.wz) > 0 ? 'var(--accent-text)' : 'var(--text-primary)',
                }}
              >
                {currentVel.wz >= 0 ? '+' : ''}
                {currentVel.wz.toFixed(2)}
              </div>
            </div>
          </div>

          {/* 大号 3×3 Pointer 点动方向垫 */}
          <div className="flex-1 min-h-[190px] grid grid-cols-3 grid-rows-3 gap-2 select-none">
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('Q')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('Q') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住逆时针旋转 (Q)"
            >
              <RotateCcw className="w-5 h-5" />
              <span>Q 逆转</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('W')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('W') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝顶墙移动 (W)' : '按住前进 (W)'}
            >
              <ArrowUp className="w-5 h-5" />
              <span>{frame === 'field' ? 'W 顶墙' : 'W 前进'}</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('E')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('E') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住顺时针旋转 (E)"
            >
              <RotateCw className="w-5 h-5" />
              <span>E 顺转</span>
            </button>

            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('A')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('A') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝左墙移动 (A)' : '按住左横移 (A)'}
            >
              <ArrowLeft className="w-5 h-5" />
              <span>{frame === 'field' ? 'A 左墙' : 'A 左移'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                hardStopAndClear();
                void serial.emergencyStop();
              }}
              className="wb-btn wb-btn-danger flex-col !gap-1 text-xs font-black"
              title="立即停车并发送最高优先级急停 (Space)"
            >
              <OctagonAlert className="w-5 h-5" />
              <span>急停</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('D')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('D') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝右墙移动 (D)' : '按住右横移 (D)'}
            >
              <ArrowRight className="w-5 h-5" />
              <span>{frame === 'field' ? 'D 右墙' : 'D 右移'}</span>
            </button>

            <div
              className="flex flex-col items-center justify-center border-2 border-dashed text-[10px] font-mono-num text-center px-1"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span className="font-bold">{frame === 'field' ? '场地无头系' : '车体有头系'}</span>
              <span>80ms / 12.5Hz</span>
            </div>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('S')}
              className={`wb-btn flex-col !gap-1 text-xs font-mono-num ${isKeyActive('S') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝底墙移动 (S)' : '按住后退 (S)'}
            >
              <ArrowDown className="w-5 h-5" />
              <span>{frame === 'field' ? 'S 底墙' : 'S 后退'}</span>
            </button>
            <div
              className="flex flex-col items-center justify-center border-2 border-dashed text-[10px] font-mono-num text-center px-1"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span className="font-bold">Space 急停</span>
              <span>失焦/切页刹停</span>
            </div>
          </div>
        </section>

        {/* 右栏：HT-10A SBUS 10 通道监视 */}
        <section
          className="xl:col-span-7 min-h-0 p-3.5 border-[3px] flex flex-col gap-3 overflow-y-auto"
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
              <h3 className="font-display text-sm font-black truncate">
                HT-10A SBUS 10 通道监视 (REQ_RC / RC_STATE)
              </h3>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!serial.isConnected}
                onClick={() => void serial.sendReqRc(false)}
                className="wb-btn !py-1.5 !px-3 text-xs whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>单次查询 REQ_RC</span>
              </button>
              <button
                type="button"
                disabled={!serial.isConnected}
                onClick={() => setSbusLive((v) => !v)}
                className={`wb-btn !py-1.5 !px-3 text-xs whitespace-nowrap ${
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
                backgroundColor: rcState?.failsafe
                  ? 'var(--color-poster-red)'
                  : rcState?.online
                    ? 'var(--bg-elevated)'
                    : 'var(--bg-elevated)',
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
              <span className="text-[9.5px] font-bold opacity-75">模式 (MODE)</span>
              <span className="text-xs font-black mt-0.5" style={{ color: 'var(--accent-text)' }}>
                {rcState ? rcState.mode : '--'}
              </span>
            </div>

            <div
              className="px-2.5 py-1.5 border-2 flex flex-col justify-between"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
            >
              <span className="text-[9.5px] font-bold opacity-75">坐标系 (FRAME)</span>
              <span className="text-xs font-black mt-0.5">
                {rcState ? (rcState.frame === 'field' ? 'FIELD 无头' : 'BODY 车体') : '--'}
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

          {/* 2×5 大号 CH1~CH10 实时条形监视器 */}
          <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-2 gap-2.5 content-start font-mono-num tabular-nums">
            {Array.from({ length: 10 }, (_, idx) => {
              const val = rcState ? (rcState.ch[idx] ?? SBUS_MID) : null;
              const pct =
                val !== null
                  ? Math.max(0, Math.min(100, ((val - SBUS_MIN) / (SBUS_MAX - SBUS_MIN)) * 100))
                  : 0;
              const midPct = ((SBUS_MID - SBUS_MIN) / (SBUS_MAX - SBUS_MIN)) * 100;
              return (
                <div
                  key={idx}
                  className="px-3 py-2.5 border-2 flex flex-col gap-1.5"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-display font-black tracking-wide">
                      CH{String(idx + 1).padStart(2, '0')}
                    </span>
                    <span
                      className="font-black text-sm w-[46px] text-right"
                      style={{ color: val !== null ? 'var(--text-primary)' : 'var(--text-muted)' }}
                    >
                      {val !== null ? val : '----'}
                    </span>
                  </div>
                  <div
                    className="relative h-3.5 border-2 overflow-hidden"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    {val !== null && (
                      <div
                        className="absolute inset-y-0 left-0 transition-[width] duration-75"
                        style={{
                          width: `${pct.toFixed(1)}%`,
                          backgroundColor: rcState?.failsafe
                            ? 'var(--danger)'
                            : 'var(--color-poster-red)',
                        }}
                      />
                    )}
                    <span
                      className="absolute inset-y-0 w-[2px]"
                      style={{
                        left: `${midPct.toFixed(1)}%`,
                        backgroundColor: 'var(--color-ink)',
                      }}
                      title="SBUS 中位 992"
                    />
                  </div>
                  <div
                    className="flex items-center justify-between text-[9.5px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span>172</span>
                    <span>992</span>
                    <span>1811</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 底部简洁协议说明 */}
          <div
            className="mt-auto px-3 py-2 border-2 text-[11px] flex flex-wrap items-center justify-between gap-2 shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-poster-red)' }} />
              <span>
                标准 SBUS 脉宽范围 <strong>172 ~ 1811</strong>（中位 <strong>992</strong>）；
                H7 断连看门狗 <strong>300 ms</strong>。
              </span>
            </span>
            <span className="font-mono-num text-[10px]">
              支持只读围观端直接查询 REQ_RC · 切离本工作台自动停轮询
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};

export default ManualRcWorkspace;
