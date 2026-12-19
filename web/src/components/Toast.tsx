import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  title: string;
  message?: string;
  tone: Tone;
}

interface ToastApi {
  push: (t: { title: string; message?: string; tone?: Tone }) => void;
}

const ToastContext = createContext<ToastApi>({ push: () => {} });

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

let nextId = 1;

const TONE: Record<Tone, { color: string; icon: typeof Info }> = {
  success: { color: '#10B981', icon: CheckCircle2 },
  error: { color: '#F43F5E', icon: AlertTriangle },
  info: { color: '#22D3EE', icon: Info },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback<ToastApi['push']>(
    ({ title, message, tone = 'info' }) => {
      const id = nextId++;
      setItems((prev) => [...prev.slice(-3), { id, title, message, tone }]);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        dismiss(id);
      }, 6000);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  const api = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-5 right-5 z-[120] flex w-[360px] max-w-[calc(100vw-2.5rem)] flex-col gap-2"
      >
        {items.map((t) => {
          const tone = TONE[t.tone];
          const Icon = tone.icon;
          return (
            <div
              key={t.id}
              className="anim-in pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-[#0B0F16]/95 p-3.5 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)] backdrop-blur"
              style={{ borderLeft: `2px solid ${tone.color}` }}
            >
              <Icon size={16} style={{ color: tone.color }} className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium leading-snug text-ink">{t.title}</p>
                {t.message ? <p className="mt-0.5 text-[12px] leading-snug text-muted">{t.message}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="ring-focus rounded p-0.5 text-faint transition-colors hover:text-ink"
                aria-label="Dismiss"
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
