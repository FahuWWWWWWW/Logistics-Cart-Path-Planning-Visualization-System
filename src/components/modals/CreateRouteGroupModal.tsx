import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Delete,
  Layers,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CreateRouteGroupSpec,
  ParkingId,
  PlannerEngine,
  RouteActionMode,
  RouteGroup,
  RouteGroupStructureId,
  RouteObstaclePreset,
  RouteOffsetPreset,
  StationId,
  TopoEdgeId,
} from '../../types';
import {
  CELL_SIZE_M,
  FW_CFG,
  SPEED_PRESETS,
  STATION_META,
  TOPO_EDGES,
} from '../../core/constants';
import { evaluateRouteGroup, suggestRouteGroupName } from '../../core/routeAnalytics';
import { buildCustomRouteGroup } from '../../hooks/useRoutePlanner';

interface CreateRouteGroupModalProps {
  isOpen: boolean;
  activeGroup: RouteGroup;
  onClose: () => void;
  onCreate: (spec: CreateRouteGroupSpec) => void;
}

const STRUCTURE_OPTIONS: { id: RouteGroupStructureId; title: string; sub: string }[] = [
  { id: 'full8', title: '标准 8 段', sub: '完整两批赛程' },
  { id: 'batch1_4', title: '第一批 4 段', sub: '到暂存区单测' },
  { id: 'single1', title: '自由单段', sub: '最小起步模板' },
  { id: 'clone_active', title: '克隆当前组', sub: '换参数不改段序' },
  { id: 'custom_sequence', title: '自定义站点序列', sub: '胶囊自由拼 1~16 段' },
];

const ACTION_MODE_OPTIONS: { id: RouteActionMode; title: string; desc: string }[] = [
  { id: 'full', title: '完整竞赛动作', desc: '扫码 + 抓取 + 放置 + 返航' },
  { id: 'scan_only', title: '仅扫码跑图', desc: '保留扫码与返航，其余 NONE' },
  { id: 'chassis_only', title: '纯底盘跑图', desc: '全段 NONE，不触发机械臂' },
];

const OBSTACLE_OPTIONS: { id: RouteObstaclePreset; label: string }[] = [
  { id: 'none', label: '无障碍' },
  { id: 'center_e', label: '封中央 E' },
  { id: 'dg_hi', label: 'DG-HI' },
  { id: 'random2', label: '随机 2 障' },
  { id: 'custom_edges', label: '自定义勾边' },
];

const DWELL_PRESETS = [
  { id: 'race', label: '实赛标准', scan: 800, work: 2500 },
  { id: 'run', label: '纯跑图 0ms', scan: 0, work: 0 },
  { id: 'slow', label: '慢速核验', scan: 1200, work: 4000 },
] as const;

function buildDefaultSpec(activeGroup: RouteGroup): CreateRouteGroupSpec {
  const base: CreateRouteGroupSpec = {
    name: '',
    structure: 'full8',
    startParking: activeGroup.startParking,
    customStops: ['material', 'roughProcess', activeGroup.startParking],
    maxVelMps: FW_CFG.DEFAULT_VMAX_MPS,
    cornerRadiusM: FW_CFG.DEFAULT_RADIUS_M,
    actionMode: 'full',
    scanDwellMs: 800,
    workDwellMs: 2500,
    plannerEngine: activeGroup.plannerEngine,
    narrowCorridorPenalty: activeGroup.narrowCorridorPenalty,
    qrBoardYGrid: activeGroup.qrBoardYGrid,
    materialYGrid: activeGroup.materialYGrid ?? 24,
    offsetPreset: 'inherit',
    obstaclePreset: 'none',
    customBlockedEdges: [],
  };
  return { ...base, name: suggestRouteGroupName(base) };
}

