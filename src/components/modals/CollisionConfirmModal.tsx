import React, { useEffect } from 'react';
import { RouteSegmentConfig, SegmentCollisionReport } from '../../types';

interface CollisionConfirmModalProps {
  isOpen: boolean;
  actionLabel: string;
  segments: RouteSegmentConfig[];
  collisionReports: SegmentCollisionReport[];
  onCancel: () => void;
  onConfirm: () => void;
}

const CollisionConfirmModal: React.FC<CollisionConfirmModalProps> = ({
  isOpen,
  actionLabel,
  segments,
  collisionReports,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const unsafeList = collisionReports
    .map((rep, idx) => ({ rep, seg: segments[idx], idx }))
    .filter((item) => !item.rep.isSafe);

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="lucian-modal-panel wb-panel w-full max-w-md rounded-[6px] overflow-hidden"
        style={{ borderColor: 'var(--danger)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--danger-soft)' }}
        >
          <h3 className="text-sm font-semibold" style={{ color: 'var(--danger)' }}>
            车体包络碰擦风险确认
          </h3>
          <button onClick={onCancel} className="wb-btn text-xs py-0.5 px-2">
            取消
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <p style={{ color: 'var(--text-secondary)' }}>
            检测到以下赛程段的 <strong>300×300mm 旋转车体包络</strong> 存在擦碰风险。建议先在地图微调拐点或减小圆角半径，也可确认后强制继续「{actionLabel}」：
          </p>

          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {unsafeList.map(({ rep, seg, idx }) => (
              <div
                key={seg.id}
                className="px-2.5 py-2 rounded-md border flex items-center justify-between gap-2"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--danger)' }}
              >
                <div>
                  <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    段 {idx + 1}: {seg.name}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    碰擦对象：{rep.worstSample?.blockerName ?? '未知'}（{rep.collisionSamples.length} 个采样点）
                  </div>
                </div>
                <span className="wb-badge wb-badge-danger font-mono-num">
                  {rep.minClearanceMm.toFixed(1)}mm
                </span>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onCancel} className="wb-btn px-3 py-1.5">
              返回微调
            </button>
            <button onClick={onConfirm} className="wb-btn wb-btn-danger px-3 py-1.5">
              已知悉风险，继续{actionLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CollisionConfirmModal;
