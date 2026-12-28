import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  level: ToastLevel;
  leaving?: boolean;
}

interface AppToastContextValue {
  toasts: ToastItem[];
  pushToast: (message: string, level?: ToastLevel) => void;
}

const AppToastContext = createContext<AppToastContextValue | null>(null);

const TOAST_HOLD_MS = 3150;
const TOAST_EXIT_MS = 310;

export const AppToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);
  const timersRef = useRef<Map<number, number>>(new Map());

  const removeToastNow = useCallback((id: number) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissToast = useCallback(
    (id: number) => {
      const prevTimer = timersRef.current.get(id);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
        timersRef.current.delete(id);
      }
      setToasts((prev) =>
        prev.map((item) => (item.id === id ? { ...item, leaving: true } : item))
      );
      const exitTimer = window.setTimeout(() => removeToastNow(id), TOAST_EXIT_MS);
      timersRef.current.set(id, exitTimer);
    },
    [removeToastNow]
  );

  const pushToast = useCallback(
    (message: string, level: ToastLevel = 'info') => {
      const id = ++idRef.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, level, leaving: false }]);
      const holdTimer = window.setTimeout(() => dismissToast(id), TOAST_HOLD_MS);
      timersRef.current.set(id, holdTimer);
    },
    [dismissToast]
  );

  const value = useMemo(() => ({ toasts, pushToast }), [toasts, pushToast]);

  return (
    <AppToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="fixed top-14 right-3 z-[95] flex flex-col items-end pointer-events-none max-w-[400px]">
          {toasts.map((t) => {
            const meta =
              t.level === 'error'
                ? { tag: 'ERR', tagBg: 'var(--color-poster-red)', tagFg: 'var(--color-aged-paper)', bar: 'var(--color-poster-red)' }
                : t.level === 'warning'
                  ? { tag: 'WARN', tagBg: 'var(--color-gold)', tagFg: 'var(--color-ink)', bar: 'var(--color-gold)' }
                  : t.level === 'success'
                    ? { tag: 'OK', tagBg: 'var(--color-poster-red)', tagFg: 'var(--color-aged-paper)', bar: 'var(--color-gold)' }
                    : { tag: 'INFO', tagBg: 'var(--color-aged-paper)', tagFg: 'var(--color-ink)', bar: 'var(--color-poster-red)' };
            return (
              <div key={t.id} className={`p5-toast-slot w-full ${t.leaving ? 'is-leaving' : ''}`}>
                <div className="p5-toast-slot-inner flex justify-end">
                  <div
                    role="status"
                    onClick={() => !t.leaving && dismissToast(t.id)}
                    title="点击立即弹回关闭提示"
                    className={`${t.leaving ? 'lucian-toast-out' : 'lucian-toast-in'} p5-toast-card pointer-events-auto cursor-pointer overflow-hidden pl-2.5 pr-3.5 py-2 flex items-center gap-2.5 text-xs font-black select-none`}
                  >
                    <span
                      className="px-1.5 py-0.5 font-display text-[10px] font-black tracking-widest shrink-0 border-2"
                      style={{
                        backgroundColor: meta.tagBg,
                        color: meta.tagFg,
                        borderColor: 'var(--color-ink)',
                      }}
                    >
                      {meta.tag}
                    </span>
                    <span className="leading-snug" style={{ color: 'var(--color-aged-paper)' }}>
                      {t.message}
                    </span>
                    {!t.leaving && (
                      <div
                        className="p5-toast-progress absolute left-0 right-0 bottom-0 h-[3px]"
                        style={{ backgroundColor: meta.bar }}
                      />
                    )}
                  </div>
                </div>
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
