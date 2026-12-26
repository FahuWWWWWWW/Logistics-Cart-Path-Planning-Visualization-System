import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Compass,
  Crosshair,
  QrCode,
  Radio,
  RefreshCw,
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
import { TelemetryState } from '../../types';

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
 * 紧边界矢量数字格：通过精确裁切 viewBox 让实际字形墨迹铺满容器，
 * 在 7 寸横屏 (154.2×85.9mm, 1024×600 或 800×480) 下确保单个数字物理长宽均 ≥ 16×16mm (> 15mm 规则硬指标)。
 */
const GiantDigitCell: React.FC<{
  char: string;
  accentHex?: string;
  dimmed?: boolean;
}> = ({ char, accentHex, dimmed = false }) => {
  return (
    <div
      className="relative rounded-xl border flex items-center justify-center shrink-0 overflow-hidden"
      style={{
        width: 'clamp(78px, 11.2vw, 138px)',
        height: 'clamp(86px, 19.6vh, 146px)',
        backgroundColor: 'var(--bg-surface)',
        borderColor: dimmed ? 'var(--border-subtle)' : accentHex || 'var(--accent-border)',
        borderBottomWidth: accentHex && !dimmed ? 5 : 1,
      }}
    >
      <svg
        viewBox="12 10 56 76"
        preserveAspectRatio="none"
        className="w-[96%] h-[96%] block select-none"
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

/** Pi 端侧全宽裁判巨字任务码带（双行 B1 / B2，7 寸屏实测每字长宽均 > 15mm，零触控全程常驻） */
export const PiTaskCodeBanner: React.FC<{
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  liveQrText?: string;
}> = ({ taskCode, taskInfo, liveQrText }) => {
  // 即使扫码值（如测试码 123+321+156+651）未通过 1~3 环号严格校验，也必须原样点亮 12 位巨字供裁判与调试核对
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

  const renderBatchLine = (
    badge: string,
    subLabel: string,
    leftGroup: string[],
    rightGroup: string[]
  ) => {
    const hasDigits = leftGroup.length === 3 && rightGroup.length === 3;
    const leftDigits = hasDigits ? leftGroup : ['-', '-', '-'];
    const rightDigits = hasDigits ? rightGroup : ['-', '-', '-'];
    const isStrictValid = Boolean(taskInfo?.valid && hasDigits);

    return (
      <div className="flex items-center justify-between gap-2 w-full">
        {/* 批次角标 */}
        <div className="flex flex-col items-center justify-center shrink-0 w-12 sm:w-14">
          <span className="ef-tag text-[11px] !px-2 !py-0.5">{badge}</span>
          <span className="text-[10px] font-semibold mt-1 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
            {subLabel}
          </span>
        </div>

        {/* 6 位巨字数字 + 中间加号（每字 ≥ 16×16mm） */}
        <div className="flex items-center justify-center gap-1.5 sm:gap-2 flex-1 min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5">
            {leftDigits.map((ch, idx) => (
              <GiantDigitCell
                key={`c-${idx}`}
                char={ch}
                dimmed={!hasDigits}
                accentHex={hasDigits ? COLOR_CODE[ch] : undefined}
              />
            ))}
          </div>

          <span
            className="font-mono-num font-black select-none shrink-0 leading-none"
            style={{
              fontSize: 'clamp(28px, 4.2vw, 52px)',
              color: hasDigits ? 'var(--accent)' : 'var(--text-muted)',
            }}
          >
            +
          </span>

          <div className="flex items-center gap-1 sm:gap-1.5">
            {rightDigits.map((ch, idx) => (
              <GiantDigitCell
                key={`p-${idx}`}
                char={ch}
                dimmed={!hasDigits}
                accentHex={hasDigits ? (COLOR_CODE[ch] || 'var(--cyan)') : undefined}
              />
            ))}
          </div>
        </div>

        {/* 右侧紧凑 6 色双序语义摘要（宽屏完整显示，7寸 1024px 屏让位保巨字宽度） */}
        <div className="hidden xl:flex flex-col gap-1 shrink-0 w-[136px]">
          {isStrictValid ? (
            leftGroup.map((key, idx) => {
              const rKey = rightGroup[idx];
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between px-2 py-0.5 rounded-lg border text-[11px] font-mono-num"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/25 inline-block shrink-0"
                      style={{ backgroundColor: COLOR_CODE[key] ?? '#64748b' }}
                    />
                    <span className="font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {COLOR_MAP[key] ?? key}
                    </span>
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/25 inline-block shrink-0"
                      style={{ backgroundColor: COLOR_CODE[rKey] ?? '#64748b' }}
                    />
                    <span className="font-sans font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {COLOR_MAP[rKey] ?? rKey}
                    </span>
                  </span>
                </div>
              );
            })
          ) : (
            <div
              className="text-[10px] text-center px-2 py-2 rounded-xl border border-dashed leading-snug"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              {taskCode && taskInfo?.error ? (
                <span style={{ color: 'var(--warning)' }}>{taskInfo.error}</span>
              ) : liveQrText ? (
                <span style={{ color: 'var(--cyan)' }}>视觉预扫: {liveQrText}</span>
              ) : (
                '等待二维码串口 / 任务码'
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <section
      className="shrink-0 px-2.5 sm:px-3 py-1.5 border-b flex flex-col gap-1.5 select-none"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
      data-testid="pi-task-code-banner"
    >
      {renderBatchLine('B1', '第一批', b1Left, b1Right)}
      {renderBatchLine('B2', '第二批', b2Left, b2Right)}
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
 * Pi 端侧零触控双栏驾驶舱下层右侧：实时视觉流画面 + 实时视觉处理结果面板
 * 与左侧 2.4m 场地地图并排，去掉冗余第三遥测栏，确保 7 寸横屏 (1024×600) 一屏全览零滚动
 */
export const PiVisionLivePane: React.FC<{
  visionUrl: string;
  health: VisionHealthResponse | null;
  online: boolean;
}> = ({ visionUrl, health, online }) => {
  const [viewType, setViewType] = useState<VisionViewType>('annotated');
  const [imgError, setImgError] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    setImgError(false);
    setNonce((n) => n + 1);
  }, [visionUrl, viewType]);

  return (
    <section
      className="flex-1 min-w-0 border-l flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      data-testid="pi-vision-live-pane"
    >
      {/* 紧凑栏头：标题 + 视图切换 + 重连 */}
      <div
        className="px-2.5 py-1.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="ef-tag">VIS</span>
          <Video className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
          <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            并联 SCARA 实时视觉
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="wb-segmented">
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
                className={`wb-seg-btn !py-0.5 !px-2 !text-[10px] ${viewType === item.id ? 'active' : ''}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setImgError(false);
              setNonce((n) => n + 1);
            }}
            className="p-1 rounded-full hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title="重连视觉流"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 主体：实时视频流 + 实时结果面板（宽屏左右并排，窄屏上下紧凑） */}
      <div className="flex-1 min-h-0 p-2 flex flex-col lg:flex-row gap-2 overflow-hidden">
        {/* 视频画面 */}
        <div
          className="flex-1 min-h-0 min-w-0 rounded-xl overflow-hidden border bg-[#06070a] flex items-center justify-center relative"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {imgError ? (
            <div className="space-y-1.5 text-center px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <div className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                视觉流等待连接
              </div>
              <div className="font-mono-num text-[10px] break-all opacity-75">{visionUrl}</div>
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
          ) : (
            <img
              key={`${visionUrl}-${viewType}-${nonce}`}
              src={getVisionStreamUrl(visionUrl, viewType, 12, 72)}
              alt="并联 SCARA 视觉实时画面"
              onError={() => setImgError(true)}
              className="w-full h-full object-contain"
            />
          )}

          {/* 画面左上角轻量 FPS / 模式角标 */}
          <div
            className="pointer-events-none absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono-num flex items-center gap-1.5"
            style={{ backgroundColor: 'rgba(8, 10, 15, 0.78)', color: online ? '#4ade80' : '#f59e0b' }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: online ? '#4ade80' : '#f59e0b' }}
            />
            <span>{online && health ? `${health.fps.toFixed(1)} FPS · ${health.preview_mode.toUpperCase()}` : 'OFFLINE'}</span>
          </div>
        </div>

        {/* 实时处理结果侧条（紧凑常驻，零滚动） */}
        <div className="lg:w-[220px] xl:w-[250px] shrink-0 flex flex-col justify-between gap-1.5 overflow-y-auto">
          <VisionRealtimeStatsBlock health={health} online={online} compact />
        </div>
      </div>
    </section>
  );
};

/** Pi 驾驶舱左侧地图底部极简姿态/净空状态条（完全置于地图画布外，不压地图） */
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
