import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Circle,
  Download,
  Film,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { downloadTextFile } from '../../core/exporter';
import {
  analyzeMatchBlackbox,
  BlackboxLaneId,
  BlackboxMarker,
  BlackboxSegment,
  BlackboxTone,
  findBlackboxSampleAt,
  matchSessionRecorder,
  parseMatchBlackboxJson,
  useMatchBlackbox,
} from '../../core/sessionRecorder';
import { useAppToast } from '../../contexts/AppToastContext';
import { ModuleManualButton } from '../../components/ModuleManualModal';

const LANE_META: ReadonlyArray<{ id: BlackboxLaneId; label: string }> = [
  { id: 'chassis', label: '底盘 FSM' },
  { id: 'vision', label: '视觉锁定' },
  { id: 'scara', label: 'SCARA 臂' },
];

const TONE_COLOR: Record<BlackboxTone, { bg: string; fg: string; border: string }> = {
  neutral: { bg: '#292524', fg: '#a8a29e', border: '#44403c' },
  info: { bg: '#0284c7', fg: '#f8fafc', border: '#38bdf8' },
  success: { bg: '#15803d', fg: '#f2e8d5', border: '#4ade80' },
  warning: { bg: '#b45309', fg: '#fef3c7', border: '#d4a843' },
  danger: { bg: '#b91c1c', fg: '#fef2f2', border: '#f87171' },
};

const MARKER_COLOR: Record<BlackboxMarker['severity'], string> = {
  info: '#38bdf8',
  warn: '#d4a843',
  fail: '#ef4444',
};

const fmtSec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const mapX = (xm: number) => 6 + (Math.max(0, Math.min(2.4, xm)) / 2.4) * 108;
const mapY = (ym: number) => 114 - (Math.max(0, Math.min(2.4, ym)) / 2.4) * 108;

const MINI_ZONES = [
  { x: 0.65, y: 0.50, w: 0.40, h: 0.45 },
  { x: 1.35, y: 0.50, w: 0.40, h: 0.45 },
  { x: 0.65, y: 1.35, w: 0.40, h: 0.45 },
  { x: 1.35, y: 1.35, w: 0.40, h: 0.45 },
] as const;

type SelectedItem =
  | { kind: 'segment'; item: BlackboxSegment }
  | { kind: 'marker'; item: BlackboxMarker }
  | null;

/**
 * WS-04 左下 8 列 · 整圈赛程 4 泳道时间轴黑匣子复盘面板
 * - 泳道：底盘 FSM / 视觉锁定 / SCARA 臂 / 异常打点（软墙/欠压/NACK/RC接管/阻塞>1.5s）
 * - 支持自动+手动双触发、导出/导入轻量化 JSON、一键载入 54s 示范整圈
 */
