import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Gamepad2,
  OctagonAlert,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Lock,
} from 'lucide-react';
import { ManualVelFrame } from '../../../types';
import { MANUAL_VEL_LIMITS } from '../../../core/protocolSchema';
import { useRcState } from '../../../core/telemetryStore';
import { useComm } from '../../../contexts/CommContext';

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
 * 03 · PC 端键盘遥控挪车 (WASD / MANUAL_VEL) 与 HT-10A SBUS 10 通道监视卡片
 * - 默认折叠，不撑长联调侧栏；仅在 PC 调试端挂载，不扰动 7 寸屏赛场界面
 * - 严格遵守多端主控锁：只读围观态禁用运动发包，但允许查询 SBUS 10 通道
 * - 捕获阶段拦截 WASD/QE/Space，避免 Space 与全局物理仿真快捷键冲突；失焦/断连/折叠/卸载自动发全零停车
 */
export const ManualControlCard: React.FC = () => {
  const { serial } = useComm();
  const rcState = useRcState();

  const [expanded, setExpanded] = useState(false);
  const [driveEnabled, setDriveEnabled] = useState(false);
  const [frame, setFrame] = useState<ManualVelFrame>('body');
  const [speedMps, setSpeedMps] = useState(0.35);
  const [sbusOpen, setSbusOpen] = useState(false);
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

  // 断连、降级为只读、折叠卡片或切换失焦：立刻刹停并关闭键盘遥控
  useEffect(() => {
    if (!canDrive && driveEnabled) {
      hardStopAndClear();
      setDriveEnabled(false);
    }
  }, [canDrive, driveEnabled, hardStopAndClear]);

  useEffect(() => {
    if (!expanded && driveEnabled) {
      hardStopAndClear();
      setDriveEnabled(false);
    }
    if (!expanded && sbusLive) {
      setSbusLive(false);
    }
  }, [expanded, driveEnabled, sbusLive, hardStopAndClear]);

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

  // 键盘捕获阶段监听：启用遥控后拦截 WASD/QE/Space，避免与全局 Space 播放物理仿真冲突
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

  // 按需 5Hz 监视 SBUS 10 通道（折叠 / 关闭 / 断连自动停止）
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
  const statusBadgeText = !serial.isConnected
    ? '离线'
    : serial.isReadonlyObserver
      ? '只读锁'
      : driveEnabled
        ? 'ACTIVE'
        : 'OFF';

  return (
    <div className="wb-card p-3 space-y-2">
      {/* 紧凑单行折叠头（定宽状态徽章，零跳动） */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="ef-tag">03</span>
          <Gamepad2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-primary)' }} />
          <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
            键盘遥控挪车 (WASD / SBUS)
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`wb-badge font-mono-num text-[10px] w-[62px] justify-center whitespace-nowrap ${
              driveEnabled && canDrive
                ? 'wb-badge-danger'
                : serial.isReadonlyObserver && serial.isConnected
                  ? 'wb-badge-warning'
                  : ''
            }`}
          >
            {statusBadgeText}
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          {/* 只读围观态提示 */}
          {serial.isConnected && serial.isReadonlyObserver && (
            <div
              className="px-2 py-1.5 border text-[10px] flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning)',
                color: 'var(--color-ink)',
              }}
            >
              <Lock className="w-3 h-3 shrink-0" />
              <span>当前为只读围观，请先在 01 链路卡「接管主控」后遥控（仍可查 SBUS）。</span>
            </div>
          )}

          {/* 启用开关 + 坐标系切换 */}
          <div className="flex items-center gap-1.5">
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
              className={`wb-btn flex-1 text-[11px] !py-1.5 whitespace-nowrap ${
                driveEnabled ? 'wb-btn-danger' : 'wb-btn-primary'
              }`}
              title="启用后接管 WASD/QE 与 Space（急停），输入框打字自动屏蔽"
            >
              <span>{driveEnabled ? '停止键盘遥控' : '启用键盘遥控'}</span>
            </button>

            <div className="wb-segmented shrink-0">
              <button
                type="button"
                onClick={() => {
                  hardStopAndClear();
                  setFrame('body');
                }}
                className={`wb-seg-btn !py-1 !px-2 !text-[10px] ${frame === 'body' ? 'active' : ''}`}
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
                className={`wb-seg-btn !py-1 !px-2 !text-[10px] ${frame === 'field' ? 'active' : ''}`}
                title="场地无头系：W顶墙(+Y) / S底墙(-Y) / D右墙(+X) / A左墙(-X)"
              >
                场地无头
              </button>
            </div>
          </div>

          {/* 速度滑块（自动联动角速度 wz，定宽 tabular-nums） */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono-num tabular-nums">
              <span style={{ color: 'var(--text-muted)' }}>遥控速度（联动旋转角速度）</span>
              <span className="font-bold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                {speedMps.toFixed(2)} m/s · {linkedWz.toFixed(2)} r/s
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

          {/* 实时速度输出定宽条 */}
          <div
            className="grid grid-cols-3 gap-1 px-2 py-1 border text-[10px] font-mono-num tabular-nums text-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <span style={{ color: 'var(--text-muted)' }}>VX </span>
              <strong style={{ color: Math.abs(currentVel.vx) > 0 ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                {currentVel.vx >= 0 ? '+' : ''}
                {currentVel.vx.toFixed(2)}
              </strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>VY </span>
              <strong style={{ color: Math.abs(currentVel.vy) > 0 ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                {currentVel.vy >= 0 ? '+' : ''}
                {currentVel.vy.toFixed(2)}
              </strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)' }}>WZ </span>
              <strong style={{ color: Math.abs(currentVel.wz) > 0 ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                {currentVel.wz >= 0 ? '+' : ''}
                {currentVel.wz.toFixed(2)}
              </strong>
            </div>
          </div>

          {/* 3×3 屏幕点动方向垫（鼠标/触控友好，按住发包松手即停） */}
          <div className="grid grid-cols-3 gap-1.5 select-none">
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('Q')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('Q') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住逆时针旋转 (Q)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Q</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('W')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('W') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝顶墙移动 (W)' : '按住前进 (W)'}
            >
              <ArrowUp className="w-3.5 h-3.5" />
              <span>W</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('E')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('E') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title="按住顺时针旋转 (E)"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>E</span>
            </button>

            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('A')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('A') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝左墙移动 (A)' : '按住左横移 (A)'}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>A</span>
            </button>
            <button
              type="button"
              onClick={() => {
                hardStopAndClear();
                void serial.emergencyStop();
              }}
              className="wb-btn wb-btn-danger !py-1.5 text-[10px] font-black"
              title="立即停车并发送最高优先级急停 (Space)"
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              <span>停</span>
            </button>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('D')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('D') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝右墙移动 (D)' : '按住右横移 (D)'}
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>D</span>
            </button>

            <div className="flex items-center justify-center text-[9.5px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
              {frame === 'field' ? '无头系' : '车体系'}
            </div>
            <button
              type="button"
              disabled={!canDrive}
              {...bindPad('S')}
              className={`wb-btn !py-1.5 text-[10.5px] font-mono-num ${isKeyActive('S') ? 'wb-btn-active' : ''}`}
              style={{ touchAction: 'none' }}
              title={frame === 'field' ? '按住朝底墙移动 (S)' : '按住后退 (S)'}
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>S</span>
            </button>
            <div className="flex items-center justify-center text-[9.5px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
              Space急停
            </div>
          </div>

          {/* SBUS 10 通道监视工具栏（单次查询 + 按需 5Hz 实时监视） */}
          <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!serial.isConnected}
                onClick={() => {
                  setSbusOpen(true);
                  void serial.sendReqRc(false);
                }}
                className="wb-btn flex-1 !py-1 text-[10.5px] whitespace-nowrap"
              >
                <Radio className="w-3 h-3 shrink-0" />
                <span>查 SBUS 10通道</span>
              </button>
              <button
                type="button"
                disabled={!serial.isConnected}
                onClick={() => {
                  setSbusOpen(true);
                  setSbusLive((v) => !v);
                }}
                className={`wb-btn !py-1 !px-2 text-[10px] whitespace-nowrap shrink-0 ${
                  sbusLive ? 'wb-btn-cyan' : ''
                }`}
                title="按 5Hz 实时轮询 REQ_RC 监视摇杆与拨杆，折叠卡片或断连自动停止"
              >
                <RefreshCw className={`w-3 h-3 shrink-0 ${sbusLive ? 'animate-spin' : ''}`} />
                <span>{sbusLive ? '5Hz 监视中' : '5Hz 实时'}</span>
              </button>
            </div>

            {sbusOpen && (
              <div className="space-y-1.5">
                {/* 固定高度单行状态摘要 */}
                <div
                  className="h-[24px] px-2 border flex items-center justify-between gap-1 text-[9.5px] font-mono-num tabular-nums overflow-hidden whitespace-nowrap"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  {rcState ? (
                    <>
                      <span
                        className="font-black"
                        style={{
                          color: !rcState.online
                            ? 'var(--text-muted)'
                            : rcState.failsafe
                              ? 'var(--danger)'
                              : 'var(--success)',
                        }}
                      >
                        {rcState.online ? (rcState.failsafe ? 'FAILSAFE' : 'ONLINE') : 'OFFLINE'}
                      </span>
                      <span>INV:{rcState.rxInv ? '1' : '0'}</span>
                      <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                        {rcState.mode}
                      </span>
                      <span>{rcState.speedPct}%</span>
                      <span style={{ color: 'var(--text-muted)' }}>F:{rcState.frames}</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>等待 H7 回报 RC_STATE…</span>
                  )}
                </div>

                {/* 2×5 紧凑 SBUS CH1~CH10 实时条形监视 */}
                {rcState && (
                  <div className="grid grid-cols-2 gap-1 font-mono-num tabular-nums text-[9.5px]">
                    {rcState.ch.slice(0, 10).map((val, idx) => {
                      const pct = Math.max(0, Math.min(100, ((val - SBUS_MIN) / (SBUS_MAX - SBUS_MIN)) * 100));
                      const midPct = ((SBUS_MID - SBUS_MIN) / (SBUS_MAX - SBUS_MIN)) * 100;
                      return (
                        <div
                          key={idx}
                          className="px-1.5 py-0.5 border flex items-center gap-1.5"
                          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                        >
                          <span className="w-[26px] shrink-0 font-bold" style={{ color: 'var(--text-muted)' }}>
                            CH{idx + 1}
                          </span>
                          <div
                            className="relative flex-1 h-2 border overflow-hidden"
                            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
                          >
                            <div
                              className="absolute inset-y-0 left-0"
                              style={{ width: `${pct.toFixed(1)}%`, backgroundColor: 'var(--color-poster-red)' }}
                            />
                            <span
                              className="absolute inset-y-0 w-px"
                              style={{ left: `${midPct.toFixed(1)}%`, backgroundColor: 'var(--color-ink)' }}
                            />
                          </div>
                          <span className="w-[30px] text-right shrink-0 font-bold" style={{ color: 'var(--text-primary)' }}>
                            {val}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
