import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { evaluateHardwarePreflight } from '../../core/hardwareDiagnostics';
import { useComm } from '../../contexts/CommContext';
import { useFsmState, useHardwareDiag, useTelemetrySnapshot } from '../../core/telemetryStore';

/**
 * 赛前硬件与整车联锁 7 项一键自检清单面板（构成主义紧凑零滚动版）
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

  const stampBg =
    summary.overall === 'pass'
      ? 'var(--color-aged-paper)'
      : summary.overall === 'warn'
        ? 'var(--color-gold)'
        : 'var(--color-poster-red)';
  const stampFg =
    summary.overall === 'fail' ? 'var(--color-aged-paper)' : 'var(--color-ink)';

  const stampText =
    summary.overall === 'pass'
      ? `PASS ${summary.passCount}/${summary.items.length}`
      : summary.overall === 'warn'
        ? `WARN · ${summary.warnCount}`
        : `BLOCK · ${summary.failCount}`;

  return (
    <div
      className="h-full border-[3px] flex flex-col text-xs overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: '4px 4px 0 var(--border-strong)',
      }}
    >
      {/* 墨黑红边报头 + 大号判定印章 */}
      <div
        className="px-3 py-1.5 flex items-center justify-between gap-2 border-b-[3px] shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderBottomColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3 shrink-0"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
          >
            CHECK
          </span>
          {summary.overall === 'pass' ? (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
          ) : (
            <ShieldAlert
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: summary.overall === 'fail' ? '#ef4444' : 'var(--color-gold)' }}
            />
          )}
          <span className="font-display font-black text-xs tracking-wide truncate">
            赛前 7 项硬件自检
          </span>
        </div>

        <span
          className="px-2 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0"
          style={{ backgroundColor: stampBg, color: stampFg }}
        >
          {stampText}
        </span>
      </div>

      <div className="p-2.5 flex-1 min-h-0 flex flex-col gap-2 overflow-y-auto">
        {/* 硬件故障位图解码告警条 */}
        {summary.decodedFaults.length > 0 && (
          <div
            className="px-2.5 py-1.5 border-[2.5px] space-y-1 text-[10.5px] shrink-0"
            style={{
              backgroundColor: 'var(--color-poster-red)',
              borderColor: 'var(--border-strong)',
              color: 'var(--color-aged-paper)',
            }}
          >
            <div className="font-black flex items-center gap-1.5">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>MCU 故障位图 0x{(diag?.faultFlags ?? 0).toString(16).toUpperCase()}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {summary.decodedFaults.map((msg) => (
                <span
                  key={msg}
                  className="px-1.5 py-0.5 text-[9.5px] font-black"
                  style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
                >
                  {msg}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 7 项紧凑硬边逐条体检表 */}
        <div className="flex-1 min-h-0 flex flex-col justify-between gap-1.5">
          {summary.items.map((item, idx) => {
            const isFail = item.severity === 'fail';
            const isWarn = item.severity === 'warn';
            const Icon =
              item.severity === 'pass' ? CheckCircle2 : isWarn ? AlertTriangle : XCircle;
            const accentColor = isFail
              ? 'var(--color-poster-red)'
              : isWarn
                ? '#b45309'
                : '#15803d';

            return (
              <div
                key={item.id}
                className="px-2.5 py-1.5 border-2 flex items-center justify-between gap-2"
                style={{
                  backgroundColor: isFail
                    ? 'rgba(204, 0, 0, 0.10)'
                    : isWarn
                      ? 'rgba(212, 168, 67, 0.14)'
                      : 'var(--bg-elevated)',
                  borderColor: isFail ? 'var(--color-poster-red)' : 'var(--border-strong)',
                  borderLeftWidth: '5px',
                  borderLeftColor: accentColor,
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="font-display text-[10px] font-black w-4 text-center shrink-0 opacity-65"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    0{idx + 1}
                  </span>
                  <Icon className="w-3.5 h-3.5 shrink-0" style={{ color: accentColor }} />
                  <div className="min-w-0">
                    <div
                      className="text-[11px] font-black truncate leading-tight"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.label}
                    </div>
                    <div
                      className="text-[9.5px] truncate leading-tight mt-0.5"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {item.detail}
                    </div>
                  </div>
                </div>
                <span
                  className="font-mono-num font-black text-[10.5px] tabular-nums shrink-0 px-1.5 py-0.5 border"
                  style={{
                    color: isFail ? 'var(--color-aged-paper)' : accentColor,
                    backgroundColor: isFail ? 'var(--color-poster-red)' : 'var(--bg-surface)',
                    borderColor: isFail ? 'var(--border-strong)' : accentColor,
                  }}
                >
                  {item.valueText}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
