import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Compass,
  Crosshair,
  Pause,
  Play,
  Power,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Target,
  Video,
} from 'lucide-react';
import {
  fetchVisionHealth,
  getVisionStreamUrl,
  VisionHealthResponse,
  VisionViewType,
} from '../../core/visionClient';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode } from '../../utils/taskCode';
import { FsmState, MATCH_PHASE_LABELS, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { QrH7DeliveryStatus } from '../../hooks/useQrScannerSession';

/** 轮询 /api/vision/health 获取树莓派视觉程序实时状态与检测结果（低占用、自动容错） */
export function useVisionHealthPoll(visionUrl: string, enabled: boolean, intervalMs = 500) {
  const [health, setHealth] = useState<VisionHealthResponse | null>(null);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    if (!enabled || !visionUrl) {
      setOnline(false);
      return;
    }
    let alive = true;
    let timer = 0;

    const poll = async () => {
      try {
        const res = await fetchVisionHealth(visionUrl);
        if (!alive) return;
        setHealth(res);
        setOnline(true);
      } catch {
        if (!alive) return;
        setOnline(false);
      } finally {
        if (alive) {
          timer = window.setTimeout(poll, intervalMs);
        }
      }
    };

    poll();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [visionUrl, enabled, intervalMs]);

  return { health, online };
}

/**
 * 紧边界矢量数字格：自适应铺满容器，通过精确裁切 viewBox 让实际字形墨迹占满格内空间，
 * 在 7 寸横屏 (1024×600 / 800×480) 与 PC 预览下均确保巨字醒目远超 15mm 赛规硬指标。
 * - 第 1、3 组（物块色序）：可传 colorAccentHex 显示物块颜色底条；
 * - 第 2、4 组（位置/顺序码）：isPositionGroup=true，严禁使用物块颜色，改用中性工业编号框，彻底消除歧义。
 */
const GiantDigitCell: React.FC<{
  char: string;
  colorAccentHex?: string;
  isPositionGroup?: boolean;
  dimmed?: boolean;
}> = ({ char, colorAccentHex, isPositionGroup = false, dimmed = false }) => {
  const showColorBar = Boolean(colorAccentHex && !isPositionGroup && !dimmed);
  return (
    <div
      className="relative flex-1 min-w-0 h-full border-2 flex items-center justify-center overflow-hidden"
      style={{
        backgroundColor: isPositionGroup ? 'var(--bg-elevated)' : 'var(--bg-surface)',
        borderColor: dimmed
          ? 'var(--border-strong)'
          : showColorBar
            ? colorAccentHex
            : 'var(--border-strong)',
        borderBottomWidth: showColorBar ? 7 : 3,
      }}
    >
      <svg
        viewBox="14 10 52 76"
        preserveAspectRatio="xMidYMid meet"
        className="w-[92%] h-[92%] block select-none"
        aria-label={char}
      >
        <text
          x="40"
          y="78"
          textAnchor="middle"
          fill={dimmed ? 'var(--text-muted)' : 'var(--text-primary)'}
          fontFamily="'JetBrains Mono', 'Arial Black', ui-monospace, monospace"
          fontWeight="900"
          fontSize="94"
        >
          {char}
        </text>
      </svg>
    </div>
  );
};

