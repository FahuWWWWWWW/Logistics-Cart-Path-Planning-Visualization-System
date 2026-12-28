import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCode2,
  GitCompareArrows,
  HardDriveUpload,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  X,
} from 'lucide-react';
import { BlackboxReport, RouteGroup, RouteGroupMetrics, TelemetryState } from '../../types';
import { FW_CFG } from '../../core/constants';
import { evaluateRouteGroup } from '../../core/routeAnalytics';

export interface GroupSyncRecord {
  headerFingerprint?: string;
  headerAt?: string;
  flashFingerprint?: string;
  flashAt?: string;
}

interface PreflightCompareModalProps {
  isOpen: boolean;
  initialTab?: 'compare' | 'preflight';
  groups: RouteGroup[];
  activeGroupId: string;
  ghostGroupId: string | null;
  syncRecords: Record<string, GroupSyncRecord>;
  isSerialConnected: boolean;
  telemetry: TelemetryState;
  blackbox: BlackboxReport | null;
  onClose: () => void;
  onSelectGroup: (groupId: string) => void;
  onSetGhostGroupId: (groupId: string | null) => void;
  onJumpToSegment: (segIdx: number) => void;
  onUnlockAndReplanAll?: () => void;
  onGoToSerial: () => void;
  onExportHeader: () => void;
}

type CheckLevel = 'pass' | 'warn' | 'fail' | 'idle';

