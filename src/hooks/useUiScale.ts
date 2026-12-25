import { useCallback, useEffect, useState } from 'react';
import { isElectronDesktop } from '../types';

const UI_SCALE_KEY = 'gc2027_ui_scale_v1';
export const UI_SCALE_MIN = 0.75;
export const UI_SCALE_MAX = 1.50;
export const UI_SCALE_STEP = 0.05;

function clampScale(val: number): number {
  const stepped = Math.round(val * 20) / 20; // 精确到 5% 步进，杜绝浮点尾巴
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, Number(stepped.toFixed(2))));
}

function loadSavedScale(): number {
  try {
    const raw = localStorage.getItem(UI_SCALE_KEY);
    if (!raw) return 1;
    const n = Number(raw);
    return Number.isFinite(n) ? clampScale(n) : 1;
  } catch {
    return 1;
  }
}

/**
 * 全局无损 UI 缩放（字体 + 图标 + 组件同步等比放大缩小）
 * - Electron 桌面端：调用原生 Chromium webFrame.setZoomFactor（与 VS Code Ctrl+/Ctrl- 同源，零模糊、Canvas DPR 自动重算）
 * - Web 浏览器 / 树莓派端侧：调整根 HTML font-size 实现全站 rem 组件与字号同步缩放
 * - 全局支持 Ctrl + = / - / 0 快捷键与 Ctrl + 鼠标滚轮丝滑缩放，自动持久化
 */
export function useUiScale(onScaleNotify?: (percent: number) => void) {
  const [scale, setScaleState] = useState<number>(loadSavedScale);

  const applyScale = useCallback((nextScale: number) => {
    const clamped = clampScale(nextScale);
    if (isElectronDesktop() && window.gcDesktop?.setZoomFactor) {
      window.gcDesktop.setZoomFactor(clamped);
    } else {
      document.documentElement.style.fontSize = `${(16 * clamped).toFixed(2)}px`;
    }
    try {
      localStorage.setItem(UI_SCALE_KEY, String(clamped));
    } catch {
      // ignore
    }
    return clamped;
  }, []);

  // 启动与变更时同步生效
  useEffect(() => {
    applyScale(scale);
  }, [scale, applyScale]);

  const setScale = useCallback(
    (next: number | ((prev: number) => number), silent = false) => {
      setScaleState((prev) => {
        const raw = typeof next === 'function' ? next(prev) : next;
        const clamped = clampScale(raw);
        if (!silent && clamped !== prev) {
          onScaleNotify?.(Math.round(clamped * 100));
        }
        return clamped;
      });
    },
    [onScaleNotify]
  );

  const zoomIn = useCallback(
    (step = 0.1) => setScale((prev) => prev + step),
    [setScale]
  );
  const zoomOut = useCallback(
    (step = 0.1) => setScale((prev) => prev - step),
    [setScale]
  );
  const resetZoom = useCallback(() => setScale(1), [setScale]);

  // 全局快捷键 Ctrl + (= / + / - / 0) 与 Ctrl + 鼠标滚轮
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomIn(0.1);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomOut(0.1);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        resetZoom();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (e.deltaY < 0) {
        setScale((prev) => prev + UI_SCALE_STEP, true);
      } else if (e.deltaY > 0) {
        setScale((prev) => prev - UI_SCALE_STEP, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, [zoomIn, zoomOut, resetZoom, setScale]);

  return {
    scale,
    scalePercent: Math.round(scale * 100),
    canZoomIn: scale < UI_SCALE_MAX - 0.001,
    canZoomOut: scale > UI_SCALE_MIN + 0.001,
    zoomIn,
    zoomOut,
    resetZoom,
    setScale,
  };
}
