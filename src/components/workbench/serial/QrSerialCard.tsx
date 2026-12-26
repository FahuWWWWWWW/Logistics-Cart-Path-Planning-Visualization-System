import React from 'react';
import { Plug, QrCode, RefreshCw, Send, Square, Unplug } from 'lucide-react';
import { useComm } from '../../../contexts/CommContext';

/**
 * QR · 独立二维码扫码模块纯 ASCII 第二串口卡片
 * 直接消费 CommContext，零 props 透传
 */
export const QrSerialCard: React.FC = () => {
  const { serial, qrScanner } = useComm();
  const { status, busy, selectedPort, setSelectedPort, baudRate, setBaudRate, autoConnectOnBoot, setAutoConnectOnBoot, stopReconnect, setForwardMode, resendToH7, openQrPort, closeQrPort } = qrScanner;

  return (
    <div className="wb-card p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="ef-tag">QR</span>
          <QrCode className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-text)' }} />
          <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
            二维码模块串口 (ASCII)
          </span>
        </div>
        <span
          className={`wb-badge text-[10px] shrink-0 ${
            status.open ? 'wb-badge-success' : status.reconnecting ? 'wb-badge-warning' : ''
          }`}
        >
          {status.open
            ? `${status.port} · ${status.baudRate}`
            : status.reconnecting
              ? `重连中 (${status.targetPort || 'QR'})`
              : '未连接'}
        </span>
      </div>

      <div className="grid grid-cols-12 gap-1.5 items-center">
        <select
          value={selectedPort}
          disabled={status.open || busy}
          onChange={(e) => setSelectedPort(e.target.value)}
          className="col-span-7 px-2 py-1 rounded-lg border text-[11px] font-mono-num"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          title="选择独立二维码扫码模块串口（与 H7 串口互不冲突）"
        >
          <option value="">{serial.bridgePorts.length > 0 ? '选择扫码串口…' : '点右侧刷新串口'}</option>
          {serial.bridgePorts.map((p) => (
            <option key={p.path} value={p.path}>
              {p.path}{p.friendlyName ? ` · ${p.friendlyName}` : ''}
            </option>
          ))}
        </select>

        <select
          value={baudRate}
          disabled={status.open || busy}
          onChange={(e) => setBaudRate(Number(e.target.value))}
          className="col-span-3 px-1.5 py-1 rounded-lg border text-[11px] font-mono-num"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
          title="二维码模块默认波特率 9600"
        >
          {[9600, 19200, 38400, 57600, 115200].map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => serial.refreshBridgePorts(false)}
          disabled={serial.bridgeLoading}
          className="col-span-2 wb-btn !py-1 !px-1 justify-center"
          title="刷新本机/树莓派串口列表"
        >
          <RefreshCw className={`w-3 h-3 ${serial.bridgeLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {status.open ? (
          <button
            type="button"
            disabled={busy}
            onClick={closeQrPort}
            className="wb-btn text-[11px] !py-1 !px-2.5"
          >
            <Unplug className="w-3 h-3" />
            <span>断开扫码口</span>
          </button>
        ) : status.reconnecting ? (
          <button
            type="button"
            onClick={stopReconnect}
            className="wb-btn text-[11px] !py-1 !px-2.5"
            style={{ color: 'var(--warning)' }}
          >
            <Square className="w-3 h-3" />
            <span>停止重连</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !selectedPort}
            onClick={() => openQrPort()}
            className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
          >
            <Plug className="w-3 h-3" />
            <span>连接扫码模块</span>
          </button>
        )}

        <div className="wb-segmented" title="现场直通：服务端自动发 TASK_CODE 给 H7（400ms×3 重发等 ACK + 迟连补发）；调试拦截：仅上位机展示不发 H7">
          <button
            type="button"
            onClick={() => setForwardMode('live')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[10px] ${status.forwardMode === 'live' ? 'active' : ''}`}
          >
            现场直通 H7
          </button>
          <button
            type="button"
            onClick={() => setForwardMode('debug_intercept')}
            className={`wb-seg-btn !py-0.5 !px-2 text-[10px] ${status.forwardMode === 'debug_intercept' ? 'active' : ''}`}
          >
            调试拦截
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-[10px]">
        <span style={{ color: 'var(--text-muted)' }}>
          {status.open ? '已启用 2s 物理断线自愈' : '连接后自动启用 2s 断线重连'}
        </span>
        <label
          className="inline-flex items-center gap-1 cursor-pointer shrink-0"
          style={{ color: 'var(--text-secondary)' }}
          title="勾选后下次启动工作台自动连接当前二维码模块串口"
        >
          <input
            type="checkbox"
            checked={autoConnectOnBoot}
            onChange={(e) => setAutoConnectOnBoot(e.target.checked)}
            className="accent-[var(--accent)]"
          />
          <span>下次自连</span>
        </label>
      </div>

      {status.forwardMode === 'debug_intercept' && (
        <div
          className="px-2 py-1 rounded-lg border text-[10px]"
          style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--warning)', color: 'var(--warning)' }}
        >
          当前处于【仅调试拦截】态：扫码结果仅展示在上位机，不会下发给 H7（切入 Pi 端侧将自动恢复直通）。
        </div>
      )}

      {status.lastScan && (
        <div
          className="pt-1.5 border-t flex items-center justify-between gap-1.5 font-mono-num text-[10px]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <strong
              className="truncate"
              style={{ color: status.lastScan.valid2027 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
              title={`最近扫码: ${status.lastScan.raw}`}
            >
              {status.lastScan.code}
            </strong>
            <span
              className={`wb-badge !py-0 !px-1.5 text-[9px] font-sans shrink-0 ${
                status.h7Delivery.state === 'acked'
                  ? 'wb-badge-success'
                  : status.h7Delivery.state === 'timeout' || status.h7Delivery.state === 'intercepted'
                    ? 'wb-badge-warning'
                    : status.h7Delivery.state === 'sending'
                      ? 'wb-badge-cyan'
                      : ''
              }`}
              title={status.h7Delivery.lastError || `H7投递状态: ${status.h7Delivery.state}`}
            >
              {status.h7Delivery.state === 'acked'
                ? 'H7✓'
                : status.h7Delivery.state === 'sending'
                  ? `发${status.h7Delivery.attempts}/${status.h7Delivery.maxAttempts}`
                  : status.h7Delivery.state === 'waiting_h7'
                    ? '待H7'
                    : status.h7Delivery.state === 'timeout'
                      ? '无ACK'
                      : status.h7Delivery.state === 'intercepted'
                        ? '拦截'
                        : '未校验'}
            </span>
          </div>
          <button
            type="button"
            onClick={resendToH7}
            className="p-1 rounded-md hover:bg-[var(--bg-hover)] shrink-0"
            style={{ color: 'var(--text-secondary)' }}
            title="立即向 STM32H7 重发当前任务码"
          >
            <Send className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
};
