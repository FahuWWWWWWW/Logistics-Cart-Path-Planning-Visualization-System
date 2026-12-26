import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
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
  { id: 'READY', label: '就绪待命' },
  { id: 'NAVIGATING', label: '底盘巡航' },
  { id: 'VISION_ALIGN', label: '视觉对准' },
  { id: 'ARM_PICK', label: '机械臂夹取' },
  { id: 'ARM_PLACE', label: '机械臂放置' },
  { id: 'DONE', label: '完赛收官' },
] as const;

/**
 * 整车赛场状态机联锁流程图与人工接管恢复面板
 */
export const FsmInterlockFlowCard: React.FC = () => {
  const { serial } = useComm();
  const { pushToast } = useAppToast();
  const fsm = useFsmState();
  const telemetry = useTelemetrySnapshot();

  const currentState = (fsm?.state || (telemetry.matchPhase === 3 ? 'FAULT' : telemetry.matchPhase === 2 ? 'NAVIGATING' : 'READY')).toUpperCase();
  const isFault = currentState === 'FAULT' || telemetry.matchPhase === 3;
  const isPaused = currentState === 'PAUSED';
  const isBlocked = Boolean(fsm?.blockedBy);

  const sendFsmCmd = async (cmd: string, label: string) => {
    try {
      await serial.client.sendFrame('FSM_CMD', { cmd });
      pushToast(`已下发状态机指令：${label}`, 'info');
    } catch (err: any) {
      pushToast(`状态机指令失败: ${err?.message ?? err}`, 'error');
    }
  };

  return (
    <div className="wb-card hud-corners p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="ef-tag">FSM</span>
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            整车全流程联锁状态机（底盘 ↔ 视觉 ↔ SCARA）
          </span>
        </div>
        <span
          className={`wb-badge text-[10px] ${
            isFault
              ? 'wb-badge-danger'
              : isPaused || isBlocked
                ? 'wb-badge-warning'
                : 'wb-badge-success'
          }`}
        >
          {currentState}
        </span>
      </div>

      {/* 6 阶段流水线可视化 */}
      <div className="flex flex-wrap items-center gap-1.5 py-1">
        {FSM_STAGES.map((stage, idx) => {
          const active = currentState === stage.id;
          return (
            <React.Fragment key={stage.id}>
              <div
                className="px-2.5 py-1.5 rounded-xl border flex items-center gap-1.5 font-mono-num text-[11px] transition-colors"
                style={{
                  backgroundColor: active
                    ? isBlocked
                      ? 'var(--warning-soft)'
                      : 'var(--accent-soft)'
                    : 'var(--bg-surface)',
                  borderColor: active
                    ? isBlocked
                      ? 'var(--warning)'
                      : 'var(--accent)'
                    : 'var(--border-subtle)',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  fontWeight: active ? 700 : 500,
                }}
              >
                <span className="text-[9px] opacity-65">0{idx + 1}</span>
                <span className="font-sans">{stage.label}</span>
              </div>
              {idx < FSM_STAGES.length - 1 && (
                <ArrowRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* 当前段、子步骤、阻塞告警与耗时 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono-num">
        <div
          className="p-2.5 rounded-xl border"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>当前段号 / 子步骤</div>
          <div className="text-xs font-bold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
            {fsm ? `S${fsm.stepIdx + 1} · ${fsm.subStep || '运行中'}` : '待命'}
          </div>
        </div>

        <div
          className="p-2.5 rounded-xl border"
          style={{
            backgroundColor: isFault ? 'var(--danger-soft)' : isBlocked ? 'var(--warning-soft)' : 'var(--bg-surface)',
            borderColor: isFault ? 'var(--danger)' : isBlocked ? 'var(--warning)' : 'var(--border-subtle)',
          }}
        >
          <div className="text-[10px] font-sans flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            {(isFault || isBlocked) && <AlertTriangle className="w-3 h-3" style={{ color: isFault ? 'var(--danger)' : 'var(--warning)' }} />}
            <span>联锁阻塞 / 保护原因</span>
          </div>
          <div
            className="text-xs font-bold mt-0.5 truncate"
            style={{ color: isFault ? 'var(--danger)' : isBlocked ? 'var(--warning)' : 'var(--success)' }}
          >
            {fsm?.blockedBy || fsm?.errorMsg || (isFault ? '急停/硬件保护' : '畅通无阻塞')}
          </div>
        </div>

        <div
          className="p-2.5 rounded-xl border"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>当前步骤驻留耗时</div>
          <div className="text-xs font-bold mt-0.5" style={{ color: 'var(--cyan)' }}>
            {fsm ? `${(fsm.elapsedMs / 1000).toFixed(2)} s` : '0.00 s'}
          </div>
        </div>
      </div>

      {/* 人工接管与恢复动作条 */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <button
          disabled={!serial.isConnected}
          onClick={() => sendFsmCmd('PAUSE', '暂停 FSM')}
          className="wb-btn text-[11px]"
        >
          <Pause className="w-3.5 h-3.5" />
          <span>暂停</span>
        </button>
        <button
          disabled={!serial.isConnected}
          onClick={() => sendFsmCmd('RECOVER', '清除阻塞并恢复就绪')}
          className="wb-btn wb-btn-primary text-[11px]"
        >
          <Play className="w-3.5 h-3.5" />
          <span>一键恢复就绪</span>
        </button>
        <button
          disabled={!serial.isConnected}
          onClick={() => sendFsmCmd('SKIP_STEP', '人工跳过当前卡死步骤')}
          className="wb-btn text-[11px]"
        >
          <SkipForward className="w-3.5 h-3.5" />
          <span>人工跳步</span>
        </button>
        <button
          disabled={!serial.isConnected}
          onClick={serial.emergencyStop}
          className="wb-btn wb-btn-danger text-[11px]"
        >
          <OctagonAlert className="w-3.5 h-3.5" />
          <span>急停保护</span>
        </button>
        {serial.isMockSession && (
          <button
            onClick={() => sendFsmCmd('SIM_BLOCK', '模拟视觉等待阻塞')}
            className="wb-btn text-[11px] ml-auto"
            style={{ color: 'var(--warning)' }}
            title="在虚拟下位机中模拟卡在 VISION_ALIGN / WAIT_ARM_OFFSET，验证阻塞定位与一键恢复"
          >
            <Wrench className="w-3 h-3" />
            <span>模拟卡死阻塞</span>
          </button>
        )}
      </div>
    </div>
  );
};