/** Pi 端侧左侧 60% 巨字任务码纵向主区（B1 / B2 两张巨字卡上下各占 50%，卡底附映射核对胶囊） */
export const PiTaskCodeBanner: React.FC<{
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  liveQrText?: string;
}> = ({ taskCode, taskInfo, liveQrText }) => {
  const rawMatch = taskCode.match(/(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})\s*\+\s*(\d{3})/);
  const b1Left = taskInfo?.valid
    ? taskInfo.batch1.colorIds.map(String)
    : rawMatch
      ? rawMatch[1].split('')
      : [];
  const b1Right = taskInfo?.valid
    ? taskInfo.batch1.positions.map(String)
    : rawMatch
      ? rawMatch[2].split('')
      : [];
  const b2Left = taskInfo?.valid
    ? taskInfo.batch2.colorIds.map(String)
    : rawMatch
      ? rawMatch[3].split('')
      : [];
  const b2Right = taskInfo?.valid
    ? taskInfo.batch2.positions.map(String)
    : rawMatch
      ? rawMatch[4].split('')
      : [];

  const renderBatchCard = (
    badge: string,
    subLabel: string,
    leftGroupLabel: string,
    rightGroupLabel: string,
    leftGroup: string[],
    rightGroup: string[]
  ) => {
    const hasDigits = leftGroup.length === 3 && rightGroup.length === 3;
    const leftDigits = hasDigits ? leftGroup : ['-', '-', '-'];
    const rightDigits = hasDigits ? rightGroup : ['-', '-', '-'];
    const isStrictValid = Boolean(taskInfo?.valid && hasDigits);

    return (
      <div
        className="flex-1 min-h-0 border-[3px] flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: '4px 4px 0 var(--border-strong)',
        }}
      >
        {/* 卡顶构成主义墨黑红边报头：批次 + 明确区分左物块色序 / 右目标位号 */}
        <div
          className="shrink-0 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] leading-none border-b-[3px]"
          style={{
            backgroundColor: 'var(--color-ink)',
            color: 'var(--color-aged-paper)',
            borderColor: 'var(--color-poster-red)',
          }}
        >
          <div className="flex items-center gap-2">
            <span
              className="px-2 py-0.5 font-display text-[11px] font-black tracking-wider con-angle-neg3 border"
              style={{
                backgroundColor: badge === 'B1' ? 'var(--color-poster-red)' : 'var(--color-gold)',
                color: badge === 'B1' ? 'var(--color-aged-paper)' : 'var(--color-ink)',
                borderColor: 'var(--color-aged-paper)',
              }}
            >
              {badge}
            </span>
            <span className="font-black tracking-wide" style={{ color: 'var(--color-aged-paper)' }}>
              {subLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono-num font-bold" style={{ color: 'var(--color-gold)' }}>
            <span>{leftGroupLabel}</span>
            <span>+</span>
            <span>{rightGroupLabel}</span>
          </div>
        </div>

        <div className="flex-1 min-h-0 p-2.5 sm:p-3 flex flex-col gap-2 overflow-hidden">
          {/* 中间主体：6 位巨字自适应铺满整卡宽与高 */}
          <div className="flex-1 min-h-0 flex items-center gap-2 sm:gap-2.5">
            {/* 组 1 / 组 3：物块颜色序列（带物块底色条） */}
            <div className="flex-1 min-w-0 h-full flex items-center gap-1.5 sm:gap-2">
              {leftDigits.map((ch, idx) => (
                <GiantDigitCell
                  key={`c-${idx}`}
                  char={ch}
                  dimmed={!hasDigits}
                  colorAccentHex={hasDigits ? COLOR_CODE[ch] : undefined}
                />
              ))}
            </div>

            <span
              className="font-mono-num font-black select-none shrink-0 leading-none"
              style={{
                fontSize: 'clamp(28px, 4vw, 56px)',
                color: hasDigits ? 'var(--color-poster-red)' : 'var(--text-muted)',
              }}
            >
              +
            </span>

            {/* 组 2 / 组 4：目标位号（中性工业方框，绝不使用物块颜色） */}
            <div className="flex-1 min-w-0 h-full flex items-center gap-1.5 sm:gap-2">
              {rightDigits.map((ch, idx) => (
                <GiantDigitCell
                  key={`p-${idx}`}
                  char={ch}
                  dimmed={!hasDigits}
                  isPositionGroup={true}
                />
              ))}
            </div>
          </div>

          {/* 卡底紧凑映射核对胶囊（仅左侧物块带色点，右侧目标位号无色标） */}
          <div className="shrink-0 flex items-center justify-center gap-2 min-h-[26px]">
            {isStrictValid ? (
              leftGroup.map((key, idx) => {
                const rKey = rightGroup[idx];
                return (
                  <div
                    key={idx}
                    className="flex-1 max-w-[168px] flex items-center justify-center gap-1.5 px-2 py-1 border-2 text-[11px] font-mono-num"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
                  >
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="w-2.5 h-2.5 border border-[#1a1a1a] inline-block shrink-0"
                        style={{ backgroundColor: COLOR_CODE[key] ?? '#64748b' }}
                      />
                      <span className="font-sans font-black" style={{ color: 'var(--text-primary)' }}>
                        {COLOR_MAP[key] ?? key}
                      </span>
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>→</span>
                    <span
                      className="px-1.5 font-black"
                      style={{
                        backgroundColor: 'var(--color-ink)',
                        color: 'var(--color-aged-paper)',
                      }}
                    >
                      位 {rKey}
                    </span>
                  </div>
                );
              })
            ) : (
              <div className="text-[11px] font-bold truncate" style={{ color: taskCode && taskInfo?.error ? 'var(--color-poster-red)' : 'var(--text-muted)' }}>
                {taskCode && taskInfo?.error
                  ? taskInfo.error
                  : liveQrText
                    ? `视觉预扫: ${liveQrText}`
                    : '等待二维码串口 / 任务码同步'}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      className="flex-1 min-h-0 h-full p-2.5 sm:p-3 flex flex-col gap-2.5 select-none overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)' }}
      data-testid="pi-task-code-banner"
    >
      {renderBatchCard('B1', '第一批', '组1 物块色序(1-6)', '组2 放置位号(1-3)', b1Left, b1Right)}
      {renderBatchCard('B2', '第二批', '组3 物块色序(1-6)', '组4 放置位号(1-3)', b2Left, b2Right)}
    </section>
  );
};

/** 可复用的紧凑视觉实时结果卡片（供 Pi 驾驶舱右侧视觉栏与 PC 监控侧栏共用） */
export const VisionRealtimeStatsBlock: React.FC<{
  health: VisionHealthResponse | null;
  online: boolean;
  compact?: boolean;
}> = ({ health, online, compact = false }) => {
  const target = health?.target;
  const found = Boolean(online && target?.found);
  const hasPhys = found && target?.phys_x_mm !== null && target?.phys_x_mm !== undefined && target?.phys_y_mm !== null && target?.phys_y_mm !== undefined;

  return (
    <div className={`space-y-1.5 font-mono-num ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
      {/* 状态头部：FPS + FSM + Mapper */}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
            online ? 'wb-badge-success' : 'wb-badge-warning'
          }`}
        >
          <Radio className="w-3 h-3 shrink-0" />
          <span>{online && health ? `${health.fps.toFixed(1)} FPS` : '视觉离线'}</span>
        </span>
        <span
          className="px-2 py-0.5 rounded-full border truncate max-w-[140px]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: online ? 'var(--accent-text)' : 'var(--text-muted)',
          }}
          title={health?.fsm_state ? `视觉 FSM: ${health.fsm_state}` : '等待视觉 FSM 状态'}
        >
          FSM: {online && health ? health.fsm_state || health.preview_mode : '--'}
        </span>
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: online && health?.mapper_valid ? 'var(--success)' : 'var(--text-muted)',
          }}
          title="手眼 / 像素到并联 SCARA 物理坐标标定状态"
        >
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          <span>{online && health?.mapper_valid ? '标定OK' : '未标定'}</span>
        </span>
      </div>

      {/* 核心检测结果网格 */}
      <div className="grid grid-cols-2 gap-1.5">
        <div
          className="px-2 py-1.5 rounded-xl border"
          style={{
            backgroundColor: found ? 'var(--success-soft)' : 'var(--bg-surface)',
            borderColor: found ? 'var(--success)' : 'var(--border-subtle)',
          }}
        >
          <div className="text-[9px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Target className="w-2.5 h-2.5" />
            <span>目标识别</span>
          </div>
          <div
            className="font-bold truncate mt-0.5"
            style={{ color: found ? 'var(--success)' : 'var(--text-muted)' }}
          >
            {found ? target?.label || target?.mode || 'LOCKED' : online ? 'SEARCHING' : '--'}
          </div>
        </div>

        <div
          className="px-2 py-1.5 rounded-xl border"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[9px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Crosshair className="w-2.5 h-2.5" />
            <span>SCARA 物理偏差</span>
          </div>
          <div className="font-bold truncate mt-0.5" style={{ color: hasPhys ? 'var(--cyan)' : 'var(--text-muted)' }}>
            {hasPhys
              ? `${target!.phys_x_mm! >= 0 ? '+' : ''}${target!.phys_x_mm!.toFixed(1)}, ${target!.phys_y_mm! >= 0 ? '+' : ''}${target!.phys_y_mm!.toFixed(1)}mm`
              : found && target?.dx_px !== undefined && target?.dy_px !== undefined
                ? `Δ ${target.dx_px.toFixed(0)}, ${target.dy_px.toFixed(0)}px`
                : '-- mm'}
          </div>
        </div>
      </div>

      {/* SCARA 高位转盘 (ω/ETA) 或 低位三环偏航补偿 (Δθ) 遥测行 */}
      {online && health && (health.turntable || health.align) && (
        <div
          className="px-2 py-1 rounded-lg border flex flex-wrap items-center justify-between gap-1.5 text-[10px]"
          style={{
            backgroundColor: health.turntable?.trigger_ready ? 'var(--success-soft)' : 'var(--bg-surface)',
            borderColor: health.turntable?.trigger_ready ? 'var(--success)' : 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {health.turntable && (
            <>
              <span style={{ color: 'var(--cyan)' }}>
                ω <strong>{health.turntable.omega_deg_s >= 0 ? '+' : ''}{health.turntable.omega_deg_s.toFixed(1)}°/s</strong>
              </span>
              <span style={{ color: health.turntable.trigger_ready ? 'var(--success)' : 'var(--accent-text)' }}>
                {health.turntable.mode.toUpperCase()}
                {health.turntable.eta_s !== null ? ` · ${health.turntable.eta_s.toFixed(2)}s` : ''}
                {health.turntable.trigger_ready ? ' · GRAB' : ''}
              </span>
            </>
          )}
          {health.align && (
            <>
              <span style={{ color: 'var(--warning)' }}>
                低位 Δθ <strong>{health.align.delta_theta_deg >= 0 ? '+' : ''}{health.align.delta_theta_deg.toFixed(2)}°</strong>
              </span>
              {health.align.slots_mm?.['2'] && (
                <span style={{ color: 'var(--text-muted)' }}>
                  中环({health.align.slots_mm['2'][0].toFixed(1)},{health.align.slots_mm['2'][1].toFixed(1)})
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* 附加信息：圆环/圆度 或 QR 识别文本 */}
      {online && target && (target.qr_text || target.ring_count !== undefined || target.circularity !== undefined) && (
        <div
          className="px-2 py-1 rounded-lg border flex flex-wrap items-center justify-between gap-1.5 text-[10px]"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          {target.qr_text && (
            <span className="inline-flex items-center gap-1 truncate" style={{ color: 'var(--accent-text)' }}>
              <QrCode className="w-3 h-3 shrink-0" />
              <span className="truncate">QR: {target.qr_text}</span>
            </span>
          )}
          {target.ring_count !== undefined && (
            <span>
              圆环 <strong style={{ color: 'var(--text-primary)' }}>{target.ring_count}</strong>
              {target.circularity !== undefined ? ` · 圆度 ${target.circularity.toFixed(2)}` : ''}
            </span>
          )}
          {target.dx_px !== undefined && target.dy_px !== undefined && hasPhys && (
            <span style={{ color: 'var(--text-muted)' }}>
              px({target.dx_px.toFixed(0)},{target.dy_px.toFixed(0)})
            </span>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Pi 端侧右上 46% 实时视觉流面板（智能省电模式）：
 * - 赛前待命态：自动以 8fps / 55% 低功耗拉流预览，右上支持手动暂停/开流
 * - 发车跑圈态：自动挂起 MJPEG 视频流省电与降 CPU 占用（保留 2Hz 文字识别与偏差遥测），支持一键临时恢复
 * - 离线态：一键调用 /api/vision/service 拉起或重启 gc-vision.service，免掏手机连 SSH
 */
export const PiVisionLivePane: React.FC<{
  visionUrl: string;
  health: VisionHealthResponse | null;
  online: boolean;
  autoPauseForRace?: boolean;
  onControlVisionService?: (action: 'start' | 'restart') => Promise<void>;
  serviceBusy?: boolean;
}> = ({
  visionUrl,
  health,
  online,
  autoPauseForRace = false,
  onControlVisionService,
  serviceBusy = false,
}) => {
  const [viewType, setViewType] = useState<VisionViewType>('annotated');
  const [imgError, setImgError] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [manualPaused, setManualPaused] = useState(false);
  const [forceLiveInRace, setForceLiveInRace] = useState(false);

  // 新一轮回到待命态时清除发车临时强开标记
  useEffect(() => {
    if (!autoPauseForRace) setForceLiveInRace(false);
  }, [autoPauseForRace]);

  useEffect(() => {
    setImgError(false);
    setNonce((n) => n + 1);
  }, [visionUrl, viewType]);

  const pausedByRace = autoPauseForRace && !forceLiveInRace && !manualPaused;
  const streamActive = online && !manualPaused && !pausedByRace && !imgError;

  const target = health?.target;
  const found = Boolean(online && target?.found);
  const hasPhys =
    found &&
    target?.phys_x_mm !== null &&
    target?.phys_x_mm !== undefined &&
    target?.phys_y_mm !== null &&
    target?.phys_y_mm !== undefined;

  return (
    <section
      className="flex-1 min-h-0 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)' }}
      data-testid="pi-vision-live-pane"
    >
      {/* 顶部构成主义墨黑红边 28px 单行切换条 */}
      <div
        className="h-7 px-2 border-b-[3px] flex items-center justify-between gap-1.5 shrink-0"
        style={{ backgroundColor: 'var(--color-ink)', borderColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="px-1.5 py-px font-display text-[9px] font-black tracking-wider shrink-0"
            style={{ backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }}
          >
            VIS
          </span>
          <Video className="w-3 h-3 shrink-0" style={{ color: 'var(--color-gold)' }} />
          <span className="text-[11px] font-black truncate" style={{ color: 'var(--color-aged-paper)' }}>
            SCARA 实时视觉
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="wb-segmented !border-2 !shadow-none">
            {(
              [
                { id: 'annotated', label: '标注' },
                { id: 'raw', label: '原图' },
                { id: 'mask', label: '掩膜' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                onClick={() => setViewType(item.id)}
                className={`wb-seg-btn !py-0 !px-1.5 !text-[10px] leading-tight ${viewType === item.id ? 'active' : ''}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              if (pausedByRace) {
                setForceLiveInRace(true);
                setManualPaused(false);
              } else {
                setManualPaused((v) => !v);
              }
              setImgError(false);
            }}
            className="px-1.5 py-0.5 border text-[9.5px] font-black inline-flex items-center gap-0.5 cursor-pointer"
            style={{
              backgroundColor: streamActive ? 'var(--color-gold)' : 'transparent',
              borderColor: 'var(--color-gold)',
              color: streamActive ? 'var(--color-ink)' : 'var(--color-gold)',
            }}
            title={streamActive ? '暂停视频流以省电降低 CPU 负载' : '开启 20fps 高清实时画面'}
          >
            {streamActive ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
            <span>{streamActive ? '暂停' : '开流'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImgError(false);
              setNonce((n) => n + 1);
            }}
            className="p-0.5 hover:bg-[var(--color-gold)] hover:text-[#1a1a1a]"
            style={{ color: 'var(--color-aged-paper)' }}
            title="重连视觉流"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 中间最大化纯视频画面 / 省电挂起卡 / 离线一键拉起卡 */}
      <div className="flex-1 min-h-0 p-1.5 flex overflow-hidden">
        <div
          className="flex-1 min-h-0 min-w-0 overflow-hidden border-2 bg-[#141414] flex items-center justify-center relative"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {pausedByRace ? (
            <div className="space-y-2 text-center px-3 py-2 text-[11px] font-mono-num" style={{ color: 'var(--color-gold)' }}>
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 border font-sans font-black text-[10px]" style={{ borderColor: 'var(--color-gold)', backgroundColor: 'rgba(212,168,67,0.14)' }}>
                <Pause className="w-3 h-3" />
                <span>赛中省电挂起 · 视觉识别后台运行中</span>
              </div>
              <div className="text-[10px] opacity-90">
                {online && health ? `${health.fps.toFixed(1)} FPS · 目标 ${found ? target?.label || 'LOCKED' : 'SEARCH'}` : '等待视觉状态…'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setForceLiveInRace(true);
                  setManualPaused(false);
                  setImgError(false);
                }}
                className="wb-btn text-[10px] !py-0.5 !px-2.5"
              >
                <Play className="w-3 h-3" />
                <span>临时恢复画面</span>
              </button>
            </div>
          ) : manualPaused ? (
            <div className="space-y-2 text-center px-3 py-2 text-[11px]" style={{ color: 'var(--color-gold)' }}>
              <div className="font-black" style={{ color: 'var(--color-aged-paper)' }}>
                画面已手动暂停（省电模式）
              </div>
              <div className="font-mono-num text-[10px] opacity-85">
                {online && health ? `后台识别 ${health.fps.toFixed(1)} FPS · 点击下方恢复预览` : '文字遥测仍持续轮询'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setManualPaused(false);
                  setImgError(false);
                  setNonce((n) => n + 1);
                }}
                className="wb-btn wb-btn-cyan text-[10px] !py-0.5 !px-3"
              >
                <Play className="w-3 h-3" />
                <span>开启 15fps 预览</span>
              </button>
            </div>
          ) : !online || imgError ? (
            <div className="space-y-2 text-center px-3 py-2 text-[11px]" style={{ color: 'var(--color-gold)' }}>
              <div className="font-black tracking-wide" style={{ color: 'var(--color-aged-paper)' }}>
                {online ? '视频流中断，点击重连' : '视觉服务未在线 (:8080)'}
              </div>
              <div className="font-mono-num text-[9.5px] break-all opacity-80">{visionUrl}</div>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {onControlVisionService && (
                  <button
                    type="button"
                    disabled={serviceBusy}
                    onClick={() => {
                      void onControlVisionService('restart').then(() => {
                        setImgError(false);
                        setNonce((n) => n + 1);
                      });
                    }}
                    className="wb-btn wb-btn-primary text-[10px] !py-1 !px-2.5"
                  >
                    <Power className={`w-3 h-3 ${serviceBusy ? 'animate-spin' : ''}`} />
                    <span>{serviceBusy ? '启动中…' : '一键启动/重启视觉服务'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setImgError(false);
                    setNonce((n) => n + 1);
                  }}
                  className="wb-btn text-[10px] !py-1 !px-2.5"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>重连</span>
                </button>
              </div>
            </div>
          ) : (
            <img
              key={`${visionUrl}-${viewType}-${nonce}`}
              src={getVisionStreamUrl(visionUrl, viewType, 15, 75)}
              alt="并联 SCARA 视觉实时画面"
              onError={() => setImgError(true)}
              className="w-full h-full object-contain"
            />
          )}

          {/* 画面左上角构成主义硬直角 FPS 角标 */}
          <div
            className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 border text-[9.5px] font-mono-num font-black flex items-center gap-1"
            style={{
              backgroundColor: 'rgba(20, 20, 20, 0.88)',
              borderColor: online ? '#4ade80' : '#d4a843',
              color: online ? '#4ade80' : '#d4a843',
            }}
          >
            <span
              className="w-1.5 h-1.5 inline-block"
              style={{ backgroundColor: online ? '#4ade80' : '#d4a843' }}
            />
            <span>{online && health ? `${health.fps.toFixed(1)} FPS${streamActive ? ' · HD' : ' · ECO'}` : 'OFFLINE'}</span>
          </div>
        </div>
      </div>

      {/* 底部 26px 极窄视觉结果单行信息条 */}
      <div
        className="h-[26px] px-2 border-t flex items-center justify-between gap-2 text-[10px] font-mono-num shrink-0 overflow-hidden"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span
            className="inline-flex items-center gap-1 font-bold shrink-0"
            style={{ color: found ? 'var(--success)' : 'var(--text-muted)' }}
          >
            <Target className="w-3 h-3 shrink-0" />
            <span>{found ? target?.label || target?.mode || 'LOCKED' : online ? 'SEARCH' : '--'}</span>
          </span>
          <span
            className="inline-flex items-center gap-0.5 truncate"
            style={{ color: hasPhys ? 'var(--cyan)' : 'var(--text-muted)' }}
          >
            <Crosshair className="w-3 h-3 shrink-0" />
            <span>
              {hasPhys
                ? `${target!.phys_x_mm! >= 0 ? '+' : ''}${target!.phys_x_mm!.toFixed(1)},${target!.phys_y_mm! >= 0 ? '+' : ''}${target!.phys_y_mm!.toFixed(1)}mm`
                : '-- mm'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {online && health?.turntable && (
            <span style={{ color: health.turntable.trigger_ready ? 'var(--success)' : 'var(--accent-text)' }}>
              ω{health.turntable.omega_deg_s.toFixed(0)}°/s
              {health.turntable.trigger_ready ? '·GRAB' : ''}
            </span>
          )}
          {online && health?.align && (
            <span style={{ color: 'var(--warning)' }}>
              Δθ{health.align.delta_theta_deg.toFixed(1)}°
            </span>
          )}
          <span
            className="inline-flex items-center gap-0.5"
            style={{ color: online && health?.mapper_valid ? 'var(--success)' : 'var(--text-muted)' }}
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            <span>{online && health?.mapper_valid ? '标定OK' : '未标定'}</span>
          </span>
        </div>
      </div>
    </section>
  );
};

/** Pi 端侧右下角正方形地图右侧的紧凑赛场仪表卡（零冗余、零滚动，充分利用横屏余宽） */
export const PiTelemetryMiniPanel: React.FC<{
  telemetry: TelemetryState;
  fsm: FsmState | null;
  isSerialConnected: boolean;
  qrPortOpen: boolean;
  qrDelivery: QrH7DeliveryStatus;
  activeGroupName: string;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
  /** 赛中看板底部一键复位/重开新圈回调（切回地图右侧大按钮发车面板） */
  onResetNewRun?: () => void;
  /** 发车结果徽标（如 P1·兜底默认 / P1·阻断 H-I） */
  launchBadge?: string;
}> = ({
  telemetry,
  fsm,
  isSerialConnected,
  qrPortOpen,
  qrDelivery,
  activeGroupName,
  minClearanceMm,
  unsafeSegmentCount,
  totalTravelTimeS,
  onResetNewRun,
  launchBadge,
}) => {
  const phaseMeta = MATCH_PHASE_LABELS[telemetry.matchPhase] ?? MATCH_PHASE_LABELS[0];
  const isLowBatt =
    isSerialConnected && telemetry.busVoltage > 1 && telemetry.busVoltage < FW_CFG.LOW_BATTERY_V;
  const hasRealPose = isSerialConnected && telemetry.hasPose;

  const qrBadgeText =
    qrDelivery.state === 'acked'
      ? 'QR→H7✓'
      : qrDelivery.state === 'sending'
        ? `QR发${qrDelivery.attempts}/${qrDelivery.maxAttempts}`
        : qrDelivery.state === 'waiting_h7'
          ? 'QR待H7'
          : qrDelivery.state === 'timeout'
            ? 'QR无ACK'
            : qrPortOpen
              ? 'QR在线'
              : 'QR离线';

  return (
    <aside
      className="flex-1 min-w-0 h-full border-l-[3px] p-1.5 flex flex-col justify-between gap-1 overflow-hidden select-none font-mono-num"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      data-testid="pi-telemetry-mini-panel"
    >
      {/* 1. 电池电压 (欠压高亮) + 比赛阶段 */}
      <div
        className="px-2 py-1 border-2 flex items-center justify-between gap-1.5 shrink-0"
        style={{
          backgroundColor: isLowBatt ? 'var(--danger-soft)' : 'var(--bg-elevated)',
          borderColor: isLowBatt ? 'var(--color-poster-red)' : 'var(--border-strong)',
        }}
      >
        <div className="min-w-0">
          <div className="text-[9px] font-sans leading-none" style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-muted)' }}>
            {isLowBatt ? '⚠ 电池欠压' : '总线电压'}
          </div>
          <div
            className="text-sm font-black leading-tight mt-0.5"
            style={{ color: isLowBatt ? 'var(--danger)' : 'var(--text-primary)' }}
          >
            {telemetry.busVoltage > 0 ? `${telemetry.busVoltage.toFixed(2)}V` : '--.-V'}
          </div>
        </div>
        <span
          className="px-1.5 py-0.5 rounded-md text-[10px] font-sans font-bold shrink-0 border"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: phaseMeta.color,
            color: phaseMeta.color,
          }}
        >
          {phaseMeta.label}
        </span>
      </div>

      {/* 2. 实车位姿 (X/Y/Yaw) + 夹放计数 */}
      <div
        className="px-2 py-1 rounded-xl border space-y-0.5 shrink-0"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Compass className="w-3 h-3" style={{ color: hasRealPose ? 'var(--success)' : 'var(--text-muted)' }} />
            <span>YAW</span>
          </span>
          <strong style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
            {hasRealPose ? `${telemetry.yawDeg >= 0 ? '+' : ''}${telemetry.yawDeg.toFixed(1)}°` : '--.-°'}
          </strong>
        </div>
        <div className="flex items-center justify-between text-[10px]">
          <span style={{ color: 'var(--text-muted)' }}>XY</span>
          <strong style={{ color: hasRealPose ? 'var(--text-primary)' : 'var(--text-muted)' }}>
            {hasRealPose ? `${telemetry.odomX.toFixed(2)}, ${telemetry.odomY.toFixed(2)}m` : '--,--'}
          </strong>
        </div>
        <div
          className="pt-1 border-t flex items-center justify-between text-[10px]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="font-sans" style={{ color: 'var(--text-muted)' }}>抓 / 放</span>
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
            <span><strong>{telemetry.picked}</strong>/6 · <strong>{telemetry.placed}</strong>/6</span>
            {telemetry.placed >= 3 && (
              <span
                className="px-1 font-mono-num text-[8.5px] font-black border"
                style={{ backgroundColor: 'var(--color-gold)', borderColor: 'var(--border-strong)', color: 'var(--color-ink)' }}
                title="车尾 WS2812B 已切显第 2 批"
              >
                B2
              </span>
            )}
          </span>
        </div>
      </div>

      {/* 3. 整车状态机 FSM 当前段与阻塞原因 */}
      <div
        className="px-2 py-1 rounded-xl border space-y-0.5 shrink-0"
        style={{
          backgroundColor: fsm?.blockedBy ? 'var(--warning-soft)' : 'var(--bg-elevated)',
          borderColor: fsm?.blockedBy ? 'var(--warning)' : 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-1 text-[9px]">
          <span className="font-sans font-semibold" style={{ color: 'var(--text-muted)' }}>FSM 联锁</span>
          <span
            className="font-bold truncate"
            style={{
              color:
                fsm?.state === 'FAULT'
                  ? 'var(--danger)'
                  : fsm?.blockedBy
                    ? 'var(--warning)'
                    : 'var(--accent-text)',
            }}
          >
            {fsm ? fsm.state : '待机'}
          </span>
        </div>
        <div className="text-[10px] font-sans truncate" style={{ color: 'var(--text-primary)' }}>
          {fsm
            ? fsm.blockedBy
              ? `阻塞: ${fsm.blockedBy}`
              : `S${fsm.stepIdx + 1} · ${fsm.subStep || '运行正常'}`
            : '等待下位机 FSM 上报'}
        </div>
      </div>

      {/* 4. 链路健康 + 路线组与净空快览 */}
      <div
        className="px-2 py-1 border-2 space-y-0.5 shrink-0 text-[9.5px]"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between gap-1">
          <span
            className="font-black truncate"
            style={{ color: isSerialConnected ? 'var(--success)' : 'var(--text-muted)' }}
          >
            ● {isSerialConnected ? 'H7在线' : 'H7离线'}
          </span>
          <span
            className="font-black truncate"
            style={{
              color:
                qrDelivery.state === 'acked'
                  ? 'var(--success)'
                  : qrDelivery.state === 'timeout'
                    ? 'var(--warning)'
                    : 'var(--cyan)',
            }}
          >
            {qrBadgeText}
          </span>
        </div>
        <div className="flex items-center justify-between gap-1 text-[9px]" style={{ color: 'var(--text-secondary)' }}>
          <span className="font-sans font-bold truncate max-w-[96px]" title={launchBadge || activeGroupName}>
            {launchBadge || activeGroupName}
          </span>
          <span
            className="inline-flex items-center gap-0.5 shrink-0 font-black"
            style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
          >
            <ShieldCheck className="w-2.5 h-2.5" />
            {unsafeSegmentCount > 0 ? `险${unsafeSegmentCount}` : `+${minClearanceMm.toFixed(0)}mm`}
          </span>
          <span className="shrink-0 font-black" style={{ color: 'var(--cyan)' }}>
            {totalTravelTimeS.toFixed(1)}s
          </span>
        </div>
      </div>

      {/* 5. 赛中常驻大号【复位 / 新圈】触控按钮：跑完一圈或急停后一拍切回大按钮发车区 */}
      {onResetNewRun && (
        <button
          type="button"
          onClick={onResetNewRun}
          className="w-full py-1.5 px-2 border-[3px] text-[11px] font-sans font-black inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:translate-y-[1px]"
          style={{
            backgroundColor: 'var(--color-gold)',
            borderColor: 'var(--border-strong)',
            color: 'var(--color-ink)',
            boxShadow: '2px 2px 0 var(--border-strong)',
          }}
          title="复位本轮状态并切回大按钮发车选区，准备跑下一圈"
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          <span>复位 / 重开新圈</span>
        </button>
      )}
    </aside>
  );
};

/** Pi 驾驶舱左侧地图底部极简姿态/净空状态条（保留导出向后兼容） */
export const PiMapFooterStrip: React.FC<{
  telemetry: TelemetryState;
  isSerialConnected: boolean;
  minClearanceMm: number;
  unsafeSegmentCount: number;
  totalTravelTimeS: number;
}> = ({ telemetry, isSerialConnected, minClearanceMm, unsafeSegmentCount, totalTravelTimeS }) => {
  const hasRealPose = isSerialConnected && telemetry.hasPose;
  return (
    <div
      className="shrink-0 px-2.5 py-1 border-t flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num select-none"
      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1">
          <Compass className="w-3 h-3" style={{ color: hasRealPose ? 'var(--success)' : 'var(--text-muted)' }} />
          <span>YAW</span>
          <strong style={{ color: hasRealPose ? 'var(--text-primary)' : 'var(--text-muted)' }}>
            {hasRealPose ? `${telemetry.yawDeg >= 0 ? '+' : ''}${telemetry.yawDeg.toFixed(1)}°` : '--.-°'}
          </strong>
        </span>
        <span>
          XY{' '}
          <strong style={{ color: hasRealPose ? 'var(--cyan)' : 'var(--text-muted)' }}>
            {hasRealPose ? `${telemetry.odomX.toFixed(2)},${telemetry.odomY.toFixed(2)}` : '--,--'}
          </strong>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span
          className="inline-flex items-center gap-1 font-semibold"
          style={{ color: unsafeSegmentCount > 0 ? 'var(--danger)' : 'var(--success)' }}
        >
          <ShieldCheck className="w-3 h-3" />
          {unsafeSegmentCount > 0 ? `碰擦${unsafeSegmentCount}段` : `+${minClearanceMm.toFixed(0)}mm`}
        </span>
        <span className="inline-flex items-center gap-1" style={{ color: 'var(--cyan)' }}>
          <Activity className="w-3 h-3" />
          {totalTravelTimeS.toFixed(1)}s
        </span>
      </div>
    </div>
  );
};
