import React from 'react';

interface Props {
  children: React.ReactNode;
}
interface State {
  hasError: boolean;
  error?: Error;
}

export default class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  handleReset = () => this.setState({ hasError: false, error: undefined });

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center p-8"
          style={{ backgroundColor: 'var(--bg-app)' }}
        >
          <div className="wb-panel max-w-lg w-full p-6 text-center space-y-4">
            <div className="text-3xl font-bold" style={{ color: 'var(--danger)' }}>
              ⚠
            </div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              工作台渲染异常
            </h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {this.state.error?.message || '未知错误'}
            </p>
            <pre
              className="text-left text-[10px] font-mono-num max-h-48 overflow-auto p-2.5 rounded border"
              style={{
                background: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {this.state.error?.stack}
            </pre>
            <button onClick={this.handleReset} className="wb-btn wb-btn-primary px-6 py-2">
              重新加载工作台
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
