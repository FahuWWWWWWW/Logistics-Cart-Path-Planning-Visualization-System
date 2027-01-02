import React, { useState } from 'react';
import {
  AlertTriangle,
  ClipboardCopy,
  CloudDownload,
  CloudUpload,
  Crosshair,
  Database,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Ruler,
  Send,
  SkipForward,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { RouteSegmentConfig } from '../../../types';
import { buildMissionPresetPatches } from '../../../core/missionPlaybook';
import { resolveMcuStartRouteIdx } from '../../../core/routeAnalytics';
import { ROUTE_GROUPS_SCHEMA_VERSION, sanitizePersistedGroupsStore } from '../../../core/routeGroupBuilder';
import { telemetryStore } from '../../../core/telemetryStore';
import { useAppToast } from '../../../contexts/AppToastContext';
import { useComm } from '../../../contexts/CommContext';
import { usePlannerContext } from '../../../contexts/PlannerContext';

interface RouteDispatchCardProps {
  isFlashDirty: boolean;
  hasAnyFlashRoute?: boolean;
  onSendSingleSegment: (seg: RouteSegmentConfig) => void;
  onStartSequentialRace: (startIdx?: number) => void;
  onSaveRouteToFlash: () => void;
  onClearFlashRoute: () => void;
  onCopyBlackboxMarkdown: (md: string) => void;
  onOpenBlackboxCalibration: () => void;
  onSelectSegment: (segIdx: number) => void;
}

/**
 * 03 + BBX + 04 · 在线路径下发、重置本轮联调现场、W25Q64 固化、黑匣子与单点/ARM_OFFSET 调试
 */
export const RouteDispatchCard: React.FC<RouteDispatchCardProps> = ({
  isFlashDirty,
  hasAnyFlashRoute = false,
  onSendSingleSegment,
  onStartSequentialRace,
  onSaveRouteToFlash,
  onClearFlashRoute,
  onCopyBlackboxMarkdown,
  onOpenBlackboxCalibration,
  onSelectSegment,
}) => {
  const { serial, taskInfo, resetLiveSession } = useComm();
  const { planner, scaraManifest, scaraAllowFallback } = usePlannerContext();
  const { pushToast } = useAppToast();
  const isChassisBenchMode = planner.missionConfig.mode === 'chassis_only';

  const handleToggleChassisBenchMode = () => {
    const nextMode = isChassisBenchMode ? 'national_auto' : 'chassis_only';
    const patches = buildMissionPresetPatches(
      planner.segments,
      nextMode,
      scaraManifest,
      scaraAllowFallback
    );
    planner.applyMissionBatchPatches(patches, nextMode);
    pushToast(
      nextMode === 'chassis_only'
        ? '已切至「纯底盘桌测」：关闭视觉等待与扫码门禁（6站共省 7.2s），点下方一键固化到 Flash 即刻生效'
        : '已切回「国赛全自动」：恢复混合智能视觉校准与扫码门禁',
      'success'
    );
  };

  const [targetX, setTargetX] = useState(1.2);
  const [targetY, setTargetY] = useState(1.2);
  const [targetYaw, setTargetYaw] = useState(0);
  const [armDxMm, setArmDxMm] = useState(0);
  const [armDyMm, setArmDyMm] = useState(0);
  const [rawInput, setRawInput] = useState('');
  const [confirmRunningReset, setConfirmRunningReset] = useState(false);
  const [routeSyncBusy, setRouteSyncBusy] = useState(false);

  const {
    isConnected,
    isReadonlyObserver,
    isRcOverride,
    rcMode,
    sharedRouteMeta,
    publishRouteStoreToBridge,
    fetchRouteStoreFromBridge,
    raceRunner,
    flashSyncing,
    blackbox,
    blackboxLoading,
    requestBlackbox,
    stopSequentialRace,
    advanceNextSegment,
    sendTargetPose,
    sendArmOffset,
    sendRawLine,
  } = serial;

  const writeLocked = !isConnected || isReadonlyObserver;
  const motionLocked = writeLocked || isRcOverride;

  const handlePublishRoutesToCar = async () => {
    setRouteSyncBusy(true);
    try {
      const storePayload = {
        schemaVersion: ROUTE_GROUPS_SCHEMA_VERSION,
        activeGroupId: planner.activeGroup.id,
        groups: planner.groups,
      };
      const res = await publishRouteStoreToBridge(storePayload, '电控 PC');
      pushToast(`已将 ${planner.groups.length} 组路线推送到车上共享库 v${res.rev}，7 寸屏将自动拉取`, 'success');
    } catch (err: any) {
      pushToast(`推送路线到车上失败: ${err?.message ?? err}`, 'error');
    } finally {
      setRouteSyncBusy(false);
    }
  };

  const handlePullRoutesFromCar = async () => {
    setRouteSyncBusy(true);
    try {
      const res = await fetchRouteStoreFromBridge();
      if (!res.hasStore || !res.store) {
        pushToast('车上共享路线库暂无已发布版本（请电控先点「推送到车上」）', 'info');
        return;
      }
      const clean = sanitizePersistedGroupsStore(res.store);
      if (!clean) {
        pushToast('车上路线库数据格式不兼容，未能加载', 'warning');
        return;
      }
      planner.loadRouteGroupsFile(clean.groups, clean.activeGroupId);
      pushToast(
        `已从车上拉取共享路线 v${res.rev}（${clean.groups.length} 组 · 由 ${res.updatedBy || '车端'} 发布）`,
        'success'
      );
    } catch (err: any) {
      pushToast(`拉取车上路线失败: ${err?.message ?? err}`, 'error');
    } finally {
      setRouteSyncBusy(false);
    }
  };

  const isRunnerActive =
    raceRunner.status === 'waiting_ack' ||
    raceRunner.status === 'tracking' ||
    raceRunner.status === 'dwelling';

  const handleResetSessionClick = async () => {
    const tel = telemetryStore.telemetryCell.get();
    const isMoving = isRunnerActive || (isConnected && tel.matchPhase === 2);
    if (isMoving && !confirmRunningReset) {
      setConfirmRunningReset(true);
      return;
    }
    setConfirmRunningReset(false);
    await resetLiveSession({ sendEstopFirst: isMoving });
  };

  return (
    <>
      {/* 03 · 路径下发与整圈状态机 */}
      <div className="wb-card p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="ef-tag">03</span>
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              在线路径下发
            </span>
          </div>
          <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
            ACK+ARRIVED 续发
          </span>
        </div>

        {isRcOverride && (
          <div
            className="px-2 py-1.5 border text-[10.5px] font-bold flex items-center gap-1.5"
            style={{
              backgroundColor: rcMode === 'RC_ESTOP' ? 'var(--danger-soft)' : 'var(--warning-soft)',
              borderColor: rcMode === 'RC_ESTOP' ? 'var(--danger)' : 'var(--warning)',
              color: rcMode === 'RC_ESTOP' ? 'var(--danger)' : 'var(--color-ink)',
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {rcMode === 'RC_ESTOP'
                ? '航模遥控器硬急停锁车 (RC_ESTOP) · 运动/发车已锁定（仍可烧录 Flash、查黑匣子与急停）'
                : '航模遥控器已接管 (RC_MANUAL) · 运动/发车已锁定（拨回 AUTO 恢复）'}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => onStartSequentialRace(0)}
            disabled={motionLocked || isRunnerActive}
            className="wb-btn wb-btn-primary"
          >
            <Play className="w-3.5 h-3.5" />
            <span>整圈串行 1→{planner.segments.length}</span>
          </button>
          <button
            onClick={() => onSendSingleSegment(planner.segments[planner.selectedSegmentIndex])}
            disabled={motionLocked || !planner.segments[planner.selectedSegmentIndex]}
            className="wb-btn"
          >
            <Send className="w-3.5 h-3.5" />
            <span>发选中段 #{planner.selectedSegmentIndex + 1}</span>
          </button>
        </div>

        {isRunnerActive && (
          <div
            className="p-2.5 rounded-xl border space-y-2"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
          >
            <div className="text-[11px] font-medium" style={{ color: 'var(--text-primary)' }}>
              {raceRunner.message}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button onClick={advanceNextSegment} className="wb-btn text-[11px]">
                <SkipForward className="w-3.5 h-3.5" />
                <span>手动下一段</span>
              </button>
              <button onClick={() => stopSequentialRace('已手动中止整圈联调')} className="wb-btn wb-btn-danger text-[11px]">
                <Square className="w-3.5 h-3.5" />
                <span>中止序列</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 pt-1">
          {(() => {
            const parkNum: 1 | 2 = planner.startParking === 'parking1' ? 1 : 2;
            const startTarget = resolveMcuStartRouteIdx({
              parking: parkNum,
              activeGroupIndex: planner.activeGroupIndex,
              isFlashSynced: !isFlashDirty,
              hasAnyFlashRoute,
            });
            return (
              <button
                onClick={() =>
                  serial.client
                    .sendStart(parkNum, startTarget.routeIdx)
                    .catch(() => {})
                }
                disabled={motionLocked}
                className={`wb-btn text-[11px] ${startTarget.isFlashSlot ? 'wb-btn-cyan' : ''}`}
                title={
                  startTarget.isFlashSlot
                    ? `下发 START {parking:${parkNum}, route_idx:0} · 直接启动刚固化到 W25Q64 Flash G0 的「${planner.activeGroup.name}」`
                    : `下发 START {parking:${parkNum}, route_idx:${startTarget.routeIdx}} · 启动内置槽位 G${startTarget.routeIdx}（若刚修改了障碍/路线，请先点下方「一键固化到 MCU Flash」）`
                }
              >
                <Radio className="w-3 h-3" />
                <span>{startTarget.buttonLabel}</span>
              </button>
            );
          })()}
          <button
            onClick={() => serial.client.sendReqStatus().catch(() => {})}
            disabled={!isConnected}
            className="wb-btn text-[11px]"
          >
            <Crosshair className="w-3 h-3" />
            <span>查位姿</span>
          </button>
          <button
            onClick={() => {
              const parkNum: 1 | 2 = planner.startParking === 'parking1' ? 1 : 2;
              serial.client.sendReset({ parking: parkNum, keepTask: Boolean(taskInfo?.valid) }).catch(() => {});
            }}
            disabled={writeLocked}
            className="wb-btn text-[11px]"
            title="向下位机发送 RESET 对齐当前起点；若当前已有有效任务码，自动携带 keep_task:1 保留模拟码（需全清请点下方「重置本轮联调现场」）"
          >
            <RotateCcw className="w-3 h-3" />
            <span>RESET</span>
          </button>
        </div>

        {/* 一键重置本轮联调现场（清尾迹/录包/计分/任务码 + 复位下位机或 MOCK，运行中需二次确认，绝不碰已编辑路线与 Flash） */}
        {confirmRunningReset ? (
          <div
            className="p-2 rounded-xl border space-y-1.5"
            style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--danger)' }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--danger)' }}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>小车正处于运行态，确认先急停并清空本轮现场？</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={handleResetSessionClick} className="wb-btn wb-btn-danger text-[11px]">
                确认急停并重置
              </button>
              <button type="button" onClick={() => setConfirmRunningReset(false)} className="wb-btn text-[11px]">
                取消
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleResetSessionClick}
            className="wb-btn w-full text-[11px]"
            title="清空实车尾迹、当前录包、抓放计分与当前任务码，并复位下位机/虚拟车回启停区（绝不改动已编辑路线组、工位微调或 Flash）"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重置本轮联调现场（保留已编辑路线）</span>
          </button>
        )}

        {/* 纯底盘桌测快捷档：无树莓派视觉时一键关视觉校准与扫码门禁，省 6站×1.2s = 7.2s 空等 */}
        <div
          className="px-2.5 py-1.5 rounded-[4px] border flex items-center justify-between gap-2 text-[10.5px]"
          style={{
            backgroundColor: isChassisBenchMode ? 'var(--cyan-soft)' : 'var(--bg-surface)',
            borderColor: isChassisBenchMode ? 'var(--cyan-border)' : 'var(--border-subtle)',
          }}
        >
          <div className="min-w-0">
            <div className="font-semibold truncate" style={{ color: isChassisBenchMode ? 'var(--cyan)' : 'var(--text-primary)' }}>
              {isChassisBenchMode ? '纯底盘桌测 · 视觉OFF (省7.2s)' : '工作点门禁 · 视觉校准开启'}
            </div>
            <div className="text-[9.5px] truncate" style={{ color: 'var(--text-muted)' }}>
              {isChassisBenchMode
                ? 'vision=OFF · qr_strict=false，固化后不空等 ARM_OFFSET'
                : '无树莓派视觉时每站会等 1.2s 超时，可一键切纯底盘桌测'}
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleChassisBenchMode}
            className={`wb-chip-btn shrink-0 ${isChassisBenchMode ? 'active' : ''}`}
            title="一键切换当前路线组所有工作点为纯底盘桌测模式（vision=OFF, qr_strict=false，支持 Ctrl+Z 撤销）"
          >
            {isChassisBenchMode ? '恢复视觉' : '纯底盘桌测'}
          </button>
        </div>

        {/* 赛场 5 秒免编译换图：写入 STM32 W25Q64 Flash */}
        <div className="pt-2 mt-1 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold inline-flex items-center gap-1.5 min-w-0" style={{ color: 'var(--text-primary)' }}>
              <span className="truncate">W25Q64 掉电固化</span>
              {isFlashDirty ? (
                <span className="wb-badge wb-badge-warning text-[9px] !py-0 !px-1.5 shrink-0">未固化</span>
              ) : (
                <span className="wb-badge wb-badge-success text-[9px] !py-0 !px-1.5 shrink-0">已同步</span>
              )}
            </span>
            <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>长按锁车</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={onSaveRouteToFlash}
              disabled={writeLocked || flashSyncing || isRunnerActive}
              className="wb-btn wb-btn-primary col-span-2 text-[11px]"
              title="将当前激活路线组（含障碍绕行、原料/二维码随机位与微调）写入 STM32 W25Q64 Flash，并同步到车上共享库"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{flashSyncing ? '正在写入 W25Q64…' : '一键固化到 MCU Flash'}</span>
            </button>
            <button
              onClick={onClearFlashRoute}
              disabled={writeLocked || flashSyncing || isRunnerActive}
              className="wb-btn text-[11px]"
              style={{ color: 'var(--danger)' }}
              title="擦除板端 Flash 路线，恢复内置 .h 默认路线组"
            >
              <Trash2 className="w-3 h-3" />
              <span>清 Flash</span>
            </button>
          </div>

          {/* 车上树莓派 :8899 共享路线库显式发布 / 拉取（彻底解决多端 localStorage 路线漂移） */}
          <div className="pt-1.5 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                车上共享路线库 (:8899)
              </span>
              <span className="font-mono-num" style={{ color: 'var(--text-muted)' }}>
                {sharedRouteMeta?.rev ? `v${sharedRouteMeta.rev} · ${sharedRouteMeta.updatedBy || '已发布'}` : '未同步'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={routeSyncBusy}
                onClick={() => void handlePublishRoutesToCar()}
                className="wb-btn wb-btn-cyan text-[10.5px] !py-1"
                title="将当前路线组显式发布到树莓派服务端，7 寸屏将自动拉取对齐（本地平时试错不会误覆盖车上）"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>推送到车上</span>
              </button>
              <button
                type="button"
                disabled={routeSyncBusy}
                onClick={() => void handlePullRoutesFromCar()}
                className="wb-btn text-[10.5px] !py-1"
                title="从树莓派服务端拉取最新已发布的路线组（视觉/电控随时同步）"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>从车上拉取</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* BBX · MCU 板端黑匣子定量复盘 */}
      <div className="wb-card p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="ef-tag">BBX</span>
            <Database className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--cyan)' }} />
            <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              MCU 黑匣子定量表
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={requestBlackbox}
              disabled={!isConnected || blackboxLoading}
              className="wb-btn wb-btn-primary !py-1 !px-2 text-[10px]"
              title="通过串口 (REQ_BLACKBOX) 直接读取 STM32 最近一圈 1~16 段定量数据，无需 OpenOCD"
            >
              <RefreshCw className={`w-3 h-3 ${blackboxLoading ? 'animate-spin' : ''}`} />
              <span>{blackboxLoading ? '读取中…' : '读取黑匣子'}</span>
            </button>
            <button
              onClick={onOpenBlackboxCalibration}
              className="wb-btn !py-1 !px-2 text-[10px]"
              title="依据黑匣子残差与尺子实测偏差，一键反推工位微调偏移 (dx/dy mm)"
            >
              <Ruler className="w-3 h-3" />
              <span>反推补偿</span>
            </button>
            {blackbox?.valid && blackbox.segs.length > 0 && (
              <button
                onClick={() => {
                  const header = `### MCU 黑匣子 Lap #${blackbox.lap} · G${blackbox.grp} [${blackbox.grpName}] · ${blackbox.done}/${blackbox.planned}段 · 纯运动 ${(blackbox.runMs / 1000).toFixed(2)}s (总 ${(blackbox.wallMs / 1000).toFixed(2)}s)\n\n| 段 | 路长 | 耗时 | Gate | Align | Pivot | 到位Odom(mm) | 误差(mm) | ΔYaw | CTE | 电压 |\n| :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |\n`;
                  const body = blackbox.segs
                    .map(
                      (s) =>
                        `| ${s.segIdx} | ${(s.pathLenMm / 1000).toFixed(2)}m | ${(s.runMs / 1000).toFixed(2)}s | ${s.gateMs}ms | ${s.alignMs}ms | ${s.pivotMs}ms | (${s.odomXMm},${s.odomYMm}) | (${s.errXMm >= 0 ? '+' : ''}${s.errXMm},${s.errYMm >= 0 ? '+' : ''}${s.errYMm}) | ${s.yawErrDeg >= 0 ? '+' : ''}${s.yawErrDeg.toFixed(1)}° | ${s.maxCteMm}mm | ${(s.battMv / 1000).toFixed(2)}V |`
                    )
                    .join('\n');
                  onCopyBlackboxMarkdown(header + body);
                }}
                className="wb-btn !py-1 !px-1.5 text-[10px]"
                title="复制 Markdown 定量表格到剪贴板"
              >
                <ClipboardCopy className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {blackbox ? (
          blackbox.valid && blackbox.segs.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono-num">
                <span className={`wb-badge ${blackbox.finished ? 'wb-badge-success' : 'wb-badge-warning'}`}>
                  Lap #{blackbox.lap} · {blackbox.done}/{blackbox.planned}段
                </span>
                <span className="wb-badge wb-badge-cyan">
                  纯运动 {(blackbox.runMs / 1000).toFixed(2)}s
                </span>
                {blackbox.wallMs > 0 && (
                  <span className="wb-badge">总 {(blackbox.wallMs / 1000).toFixed(1)}s</span>
                )}
                <span className="wb-badge">
                  {blackbox.flash && blackbox.grp === 0 ? '⚡Flash组0' : `G${blackbox.grp}`}
                  {blackbox.locked ? ' · 🔒锁定' : ''}
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
                <table className="w-full text-[10px] font-mono-num border-collapse">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
                      <th className="py-1 px-1 text-center">段</th>
                      <th className="py-1 px-1 text-right">耗时</th>
                      <th className="py-1 px-1 text-right">Gate</th>
                      <th className="py-1 px-1 text-right">Piv</th>
                      <th className="py-1 px-1 text-right">误差mm</th>
                      <th className="py-1 px-1 text-right">ΔYaw</th>
                      <th className="py-1 px-1 text-right">CTE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {blackbox.segs.map((s) => {
                      const errBad = Math.max(Math.abs(s.errXMm), Math.abs(s.errYMm)) > 15;
                      const gateBad = s.gateMs > 0;
                      const cteBad = s.maxCteMm > 60;
                      return (
                        <tr
                          key={s.segIdx}
                          className="border-t hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          onClick={() => onSelectSegment(s.segIdx)}
                          title={`Odom=(${s.odomXMm},${s.odomYMm})mm · Align=${s.alignMs}ms · 电压=${(s.battMv / 1000).toFixed(2)}V · 点击定位此段`}
                        >
                          <td className="py-1 px-1 text-center font-semibold">#{s.segIdx + 1}</td>
                          <td className="py-1 px-1 text-right">{(s.runMs / 1000).toFixed(2)}s</td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: gateBad ? 'var(--warning)' : 'var(--success)' }}
                          >
                            {s.gateMs}
                          </td>
                          <td className="py-1 px-1 text-right" style={{ color: 'var(--text-muted)' }}>
                            {s.pivotMs > 0 ? `${s.pivotMs}` : '-'}
                          </td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: errBad ? 'var(--danger)' : 'var(--text-primary)' }}
                          >
                            {s.errXMm >= 0 ? `+${s.errXMm}` : s.errXMm},{s.errYMm >= 0 ? `+${s.errYMm}` : s.errYMm}
                          </td>
                          <td className="py-1 px-1 text-right">
                            {s.yawErrDeg >= 0 ? `+${s.yawErrDeg.toFixed(1)}` : s.yawErrDeg.toFixed(1)}°
                          </td>
                          <td
                            className="py-1 px-1 text-right"
                            style={{ color: cteBad ? 'var(--warning)' : 'var(--cyan)' }}
                          >
                            {s.maxCteMm}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="text-[11px] py-1" style={{ color: 'var(--text-muted)' }}>
              当前暂无完赛黑匣子记录（激活组 G{blackbox.grp} {blackbox.grpName}）。跑完一圈会自动推送，或随时点「读取黑匣子」。
            </div>
          )
        ) : (
          <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            连接无线 DAPLink (921600)、USB 或虚拟车后，点「读取黑匣子」即可秒拉 1~16 段量化表，完赛后也会自动刷新。
          </div>
        )}
      </div>

      {/* 04 · 单点直达、ARM_OFFSET 与原始帧 */}
      <div className="wb-card p-3 space-y-2">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">04</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            单点测试 (SET_TARGET)
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 font-mono-num">
          <div>
            <label className="wb-label">X (m)</label>
            <input
              type="number"
              step={0.05}
              value={targetX}
              onChange={(e) => setTargetX(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">Y (m)</label>
            <input
              type="number"
              step={0.05}
              value={targetY}
              onChange={(e) => setTargetY(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
          <div>
            <label className="wb-label">Yaw (°)</label>
            <input
              type="number"
              step={15}
              value={targetYaw}
              onChange={(e) => setTargetYaw(parseFloat(e.target.value) || 0)}
              className="wb-input font-mono-num"
            />
          </div>
        </div>
        <button
          onClick={() => sendTargetPose(targetX, targetY, targetYaw)}
          disabled={motionLocked}
          className="wb-btn w-full"
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>下发米制目标点</span>
        </button>

        <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              并联 SCARA 视觉偏置 (ARM_OFFSET)
            </span>
            <span className="font-mono-num text-[10px]" style={{ color: 'var(--text-muted)' }}>
              mm
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 font-mono-num">
            <div>
              <label className="wb-label">dX (mm)</label>
              <input
                type="number"
                step={1}
                value={armDxMm}
                onChange={(e) => setArmDxMm(parseFloat(e.target.value) || 0)}
                className="wb-input font-mono-num"
              />
            </div>
            <div>
              <label className="wb-label">dY (mm)</label>
              <input
                type="number"
                step={1}
                value={armDyMm}
                onChange={(e) => setArmDyMm(parseFloat(e.target.value) || 0)}
                className="wb-input font-mono-num"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={!isConnected}
              onClick={() => sendArmOffset(armDxMm, armDyMm, true)}
              className="wb-btn wb-btn-cyan col-span-2 text-[11px]"
              title="发送有效视觉偏置 (found=true, dx_mm, dy_mm) 解除 H7 T7 阻塞"
            >
              <Send className="w-3 h-3" />
              <span>发偏置</span>
            </button>
            <button
              type="button"
              disabled={!isConnected}
              onClick={() => sendArmOffset(0, 0, false)}
              className="wb-btn text-[11px]"
              title="发送 found=false 立即唤醒 H7 T7 重试识图"
            >
              未找到
            </button>
          </div>
        </div>

        <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="wb-label">发送原始 JSON 行</label>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              disabled={!isConnected}
              placeholder='{"ver":"1.0.0","type":"REQ_STATUS","seq":99,"ts":0,"data":{}}'
              className="wb-input font-mono-num text-[11px]"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && rawInput.trim()) {
                  sendRawLine(rawInput.trim());
                  setRawInput('');
                }
              }}
            />
            <button
              onClick={() => {
                if (rawInput.trim()) {
                  sendRawLine(rawInput.trim());
                  setRawInput('');
                }
              }}
              disabled={!isConnected || !rawInput.trim()}
              className="wb-btn shrink-0 px-2.5"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
