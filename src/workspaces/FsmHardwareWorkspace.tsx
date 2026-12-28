import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, Thermometer, Radio, RefreshCw, RotateCcw, Wrench, Zap } from 'lucide-react';
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import { FsmInterlockFlowCard } from './diag/FsmInterlockFlowCard';
import { HardwareWaveformCard } from './diag/HardwareWaveformCard';
import { PreflightHardwareCheckCard } from './diag/PreflightHardwareCheckCard';

/**
 * 独立懒加载子工作台 · 03 整车状态机联锁与硬件传感器诊断台（Phase 4 完整版）
 * - 切入时支持 2Hz 自动按需轮询 REQ_DIAG，切离工作台自动停轮询零开销
 * - 内置 6 阶段 FSM 联锁图、纯 SVG 多通道示波器、7 项赛前硬件自检清单与虚拟故障注入验测
 */
const FsmHardwareWorkspace: React.FC = () => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const [autoPoll, setAutoPoll] = useState(true);

  const requestDiagOnce = useCallback(
    async (silent = false) => {
      if (!serial.isConnected) return;
      try {
        await serial.client.sendFrame('REQ_DIAG', {}, { silent: true });
      } catch (err: any) {
        if (!silent) {
          pushToast(`拉取硬件诊断失败: ${err?.message ?? err}`, 'error');
        }
      }
    },
    [serial.isConnected, serial.client, pushToast]
  );

  // 工作台挂载且已连接时按 2Hz (500ms) 自动采集诊断帧，卸载即停零后台占用
  useEffect(() => {
    if (!serial.isConnected || !autoPoll) return;
    requestDiagOnce(true);
    const id = window.setInterval(() => {
      requestDiagOnce(true);
    }, 500);
    return () => window.clearInterval(id);
  }, [serial.isConnected, autoPoll, requestDiagOnce]);

  return (
    <div
      className="flex-1 min-w-0 min-h-0 overflow-y-auto p-4"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      <div className="max-w-7xl mx-auto space-y-3.5">
        {/* 顶部构成主义重工业报头：工作台标识 + 自动轮询开关 + 拉取/离线虚拟车入口 */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b-4"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="con-agitprop-tag text-[11px]">WS-03</span>
              <h2 className="text-base font-black tracking-wide">整车状态机联锁与硬件传感器诊断台</h2>
              <span
                className={`wb-badge text-[10px] ${
                  serial.isConnected
                    ? serial.isMockSession
                      ? 'wb-badge-cyan'
                      : 'wb-badge-success'
                    : ''
                }`}
              >
                {serial.isConnected
                  ? serial.isMockSession
                    ? '虚拟下位机在线'
                    : 'H7 主控在线'
                  : '未连接'}
              </span>
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              独立隔离工作台：实时监控底盘 ↔ 视觉 ↔ 机械臂联锁流程、四轮麦轮电流/转速与电压温度波形，提供赛前 7 项硬件自检。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!serial.isConnected && (
              <button onClick={serial.connectLocalMock} className="wb-btn wb-btn-cyan text-xs">
                <Cpu className="w-3.5 h-3.5" />
                <span>启动离线虚拟车联调</span>
              </button>
            )}

            <label
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border-[3px] text-xs font-black cursor-pointer select-none"
              style={{
                backgroundColor: autoPoll && serial.isConnected ? 'var(--color-gold)' : 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: autoPoll && serial.isConnected ? 'var(--color-ink)' : 'var(--text-primary)',
                boxShadow: '3px 3px 0 var(--border-strong)',
              }}
            >
              <input
                type="checkbox"
                checked={autoPoll}
                onChange={(e) => setAutoPoll(e.target.checked)}
              />
              <Radio className="w-3.5 h-3.5" />
              <span>2Hz 自动采样</span>
            </label>

            <button
              disabled={!serial.isConnected}
              onClick={() => requestDiagOnce(false)}
              className="wb-btn wb-btn-primary text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>立即拉取诊断</span>
            </button>
          </div>
        </div>

        {/* 虚拟下位机专属硬件故障注入验测条（一键验出红警波形与自检阻断） */}
        {serial.isMockSession && (
          <div
            className="px-3 py-2.5 border-[3px] flex flex-wrap items-center justify-between gap-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: '4px 4px 0 var(--color-poster-red)',
            }}
          >
            <span className="font-black flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--accent-text)' }}>
              <Wrench className="w-3.5 h-3.5" />
              <span>虚拟硬件故障注入（实时验证示波器警戒线与自检阻断）：</span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => serial.updateMockFaults({ lowBattery: !serial.mockFaults.lowBattery })}
                className={`wb-btn !py-1 !px-2 text-[11px] ${serial.mockFaults.lowBattery ? 'wb-btn-danger' : ''}`}
              >
                <Zap className="w-3 h-3" />
                <span>{serial.mockFaults.lowBattery ? '欠压告警中' : '注入欠压 20.8V'}</span>
              </button>
              <button
                type="button"
                onClick={() => serial.updateMockFaults({ overTemp: !serial.mockFaults.overTemp })}
                className={`wb-btn !py-1 !px-2 text-[11px] ${serial.mockFaults.overTemp ? 'wb-btn-danger' : ''}`}
              >
                <Thermometer className="w-3 h-3" />
                <span>{serial.mockFaults.overTemp ? '过温告警中' : '注入过温 78°C'}</span>
              </button>
              <button
                type="button"
                onClick={() => serial.updateMockFaults({ stallWheel: !serial.mockFaults.stallWheel })}
                className={`wb-btn !py-1 !px-2 text-[11px] ${serial.mockFaults.stallWheel ? 'wb-btn-danger' : ''}`}
              >
                <span>{serial.mockFaults.stallWheel ? 'FL堵转中' : '注入FL堵转 3.1A'}</span>
              </button>
              <button
                type="button"
                onClick={() => serial.resetMockDevice()}
                className="wb-btn !py-1 !px-2 text-[11px]"
              >
                <RotateCcw className="w-3 h-3" />
                <span>一键清故障</span>
              </button>
            </div>
          </div>
        )}

        {/* 主双栏布局：左（联锁状态机 + 多通道波形），右（赛前 7 项自检清单） */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
          <div className="xl:col-span-8 space-y-3.5">
            <SectionErrorBoundary name="整车联锁状态机" compact>
              <FsmInterlockFlowCard />
            </SectionErrorBoundary>

            <SectionErrorBoundary name="多通道硬件实时波形" compact>
              <HardwareWaveformCard />
            </SectionErrorBoundary>
          </div>

          <div className="xl:col-span-4">
            <SectionErrorBoundary name="赛前硬件自检清单" compact>
              <PreflightHardwareCheckCard />
            </SectionErrorBoundary>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FsmHardwareWorkspace;
