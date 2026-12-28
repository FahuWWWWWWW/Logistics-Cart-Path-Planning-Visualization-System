import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { ConOtaIcon } from '../icons/ConstructivismIcons';
import { useAppToast } from '../../contexts/AppToastContext';

interface OtaManifest {
  buildId: string;
  appVersion: string;
  minShellVersion: string;
  publishedAt: string;
  commitTitle: string;
  fileCount: number;
  bundleFile: string;
  bundleSizeBytes: number;
  sha256: string;
  releaseUrl: string;
}

interface OtaCheckResult {
  checkedAt: string;
  mirrorName: string;
  hasUpdate: boolean;
  requiresShellUpgrade: boolean;
  manifest: OtaManifest;
}

interface OtaStatus {
  repo: string;
  shellVersion: string;
  source: 'builtin' | 'ota';
  activeBuildId: string;
  activeVersion: string;
  activeCommitTitle: string;
  activePublishedAt: string;
  builtinVersion: string;
  builtinBuildId: string;
  canRollback: boolean;
  confirmed: boolean;
  applying: boolean;
  lastAutoRollbackReason: string | null;
  lastCheck: OtaCheckResult | null;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

/**
 * 顶栏极简非侵入式 OTA 热更新胶囊（PC 便携 .exe & 树莓派服务端共用）
 * - 启动自动上报前端健康确认（防变砖自愈）
 * - 3 秒后静默探测新版本（断网/离线 5s 超时静默忽略，零弹窗干扰）
 */
const OtaUpdateBadge: React.FC = () => {
  const { pushToast } = useAppToast();
  const [status, setStatus] = useState<OtaStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const panelRef = useRef<HTMLDivElement>(null);

  const checkUpdate = useCallback(
    async (silent = false) => {
      setChecking(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/ota/check', { method: 'POST' });
        if (res.status === 404) {
          setAvailable(false);
          return;
        }
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `检查更新失败 (${res.status})`);
        }
        setStatus(data);
        if (!silent) {
          if (data.checkResult?.hasUpdate) {
            pushToast(
              data.checkResult.requiresShellUpgrade
                ? `发现大版本 v${data.checkResult.manifest.appVersion}，需下载新版桌面端`
                : `发现新版本 v${data.checkResult.manifest.appVersion} (${data.checkResult.manifest.buildId})`,
              'info'
            );
          } else {
            pushToast(`已是最新版本 (v${data.activeVersion} · ${data.activeBuildId})`, 'success');
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!silent) {
          setErrorMsg(msg);
          pushToast(`检查更新失败：${msg}`, 'error');
        }
      } finally {
        setChecking(false);
      }
    },
    [pushToast]
  );