interface PreflightItem {
  id: string;
  title: string;
  level: CheckLevel;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

const PreflightCompareModal: React.FC<PreflightCompareModalProps> = ({
  isOpen,
  initialTab = 'compare',
  groups,
  activeGroupId,
  ghostGroupId,
  syncRecords,
  isSerialConnected,
  telemetry,
  blackbox,
  onClose,
  onSelectGroup,
  onSetGhostGroupId,
  onJumpToSegment,
  onUnlockAndReplanAll,
  onGoToSerial,
  onExportHeader,
}) => {
  const [tab, setTab] = useState<'compare' | 'preflight'>(initialTab);

  // 切换弹窗打开时同步初始 tab
  React.useEffect(() => {
    if (isOpen) setTab(initialTab);
  }, [isOpen, initialTab]);

  // Esc 关闭
  React.useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const rows = useMemo(() => {
    if (!isOpen) return [] as { group: RouteGroup; idx: number; metrics: RouteGroupMetrics }[];
    return groups.map((group, idx) => ({
      group,
      idx,
      metrics: evaluateRouteGroup(group),
    }));
  }, [isOpen, groups]);

  const activeRow = rows.find((r) => r.group.id === activeGroupId) ?? rows[0];

  const preflightItems = useMemo<PreflightItem[]>(() => {
    if (!activeRow) return [];
    const { group, metrics } = activeRow;
    const rec = syncRecords[group.id];
    const isFlashSynced = Boolean(rec?.flashFingerprint && rec.flashFingerprint === metrics.fingerprint);
    const isHeaderSynced = Boolean(rec?.headerFingerprint && rec.headerFingerprint === metrics.fingerprint);

    // 1. SAT 碰撞（300×300mm 启停框精准贴框为 0.0mm，只要 0 碰撞即 PASS）
    const satItem: PreflightItem =
      metrics.unsafeSegmentCount === 0
        ? {
            id: 'sat',
            title: '1. 300×300mm 旋转包络 SAT 碰撞检查',
            level: 'pass',
            detail: `全 ${group.segments.length} 段 0 碰撞，最小安全净空 +${metrics.minClearanceMm.toFixed(1)}mm（启停框 300×300 精准贴框正常）`,
          }
        : {
            id: 'sat',
            title: '1. 300×300mm 旋转包络 SAT 碰撞检查',
            level: 'fail',
            detail: `存在 ${metrics.unsafeSegmentCount} 段碰擦告警（最险 ${metrics.minClearanceMm.toFixed(1)}mm），严禁直接实车发车`,
            actionLabel:
              metrics.firstUnsafeSegIndex !== null ? `定位段 ${metrics.firstUnsafeSegIndex + 1}` : undefined,
            onAction:
              metrics.firstUnsafeSegIndex !== null
                ? () => {
                    onJumpToSegment(metrics.firstUnsafeSegIndex!);
                    onClose();
                  }
                : undefined,
          };

    // 2. 拓扑连通性
    const connItem: PreflightItem = metrics.connected
      ? {
          id: 'conn',
          title: '2. 必达工位连通性与障碍校验',
          level: 'pass',
          detail:
            group.blockedEdges.length > 0
              ? `已封锁 ${group.blockedEdges.join(', ')}，全部必达工位均可达`
              : '全网畅通无封锁边，全部必达工位可达',
        }
      : {
          id: 'conn',
          title: '2. 必达工位连通性与障碍校验',
          level: 'fail',
          detail: '当前封锁组合导致必达站点断连不可达，请解除冲突障碍或切至 A* 网格模式',
        };

    // 3. 手工锁定段提醒（列出精确段号并提供「定位查看航点」与「一键解锁重算」）
    const lockedSegs = group.segments
      .map((s, idx) => ({ seg: s, idx }))
      .filter((x) => x.seg.isManualLocked);
    const lockedTags = lockedSegs.map((x) => `S${x.idx + 1}(${x.seg.name})`).join('、');
    const lockItem: PreflightItem =
      lockedSegs.length === 0
        ? {
            id: 'lock',
            title: '3. 手工锁定航点检查',
            level: 'pass',
            detail: '全段均由规划引擎自动生成并跟随最新工位基准',
          }
        : {
            id: 'lock',
            title: '3. 手工锁定航点检查',
            level: 'warn',
            detail: `以下 ${lockedSegs.length} 段被手工锁定（障碍变更或全局重算不会自动改写其中间拐点）：${lockedTags}`,
            actionLabel: `定位 S${lockedSegs[0].idx + 1} 航点`,
            onAction: () => {
              onJumpToSegment(lockedSegs[0].idx);
              onClose();
            },
            secondaryActionLabel: onUnlockAndReplanAll ? '一键解锁重算' : undefined,
            onSecondaryAction: onUnlockAndReplanAll
              ? () => {
                  onUnlockAndReplanAll();
                }
              : undefined,
          };

    // 4. MCU 同步状态（脏检查）
    const syncItem: PreflightItem =
      isFlashSynced || isHeaderSynced
        ? {
            id: 'sync',
            title: '4. 路线同步状态（W25Q64 Flash / .h 导出）',
            level: 'pass',
            detail: [
              isFlashSynced ? `已固化到 MCU Flash (${rec?.flashAt ?? ''})` : null,
              isHeaderSynced ? `已导出最新 .h (${rec?.headerAt ?? ''})` : null,
            ]
              .filter(Boolean)
              .join(' · '),
          }
        : {
            id: 'sync',
            title: '4. 路线同步状态（W25Q64 Flash / .h 导出）',
            level: 'warn',
            detail: '当前路线组修改后尚未固化到 MCU Flash 或导出 .h，实车运行的可能仍是旧路线',
            actionLabel: isSerialConnected ? '去固化 Flash' : '立即导出 .h',
            onAction: () => {
              if (isSerialConnected) {
                onGoToSerial();
              } else {
                onExportHeader();
              }
              onClose();
            },
          };

    // 5. 串口链路与总线电压
    let linkItem: PreflightItem;
    if (!isSerialConnected) {
      linkItem = {
        id: 'link',
        title: '5. 通信链路与电池总线电压',
        level: 'idle',
        detail: '尚未连接无线 DAPLink / USB-CDC / Pi 串口桥（离线规划模式可忽略）',
        actionLabel: '打开实车联调',
        onAction: () => {
          onGoToSerial();
          onClose();
        },
      };
    } else if (telemetry.busVoltage <= 1) {
      linkItem = {
        id: 'link',
        title: '5. 通信链路与电池总线电压',
        level: 'warn',
        detail: '串口已连接，等待下位机 10Hz TELEMETRY 电压报文...',
      };
    } else if (telemetry.busVoltage < FW_CFG.LOW_BATTERY_V) {
      linkItem = {
        id: 'link',
        title: '5. 通信链路与电池总线电压',
        level: 'fail',
        detail: `总线电压 ${telemetry.busVoltage.toFixed(2)}V 低于欠压阈值 ${FW_CFG.LOW_BATTERY_V}V，请先更换 6S 锂电！`,
      };
    } else if (telemetry.busVoltage < 22.2) {
      linkItem = {
        id: 'link',
        title: '5. 通信链路与电池总线电压',
        level: 'warn',
        detail: `总线电压 ${telemetry.busVoltage.toFixed(2)}V 偏低（建议 ≥22.2V 再上场正赛）`,
      };
    } else {
      linkItem = {
        id: 'link',
        title: '5. 通信链路与电池总线电压',
        level: 'pass',
        detail: `链路在线，电池电压 ${telemetry.busVoltage.toFixed(2)}V 充沛，当前航向 ${telemetry.yawDeg.toFixed(1)}°`,
      };
    }

    // 6. 最近黑匣子 HWT101 航向传感器健康度
    let imuItem: PreflightItem;
    if (!blackbox || !blackbox.valid || blackbox.segs.length === 0) {
      imuItem = {
        id: 'imu',
        title: '6. 最近黑匣子 HWT101 航向传感器检查',
        level: 'idle',
        detail: '尚未拉取实车黑匣子报告（连接后可在实车联调页点击「读黑匣子」）',
      };
    } else {
      const badCount = blackbox.segs.filter((s) => !s.hwtOk).length;
      const maxCte = Math.max(...blackbox.segs.map((s) => s.maxCteMm));
      imuItem =
        badCount === 0
          ? {
              id: 'imu',
              title: '6. 最近黑匣子 HWT101 航向传感器检查',
              level: 'pass',
              detail: `第 ${blackbox.lap} 圈全 ${blackbox.segs.length} 段 HWT101 在线健康，最大跟踪 CTE ${maxCte}mm`,
            }
          : {
              id: 'imu',
              title: '6. 最近黑匣子 HWT101 航向传感器检查',
              level: 'fail',
              detail: `最近一圈有 ${badCount}/${blackbox.segs.length} 段 HWT101 掉线/异常，请检查串口接线与电源！`,
            };
    }

    return [satItem, connItem, lockItem, syncItem, linkItem, imuItem];
  }, [activeRow, syncRecords, isSerialConnected, telemetry, blackbox, onJumpToSegment, onGoToSerial, onExportHeader, onClose]);

  if (!isOpen) return null;

  const failCount = preflightItems.filter((i) => i.level === 'fail').length;
  const warnCount = preflightItems.filter((i) => i.level === 'warn').length;
  const ghostGroup = groups.find((g) => g.id === ghostGroupId);

  const badgeStyle = (level: CheckLevel) => {
    if (level === 'pass') return 'wb-badge-success';
    if (level === 'fail') return 'wb-badge-danger';
    if (level === 'warn') return 'wb-badge-warning';
    return 'wb-badge-neutral';
  };

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="lucian-modal-panel hud-dock hud-corners w-full max-w-4xl max-h-[88vh] rounded-[6px] flex flex-col overflow-hidden"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div
          className="px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <span className="ef-tag">FLIGHT</span>
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              多路线组横向对比 &amp; 赛前 3 秒一键体检
            </h3>
            {failCount > 0 ? (
              <span className="wb-badge wb-badge-danger font-mono-num">
                <ShieldAlert className="w-3 h-3" /> {failCount} 项阻塞
              </span>
            ) : warnCount > 0 ? (
              <span className="wb-badge wb-badge-warning font-mono-num">
                <AlertTriangle className="w-3 h-3" /> {warnCount} 项提示
              </span>
            ) : (
              <span className="wb-badge wb-badge-success font-mono-num">
                <ShieldCheck className="w-3 h-3" /> 体检全绿
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="wb-btn text-xs !py-1 !px-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 双页签栏 */}
        <div
          className="px-4 py-2 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('compare')}
              className={`wb-btn text-xs !py-1 ${tab === 'compare' ? 'wb-btn-active' : ''}`}
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>多组横向对比 ({groups.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('preflight')}
              className={`wb-btn text-xs !py-1 ${tab === 'preflight' ? 'wb-btn-active' : ''}`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>赛前一键体检</span>
            </button>
          </div>

          {ghostGroup && (
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="wb-badge wb-badge-accent">
                <Eye className="w-3 h-3" /> 画布 Ghost 叠画：{ghostGroup.name}
              </span>
              <button
                type="button"
                onClick={() => onSetGhostGroupId(null)}
                className="wb-btn text-[10px] !py-0.5 !px-2"
              >
                <EyeOff className="w-3 h-3" /> 清除叠画
              </button>
            </div>
          )}
        </div>

        {/* 内容区 */}
        <div className="p-4 overflow-y-auto flex-1">
          {tab === 'compare' ? (
            <div className="space-y-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                一屏横向对比所有路线组的里程、纯运动耗时、SAT 净空与同步状态；点击「叠画」可在地图底层以半透明虚线叠加该组轨迹与当前组直观对比。
              </div>

              <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr
                      className="text-[10px] font-mono-num border-b whitespace-nowrap"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <th className="py-2 px-2.5">#</th>
                      <th className="py-2 px-2.5">路线组名称</th>
                      <th className="py-2 px-2">发车</th>
                      <th className="py-2 px-2">Vmax / R</th>
                      <th className="py-2 px-2">封锁边</th>
                      <th className="py-2 px-2 text-right">里程</th>
                      <th className="py-2 px-2 text-right">纯运动</th>
                      <th className="py-2 px-2 text-right">含停留</th>
                      <th className="py-2 px-2">SAT 净空</th>
                      <th className="py-2 px-2">同步态</th>
                      <th className="py-2 px-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ group, idx, metrics }) => {
                      const isActive = group.id === activeGroupId;
                      const isGhost = group.id === ghostGroupId;
                      const rec = syncRecords[group.id];
                      const flashOk = rec?.flashFingerprint === metrics.fingerprint;
                      const headerOk = rec?.headerFingerprint === metrics.fingerprint;
                      const vRef = group.segments[0]?.maxVelMps ?? FW_CFG.DEFAULT_VMAX_MPS;
                      const rRef = group.segments[0]?.cornerRadiusM ?? FW_CFG.DEFAULT_RADIUS_M;

                      return (
                        <tr
                          key={group.id}
                          className="border-b last:border-b-0 transition-colors"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: isActive ? 'var(--accent-soft)' : 'transparent',
                          }}
                        >
                          <td className="py-2 px-2.5 font-mono-num" style={{ color: 'var(--text-muted)' }}>
                            {idx}
                          </td>
                          <td className="py-2 px-2.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                            <div className="flex items-center gap-1.5">
                              <span>{group.name}</span>
                              {isActive && (
                                <span className="wb-badge wb-badge-accent text-[9px]">当前</span>
                              )}
                            </div>
                            <div className="text-[10px] font-normal font-mono-num" style={{ color: 'var(--text-muted)' }}>
                              {group.segments.length}段 · {group.plannerEngine === 'topology' ? 'Floyd' : 'A*'}
                            </div>
                          </td>
                          <td className="py-2 px-2 font-mono-num whitespace-nowrap">
                            {group.startParking === 'parking2' ? 'P2' : 'P1'}
                          </td>
                          <td className="py-2 px-2 font-mono-num whitespace-nowrap">
                            {vRef.toFixed(2)} / {rRef.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 font-mono-num text-[10px] whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                            {group.blockedEdges.length > 0 ? group.blockedEdges.join(', ') : '—'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono-num whitespace-nowrap">
                            {metrics.totalLengthM.toFixed(2)}m
                          </td>
                          <td className="py-2 px-2 text-right font-mono-num font-bold whitespace-nowrap" style={{ color: 'var(--accent-text)' }}>
                            {metrics.totalTravelTimeS.toFixed(2)}s
                          </td>
                          <td className="py-2 px-2 text-right font-mono-num whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                            {metrics.totalTimeS.toFixed(1)}s
                          </td>
                          <td className="py-2 px-2 font-mono-num whitespace-nowrap">
                            {!metrics.connected ? (
                              <span className="wb-badge wb-badge-danger text-[10px]">断连</span>
                            ) : metrics.unsafeSegmentCount > 0 ? (
                              <span className="wb-badge wb-badge-danger text-[10px]">
                                撞{metrics.unsafeSegmentCount} ({metrics.minClearanceMm.toFixed(0)}mm)
                              </span>
                            ) : (
                              <span className="wb-badge wb-badge-success text-[10px]">
                                +{metrics.minClearanceMm.toFixed(0)}mm
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            {flashOk ? (
                              <span className="wb-badge wb-badge-success text-[10px]">
                                <HardDriveUpload className="w-2.5 h-2.5" /> Flash
                              </span>
                            ) : headerOk ? (
                              <span className="wb-badge wb-badge-accent text-[10px]">
                                <FileCode2 className="w-2.5 h-2.5" /> .h
                              </span>
                            ) : (
                              <span className="wb-badge wb-badge-warning text-[10px]">未同步</span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {!isActive && (
                                <button
                                  type="button"
                                  onClick={() => onSelectGroup(group.id)}
                                  className="wb-btn text-[10px] !py-0.5 !px-2"
                                >
                                  切换
                                </button>
                              )}
                              {!isActive && (
                                <button
                                  type="button"
                                  onClick={() => onSetGhostGroupId(isGhost ? null : group.id)}
                                  className={`wb-btn text-[10px] !py-0.5 !px-2 ${
                                    isGhost ? 'wb-btn-active' : ''
                                  }`}
                                  title="在画布底层叠加该组半透明轨迹进行对比"
                                >
                                  {isGhost ? '取消叠画' : '叠画'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs pb-1">
                <span style={{ color: 'var(--text-secondary)' }}>
                  当前体检对象：
                  <strong style={{ color: 'var(--text-primary)' }}>{activeRow?.group.name}</strong>
                  <span className="ml-2 font-mono-num text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    指纹 #{activeRow?.metrics.fingerprint}
                  </span>
                </span>
                <span className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  {isSerialConnected ? (
                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--success)' }}>
                      <Wifi className="w-3 h-3" /> 遥测在线
                    </span>
                  ) : (
                    '离线模式'
                  )}
                </span>
              </div>

              {preflightItems.map((item) => (
                <div
                  key={item.id}
                  className="wb-card px-3 py-2.5 flex items-center justify-between gap-3"
                  style={{
                    borderColor:
                      item.level === 'fail'
                        ? 'var(--danger-border)'
                        : item.level === 'warn'
                          ? 'var(--warning-border)'
                          : 'var(--border-subtle)',
                  }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`wb-badge text-[10px] ${badgeStyle(item.level)}`}>
                        {item.level === 'pass' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : item.level === 'fail' ? (
                          <ShieldAlert className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {item.level === 'pass'
                          ? 'PASS'
                          : item.level === 'fail'
                            ? 'BLOCK'
                            : item.level === 'warn'
                              ? 'WARN'
                              : 'INFO'}
                      </span>
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {item.title}
                      </span>
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {item.detail}
                    </p>
                  </div>

                  {(item.actionLabel || item.secondaryActionLabel) && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.secondaryActionLabel && item.onSecondaryAction && (
                        <button
                          type="button"
                          onClick={item.onSecondaryAction}
                          className="wb-btn wb-btn-cyan text-[11px] !py-1 !px-2.5 shrink-0"
                        >
                          {item.secondaryActionLabel}
                        </button>
                      )}
                      {item.actionLabel && item.onAction && (
                        <button
                          type="button"
                          onClick={item.onAction}
                          className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5 shrink-0"
                        >
                          {item.actionLabel}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PreflightCompareModal;
