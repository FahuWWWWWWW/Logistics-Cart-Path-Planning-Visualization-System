import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Cpu, Film, Radio, RefreshCw, RotateCcw, Thermometer, Wrench, Zap } from 'lucide-react';
import { useComm } from '../contexts/CommContext';
import { useAppToast } from '../contexts/AppToastContext';
import { useHardwareDiag, useTelemetrySnapshot } from '../core/telemetryStore';
import { useMatchBlackbox } from '../core/sessionRecorder';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import { FsmInterlockFlowCard } from './diag/FsmInterlockFlowCard';
import { HardwareWaveformCard } from './diag/HardwareWaveformCard';
import { MatchBlackboxTimelineCard } from './diag/MatchBlackboxTimelineCard';
import { PreflightHardwareCheckCard } from './diag/PreflightHardwareCheckCard';

/**
 * 独立懒加载子工作台 · WS-03 整车状态机联锁与硬件诊断台（构成主义一屏战情示波控制台）
 * - 1280×800 一屏尽览：顶部 4 格大号实时 KPI 仪表舱 + 左 8 列（6 阶段粗黑箭头链 FSM + 墨黑高对比 4 通道示波器）+ 右 4 列（赛前 7 项自检清单）
 * - 切入时支持 2Hz 自动按需轮询 REQ_DIAG，切离工作台自动停轮询零开销
 */
