import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface SectionErrorBoundaryProps {
  /** 模块可读名称，如「视觉与 SCARA 联调台」「实时定位地图」 */
  name: string;
  /** 可选紧凑样式（适合侧栏卡片或顶/底细条） */
  compact?: boolean;
  children: React.ReactNode;
}

interface SectionErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

const CHUNK_RELOAD_KEY = 'gc2027_chunk_reload_ts';
const CHUNK_RELOAD_COOLDOWN_MS = 15000;

function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as Error | undefined)?.message || err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \d+ failed|Unable to preload CSS/i.test(
    msg
  );
}

/**
 * 模块/卡片级错误边界：
 * 任何新加入的调试工作台、图表或第三方面板发生运行时异常时，
 * 只会在自身容器内降级显示「重试」，绝不导致急停按钮、巨字任务码或主工作台白屏。
 * 若命中 OTA/发版切版导致的旧懒加载 chunk 失效，带 15s 防死循环保护自动整页刷新恢复。
 */
export class SectionErrorBoundary extends React.Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  constructor(props: SectionErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): SectionErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[SectionErrorBoundary:${this.props.name}]`, error, info.componentStack);
    if (isChunkLoadError(error) && typeof window !== 'undefined') {
      try {
        const lastTs = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
        const now = Date.now();
        if (!Number.isFinite(lastTs) || now - lastTs > CHUNK_RELOAD_COOLDOWN_MS) {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
          window.location.reload();
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  private handleRetry = () => {
    if (isChunkLoadError(this.state.error) && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const chunkError = isChunkLoadError(this.state.error);

    if (this.props.compact) {
      return (
        <div
          className="wb-card p-3 flex items-center justify-between gap-2 text-xs"
          style={{ borderColor: 'var(--danger)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--danger)' }} />
            <div className="min-w-0">
              <div className="font-semibold truncate" style={{ color: 'var(--danger)' }}>
                {chunkError
                  ? `「${this.props.name}」检测到版本已更新，需刷新页面`
                  : `「${this.props.name}」发生异常（已隔离，不影响核心链路）`}
              </div>
              <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                {this.state.error?.message || '未知运行时错误'}
              </div>
            </div>
          </div>
          <button onClick={this.handleRetry} className="wb-btn shrink-0 !py-1 !px-2 text-[11px]">
            <RotateCcw className="w-3 h-3" />
            <span>{chunkError ? '刷新' : '重载'}</span>
          </button>
        </div>
      );
    }

    return (
      <div
        className="flex-1 min-h-0 flex items-center justify-center p-6"
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
        <div
          className="wb-card p-5 max-w-md w-full space-y-3"
          style={{ borderColor: 'var(--danger)' }}
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0" style={{ color: 'var(--danger)' }} />
            <div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {chunkError
                  ? `「${this.props.name}」版本已更新`
                  : `「${this.props.name}」模块异常已隔离`}
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {chunkError
                  ? '页面内存仍指向旧版模块文件，请刷新页面加载最新版本'
                  : '急停、串口通信、任务码与其他工作台均保持正常运行'}
              </p>
            </div>
          </div>
          <pre
            className="text-[11px] font-mono p-2.5 rounded overflow-auto max-h-32"
            style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--danger)' }}
          >
            {this.state.error?.message || '未知运行时错误'}
          </pre>
          <div className="flex justify-end">
            <button onClick={this.handleRetry} className="wb-btn wb-btn-active">
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{chunkError ? '刷新加载最新版本' : '重试加载该模块'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default SectionErrorBoundary;
