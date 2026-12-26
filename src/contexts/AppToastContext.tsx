import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  level: ToastLevel;
}

interface AppToastContextValue {
  toasts: ToastItem[];
  pushToast: (message: string, level?: ToastLevel) => void;
}

const AppToastContext = createContext<AppToastContextValue | null>(null);

export const AppToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const pushToast = useCallback((message: string, level: ToastLevel = 'info') => {
    const id = ++idRef.current;
    setToasts((prev) => [...prev.slice(-3), { id, message, level }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const value = useMemo(() => ({ toasts, pushToast }), [toasts, pushToast]);

  return (
    <AppToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="fixed top-14 right-4 z-50 space-y-1.5 pointer-events-none">
          {toasts.map((t) => {
            const color =
              t.level === 'error'
                ? 'var(--danger)'
                : t.level === 'warning'
                  ? 'var(--warning)'
                  : t.level === 'success'
                    ? 'var(--success)'
                    : 'var(--accent)';
            return (
              <div
                key={t.id}
                className="lucian-toast-in hud-pill px-3.5 py-2 text-xs font-medium flex items-center gap-2"
                style={{
                  borderColor: t.level === 'info' ? 'var(--border-strong)' : color,
                  color: 'var(--text-primary)',
                }}
              >
                <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: t.level === 'info' ? 'var(--cyan)' : color }} />
                <span>{t.message}</span>
              </div>
            );
          })}
        </div>
      )}
    </AppToastContext.Provider>
  );
};

export function useAppToast(): AppToastContextValue {
  const ctx = useContext(AppToastContext);
  if (!ctx) {
    throw new Error('useAppToast 必须在 AppToastProvider 内部调用');
  }
  return ctx;
}
