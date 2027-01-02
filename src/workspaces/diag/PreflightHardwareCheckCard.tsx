import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  evaluateHardwarePreflight,
  HardwarePreflightItem,
} from '../../core/hardwareDiagnostics';
import { fetchVisionHealth, fetchVisionParams } from '../../core/visionClient';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { ModuleManualButton } from '../../components/ModuleManualModal';
import {
  telemetryStore,
  useFsmState,
  useHardwareDiag,
  useLidarCalib,
  useRcAuthority,
  useScaraState,
  useTelemetrySnapshot,
  useVisionSnapshot,
} from '../../core/telemetryStore';

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * 赛前 10 秒全车主动体检与红/黄项一步快捷修复面板（构成主义紧凑零滚动版）
 * - 覆盖 11 项硬检：H7 链路 / 电压 / HWT101 / 温度 / 四轮电流 / FSM / QR / 双达妙收拢 / 雷达齿条与校准 / RC 归属 / 视觉 FPS·标定·曝光
 */
export const PreflightHardwareCheckCard: React.FC = () => {
  const { serial, qrScanner, visionUrl } = useComm();
  const { pushToast } = useAppToast();
  const telemetry = useTelemetrySnapshot();
  const diag = useHardwareDiag();
  const fsm = useFsmState();
  const scara = useScaraState();
  const lidarCalib = useLidarCalib();
  const visionSnap = useVisionSnapshot();
  const rcAuth = useRcAuthority();

  const [scanning, setScanning] = useState(false);
  const [scanStepText, setScanStepText] = useState('');
  const [scanProgress, setScanProgress] = useState(0);
  const [lastScanAt, setLastScanAt] = useState<string | null>(null);
  const [visionAutoExposure, setVisionAutoExposure] = useState<boolean | null>(null);
  const [fixingId, setFixingId] = useState<string | null>(null);

  const probeVisionQuiet = useCallback(async () => {
    try {
      const health = await fetchVisionHealth(visionUrl);
      telemetryStore.setVisionSnapshot({ online: true, health });
      try {
        const params = await fetchVisionParams(visionUrl);
        setVisionAutoExposure(params.isp?.auto_exposure ?? null);
      } catch {
        setVisionAutoExposure(null);
      }
      return true;
    } catch {
      telemetryStore.setVisionSnapshot({ online: false, health: null });
      setVisionAutoExposure(null);
      return false;
    }
  }, [visionUrl]);

  // 一键 10 秒全车主动体检：串行探测 H7 诊断 + RC 权限 + SCARA + 雷达 + 树莓派视觉
  const handleRunFullCheck = useCallback(async () => {
    if (scanning) return;
    setScanning(true);
    setScanProgress(10);

    try {
      if (serial.isConnected) {
        setScanStepText('1/5 拉取 H7 电压与传感器快照…');
        setScanProgress(20);
        try {
          await serial.client.sendFrame('REQ_DIAG', {}, { silent: true });
        } catch {
          // 忽略单帧超时
        }
        await sleep(70);

        setScanStepText('2/5 核验航模遥控器权限归属…');
        setScanProgress(40);
        try {
          await serial.client.sendFrame('REQ_RC', {}, { silent: true });
        } catch {
          // ignore
        }
        await sleep(70);

        setScanStepText('3/5 查询双达妙 SCARA 与收拢态…');
        setScanProgress(60);
        try {
          await serial.sendScaraCtrl({ action: 'status' }, { silent: true });
        } catch {
          // ignore
        }
        await sleep(70);

        setScanStepText('4/5 查询启停区雷达齿条与校准…');
        setScanProgress(80);
        try {
          await serial.client.sendLidarCtrl({ action: 'status' });
        } catch {
          // ignore
        }
      } else {
        setScanStepText('串口未连，跳过 H7 帧直接探测视觉…');
        setScanProgress(70);
      }

      setScanStepText('5/5 探测树莓派视觉 FPS 与曝光锁…');
      setScanProgress(92);
      const visOk = await probeVisionQuiet();

      await sleep(200);
      setScanProgress(100);
      const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setLastScanAt(nowStr);
      pushToast(
        serial.isConnected
          ? `全车 11 项体检完成（视觉${visOk ? '在线' : '离线'}）`
          : `视觉${visOk ? '在线' : '离线'}；请先连接 H7 串口完成整车核查`,
        serial.isConnected ? 'success' : 'warning'
      );
    } finally {
      setScanning(false);
      setScanStepText('');
      window.setTimeout(() => setScanProgress(0), 600);
    }
  }, [scanning, serial, probeVisionQuiet, pushToast]);

  const handleQuickFix = useCallback(
    async (item: HardwarePreflightItem) => {
      if (!item.fixAction || fixingId) return;
      setFixingId(item.id);
      try {
        switch (item.fixAction) {
          case 'connect_mock':
            serial.connectLocalMock();
            await sleep(250);
            break;
          case 'pull_diag':
            if (serial.isConnected) {
              await serial.client.sendFrame('REQ_DIAG', {}, { silent: true });
              await serial.sendScaraCtrl({ action: 'status' }, { silent: true });
              pushToast('已重发硬件诊断与 SCARA 状态查询', 'info');
            }
            break;
          case 'reset_fsm':
            if (serial.isRcOverride) {
              pushToast(`航模遥控器接管中 (${serial.rcMode})，请先拨回 AUTO 再复位`, 'warning');
              break;
            }
            await serial.client.sendReset();
            pushToast('已发送整车 FSM 复位指令', 'success');
            await sleep(200);
            break;
          case 'fold_scara':
            if (serial.isRcOverride) {
              pushToast(`航模遥控器接管中 (${serial.rcMode})，无法执行收拢`, 'warning');
              break;
            }
            if (await serial.sendScaraCtrl({ action: 'fold' })) {
              pushToast('已触发 SCARA 半错峰收拢（约 1.3s），稍后自动复查…', 'info');
              await sleep(1600);
              await serial.sendScaraCtrl({ action: 'status' }, { silent: true });
            }
            break;
          case 'clear_scara_err':
            if (await serial.sendScaraCtrl({ action: 'clear_err', axis: 'B' })) {
              pushToast('已下发双轴清错，正在复查机械臂状态…', 'info');
              await sleep(220);
              await serial.sendScaraCtrl({ action: 'status' }, { silent: true });
            }
            break;
          case 'retract_lidar':
            if (await serial.sendLidarCtrl('retract', { servoMs: 300 })) {
              await sleep(450);
              await serial.client.sendLidarCtrl({ action: 'status' });
            }
            break;
          case 'probe_lidar':
            await serial.client.sendLidarCtrl({ action: 'status' });
            pushToast('已查询雷达在线与校准状态', 'info');
            break;
          case 'probe_vision': {
            const ok = await probeVisionQuiet();
            pushToast(ok ? '树莓派视觉服务已在线' : '仍无法连接树莓派视觉服务', ok ? 'success' : 'warning');
            break;
          }
          case 'probe_rc':
            await serial.sendReqRc();
            break;
        }
      } catch (err: any) {
        pushToast(`快捷修复失败: ${err?.message ?? err}`, 'error');
      } finally {
        setFixingId(null);
      }
    },
    [fixingId, serial, probeVisionQuiet, pushToast]
  );

  const summary = useMemo(
    () =>
      evaluateHardwarePreflight({
        isSerialConnected: serial.isConnected,
        telemetry,
        diag,
        fsm,
        qrPortOpen: qrScanner.status.open,
        qrDeliveryState: qrScanner.status.h7Delivery.state,
        scara,
        lidarCalib,
        visionOnline: visionSnap.online,
        visionFps: visionSnap.health?.fps ?? null,
        visionMapperValid: visionSnap.health?.mapper_valid ?? null,
        visionAutoExposure,
        rcMode: rcAuth.mode,
        rcOnline: rcAuth.online,
        includeExtendedChecks: true,
      }),
    [
      serial.isConnected,
      telemetry,
      diag,
      fsm,
      qrScanner.status.open,
      qrScanner.status.h7Delivery.state,
      scara,
      lidarCalib,
      visionSnap,
      visionAutoExposure,
      rcAuth,
    ]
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
      {/* 墨黑红边报头 + 一键体检按钮 + 大号判定印章 */}
      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 border-b-[3px] shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderBottomColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="px-1.5 py-0.5 font-display text-[9.5px] font-black tracking-wider con-angle-neg3 shrink-0"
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
          <span className="font-display font-black text-[11.5px] tracking-wide truncate">
            全车赛前体检 ({summary.items.length}项)
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ModuleManualButton manualId="preflight-11" darkHeader />
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleRunFullCheck()}
            className="px-2 py-0.5 border-[2px] text-[9.5px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: 'var(--color-gold)',
              borderColor: 'var(--color-aged-paper)',
              color: 'var(--color-ink)',
            }}
            title={lastScanAt ? `上次体检：${lastScanAt}` : '主动串行查询 H7、RC、SCARA、雷达与树莓派视觉'}
          >
            {scanning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Stethoscope className="w-3 h-3" />}
            <span>{scanning ? '体检中' : '一键体检'}</span>
          </button>

          <span
            className="px-1.5 py-0.5 font-display text-[9.5px] font-black tracking-wider shrink-0"
            style={{ backgroundColor: stampBg, color: stampFg }}
          >
            {stampText}
          </span>
        </div>
      </div>

      {/* 极细主动扫描进度条 */}
      {(scanning || scanProgress > 0) && (
        <div
          className="px-2.5 py-1 border-b-2 shrink-0 space-y-1"
          style={{
            backgroundColor: 'rgba(212,168,67,0.16)',
            borderBottomColor: 'var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between text-[9.5px] font-bold">
            <span className="truncate">{scanStepText || '体检完成'}</span>
            <span className="font-mono-num tabular-nums">{scanProgress}%</span>
          </div>
          <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--bg-elevated)' }}>
            <div
              className="h-full transition-all duration-150"
              style={{
                width: `${scanProgress}%`,
                backgroundColor: 'var(--color-poster-red)',
              }}
            />
          </div>
        </div>
      )}

      <div className="p-2 flex-1 min-h-0 flex flex-col gap-1.5 overflow-y-auto">
        {/* 硬件故障位图解码告警条 */}
        {summary.decodedFaults.length > 0 && (
          <div
            className="px-2 py-1 border-[2px] space-y-0.5 text-[10px] shrink-0"
            style={{
              backgroundColor: 'var(--color-poster-red)',
              borderColor: 'var(--border-strong)',
              color: 'var(--color-aged-paper)',
            }}
          >
            <div className="font-black flex items-center gap-1">
              <XCircle className="w-3 h-3 shrink-0" />
              <span>MCU 故障位图 0x{(diag?.faultFlags ?? 0).toString(16).toUpperCase()}</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {summary.decodedFaults.map((msg) => (
                <span
                  key={msg}
                  className="px-1 py-px text-[9px] font-black"
                  style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
                >
                  {msg}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 11 项紧凑硬边逐条体检表 + 快捷修复按钮 */}
        <div className="flex flex-col gap-1">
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
            const isMotionBlocked =
              (item.fixAction === 'fold_scara' || item.fixAction === 'reset_fsm') &&
              serial.isRcOverride;
            const showFix = Boolean(item.fixAction && item.severity !== 'pass');
            const isFixing = fixingId === item.id;

            return (
              <div
                key={item.id}
                className="px-2 py-1 border-2 flex items-center justify-between gap-1.5"
                style={{
                  backgroundColor: isFail
                    ? 'rgba(204, 0, 0, 0.10)'
                    : isWarn
                      ? 'rgba(212, 168, 67, 0.14)'
                      : 'var(--bg-elevated)',
                  borderColor: isFail ? 'var(--color-poster-red)' : 'var(--border-strong)',
                  borderLeftWidth: '4px',
                  borderLeftColor: accentColor,
                }}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="font-display text-[9px] font-black w-3.5 text-center shrink-0 opacity-65"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <Icon className="w-3 h-3 shrink-0" style={{ color: accentColor }} />
                  <div className="min-w-0">
                    <div
                      className="text-[10.5px] font-black truncate leading-tight"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.label}
                    </div>
                    <div
                      className="text-[9px] truncate leading-tight"
                      style={{ color: 'var(--text-muted)' }}
                      title={item.detail}
                    >
                      {item.detail}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {showFix && (
                    <button
                      type="button"
                      disabled={isFixing || isMotionBlocked}
                      onClick={() => void handleQuickFix(item)}
                      className="px-1.5 py-0.5 border text-[9px] font-black inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                      style={{
                        backgroundColor: isFail ? 'var(--color-poster-red)' : 'var(--color-gold)',
                        borderColor: 'var(--color-ink)',
                        color: isFail ? 'var(--color-aged-paper)' : 'var(--color-ink)',
                      }}
                      title={
                        isMotionBlocked
                          ? `航模遥控器接管中 (${serial.rcMode})，请先拨回 AUTO`
                          : item.fixLabel
                      }
                    >
                      {isFixing ? (
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      ) : (
                        <Wrench className="w-2.5 h-2.5" />
                      )}
                      <span>{item.fixLabel}</span>
                    </button>
                  )}

                  <span
                    className="font-mono-num font-black text-[9.5px] tabular-nums shrink-0 px-1 py-0.5 border"
                    style={{
                      color: isFail ? 'var(--color-aged-paper)' : accentColor,
                      backgroundColor: isFail ? 'var(--color-poster-red)' : 'var(--bg-surface)',
                      borderColor: isFail ? 'var(--border-strong)' : accentColor,
                    }}
                  >
                    {item.valueText}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 底部极简时间戳栏 */}
      <div
        className="px-2.5 py-1 border-t-2 text-[9px] font-mono-num tabular-nums flex items-center justify-between shrink-0"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderTopColor: 'var(--border-strong)',
          color: 'var(--text-muted)',
        }}
      >
        <span>红项必处理 · 黄项建议复核</span>
        <span>{lastScanAt ? `上次体检 ${lastScanAt}` : '点击右上「一键体检」主动探测'}</span>
      </div>
    </div>
  );
};
