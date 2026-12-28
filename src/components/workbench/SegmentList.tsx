import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Lock,
  Plus,
  RotateCcw,
  Zap,
} from 'lucide-react';
import {
  ConPivotIcon,
  ConPlaybookIcon,
  ConShieldWarnIcon,
  ConTrashIcon,
  ConUploadIcon,
} from '../icons/ConstructivismIcons';
import ScaraArmIcon from '../icons/ScaraArmIcon';
import ConSelect from '../ui/ConSelect';
import {
  BuiltSegmentTrajectory,
  RouteSegmentConfig,
  SegmentCollisionReport,
  StationId,
} from '../../types';
import { STATION_META } from '../../core/constants';
import {
  computeDwellBackfillPlan,
  formatGripperShort,
  formatScaraWaypointsSummary,
  isSegmentDwellTooShort,
} from '../../core/scaraManifest';
import {
  describeSegmentTaskSummary,
  resolveSegmentScaraAction,
} from '../../core/missionPlaybook';
import { usePlannerContext } from '../../contexts/PlannerContext';
import { useAppToast } from '../../contexts/AppToastContext';

interface SegmentListProps {
  segments: RouteSegmentConfig[];
  trajectories: BuiltSegmentTrajectory[];
  collisionReports: SegmentCollisionReport[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onFocusWaypoints?: (index: number) => void;
  onUnlockReplanSegment?: (index: number) => void;
  onAddSegment?: (toStation: StationId) => void;
  onRemoveSegment?: (index: number) => void;
  onResetStandard8?: () => void;
  onOpenPlaybook?: () => void;
}

const ADD_STATION_OPTIONS: StationId[] = [
  'qrcode',
  'material',
  'roughProcess',
  'tempStorage',
  'parking1',
  'parking2',
];

const SegmentList: React.FC<SegmentListProps> = ({
  segments,
  trajectories,
  collisionReports,
  selectedIndex,
  onSelect,
  onFocusWaypoints,
  onUnlockReplanSegment,
  onAddSegment,
  onRemoveSegment,
  onResetStandard8,
  onOpenPlaybook,
}) => {
  const [nextToStation, setNextToStation] = useState<StationId>('material');
  const [expandedScaraSegId, setExpandedScaraSegId] = useState<string | null>(null);
  const scaraInputRef = useRef<HTMLInputElement>(null);
  const lastTo = segments[segments.length - 1]?.toStation;

  const {
    scaraManifest,
    scaraAllowFallback,
    importScaraManifestText,
    applyScaraDwellBackfill,
  } = usePlannerContext();
  const { pushToast } = useAppToast();

  const backfillPreview = useMemo(
    () => computeDwellBackfillPlan(segments, scaraManifest, scaraAllowFallback),
    [segments, scaraManifest, scaraAllowFallback]
  );

  const handleQuickScaraImport = (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleQuickBackfill = () => {
    const plan = applyScaraDwellBackfill();
    if (!plan) return;
    if (plan.updates.length === 0) {
      pushToast(`已匹配的 ${plan.matchedSegCount} 段 dwell_ms 均已符合建议值`, 'info');
      return;
    }
    const segTags = plan.updates.map((u) => `S${u.segIdx + 1}`).join('/');
    const deltaS = plan.deltaDwellMs / 1000;
    pushToast(
      `已回填 ${plan.updates.length} 段 (${segTags}) dwell_ms，总赛程预计耗时 ${deltaS >= 0 ? '+' : ''}${deltaS.toFixed(2)}s`,
      'success'
    );
  };

  return (
    <div className="space-y-2.5 pr-1">
      {/* 极简无框 SCARA 动作组快捷联动条（底部分隔线取代厚卡片，按钮留足 4px 硬影间距） */}
      <div
        className="pb-2.5 mb-0.5 border-b-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px]"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <input
          ref={scaraInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleQuickScaraImport}
        />
        <div className="inline-flex items-center gap-1.5 min-w-0">
          <ScaraArmIcon className="w-3.5 h-3.5 shrink-0" style={{ color: scaraManifest ? 'var(--cyan)' : 'var(--text-muted)' }} />
          {scaraManifest ? (
            <span className="truncate font-mono-num" style={{ color: 'var(--text-primary)' }}>
              SCARA 已载 <strong style={{ color: 'var(--cyan)' }}>{scaraManifest.actions.length}</strong> 组 · 匹配{' '}
              {backfillPreview.matchedSegCount} 段
            </span>
          ) : (
            <span className="truncate" style={{ color: 'var(--text-muted)' }}>
              SCARA 动作组未导入
            </span>
          )}
        </div>
        <div className="inline-flex items-center gap-2 shrink-0">
          {scaraManifest && backfillPreview.matchedSegCount > 0 && (
            <button
              type="button"
              onClick={handleQuickBackfill}
              className="wb-btn wb-btn-primary text-[10px] !py-0.5 !px-2"
              title="按 SCARA recommendedDwellMs 一键回填所有匹配路段的 dwell_ms"
            >
              <Zap className="w-2.5 h-2.5" />
              <span>回填 dwell{backfillPreview.updates.length > 0 ? `(${backfillPreview.updates.length})` : ''}</span>
            </button>
          )}
          {onOpenPlaybook && (
            <button
              type="button"
              onClick={onOpenPlaybook}
              className="wb-btn wb-btn-cyan text-[10px] !py-0.5 !px-2"
              title="打开独立 8 行赛程工作点剧本总表（支持 3 档一键切换与决赛任意变题）"
            >
              <ConPlaybookIcon className="w-3 h-3" />
              <span>赛程剧本</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => scaraInputRef.current?.click()}
            className="wb-btn text-[10px] !py-0.5 !px-2"
            title="导入 scara_actions_manifest.json"
          >
            <ConUploadIcon className="w-3 h-3" />
            <span>{scaraManifest ? '重导' : '导入 SCARA'}</span>
          </button>
        </div>
      </div>

      {segments.map((seg, idx) => {
        const traj = trajectories[idx];
        const col = collisionReports[idx];
        const isSelected = idx === selectedIndex;
        const isUnsafe = col && !col.isSafe;
        const hasPivot = Boolean(traj?.pivot);
        const hasMovingRot = Boolean(traj?.samples.some((s) => s.isRotating));
        const scaraMatch = resolveSegmentScaraAction(seg, scaraManifest, scaraAllowFallback);
        const dwellTooShort = scaraMatch ? isSegmentDwellTooShort(seg.dwellMs, scaraMatch.action) : false;
        const isScaraExpanded = expandedScaraSegId === seg.id;
        const customTaskText = seg.taskProfile
          ? describeSegmentTaskSummary(seg, scaraManifest, scaraAllowFallback)
          : '';

        return (
          <div
            key={seg.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(idx)}
            onDoubleClick={() => onFocusWaypoints?.(idx)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(idx);
              }
            }}
            title="单击选中该段；双击直达下方参数与稀疏航点表"
            className="group relative w-full text-left px-2.5 py-2 border-[3px] transition-all duration-100 ease-linear flex items-center gap-2.5 cursor-pointer overflow-hidden hover:bg-[var(--color-gold)] hover:text-[#1a1a1a]"
            style={{
              backgroundColor: isSelected ? 'var(--bg-elevated)' : 'var(--bg-surface)',
              borderColor: isSelected
                ? 'var(--color-poster-red)'
                : isUnsafe
                  ? 'var(--color-poster-red)'
                  : 'var(--border-strong)',
              boxShadow: isSelected ? '4px 4px 0 var(--color-poster-red)' : '2px 2px 0 var(--border-strong)',
            }}
          >
            {/* 构成主义斜切编号印章 (-3°) */}
            <div
              className={`w-6 h-6 font-mono-num text-[11px] font-black flex items-center justify-center shrink-0 border-2 ${
                isSelected ? 'con-angle-neg3' : ''
              }`}
              style={{
                backgroundColor: isSelected ? 'var(--color-poster-red)' : 'var(--border-strong)',
                color: isSelected ? 'var(--color-aged-paper)' : 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {String(idx + 1).padStart(2, '0')}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black truncate uppercase" style={{ color: 'var(--text-primary)' }}>
                  {seg.name}
                </span>
                {hasPivot && (
                  <span
                    className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 border-2 font-black uppercase shrink-0 con-angle-pos3"
                    style={{ backgroundColor: 'var(--color-gold)', borderColor: 'var(--border-strong)', color: '#1a1a1a' }}
                    title={`旋转允许点原地 S 曲线转身 (${traj?.pivot?.effectiveTimeS.toFixed(2)}s)`}
                  >
                    <ConPivotIcon className="w-3 h-3" />
                    原地转
                  </span>
                )}
                {!hasPivot && hasMovingRot && (
                  <span
                    className="text-[9px] px-1.5 py-0.5 border-2 font-black uppercase shrink-0"
                    style={{ backgroundColor: 'var(--color-ink)', borderColor: 'var(--border-strong)', color: 'var(--color-aged-paper)' }}
                    title="宽安全区连续边走边转不停车"
                  >
                    边走边转
                  </span>
                )}
                {seg.isManualLocked && (
                  <span
                    className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 border-2 font-black uppercase shrink-0"
                    style={{
                      backgroundColor: 'var(--color-gold)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--color-ink)',
                    }}
                    title="本段航点处于手工锁定状态（不会随障碍/全局重算自动改写）"
                  >
                    <Lock className="w-2.5 h-2.5 shrink-0" />
                    手工锁
                  </span>
                )}
              </div>
              {(seg.isManualLocked || isUnsafe) && (
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  {onFocusWaypoints && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onFocusWaypoints(idx);
                      }}
                      className="px-1.5 py-0.5 border-2 text-[9.5px] font-black cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                      title="滚动至下方稀疏航点列表并高亮定位"
                    >
                      查看/编辑航点 ({seg.waypoints.length}点)
                    </button>
                  )}
                  {onUnlockReplanSegment && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUnlockReplanSegment(idx);
                      }}
                      className="px-1.5 py-0.5 border-2 text-[9.5px] font-black cursor-pointer"
                      style={{
                        backgroundColor: isUnsafe ? 'var(--color-poster-red)' : 'var(--color-gold)',
                        borderColor: 'var(--border-strong)',
                        color: isUnsafe ? 'var(--color-aged-paper)' : 'var(--color-ink)',
                      }}
                      title="解除手工锁定并按规划引擎自动重算安全路径"
                    >
                      {isUnsafe ? '一键解锁避碰' : '解锁重算'}
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-center gap-2 mt-0.5 text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                <span>{traj ? `${traj.totalLengthM.toFixed(2)}m` : '--'}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {traj ? `${traj.travelTimeS.toFixed(2)}s` : '--'}
                </span>
                <span>{seg.maxVelMps.toFixed(2)}m/s</span>
                <span>{seg.goalYawDeg}°</span>
                {seg.topoNodes && seg.topoNodes.length > 0 && (
                  <span className="truncate opacity-80">{seg.topoNodes.join('→')}</span>
                )}
              </div>

              {/* SCARA 动作组联动徽标 + dwell 偏短琥珀预警 + 可展开航点步骤预览 */}
              {customTaskText && !scaraMatch && (
                <div className="mt-1 text-[9.5px] truncate" style={{ color: 'var(--cyan)' }} title={customTaskText}>
                  剧本: {customTaskText}
                </div>
              )}
              {scaraMatch && (
                <div className="mt-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedScaraSegId(isScaraExpanded ? null : seg.id);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-mono-num font-semibold border transition-colors"
                      style={{
                        backgroundColor: 'var(--cyan-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--cyan)',
                      }}
                      title={`${formatScaraWaypointsSummary(scaraMatch.action.waypoints)}（点击展开/折叠航点步骤）`}
                    >
                      {isScaraExpanded ? <ChevronDown className="w-2.5 h-2.5" /> : <ChevronRight className="w-2.5 h-2.5" />}
                      <span>
                        SCARA: {scaraMatch.action.name} · {scaraMatch.action.stepCount}点 ·{' '}
                        {(scaraMatch.action.estDurationMs / 1000).toFixed(2)}s
                      </span>
                      {scaraMatch.matchKind === 'fallback' && (
                        <span
                          className="px-1 rounded text-[8.5px] font-sans"
                          style={{ backgroundColor: 'rgba(56,189,248,0.2)' }}
                        >
                          复用
                        </span>
                      )}
                    </button>

                    {dwellTooShort && (
                      <span
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[9.5px] font-mono-num font-semibold"
                        style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
                        title={`当前 dwell=${seg.dwellMs}ms < 动作预计耗时(${scaraMatch.action.estDurationMs}ms)+200ms 安全裕量`}
                      >
                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                        <span>dwell 偏短，建议 ≥ {scaraMatch.action.recommendedDwellMs}ms</span>
                      </span>
                    )}
                  </div>

                  {isScaraExpanded && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="lucian-fade-in px-2 py-1.5 rounded-[4px] border text-[9.5px] font-mono-num space-y-0.5"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <div className="flex items-center justify-between text-[9px]" style={{ color: 'var(--text-muted)' }}>
                        <span>{scaraMatch.action.branch}</span>
                        <span>建议 dwell {scaraMatch.action.recommendedDwellMs}ms</span>
                      </div>
                      <div className="flex flex-wrap gap-x-1.5 gap-y-0.5 leading-relaxed">
                        {scaraMatch.action.waypoints.map((wp, wi) => {
                          const op = formatGripperShort(wp.gripper);
                          return (
                            <span key={`${wp.step}-${wi}`}>
                              {wi > 0 ? '→ ' : ''}#{wp.step} ({Math.round(wp.x_mm)},{Math.round(wp.y_mm)})
                              {op && (
                                <strong
                                  className="ml-0.5"
                                  style={{ color: op === '抓' ? 'var(--accent-text)' : 'var(--success)' }}
                                >
                                  {op}
                                </strong>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="shrink-0 flex items-center gap-1 font-mono-num">
              {isUnsafe ? (
                <span className="wb-badge wb-badge-danger text-[10px] con-on-red">
                  <ConShieldWarnIcon className="w-3 h-3" />
                  {col.minClearanceMm.toFixed(0)}mm
                </span>
              ) : (
                <span
                  className="text-[10px] font-semibold"
                  style={{
                    color: (col?.minClearanceMm ?? 99) < 20 ? 'var(--warning)' : 'var(--success)',
                  }}
                >
                  {col ? `+${col.minClearanceMm.toFixed(0)}mm` : 'OK'}
                </span>
              )}
              {onRemoveSegment && segments.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveSegment(idx);
                  }}
                  className="p-1 opacity-55 group-hover:opacity-100 hover:bg-[var(--color-gold)] transition-opacity"
                  title="删除本段（可 Ctrl+Z 撤销）"
                >
                  <ConTrashIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* 组内自由追加段 / 恢复标准 8 段 */}
      {(onAddSegment || onResetStandard8) && (
        <div
          className="pt-1 flex items-center gap-1.5 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {onAddSegment && (
            <>
              <span className="text-[10px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                {lastTo ? `${STATION_META[lastTo].short}→` : '目标'}
              </span>
              <ConSelect
                value={nextToStation}
                onChange={(v) => setNextToStation(v as StationId)}
                size="sm"
                preferredPlacement="top"
                className="flex-1 min-w-0"
                ariaLabel="选择追加段目标工作点"
                options={ADD_STATION_OPTIONS.map((sid) => ({
                  value: sid,
                  badge: STATION_META[sid].short,
                  label: STATION_META[sid].name,
                }))}
              />
              <button
                type="button"
                disabled={segments.length >= 16}
                onClick={() => onAddSegment(nextToStation)}
                className="wb-btn text-[11px] !py-1 !px-2.5"
                title="在末尾追加一段（起点自动衔接上一段终点，上限 16 段）"
              >
                <Plus className="w-3 h-3" />
                <span>加一段</span>
              </button>
            </>
          )}
          {onResetStandard8 && (
            <button
              type="button"
              onClick={onResetStandard8}
              className={`wb-btn text-[11px] !py-1 !px-2 ${segments.length !== 8 ? 'wb-btn-active' : ''}`}
              title="将当前路线组恢复为干净的标准 8 段赛程（清除误删与走廊封锁）"
            >
              <RotateCcw className="w-3 h-3" />
              <span>8段</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default SegmentList;
