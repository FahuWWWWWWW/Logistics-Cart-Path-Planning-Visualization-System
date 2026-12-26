import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { evaluateHardwarePreflight } from '../../core/hardwareDiagnostics';
import { useComm } from '../../contexts/CommContext';
import { useFsmState, useHardwareDiag, useTelemetrySnapshot } from '../../core/telemetryStore';

/**
 * 赛前硬件与整车联锁 7 项一键自检清单面板
 */
export const PreflightHardwareCheckCard: React.FC = () => {
  const { serial, qrScanner } = useComm();
  const telemetry = useTelemetrySnapshot();
  const diag = useHardwareDiag();
  const fsm = useFsmState();

  const summary = useMemo(
    () =>
      evaluateHardwarePreflight({
        isSerialConnected: serial.isConnected,
        telemetry,
        diag,
        fsm,
        qrPortOpen: qrScanner.status.open,
        qrDeliveryState: qrScanner.status.h7Delivery.state,
      }),
    [serial.isConnected, telemetry, diag, fsm, qrScanner.status.open, qrScanner.status.h7Delivery.state]
  );

  const badgeClass =
    summary.overall === 'pass'
      ? 'wb-badge-success'
      : summary.overall === 'warn'
        ? 'wb-badge-warning'
        : 'wb-badge-danger';

  const overallLabel =
    summary.overall === 'pass'
      ? `全项通过 (${summary.passCount}/${summary.items.length})`
      : summary.overall === 'warn'
        ? `存在 ${summary.warnCount} 项待确认`
        : `阻断项 ${summary.failCount} · 禁发车`;

  return (
    <div className="wb-card hud-corners p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">CHECK</span>
          {summary.overall === 'pass' ? (
            <ShieldCheck className="w-4 h-4" style={{ color: 'var(--success)' }} />
          ) : (
            <ShieldAlert
              className="w-4 h-4"
              style={{ color: summary.overall === 'fail' ? 'var(--danger)' : 'var(--warning)' }}
            />
          )}
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            赛前硬件与联锁自检清单
          </span>
        </div>
        <span className={`wb-badge text-[10px] ${badgeClass}`}>{overallLabel}</span>
      </div>

      {/* 硬件故障位图解码告警条 */}
      {summary.decodedFaults.length > 0 && (
        <div
          className="p-2.5 rounded-xl border space-y-1 text-[11px]"
          style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          <div className="font-bold flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>MCU 硬件故障位图告警 (0x{(diag?.faultFlags ?? 0).toString(16).toUpperCase()})</span>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {summary.decodedFaults.map((msg) => (
              <span
                key={msg}
                className="px-2 py-0.5 rounded-md text-[10px] font-semibold"
                style={{ backgroundColor: 'rgba(239,68,68,0.16)' }}
              >
                {msg}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 7 项逐条体检结果 */}
      <div className="space-y-1.5">
        {summary.items.map((item) => {
          const color =
            item.severity === 'pass'
              ? 'var(--success)'
              : item.severity === 'warn'
                ? 'var(--warning)'
                : 'var(--danger)';
          const Icon =
            item.severity === 'pass' ? CheckCircle2 : item.severity === 'warn' ? AlertTriangle : XCircle;

          return (
            <div
              key={item.id}
              className="px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2"
              style={{
                backgroundColor:
                  item.severity === 'fail' ? 'var(--danger-soft)' : 'var(--bg-surface)',
                borderColor:
                  item.severity === 'fail' ? 'var(--danger)' : 'var(--border-subtle)',
              }}
            >
              <div className="flex items-start gap-2 min-w-0">
                <Icon className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color }} />
                <div className="min-w-0">
                  <div className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {item.label}
                  </div>
                  <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {item.detail}
                  </div>
                </div>
              </div>
              <span className="font-mono-num font-bold text-[11px] shrink-0" style={{ color }}>
                {item.valueText}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
