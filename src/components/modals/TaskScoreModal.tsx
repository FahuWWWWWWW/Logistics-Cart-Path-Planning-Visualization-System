import React from 'react';
import { COLOR_CODE, ParsedTaskCode, RING_SCORE_DESC } from '../../utils/taskCode';
import { RaceStats } from '../../hooks/useRaceStats';

interface TaskScoreModalProps {
  isOpen: boolean;
  onClose: () => void;
  taskCode: string;
  taskInfo: ParsedTaskCode | null;
  stats: RaceStats;
  onTaskCodeChange: (code: string) => void;
  onResetStats: () => void;
}

const TaskScoreModal: React.FC<TaskScoreModalProps> = ({
  isOpen,
  onClose,
  taskCode,
  taskInfo,
  stats,
  onTaskCodeChange,
  onResetStats,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)', backdropFilter: 'blur(3px)' }}
      onClick={onClose}
    >
      <div
        className="wb-panel w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            任务码解析与比赛计分
          </h3>
          <button onClick={onClose} className="wb-btn text-xs py-1 px-2">
            关闭
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* 任务码输入 */}
          <div className="wb-card p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="wb-label mb-0">二维码任务码（格式 ABC+DEF+GHI+JKL）</label>
              <button
                onClick={() => onTaskCodeChange('156+123+516+231')}
                className="wb-btn text-[10px] py-0.5 px-2"
              >
                填入示例
              </button>
            </div>
            <input
              type="text"
              value={taskCode}
              onChange={(e) => onTaskCodeChange(e.target.value)}
              placeholder="例如 156+123+516+231"
              className="wb-input font-mono-num"
            />

            {taskInfo && !taskInfo.valid && taskCode.trim() && (
              <div className="text-xs" style={{ color: 'var(--danger)' }}>
                {taskInfo.error}
              </div>
            )}

            {taskInfo && taskInfo.valid && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {[
                  { title: '第一批（粗加工→暂存一层）', batch: taskInfo.batch1 },
                  { title: '第二批（粗加工→暂存码垛）', batch: taskInfo.batch2 },
                ].map(({ title, batch }) => (
                  <div
                    key={title}
                    className="p-2.5 rounded-md border space-y-1.5"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {title}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        颜色:
                      </span>
                      {batch.colorIds.map((cid, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold text-white"
                          style={{ backgroundColor: COLOR_CODE[String(cid)] || '#64748b' }}
                          title={batch.colors[i]}
                        >
                          {cid}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5 font-mono-num text-[11px]">
                      <span className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                        靶位:
                      </span>
                      {batch.positions.map((pos, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 rounded border text-[10px] font-semibold"
                          style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                        >
                          环{pos}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 实时计分卡 */}
          <div className="wb-card p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                实车上报计分统计 (GRABBED / PLACED)
              </span>
              <button onClick={onResetStats} className="wb-btn text-[10px] py-0.5 px-2">
                清零
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2 text-center font-mono-num">
              <div className="p-2 rounded-md border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--accent)' }}>
                  {stats.grabCount}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  夹取次
                </div>
              </div>
              <div className="p-2 rounded-md border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--success)' }}>
                  {stats.placeCount}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  放置次
                </div>
              </div>
              <div className="p-2 rounded-md border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--warning)' }}>
                  {stats.ringScore}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  环数分
                </div>
              </div>
              <div className="p-2 rounded-md border" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
                <div className="text-lg font-bold" style={{ color: 'var(--accent)' }}>
                  {stats.total}
                </div>
                <div className="text-[10px] font-sans" style={{ color: 'var(--text-secondary)' }}>
                  总得分
                </div>
              </div>
            </div>

            {/* 环数分规则速查 */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {RING_SCORE_DESC.map((item) => (
                <span
                  key={item.level}
                  className="px-2 py-0.5 rounded text-[10px] font-mono-num"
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
