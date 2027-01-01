import React, { useEffect, useMemo, useRef } from 'react';
import { Radar, X } from 'lucide-react';
import {
  ConCopyIcon,
  ConExportCodeIcon,
  ConPlaybookIcon,
  ConRandomObsIcon,
  ConReplanIcon,
  ConResetIcon,
  ConShieldWarnIcon,
  ConUploadIcon,
} from '../icons/ConstructivismIcons';
import ScaraArmIcon from '../icons/ScaraArmIcon';
import {
  GrabTimingMode,
  MissionProfileMode,
  QrGatePolicy,
  StationAtomicOp,
  StationId,
  StationSurface,
  VisionCalibPolicy,
} from '../../types';
import { STATION_META } from '../../core/constants';
import {
  ATOMIC_OP_LABELS,
  buildFinalsReversedPatches,
  buildMissionPresetPatches,
  encodeSegmentTaskWord,
  formatTaskWordHex,
  GRAB_TIMING_LABELS,
  MISSION_MODE_META,
  QR_GATE_LABELS,
  resolveSegmentScaraAction,
  resolveSegmentTaskProfile,
  SURFACE_LABELS,
  VISION_CALIB_LABELS,
} from '../../core/missionPlaybook';
import { computeDwellBackfillPlan, isSegmentDwellTooShort } from '../../core/scaraManifest';
import {
  buildScaraMissionBrief,
  formatScaraMissionBriefMarkdown,
} from '../../core/scaraMissionBrief';
import { downloadTextFile } from '../../core/exporter';
import { usePlannerContext } from '../../contexts/PlannerContext';
import { useAppToast } from '../../contexts/AppToastContext';

interface MissionPlaybookModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ATOMIC_OPS: StationAtomicOp[] = [
  'none',
  'scan_qr',
  'pick_to_tray',
  'place_from_tray',
  'place_and_recover',
  'fold_cage',
  'unfold_work',
];

const SURFACES: StationSurface[] = ['none', 'turntable', 'ground_ring', 'stack_layer2', 'qr_board'];

const VISION_POLICIES: VisionCalibPolicy[] = ['off', 'hybrid_smart', 'chassis_only'];

const GROUP_OPTIONS: Array<0 | 1 | 2 | 3 | 4> = [0, 1, 2, 3, 4];

/** 按构成主义五色纪律映射目标站点方章类（彻底告别旧版荧光彩虹色） */
function getStationBadgeClass(stationId: StationId): string {
  if (stationId === 'qrcode') return 'con-station-qr';
  if (stationId === 'material' || stationId === 'roughProcess' || stationId === 'tempStorage') {
    return 'con-station-work';
  }
  return 'con-station-park';
}