const FsmHardwareWorkspace: React.FC = () => {
  const { serial, qrScanner } = useComm();
  const { pushToast } = useAppToast();
  const telemetry = useTelemetrySnapshot();
  const diag = useHardwareDiag();
  const blackbox = useMatchBlackbox();
  const [autoPoll, setAutoPoll] = useState(true);
  const [lowerTab, setLowerTab] = useState<'scope' | 'blackbox'>('scope');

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

  useEffect(() => {
    if (!serial.isConnected || !autoPoll) return;
    requestDiagOnce(true);
    const id = window.setInterval(() => {
      requestDiagOnce(true);
    }, 500);
    return () => window.clearInterval(id);
  }, [serial.isConnected, autoPoll, requestDiagOnce]);

  // 顶部 4 格 KPI 仪表实时计算
  const kpi = useMemo(() => {
    const battV = diag?.battV ?? telemetry.busVoltage;
    const battKnown = serial.isConnected && Number.isFinite(battV) && battV > 0;
    const battDanger = battKnown && battV < 21.6;
    const battWarn = battKnown && !battDanger && battV < 22.8;

    const absCurr = diag ? diag.wheelCurrMa.map((v) => Math.abs(v)) : [];
    const peakCurr = absCurr.length > 0 ? Math.max(...absCurr) : null;
    const sumCurrA = absCurr.length > 0 ? absCurr.reduce((a, b) => a + b, 0) / 1000 : null;
    const currDanger = peakCurr !== null && peakCurr >= 2800;
    const currWarn = peakCurr !== null && !currDanger && peakCurr >= 1800;

    const imuTemp = diag?.imuTempC ?? null;
    const armTemp = diag?.armTempC ?? null;
    const maxTemp =
      imuTemp !== null || armTemp !== null ? Math.max(imuTemp ?? -99, armTemp ?? -99) : null;
    const tempDanger = maxTemp !== null && maxTemp >= 75;
    const tempWarn = maxTemp !== null && !tempDanger && maxTemp >= 60;

    const h7Label = serial.isConnected
      ? serial.isMockSession
        ? 'MOCK 虚拟车'
        : 'H7 实车在线'
      : 'H7 未连接';
    const qrLabel = qrScanner.status.open
      ? qrScanner.status.h7Delivery.state === 'acked'
        ? 'QR 已直通 ACK'
        : 'QR 串口在线'
      : 'QR 待命';

    return {
      battV,
      battKnown,
      battDanger,
      battWarn,
      peakCurr,
      sumCurrA,
      currDanger,
      currWarn,
      imuTemp,
      armTemp,
      tempDanger,
      tempWarn,
      h7Label,
      qrLabel,
    };
  }, [diag, telemetry.busVoltage, serial.isConnected, serial.isMockSession, qrScanner.status.open, qrScanner.status.h7Delivery.state]);

  return (
    <div
      className="flex-1 min-w-0 min-h-0 overflow-y-auto xl:overflow-hidden p-3 flex flex-col gap-2.5"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      {/* 1. 顶部构成主义紧凑战情报头 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-4 shrink-0"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="con-agitprop-tag text-[11px]">WS-03</span>
          <h2 className="font-display text-sm sm:text-base font-black tracking-wide truncate">
            整车状态机联锁 &amp; 硬件示波诊断台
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
            <button onClick={serial.connectLocalMock} className="wb-btn wb-btn-cyan text-xs !py-1 !px-2.5">
              <Cpu className="w-3.5 h-3.5" />
              <span>启动离线虚拟车联调</span>
            </button>
          )}

          <label
            className="inline-flex items-center gap-1.5 px-2.5 py-1 border-[3px] text-[11px] font-black cursor-pointer select-none"
            style={{
              backgroundColor: autoPoll && serial.isConnected ? 'var(--color-gold)' : 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: autoPoll && serial.isConnected ? 'var(--color-ink)' : 'var(--text-primary)',
              boxShadow: '2px 2px 0 var(--border-strong)',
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
            className="wb-btn wb-btn-primary text-xs !py-1 !px-2.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>立即拉取诊断</span>
          </button>
        </div>
      </div>

      {/* 2. 顶部 4 格大号实时等宽 KPI 仪表舱 */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 shrink-0 font-mono-num">
        {/* KPI-1: 24V 总线电压 */}
        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: kpi.battDanger
              ? 'var(--color-poster-red)'
              : kpi.battWarn
                ? 'var(--color-gold)'
                : 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: kpi.battDanger ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              BUS 24V / 电源总线
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {kpi.battKnown ? `${kpi.battV.toFixed(2)} V` : '--.-- V'}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 text-[9.5px] font-display font-black border-2 shrink-0"
            style={{
              backgroundColor: kpi.battDanger ? 'var(--color-ink)' : 'var(--bg-elevated)',
              borderColor: kpi.battDanger ? 'var(--color-aged-paper)' : 'var(--border-strong)',
              color: kpi.battDanger ? 'var(--color-gold)' : 'var(--text-primary)',
            }}
          >
            {kpi.battDanger ? '欠压红警' : kpi.battWarn ? '偏低预警' : kpi.battKnown ? '正常' : '待采集'}
          </span>
        </div>

        {/* KPI-2: ZDT 0x27 四轮相电流 */}
        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: kpi.currDanger
              ? 'var(--color-poster-red)'
              : kpi.currWarn
                ? 'var(--color-gold)'
                : 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: kpi.currDanger ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              ZDT 0x27 / 相电流峰值
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {kpi.peakCurr !== null ? `${kpi.peakCurr.toFixed(0)} mA` : '---- mA'}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[9px] font-bold opacity-75">Σ 总相电流</div>
            <div className="text-xs font-black tabular-nums">
              {kpi.sumCurrA !== null ? `${kpi.sumCurrA.toFixed(2)} A` : '-- A'}
            </div>
          </div>
        </div>

        {/* KPI-3: IMU & 机械臂温度 */}
        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: kpi.tempDanger
              ? 'var(--color-poster-red)'
              : kpi.tempWarn
                ? 'var(--color-gold)'
                : 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: kpi.tempDanger ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider opacity-75">
              THERMAL / IMU &amp; ARM
            </div>
            <div className="text-lg font-black tabular-nums leading-tight mt-0.5">
              {kpi.imuTemp !== null ? `${kpi.imuTemp.toFixed(1)}°C` : '--.-°C'}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[9px] font-bold opacity-75">SCARA 臂温</div>
            <div className="text-xs font-black tabular-nums">
              {kpi.armTemp !== null ? `${kpi.armTemp.toFixed(1)}°C` : '--.-°C'}
            </div>
          </div>
        </div>

        {/* KPI-4: H7 主控 + QR 双链路 */}
        <div
          className="px-3 py-2 border-[3px] flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--color-ink)',
            borderColor: 'var(--border-strong)',
            color: 'var(--color-aged-paper)',
            boxShadow: '3px 3px 0 var(--color-poster-red)',
          }}
        >
          <div className="min-w-0">
            <div className="text-[9.5px] font-display font-black tracking-wider" style={{ color: 'var(--color-gold)' }}>
              LINKS / H7 + QR 双链路
            </div>
            <div className="text-sm font-black truncate mt-1">{kpi.h7Label}</div>
          </div>
          <span
            className="px-2 py-0.5 text-[10px] font-display font-black shrink-0"
            style={{
              backgroundColor: qrScanner.status.open ? 'var(--color-gold)' : 'transparent',
              color: qrScanner.status.open ? 'var(--color-ink)' : 'var(--color-aged-paper)',
              border: '1.5px solid var(--color-gold)',
            }}
          >
            {kpi.qrLabel}
          </span>
        </div>
      </div>

      {/* 3. 虚拟下位机专属硬件故障注入验测条（仅 mock 会话展示） */}
      {serial.isMockSession && (
        <div
          className="px-3 py-1.5 border-[3px] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--color-poster-red)',
          }}
        >
          <span className="font-black flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--accent-text)' }}>
            <Wrench className="w-3.5 h-3.5" />
            <span>虚拟故障注入试验条：</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => serial.updateMockFaults({ lowBattery: !serial.mockFaults.lowBattery })}
              className={`wb-btn !py-0.5 !px-2 text-[10.5px] ${serial.mockFaults.lowBattery ? 'wb-btn-danger' : ''}`}
            >
              <Zap className="w-3 h-3" />
              <span>{serial.mockFaults.lowBattery ? '欠压告警中' : '注入欠压 20.8V'}</span>
            </button>
            <button
              type="button"
              onClick={() => serial.updateMockFaults({ overTemp: !serial.mockFaults.overTemp })}
              className={`wb-btn !py-0.5 !px-2 text-[10.5px] ${serial.mockFaults.overTemp ? 'wb-btn-danger' : ''}`}
            >
              <Thermometer className="w-3 h-3" />
              <span>{serial.mockFaults.overTemp ? '过温告警中' : '注入过温 78°C'}</span>
            </button>
            <button
              type="button"
              onClick={() => serial.updateMockFaults({ stallWheel: !serial.mockFaults.stallWheel })}
              className={`wb-btn !py-0.5 !px-2 text-[10.5px] ${serial.mockFaults.stallWheel ? 'wb-btn-danger' : ''}`}
            >
              <span>{serial.mockFaults.stallWheel ? 'FL堵转中' : '注入FL堵转 3.1A'}</span>
            </button>
            <button
              type="button"
              onClick={() => serial.resetMockDevice()}
              className="wb-btn !py-0.5 !px-2 text-[10.5px]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>一键清故障</span>
            </button>
          </div>
        </div>
      )}

      {/* 4. 主双栏满高布局：左 8 列（FSM + 弹性满高墨黑示波器），右 4 列（赛前 7 项一屏自检清单） */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
        <div className="xl:col-span-8 min-h-0 flex flex-col gap-3">
          <div className="shrink-0">
            <SectionErrorBoundary name="整车联锁状态机" compact>
              <FsmInterlockFlowCard />
            </SectionErrorBoundary>
          </div>

          <div className="flex-1 min-h-[260px] flex flex-col gap-1.5 overflow-hidden">
            {/* 左下双页签：[实时示波器 | 整圈黑匣子时间轴] */}
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="wb-segmented">
                <button
                  type="button"
                  onClick={() => setLowerTab('scope')}
                  className={`wb-seg-btn !py-0.5 !px-2.5 text-[10.5px] ${lowerTab === 'scope' ? 'active' : ''}`}
                >
                  <Activity className="w-3 h-3" />
                  <span>实时示波器</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLowerTab('blackbox')}
                  className={`wb-seg-btn !py-0.5 !px-2.5 text-[10.5px] ${lowerTab === 'blackbox' ? 'active' : ''}`}
                >
                  <Film className="w-3 h-3" />
                  <span>整圈黑匣子时间轴</span>
                  {blackbox.recording && (
                    <span className="ml-1 w-1.5 h-1.5 inline-block bg-red-500 animate-pulse" />
                  )}
                </button>
              </div>
              <span className="text-[9.5px] font-mono-num text-[var(--text-muted)] truncate">
                {blackbox.recording
                  ? `后台录制中 · ${(blackbox.elapsedMs / 1000).toFixed(1)}s`
                  : blackbox.activeFile
                    ? `已存黑匣子 · ${(blackbox.activeFile.durationMs / 1000).toFixed(1)}s · ${blackbox.activeFile.markers.length}打点`
                    : '后台自动录包已待命'}
              </span>
            </div>

            <div className="flex-1 min-h-0 flex flex-col">
              {lowerTab === 'scope' ? (
                <SectionErrorBoundary name="多通道硬件实时波形" compact>
                  <HardwareWaveformCard />
                </SectionErrorBoundary>
              ) : (
                <SectionErrorBoundary name="整圈赛程黑匣子时间轴" compact>
                  <MatchBlackboxTimelineCard />
                </SectionErrorBoundary>
              )}
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 min-h-0 flex flex-col">
          <SectionErrorBoundary name="赛前硬件自检清单" compact>
            <PreflightHardwareCheckCard />
          </SectionErrorBoundary>
        </div>
      </div>
    </div>
  );
};

export default FsmHardwareWorkspace;
