import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  ConPauseIcon,
  ConPlayIcon,
  ConResetIcon,
} from '../../components/icons/ConstructivismIcons';
import ConSelect from '../../components/ui/ConSelect';
import { SCARA_21_CFG, solveScara21IK } from '../../core/scaraKinematics';
import { ScaraManifestAction, ScaraManifestWaypoint } from '../../core/scaraManifest';
import { usePlannerContext } from '../../contexts/PlannerContext';

interface DemoStep {
  step: number;
  x_mm: number;
  y_mm: number;
  z_mm: number;
  dwell_s: number;
  gripper: 'GRAB' | 'RELEASE' | 'NONE';
  traySlot: 0 | 1 | 2 | 3;
  trayServoDeg: number;
  liftServoDeg: number;
  label: string;
}

interface DemoAction {
  id: string;
  name: string;
  source: 'manifest' | 'builtin';
  branch: 0 | 1 | 2 | 3;
  estDurationMs: number;
  steps: DemoStep[];
}

/** 内置 2 套严格对齐《物流车2.1.STEP》0°避让 + 90°/180°/270°三槽规范的参考动作组（未导入 manifest 时立即可演示） */
const BUILTIN_STEP_ACTIONS: DemoAction[] = [
  {
    id: '__builtin_pick_turntable',
    name: 'pick_turntable_step (内置参考)',
    source: 'builtin',
    branch: 0,
    estDurationMs: 4650,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '0°避让待命' },
      { step: 2, x_mm: 0, y_mm: 178, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 0, trayServoDeg: 0, liftServoDeg: 65, label: '无阻挡抓1' },
      { step: 3, x_mm: 0, y_mm: 178, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 15, label: '抬升旋90°' },
      { step: 4, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '存槽S1' },
      { step: 5, x_mm: 86.6, y_mm: 328, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 65, label: '转盘抓2' },
      { step: 6, x_mm: 86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 15, label: '抬升旋180°' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '存槽S2' },
      { step: 8, x_mm: -86.6, y_mm: 328, z_mm: 30, dwell_s: 0.20, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 65, label: '转盘抓3' },
      { step: 9, x_mm: -86.6, y_mm: 328, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 15, label: '抬升旋270°' },
      { step: 10, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '存槽S3' },
      { step: 11, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '归0°避让' },
    ],
  },
  {
    id: '__builtin_place_rings',
    name: 'place_rings_step (内置参考)',
    source: 'builtin',
    branch: 0,
    estDurationMs: 3650,
    steps: [
      { step: 1, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 1, trayServoDeg: 90, liftServoDeg: 55, label: '取槽S1(90°)' },
      { step: 2, x_mm: -150, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 1, trayServoDeg: 90, liftServoDeg: 120, label: '放左环1' },
      { step: 3, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 2, trayServoDeg: 180, liftServoDeg: 55, label: '取槽S2(180°)' },
      { step: 4, x_mm: 0, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 2, trayServoDeg: 180, liftServoDeg: 120, label: '放中环2' },
      { step: 5, x_mm: 0, y_mm: 145, z_mm: 40, dwell_s: 0.15, gripper: 'GRAB', traySlot: 3, trayServoDeg: 270, liftServoDeg: 55, label: '取槽S3(270°)' },
      { step: 6, x_mm: 150, y_mm: 245, z_mm: 0, dwell_s: 0.20, gripper: 'RELEASE', traySlot: 3, trayServoDeg: 270, liftServoDeg: 120, label: '放右环3' },
      { step: 7, x_mm: 0, y_mm: 145, z_mm: 90, dwell_s: 0.12, gripper: 'NONE', traySlot: 0, trayServoDeg: 0, liftServoDeg: 15, label: '回载台0°避让' },
    ],
  },
];

function inferLiftDegFromZ(zMm: number): number {
  if (zMm >= 75) return 15;
  if (zMm >= 36) return 55;
  if (zMm >= 25) return 65;
  if (zMm >= 12) return 85;
  return 120;
}

