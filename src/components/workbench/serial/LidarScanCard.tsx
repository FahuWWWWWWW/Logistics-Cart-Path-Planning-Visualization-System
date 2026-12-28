import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Grid,
  Play,
  Radar,
  Send,
  Trash2,
} from 'lucide-react';
import { LidarScanUiController, LidarUiStage } from '../../../hooks/useLidarScanUi';

interface LidarScanCardProps {
  lidar: LidarScanUiController;
}

const MICRO_STEPS = [
  { id: 'ext', code: '01', label: '伸舵机' },
  { id: 'scan', code: '02', label: '14圈锁果' },
  { id: 'map', code: '03', label: '转置填障' },
  { id: 'plan', code: '04', label: '0碰重算' },
  { id: 'send', code: '05', label: 'RAM放行' },
] as const;

function getActiveMicroStep(stage: LidarUiStage): number {
  switch (stage) {
    case 'extending':
      return 0;
    case 'scanning':
      return 1;
    case 'wait_confirm':
      return 3;
    case 'auto_sent':
      return 4;
    case 'fallback':
      return 1;
    default:
      return -1;
  }
}

function getStageBadge(stage: LidarUiStage, frameCount: number): {
  text: string;
  bg: string;
  fg: string;
} {
  switch (stage) {
    case 'extending':
      return { text: '伸出舵机', bg: 'var(--color-gold)', fg: 'var(--color-ink)' };
    case 'scanning':
      return {
        text: `扫描 ${String(frameCount).padStart(2, '0')}/14`,
        bg: 'var(--color-poster-red)',
        fg: 'var(--color-aged-paper)',
      };
    case 'wait_confirm':
      return { text: '待确认放行', bg: 'var(--color-gold)', fg: 'var(--color-ink)' };
    case 'auto_sent':
      return { text: '已重算就绪', bg: 'var(--color-aged-paper)', fg: 'var(--color-ink)' };
    case 'fallback':
      return { text: '兜底默认', bg: 'var(--color-poster-red)', fg: 'var(--color-aged-paper)' };
    default:
      return { text: 'IDLE 待命', bg: 'transparent', fg: 'var(--color-gold)' };
  }
}

/**
 * 03 · 启停区 CYQM 雷达扫障卡片（实车联调独立隔离卡片）
 * - 默认展开紧凑态、支持折叠
 * - 涵盖自动/调试确认双模式、5 步微流程条、转置坐标/5×5 蛇形格明细表、离线 14 圈演练与 5×5 图层开关
 */
