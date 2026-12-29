import React, { useEffect } from 'react';
import { QrCode, Radio, RotateCcw, Target, X } from 'lucide-react';
import { COLOR_CODE, COLOR_MAP, ParsedTaskCode, RING_SCORE_DESC } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';

interface TaskScoreModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSerialConnected: boolean;
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  stats: RaceStats;
  onResetStats: () => void;
}

/**
 * 2027 任务码解析与比赛计分详情弹窗（与赛场监控 HUD 一致，严格由 MCU USB 真实上报驱动）
 */
const TaskScoreModal: React.FC<TaskScoreModalProps> = ({
  isOpen,
  onClose,
  isSerialConnected,
  taskCode,
  taskInfo,
  stats,
  onResetStats,
}) => {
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

  if (!isOpen) return null;

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="lucian-modal-panel hud-dock hud-corners w-full max-w-lg max-h-[85vh] rounded-[6px] flex flex-col overflow-hidden"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <span className="ef-tag">2027</span>
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              任务码解析与实车计分
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className={`wb-badge text-[10px] ${isSerialConnected ? 'wb-badge-success' : ''}`}>
              <Radio className="w-3 h-3" />
              {isSerialConnected ? 'MCU 在线' : 'MCU 离线'}
            </span>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-[var(--bg-hover)]" style={{ color: 'var(--text-secondary)' }}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* 01 · MCU 上报的 2027 任务码 */}
          <div className="wb-card p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                <QrCode className="w-3.5 h-3.5" style={{ color: 'var(--accent-text)' }} />
                <span>二维码串口任务码（2027 四组 1~6 规范）</span>
              </div>
              <span className={`wb-badge text-[10px] ${taskInfo?.valid ? 'wb-badge-success' : ''}`}>
                {taskInfo?.valid ? '已同步' : taskCode ? '格式异常' : '等待上报'}
              </span>
            </div>

            <div
              className="px-3 py-2.5 rounded-xl border text-center font-mono-num text-lg font-bold tracking-[0.14em]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: taskInfo?.valid ? 'var(--accent-border)' : 'var(--border-subtle)',
                color: taskInfo?.valid ? 'var(--accent-text)' : 'var(--text-muted)',
              }}
            >
              {taskCode || '--- + --- + --- + ---'}
            </div>

            {taskInfo && !taskInfo.valid && taskCode.trim() && (
              <div
                className="text-xs px-2.5 py-2 rounded-xl border"
                style={{ backgroundColor: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                {taskInfo.error}
              </div>
            )}

            {taskInfo && taskInfo.valid ? (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                {[
                  { title: '第一批（粗加工→暂存一层）', batch: taskInfo.batch1 },
                  { title: '第二批（粗加工→暂存码垛）', batch: taskInfo.batch2 },
                ].map(({ title, batch }) => (
                  <div
                    key={title}
                    className="p-2.5 rounded-xl border space-y-2"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {title}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        物块:
                      </span>
                      {batch.colorIds.map((cid, i) => {
                        const key = String(cid);
                        return (
                          <span
                            key={i}
                            className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-bold font-mono-num border border-white/25"
                            style={{
                              backgroundColor: batch.colorHexes[i] || COLOR_CODE[key] || '#64748b',
                              color: key === '2' ? '#0b0e14' : '#ffffff',
                            }}
                            title={`物块颜色：${batch.colors[i]}`}
                          >
                            {cid}
                          </span>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                      <span className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                        位号:
                      </span>
                      {batch.positions.map((posId, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-bold font-mono-num border"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-strong)',
                            color: 'var(--text-primary)',
                          }}
                          title={`目标位号 #${posId}（非颜色定义）`}
                        >
                          {posId}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : !taskCode ? (
              <div className="text-[11px] text-center py-1" style={{ color: 'var(--text-muted)' }}>
                连接二维码串口模块（9600 ASCII）扫码后自动更新并直通下发给 STM32H7
              </div>
            ) : null}

            {/* 2027 6 色编码图例 */}
            <div className="flex flex-wrap gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {Object.entries(COLOR_MAP).map(([id, name]) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-num"
                  style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: COLOR_CODE[id] }}
                  />
                  {id}:{name}
                </span>
              ))}
            </div>
          </div>

          {/* 02 · MCU 实时上报计分卡 */}
          <div className="wb-card p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Target className="w-3.5 h-3.5" style={{ color: 'var(--accent-text)' }} />
                <span>实车计分 (TELEMETRY + GRABBED/PLACED)</span>
              </div>
              <button onClick={onResetStats} className="wb-btn text-[10px] py-0.5 px-2">
                <RotateCcw className="w-3 h-3" />
                <span>清零</span>
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2 text-center font-mono-num">
              <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                  {isSerialConnected || stats.grabCount > 0 ? stats.grabCount : '--'}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  夹取次
                </div>
              </div>
              <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--success)' }}>
                  {isSerialConnected || stats.placeCount > 0 ? stats.placeCount : '--'}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  放置次
                </div>
              </div>
              <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--cyan)' }}>
                  {isSerialConnected || stats.ringScore > 0 ? `+${stats.ringScore}` : '--'}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  环数分
                </div>
              </div>
              <div className="p-2 rounded-xl border" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--accent-text)' }}>
                  {isSerialConnected || stats.total > 0 ? stats.total : '--'}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-secondary)' }}>
                  总得分
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {RING_SCORE_DESC.map((item) => (
                <span
                  key={item.level}
                  className="px-2 py-0.5 rounded-full text-[10px] font-mono-num"
                  style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  {item.label}: <strong style={{ color: item.color }}>{item.score}</strong>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TaskScoreModal;
