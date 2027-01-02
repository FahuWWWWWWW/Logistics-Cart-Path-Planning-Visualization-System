import React from 'react';
import {
  AlertTriangle,
  OctagonAlert,
  Pause,
  Play,
  SkipForward,
  Wrench,
} from 'lucide-react';
import { useComm } from '../../contexts/CommContext';
import { useAppToast } from '../../contexts/AppToastContext';
import { useFsmState, useTelemetrySnapshot } from '../../core/telemetryStore';

const FSM_STAGES = [
  { id: 'READY', code: '01', label: '就绪待命' },
  { id: 'NAVIGATING', code: '02', label: '底盘巡航' },
  { id: 'VISION_ALIGN', code: '03', label: '视觉对准' },
  { id: 'ARM_PICK', code: '04', label: '机械臂夹取' },
  { id: 'ARM_PLACE', code: '05', label: '机械臂放置' },
  { id: 'DONE', code: '06', label: '完赛收官' },
] as const;

/**
 * 整车赛场状态机联锁流程图与人工接管恢复面板（构成主义硬切箭头链版）
 */
export const FsmInterlockFlowCard: React.FC = () => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const fsm = useFsmState();
  const telemetry = useTelemetrySnapshot();

  const currentState = (
    fsm?.state ||
    (telemetry.matchPhase === 3 ? 'FAULT' : telemetry.matchPhase === 2 ? 'NAVIGATING' : 'READY')
  ).toUpperCase();
  const isFault = currentState === 'FAULT' || telemetry.matchPhase === 3;
  const isPaused = currentState === 'PAUSED';
  const isUnfolding = fsm?.blockedBy === 'ARM_UNFOLDING';
  const isBlocked = Boolean(fsm?.blockedBy) && !isUnfolding;
  const activeIdx = FSM_STAGES.findIndex((s) => s.id === currentState);

  const sendFsmCmd = async (cmd: string, label: string) => {
    try {
      await serial.client.sendFrame('FSM_CMD', { cmd });
      pushToast(`已下发状态机指令：${label}`, 'info');
    } catch (err: any) {
      pushToast(`状态机指令失败: ${err?.message ?? err}`, 'error');
    }
  };

  return (
    <div
      className="border-[3px] flex flex-col text-xs"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: '4px 4px 0 var(--border-strong)',
      }}
    >
      {/* 墨黑红边硬核报头（定高单行防折行） */}
      <div
        className="h-[36px] px-3 py-1 flex items-center justify-between gap-2 flex-nowrap overflow-hidden border-b-[3px]"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderBottomColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3 shrink-0"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
          >
            FSM
          </span>
          <span className="font-display font-black text-xs tracking-wide truncate min-w-0">
            整车全流程联锁状态机（底盘 ↔ 视觉 ↔ SCARA）
          </span>
        </div>
        <span
          className="w-[104px] text-center whitespace-nowrap px-2 py-0.5 font-display text-[10px] font-black tracking-wider shrink-0"
          style={{
            backgroundColor: isFault
              ? 'var(--color-poster-red)'
              : isPaused || isBlocked
                ? 'var(--color-gold)'
                : 'var(--color-aged-paper)',
            color: isFault ? 'var(--color-aged-paper)' : 'var(--color-ink)',
          }}
        >
          {currentState}
        </span>
      </div>

      <div className="p-2.5 space-y-2.5">
        {/* 6 阶段构成主义粗黑硬切箭头链 */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
          {FSM_STAGES.map((stage, idx) => {
            const active = currentState === stage.id;
            const passed = activeIdx > idx;
            const bg = active
              ? isBlocked
                ? 'var(--color-gold)'
                : 'var(--color-poster-red)'
              : passed
                ? 'var(--color-ink)'
                : 'var(--bg-elevated)';
            const fg = active
              ? isBlocked
                ? 'var(--color-ink)'
                : 'var(--color-aged-paper)'
              : passed
                ? 'var(--color-gold)'
                : 'var(--text-secondary)';

            return (
              <div
                key={stage.id}
                className="relative px-2 py-1.5 border-[2.5px] flex items-center justify-between gap-1 font-mono-num"
                style={{
                  backgroundColor: bg,
                  borderColor: 'var(--border-strong)',
                  color: fg,
                  boxShadow: active ? '2px 2px 0 var(--border-strong)' : 'none',
                }}
              >
                <div className="min-w-0">
                  <div className="text-[9px] font-display font-black opacity-75 leading-none">
                    STAGE {stage.code}
                  </div>
                  <div className="text-[11px] font-sans font-black truncate mt-0.5">
                    {stage.label}
                  </div>
                </div>
                {idx < FSM_STAGES.length - 1 && (
                  <span
                    className="text-[11px] font-black shrink-0 opacity-60"
                    aria-hidden="true"
                  >
                    ▸
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* 3 格紧凑等宽遥测槽 + 人工接管组合行 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono-num">
          <div
            className="px-2.5 py-1.5 border-2 flex items-center justify-between gap-2"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
          >
            <span className="text-[10px] font-sans font-bold shrink-0" style={{ color: 'var(--text-muted)' }}>
              当前段 / 子步
            </span>
            <span className="text-[11px] font-black truncate" style={{ color: 'var(--text-primary)' }}>
              {fsm ? `S${fsm.stepIdx + 1} · ${fsm.subStep || '运行中'}` : '待命'}
            </span>
          </div>

          <div
            className="px-2.5 py-1.5 border-2 flex items-center justify-between gap-2"
            style={{
              backgroundColor: isFault
                ? 'var(--color-poster-red)'
                : isBlocked
                  ? 'var(--color-gold)'
                  : 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: isFault ? 'var(--color-aged-paper)' : 'var(--text-primary)',
            }}
          >
            <span className="text-[10px] font-sans font-bold flex items-center gap-1 shrink-0 opacity-85">
              {(isFault || isBlocked) && <AlertTriangle className="w-3 h-3" />}
              <span>联锁状态</span>
            </span>
            <span className="text-[11px] font-black truncate">
              {isUnfolding
                ? '兜底展臂中 (ARM_UNFOLDING)'
                : fsm?.blockedBy || fsm?.errorMsg || (isFault ? '急停/硬件保护' : '畅通无阻塞')}
            </span>
          </div>

          <div
            className="px-2.5 py-1.5 border-2 flex items-center justify-between gap-2"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
          >
            <span className="text-[10px] font-sans font-bold shrink-0" style={{ color: 'var(--text-muted)' }}>
              步骤驻留
            </span>
            <span className="text-[11px] font-black tabular-nums" style={{ color: 'var(--accent-text)' }}>
              {fsm ? `${(fsm.elapsedMs / 1000).toFixed(2)} s` : '0.00 s'}
            </span>
          </div>
        </div>

        {/* 人工接管与恢复动作条 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            disabled={!serial.isConnected}
            onClick={() => sendFsmCmd('PAUSE', '暂停 FSM')}
            className="wb-btn !py-1 !px-2.5 text-[11px]"
          >
            <Pause className="w-3 h-3" />
            <span>暂停</span>
          </button>
          <button
            disabled={!serial.isConnected}
            onClick={() => sendFsmCmd('RECOVER', '清除阻塞并恢复就绪')}
            className="wb-btn wb-btn-primary !py-1 !px-2.5 text-[11px]"
          >
            <Play className="w-3 h-3" />
            <span>一键恢复就绪</span>
          </button>
          <button
            disabled={!serial.isConnected}
            onClick={() => sendFsmCmd('SKIP_STEP', '人工跳过当前卡死步骤')}
            className="wb-btn !py-1 !px-2.5 text-[11px]"
          >
            <SkipForward className="w-3 h-3" />
            <span>人工跳步</span>
          </button>
          <button
            disabled={!serial.isConnected}
            onClick={serial.emergencyStop}
            className="wb-btn wb-btn-danger !py-1 !px-2.5 text-[11px]"
          >
            <OctagonAlert className="w-3 h-3" />
            <span>急停保护</span>
          </button>
          {serial.isMockSession && (
            <button
              onClick={() => sendFsmCmd('SIM_BLOCK', '模拟视觉等待阻塞')}
              className="wb-btn wb-btn-cyan !py-1 !px-2.5 text-[11px] ml-auto"
              title="在虚拟下位机中模拟卡在 VISION_ALIGN / WAIT_ARM_OFFSET，验证阻塞定位与一键恢复"
            >
              <Wrench className="w-3 h-3" />
              <span>模拟卡死阻塞</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