const CreateRouteGroupModal: React.FC<CreateRouteGroupModalProps> = ({
  isOpen,
  activeGroup,
  onClose,
  onCreate,
}) => {
  const [spec, setSpec] = useState<CreateRouteGroupSpec>(() => buildDefaultSpec(activeGroup));
  const [nameEdited, setNameEdited] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // 每次打开弹窗基于当前活动组初始化默认值
  useEffect(() => {
    if (!isOpen) return;
    setSpec(buildDefaultSpec(activeGroup));
    setNameEdited(false);
    setShowAdvanced(false);
  }, [isOpen, activeGroup.id]);

  // Esc 快速关闭
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const patchSpec = (patch: Partial<CreateRouteGroupSpec>) => {
    setSpec((prev) => {
      const next: CreateRouteGroupSpec = { ...prev, ...patch };
      if (!nameEdited && patch.name === undefined) {
        next.name = suggestRouteGroupName(next);
      }
      return next;
    });
  };

  // 毫秒级实时试算（若为 random2 每次切参数保持稳定预览：用预选种子或直接评估）
  const preview = useMemo(() => {
    if (!isOpen) return null;
    const candidate = buildCustomRouteGroup(spec, activeGroup);
    const metrics = evaluateRouteGroup(candidate);
    return { candidate, metrics };
  }, [isOpen, spec, activeGroup]);

  if (!isOpen || !preview) return null;

  const { candidate, metrics } = preview;
  const canSubmit =
    metrics.connected &&
    candidate.segments.length > 0 &&
    (spec.structure !== 'custom_sequence' || spec.customStops.length > 0);

  const toggleCustomEdge = (eid: TopoEdgeId) => {
    const exists = spec.customBlockedEdges.includes(eid);
    const nextEdges = exists
      ? spec.customBlockedEdges.filter((x) => x !== eid)
      : [...spec.customBlockedEdges, eid];
    patchSpec({ obstaclePreset: 'custom_edges', customBlockedEdges: nextEdges });
  };

  const appendCustomStop = (sid: StationId) => {
    if (spec.customStops.length >= 16) return;
    patchSpec({ customStops: [...spec.customStops, sid] });
  };

  const popCustomStop = () => {
    if (spec.customStops.length === 0) return;
    patchSpec({ customStops: spec.customStops.slice(0, -1) });
  };

  const startLabel = spec.startParking === 'parking2' ? 'P2' : 'P1';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)', backdropFilter: 'blur(3px)' }}
      onClick={onClose}
    >
      <div
        className="hud-dock hud-corners w-full max-w-2xl max-h-[90vh] rounded-2xl flex flex-col overflow-hidden"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div
          className="px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <span className="ef-tag">MISSION</span>
            <Layers className="w-4 h-4" style={{ color: 'var(--accent-text)' }} />
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              新建自定义路线组
            </h3>
          </div>
          <button type="button" onClick={onClose} className="wb-btn text-xs !py-1 !px-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 主体配置区 */}
        <div className="p-4 overflow-y-auto space-y-3.5 text-xs">
          {/* 1. 名称与发车启停区 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="wb-label !mb-0">路线组名称</label>
                {nameEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameEdited(false);
                      setSpec((prev) => ({ ...prev, name: suggestRouteGroupName(prev) }));
                    }}
                    className="text-[10px] inline-flex items-center gap-0.5 hover:underline"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    恢复自动命名
                  </button>
                )}
              </div>
              <input
                type="text"
                maxLength={32}
                value={spec.name}
                onChange={(e) => {
                  setNameEdited(true);
                  setSpec((prev) => ({ ...prev, name: e.target.value }));
                }}
                placeholder="输入路线组名称"
                className="wb-input"
              />
            </div>

            <div>
              <label className="wb-label">发车启停区 (180°)</label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['parking1', 'parking2'] as ParkingId[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      const nextStops = spec.customStops.map((s) =>
                        s === 'parking1' || s === 'parking2' ? p : s
                      );
                      patchSpec({ startParking: p, customStops: nextStops });
                    }}
                    className={`wb-btn text-xs py-1.5 font-mono-num ${
                      spec.startParking === p ? 'wb-btn-active' : ''
                    }`}
                  >
                    {p === 'parking1' ? 'P1 右下' : 'P2 左下'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 2. 赛程结构模板 */}
          <div className="wb-card p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="wb-label !mb-0">赛程结构模板</span>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                将生成 {candidate.segments.length} 段
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {STRUCTURE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => patchSpec({ structure: opt.id })}
                  className={`text-left px-2 py-1.5 rounded-lg border transition-colors ${
                    spec.structure === opt.id ? 'wb-btn-active' : 'hover:bg-[var(--bg-hover)]'
                  }`}
                  style={{
                    borderColor:
                      spec.structure === opt.id ? 'var(--accent-border)' : 'var(--border-subtle)',
                    backgroundColor:
                      spec.structure === opt.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  }}
                >
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {opt.title}
                  </div>
                  <div className="text-[9px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {opt.sub}
                  </div>
                </button>
              ))}
            </div>

            {/* 可视化自定义站点序列编排器 */}
            {spec.structure === 'custom_sequence' && (
              <div
                className="p-2.5 rounded-lg border space-y-2"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    点击工位追加停靠点（1~16 段）
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        patchSpec({
                          customStops: ['material', 'roughProcess', spec.startParking],
                        })
                      }
                      className="wb-btn text-[10px] !py-0.5 !px-1.5"
                    >
                      M→RP→返航
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchSpec({
                          customStops: ['material', 'roughProcess', 'material', 'roughProcess'],
                        })
                      }
                      className="wb-btn text-[10px] !py-0.5 !px-1.5"
                    >
                      M↔RP 往返
                    </button>
                    <button
                      type="button"
                      onClick={popCustomStop}
                      disabled={spec.customStops.length === 0}
                      className="wb-btn text-[10px] !py-0.5 !px-1.5"
                      title="删除末尾一站"
                    >
                      <Delete className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => patchSpec({ customStops: [] })}
                      disabled={spec.customStops.length === 0}
                      className="wb-btn text-[10px] !py-0.5 !px-1.5"
                      title="清空站点序列"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* 当前链路预览 */}
                <div className="flex items-center flex-wrap gap-1 text-[10px] font-mono-num">
                  <span
                    className="px-1.5 py-0.5 rounded font-semibold"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                  >
                    起点 {startLabel}
                  </span>
                  {spec.customStops.map((sid, idx) => (
                    <React.Fragment key={`${sid}-${idx}`}>
                      <span style={{ color: 'var(--text-muted)' }}>→</span>
                      <span
                        className="px-1.5 py-0.5 rounded border"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {idx + 1}.{STATION_META[sid].short}
                      </span>
                    </React.Fragment>
                  ))}
                  {spec.customStops.length === 0 && (
                    <span style={{ color: 'var(--danger)' }}>请至少点击下方追加 1 个目标站点</span>
                  )}
                </div>

                {/* 追加按钮 */}
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      { id: 'qrcode', label: '+ QR 扫码' },
                      { id: 'material', label: '+ M 原料' },
                      { id: 'roughProcess', label: '+ RP 粗加工' },
                      { id: 'tempStorage', label: '+ TS 暂存' },
                      { id: spec.startParking, label: `+ ${startLabel} 返航` },
                    ] as { id: StationId; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={spec.customStops.length >= 16}
                      onClick={() => appendCustomStop(item.id)}
                      className="wb-btn text-[10px] !py-1 !px-1.5 justify-center font-mono-num"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. 速度 / 圆角档位（ECO / STD / MAX + 自定义） */}
          <div className="wb-card p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="wb-label !mb-0">速度与圆角档位</span>
              <div className="flex items-center gap-1">
                {SPEED_PRESETS.map((p) => {
                  const active =
                    Math.abs(spec.maxVelMps - p.vMax) < 0.005 &&
                    Math.abs(spec.cornerRadiusM - p.cornerRadiusM) < 0.005;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        patchSpec({ maxVelMps: p.vMax, cornerRadiusM: p.cornerRadiusM })
                      }
                      className={`wb-btn text-[10px] !py-0.5 !px-2 font-mono-num ${
                        active ? 'wb-btn-active' : ''
                      }`}
                    >
                      {p.label} {p.vMax.toFixed(2)}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex justify-between text-[10px] mb-0.5">
                  <span style={{ color: 'var(--text-muted)' }}>最大巡航速度 Vmax</span>
                  <span className="font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {spec.maxVelMps.toFixed(2)} m/s
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={1.25}
                  step={0.01}
                  value={spec.maxVelMps}
                  onChange={(e) => patchSpec({ maxVelMps: parseFloat(e.target.value) })}
                  className="wb-range w-full"
                />
              </div>
              <div>
                <div className="flex justify-between text-[10px] mb-0.5">
                  <span style={{ color: 'var(--text-muted)' }}>拐角贝塞尔圆角 R</span>
                  <span className="font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {spec.cornerRadiusM.toFixed(2)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={0.04}
                  max={0.30}
                  step={0.01}
                  value={spec.cornerRadiusM}
                  onChange={(e) => patchSpec({ cornerRadiusM: parseFloat(e.target.value) })}
                  className="wb-range w-full"
                />
              </div>
            </div>
          </div>

          {/* 4. 业务动作模式 + 工位停留时长 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="wb-card p-2.5 space-y-1.5">
              <span className="wb-label !mb-0">业务动作模式（Action）</span>
              <div className="space-y-1">
                {ACTION_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const dwellPatch =
                        opt.id === 'chassis_only'
                          ? { scanDwellMs: 0, workDwellMs: 0 }
                          : opt.id === 'scan_only'
                            ? { scanDwellMs: 800, workDwellMs: 0 }
                            : { scanDwellMs: 800, workDwellMs: 2500 };
                      patchSpec({ actionMode: opt.id, ...dwellPatch });
                    }}
                    className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 ${
                      spec.actionMode === opt.id ? 'wb-btn-active' : 'hover:bg-[var(--bg-hover)]'
                    }`}
                    style={{
                      borderColor:
                        spec.actionMode === opt.id ? 'var(--accent-border)' : 'var(--border-subtle)',
                      backgroundColor:
                        spec.actionMode === opt.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    }}
                  >
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {opt.title}
                    </span>
                    <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
                      {opt.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="wb-card p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="wb-label !mb-0">停留时长 (ms)</span>
                <div className="flex gap-1">
                  {DWELL_PRESETS.map((dp) => (
                    <button
                      key={dp.id}
                      type="button"
                      onClick={() => patchSpec({ scanDwellMs: dp.scan, workDwellMs: dp.work })}
                      className={`wb-btn text-[9px] !py-0.5 !px-1.5 ${
                        spec.scanDwellMs === dp.scan && spec.workDwellMs === dp.work
                          ? 'wb-btn-active'
                          : ''
                      }`}
                    >
                      {dp.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] block mb-0.5" style={{ color: 'var(--text-muted)' }}>
                    二维码扫码停留
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={15000}
                    step={100}
                    value={spec.scanDwellMs}
                    onChange={(e) =>
                      patchSpec({ scanDwellMs: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="wb-input font-mono-num"
                  />
                </div>
                <div>
                  <label className="text-[10px] block mb-0.5" style={{ color: 'var(--text-muted)' }}>
                    工位抓取/放置停留
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={15000}
                    step={100}
                    value={spec.workDwellMs}
                    onChange={(e) =>
                      patchSpec({ workDwellMs: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="wb-input font-mono-num"
                  />
                </div>
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                注：返航入库段固定停留 0ms；切换动作模式会自动联动推荐停留。
              </div>
            </div>
          </div>

          {/* 5. 初始障碍与场地随机位 */}
          <div className="wb-card p-2.5 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-1.5">
              <span className="wb-label !mb-0">初始障碍预设</span>
              <div className="flex items-center flex-wrap gap-1">
                {OBSTACLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      patchSpec({ obstaclePreset: opt.id });
                      if (opt.id === 'custom_edges') setShowAdvanced(true);
                    }}
                    className={`wb-btn text-[10px] !py-0.5 !px-2 ${
                      spec.obstaclePreset === opt.id ? 'wb-btn-active' : ''
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <div className="flex justify-between text-[10px] mb-0.5">
                  <span style={{ color: 'var(--text-muted)' }}>二维码板 X</span>
                  <span className="font-mono-num" style={{ color: 'var(--accent-text)' }}>
                    {spec.qrBoardYGrid}格 ({(spec.qrBoardYGrid * CELL_SIZE_M).toFixed(2)}m)
                  </span>
                </div>
                <input
                  type="range"
                  min={22}
                  max={26}
                  step={1}
                  value={spec.qrBoardYGrid}
                  onChange={(e) => patchSpec({ qrBoardYGrid: Number(e.target.value) })}
                  className="wb-range w-full"
                />
              </div>

              <div>
                <div className="flex justify-between text-[10px] mb-0.5">
                  <span style={{ color: 'var(--text-muted)' }}>原料圆盘 Y</span>
                  <span className="font-mono-num" style={{ color: 'var(--accent-text)' }}>
                    {spec.materialYGrid}格 ({(spec.materialYGrid * CELL_SIZE_M).toFixed(2)}m)
                  </span>
                </div>
                <input
                  type="range"
                  min={22}
                  max={26}
                  step={1}
                  value={spec.materialYGrid}
                  onChange={(e) => patchSpec({ materialYGrid: Number(e.target.value) })}
                  className="wb-range w-full"
                />
              </div>

              <div>
                <label className="text-[10px] block mb-0.5" style={{ color: 'var(--text-muted)' }}>
                  工位偏移基准
                </label>
                <select
                  value={spec.offsetPreset}
                  onChange={(e) => patchSpec({ offsetPreset: e.target.value as RouteOffsetPreset })}
                  className="wb-input text-[11px] !py-1"
                >
                  <option value="inherit">继承当前组微调</option>
                  <option value="training">训练场实测默认 (RP 1.185 / TS 1.235)</option>
                  <option value="national">国赛理论标准 (全 1.200)</option>
                </select>
              </div>
            </div>
          </div>

          {/* 6. 折叠高级选项（规划引擎 / 窄道惩罚 / 朝向微调 / 自定义勾边矩阵） */}
          <div className="wb-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                {showAdvanced ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                高级选项（规划引擎 · 窄道惩罚 · 朝向微调 · 12 边手动封锁）
              </span>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                {spec.plannerEngine === 'topology' ? 'Floyd拓扑' : 'A*栅格'}
                {spec.overrideParkingYawDeg !== undefined ? ` · 朝向${spec.overrideParkingYawDeg}°` : ''}
              </span>
            </button>

            {showAdvanced && (
              <div
                className="px-3 pb-3 pt-2 border-t space-y-3"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="wb-label">规划引擎</label>
                    <select
                      value={spec.plannerEngine}
                      onChange={(e) => patchSpec({ plannerEngine: e.target.value as PlannerEngine })}
                      className="wb-input text-[11px]"
                    >
                      <option value="topology">9 节点拓扑 (Floyd-Warshall)</option>
                      <option value="astar">48×48 栅格 A*</option>
                    </select>
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span style={{ color: 'var(--text-muted)' }}>400mm 窄道惩罚</span>
                      <span className="font-mono-num">{spec.narrowCorridorPenalty.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={1.0}
                      max={2.0}
                      step={0.05}
                      value={spec.narrowCorridorPenalty}
                      onChange={(e) =>
                        patchSpec({ narrowCorridorPenalty: parseFloat(e.target.value) })
                      }
                      className="wb-range w-full"
                    />
                  </div>
                  <div>
                    <label className="wb-label">扫码/返航朝向覆盖 (°)</label>
                    <select
                      value={spec.overrideParkingYawDeg === undefined ? 'default' : String(spec.overrideParkingYawDeg)}
                      onChange={(e) =>
                        patchSpec({
                          overrideParkingYawDeg:
                            e.target.value === 'default' ? undefined : Number(e.target.value),
                        })
                      }
                      className="wb-input text-[11px]"
                    >
                      <option value="default">默认 180° (实车标定)</option>
                      <option value="0">0° (+X 朝右)</option>
                      <option value="90">+90° (+Y 朝上)</option>
                      <option value="-90">-90° (-Y 朝下)</option>
                    </select>
                  </div>
                </div>

                {/* 12 条走廊边手动封锁矩阵 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px]">
                    <span style={{ color: 'var(--text-muted)' }}>
                      手动勾选初始封锁边（点击自动切至「自定义勾边」模式）
                    </span>
                    <span className="font-mono-num" style={{ color: 'var(--text-muted)' }}>
                      已封 {spec.obstaclePreset === 'custom_edges' ? spec.customBlockedEdges.length : candidate.blockedEdges.length} 条
                    </span>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-1">
                    {TOPO_EDGES.map((e) => {
                      const active =
                        spec.obstaclePreset === 'custom_edges'
                          ? spec.customBlockedEdges.includes(e.id)
                          : candidate.blockedEdges.includes(e.id);
                      return (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => toggleCustomEdge(e.id)}
                          className={`wb-btn text-[10px] !py-1 !px-1.5 font-mono-num justify-center ${
                            active ? 'wb-btn-danger' : ''
                          }`}
                        >
                          {e.id}
                          {e.isNarrow ? '·窄' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 底部实时试算预览条 + 操作按钮 */}
        <div
          className="px-4 py-2.5 border-t flex items-center justify-between gap-2 flex-wrap shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center flex-wrap gap-2 text-[11px] font-mono-num">
            {!metrics.connected ? (
              <span className="wb-badge wb-badge-danger">
                <ShieldAlert className="w-3 h-3" />
                封边导致必达站点断连！
              </span>
            ) : metrics.unsafeSegmentCount > 0 ? (
              <span className="wb-badge wb-badge-warning">
                <AlertTriangle className="w-3 h-3" />
                碰擦 {metrics.unsafeSegmentCount} 段 ({metrics.minClearanceMm.toFixed(0)}mm)
              </span>
            ) : (
              <span className="wb-badge wb-badge-success">
                <CheckCircle2 className="w-3 h-3" />
                0 碰撞 (+{metrics.minClearanceMm.toFixed(0)}mm)
              </span>
            )}
            <span style={{ color: 'var(--text-secondary)' }}>
              {candidate.segments.length}段 · {metrics.totalLengthM.toFixed(2)}m · 纯运动{' '}
              <strong style={{ color: 'var(--accent-text)' }}>{metrics.totalTravelTimeS.toFixed(1)}s</strong>
              {' '}· 总计 {metrics.totalTimeS.toFixed(1)}s
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="wb-btn text-xs !py-1.5 !px-3">
              取消
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => {
                onCreate(spec);
                onClose();
              }}
              className="wb-btn wb-btn-primary text-xs !py-1.5 !px-3.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>创建并切换</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CreateRouteGroupModal;