const MissionPlaybookModalInner: React.FC<MissionPlaybookModalProps> = ({ isOpen, onClose }) => {
  const {
    planner,
    scaraManifest,
    scaraAllowFallback,
    setScaraAllowFallback,
    importScaraManifestText,
    applyScaraDwellBackfill,
  } = usePlannerContext();
  const { pushToast } = useAppToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { segments, missionConfig } = planner;

  // 支持按 Esc 快捷关闭赛程剧本总表
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const backfillPreview = useMemo(
    () => (isOpen ? computeDwellBackfillPlan(segments, scaraManifest, scaraAllowFallback) : { updates: [], matchedSegCount: 0, deltaDwellMs: 0 }),
    [isOpen, segments, scaraManifest, scaraAllowFallback]
  );

  const rowModels = useMemo(() => {
    if (!isOpen) return [];
    return segments.map((seg) => {
      const profile = resolveSegmentTaskProfile(seg);
      const scaraMatch = resolveSegmentScaraAction(seg, scaraManifest, scaraAllowFallback);
      const dwellTooShort = scaraMatch ? isSegmentDwellTooShort(seg.dwellMs, scaraMatch.action) : false;
      const taskWord = encodeSegmentTaskWord(seg, scaraManifest, scaraAllowFallback);
      const toMeta = STATION_META[seg.toStation];
      const isWorkOp =
        profile.op !== 'none' &&
        profile.op !== 'scan_qr' &&
        profile.op !== 'fold_cage' &&
        profile.op !== 'unfold_work';
      const showSlotSelect =
        profile.op === 'place_from_tray' || profile.op === 'place_and_recover';
      const showTurntableTiming =
        profile.surface === 'turntable' &&
        (profile.op === 'pick_to_tray' || profile.op === 'place_from_tray');
      return {
        seg,
        profile,
        scaraMatch,
        dwellTooShort,
        taskWord,
        toMeta,
        isWorkOp,
        showSlotSelect,
        showTurntableTiming,
      };
    });
  }, [isOpen, segments, scaraManifest, scaraAllowFallback]);

  if (!isOpen) return null;

  const handleApplyMode = (mode: MissionProfileMode) => {
    const patches = buildMissionPresetPatches(segments, mode, scaraManifest, scaraAllowFallback);
    planner.applyMissionBatchPatches(patches, mode);
    planner.updateMissionConfig({ preStartLidarEnabled: mode === 'national_auto' });
    pushToast(
      `已一键套用「${MISSION_MODE_META[mode].label}」（含 00 启停区雷达${mode === 'national_auto' ? '开启' : '关闭'} + ${patches.length} 段，支持 Ctrl+Z 撤销）`,
      'success'
    );
  };

  const handleApplyFinalsDemo = () => {
    const patches = buildFinalsReversedPatches(segments);
    if (patches.length === 0) {
      pushToast('当前路线未包含粗加工/暂存/原料区站点', 'warning');
      return;
    }
    planner.applyMissionBatchPatches(patches, 'national_auto');
    planner.updateMissionConfig({ preStartLidarEnabled: true });
    pushToast(
      '已按决赛反转工艺链映射工作点（含 00 启停区雷达开启），可自由微调或 Ctrl+Z 撤销',
      'success'
    );
  };

  const handleScaraFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importScaraManifestText(String(reader.result ?? ''));
      if (res.ok) {
        pushToast(`已导入 SCARA 动作组（${res.manifest.actions.length} 组）`, 'success');
      } else {
        pushToast(`SCARA 动作组导入失败：${res.error}`, 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleBackfill = () => {
    const plan = applyScaraDwellBackfill();
    if (!plan) return;
    if (plan.updates.length === 0) {
      pushToast(`已匹配的 ${plan.matchedSegCount} 段 dwell_ms 均已符合建议值`, 'info');
      return;
    }
    const tags = plan.updates.map((u) => `S${u.segIdx + 1}`).join('/');
    const deltaS = plan.deltaDwellMs / 1000;
    pushToast(
      `已回填 ${plan.updates.length} 段 (${tags}) dwell_ms，总耗时 ${deltaS >= 0 ? '+' : ''}${deltaS.toFixed(2)}s`,
      'success'
    );
  };

  const handleExportScaraBriefJson = () => {
    const brief = buildScaraMissionBrief({
      routeName: planner.activeGroup.name,
      segments,
      missionConfig,
    });
    downloadTextFile('scara_mission_brief.json', JSON.stringify(brief, null, 2));
    pushToast(
      `已导出 scara_mission_brief.json（自动去重 ${brief.actionTemplates.length} 套 SCARA 参考动作组，可直接导入 scara_visualizer.html 一键合成仿真）`,
      'success'
    );
  };

  const handleCopyScaraBriefMd = async () => {
    const brief = buildScaraMissionBrief({
      routeName: planner.activeGroup.name,
      segments,
      missionConfig,
    });
    const md = formatScaraMissionBriefMarkdown(brief);
    try {
      await navigator.clipboard.writeText(md);
      pushToast(`已复制 SCARA 动作流程规格书（含 ${brief.actionTemplates.length} 组动作索引、储物盘 90° 舵机与升降舵机角）`, 'success');
    } catch {
      downloadTextFile('scara_mission_brief.md', md);
      pushToast('剪贴板不可用，已改为下载 scara_mission_brief.md', 'info');
    }
  };

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="lucian-modal-panel wb-card hud-corners w-full max-w-[1260px] max-h-[88vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏标题（构成主义墨黑宣传报头 + 4px 宣传红底边） */}
        <div className="con-playbook-header px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="inline-flex items-center px-2 py-0.5 font-display text-[10px] font-black uppercase tracking-wider shrink-0 con-angle-neg3"
              style={{
                backgroundColor: 'var(--color-gold)',
                color: 'var(--color-ink)',
                border: '2px solid var(--color-aged-paper)',
              }}
            >
              PLAYBOOK
            </span>
            <ConPlaybookIcon className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-wide truncate" style={{ color: 'var(--color-aged-paper)' }}>
                赛程工作点剧本总表 · {planner.activeGroup.name}
                {/\(\s*\d+\s*段\s*\)/.test(planner.activeGroup.name) ? '' : `（${segments.length} 段）`}
              </h2>
              <p className="text-[11px] truncate font-normal" style={{ color: 'var(--color-gold)' }}>
                正交积木编排（介质 × 原子动作 × 动态码组 × 视觉校准 × SCARA 动作组），实时生成 32-bit{' '}
                <code className="font-mono-num">task_word</code> 同步至 .h 导出与 W25Q64 Flash v2
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {planner.canUndo && (
              <button
                type="button"
                onClick={() => {
                  planner.undo();
                  pushToast('已撤销上一次剧本编辑', 'info');
                }}
                className="wb-btn text-xs !py-1 !px-2.5"
                title="撤销上一步修改 (Ctrl+Z)"
              >
                <ConResetIcon className="w-3.5 h-3.5" />
                <span>撤销</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="wb-btn !p-1.5"
              aria-label="关闭"
              title="关闭剧本总表 (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 顶部全局控制栏：3 档一键预设 + 决赛反转示例 + 全局阈值 + SCARA 清单联动 */}
        <div
          className="px-4 py-2.5 border-b-[3px] space-y-2.5 shrink-0 text-xs"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleScaraFile}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 3 档一键套用 + 决赛魔改示范 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="text-[10px] font-display font-black uppercase tracking-wider mr-1 px-1.5 py-0.5"
                style={{
                  backgroundColor: 'var(--border-strong)',
                  color: 'var(--bg-surface)',
                }}
              >
                一键套用
              </span>
              {(['chassis_only', 'bench_debug', 'national_auto'] as MissionProfileMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleApplyMode(m)}
                  className={`wb-btn text-[11px] !py-1 !px-2.5 ${missionConfig.mode === m ? 'wb-btn-primary' : ''}`}
                  title={MISSION_MODE_META[m].desc}
                >
                  {MISSION_MODE_META[m].label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleApplyFinalsDemo}
                className="wb-btn text-[11px] !py-1 !px-2.5"
                title="决赛变题快捷示范：粗加工抓地面 → 暂存放并抓回 → 原料放转盘（零改代码验证）"
              >
                <ConRandomObsIcon className="w-3.5 h-3.5" />
                <span>决赛反转工艺链</span>
              </button>
            </div>

            {/* SCARA 动作组双向联动：导出需求给 SCARA / 复制规格书 / 导入 manifest 回填 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportScaraBriefJson}
                className="wb-btn wb-btn-cyan text-[11px] !py-1 !px-2.5"
                title="打包当前工作点正交剧本（含动作索引、单点旋转储物盘90°舵机与升降舵机角）导出 scara_mission_brief.json 给 SCARA 仿真端一键合成动作组"
              >
                <ConExportCodeIcon className="w-3.5 h-3.5" />
                <span>导出给 SCARA (.json)</span>
              </button>
              <button
                type="button"
                onClick={handleCopyScaraBriefMd}
                className="wb-btn text-[11px] !py-1 !px-2"
                title="一键复制 Markdown 动作流程规格书，发给 SCARA 仿真端或队友参考"
              >
                <ConCopyIcon className="w-3.5 h-3.5" />
                <span>复制流程说明</span>
              </button>
              <span
                className="inline-flex items-center gap-1 text-[11px] font-mono-num px-2 py-0.5 border-2"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-surface)',
                  color: scaraManifest ? 'var(--accent-text)' : 'var(--text-muted)',
                }}
              >
                <ScaraArmIcon className="w-3.5 h-3.5" />
                {scaraManifest ? `已载 ${scaraManifest.actions.length} 组` : '未导入 manifest'}
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="wb-btn text-[11px] !py-1 !px-2"
              >
                <ConUploadIcon className="w-3.5 h-3.5" />
                <span>{scaraManifest ? '重导 manifest' : '导入 SCARA (.json)'}</span>
              </button>
              {scaraManifest && (
                <>
                  <label className="inline-flex items-center gap-1 text-[10px] cursor-pointer px-1" style={{ color: 'var(--text-primary)' }}>
                    <input
                      type="checkbox"
                      checked={scaraAllowFallback}
                      onChange={(e) => setScaraAllowFallback(e.target.checked)}
                    />
                    <span>同型复用</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleBackfill}
                    className="wb-btn wb-btn-primary text-[11px] !py-1 !px-2.5"
                  >
                    <ConReplanIcon className="w-3.5 h-3.5" />
                    <span>
                      一键回填 dwell_ms
                      {backfillPreview.updates.length > 0 ? ` (${backfillPreview.updates.length})` : ''}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 全局阈值参数行（1 处配置生效全图） */}
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono-num pt-2 border-t-2"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <div className="inline-flex items-center gap-1.5">
              <span className="font-sans" style={{ color: 'var(--text-muted)' }}>混合校准触发底盘微调阈值</span>
              <input
                type="number"
                min={2}
                max={100}
                step={1}
                value={missionConfig.visionAlignMaxDxMm}
                onChange={(e) =>
                  planner.updateMissionConfig({ visionAlignMaxDxMm: Math.max(2, Number(e.target.value) || 25) })
                }
                className="wb-input !border-2 !w-14 !py-0.5 !px-1.5 text-[11px]"
              />
              <span style={{ color: 'var(--text-muted)' }}>mm /</span>
              <input
                type="number"
                min={0.5}
                max={15}
                step={0.5}
                value={missionConfig.visionAlignMaxYawDeg}
                onChange={(e) =>
                  planner.updateMissionConfig({ visionAlignMaxYawDeg: Math.max(0.5, Number(e.target.value) || 3) })
                }
                className="wb-input !border-2 !w-14 !py-0.5 !px-1.5 text-[11px]"
              />
              <span style={{ color: 'var(--text-muted)' }}>°</span>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="font-sans" style={{ color: 'var(--text-muted)' }}>扫码超时</span>
              <input
                type="number"
                min={500}
                max={15000}
                step={200}
                value={missionConfig.qrWaitTimeoutMs}
                onChange={(e) =>
                  planner.updateMissionConfig({ qrWaitTimeoutMs: Math.max(500, Number(e.target.value) || 3000) })
                }
                className="wb-input !border-2 !w-16 !py-0.5 !px-1.5 text-[11px]"
              />
              <span style={{ color: 'var(--text-muted)' }}>ms</span>
            </div>

            <div className="inline-flex items-center gap-1.5">
              <span className="font-sans" style={{ color: 'var(--text-muted)' }}>视觉超时</span>
              <input
                type="number"
                min={500}
                max={15000}
                step={200}
                value={missionConfig.visionWaitTimeoutMs}
                onChange={(e) =>
                  planner.updateMissionConfig({ visionWaitTimeoutMs: Math.max(500, Number(e.target.value) || 2500) })
                }
                className="wb-input !border-2 !w-16 !py-0.5 !px-1.5 text-[11px]"
              />
              <span style={{ color: 'var(--text-muted)' }}>ms</span>
            </div>

            <label className="inline-flex items-center gap-1.5 font-sans cursor-pointer select-none" style={{ color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={missionConfig.allowEarlyQrCache}
                onChange={(e) => planner.updateMissionConfig({ allowEarlyQrCache: e.target.checked })}
              />
              <span>提前扫码缓存（车到扫码区前扫到直接秒过）</span>
            </label>
          </div>
        </div>

        {/* 主体横向总表（滚动容器紧贴表格边框，th 严格吸顶杜绝滚行漏顶） */}
        <div className="flex-1 min-h-0 p-3 flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg-app)' }}>
          <div
            className="flex-1 min-h-0 overflow-auto border-[3px]"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
          >
            <table className="w-full border-separate border-spacing-0 text-[11px]">
              <thead className="con-playbook-thead">
                <tr className="text-left">
                  <th className="py-2.5 px-2.5 font-display text-[11px] uppercase tracking-wider w-[170px]">
                    段 / 目标工作点
                  </th>
                  <th className="py-2.5 px-2 font-display text-[11px] uppercase tracking-wider w-[250px]">
                    <span className="font-mono-num mr-1" style={{ color: 'var(--color-gold)' }}>01</span>
                    作业介质 ×{' '}
                    <span className="font-mono-num mr-1" style={{ color: 'var(--color-gold)' }}>02</span>
                    原子动作
                  </th>
                  <th className="py-2.5 px-2 font-display text-[11px] uppercase tracking-wider w-[175px]">
                    <span className="font-mono-num mr-1" style={{ color: 'var(--color-gold)' }}>03</span>
                    动态任务码绑定
                  </th>
                  <th className="py-2.5 px-2 font-display text-[11px] uppercase tracking-wider w-[225px]">
                    <span className="font-mono-num mr-1" style={{ color: 'var(--color-gold)' }}>04</span>
                    视觉校准 &amp; 底盘重定位
                  </th>
                  <th className="py-2.5 px-2 font-display text-[11px] uppercase tracking-wider">
                    <span className="font-mono-num mr-1" style={{ color: 'var(--color-gold)' }}>05</span>
                    SCARA 动作组 / dwell_ms / task_word
                  </th>
                </tr>
              </thead>
              <tbody>
                {/* 00 · 启停区发车前前置动作行：舵机伸出 CYQM 雷达 14 圈扫障 → 重算 RAM 下发 → 收回发车 */}
                {(() => {
                  const lidarOn = missionConfig.preStartLidarEnabled ?? missionConfig.mode === 'national_auto';
                  const extendMs = missionConfig.lidarServoExtendMs ?? 300;
                  const timeoutMs = missionConfig.lidarScanTimeoutMs ?? 3500;
                  return (
                    <tr
                      style={{
                        backgroundColor: lidarOn ? 'rgba(212, 168, 67, 0.16)' : 'var(--bg-elevated)',
                      }}
                    >
                      <td className="py-2.5 px-2.5 align-top border-b-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="inline-flex items-center justify-center px-1.5 py-0.5 font-display text-[10px] font-black shrink-0"
                            style={{
                              backgroundColor: lidarOn ? 'var(--color-poster-red)' : 'var(--color-ink)',
                              color: 'var(--color-aged-paper)',
                            }}
                          >
                            00
                          </span>
                          <span className="font-black text-[11px] truncate" style={{ color: 'var(--text-primary)' }}>
                            启停区 · 发车前雷达扫障
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9.5px] font-display font-black border shrink-0"
                            style={{
                              backgroundColor: 'var(--color-ink)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--color-gold)',
                            }}
                          >
                            <Radar className="w-2.5 h-2.5 shrink-0" />
                            <span>{planner.startParking === 'parking1' ? '启停 P1' : '启停 P2'}</span>
                          </span>
                          <span className="font-mono-num text-[10px] font-bold truncate" style={{ color: 'var(--text-muted)' }}>
                            锁底盘 · 7寸屏触发
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-2 align-top border-b-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => planner.updateMissionConfig({ preStartLidarEnabled: !lidarOn })}
                            className={`wb-btn !py-0.5 !px-2 text-[10.5px] ${lidarOn ? 'wb-btn-primary' : ''}`}
                          >
                            {lidarOn ? '已启用 · 伸舵机扫14圈' : '已跳过 · 直接发车'}
                          </button>
                        </div>
                        <div className="text-[10px] mt-1 font-bold" style={{ color: 'var(--text-muted)' }}>
                          {lidarOn
                            ? 'START → 舵机伸出 → CYQM 14圈锁果 → 舵机收回'
                            : '跳过舵机伸出与雷达扫描，按下发车直接进入 SEG 01'}
                        </div>
                      </td>

                      <td className="py-2.5 px-2 align-top font-mono-num border-b-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
                        <div className="flex items-center gap-1.5">
                          <span className="font-sans text-[10px]" style={{ color: 'var(--text-muted)' }}>舵机伸出</span>
                          <input
                            type="number"
                            min={100}
                            max={1000}
                            step={50}
                            disabled={!lidarOn}
                            value={extendMs}
                            onChange={(e) =>
                              planner.updateMissionConfig({
                                lidarServoExtendMs: Math.max(100, Math.min(1000, Number(e.target.value) || 300)),
                              })
                            }
                            className="wb-input !border-2 !w-14 !py-0.5 !px-1 text-[10.5px]"
                          />
                          <span style={{ color: 'var(--text-muted)' }}>ms</span>
                        </div>
                        <div className="text-[9.5px] font-sans mt-1" style={{ color: 'var(--text-muted)' }}>
                          机械伸出到位稳态延时
                        </div>
                      </td>

                      <td className="py-2.5 px-2 align-top font-mono-num border-b-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
                        <div className="flex items-center gap-1.5">
                          <span className="font-sans text-[10px]" style={{ color: 'var(--text-muted)' }}>超时兜底</span>
                          <input
                            type="number"
                            min={1500}
                            max={8000}
                            step={250}
                            disabled={!lidarOn}
                            value={timeoutMs}
                            onChange={(e) =>
                              planner.updateMissionConfig({
                                lidarScanTimeoutMs: Math.max(1500, Math.min(8000, Number(e.target.value) || 3500)),
                              })
                            }
                            className="wb-input !border-2 !w-16 !py-0.5 !px-1 text-[10.5px]"
                          />
                          <span style={{ color: 'var(--text-muted)' }}>ms</span>
                        </div>
                        <div className="text-[9.5px] font-sans mt-1" style={{ color: 'var(--text-muted)' }}>
                          超时自动收回舵机并改跑 Flash 默认路线
                        </div>
                      </td>

                      <td className="py-2.5 px-2 align-top border-b-[3px]" style={{ borderColor: 'var(--border-strong)' }}>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span
                            className="px-1.5 py-0.5 font-mono-num font-black border"
                            style={{
                              backgroundColor: 'var(--color-ink)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--color-gold)',
                            }}
                          >
                            CYQM V1.3 · 550/450/400 真值
                          </span>
                          <span className="font-bold" style={{ color: 'var(--text-secondary)' }}>
                            上位机本地转置坐标重算 8 段 → RAM 极速下发 (不擦 Flash) → 放行起跑
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })()}

                {rowModels.map((row, idx) => {
                  const {
                    seg,
                    profile,
                    scaraMatch,
                    dwellTooShort,
                    taskWord,
                    toMeta,
                    isWorkOp,
                    showSlotSelect,
                    showTurntableTiming,
                  } = row;
                  const hasStationAction =
                    isWorkOp ||
                    profile.op === 'scan_qr' ||
                    profile.op === 'fold_cage' ||
                    profile.op === 'unfold_work';

                  return (
                    <tr key={seg.id} className="con-playbook-row align-top">
                      {/* 1. 段号与目标站点（严格收口构成主义红/黑/金方章） */}
                      <td className="py-2.5 px-2.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-6 h-5 font-mono-num text-[10px] font-black flex items-center justify-center shrink-0 border-2"
                            style={{
                              backgroundColor: hasStationAction ? 'var(--color-poster-red)' : 'var(--border-strong)',
                              color: hasStationAction ? 'var(--color-aged-paper)' : 'var(--bg-surface)',
                              borderColor: 'var(--border-strong)',
                            }}
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="font-black truncate" style={{ color: 'var(--text-primary)' }} title={seg.name}>
                            {seg.name}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-mono-num">
                          <span className={`px-1.5 py-px font-black ${getStationBadgeClass(seg.toStation)}`}>
                            → {toMeta.name}
                          </span>
                          <span style={{ color: 'var(--text-muted)' }}>{seg.goalYawDeg}°</span>
                        </div>
                      </td>

                      {/* 2. 作业介质 × 原子动作 */}
                      <td className="py-2.5 px-2 space-y-1">
                        <div className="grid grid-cols-2 gap-1">
                          <select
                            value={profile.surface}
                            onChange={(e) =>
                              planner.updateSegmentTaskProfile(idx, { surface: e.target.value as StationSurface })
                            }
                            className="wb-input !border-2 !py-1 !px-1.5 text-[10.5px]"
                            title="作业目标介质（与物理站点解耦，决赛可自由切换转盘/地面/二层）"
                          >
                            {SURFACES.map((s) => (
                              <option key={s} value={s}>
                                {SURFACE_LABELS[s]}
                              </option>
                            ))}
                          </select>
                          <select
                            value={profile.op}
                            onChange={(e) => {
                              const nextOp = e.target.value as StationAtomicOp;
                              if (nextOp === 'fold_cage' || nextOp === 'unfold_work') {
                                planner.updateSegmentTaskProfile(idx, {
                                  op: nextOp,
                                  surface: 'none',
                                  visionCalib: 'off',
                                  updateChassisOdom: false,
                                  colorGroup: 0,
                                  slotGroup: 0,
                                });
                              } else {
                                planner.updateSegmentTaskProfile(idx, { op: nextOp });
                              }
                            }}
                            className="wb-input !border-2 !py-1 !px-1.5 text-[10.5px]"
                            title="到站后执行的原子工作动作"
                          >
                            {ATOMIC_OPS.map((op) => (
                              <option key={op} value={op}>
                                {ATOMIC_OP_LABELS[op]}
                              </option>
                            ))}
                          </select>
                        </div>

                        {profile.op === 'scan_qr' && (
                          <select
                            value={profile.qrGate}
                            onChange={(e) =>
                              planner.updateSegmentTaskProfile(idx, { qrGate: e.target.value as QrGatePolicy })
                            }
                            className="wb-input !border-2 !py-0.5 !px-1.5 text-[10px] w-full"
                          >
                            {(['wait_and_send', 'fallback_sample', 'skip'] as QrGatePolicy[]).map((g) => (
                              <option key={g} value={g}>
                                门禁: {QR_GATE_LABELS[g]}
                              </option>
                            ))}
                          </select>
                        )}

                        {showTurntableTiming && (
                          <select
                            value={profile.grabTiming}
                            onChange={(e) =>
                              planner.updateSegmentTaskProfile(idx, { grabTiming: e.target.value as GrabTimingMode })
                            }
                            className="wb-input !border-2 !py-0.5 !px-1.5 text-[10px] w-full"
                          >
                            {(['static_first', 'dynamic_lead'] as GrabTimingMode[]).map((gt) => (
                              <option key={gt} value={gt}>
                                转盘: {GRAB_TIMING_LABELS[gt]}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>

                      {/* 3. 动态任务码绑定 */}
                      <td className="py-2.5 px-2">
                        {isWorkOp ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] w-8 shrink-0 font-bold" style={{ color: 'var(--text-muted)' }}>
                                选色
                              </span>
                              <select
                                value={profile.colorGroup}
                                onChange={(e) =>
                                  planner.updateSegmentTaskProfile(idx, {
                                    colorGroup: Number(e.target.value) as 0 | 1 | 2 | 3 | 4,
                                  })
                                }
                                className="wb-input !border-2 !py-0.5 !px-1.5 text-[10px] flex-1 font-mono-num"
                              >
                                {GROUP_OPTIONS.map((g) => (
                                  <option key={g} value={g}>
                                    {g === 0 ? '不按色' : `任务码 组${g}`}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {showSlotSelect && (
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] w-8 shrink-0 font-bold" style={{ color: 'var(--text-muted)' }}>
                                  落位
                                </span>
                                <select
                                  value={profile.slotGroup}
                                  onChange={(e) =>
                                    planner.updateSegmentTaskProfile(idx, {
                                      slotGroup: Number(e.target.value) as 0 | 1 | 2 | 3 | 4,
                                    })
                                  }
                                  className="wb-input !border-2 !py-0.5 !px-1.5 text-[10px] flex-1 font-mono-num"
                                >
                                  {GROUP_OPTIONS.map((g) => (
                                    <option key={g} value={g}>
                                      {g === 0 ? '固定 1-2-3' : `任务码 组${g} (1~3)`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {profile.op === 'scan_qr' ? '采集并下发 4 组任务码' : '—'}
                          </span>
                        )}
                      </td>

                      {/* 4. 视觉校准 & 底盘重定位 */}
                      <td className="py-2.5 px-2 space-y-1">
                        <select
                          value={profile.visionCalib}
                          onChange={(e) => {
                            const next = e.target.value as VisionCalibPolicy;
                            planner.updateSegmentTaskProfile(idx, {
                              visionCalib: next,
                              updateChassisOdom: next === 'off' ? false : profile.updateChassisOdom,
                            });
                          }}
                          className="wb-input !border-2 !py-1 !px-1.5 text-[10.5px] w-full"
                        >
                          {VISION_POLICIES.map((vp) => (
                            <option key={vp} value={vp}>
                              {VISION_CALIB_LABELS[vp]}
                            </option>
                          ))}
                        </select>
                        {profile.visionCalib !== 'off' && (
                          <label className="inline-flex items-center gap-1.5 text-[10px] cursor-pointer select-none" style={{ color: 'var(--text-primary)' }}>
                            <input
                              type="checkbox"
                              checked={profile.updateChassisOdom}
                              onChange={(e) =>
                                planner.updateSegmentTaskProfile(idx, { updateChassisOdom: e.target.checked })
                              }
                            />
                            <span>同步修正底盘里程计 / Yaw 零偏</span>
                          </label>
                        )}
                      </td>

                      {/* 5. SCARA 动作组自由指派 & dwell_ms & task_word */}
                      <td className="py-2.5 px-2 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {scaraManifest && scaraManifest.actions.length > 0 ? (
                            <select
                              value={profile.scaraActionOverride ?? ''}
                              onChange={(e) =>
                                planner.updateSegmentTaskProfile(idx, {
                                  scaraActionOverride: e.target.value || undefined,
                                })
                              }
                              className="wb-input !border-2 !py-1 !px-1.5 text-[10.5px] flex-1 min-w-[140px] font-mono-num"
                              title="留空则按 PresetAction 自动匹配；决赛变题可直接指定任意导入的 SCARA 动作组"
                            >
                              <option value="">
                                自动{scaraMatch && !profile.scaraActionOverride ? ` (${scaraMatch.action.name})` : ' (未命中)'}
                              </option>
                              {scaraManifest.actions.map((a) => (
                                <option key={`${a.index}-${a.name}`} value={a.name}>
                                  {a.name} ({a.stepCount}点·{(a.estDurationMs / 1000).toFixed(2)}s)
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[10px] flex-1 min-w-[110px]" style={{ color: 'var(--text-muted)' }}>
                              待导入 SCARA 清单
                            </span>
                          )}

                          <div className="inline-flex items-center gap-1 shrink-0 font-mono-num">
                            <input
                              type="number"
                              min={0}
                              max={20000}
                              step={100}
                              value={seg.dwellMs}
                              onChange={(e) =>
                                planner.updateSegmentParam(idx, { dwellMs: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="wb-input !border-2 !w-16 !py-1 !px-1.5 text-[10.5px]"
                              style={dwellTooShort ? { borderColor: 'var(--color-poster-red)' } : undefined}
                            />
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>ms</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] font-mono-num">
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-px border"
                            style={{
                              borderColor: 'var(--border-strong)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-muted)',
                            }}
                            title="写入 chassis_preset_route.h 与 W25Q64 Flash v2 的 32-bit 正交任务编码"
                          >
                            <span>WORD</span>
                            <strong style={{ color: 'var(--text-primary)' }}>{formatTaskWordHex(taskWord)}</strong>
                          </span>
                          {dwellTooShort && scaraMatch && (
                            <button
                              type="button"
                              onClick={() => planner.updateSegmentParam(idx, { dwellMs: scaraMatch.action.recommendedDwellMs })}
                              className="inline-flex items-center gap-1 px-1.5 py-px border-2 font-black cursor-pointer"
                              style={{
                                backgroundColor: 'var(--color-gold)',
                                borderColor: 'var(--color-ink)',
                                color: 'var(--color-ink)',
                              }}
                              title="点击立即回填建议 dwell_ms"
                            >
                              <ConShieldWarnIcon className="w-3 h-3" />
                              <span>建议 ≥ {scaraMatch.action.recommendedDwellMs}ms</span>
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

        {/* 底部摘要栏 */}
        <div
          className="px-4 py-2.5 border-t-[3px] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
        >
          <span>
            提示：如需在同一工作点串联更复杂的两阶段动作，可在路段列表中追加同站点零位移段；修改实时生效并同步至 .h 导出、Flash v2 固化与仿真 HUD。
          </span>
          <button type="button" onClick={onClose} className="wb-btn wb-btn-primary text-xs !py-1 !px-5">
            完成
          </button>
        </div>
      </div>
    </div>
  );
};

const MissionPlaybookModal = React.memo(MissionPlaybookModalInner);
export default MissionPlaybookModal;