  // 挂载后：1) 立即上报健康确认；2) 非开发模式 3s 后静默检查更新
  useEffect(() => {
    let cancelled = false;
    fetch('/api/ota/confirm', { method: 'POST' })
      .then(async (res) => {
        if (res.status === 404) {
          if (!cancelled) setAvailable(false);
          return;
        }
        const data = await res.json();
        if (!cancelled && data?.ok) {
          setStatus(data);
          if (data.lastAutoRollbackReason) {
            pushToast(`自动保护已生效：${data.lastAutoRollbackReason}`, 'warning');
          }
        }
      })
      .catch(() => {
        if (!cancelled) setAvailable(false);
      });

    if (import.meta.env.DEV) return () => { cancelled = true; };

    const timer = window.setTimeout(() => {
      if (!cancelled) {
        void checkUpdate(true);
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [checkUpdate, pushToast]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!available) return null;

  const checkResult = status?.lastCheck ?? null;
  const hasUpdate = Boolean(checkResult?.hasUpdate);
  const requiresShellUpgrade = Boolean(checkResult?.requiresShellUpgrade);

  const handleApply = async () => {
    setApplying(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ota/apply', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `热更新失败 (${res.status})`);
      }
      setStatus(data);
      if (data.applied) {
        pushToast(`已更新至 v${data.appliedVersion} (${data.appliedBuildId})，正在刷新工作台...`, 'success');
        window.setTimeout(() => window.location.reload(), 600);
      } else {
        pushToast('当前已是最新版本', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      pushToast(`更新失败：${msg}`, 'error');
    } finally {
      setApplying(false);
    }
  };

  const handleRollback = async () => {
    setRollingBack(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ota/rollback', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '回滚失败');
      }
      setStatus(data);
      pushToast('已切回出厂内置版本，正在刷新...', 'info');
      window.setTimeout(() => window.location.reload(), 500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      pushToast(`回滚失败：${msg}`, 'error');
    } finally {
      setRollingBack(false);
    }
  };

  const handleOpenReleases = () => {
    const url =
      checkResult?.manifest?.releaseUrl ||
      `https://github.com/${status?.repo || 'FahuWWWWWWW/Logistics-Cart-Path-Planning-Visualization-System'}/releases`;
    if (window.gcDesktop?.openExternal) {
      void window.gcDesktop.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div ref={panelRef} className="app-no-drag relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={
          hasUpdate
            ? 'h-7 px-2 rounded-[4px] border inline-flex items-center gap-1.5 text-[10.5px] font-mono-num font-semibold transition-colors'
            : 'wb-icon-btn relative'
        }
        style={
          hasUpdate
            ? requiresShellUpgrade
              ? {
                  backgroundColor: 'var(--warning-soft)',
                  borderColor: 'rgba(245, 158, 11, 0.45)',
                  color: 'var(--warning)',
                }
              : {
                  backgroundColor: 'var(--cyan-soft)',
                  borderColor: 'var(--cyan-border)',
                  color: 'var(--cyan)',
                }
            : undefined
        }
        title={
          hasUpdate
            ? requiresShellUpgrade
              ? `发现大版本 v${checkResult?.manifest.appVersion}（需更新桌面端 .exe）`
              : `发现新版本 v${checkResult?.manifest.appVersion} (${checkResult?.manifest.buildId})，点击一键热更新`
            : `版本与热更新（当前 v${status?.activeVersion ?? '—'} · ${status?.activeBuildId ?? 'builtin'}）`
        }
      >
        {checking || applying ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : hasUpdate ? (
          <ArrowUpCircle className="w-3.5 h-3.5" />
        ) : (
          <ConOtaIcon className="w-4 h-4" />
        )}
        {hasUpdate && <span>{requiresShellUpgrade ? '壳升级' : '有更新'}</span>}
      </button>

      {open && (
        <div
          className="absolute right-0 top-9 w-80 rounded-[4px] border p-3 z-50 space-y-2.5 text-xs shadow-2xl"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            contain: 'layout paint',
          }}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-semibold text-[12px] flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <span>工作台热更新 (OTA)</span>
                <span
                  className="text-[10px] font-mono-num px-1.5 py-0.5 rounded-[3px] border"
                  style={{
                    backgroundColor: status?.source === 'ota' ? 'var(--cyan-soft)' : 'var(--bg-elevated)',
                    borderColor: status?.source === 'ota' ? 'var(--cyan-border)' : 'var(--border-subtle)',
                    color: status?.source === 'ota' ? 'var(--cyan)' : 'var(--text-secondary)',
                  }}
                >
                  {status?.source === 'ota' ? 'OTA 生效中' : '出厂内置'}
                </span>
              </div>
              <div className="text-[10.5px] font-mono-num mt-0.5" style={{ color: 'var(--text-muted)' }}>
                当前 v{status?.activeVersion ?? '—'} · {status?.activeBuildId ?? '—'}（壳 v{status?.shellVersion ?? '—'}）
              </div>
            </div>
            <button
              type="button"
              onClick={() => void checkUpdate(false)}
              disabled={checking || applying}
              className="wb-icon-btn !w-7 !h-7"
              title="立即联网检查最新版本"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {errorMsg && (
            <div
              className="rounded-[4px] border px-2.5 py-2 text-[11px] flex items-start gap-1.5"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'rgba(255, 59, 48, 0.35)',
                color: 'var(--danger)',
              }}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="break-all leading-relaxed">{errorMsg}</span>
            </div>
          )}

          {checkResult ? (
            hasUpdate ? (
              <div
                className="rounded-[4px] border p-2.5 space-y-2"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: requiresShellUpgrade ? 'rgba(245, 158, 11, 0.4)' : 'var(--cyan-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-semibold text-[11.5px]" style={{ color: requiresShellUpgrade ? 'var(--warning)' : 'var(--cyan)' }}>
                    最新 v{checkResult.manifest.appVersion} ({checkResult.manifest.buildId})
                  </span>
                  <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                    {formatBytes(checkResult.manifest.bundleSizeBytes)} · {checkResult.mirrorName}
                  </span>
                </div>
                {checkResult.manifest.commitTitle && (
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                    {checkResult.manifest.commitTitle}
                  </p>
                )}
                <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  发布时间 {formatShortTime(checkResult.manifest.publishedAt)} · 需壳 ≥ v{checkResult.manifest.minShellVersion}
                </div>

                {requiresShellUpgrade ? (
                  <button
                    type="button"
                    onClick={handleOpenReleases}
                    className="w-full h-8 rounded-[4px] font-semibold text-[11.5px] inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--warning)', color: '#000' }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>本次含桌面壳升级 · 前往下载新版 .exe</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleApply()}
                    disabled={applying}
                    className="w-full h-8 rounded-[4px] font-semibold text-[11.5px] inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpCircle className="w-3.5 h-3.5" />}
                    <span>{applying ? '正在下载并校验 SHA-256...' : '一键热更新并刷新'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                className="rounded-[4px] border px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--success)',
                }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>已是最新版本</span>
                </span>
                <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                  {checkResult.mirrorName}
                </span>
              </div>
            )
          ) : (
            <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              点击右上角刷新按钮可从 GitHub / jsDelivr 国内节点检测最新前端热更新包（约 250 KB，离线赛场自动静默不阻塞）。
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={handleOpenReleases}
              className="text-[11px] inline-flex items-center gap-1 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              <ExternalLink className="w-3 h-3" />
              <span>GitHub Releases</span>
            </button>
            {status?.canRollback && (
              <button
                type="button"
                onClick={() => void handleRollback()}
                disabled={rollingBack}
                className="text-[11px] inline-flex items-center gap-1 px-2 py-1 rounded-[4px] border hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{rollingBack ? '回滚中...' : `回滚出厂 v${status.builtinVersion}`}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default OtaUpdateBadge;
