import React from 'react';
import { ChevronLeft, ChevronRight, Lock, Play, Plus, Square, Trash2, Unlock } from 'lucide-react';
import {
  ConPauseIcon,
  ConPlayIcon,
  ConResetIcon,
} from '../../components/icons/ConstructivismIcons';
import ConSelect from '../../components/ui/ConSelect';
import { solveScara21IK } from '../../core/scaraKinematics';
import {
  SCARA_ACTION_GROUP_LABELS,
  ScaraActionGroup,
  ScaraActionStep,
  ScaraDemoAction,
} from '../../core/scaraActionLibrary';

export interface ScaraActionDeckCardProps {
  groupFilter: 'all' | ScaraActionGroup;
  onChangeGroupFilter: (g: 'all' | ScaraActionGroup) => void;
  filteredActions: ScaraDemoAction[];
  activeAction: ScaraDemoAction | undefined;
  safeStepIdx: number;
  overrideActive: boolean;
  playing: boolean;
  speedScale: 0.5 | 1 | 2;
  canRealExec: boolean;
  realRunState: { running: boolean; stepIdx: number };
  singleStepUnlocked: boolean;
  displayXMm: number;
  displayYMm: number;
  stepBtnRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  onCreateCustomAction: () => void;
  onSelectAction: (id: string) => void;
  onRunActionReal: () => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onResetStep: () => void;
  onToggleSingleStepLock: () => void;
  onSelectStep: (idx: number) => void;
  onSendSingleStep: (st: ScaraActionStep, idx: number) => void;
  onRenameCustomAction: (id: string, name: string) => void;
  onAddCustomStep: (id: string, xMm: number, yMm: number) => void;
  onDeleteCustomAction: (id: string) => void;
  onUpdateCustomStep: (id: string, idx: number, patch: Partial<ScaraActionStep>) => void;
  onDeleteCustomStep: (id: string, idx: number) => void;
}

/**
 * WS-03 左下 7/12 象限：22 组全中文动作编排与执行台
 * 从 Scara4DofStageDeck.tsx 无损拆分，行为与构成主义视觉 1:1 保持不变
 */