function mapManifestActionToDemo(a: ScaraManifestAction): DemoAction {
  const branchMap: Record<string, 0 | 1 | 2 | 3> = {
    SCARA_BRANCH_OO: 0,
    SCARA_BRANCH_OI: 1,
    SCARA_BRANCH_IO: 2,
    SCARA_BRANCH_II: 3,
  };
  let curSlot: 0 | 1 | 2 | 3 = 0;
  return {
    id: `mf-${a.index}-${a.name}`,
    name: a.name,
    source: 'manifest',
    branch: branchMap[a.branch] ?? 0,
    estDurationMs: a.estDurationMs,
    steps: a.waypoints.map((w: ScaraManifestWaypoint, idx: number) => {
      const atTray = Math.hypot(w.x_mm, w.y_mm - 145) < 25;
      if (atTray && w.gripper !== 'NONE') {
        curSlot = ((curSlot % 3) + 1) as 1 | 2 | 3;
      } else if (idx === a.waypoints.length - 1 && w.z_mm >= 75) {
        curSlot = 0;
      }
      const trayServoDeg = curSlot === 0 ? 0 : curSlot * 90;
      const g = w.gripper === 'GRAB' || w.gripper === 'RELEASE' ? w.gripper : 'NONE';
      return {
        step: w.step,
        x_mm: w.x_mm,
        y_mm: w.y_mm,
        z_mm: w.z_mm,
        dwell_s: w.dwell_s,
        gripper: g,
        traySlot: curSlot,
        trayServoDeg,
        liftServoDeg: inferLiftDegFromZ(w.z_mm),
        label: g === 'GRAB' ? `抓取 #${w.step}` : g === 'RELEASE' ? `放置 #${w.step}` : `过点 #${w.step}`,
      };
    }),
  };
}

// 俯视 2D SVG 视口（mm）：覆盖双主动轴、300检具框、储物盘(0,70)与前方转盘(0,278)/三环(±150,245)
const SVG_W = 300;
const SVG_H = 228;
const X_MIN = -235;
const X_MAX = 235;
const Y_MIN = -115;
const Y_MAX = 410;

const sx = (xMm: number) => ((xMm - X_MIN) / (X_MAX - X_MIN)) * SVG_W;
const sy = (yMm: number) => SVG_H - ((yMm - Y_MIN) / (Y_MAX - Y_MIN)) * SVG_H;

const LIFT_MARKS = [
  { deg: 15, z: 90, tag: '巡航' },
  { deg: 55, z: 40, tag: '载台' },
  { deg: 65, z: 30, tag: '转盘' },
  { deg: 85, z: 20, tag: '二层' },
  { deg: 120, z: 0, tag: '地面' },
] as const;

/**
 * WS-02 左下 40% 常驻「2.1 SCARA 4DOF 精密双视图 & 动作组步进演练台」
 * - 复用 Tools/scara_sim 同源几何参数（L0=200/L1=145/L2=255 + 0°避让 / 90°/180°/270° 三托杯储物盘 + Z 升降标尺）
 * - 自动接入全局已导入 scara_actions_manifest.json，未导入时内置 STEP 参考动作组开箱演示
 */