export const LidarScanCard: React.FC<LidarScanCardProps> = ({ lidar }) => {
  const [collapsed, setCollapsed] = useState(false);

  const badge = getStageBadge(lidar.stage, lidar.frameCount);
  const activeIdx = getActiveMicroStep(lidar.stage);
  const isBusy = lidar.stage === 'extending' || lidar.stage === 'scanning';
  const scan = lidar.lastScan;

  return (
    <div
      className="border-[3px] overflow-hidden text-xs"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: '4px 4px 0 var(--border-strong)',
      }}
    >
      {/* 墨黑红边报头 */}
      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b-[3px]"
        style={{
          backgroundColor: 'var(--color-ink)',
          borderBottomColor: 'var(--color-poster-red)',
          color: 'var(--color-aged-paper)',
        }}
      >
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
        >
          <span
            className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-wider con-angle-neg3 shrink-0"
            style={{ backgroundColor: 'var(--color-poster-red)', color: 'var(--color-aged-paper)' }}
          >
            LIDAR
          </span>
          <Radar className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--color-gold)' }} />
          <span className="font-display font-black text-[11px] tracking-wide truncate">
            启停区 CYQM 雷达扫障
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="px-1.5 py-0.5 font-mono-num text-[9.5px] font-black tracking-wider"
            style={{
              backgroundColor: badge.bg,
              color: badge.fg,
              border: badge.bg === 'transparent' ? '1.5px solid var(--color-gold)' : 'none',
            }}
          >
            {badge.text}
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-0.5 hover:opacity-80"
            title={collapsed ? '展开雷达扫障面板' : '折叠雷达扫障面板'}
          >
            {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-2.5 space-y-2.5">
          {/* 双模式切换：赛场自动 vs 调试确认 */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold shrink-0" style={{ color: 'var(--text-muted)' }}>
              触发策略
            </span>
            <div className="wb-segmented flex-1 grid grid-cols-2">
              <button
                type="button"
                onClick={() => lidar.setMode('auto')}
                className={`wb-seg-btn !py-0.5 !px-1.5 !text-[10px] ${lidar.mode === 'auto' ? 'active' : ''}`}
                title="赛场自动模式：收到 LIDAR_SCAN 后自动重算 8 段路径并 RAM 快发"
              >
                赛场自动放行
              </button>
              <button
                type="button"
                onClick={() => lidar.setMode('confirm')}
                className={`wb-seg-btn !py-0.5 !px-1.5 !text-[10px] ${lidar.mode === 'confirm' ? 'active' : ''}`}
                title="调试确认模式：收到扫描结果先在主地图高亮避障预演，核对后人工点放行"
              >
                调试确认放行
              </button>
            </div>
          </div>

          {/* 5 步微流程进度条 */}
          <div className="grid grid-cols-5 gap-1 font-mono-num">
            {MICRO_STEPS.map((st, idx) => {
              const isCur = idx === activeIdx;
              const isDone = activeIdx > idx || (lidar.stage === 'auto_sent' && idx <= 4);
              const isFallback = lidar.stage === 'fallback' && idx === 1;
              const bg = isFallback
                ? 'var(--color-poster-red)'
                : isCur
                  ? lidar.stage === 'wait_confirm'
                    ? 'var(--color-gold)'
                    : 'var(--color-poster-red)'
                  : isDone
                    ? 'var(--color-ink)'
                    : 'var(--bg-elevated)';
              const fg =
                isFallback || (isCur && lidar.stage !== 'wait_confirm')
                  ? 'var(--color-aged-paper)'
                  : isCur && lidar.stage === 'wait_confirm'
                    ? 'var(--color-ink)'
                    : isDone
                      ? 'var(--color-gold)'
                      : 'var(--text-muted)';

              return (
                <div
                  key={st.id}
                  className="px-1 py-1 border-2 text-center leading-tight"
                  style={{
                    backgroundColor: bg,
                    borderColor: 'var(--border-strong)',
                    color: fg,
                  }}
                >
                  <div className="text-[8.5px] font-display font-black opacity-75">{st.code}</div>
                  <div className="text-[9.5px] font-sans font-black truncate mt-0.5">{st.label}</div>
                </div>
              );
            })}
          </div>

          {/* 障碍明细紧凑硬边表 */}
          {scan ? (
            <div
              className="border-2 overflow-hidden font-mono-num"
              style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <div
                className="px-2 py-1 flex items-center justify-between text-[9.5px] font-black border-b-2"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>
                  区 P{scan.payload.zone} · SEQ #{scan.payload.scan_seq}
                </span>
                <span style={{ color: scan.blockedEdges.length > 0 ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                  阻断 {scan.blockedEdges.length > 0 ? scan.blockedEdges.join(' / ') : '0 条'}
                </span>
              </div>

              {scan.items.length > 0 ? (
                <div className="divide-y" style={{ borderColor: 'var(--border-strong)' }}>
                  {scan.items.map((item) => (
                    <div
                      key={item.id}
                      className="px-2 py-1 flex items-center justify-between gap-1.5 text-[10px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="px-1 py-0.5 text-[9px] font-black shrink-0"
                          style={{
                            backgroundColor: 'var(--color-ink)',
                            color: 'var(--color-gold)',
                          }}
                        >
                          #{item.raw.grid === 255 ? 'FF' : item.raw.grid}
                        </span>
                        <span
                          className="px-1 py-0.5 text-[9px] font-black shrink-0"
                          style={{
                            backgroundColor: item.edgeId ? 'var(--color-poster-red)' : 'var(--bg-surface)',
                            color: item.edgeId ? 'var(--color-aged-paper)' : 'var(--text-muted)',
                          }}
                        >
                          {item.edgeId ?? '未映'}
                        </span>
                        <span className="truncate text-[9.5px]" style={{ color: 'var(--text-primary)' }}>
                          ({item.raw.x_mm},{item.raw.y_mm})→({item.world.x.toFixed(2)},{item.world.y.toFixed(2)})m
                        </span>
                      </div>
                      <span className="font-black shrink-0" style={{ color: 'var(--text-primary)' }}>
                        {item.raw.conf}%
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-2 py-1.5 text-[10px] font-sans" style={{ color: 'var(--text-muted)' }}>
                  本次 14 圈扫描有效无障碍（全场畅通）
                </div>
              )}

              {scan.warning && (
                <div
                  className="px-2 py-1 text-[10px] font-sans font-bold border-t-2"
                  style={{
                    backgroundColor: 'var(--color-poster-red)',
                    color: 'var(--color-aged-paper)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {scan.warning}
                </div>
              )}
            </div>
          ) : (
            <div
              className="px-2.5 py-2 border-2 text-[10px] leading-relaxed"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
              }}
            >
              以 <strong style={{ color: 'var(--text-primary)' }}>真实赛场 550/450/400</strong> 为唯一真值，优先按转置毫米坐标（
              <span className="font-mono-num">X_w=Y_r, Y_w=X_r</span>）判障，免疫启明默认 480mm 错位；可点下方离线演练。
            </div>
          )}

          {/* 调试确认态大号放行按钮 */}
          {lidar.stage === 'wait_confirm' && (
            <button
              type="button"
              onClick={lidar.confirmDispatch}
              className="wb-btn wb-btn-primary w-full justify-center !py-1.5 text-[11px]"
            >
              <Send className="w-3.5 h-3.5" />
              <span>确认下发 RAM 避障路线并放行</span>
            </button>
          )}

          {lidar.stage === 'auto_sent' && (
            <div
              className="px-2 py-1 border-2 flex items-center gap-1.5 text-[10px] font-black"
              style={{
                backgroundColor: 'var(--color-ink)',
                borderColor: 'var(--border-strong)',
                color: 'var(--color-gold)',
              }}
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">8 段避障路径已重算就绪（待新对话接真实 RAM 下发）</span>
            </div>
          )}

          {/* 底部操作条：模拟14圈扫障 + 5×5蛇形格图层开关 + 清空 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={lidar.triggerSimulatedScan}
              className="wb-btn wb-btn-cyan flex-1 justify-center !py-1 !px-2 text-[10.5px]"
              title="纯前端完整演练：舵机伸出 → 启停区 14 圈雷达扇波扫描 → 障碍靶标钉图与 8 段自动重规划"
            >
              <Play className="w-3 h-3" />
              <span>{isBusy ? `扫障中 ${lidar.frameCount}/14…` : '模拟启停区扫障'}</span>
            </button>

            <button
              type="button"
              onClick={() => lidar.setShowGrid5x5(!lidar.showGrid5x5)}
              className={`wb-btn !py-1 !px-2 text-[10.5px] shrink-0 ${lidar.showGrid5x5 ? 'wb-btn-active' : ''}`}
              title="在主地图叠加 CYQM 5×5 蛇形方格编号 (0~24)，核验转置坐标与 12 条走廊边"
            >
              <Grid className="w-3 h-3" />
              <span>5×5格</span>
            </button>

            <button
              type="button"
              disabled={isBusy && !scan}
              onClick={lidar.clearScan}
              className="wb-btn !py-1 !px-1.5 text-[10.5px] shrink-0"
              title="清空雷达扫障结果与地图障碍"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
