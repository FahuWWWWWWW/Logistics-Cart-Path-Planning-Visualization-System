import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CalibModelKey,
  computeEyeInHandOffset,
  DEFAULT_HANDEYE_SAMPLE_HIGH,
  DEFAULT_HANDEYE_SAMPLE_LOW,
  generateCalibrationExportCode,
  HandEyeFitResult,
  HandEyePoint,
  makeDemoRingErrors,
  RingErrorInput,
  ThreeRingAnalysisResult,
} from '../../core/scaraCalibration';
import { fetchVisionHealth, updateVisionMapper } from '../../core/visionClient';
import { telemetryStore, useScaraState, useVisionSnapshot } from '../../core/telemetryStore';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { downloadTextFile } from '../../core/exporter';

export interface CalibRingGeometryCfg {
  ringYMm: number;
  pitchMm: number;
  curMmPx: number;
}

export interface CalibHandEyeCfg {
  imageCx: number;
  imageCy: number;
  endYawDeg: number;
  flipY: boolean;
  refTargetX: number;
  refTargetY: number;
}

interface ScaraCalibPanelProps {
  subMode: 'rings' | 'handeye';
  onChangeSubMode: (mode: 'rings' | 'handeye') => void;
  selectedRingIdx: 0 | 1 | 2;
  onSelectRingIdx: (idx: 0 | 1 | 2) => void;
  calibCfg: CalibRingGeometryCfg;
  onChangeCalibCfg: (patch: Partial<CalibRingGeometryCfg>) => void;
  ringErrors: RingErrorInput[];
  onSetRingErrors: (next: RingErrorInput[]) => void;
  onChangeRingError: (idx: 0 | 1 | 2, ex: number, ey: number) => void;
  applyModelPref: 'auto' | CalibModelKey;
  onChangeApplyModelPref: (pref: 'auto' | CalibModelKey) => void;
  ringAnalysis: ThreeRingAnalysisResult;
  heightMode: 'high' | 'low';
  onChangeHeightMode: (mode: 'high' | 'low') => void;
  handEyeCfg: CalibHandEyeCfg;
  onChangeHandEyeCfg: (mode: 'high' | 'low', patch: Partial<CalibHandEyeCfg>) => void;
  handEyeHighPoints: HandEyePoint[];
  handEyeLowPoints: HandEyePoint[];
  onUpdateHandEyePoints: (mode: 'high' | 'low', next: HandEyePoint[]) => void;
  highFit: HandEyeFitResult;
  lowFit: HandEyeFitResult;
  handEyeModelMode: 'similarity' | 'homography';
  onChangeHandEyeModelMode: (mode: 'similarity' | 'homography') => void;
  onImportArchive: (data: {
    ringErrors?: RingErrorInput[];
    highPoints?: HandEyePoint[];
    lowPoints?: HandEyePoint[];
    calibCfg?: Partial<CalibRingGeometryCfg>;
  }) => void;
}

const AUTO_MATRIX_LOW: ReadonlyArray<{ x: number; y: number; tag: string }> = [
  { x: 0, y: 175, tag: '近中' },
  { x: -120, y: 245, tag: '左中' },
  { x: 0, y: 245, tag: '正中' },
  { x: 120, y: 245, tag: '右中' },
  { x: 0, y: 320, tag: '远中' },
];

const AUTO_MATRIX_HIGH: ReadonlyArray<{ x: number; y: number; tag: string }> = [
  { x: 0, y: 185, tag: '近中' },
  { x: -85, y: 255, tag: '左中' },
  { x: 0, y: 278, tag: '盘心' },
  { x: 85, y: 255, tag: '右中' },
  { x: 0, y: 335, tag: '远中' },
];

const CARD_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--bg-elevated)',
  borderColor: 'var(--border-strong)',
  boxShadow: '2px 2px 0 var(--border-strong)',
};

/**
 * 右侧「标定归因」控制栏（统一构成主义视觉 + 3×3 透视切换 + 坏点剔除 + 一键 5 点全自动采点）
 */