export const Scara4DofStageDeck: React.FC = () => {
  const { scaraManifest } = usePlannerContext();

  const actions = useMemo<DemoAction[]>(() => {
    if (scaraManifest && scaraManifest.actions.length > 0) {
      return scaraManifest.actions.map(mapManifestActionToDemo);
    }
    return BUILTIN_STEP_ACTIONS;
  }, [scaraManifest]);

  const [selectedActionId, setSelectedActionId] = useState<string>(actions[0]?.id ?? '');
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);

  const activeAction = actions.find((a) => a.id === selectedActionId) ?? actions[0];
  const safeStepIdx = Math.min(stepIdx, Math.max(0, (activeAction?.steps.length ?? 1) - 1));
  const curStep = activeAction?.steps[safeStepIdx] ?? BUILTIN_STEP_ACTIONS[0].steps[0];

  useEffect(() => {
    if (!actions.some((a) => a.id === selectedActionId) && actions[0]) {
      setSelectedActionId(actions[0].id);
      setStepIdx(0);
      setPlaying(false);
    }
  }, [actions, selectedActionId]);

  useEffect(() => {
    if (!playing || !activeAction || activeAction.steps.length <= 1) return;
    const id = window.setInterval(() => {
      setStepIdx((prev) => (prev + 1) % activeAction.steps.length);
    }, 680);
    return () => window.clearInterval(id);
  }, [playing, activeAction]);

  const ik = useMemo(
    () => solveScara21IK(curStep.x_mm, curStep.y_mm, activeAction?.branch ?? 0),
    [curStep.x_mm, curStep.y_mm, activeAction?.branch]
  );

  // 真实 STEP 储物盘中心位于载台正下方 (0, 82)，三托杯半径 63mm：
  // trayServoDeg=0°(避让位) 时 3 个托杯位于 左(-90°)/后(180°)/右(+90°)，正前 (0,145) 完全无阻挡；
  // 旋转 90°/180°/270° 时依次把 S1/S2/S3 精准旋至正前方 (0, 145) 对接末端。
  const trayCx = 0;
  const trayCy = 82;
  const trayCupR = 63;
  const trayCups = [1, 2, 3].map((slot) => {
    // 0° 避让位时：S1 在左(-90°/270°)、S2 在后(180°)、S3 在右(+90°)；顺时针转 90*slot 后正好落到正前 0°(90°math)
    const baseOffsetDeg = -90 * slot; // S1=-90, S2=-180, S3=-270
    const worldAngleDeg = 90 - (baseOffsetDeg + curStep.trayServoDeg);
    const rad = (worldAngleDeg * Math.PI) / 180;
    return {
      slot,
      x: trayCx + Math.cos(rad) * trayCupR,
      y: trayCy + Math.sin(rad) * trayCupR,
      isDocked: curStep.traySlot === slot,
    };
  });

  const liftRatio = Math.max(0, Math.min(1, (curStep.liftServoDeg - 15) / (120 - 15)));

  return (
    <section
      className="h-full min-h-0 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* 顶部构成主义墨黑红边 32px 控制条 */}
      <div
        className="h-9 px-3 border-b-[3px] flex items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0 con-angle-neg3"
            style={{ backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }}
          >
            4DOF TWIN
          </span>
          <span className="text-xs font-black truncate tracking-wide">
            2.1 并联 SCARA 俯视 + 储物盘(0°/90°/180°/270°) + Z 升降演练
          </span>
          <span
            className="hidden xl:inline-block font-mono-num text-[10px] px-1.5 py-px border shrink-0"
            style={{
              borderColor: 'var(--color-gold)',
              color: 'var(--color-gold)',
            }}
          >
            {activeAction?.source === 'manifest' ? 'MANIFEST' : 'STEP 参考'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ConSelect
            value={activeAction?.id ?? ''}
            onChange={(v) => {
              setSelectedActionId(v);
              setStepIdx(0);
              setPlaying(false);
            }}
            size="sm"
            preferredPlacement="top"
            className="w-[190px] font-mono-num"
            ariaLabel="选择SCARA演示动作组"
            options={actions.map((a, i) => ({
              value: a.id,
              badge: `A${i + 1}`,
              label: a.name,
              meta: `${a.steps.length}步`,
            }))}
          />
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className={`wb-btn !py-1 !px-2 text-[10.5px] ${playing ? 'wb-btn-primary' : 'wb-btn-cyan'}`}
            title="播放/暂停 4DOF 动作组步进演练"
          >
            {playing ? <ConPauseIcon className="w-3 h-3" /> : <ConPlayIcon className="w-3 h-3" />}
            <span>{playing ? '暂停' : '演练'}</span>
          </button>
          <div className="con-tool-strip !shadow-none !border-2">
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIdx((i) => (i - 1 + (activeAction?.steps.length ?? 1)) % (activeAction?.steps.length ?? 1));
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="上一步"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIdx((i) => (i + 1) % (activeAction?.steps.length ?? 1));
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="下一步"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStepIdx(0);
              }}
              className="con-tool-cell !h-[24px] !min-w-[24px]"
              title="复位到第 1 步"
            >
              <ConResetIcon className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* 主体三段精密双视图：左(俯视五连杆+旋转储物盘) | 中(Z升降舵机标尺) | 右(等宽4DOF读数+步进序列) */}
      <div className="flex-1 min-h-0 p-2.5 grid grid-cols-12 gap-2.5 overflow-hidden">
        {/* 1. 左 5 列：2.1 SCARA 2D 精密俯视蓝图（含旋转三托杯储物盘） */}
        <div
          className="col-span-5 min-h-0 border-[3px] relative overflow-hidden flex items-center justify-center"
          style={{
            backgroundColor: '#141414',
            borderColor: ik.safe ? 'var(--border-strong)' : 'var(--color-poster-red)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="w-full h-full block">
            {/* 细网格标尺 */}
            {[-200, -100, 0, 100, 200].map((gx) => (
              <line key={`gx-${gx}`} x1={sx(gx)} y1={0} x2={sx(gx)} y2={SVG_H} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
            ))}
            {[0, 100, 200, 300, 400].map((gy) => (
              <line key={`gy-${gy}`} x1={0} y1={sy(gy)} x2={SVG_W} y2={sy(gy)} stroke="rgba(242,232,213,0.08)" strokeWidth={1} />
            ))}

            {/* 300 检具边界框 */}
            <rect
              x={sx(SCARA_21_CFG.cage.xMin)}
              y={sy(SCARA_21_CFG.cage.yMax)}
              width={sx(SCARA_21_CFG.cage.xMax) - sx(SCARA_21_CFG.cage.xMin)}
              height={sy(SCARA_21_CFG.cage.yMin) - sy(SCARA_21_CFG.cage.yMax)}
              fill="rgba(242,232,213,0.03)"
              stroke="rgba(242,232,213,0.28)"
              strokeDasharray="4 3"
              strokeWidth={1.1}
            />

            {/* Ø200 原料转盘 */}
            <circle
              cx={sx(SCARA_21_CFG.turntable.cx)}
              cy={sy(SCARA_21_CFG.turntable.cy)}
              r={(SCARA_21_CFG.turntable.r / (X_MAX - X_MIN)) * SVG_W}
              fill="rgba(204,0,0,0.09)"
              stroke="rgba(204,0,0,0.65)"
              strokeDasharray="3 3"
              strokeWidth={1.2}
            />

            {/* 三环参考位 (1 / 2 / 3) */}
            {SCARA_21_CFG.rings.map((ring) => (
              <g key={ring.id}>
                <circle cx={sx(ring.x)} cy={sy(ring.y)} r={11} fill="none" stroke="#d4a843" strokeWidth={1.5} />
                <text x={sx(ring.x)} y={sy(ring.y) + 3.5} textAnchor="middle" fill="#d4a843" fontSize={9} fontWeight={900} fontFamily="monospace">
                  {ring.id}
                </text>
              </g>
            ))}

            {/* 真实 0°避让 / 90°/180°/270° 三托杯旋转储物盘 */}
            <g>
              <circle
                cx={sx(trayCx)}
                cy={sy(trayCy)}
                r={(trayCupR / (X_MAX - X_MIN)) * SVG_W}
                fill="rgba(212,168,67,0.06)"
                stroke="rgba(212,168,67,0.5)"
                strokeDasharray="2 2"
                strokeWidth={1}
              />
              {/* 正前载台对接点 (0, 145) */}
              <rect
                x={sx(0) - 5}
                y={sy(145) - 5}
                width={10}
                height={10}
                fill="none"
                stroke={curStep.traySlot === 0 ? '#f2e8d5' : '#cc0000'}
                strokeWidth={1.4}
              />
              {trayCups.map((cup) => (
                <g key={cup.slot}>
                  <line
                    x1={sx(trayCx)}
                    y1={sy(trayCy)}
                    x2={sx(cup.x)}
                    y2={sy(cup.y)}
                    stroke={cup.isDocked ? '#cc0000' : 'rgba(212,168,67,0.45)'}
                    strokeWidth={cup.isDocked ? 2 : 1.2}
                  />
                  {cup.isDocked && (
                    <circle
                      cx={sx(cup.x)}
                      cy={sy(cup.y)}
                      r={13}
                      fill="none"
                      stroke="#cc0000"
                      strokeWidth={1.8}
                      strokeDasharray="3 2"
                    />
                  )}
                  <circle
                    cx={sx(cup.x)}
                    cy={sy(cup.y)}
                    r={9}
                    fill={cup.isDocked ? '#cc0000' : '#242424'}
                    stroke={cup.isDocked ? '#f2e8d5' : '#d4a843'}
                    strokeWidth={1.6}
                  />
                  <text
                    x={sx(cup.x)}
                    y={sy(cup.y) + 3}
                    textAnchor="middle"
                    fill="#f2e8d5"
                    fontSize={7.5}
                    fontWeight={900}
                    fontFamily="monospace"
                  >
                    S{cup.slot}
                  </text>
                </g>
              ))}
            </g>

            {/* 动作组航点折线预演 */}
            {activeAction && activeAction.steps.length >= 2 && (
              <polyline
                fill="none"
                stroke="rgba(242,232,213,0.35)"
                strokeDasharray="3 3"
                strokeWidth={1.2}
                points={activeAction.steps.map((s) => `${sx(s.x_mm).toFixed(1)},${sy(s.y_mm).toFixed(1)}`).join(' ')}
              />
            )}

            {/* 2.1 并联五连杆实时姿态 */}
            {ik.elbowL && ik.elbowR && (
              <g>
                <line x1={sx(ik.baseL.x)} y1={sy(ik.baseL.y)} x2={sx(ik.elbowL.x)} y2={sy(ik.elbowL.y)} stroke="#d4a843" strokeWidth={3.2} strokeLinecap="square" />
                <line x1={sx(ik.baseR.x)} y1={sy(ik.baseR.y)} x2={sx(ik.elbowR.x)} y2={sy(ik.elbowR.y)} stroke="#d4a843" strokeWidth={3.2} strokeLinecap="square" />
                <line x1={sx(ik.elbowL.x)} y1={sy(ik.elbowL.y)} x2={sx(ik.ee.x)} y2={sy(ik.ee.y)} stroke="#f2e8d5" strokeWidth={2.4} strokeLinecap="square" />
                <line x1={sx(ik.elbowR.x)} y1={sy(ik.elbowR.y)} x2={sx(ik.ee.x)} y2={sy(ik.ee.y)} stroke="#f2e8d5" strokeWidth={2.4} strokeLinecap="square" />
                <rect x={sx(ik.elbowL.x) - 3.5} y={sy(ik.elbowL.y) - 3.5} width={7} height={7} fill="#cc0000" stroke="#f2e8d5" strokeWidth={1.2} />
                <rect x={sx(ik.elbowR.x) - 3.5} y={sy(ik.elbowR.y) - 3.5} width={7} height={7} fill="#cc0000" stroke="#f2e8d5" strokeWidth={1.2} />
              </g>
            )}

            {/* 左右主动电机基座 */}
            <rect x={sx(ik.baseL.x) - 5.5} y={sy(ik.baseL.y) - 5.5} width={11} height={11} fill="#1a1a1a" stroke="#f2e8d5" strokeWidth={1.8} />
            <rect x={sx(ik.baseR.x) - 5.5} y={sy(ik.baseR.y) - 5.5} width={11} height={11} fill="#1a1a1a" stroke="#f2e8d5" strokeWidth={1.8} />

            {/* 末端执行器 */}
            <rect
              x={sx(curStep.x_mm) - 5.5}
              y={sy(curStep.y_mm) - 5.5}
              width={11}
              height={11}
              fill={curStep.gripper === 'GRAB' ? '#cc0000' : curStep.gripper === 'RELEASE' ? '#d4a843' : '#f2e8d5'}
              stroke="#1a1a1a"
              strokeWidth={1.8}
            />
          </svg>

          {/* 左上角角标 */}
          <div
            className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9.5px] font-mono-num font-black"
            style={{ backgroundColor: 'rgba(26,26,26,0.9)', color: '#d4a843', border: '1.5px solid #d4a843' }}
          >
            {curStep.traySlot === 0 ? 'TRAY 0° 避让位' : `TRAY S${curStep.traySlot} · ${curStep.trayServoDeg}°`}
          </div>
          <div
            className="pointer-events-none absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[9.5px] font-mono-num font-black"
            style={{
              backgroundColor: ik.safe ? 'rgba(26,26,26,0.9)' : '#cc0000',
              color: '#f2e8d5',
              border: '1.5px solid #f2e8d5',
            }}
          >
            {ik.safe ? `μ=${ik.muMinDeg.toFixed(0)}° · +${ik.minClearanceMm.toFixed(0)}mm` : ik.status}
          </div>
        </div>

        {/* 2. 中 2 列：Z 轴升降舵机标尺 + 夹爪硬章 */}
        <div
          className="col-span-2 min-h-0 border-[3px] p-2 flex flex-col justify-between font-mono-num"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            boxShadow: '3px 3px 0 var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between text-[9.5px] font-black border-b-2 pb-1" style={{ borderColor: 'var(--border-strong)' }}>
            <span>Z 升降</span>
            <span style={{ color: 'var(--accent-text)' }}>{curStep.liftServoDeg}°</span>
          </div>

          <div className="relative flex-1 my-1.5 flex items-stretch gap-2">
            {/* 轨道 */}
            <div className="relative w-3 border-2 shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}>
              <div
                className="absolute left-0 right-0 h-2.5 -translate-y-1/2 transition-all duration-150"
                style={{
                  top: `${Math.max(8, Math.min(92, liftRatio * 100))}%`,
                  backgroundColor: 'var(--color-poster-red)',
                  borderTop: '1.5px solid var(--color-ink)',
                  borderBottom: '1.5px solid var(--color-ink)',
                }}
              />
            </div>

            {/* 5 档高度刻度（仅高亮唯一最近档位，杜绝双档同亮） */}
            <div className="flex-1 flex flex-col justify-between text-[9px] leading-none py-0.5">
              {(() => {
                const closestDeg = LIFT_MARKS.reduce((best, item) =>
                  Math.abs(item.deg - curStep.liftServoDeg) < Math.abs(best.deg - curStep.liftServoDeg)
                    ? item
                    : best
                ).deg;
                return LIFT_MARKS.map((m) => {
                  const active = m.deg === closestDeg;
                  return (
                    <div
                      key={m.deg}
                      className="flex items-center justify-between px-1 py-0.5"
                      style={
                        active
                          ? { backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }
                          : { color: 'var(--text-muted)' }
                      }
                    >
                      <span className="font-sans font-black">{m.tag}</span>
                      <span>{m.deg}°</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>

          {/* 夹爪实时硬章 */}
          <div
            className="py-1 text-center text-[10px] font-black border-2"
            style={
              curStep.gripper === 'GRAB'
                ? { backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)', borderColor: 'var(--border-strong)' }
                : curStep.gripper === 'RELEASE'
                  ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)', borderColor: 'var(--border-strong)' }
                  : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)', borderColor: 'var(--border-strong)' }
            }
          >
            {curStep.gripper === 'GRAB' ? '夹爪 · 抓取' : curStep.gripper === 'RELEASE' ? '夹爪 · 释放' : '夹爪 · 巡航'}
          </div>
        </div>

        {/* 3. 右 5 列：等宽 4DOF 读数舱 + 动作组步进矩阵 */}
        <div className="col-span-5 min-h-0 flex flex-col gap-2 overflow-hidden">
          {/* 顶部 3 格等宽 4DOF 实时读数 */}
          <div className="con-meter-deck w-full shrink-0 font-mono-num">
            <div className="con-meter-cell flex-1 min-w-0">
              <span className="text-[8.5px] uppercase" style={{ color: 'var(--text-muted)' }}>EE XYZ (MM)</span>
              <strong className="text-[11px] font-black truncate" style={{ color: 'var(--text-primary)' }}>
                {curStep.x_mm.toFixed(0)}, {curStep.y_mm.toFixed(0)}, {curStep.z_mm.toFixed(0)}
              </strong>
            </div>
            <div className="con-meter-cell w-[86px] shrink-0">
              <span className="text-[8.5px] uppercase" style={{ color: 'var(--text-muted)' }}>θL / θR</span>
              <strong className="text-[11px] font-black whitespace-nowrap" style={{ color: 'var(--accent-text)' }}>
                {ik.reachable ? `${ik.thetaLDeg.toFixed(0)}°/${ik.thetaRDeg.toFixed(0)}°` : '--'}
              </strong>
            </div>
            <div className="con-meter-cell w-[76px] shrink-0 text-right">
              <span className="text-[8.5px] uppercase" style={{ color: 'var(--text-muted)' }}>STEP</span>
              <strong className="text-[11px] font-black whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                {safeStepIdx + 1}/{activeAction?.steps.length ?? 0}
              </strong>
            </div>
          </div>

          {/* 动作组步进序列清单（点击任意步即刻联动五连杆、储物盘与 Z 升降） */}
          <div
            className="flex-1 min-h-0 border-[3px] overflow-y-auto p-1.5 space-y-1"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: '3px 3px 0 var(--border-strong)',
            }}
          >
            {activeAction?.steps.map((st, idx) => {
              const isAct = idx === safeStepIdx;
              return (
                <button
                  key={`${st.step}-${idx}`}
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(idx);
                  }}
                  className="w-full px-2 py-1 border-2 flex items-center justify-between gap-2 text-[10.5px] font-mono-num cursor-pointer transition-colors"
                  style={
                    isAct
                      ? {
                          backgroundColor: 'var(--color-poster-red)',
                          color: 'var(--color-aged-paper)',
                          borderColor: 'var(--border-strong)',
                        }
                      : {
                          backgroundColor: 'var(--bg-surface)',
                          color: 'var(--text-primary)',
                          borderColor: 'var(--border-strong)',
                        }
                  }
                >
                  <span className="flex items-center gap-1.5 min-w-0 truncate">
                    <span
                      className="px-1 text-[9.5px] font-black shrink-0"
                      style={
                        isAct
                          ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }
                          : { backgroundColor: 'var(--color-ink)', color: 'var(--color-aged-paper)' }
                      }
                    >
                      #{String(st.step).padStart(2, '0')}
                    </span>
                    <span className="font-sans font-black truncate">{st.label}</span>
                  </span>
                  <span className="shrink-0 text-[9.5px] opacity-90">
                    ({Math.round(st.x_mm)},{Math.round(st.y_mm)}) · {st.traySlot === 0 ? '0°' : `S${st.traySlot}`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};

export default Scara4DofStageDeck;