export const ScaraActionDeckCard: React.FC<ScaraActionDeckCardProps> = ({
  groupFilter,
  onChangeGroupFilter,
  filteredActions,
  activeAction,
  safeStepIdx,
  overrideActive,
  playing,
  speedScale,
  canRealExec,
  realRunState,
  singleStepUnlocked,
  displayXMm,
  displayYMm,
  stepBtnRefs,
  onCreateCustomAction,
  onSelectAction,
  onRunActionReal,
  onTogglePlay,
  onCycleSpeed,
  onPrevStep,
  onNextStep,
  onResetStep,
  onToggleSingleStepLock,
  onSelectStep,
  onSendSingleStep,
  onRenameCustomAction,
  onAddCustomStep,
  onDeleteCustomAction,
  onUpdateCustomStep,
  onDeleteCustomStep,
}) => {
  return (
    <div
      className="h-full min-h-0 flex flex-col border-[3px] overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        boxShadow: '3px 3px 0 var(--border-strong)',
      }}
    >
      {/* 动作台内聚顶栏 第 1 行：分类快筛 6 键 + 新建自定义 */}
      <div
        className="px-1.5 py-1 border-b-2 flex items-center gap-1.5 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <span
          className="px-1.5 py-0.5 text-[9px] font-black tracking-wide shrink-0"
          style={{ backgroundColor: 'var(--color-ink)', color: 'var(--color-gold)' }}
        >
          动作台
        </span>
        <div className="wb-segmented !shadow-none !border flex-1 min-w-0">
          {(['all', 'onboard', 'safety', 'single', 'calib', 'finals'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onChangeGroupFilter(g)}
              className={`wb-seg-btn !py-0.5 !px-1 text-[9px] flex-1 whitespace-nowrap ${groupFilter === g ? 'active' : ''}`}
            >
              {SCARA_ACTION_GROUP_LABELS[g]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onCreateCustomAction}
          className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[9px] shrink-0"
          title="决赛临场新建自定义动作组（可增删改 XY / 储物盘槽 / 停顿，自动存 localStorage）"
        >
          <Plus className="w-2.5 h-2.5" />
          <span>自定</span>
        </button>
      </div>

      {/* 动作台内聚顶栏 第 2 行：全中文下拉 + 实机运行 + 演练/倍速/步进 + 单步锁 + 步数 */}
      <div
        className="px-1.5 py-1 border-b-2 flex items-center gap-1 shrink-0"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <ConSelect
          value={activeAction?.id ?? ''}
          onChange={onSelectAction}
          size="sm"
          preferredPlacement="top"
          className="flex-1 min-w-[155px] font-sans"
          ariaLabel="选择SCARA动作组"
          options={filteredActions.map((a, i) => ({
            value: a.id,
            badge: a.group === 'onboard' ? `A${i}` : String(i + 1),
            label: a.name,
            meta: `${a.steps.length}步`,
          }))}
        />
        <button
          type="button"
          disabled={!realRunState.running && !canRealExec}
          onClick={onRunActionReal}
          className={`wb-btn !py-0.5 !px-2 text-[9.5px] font-black shrink-0 ${
            realRunState.running || canRealExec ? 'wb-btn-primary' : ''
          }`}
          title={
            realRunState.running
              ? '立即中止当前实机序列并发送停轨指令'
              : activeAction?.nativeExec
                ? `下发板载原生指令 (${activeAction.nativeExec.kind})`
                : '全段预检后按步顺序向 H7 下发 XY + 270°储物盘联控'
          }
        >
          {realRunState.running ? <Square className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
          <span>{realRunState.running ? '中止' : '实机运行'}</span>
        </button>
        <button
          type="button"
          onClick={onTogglePlay}
          className={`wb-btn !py-0.5 !px-1.5 text-[9.5px] shrink-0 ${playing ? 'wb-btn-primary' : 'wb-btn-cyan'}`}
          title="播放/暂停 4DOF 动作组步进演练"
        >
          {playing ? <ConPauseIcon className="w-2.5 h-2.5" /> : <ConPlayIcon className="w-2.5 h-2.5" />}
          <span>{playing ? '暂停' : '演练'}</span>
        </button>
        <button
          type="button"
          onClick={onCycleSpeed}
          className="wb-btn !py-0.5 !px-1 text-[9px] font-mono-num shrink-0"
          title="切换 4DOF 演练倍速 (0.5× / 1× / 2×)"
        >
          {speedScale}×
        </button>
        <div className="con-tool-strip !shadow-none !border-2 shrink-0">
          <button type="button" onClick={onPrevStep} className="con-tool-cell !h-[22px] !min-w-[20px]" title="上一步">
            <ChevronLeft className="w-3 h-3" />
          </button>
          <button type="button" onClick={onNextStep} className="con-tool-cell !h-[22px] !min-w-[20px]" title="下一步">
            <ChevronRight className="w-3 h-3" />
          </button>
          <button type="button" onClick={onResetStep} className="con-tool-cell !h-[22px] !min-w-[20px]" title="复位到第 1 步">
            <ConResetIcon className="w-2.5 h-2.5" />
          </button>
        </div>
        <button
          type="button"
          disabled={!canRealExec}
          onClick={onToggleSingleStepLock}
          className={`wb-btn !py-0.5 !px-1.5 text-[9px] shrink-0 ${singleStepUnlocked ? 'wb-btn-primary' : ''}`}
          title={
            canRealExec
              ? '安全锁：开启后每步右侧显示「直发」按钮，可逐点控制实机 XY+储物盘'
              : '连接 H7 且非遥控接管态下可解锁单步直发'
          }
        >
          {singleStepUnlocked ? <Unlock className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5" />}
          <span>{singleStepUnlocked ? '开' : '锁'}</span>
        </button>
        <span
          className="font-mono-num text-[9.5px] font-black px-1 py-0.5 border shrink-0 whitespace-nowrap"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: overrideActive ? 'var(--accent-text)' : 'var(--text-primary)',
          }}
        >
          {overrideActive ? '预览' : `${safeStepIdx + 1}/${activeAction?.steps.length ?? 0}`}
        </span>
      </div>

      {/* 动作组步进序列清单（custom 动作支持内联编辑与 IK 安全校验） */}
      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1">
        {activeAction?.source === 'custom' && (
          <div
            className="p-1 border-2 flex items-center gap-1 shrink-0"
            style={{ backgroundColor: 'var(--color-ink)', borderColor: 'var(--color-gold)' }}
          >
            <input
              type="text"
              value={activeAction.name}
              onChange={(e) => onRenameCustomAction(activeAction.id, e.target.value)}
              className="flex-1 min-w-0 px-1.5 py-0.5 text-[9.5px] font-black border"
              style={{
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border-strong)',
              }}
              aria-label="自定义动作组名称"
            />
            <button
              type="button"
              onClick={() => onAddCustomStep(activeAction.id, displayXMm, displayYMm)}
              className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[8.5px] shrink-0"
              title="抓取当前仿真或实机末端 XY 快速新增一步"
            >
              +添步(当前XY)
            </button>
            <button
              type="button"
              onClick={() => onDeleteCustomAction(activeAction.id)}
              className="wb-btn wb-btn-primary !py-0.5 !px-1 text-[8.5px] shrink-0"
              title="删除该自定义动作组"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
        )}

        {activeAction?.steps.map((st, idx) => {
          const isAct = !overrideActive && idx === safeStepIdx;
          const isRealStep = realRunState.running && realRunState.stepIdx === idx;
          const isCustom = activeAction.source === 'custom';
          const stepIk = isCustom ? solveScara21IK(st.x_mm, st.y_mm, activeAction.branch) : null;
          const stepUnsafe = Boolean(stepIk && !stepIk.safe);

          if (isCustom) {
            return (
              <div
                key={`${st.step}-${idx}`}
                className="p-1 border-2 flex flex-col gap-1 text-[9px] font-mono-num"
                style={{
                  backgroundColor: isAct ? 'rgba(204,0,0,0.08)' : 'var(--bg-surface)',
                  borderColor: stepUnsafe || isAct ? 'var(--color-poster-red)' : 'var(--border-strong)',
                }}
              >
                <div className="flex items-center gap-1">
                  <button
                    ref={(el) => {
                      stepBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => onSelectStep(idx)}
                    className="px-1 py-0.5 text-[8.5px] font-black shrink-0 cursor-pointer"
                    style={{
                      backgroundColor: stepUnsafe ? 'var(--color-poster-red)' : isAct ? 'var(--color-gold)' : 'var(--color-ink)',
                      color: stepUnsafe ? 'var(--color-aged-paper)' : isAct ? 'var(--color-ink)' : 'var(--color-aged-paper)',
                    }}
                    title="点击预览该步姿态"
                  >
                    #{String(st.step).padStart(2, '0')}
                  </button>
                  <input
                    type="text"
                    value={st.label}
                    onChange={(e) => onUpdateCustomStep(activeAction.id, idx, { label: e.target.value })}
                    className="flex-1 min-w-0 px-1 py-0.5 text-[9px] font-sans font-bold border"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                    aria-label={`第${st.step}步名称`}
                  />
                  {singleStepUnlocked && (
                    <button
                      type="button"
                      disabled={!canRealExec || realRunState.running || stepUnsafe}
                      onClick={() => onSendSingleStep(st, idx)}
                      className="wb-btn wb-btn-cyan !py-0.5 !px-1 text-[8.5px] shrink-0"
                      title={stepUnsafe ? `不可达：${stepIk?.reason}` : `单步直发 #${st.step}`}
                    >
                      直发
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={activeAction.steps.length <= 1}
                    onClick={() => onDeleteCustomStep(activeAction.id, idx)}
                    className="wb-btn !py-0.5 !px-1 text-[8.5px] shrink-0"
                    title="删除该步（至少保留 1 步）"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <label className="flex items-center gap-0.5">
                    <span style={{ color: 'var(--text-muted)' }}>X</span>
                    <input
                      type="number"
                      step={5}
                      value={st.x_mm}
                      onChange={(e) => onUpdateCustomStep(activeAction.id, idx, { x_mm: Number(e.target.value) })}
                      className="w-[46px] px-1 py-0.5 border text-[9px]"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                  <label className="flex items-center gap-0.5">
                    <span style={{ color: 'var(--text-muted)' }}>Y</span>
                    <input
                      type="number"
                      step={5}
                      value={st.y_mm}
                      onChange={(e) => onUpdateCustomStep(activeAction.id, idx, { y_mm: Number(e.target.value) })}
                      className="w-[46px] px-1 py-0.5 border text-[9px]"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                  <select
                    value={st.traySlot}
                    onChange={(e) => onUpdateCustomStep(activeAction.id, idx, { traySlot: Number(e.target.value) as 0 | 1 | 2 | 3 })}
                    className="px-1 py-0.5 border text-[9px]"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                    aria-label={`第${st.step}步储物盘槽位`}
                  >
                    <option value={0}>0°避</option>
                    <option value={1}>S1(90)</option>
                    <option value={2}>S2(180)</option>
                    <option value={3}>S3(270)</option>
                  </select>
                  <label className="flex items-center gap-0.5 ml-auto">
                    <span style={{ color: 'var(--text-muted)' }}>停</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0.05}
                      value={st.dwell_s}
                      onChange={(e) => onUpdateCustomStep(activeAction.id, idx, { dwell_s: Number(e.target.value) })}
                      className="w-[38px] px-1 py-0.5 border text-[9px]"
                      style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)', borderColor: 'var(--border-subtle)' }}
                    />
                  </label>
                </div>
                {stepUnsafe && (
                  <div className="text-[8.5px] font-sans font-bold" style={{ color: 'var(--color-poster-red)' }}>
                    ⚠ {stepIk?.reason}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div key={`${st.step}-${idx}`} className="flex items-stretch gap-1">
              <button
                ref={(el) => {
                  stepBtnRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => onSelectStep(idx)}
                className="flex-1 min-w-0 px-1.5 py-0.5 border-2 flex items-center justify-between gap-1.5 text-[10px] font-mono-num cursor-pointer transition-colors"
                style={
                  isAct || isRealStep
                    ? {
                        backgroundColor: isRealStep ? '#166534' : 'var(--color-poster-red)',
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
                <span className="flex items-center gap-1 min-w-0 truncate">
                  <span
                    className="px-1 text-[9px] font-black shrink-0"
                    style={
                      isAct || isRealStep
                        ? { backgroundColor: 'var(--color-gold)', color: 'var(--color-ink)' }
                        : { backgroundColor: 'var(--color-ink)', color: 'var(--color-aged-paper)' }
                    }
                  >
                    #{String(st.step).padStart(2, '0')}
                  </span>
                  <span className="font-sans font-black truncate">{st.label}</span>
                </span>
                <span className="shrink-0 text-[9px] opacity-90">
                  ({Math.round(st.x_mm)},{Math.round(st.y_mm)})·{st.traySlot === 0 ? '0°' : `S${st.traySlot}`}
                </span>
              </button>
              {singleStepUnlocked && (
                <button
                  type="button"
                  disabled={!canRealExec || realRunState.running}
                  onClick={() => onSendSingleStep(st, idx)}
                  className="wb-btn wb-btn-cyan !py-0.5 !px-1.5 text-[9px] shrink-0"
                  title={`安全校验后单步直发 #${st.step} (${st.x_mm}, ${st.y_mm})mm · 盘S${st.traySlot}`}
                >
                  直发
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