export const ScaraCalibPanel: React.FC<ScaraCalibPanelProps> = ({
  subMode,
  onChangeSubMode,
  selectedRingIdx,
  onSelectRingIdx,
  calibCfg,
  onChangeCalibCfg,
  ringErrors,
  onSetRingErrors,
  onChangeRingError,
  applyModelPref,
  onChangeApplyModelPref,
  ringAnalysis,
  heightMode,
  onChangeHeightMode,
  handEyeCfg,
  onChangeHandEyeCfg,
  handEyeHighPoints,
  handEyeLowPoints,
  onUpdateHandEyePoints,
  highFit,
  lowFit,
  handEyeModelMode,
  onChangeHandEyeModelMode,
  onImportArchive,
}) => {
  const { serial, visionUrl } = useComm();
  const { pushToast } = useAppToast();
  const scara = useScaraState();
  const visionSnap = useVisionSnapshot();

  const [exportTab, setExportTab] = useState<'python' | 'yaml' | 'c'>('c');
  const [confirmZoff, setConfirmZoff] = useState(false);
  const [pushingMapper, setPushingMapper] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoProgress, setAutoProgress] = useState('');
  const autoAbortRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      autoAbortRef.current = true;
    };
  }, []);

  const activePoints = heightMode === 'high' ? handEyeHighPoints : handEyeLowPoints;
  const activeFit = heightMode === 'high' ? highFit : lowFit;
  const canMotion = serial.isConnected && !serial.isRcOverride;
  const useHomography = handEyeModelMode === 'homography' && activeFit.homography.valid;
  const activeResiduals = useHomography ? activeFit.homography.residuals : activeFit.residuals;
  const activeRms = useHomography ? activeFit.homography.rms : activeFit.rms;
  const outlierSet = useMemo(() => new Set(activeFit.outlierIndices), [activeFit.outlierIndices]);

  const exportCode = useMemo(
    () =>
      generateCalibrationExportCode(exportTab, {
        activeSubMode: subMode,
        ringAnalysis,
        highFit,
        lowFit,
        imageCx: handEyeCfg.imageCx,
        imageCy: handEyeCfg.imageCy,
        flipY: handEyeCfg.flipY,
        endYawDeg: handEyeCfg.endYawDeg,
        curMmPx: calibCfg.curMmPx,
        pitchMm: calibCfg.pitchMm,
        ringYMm: calibCfg.ringYMm,
        useHomography: handEyeModelMode === 'homography',
      }),
    [exportTab, subMode, ringAnalysis, highFit, lowFit, handEyeCfg, calibCfg, handEyeModelMode]
  );

  const handleCaptureCurrentPoint = () => {
    if (!serial.isConnected || !scara) {
      pushToast('未收到实机 SCARA_STATE，请先连接 H7（或启动虚拟车）', 'warning');
      return;
    }
    const target = visionSnap.online ? visionSnap.health?.target : undefined;
    if (!target?.found || target.u == null || target.v == null) {
      pushToast('树莓派视觉尚未锁定目标 (u, v)，请先让目标入镜后再采点', 'warning');
      return;
    }
    const nextId = activePoints.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    const { dx, dy } = computeEyeInHandOffset(
      { x: handEyeCfg.refTargetX, y: handEyeCfg.refTargetY },
      { x: scara.xMm, y: scara.yMm }
    );
    const pt: HandEyePoint = {
      id: nextId,
      u: Number(target.u.toFixed(1)),
      v: Number(target.v.toFixed(1)),
      x: dx,
      y: dy,
    };
    onUpdateHandEyePoints(heightMode, [...activePoints, pt]);
    pushToast(
      `已采集${heightMode === 'high' ? '高位' : '低位'}点 #${activePoints.length + 1}: px(${pt.u},${pt.v}) → Δ(${dx},${dy})mm [靶(${handEyeCfg.refTargetX},${handEyeCfg.refTargetY})-EE]`,
      'success'
    );
  };

  const handleAuto5PointCapture = async () => {
    if (autoRunning) {
      autoAbortRef.current = true;
      setAutoRunning(false);
      setAutoProgress('');
      if (serial.isConnected) await serial.sendScaraCtrl({ action: 'stop' });
      pushToast('已中止自动 5 点采点并发送停轨', 'warning');
      return;
    }
    if (!canMotion) {
      pushToast(serial.isRcOverride ? '遥控接管中，已禁止自动走位' : '请先连接 H7（或启动虚拟车）', 'warning');
      return;
    }
    if (!visionUrl) {
      pushToast('未配置树莓派视觉地址', 'warning');
      return;
    }

    autoAbortRef.current = false;
    setAutoRunning(true);
    const matrix = heightMode === 'high' ? AUTO_MATRIX_HIGH : AUTO_MATRIX_LOW;
    const captured: HandEyePoint[] = [];

    try {
      // 首点先将储物盘归 0° 避让
      await serial.sendScaraCtrl({ action: 'tray', slot: 0, moveMs: 220 });

      for (let i = 0; i < matrix.length; i++) {
        if (autoAbortRef.current) break;
        const pt = matrix[i];
        setAutoProgress(`${i + 1}/${matrix.length} ${pt.tag}`);
        const ok = await serial.sendScaraCtrl({ action: 'xy', xMm: pt.x, yMm: pt.y, durS: 0 });
        if (!ok || autoAbortRef.current) break;

        // 等 H7 busy 回到 false（最长 4.5s）
        await new Promise((r) => window.setTimeout(r, 180));
        const waitT0 = Date.now();
        while (!autoAbortRef.current && Date.now() - waitT0 < 4500) {
          const cur = telemetryStore.scaraCell.get();
          if (cur && (cur.faultCode !== 0 || cur.guardHit)) {
            pushToast(`采点中触发异常/软墙 (fault=${cur.faultCode}, guard=${cur.guardHit})，已中止`, 'error');
            await serial.sendScaraCtrl({ action: 'stop' });
            return;
          }
          if (!cur?.busy) break;
          await new Promise((r) => window.setTimeout(r, 80));
        }

        // 消振静置 450ms 后读取视觉 (u, v)（最多重试 2 次）
        await new Promise((r) => window.setTimeout(r, 450));
        let foundU: number | null = null;
        let foundV: number | null = null;
        for (let attempt = 0; attempt < 3 && !autoAbortRef.current; attempt++) {
          try {
            const h = await fetchVisionHealth(visionUrl);
            telemetryStore.setVisionSnapshot({ online: true, health: h });
            if (h.target?.found && h.target.u != null && h.target.v != null) {
              foundU = Number(h.target.u.toFixed(1));
              foundV = Number(h.target.v.toFixed(1));
              break;
            }
          } catch {
            // 继续重试
          }
          if (attempt < 2) await new Promise((r) => window.setTimeout(r, 250));
        }

        if (foundU !== null && foundV !== null) {
          const sc = telemetryStore.scaraCell.get();
          const eeX = sc?.xMm ?? pt.x;
          const eeY = sc?.yMm ?? pt.y;
          const { dx, dy } = computeEyeInHandOffset(
            { x: handEyeCfg.refTargetX, y: handEyeCfg.refTargetY },
            { x: eeX, y: eeY }
          );
          captured.push({
            id: i + 1,
            u: foundU,
            v: foundV,
            x: dx,
            y: dy,
          });
        }
      }

      if (!autoAbortRef.current) {
        await serial.sendScaraCtrl({ action: 'xy', xMm: 0, yMm: 145, durS: 0 });
        if (captured.length > 0) {
          onUpdateHandEyePoints(heightMode, captured);
          pushToast(
            `自动采点完成：成功 ${captured.length}/${matrix.length} 点并退回 (0,145) 避让`,
            captured.length >= 4 ? 'success' : 'warning'
          );
        } else {
          pushToast('未检测到视觉目标 (u,v)，请检查树莓派画面锁定后再试', 'warning');
        }
      }
    } finally {
      setAutoRunning(false);
      setAutoProgress('');
    }
  };

  const handleRemoveOutliers = () => {
    if (activeFit.outlierIndices.length === 0) return;
    const removed = activeFit.outlierIndices.length;
    const next = activePoints.filter((_, idx) => !outlierSet.has(idx));
    onUpdateHandEyePoints(heightMode, next);
    pushToast(`已剔除 ${removed} 个离群坏点并重新拟合`, 'success');
  };

  const handleLoadSample = () => {
    const sample = heightMode === 'high' ? DEFAULT_HANDEYE_SAMPLE_HIGH : DEFAULT_HANDEYE_SAMPLE_LOW;
    onUpdateHandEyePoints(
      heightMode,
      sample.map((p) => ({ ...p }))
    );
    pushToast(`已载入${heightMode === 'high' ? '高位' : '低位'}标准 5 点示范数据`, 'info');
  };

  const handleAddBlankPoint = () => {
    const nextId = activePoints.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    onUpdateHandEyePoints(heightMode, [...activePoints, { id: nextId, u: 320, v: 240, x: 0, y: 0 }]);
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
        `已无扰下发新零偏: L=${ringAnalysis.suggestedZoffLDeg.toFixed(2)}° / R=${ringAnalysis.suggestedZoffRDeg.toFixed(2)}°`,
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
      const wantH = handEyeModelMode === 'homography';
      const patch: Parameters<typeof updateVisionMapper>[1] = { height_mode: heightMode };
      if (highFit.valid) {
        patch.high = {
          mm_per_px: highFit.mm_per_px,
          cam_offset_x_mm: highFit.cam_offset_x_mm,
          cam_offset_y_mm: highFit.cam_offset_y_mm,
          cam_rot_deg: highFit.cam_rot_deg,
          image_cx: handEyeCfg.imageCx,
          image_cy: handEyeCfg.imageCy,
          flip_y: handEyeCfg.flipY,
          homography: wantH && highFit.homography.valid ? highFit.homography.matrix : null,
        };
      }
      if (lowFit.valid) {
        patch.low = {
          mm_per_px: lowFit.mm_per_px,
          cam_offset_x_mm: lowFit.cam_offset_x_mm,
          cam_offset_y_mm: lowFit.cam_offset_y_mm,
          cam_rot_deg: lowFit.cam_rot_deg,
          image_cx: handEyeCfg.imageCx,
          image_cy: handEyeCfg.imageCy,
          flip_y: handEyeCfg.flipY,
          homography: wantH && lowFit.homography.valid ? lowFit.homography.matrix : null,
        };
      }
      await updateVisionMapper(visionUrl, patch);
      pushToast(
        `已热推${wantH ? ' 3×3 透视矩阵 + 相似参数' : ' 4DOF 相似外参'}至树莓派视觉并落盘！`,
        'success'
      );
    } catch (err) {
      pushToast(`热推外参失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setPushingMapper(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      schema: 'gc2027-scara-calib-v2',
      savedAt: new Date().toISOString(),
      calibCfg,
      ringErrors,
      handEyeModelMode,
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
          calibCfg: parsed.calibCfg && typeof parsed.calibCfg === 'object' ? parsed.calibCfg : undefined,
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
    <div className="space-y-2 text-[10.5px]">
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportJson} />

      {/* 顶栏子模式切换 + 档案导入/导出 */}
      <div className="flex items-center gap-1">
        <div className="wb-segmented grid grid-cols-2 flex-1 !shadow-none !border-2">
          <button
            type="button"
            onClick={() => onChangeSubMode('rings')}
            className={`wb-seg-btn !py-1 !px-1.5 text-[10px] ${subMode === 'rings' ? 'active' : ''}`}
          >
            01 三环归因
          </button>
          <button
            type="button"
            onClick={() => onChangeSubMode('handeye')}
            className={`wb-seg-btn !py-1 !px-1.5 text-[10px] ${subMode === 'handeye' ? 'active' : ''}`}
          >
            02 多点手眼
          </button>
        </div>
        <button type="button" onClick={() => fileRef.current?.click()} className="wb-btn !p-1" title="导入标定档案 JSON">
          <Upload className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={handleExportJson} className="wb-btn !p-1" title="导出标定档案 JSON">
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>

      {subMode === 'rings' ? (
        <>
          {/* ① 三环偏差 + 一键典型示范 */}
          <div className="p-2 border-2 space-y-1.5" style={CARD_STYLE}>
            <div className="flex items-center justify-between">
              <span className="font-black">三环实测偏差 (ex, ey mm)</span>
              <button
                type="button"
                onClick={() => onSetRingErrors([{ ex: 0, ey: 0 }, { ex: 0, ey: 0 }, { ex: 0, ey: 0 }])}
                className="wb-btn !py-0.5 !px-1.5 text-[9.5px]"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>归零</span>
              </button>
            </div>
            <div className="space-y-1 font-mono-num">
              {([0, 1, 2] as const).map((idx) => (
                <div
                  key={idx}
                  onClick={() => onSelectRingIdx(idx)}
                  className="grid grid-cols-12 items-center gap-1 cursor-pointer"
                >
                  <span
                    className={`col-span-3 font-sans text-[10px] truncate ${
                      selectedRingIdx === idx ? 'font-black underline' : 'font-bold'
                    }`}
                  >
                    {ringAnalysis.nominal[idx].label}
                  </span>
                  <input
                    type="number"
                    step={0.1}
                    value={ringErrors[idx]?.ex ?? 0}
                    onChange={(e) => onChangeRingError(idx, Number(e.target.value) || 0, ringErrors[idx]?.ey ?? 0)}
                    className="wb-input col-span-3 !py-0.5 !px-1 text-[10px] text-center"
                    title="X 偏差 (mm)"
                  />
                  <input
                    type="number"
                    step={0.1}
                    value={ringErrors[idx]?.ey ?? 0}
                    onChange={(e) => onChangeRingError(idx, ringErrors[idx]?.ex ?? 0, Number(e.target.value) || 0)}
                    className="wb-input col-span-3 !py-0.5 !px-1 text-[10px] text-center"
                    title="Y 偏差 (mm)"
                  />
                  <span className="col-span-3 text-right text-[9.5px] font-black" style={{ color: ringAnalysis.rawScores[idx].score === 15 ? '#166534' : 'var(--danger)' }}>
                    {ringAnalysis.rawScores[idx].label} {ringAnalysis.rawScores[idx].score}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onSetRingErrors(makeDemoRingErrors('yaw', calibCfg));
                  pushToast('已载入示例：底盘偏航 +1.4°', 'info');
                }}
                className="wb-btn !py-0.5 !px-1 text-[9.5px] justify-center"
              >
                偏航1.4°
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetRingErrors(makeDemoRingErrors('motor', calibCfg));
                  pushToast('已载入示例：左电机零点偏 +1.2°', 'info');
                }}
                className="wb-btn !py-0.5 !px-1 text-[9.5px] justify-center"
              >
                左电机1.2°
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetRingErrors(makeDemoRingErrors('scale', calibCfg));
                  pushToast('已载入示例：比例偏差 +3%', 'info');
                }}
                className="wb-btn !py-0.5 !px-1 text-[9.5px] justify-center"
              >
                比例3%
              </button>
            </div>
          </div>

          {/* 折叠：工位参考几何 */}
          <details className="p-2 border-2" style={CARD_STYLE}>
            <summary className="cursor-pointer font-black text-[10px] select-none">工位参考几何与比例尺</summary>
            <div className="grid grid-cols-3 gap-1.5 pt-1.5 font-mono-num text-[9.5px]">
              <label className="space-y-0.5">
                <span className="font-sans" style={{ color: 'var(--text-muted)' }}>三环Y(mm)</span>
                <input
                  type="number"
                  value={calibCfg.ringYMm}
                  onChange={(e) => onChangeCalibCfg({ ringYMm: Math.max(120, Number(e.target.value) || 245) })}
                  className="wb-input w-full !py-0.5 !px-1 text-[10px] text-center"
                />
              </label>
              <label className="space-y-0.5">
                <span className="font-sans" style={{ color: 'var(--text-muted)' }}>环距(mm)</span>
                <input
                  type="number"
                  step={0.5}
                  value={calibCfg.pitchMm}
                  onChange={(e) => onChangeCalibCfg({ pitchMm: Math.max(50, Number(e.target.value) || 150) })}
                  className="wb-input w-full !py-0.5 !px-1 text-[10px] text-center"
                />
              </label>
              <label className="space-y-0.5">
                <span className="font-sans" style={{ color: 'var(--text-muted)' }}>当前mm/px</span>
                <input
                  type="number"
                  step={0.005}
                  value={calibCfg.curMmPx}
                  onChange={(e) => onChangeCalibCfg({ curMmPx: Math.max(0.05, Number(e.target.value) || 0.28) })}
                  className="wb-input w-full !py-0.5 !px-1 text-[10px] text-center"
                />
              </label>
            </div>
          </details>

          {/* ② 归因结论 + 双模型残差对比 + 完整拟合解 KV */}
          <div
            className="p-2 border-2 space-y-1.5"
            style={{
              ...CARD_STYLE,
              borderColor: ringAnalysis.verdict.severity === 'err' ? 'var(--danger)' : 'var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-black text-[10.5px] truncate">{ringAnalysis.verdict.title}</span>
              <span className="font-mono-num text-[10px] font-black shrink-0" style={{ color: '#166534' }}>
                {ringAnalysis.rawTotalScore}→{ringAnalysis.compTotalScore}/45
              </span>
            </div>
            <p className="text-[10px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
              {ringAnalysis.verdict.desc}
            </p>

            {/* RMS 横向对比条（统一构成主义墨黑 / 工业金 / 宣传红） */}
            <div className="space-y-1 pt-1 border-t font-mono-num tabular-nums" style={{ borderColor: 'var(--border-subtle)' }}>
              {(
                [
                  { key: 'rigid', label: 'A1 刚体手眼', rms: ringAnalysis.rigid.rms, color: 'var(--color-ink)' },
                  { key: 'sim', label: 'A2 相似缩放', rms: ringAnalysis.sim.rms, color: 'var(--color-gold)' },
                  { key: 'motor', label: 'B 电机零偏', rms: ringAnalysis.motor.valid ? ringAnalysis.motor.rms : 99, color: 'var(--color-poster-red)' },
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
                    <div className="flex justify-between text-[9.5px]">
                      <span className={active ? 'font-black underline font-sans' : 'font-sans'}>
                        {active ? '▶ ' : ''}{m.label}
                      </span>
                      <span>{m.rms < 90 ? `${m.rms.toFixed(2)} mm` : '不可用'}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                      <div className="h-full" style={{ width: `${pct}%`, backgroundColor: m.color }} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 完整拟合外参 & 电机零点解 KV 卡片 */}
            <div
              className="p-1.5 border font-mono-num tabular-nums text-[9.5px] grid grid-cols-2 gap-x-2 gap-y-0.5"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span>Δx/Δy: <strong>{ringAnalysis.rigid.tx >= 0 ? '+' : ''}{ringAnalysis.rigid.tx.toFixed(1)},{ringAnalysis.rigid.ty >= 0 ? '+' : ''}{ringAnalysis.rigid.ty.toFixed(1)}</strong></span>
              <span>Δθ: <strong>{ringAnalysis.rigid.thetaDeg >= 0 ? '+' : ''}{ringAnalysis.rigid.thetaDeg.toFixed(2)}°</strong></span>
              <span>比例: <strong>{((ringAnalysis.sim.scale - 1) * 100).toFixed(2)}%</strong></span>
              <span>新mm/px: <strong>{ringAnalysis.suggestedMmPx.toFixed(4)}</strong></span>
              <span>ΔθL: <strong style={{ color: 'var(--danger)' }}>{ringAnalysis.motor.valid ? `${ringAnalysis.motor.dLDeg >= 0 ? '+' : ''}${ringAnalysis.motor.dLDeg.toFixed(2)}°` : '--'}</strong></span>
              <span>ΔθR: <strong style={{ color: 'var(--danger)' }}>{ringAnalysis.motor.valid ? `${ringAnalysis.motor.dRDeg >= 0 ? '+' : ''}${ringAnalysis.motor.dRDeg.toFixed(2)}°` : '--'}</strong></span>
              <span>传动角: <strong style={{ color: ringAnalysis.allSafe ? '#166534' : 'var(--danger)' }}>{ringAnalysis.minMuDeg.toFixed(1)}°</strong></span>
              <span>安全: <strong style={{ color: ringAnalysis.allSafe ? '#166534' : 'var(--danger)' }}>{ringAnalysis.allSafe ? '安全 ≥15°' : '告警'}</strong></span>
            </div>

            {/* 一键应用电机零偏 */}
            {ringAnalysis.motor.valid && (
              <div className="pt-1 border-t space-y-1" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="text-[9.5px] font-mono-num tabular-nums flex justify-between">
                  <span style={{ color: 'var(--text-muted)' }}>当前零偏: {curZoffL.toFixed(1)}°/{curZoffR.toFixed(1)}°</span>
                  <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                    → {ringAnalysis.suggestedZoffLDeg.toFixed(2)}°/{ringAnalysis.suggestedZoffRDeg.toFixed(2)}°
                  </span>
                </div>
                {!confirmZoff ? (
                  <button
                    type="button"
                    disabled={!canMotion}
                    onClick={() => setConfirmZoff(true)}
                    className="wb-btn wb-btn-primary w-full !py-1 text-[10px] justify-center"
                  >
                    <Send className="w-3 h-3" />
                    <span>一键应用电机零偏</span>
                  </button>
                ) : (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={!canMotion}
                      onClick={() => void handleApplyZoff()}
                      className="wb-btn wb-btn-primary flex-1 !py-0.5 text-[10px] justify-center"
                    >
                      确认写入零偏
                    </button>
                    <button type="button" onClick={() => setConfirmZoff(false)} className="wb-btn flex-1 !py-0.5 text-[10px] justify-center">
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
          {/* ① 双高度外参配置 + 自动 5 点采点 + 点表 */}
          <div className="p-2 border-2 space-y-1.5" style={CARD_STYLE}>
            <div className="flex items-center justify-between gap-1">
              <div className="wb-segmented !shadow-none !border">
                <button
                  type="button"
                  onClick={() => onChangeHeightMode('low')}
                  className={`wb-seg-btn !py-0.5 !px-1.5 text-[9.5px] ${heightMode === 'low' ? 'active' : ''}`}
                >
                  低位三环
                </button>
                <button
                  type="button"
                  onClick={() => onChangeHeightMode('high')}
                  className={`wb-seg-btn !py-0.5 !px-1.5 text-[9.5px] ${heightMode === 'high' ? 'active' : ''}`}
                >
                  高位转盘
                </button>
              </div>
              <span className="font-mono-num text-[9.5px] font-bold" style={{ color: 'var(--text-muted)' }}>
                {activeFit.valid ? `RMS ${activeRms.toFixed(2)}mm` : `${activePoints.length}/3 点`}
              </span>
            </div>

            {/* image_cx / image_cy / end_yaw / Y轴翻转开关 */}
            <div className="grid grid-cols-4 gap-1 font-mono-num text-[9px] items-end">
              <label className="space-y-0.5">
                <span style={{ color: 'var(--text-muted)' }}>光心X</span>
                <input
                  type="number"
                  value={handEyeCfg.imageCx}
                  onChange={(e) => onChangeHandEyeCfg(heightMode, { imageCx: Number(e.target.value) || 320 })}
                  className="wb-input w-full !py-0.5 !px-1 text-[9.5px] text-center"
                />
              </label>
              <label className="space-y-0.5">
                <span style={{ color: 'var(--text-muted)' }}>光心Y</span>
                <input
                  type="number"
                  value={handEyeCfg.imageCy}
                  onChange={(e) => onChangeHandEyeCfg(heightMode, { imageCy: Number(e.target.value) || 240 })}
                  className="wb-input w-full !py-0.5 !px-1 text-[9.5px] text-center"
                />
              </label>
              <label className="space-y-0.5">
                <span style={{ color: 'var(--text-muted)' }}>偏航°</span>
                <input
                  type="number"
                  step={0.5}
                  value={handEyeCfg.endYawDeg}
                  onChange={(e) => onChangeHandEyeCfg(heightMode, { endYawDeg: Number(e.target.value) || 0 })}
                  className="wb-input w-full !py-0.5 !px-1 text-[9.5px] text-center"
                />
              </label>
              <button
                type="button"
                onClick={() => onChangeHandEyeCfg(heightMode, { flipY: !handEyeCfg.flipY })}
                className={`wb-btn !py-1 !px-1 text-[9px] justify-center font-sans ${handEyeCfg.flipY ? 'wb-btn-active' : ''}`}
                title="图像 +v 向下 → 机械臂 +Y 向上时开启"
              >
                Y翻转:{handEyeCfg.flipY ? '开' : '关'}
              </button>
            </div>

            {/* Eye-in-Hand 固定靶心坐标 (X_靶, Y_靶)，采点时自动求差 Δ = 靶心 - EE */}
            <div className="grid grid-cols-12 gap-1 font-mono-num text-[9px] items-end">
              <label className="col-span-4 space-y-0.5">
                <span style={{ color: 'var(--text-muted)' }}>靶心X(mm)</span>
                <input
                  type="number"
                  step={0.5}
                  value={handEyeCfg.refTargetX}
                  onChange={(e) =>
                    onChangeHandEyeCfg(heightMode, { refTargetX: Number(e.target.value) || 0 })
                  }
                  className="wb-input w-full !py-0.5 !px-1 text-[9.5px] text-center"
                />
              </label>
              <label className="col-span-4 space-y-0.5">
                <span style={{ color: 'var(--text-muted)' }}>靶心Y(mm)</span>
                <input
                  type="number"
                  step={0.5}
                  value={handEyeCfg.refTargetY}
                  onChange={(e) =>
                    onChangeHandEyeCfg(heightMode, { refTargetY: Number(e.target.value) || 0 })
                  }
                  className="wb-input w-full !py-0.5 !px-1 text-[9.5px] text-center"
                />
              </label>
              <button
                type="button"
                disabled={!serial.isConnected || !scara}
                onClick={() => {
                  if (!scara) return;
                  const rx = Number(scara.xMm.toFixed(2));
                  const ry = Number(scara.yMm.toFixed(2));
                  onChangeHandEyeCfg(heightMode, { refTargetX: rx, refTargetY: ry });
                  pushToast(`已锁定固定靶心为当前夹爪位姿 (${rx}, ${ry}) mm`, 'success');
                }}
                className="wb-btn col-span-4 !py-1 !px-1 text-[9px] justify-center font-sans"
                title="将夹爪对准固定靶标中心后点击，一键锁定靶心基准坐标"
              >
                取当前EE
              </button>
            </div>

            {/* 采点按钮行：一键自动5点 / 采实机点 / 示范5点 / +行 */}
            <div className="grid grid-cols-12 gap-1">
              <button
                type="button"
                disabled={!autoRunning && (!canMotion || !visionUrl)}
                onClick={() => void handleAuto5PointCapture()}
                className={`wb-btn col-span-5 !py-1 !px-1 text-[9.5px] justify-center font-black ${
                  autoRunning ? 'wb-btn-primary' : 'wb-btn-primary'
                }`}
                title="自动走 5 点矩阵 → 停稳采树莓派视觉 (u,v) 配实机 XY → 回 (0,145)"
              >
                {autoRunning ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
                <span>{autoRunning ? `中止 ${autoProgress}` : '自动5点采点'}</span>
              </button>
              <button
                type="button"
                onClick={handleCaptureCurrentPoint}
                className="wb-btn wb-btn-cyan col-span-3 !py-1 !px-1 text-[9.5px] justify-center"
              >
                <Plus className="w-2.5 h-2.5" />
                <span>采点</span>
              </button>
              <button type="button" onClick={handleLoadSample} className="wb-btn col-span-2 !py-1 !px-0.5 text-[9px] justify-center">
                示范
              </button>
              <button type="button" onClick={handleAddBlankPoint} className="wb-btn col-span-2 !py-1 !px-0.5 text-[9px] justify-center">
                +行
              </button>
            </div>

            {/* 加宽标定点表（清晰不裁切，坏点标红框） */}
            <div className="max-h-[132px] overflow-y-auto space-y-1 font-mono-num">
              <div className="grid grid-cols-[20px_1fr_1fr_1fr_1fr_20px] gap-1 text-[9px] text-center font-sans font-bold" style={{ color: 'var(--text-muted)' }}>
                <span>#</span>
                <span>像素u</span>
                <span>像素v</span>
                <span>偏移ΔX</span>
                <span>偏移ΔY</span>
                <span />
              </div>
              {activePoints.map((pt, idx) => {
                const isBad = outlierSet.has(idx);
                return (
                  <div
                    key={pt.id}
                    className={`grid grid-cols-[20px_1fr_1fr_1fr_1fr_20px] gap-1 items-center p-0.5 ${isBad ? 'border' : ''}`}
                    style={isBad ? { borderColor: 'var(--danger)', backgroundColor: 'rgba(204,0,0,0.08)' } : undefined}
                  >
                    <span
                      className="text-[9px] text-center font-black"
                      style={{ color: isBad ? 'var(--danger)' : undefined }}
                      title={isBad ? '留一法检出为离群坏点' : `点 #${idx + 1}`}
                    >
                      {idx + 1}{isBad ? '!' : ''}
                    </span>
                    <input type="number" value={pt.u} onChange={(e) => handlePatchPoint(pt.id, 'u', Number(e.target.value))} className="wb-input !py-0.5 !px-1 text-[9.5px] text-center min-w-0" />
                    <input type="number" value={pt.v} onChange={(e) => handlePatchPoint(pt.id, 'v', Number(e.target.value))} className="wb-input !py-0.5 !px-1 text-[9.5px] text-center min-w-0" />
                    <input type="number" value={pt.x} onChange={(e) => handlePatchPoint(pt.id, 'x', Number(e.target.value))} className="wb-input !py-0.5 !px-1 text-[9.5px] text-center min-w-0" />
                    <input type="number" value={pt.y} onChange={(e) => handlePatchPoint(pt.id, 'y', Number(e.target.value))} className="wb-input !py-0.5 !px-1 text-[9.5px] text-center min-w-0" />
                    <button
                      type="button"
                      onClick={() => onUpdateHandEyePoints(heightMode, activePoints.filter((p) => p.id !== pt.id))}
                      className="flex items-center justify-center cursor-pointer opacity-70 hover:opacity-100"
                      title="删除此点"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* 坏点一键剔除警示栏 */}
            {activeFit.outlierIndices.length > 0 && (
              <div
                className="px-1.5 py-1 border-2 flex items-center justify-between gap-1"
                style={{ borderColor: 'var(--danger)', backgroundColor: 'rgba(204,0,0,0.08)' }}
              >
                <span className="flex items-center gap-1 text-[9.5px] font-bold truncate" style={{ color: 'var(--danger)' }}>
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>检出 {activeFit.outlierIndices.length} 个离群坏点</span>
                </span>
                <button
                  type="button"
                  onClick={handleRemoveOutliers}
                  className="wb-btn wb-btn-primary !py-0.5 !px-1.5 text-[9px] shrink-0"
                >
                  剔除坏点({activeFit.outlierIndices.length})重算
                </button>
              </div>
            )}

            {/* 4DOF 相似 vs 3×3 单应性透视模型切换与结果 */}
            {activeFit.valid ? (
              <>
                <div className="space-y-1">
                  <div className="wb-segmented grid grid-cols-2 !shadow-none !border">
                    <button
                      type="button"
                      onClick={() => onChangeHandEyeModelMode('similarity')}
                      className={`wb-seg-btn !py-0.5 !px-1 text-[9.5px] font-mono-num ${handEyeModelMode === 'similarity' ? 'active' : ''}`}
                    >
                      相似 4DOF · {activeFit.rms.toFixed(2)}mm
                    </button>
                    <button
                      type="button"
                      disabled={!activeFit.homography.valid}
                      onClick={() => onChangeHandEyeModelMode('homography')}
                      className={`wb-seg-btn !py-0.5 !px-1 text-[9.5px] font-mono-num ${handEyeModelMode === 'homography' ? 'active' : ''}`}
                      title={activeFit.homography.valid ? '3×3 单应性透视变换，消除相机支架倾斜梯形畸变' : activeFit.homography.error}
                    >
                      透视 3×3 · {activeFit.homography.valid ? `${activeFit.homography.rms.toFixed(2)}mm` : '需≥4点'}
                    </button>
                  </div>
                  {activeFit.recommendedMode === 'homography' && handEyeModelMode !== 'homography' && (
                    <div
                      className="px-1.5 py-0.5 border text-[9.5px] font-bold flex items-center justify-between"
                      style={{ backgroundColor: 'rgba(212,168,67,0.22)', borderColor: 'var(--color-gold)', color: 'var(--color-ink)' }}
                    >
                      <span>检测到透视倾斜，建议切至 3×3 透视</span>
                      <button
                        type="button"
                        onClick={() => onChangeHandEyeModelMode('homography')}
                        className="underline font-black cursor-pointer shrink-0 ml-1"
                      >
                        切换
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-1.5 border font-mono-num tabular-nums text-[9.5px] grid grid-cols-2 gap-x-2 gap-y-0.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                  <span>比例: <strong>{activeFit.mm_per_px.toFixed(5)}</strong></span>
                  <span>旋转: <strong>{activeFit.cam_rot_deg.toFixed(2)}°</strong></span>
                  <span>偏置X: <strong>{activeFit.cam_offset_x_mm.toFixed(2)}mm</strong></span>
                  <span>偏置Y: <strong>{activeFit.cam_offset_y_mm.toFixed(2)}mm</strong></span>
                </div>

                {/* 逐点重投影残差验收 */}
                <div className="space-y-0.5 font-mono-num text-[9.5px]">
                  <div className="flex justify-between font-sans font-bold" style={{ color: 'var(--text-secondary)' }}>
                    <span>逐点重投影残差验收</span>
                    <span>≤1.5mm 优</span>
                  </div>
                  <div className="max-h-[82px] overflow-y-auto space-y-0.5">
                    {activeResiduals.map((r, i) => (
                      <div key={i} className="flex items-center justify-between px-1.5 py-0.5 border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: outlierSet.has(i) ? 'var(--danger)' : 'var(--border-subtle)' }}>
                        <span>#{i + 1} ({r.rx >= 0 ? '+' : ''}{r.rx.toFixed(2)}, {r.ry >= 0 ? '+' : ''}{r.ry.toFixed(2)})</span>
                        <span className="font-bold" style={{ color: outlierSet.has(i) ? 'var(--danger)' : r.err <= 1.5 ? '#166534' : 'var(--warning)' }}>
                          {r.err.toFixed(2)}mm {outlierSet.has(i) ? '坏点' : r.err <= 1.5 ? '优' : '偏大'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                {activeFit.error || '至少需要 3 组不共线标定点'}
              </div>
            )}

            <button
              type="button"
              disabled={pushingMapper || (!highFit.valid && !lowFit.valid)}
              onClick={() => void handlePushMapperToVision()}
              className="wb-btn wb-btn-primary w-full !py-1 text-[10px] justify-center"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>{pushingMapper ? '热推中…' : `热推至树莓派 (${handEyeModelMode === 'homography' ? '透视3×3' : '相似4DOF'})`}</span>
            </button>
          </div>
        </>
      )}

      {/* ③ 通用三格式代码导出 */}
      <div className="p-2 border-2 space-y-1" style={CARD_STYLE}>
        <div className="flex items-center justify-between gap-1">
          <div className="wb-segmented !shadow-none !border">
            {(['c', 'python', 'yaml'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setExportTab(t)}
                className={`wb-seg-btn !py-0.5 !px-1.5 text-[9.5px] uppercase ${exportTab === t ? 'active' : ''}`}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => void handleCopyCode()} className="wb-btn !py-0.5 !px-1.5 text-[9.5px]">
            <Copy className="w-3 h-3" />
            <span>复制</span>
          </button>
        </div>
        <pre
          className="p-2 border text-[9px] leading-relaxed font-mono-num overflow-x-auto max-h-[116px]"
          style={{ backgroundColor: '#141414', color: '#f2e8d5', borderColor: 'var(--border-strong)' }}
        >
          {exportCode}
        </pre>
      </div>
    </div>
  );
};

export default ScaraCalibPanel;
