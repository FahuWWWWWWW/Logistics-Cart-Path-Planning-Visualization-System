import React, { useEffect, useState } from 'react';
import { PROTOCOL_VERSION, STM32_PROTOCOL_DOCS } from '../../types';

interface ProtocolModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCopyExample: (text: string) => void;
}

const ProtocolModal: React.FC<ProtocolModalProps> = ({ isOpen, onClose, onCopyExample }) => {
  const [dir, setDir] = useState<'ALL' | 'TX' | 'RX'>('ALL');
  const [expanded, setExpanded] = useState<string | null>('SET_PATH');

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

  const docs = STM32_PROTOCOL_DOCS.filter((d) => dir === 'ALL' || d.direction === dir);

  return (
    <div
      className="lucian-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="lucian-modal-panel hud-dock hud-corners w-full max-w-2xl max-h-[86vh] rounded-[6px] flex flex-col overflow-hidden"
        style={{ borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <span className="ef-tag">PROTO</span>
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              STM32H7 双通道 (USART1 921600 / USB-CDC) / WS 桥通信协议速查
            </h3>
            <span className="wb-badge wb-badge-accent font-mono-num">v{PROTOCOL_VERSION}</span>
          </div>
          <button onClick={onClose} className="wb-btn text-xs py-1 px-2.5">
            关闭
          </button>
        </div>

        <div className="px-4 py-2.5 border-b flex items-center justify-between gap-2 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}>
          <div className="flex gap-1.5">
            {(['ALL', 'TX', 'RX'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setDir(k)}
                className={`wb-btn text-[11px] py-1 ${dir === k ? 'wb-btn-active' : ''}`}
              >
                {k === 'ALL' ? '全部帧' : k === 'TX' ? '上位机 → H7 (TX)' : 'H7 → 上位机 (RX)'}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
            行分隔 \n · 右手系(m/rad) · 单行 &lt;2048B
          </span>
        </div>

        <div className="p-4 overflow-y-auto space-y-2">
          {docs.map((doc) => {
            const isOpenCard = expanded === doc.type;
            return (
              <div
                key={doc.type}
                className="wb-card overflow-hidden"
                style={{ borderColor: isOpenCard ? 'var(--accent)' : 'var(--border-subtle)' }}
              >
                <button
                  onClick={() => setExpanded(isOpenCard ? null : doc.type)}
                  className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-[var(--bg-hover)]"
                >
                  <span
                    className={`wb-badge text-[10px] font-mono-num ${
                      doc.direction === 'TX' ? 'wb-badge-accent' : 'wb-badge-success'
                    }`}
                  >
                    {doc.direction}
                  </span>
                  <code className="font-mono-num text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    {doc.type}
                  </code>
                  <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {doc.name}
                  </span>
                  <span className="ml-auto text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                    {doc.firmwareSource}
                  </span>
                </button>

                {isOpenCard && (
                  <div className="px-3 pb-3 pt-2 border-t space-y-2.5 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}>
                    <p style={{ color: 'var(--text-secondary)' }}>{doc.description}</p>
                    {doc.fields.length > 0 && (
                      <div className="space-y-1">
                        {doc.fields.map((f) => (
                          <div
                            key={f.field}
                            className="flex items-baseline gap-2 text-[11px] px-2 py-1 rounded"
                            style={{ backgroundColor: 'var(--bg-elevated)' }}
                          >
                            <code className="font-mono-num font-semibold w-28 shrink-0" style={{ color: 'var(--accent-text)' }}>
                              {f.field}
                              {f.required ? '*' : ''}
                            </code>
                            <code className="font-mono-num w-28 shrink-0" style={{ color: 'var(--text-muted)' }}>
                              {f.type}
                            </code>
                            <span style={{ color: 'var(--text-secondary)' }}>{f.desc}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <pre
                        className="flex-1 p-2 rounded font-mono-num text-[10px] overflow-x-auto"
                        style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                      >
                        {doc.example}
                      </pre>
                      <button
                        onClick={() => onCopyExample(doc.example)}
                        className="wb-btn text-[10px] shrink-0"
                      >
                        复制
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ProtocolModal;
