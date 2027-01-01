import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CalibModelKey,
  generateCalibrationExportCode,
  HandEyeFitResult,
  HandEyePoint,
  RingErrorInput,
  ThreeRingAnalysisResult,
} from '../../core/scaraCalibration';
import { updateVisionMapper } from '../../core/visionClient';
import { useScaraState, useVisionSnapshot } from '../../core/telemetryStore';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { downloadTextFile } from '../../core/exporter';

interface ScaraCalibPanelProps {
  subMode: 'rings' | 'handeye';
  onChangeSubMode: (mode: 'rings' | 'handeye') => void;
  ringErrors: RingErrorInput[];
  onChangeRingError: (idx: 0 | 1 | 2, ex: number, ey: number) => void;
  onResetRingErrors: () => void;
  applyModelPref: 'auto' | CalibModelKey;
  onChangeApplyModelPref: (pref: 'auto' | CalibModelKey) => void;
  ringAnalysis: ThreeRingAnalysisResult;
  heightMode: 'high' | 'low';
  onChangeHeightMode: (mode: 'high' | 'low') => void;
  handEyeHighPoints: HandEyePoint[];
  handEyeLowPoints: HandEyePoint[];
  onUpdateHandEyePoints: (mode: 'high' | 'low', next: HandEyePoint[]) => void;
  highFit: HandEyeFitResult;
  lowFit: HandEyeFitResult;
  onImportArchive: (data: {
    ringErrors?: RingErrorInput[];
    highPoints?: HandEyePoint[];
    lowPoints?: HandEyePoint[];
  }) => void;
}

/**
 * 右侧「标定归因」控制栏（融合 Tools/scara_calibrator 核心能力并升级为在线闭环版）
 */
