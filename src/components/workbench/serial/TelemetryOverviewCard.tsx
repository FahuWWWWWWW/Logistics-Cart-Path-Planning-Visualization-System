import React from 'react';
import { Activity, Compass, Trash2, Zap } from 'lucide-react';
import { MATCH_PHASE_LABELS } from '../../../types';
import { FW_CFG } from '../../../core/constants';
import { useTelemetrySnapshot } from '../../../core/telemetryStore';
import { useComm } from '../../../contexts/CommContext';

/**
 * 02 · 10Hz 实时遥测卡片
 * 独立订阅 useTelemetrySnapshot()：10Hz 刷新完全隔离在本卡片内
 */
export const TelemetryOverviewCard: React.FC = () => {
  const { serial } = useComm();
  const telemetry = useTelemetrySnapshot();

  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isLowBatt = serial.isConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;

  return (
    <div className="wb-card p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">02</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            实时遥测 (10Hz)
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="wb-badge text-[10px] w-[72px] justify-center whitespace-nowrap shrink-0"
            style={{ color: phaseMeta.color }}
          >
            <Activity className="w-3 h-3 shrink-0" />
            <span>{phaseMeta.label}</span>
          </span>
          <button onClick={serial.clearTrail} className="wb-btn text-[10px] py-0.5 px-2" title="清除实车轨迹尾迹">
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 font-mono-num">
        <div
          className="p-2.5 rounded-xl border"
          style={{
            backgroundColor: isLowBatt ? 'var(--danger-soft)' : 'var(--bg-surface)',
            borderColor: isLowBatt ? 'var(--danger)' : 'var(--border-subtle)',
          }}
        >
          <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Zap className="w-3 h-3" />
            总线电压 {isLowBatt ? '(欠压!)' : ''}
          </div>
          <div className="text-sm font-bold mt-0.5" style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-primary)' }}>
            {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)} V` : '-- V'}
          </div>
        </div>

        <div
          className="p-2.5 rounded-xl border"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Compass className="w-3 h-3" />
            融合航向 Yaw
          </div>
          <div className="text-sm font-bold mt-0.5" style={{ color: 'var(--cyan)' }}>
            {telemetry.hasPose ? `${telemetry.yawDeg >= 0 ? '+' : ''}${telemetry.yawDeg.toFixed(1)}°` : '-- °'}
          </div>
        </div>

        <div
          className="p-2.5 rounded-xl border col-span-2 flex items-center justify-between"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
              里程计世界位姿 (m)
            </div>
            <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
              {telemetry.hasPose
                ? `X ${telemetry.odomX.toFixed(3)} · Y ${telemetry.odomY.toFixed(3)}`
                : '等待 TELEMETRY 上报…'}
            </div>
          </div>
          <div className="text-right text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <div>
              夹取 <span style={{ color: 'var(--text-primary)' }}>{telemetry.picked}/6</span>
            </div>
            <div className="inline-flex items-center gap-1 justify-end">
              <span>放置 <span style={{ color: 'var(--text-primary)' }}>{telemetry.placed}/6</span></span>
              {telemetry.placed >= 3 && (
                <span
                  className="px-1 font-mono-num text-[8.5px] font-black border"
                  style={{ backgroundColor: 'var(--color-gold)', borderColor: 'var(--border-strong)', color: 'var(--color-ink)' }}
                  title="已完成第 1 批放置（>=3），车尾 WS2812B 已切显第 2 批"
                >
                  B2
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div
        className="h-[28px] px-2.5 rounded-xl text-[11px] font-mono-num flex items-center justify-between gap-2 overflow-hidden whitespace-nowrap"
        style={{
          backgroundColor: serial.lastAck
            ? serial.lastAck.ok
              ? 'var(--success-soft)'
              : 'var(--danger-soft)'
            : 'var(--bg-surface)',
          color: serial.lastAck
            ? serial.lastAck.ok
              ? 'var(--success)'
              : 'var(--danger)'
            : 'var(--text-muted)',
        }}
      >
        <span className="shrink-0 tabular-nums">
          {serial.lastAck ? `ACK #${serial.lastAck.seq}` : 'ACK --'}
        </span>
        <span className="truncate min-w-0">
          {serial.lastAck ? serial.lastAck.msg || (serial.lastAck.ok ? 'ok' : 'error') : '等待指令回执'}
        </span>
      </div>
    </div>
  );
};