export const MatchBlackboxTimelineCard: React.FC = () => {
  const bb = useMatchBlackbox();
  const { pushToast } = useAppToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<SelectedItem>(null);

  const activeFile = bb.activeFile;
  const totalMs = Math.max(activeFile?.durationMs ?? 0, bb.elapsedMs, 1000);

  const analysis = useMemo(() => analyzeMatchBlackbox(activeFile), [activeFile]);

  const segmentsByLane = useMemo(() => {
    const map: Record<BlackboxLaneId, BlackboxSegment[]> = {
      chassis: [],
      vision: [],
      scara: [],
    };
    if (!activeFile) return map;
    for (const s of activeFile.segments) {
      map[s.lane].push(s);
    }
    return map;
  }, [activeFile]);

  const ticks = useMemo(() => {
    const count = 6;
    return Array.from({ length: count + 1 }, (_, i) => (totalMs * i) / count);
  }, [totalMs]);

  const handleToggleRecord = () => {
    if (bb.recording) {
      const file = matchSessionRecorder.stopRecording();
      pushToast(`已封包整圈黑匣子（${fmtSec(file?.durationMs ?? 0)} · ${file?.markers.length ?? 0} 个打点）`, 'success');
    } else {
      setSelected(null);
      matchSessionRecorder.startRecording();
      pushToast('已开始录制整圈黑匣子（200ms 快照 + 异常自动打点）', 'info');
    }
  };

  const handleExport = () => {
    if (!activeFile) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadTextFile(
      `gc2027_blackbox_${stamp}.json`,
      JSON.stringify(activeFile, null, 2),
      'application/json;charset=utf-8'
    );
    pushToast('已导出整圈时间轴黑匣子 JSON', 'success');
  };

  const handleImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      const parsed = parseMatchBlackboxJson(text);
      setSelected(null);
      matchSessionRecorder.importFile(parsed);
      pushToast(`已导入黑匣子「${parsed.label}」(${fmtSec(parsed.durationMs)})`, 'success');
    } catch (err: any) {
      pushToast(`导入失败: ${err?.message ?? err}`, 'error');
    }
  };

  const handleLoadDemo = () => {
    setSelected(null);
    matchSessionRecorder.loadDemo();
    pushToast('已载入 2027 实车 54s 示范黑匣子（可点击色块与异常点排查）', 'info');
  };

  const hasData = Boolean(activeFile && (activeFile.segments.length > 0 || activeFile.markers.length > 0));

  // 迷你场地缩略图当前高亮位姿（优先选中打点时刻，其次选中区间中点，否则末帧）
  const focusSample = useMemo(() => {
    if (!activeFile || activeFile.samples.length === 0) return null;
    if (selected?.kind === 'marker') {
      return findBlackboxSampleAt(activeFile.samples, selected.item.tMs);
    }
    if (selected?.kind === 'segment') {
      return findBlackboxSampleAt(activeFile.samples, (selected.item.startMs + selected.item.endMs) * 0.5);
    }
    return activeFile.samples[activeFile.samples.length - 1];
  }, [activeFile, selected]);

  const trailPolyline = useMemo(() => {
    if (!activeFile || activeFile.samples.length < 2) return '';
    return activeFile.samples
      .map((s) => `${mapX(s.x).toFixed(1)},${mapY(s.y).toFixed(1)}`)
      .join(' ');
  }, [activeFile]);

  return (
    <div
      className="h-full min-h-0 border-[3px] flex flex-col overflow-hidden"
      style={{
        backgroundColor: '#141414',
        borderColor: 'var(--border-strong)',
        boxShadow: '4px 4px 0 var(--border-strong)',
        color: '#f2e8d5',
      }}
    >
      {/* 顶部控制工具栏 */}
      <div
        className="px-2.5 py-1.5 border-b-[2px] flex flex-wrap items-center justify-between gap-1.5 shrink-0"
        style={{ backgroundColor: '#1c1917', borderBottomColor: 'var(--color-poster-red)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Film className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
          <span className="font-display text-[11px] font-black tracking-wide truncate">
            整圈赛程黑匣子
          </span>
          <span
            className="px-1.5 py-px font-mono-num text-[9px] font-black border shrink-0"
            style={{
              backgroundColor: bb.recording ? '#cc0000' : 'transparent',
              borderColor: bb.recording ? '#f2e8d5' : '#57534e',
              color: bb.recording ? '#f2e8d5' : '#d4a843',
            }}
          >
            {bb.recording ? `REC ${fmtSec(bb.elapsedMs)}` : hasData ? fmtSec(activeFile!.durationMs) : 'IDLE'}
          </span>
          <ModuleManualButton manualId="match-blackbox" darkHeader />
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0 text-[9.5px]">
          <label
            className="inline-flex items-center gap-1 px-1.5 py-0.5 border cursor-pointer select-none"
            style={{ borderColor: '#57534e', color: '#e7e5e4' }}
            title="发车进入 RUNNING 自动开录，退出 RUNNING 自动封包"
          >
            <input
              type="checkbox"
              checked={bb.autoTrigger}
              onChange={(e) => matchSessionRecorder.setAutoTrigger(e.target.checked)}
            />
            <span>自动录</span>
          </label>

          <button
            type="button"
            onClick={handleToggleRecord}
            className="px-1.5 py-0.5 border font-black inline-flex items-center gap-1 cursor-pointer"
            style={{
              backgroundColor: bb.recording ? '#cc0000' : '#d4a843',
              borderColor: '#f2e8d5',
              color: bb.recording ? '#f2e8d5' : '#141414',
            }}
          >
            {bb.recording ? <Square className="w-2.5 h-2.5" /> : <Circle className="w-2.5 h-2.5" />}
            <span>{bb.recording ? '停止封包' : '开始录制'}</span>
          </button>

          <button
            type="button"
            onClick={handleLoadDemo}
            className="px-1.5 py-0.5 border font-black inline-flex items-center gap-1 cursor-pointer"
            style={{ borderColor: '#d4a843', color: '#d4a843' }}
            title="载入 54s 高仿真 2027 整圈黑匣子"
          >
            <Sparkles className="w-2.5 h-2.5" />
            <span>示范</span>
          </button>

          <button
            type="button"
            disabled={!hasData}
            onClick={handleExport}
            className="px-1.5 py-0.5 border font-black inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40"
            style={{ borderColor: '#78716c', color: '#f2e8d5' }}
            title="导出轻量化 JSON"
          >
            <Download className="w-2.5 h-2.5" />
            <span>导出</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-1.5 py-0.5 border font-black inline-flex items-center gap-0.5 cursor-pointer"
            style={{ borderColor: '#78716c', color: '#f2e8d5' }}
            title="导入他人分享的黑匣子 JSON"
          >
            <Upload className="w-2.5 h-2.5" />
            <span>导入</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleImportChange(e)}
          />

          <button
            type="button"
            disabled={!hasData && !bb.recording}
            onClick={() => {
              setSelected(null);
              matchSessionRecorder.clear();
            }}
            className="p-0.5 border cursor-pointer disabled:opacity-40"
            style={{ borderColor: '#78716c', color: '#fca5a5' }}
            title="清空黑匣子"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 汇总 KPI 条 */}
      <div
        className="px-2.5 py-1 border-b grid grid-cols-5 gap-1.5 font-mono-num tabular-nums text-[9.5px] shrink-0"
        style={{ backgroundColor: '#18181b', borderBottomColor: '#292524' }}
      >
        <div>
          <span className="font-sans text-[8.5px] text-stone-400">底盘运行 </span>
          <span className="font-black text-sky-400">{fmtSec(analysis.chassisActiveMs)}</span>
        </div>
        <div>
          <span className="font-sans text-[8.5px] text-stone-400">视觉锁定 </span>
          <span className="font-black text-emerald-400">{fmtSec(analysis.visionLockMs)}</span>
        </div>
        <div>
          <span className="font-sans text-[8.5px] text-stone-400">SCARA作业 </span>
          <span className="font-black text-amber-300">{fmtSec(analysis.scaraActiveMs)}</span>
        </div>
        <div>
          <span className="font-sans text-[8.5px] text-stone-400">最低电压 </span>
          <span
            className="font-black"
            style={{ color: analysis.minBattV !== null && analysis.minBattV < 21.6 ? '#f87171' : '#f2e8d5' }}
          >
            {analysis.minBattV !== null ? `${analysis.minBattV.toFixed(1)}V` : '--'}
          </span>
        </div>
        <div className="text-right">
          <span className="font-sans text-[8.5px] text-stone-400">异常 </span>
          <span className="font-black text-red-400">{analysis.failMarkerCount}红</span>
          <span className="text-stone-500"> / </span>
          <span className="font-black text-amber-400">{analysis.warnMarkerCount}黄</span>
        </div>
      </div>

      {/* 主体 4 泳道甘特时间轴 */}
      <div className="flex-1 min-h-0 px-2.5 py-2 flex flex-col justify-between gap-1.5 overflow-y-auto">
        {!hasData ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center">
            <div className="text-xs font-black text-stone-300">暂无整圈黑匣子时间轴</div>
            <div className="text-[10px] text-stone-400">
              连接 H7 发车进入 RUNNING 将自动录制；未连车可先点击下方「载入示范整圈」体验
            </div>
            <button
              type="button"
              onClick={handleLoadDemo}
              className="px-3 py-1 border-2 font-black text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: '#d4a843',
                borderColor: '#f2e8d5',
                color: '#141414',
              }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>载入 54s 示范整圈黑匣子</span>
            </button>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex items-center gap-2.5 overflow-hidden">
            {/* 左：4 泳道甘特时间轴 */}
            <div className="flex-1 min-w-0 space-y-1.5">
              {/* 时间标尺 */}
              <div className="flex items-center gap-2 text-[8.5px] font-mono-num text-stone-400">
                <div className="w-[62px] shrink-0 text-right">时间轴</div>
                <div className="flex-1 flex justify-between">
                  {ticks.map((t, i) => (
                    <span key={i}>{fmtSec(t)}</span>
                  ))}
                </div>
              </div>

              {/* 3 条状态泳道 */}
              {LANE_META.map((lane) => (
                <div key={lane.id} className="flex items-center gap-2">
                  <div className="w-[62px] shrink-0 text-right text-[9.5px] font-black text-stone-200">
                    {lane.label}
                  </div>
                  <div
                    className="flex-1 relative h-7 border overflow-hidden"
                    style={{ backgroundColor: '#1f1d1b', borderColor: '#3f3b37' }}
                  >
                    {segmentsByLane[lane.id].map((seg) => {
                      const leftPct = Math.max(0, Math.min(100, (seg.startMs / totalMs) * 100));
                      const rawW = ((seg.endMs - seg.startMs) / totalMs) * 100;
                      const widthPct = Math.max(1.2, Math.min(100 - leftPct, rawW));
                      const style = TONE_COLOR[seg.tone];
                      const isSel = selected?.kind === 'segment' && selected.item.id === seg.id;
                      return (
                        <button
                          key={seg.id}
                          type="button"
                          onClick={() => setSelected({ kind: 'segment', item: seg })}
                          className="absolute top-0.5 bottom-0.5 px-1 text-[8.5px] font-bold truncate text-left cursor-pointer border"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: style.bg,
                            color: style.fg,
                            borderColor: isSel ? '#f2e8d5' : style.border,
                            zIndex: isSel ? 5 : 1,
                            boxShadow: isSel ? '0 0 0 1px #d4a843' : undefined,
                          }}
                          title={`${seg.label} (${fmtSec(seg.startMs)} → ${fmtSec(seg.endMs)})`}
                        >
                          {widthPct >= 7 ? seg.label : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* 第 4 泳道：异常与里程碑打点 */}
              <div className="flex items-center gap-2">
                <div className="w-[62px] shrink-0 text-right text-[9.5px] font-black text-red-400">
                  异常打点
                </div>
                <div
                  className="flex-1 relative h-6 border flex items-center"
                  style={{ backgroundColor: '#1a1715', borderColor: '#3f3b37' }}
                >
                  <div className="absolute left-0 right-0 h-px bg-stone-600" />
                  {activeFile!.markers.map((mk) => {
                    const leftPct = Math.max(1.5, Math.min(98.5, (mk.tMs / totalMs) * 100));
                    const isSel = selected?.kind === 'marker' && selected.item.id === mk.id;
                    const c = MARKER_COLOR[mk.severity];
                    return (
                      <button
                        key={mk.id}
                        type="button"
                        onClick={() => setSelected({ kind: 'marker', item: mk })}
                        className="absolute -translate-x-1/2 w-3.5 h-3.5 border-[1.5px] cursor-pointer flex items-center justify-center"
                        style={{
                          left: `${leftPct}%`,
                          backgroundColor: c,
                          borderColor: isSel ? '#ffffff' : '#141414',
                          transform: isSel ? 'translateX(-50%) scale(1.25)' : 'translateX(-50%)',
                          zIndex: isSel ? 10 : 2,
                        }}
                        title={`[${fmtSec(mk.tMs)}] ${mk.label}: ${mk.detail}`}
                      >
                        {mk.severity === 'fail' && <AlertTriangle className="w-2.5 h-2.5 text-[#141414]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 右：2.4×2.4m 迷你场地定位预览雷达 */}
            <div
              className="w-[132px] shrink-0 border-2 p-1 flex flex-col items-center gap-1"
              style={{ backgroundColor: '#1a1715', borderColor: '#3f3b37' }}
            >
              <svg viewBox="0 0 120 120" className="w-full h-auto block border" style={{ backgroundColor: '#101010', borderColor: '#57534e' }}>
                <rect x="6" y="6" width="108" height="108" fill="none" stroke="#57534e" strokeWidth="1" />
                {MINI_ZONES.map((z, i) => (
                  <rect
                    key={i}
                    x={mapX(z.x)}
                    y={mapY(z.y + z.h)}
                    width={(z.w / 2.4) * 108}
                    height={(z.h / 2.4) * 108}
                    fill="rgba(242,232,213,0.08)"
                    stroke="#57534e"
                    strokeWidth="0.7"
                  />
                ))}
                {/* 工位参考微点：P1 / P2 / QR / 原料F / 暂存B */}
                <circle cx={mapX(2.14)} cy={mapY(0.18)} r="2" fill="#d4a843" />
                <circle cx={mapX(0.26)} cy={mapY(0.18)} r="2" fill="#78716c" />
                <circle cx={mapX(1.20)} cy={mapY(0.25)} r="2" fill="#38bdf8" />
                <circle cx={mapX(2.14)} cy={mapY(1.16)} r="2" fill="#4ade80" />
                <circle cx={mapX(1.20)} cy={mapY(1.965)} r="2" fill="#f87171" />

                {/* 整圈轨迹 */}
                {trailPolyline && (
                  <polyline
                    points={trailPolyline}
                    fill="none"
                    stroke="#78716c"
                    strokeWidth="1.2"
                    strokeDasharray="2 2"
                  />
                )}

                {/* 异常打点投影 */}
                {activeFile!.markers
                  .filter((mk) => mk.severity !== 'info')
                  .map((mk) => {
                    const pt = findBlackboxSampleAt(activeFile!.samples, mk.tMs);
                    if (!pt) return null;
                    const isSel = selected?.kind === 'marker' && selected.item.id === mk.id;
                    return (
                      <circle
                        key={`mp-${mk.id}`}
                        cx={mapX(pt.x)}
                        cy={mapY(pt.y)}
                        r={isSel ? 4.2 : 3}
                        fill={MARKER_COLOR[mk.severity]}
                        stroke={isSel ? '#ffffff' : '#141414'}
                        strokeWidth="1"
                        className="cursor-pointer"
                        onClick={() => setSelected({ kind: 'marker', item: mk })}
                      />
                    );
                  })}

                {/* 当前选中时刻车体三角箭头 */}
                {focusSample && (() => {
                  const cx = mapX(focusSample.x);
                  const cy = mapY(focusSample.y);
                  const svgRot = -focusSample.yawDeg;
                  return (
                    <g transform={`translate(${cx.toFixed(1)},${cy.toFixed(1)}) rotate(${svgRot.toFixed(1)})`}>
                      <polygon
                        points="5.5,0 -3.5,-3.2 -2,0 -3.5,3.2"
                        fill="#ffd166"
                        stroke="#141414"
                        strokeWidth="0.9"
                      />
                    </g>
                  );
                })()}
              </svg>
              <div className="w-full text-center font-mono-num text-[8.5px] font-bold text-amber-300 truncate">
                {focusSample
                  ? `(${focusSample.x.toFixed(2)},${focusSample.y.toFixed(2)}) · ${Math.round(focusSample.yawDeg)}°`
                  : '暂无位姿帧'}
              </div>
            </div>
          </div>
        )}

        {/* 底部选中详情 / 自动结论条 */}
        <div
          className="px-2.5 py-1.5 border text-[10px] flex items-center justify-between gap-2 shrink-0"
          style={{
            backgroundColor: '#1c1917',
            borderColor:
              selected?.kind === 'marker' && selected.item.severity === 'fail'
                ? '#ef4444'
                : '#44403c',
          }}
        >
          {selected?.kind === 'segment' ? (
            <div className="min-w-0">
              <span className="font-mono-num font-black text-amber-300 mr-1.5">
                [{fmtSec(selected.item.startMs)} → {fmtSec(selected.item.endMs)} ·{' '}
                {fmtSec(Math.max(0, selected.item.endMs - selected.item.startMs))}]
              </span>
              <span className="font-black text-[#f2e8d5] mr-1.5">{selected.item.label}</span>
              <span className="text-stone-400">{selected.item.detail || '点击其他色块或打点继续检查'}</span>
            </div>
          ) : selected?.kind === 'marker' ? (
            <div className="min-w-0">
              <span
                className="font-mono-num font-black mr-1.5"
                style={{ color: MARKER_COLOR[selected.item.severity] }}
              >
                [{fmtSec(selected.item.tMs)}] {selected.item.label}
              </span>
              <span className="text-stone-200">{selected.item.detail}</span>
            </div>
          ) : (
            <div className="truncate text-stone-300">
              <span className="font-black text-amber-300 mr-1.5">结论:</span>
              {analysis.verdict}
            </div>
          )}
          <span className="font-mono-num text-[9px] text-stone-500 shrink-0">
            {activeFile ? `${activeFile.samples.length}帧` : ''}
          </span>
        </div>
      </div>
    </div>
  );
};