export const ScaraCalibPanel: React.FC<ScaraCalibPanelProps> = ({
  subMode,
  onChangeSubMode,
  ringErrors,
  onChangeRingError,
  onResetRingErrors,
  applyModelPref,
  onChangeApplyModelPref,
  ringAnalysis,
  heightMode,
  onChangeHeightMode,
  handEyeHighPoints,
  handEyeLowPoints,
  onUpdateHandEyePoints,
  highFit,
  lowFit,
  onImportArchive,
}) => {
  const { serial, visionUrl } = useComm();
  const { pushToast } = useAppToast();
  const scara = useScaraState();
  const visionSnap = useVisionSnapshot();

  const [exportTab, setExportTab] = useState<'python' | 'yaml' | 'c'>('c');
  const [confirmZoff, setConfirmZoff] = useState(false);
  const [pushingMapper, setPushingMapper] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const activePoints = heightMode === 'high' ? handEyeHighPoints : handEyeLowPoints;
  const activeFit = heightMode === 'high' ? highFit : lowFit;
  const canMotion = serial.isConnected && !serial.isRcOverride;

  const exportCode = useMemo(
    () =>
      generateCalibrationExportCode(exportTab, {
        activeSubMode: subMode,
        ringAnalysis,
        highFit,
        lowFit,
        curMmPx: 0.28,
      }),
    [exportTab, subMode, ringAnalysis, highFit, lowFit]
  );

  const handleCaptureCurrentPoint = () => {
    if (!serial.isConnected || !scara) {
      pushToast('未收到实机 SCARA_STATE，请先连接 H7（或启动虚拟车）', 'warning');
      return;
    }
    const target = visionSnap.online ? visionSnap.health?.target : undefined;
    if (
      !target?.found ||
      target.u === undefined ||
      target.v === undefined ||
      target.u === null ||
      target.v === null
    ) {
      pushToast('树莓派视觉尚未锁定目标 (u, v)，请先让目标入镜后再采点', 'warning');
      return;
    }
    const nextId = activePoints.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    const pt: HandEyePoint = {
      id: nextId,
      u: Number(target.u.toFixed(1)),
      v: Number(target.v.toFixed(1)),
      x: Number(scara.xMm.toFixed(2)),
      y: Number(scara.yMm.toFixed(2)),
    };
    onUpdateHandEyePoints(heightMode, [...activePoints, pt]);
    pushToast(`已采集 ${heightMode.toUpperCase()} 点 #${activePoints.length + 1}: px(${pt.u},${pt.v}) → (${pt.x},${pt.y})mm`, 'success');
  };

  const handleAddBlankPoint = () => {
    const nextId = activePoints.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    onUpdateHandEyePoints(heightMode, [
      ...activePoints,
      { id: nextId, u: 320, v: 240, x: 0, y: 245 },
    ]);
  };

  const handlePatchPoint = (id: number, key: 'u' | 'v' | 'x' | 'y', val: number) => {
    onUpdateHandEyePoints(
      heightMode,
      activePoints.map((p) => (p.id === id ? { ...p, [key]: Number.isFinite(val) ? val : 0 } : p))
    );
  };

  const handleApplyZoff = async () => {
    setConfirmZoff(false);
    if (!ringAnalysis.motor.valid) return;
    const ok = await serial.sendScaraCtrl({
      action: 'set_zoff',
      lDeg: ringAnalysis.suggestedZoffLDeg,
      rDeg: ringAnalysis.suggestedZoffRDeg,
    });
    if (ok) {
      pushToast(
        `已无扰下发新零偏 ZOFF: L=${ringAnalysis.suggestedZoffLDeg.toFixed(2)}° / R=${ringAnalysis.suggestedZoffRDeg.toFixed(2)}°`,
        'success'
      );
    }
  };

  const handlePushMapperToVision = async () => {
    if (!visionUrl || (!highFit.valid && !lowFit.valid)) {
      pushToast('至少完成一组高度 (≥3点) 有效拟合后才可热推', 'warning');
      return;
    }
    setPushingMapper(true);
    try {
      const patch: Parameters<typeof updateVisionMapper>[1] = { height_mode: heightMode };
      if (highFit.valid) {
        patch.high = {
          mm_per_px: highFit.mm_per_px,
          cam_offset_x_mm: highFit.cam_offset_x_mm,
          cam_offset_y_mm: highFit.cam_offset_y_mm,
          cam_rot_deg: highFit.cam_rot_deg,
          image_cx: 320,
          image_cy: 240,
          flip_y: true,
        };
      }
      if (lowFit.valid) {
        patch.low = {
          mm_per_px: lowFit.mm_per_px,
          cam_offset_x_mm: lowFit.cam_offset_x_mm,
          cam_offset_y_mm: lowFit.cam_offset_y_mm,
          cam_rot_deg: lowFit.cam_rot_deg,
          image_cx: 320,
          image_cy: 240,
          flip_y: true,
        };
      }
      await updateVisionMapper(visionUrl, patch);
      pushToast('已热推手眼外参至树莓派 DualHeightMapper 并保存落盘！', 'success');
    } catch (err) {
      pushToast(`热推外参失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setPushingMapper(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      schema: 'gc2027-scara-calib-v1',
      savedAt: new Date().toISOString(),
      ringErrors,
      highPoints: handEyeHighPoints,
      lowPoints: handEyeLowPoints,
    };
    downloadTextFile('scara_calib_archive.json', JSON.stringify(payload, null, 2));
    pushToast('已导出 scara_calib_archive.json', 'success');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? '{}'));
        onImportArchive({
          ringErrors: Array.isArray(parsed.ringErrors) ? parsed.ringErrors : undefined,
          highPoints: Array.isArray(parsed.highPoints) ? parsed.highPoints : undefined,
          lowPoints: Array.isArray(parsed.lowPoints) ? parsed.lowPoints : undefined,
        });
        pushToast('已导入标定档案', 'success');
      } catch {
        pushToast('标定档案 JSON 解析失败', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(exportCode);
      pushToast(`已复制 ${exportTab.toUpperCase()} 标定代码`, 'success');
    } catch {
      pushToast('剪贴板不可用，请手动选中复制', 'warning');
    }
  };

  const curZoffL = scara?.zoffL ?? 90;
  const curZoffR = scara?.zoffR ?? 90;
  const maxBarRms = Math.max(
    1.0,
    ringAnalysis.rigid.rms,
    ringAnalysis.sim.rms,
    ringAnalysis.motor.valid ? ringAnalysis.motor.rms : 0
  );

  return (
    <div className="space-y-2 text-[10px]">
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportJson} />

      {/* 顶栏子模式切换 + 档案导入/导出 */}
      <div className="flex items-center gap-1">
        <div className="wb-segmented grid grid-cols-2 flex-1 !shadow-none !border-2">
          <button
            type="button"
            onClick={() => onChangeSubMode('rings')}
            className={`wb-seg-btn !py-1 !px-1.5 text-[9.5px] ${subMode === 'rings' ? 'active' : ''}`}
          >
            01 三环归因
          </button>
          <button
            type="button"
            onClick={() => onChangeSubMode('handeye')}
            className={`wb-seg-btn !py-1 !px-1.5 text-[9.5px] ${subMode === 'handeye' ? 'active' : ''}`}
          >
            02 多点手眼
          </button>
        </div>
        <button type="button" onClick={() => fileRef.current?.click()} className="wb-btn !p-1" title="导入标定档案 JSON">
          <Upload className="w-3 h-3" />
        </button>
        <button type="button" onClick={handleExportJson} className="wb-btn !p-1" title="导出标定档案 JSON">
          <Download className="w-3 h-3" />
        </button>
      </div>

      {subMode === 'rings' ? (
        <>
          {/* ① 实测三环偏差微调 */}
          <div className="p-2 border-2 space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}>
            <div className="flex items-center justify-between">
              <span className="font-bold">三环实测偏差 (ex, ey mm)</span>
              <button type="button" onClick={onResetRingErrors} className="wb-btn !py-0.5 !px-1.5 text-[9px]">
                <RotateCcw className="w-2.5 h-2.5" />
                <span>清零</span>
              </button>
            </div>
            <div className="space-y-1 font-mono-num">
              {([0, 1, 2] as const).map((idx) => (
                <div key={idx} className="grid grid-cols-12 items-center gap-1">
                  <span className="col-span-3 font-sans font-bold text-[9.5px] truncate">
                    {ringAnalysis.nominal[idx].label}
                  </span>
                  <input
                    type="number"
                    step={0.1}
                    value={ringErrors[idx]?.ex ?? 0}
                    onChange={(e) => onChangeRingError(idx, Number(e.target.value) || 0, ringErrors[idx]?.ey ?? 0)}
                    className="wb-input col-span-3 !py-0.5 !px-1 text-[9.5px] text-center"
                    title="X 偏差 (mm)"
                  />
                  <input
                    type="number"
                    step={0.1}
                    value={ringErrors[idx]?.ey ?? 0}
                    onChange={(e) => onChangeRingError(idx, ringErrors[idx]?.ex ?? 0, Number(e.target.value) || 0)}
                    className="wb-input col-span-3 !py-0.5 !px-1 text-[9.5px] text-center"
                    title="Y 偏差 (mm)"
                  />
                  <span
                    className="col-span-3 text-right text-[9px] font-black"
                    style={{ color: ringAnalysis.rawScores[idx].color }}
                  >
                    {ringAnalysis.rawScores[idx].label} {ringAnalysis.rawScores[idx].score}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* ② 归因结论 + 双模型残差对比 + 45分前后 */}
          <div
            className="p-2 border-2 space-y-1.5"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: ringAnalysis.verdict.severity === 'err' ? 'var(--danger)' : 'var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-black text-[10px] truncate">{ringAnalysis.verdict.title}</span>
              <span className="font-mono-num text-[9.5px] font-black shrink-0" style={{ color: 'var(--success)' }}>
                {ringAnalysis.rawTotalScore} → {ringAnalysis.compTotalScore}/45
              </span>
            </div>
            <p className="text-[9.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
              {ringAnalysis.verdict.desc}
            </p>

            {/* 模型偏好切换 + RMS 横向对比条 */}
            <div className="space-y-1 pt-1 border-t font-mono-num tabular-nums" style={{ borderColor: 'var(--border-subtle)' }}>
              {(
                [
                  { key: 'rigid', label: 'A1 刚体', rms: ringAnalysis.rigid.rms, color: '#38bdf8' },
                  { key: 'sim', label: 'A2 相似', rms: ringAnalysis.sim.rms, color: '#d4a843' },
                  { key: 'motor', label: 'B 电机零点', rms: ringAnalysis.motor.valid ? ringAnalysis.motor.rms : 99, color: '#ff4d4f' },
                ] as const
              ).map((m) => {
                const active = ringAnalysis.activeModelKey === m.key;
                const pct = Math.min(100, (m.rms / maxBarRms) * 100);
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onChangeApplyModelPref(applyModelPref === m.key ? 'auto' : m.key)}
                    className="w-full text-left space-y-0.5 cursor-pointer"
                    title="点击锁定对比模型（再点恢复自动推荐）"
                  >
                    <div className="flex justify-between text-[9px]">
                      <span className={active ? 'font-black underline' : ''}>
                        {active ? '▶ ' : ''}{m.label}
                      </span>
                      <span>{m.rms < 90 ? `${m.rms.toFixed(2)} mm` : 'N/A'}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden" style={{ backgroundColor: 'var(--bg-surface)' }}>
                      <div className="h-full" style={{ width: `${pct}%`, backgroundColor: m.color }} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 一键应用电机零偏 SET_ZOFF（内联二次确认） */}
            {ringAnalysis.motor.valid && (
              <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-[9px] font-mono-num tabular-nums flex justify-between">
                  <span style={{ color: 'var(--text-muted)' }}>当前 ZOFF: {curZoffL.toFixed(1)}° / {curZoffR.toFixed(1)}°</span>
                  <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                    → {ringAnalysis.suggestedZoffLDeg.toFixed(2)}° / {ringAnalysis.suggestedZoffRDeg.toFixed(2)}°
                  </span>
                </div>
                {!confirmZoff ? (
                  <button
                    type="button"
                    disabled={!canMotion}
                    onClick={() => setConfirmZoff(true)}
                    className="wb-btn wb-btn-primary w-full !py-1 text-[9.5px] justify-center"
                    title="无扰平移软件零偏 ZOFF（需已连接 H7 且非遥控接管态）"
                  >
                    <Send className="w-3 h-3" />
                    <span>一键应用电机零偏 (set_zoff)</span>
                  </button>
                ) : (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={!canMotion}
                      onClick={() => void handleApplyZoff()}
                      className="wb-btn wb-btn-primary flex-1 !py-0.5 text-[9.5px] justify-center"
                    >
                      确认写入 ZOFF
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmZoff(false)}
                      className="wb-btn flex-1 !py-0.5 text-[9.5px] justify-center"
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* ① 多点手眼采点与点表 */}
          <div className="p-2 border-2 space-y-1.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}>
            <div className="flex items-center justify-between gap-1">
              <div className="wb-segmented !shadow-none !border">
                <button
                  type="button"
                  onClick={() => onChangeHeightMode('high')}
                  className={`wb-seg-btn !py-0.5 !px-1.5 text-[9px] ${heightMode === 'high' ? 'active' : ''}`}
                >
                  HIGH 转盘
                </button>
                <button
                  type="button"
                  onClick={() => onChangeHeightMode('low')}
                  className={`wb-seg-btn !py-0.5 !px-1.5 text-[9px] ${heightMode === 'low' ? 'active' : ''}`}
                >
                  LOW 三环
                </button>
              </div>
              <span className="font-mono-num text-[9px]" style={{ color: 'var(--text-muted)' }}>
                {activeFit.valid ? `RMS ${activeFit.rms.toFixed(3)}mm` : `${activePoints.length}/3 点`}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={handleCaptureCurrentPoint}
                className="wb-btn wb-btn-cyan col-span-2 !py-1 text-[9.5px] justify-center"
                title="自动抓取当前在线 SCARA_STATE (x,y) 与树莓派视觉 target (u,v)"
              >
                <Plus className="w-3 h-3" />
                <span>采当前实机点</span>
              </button>
              <button
                type="button"
                onClick={handleAddBlankPoint}
                className="wb-btn !py-1 text-[9.5px] justify-center"
                title="手动新增一行标定点"
              >
                手添行
              </button>
            </div>

            <div className="max-h-[140px] overflow-y-auto space-y-1 font-mono-num">
              <div className="grid grid-cols-12 gap-1 text-[8.5px] text-center" style={{ color: 'var(--text-muted)' }}>
                <span className="col-span-1">#</span>
                <span className="col-span-2">u</span>
                <span className="col-span-2">v</span>
                <span className="col-span-3">X mm</span>
                <span className="col-span-3">Y mm</span>
                <span className="col-span-1" />
              </div>
              {activePoints.map((pt, idx) => (
                <div key={pt.id} className="grid grid-cols-12 gap-0.5 items-center">
                  <span className="col-span-1 text-[8.5px] text-center font-bold">{idx + 1}</span>
                  <input type="number" value={pt.u} onChange={(e) => handlePatchPoint(pt.id, 'u', Number(e.target.value))} className="wb-input col-span-2 !py-0.5 !px-0.5 text-[9px] text-center" />
                  <input type="number" value={pt.v} onChange={(e) => handlePatchPoint(pt.id, 'v', Number(e.target.value))} className="wb-input col-span-2 !py-0.5 !px-0.5 text-[9px] text-center" />
                  <input type="number" value={pt.x} onChange={(e) => handlePatchPoint(pt.id, 'x', Number(e.target.value))} className="wb-input col-span-3 !py-0.5 !px-0.5 text-[9px] text-center" />
                  <input type="number" value={pt.y} onChange={(e) => handlePatchPoint(pt.id, 'y', Number(e.target.value))} className="wb-input col-span-3 !py-0.5 !px-0.5 text-[9px] text-center" />
                  <button
                    type="button"
                    onClick={() => onUpdateHandEyePoints(heightMode, activePoints.filter((p) => p.id !== pt.id))}
                    className="col-span-1 flex items-center justify-center cursor-pointer opacity-70 hover:opacity-100"
                    title="删除此点"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>

            {activeFit.valid ? (
              <div className="p-1.5 border font-mono-num tabular-nums text-[9.5px] grid grid-cols-2 gap-x-2 gap-y-0.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <span>mm/px: <strong>{activeFit.mm_per_px.toFixed(5)}</strong></span>
                <span>rot: <strong>{activeFit.cam_rot_deg.toFixed(2)}°</strong></span>
                <span>offX: <strong>{activeFit.cam_offset_x_mm.toFixed(2)}</strong></span>
                <span>offY: <strong>{activeFit.cam_offset_y_mm.toFixed(2)}</strong></span>
              </div>
            ) : (
              <div className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
                {activeFit.error || '至少需要 3 组不共线标定点'}
              </div>
            )}

            <button
              type="button"
              disabled={pushingMapper || (!highFit.valid && !lowFit.valid)}
              onClick={() => void handlePushMapperToVision()}
              className="wb-btn wb-btn-primary w-full !py-1 text-[9.5px] justify-center"
              title="POST /api/vision/mapper 热更新树莓派 DualHeightMapper 并保存落盘"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>{pushingMapper ? '热推中…' : '一键热推至树莓派视觉'}</span>
            </button>
          </div>
        </>
      )}

      {/* ③ 通用三格式代码导出 */}
      <div className="p-2 border-2 space-y-1" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}>
        <div className="flex items-center justify-between gap-1">
          <div className="wb-segmented !shadow-none !border">
            {(['c', 'python', 'yaml'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setExportTab(t)}
                className={`wb-seg-btn !py-0.5 !px-1.5 text-[9px] uppercase ${exportTab === t ? 'active' : ''}`}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void handleCopyCode()} className="wb-btn !py-0.5 !px-1.5 text-[9px]">
            <Copy className="w-2.5 h-2.5" />
            <span>复制</span>
          </button>
        </div>
        <pre
          className="p-1.5 border text-[8.5px] leading-relaxed font-mono-num overflow-x-auto max-h-[118px]"
          style={{ backgroundColor: '#141414', color: '#f2e8d5', borderColor: 'var(--border-strong)' }}
        >
          {exportCode}
        </pre>
      </div>
    </div>
  );
};

export default ScaraCalibPanel;
