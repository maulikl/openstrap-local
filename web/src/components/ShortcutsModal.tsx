import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Keyboard, X } from 'lucide-react';

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['g', 'o'], label: 'Go to Overview' },
  { keys: ['g', 't'], label: 'Go to Trends' },
  { keys: ['g', 'r'], label: 'Go to Raw Telemetry' },
  { keys: ['g', 's'], label: 'Go to Sleep & Workouts' },
  { keys: ['g', 'i'], label: 'Go to Insights Studio' },
  { keys: ['g', 'q'], label: 'Go to SQL Workbench' },
  { keys: ['g', 'd'], label: 'Go to Data & Uploads' },
  { keys: ['u'], label: 'Open the uploader' },
  { keys: ['?'], label: 'Toggle this shortcuts panel' },
  { keys: ['Esc'], label: 'Close the active panel or drawer' },
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[115] flex items-center justify-center p-4">
      <div className="anim-fade absolute inset-0 bg-black/60 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="anim-in relative w-full max-w-[430px] overflow-hidden rounded-2xl border border-line bg-[#0B0F16] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-emerald">
              <Keyboard size={14} />
            </span>
            <div>
              <h2 id={titleId} className="text-[13px] font-semibold text-ink">
                Keyboard shortcuts
              </h2>
              <p className="text-[10.5px] text-muted">Ignored while typing in inputs and editors.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ring-focus grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-white/5 hover:text-ink"
            aria-label="Close shortcuts"
          >
            <X size={15} />
          </button>
        </div>
        <ul className="divide-y divide-line/60 px-4 py-2">
          {SHORTCUTS.map((s) => (
            <li key={s.label} className="flex items-center justify-between gap-3 py-2">
              <span className="text-[11.5px] text-dim">{s.label}</span>
              <span className="inline-flex items-center gap-1">
                {s.keys.map((k, idx) => (
                  <span key={`${k}-${idx}`} className="inline-flex items-center gap-1">
                    {idx > 0 ? <span className="text-[9px] text-faint">then</span> : null}
                    <kbd className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-[inset_0_-1px_0_rgba(255,255,255,0.05)]">
                      {k}
                    </kbd>
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
