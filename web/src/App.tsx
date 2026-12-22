import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileArchive, HardDriveDownload, Loader, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { DragDropOverlay, useGlobalFileDrop } from './components/DragDropOverlay';
import { UploadPanel } from './components/UploadPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DayDetailDrawer } from './components/DayDetailDrawer';
import { ShortcutsModal } from './components/ShortcutsModal';
import { buildHash, parseRoute, routeMeta, type NavigateOptions, type Route } from './lib/routes';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const TrendsPage = lazy(() => import('./pages/TrendsPage').then((m) => ({ default: m.TrendsPage })));
const RawExplorerPage = lazy(() => import('./pages/RawExplorerPage').then((m) => ({ default: m.RawExplorerPage })));
const SleepWorkoutsPage = lazy(() =>
  import('./pages/SleepWorkoutsPage').then((m) => ({ default: m.SleepWorkoutsPage })),
);
const InsightsPage = lazy(() => import('./pages/InsightsPage').then((m) => ({ default: m.InsightsPage })));
const SqlWorkbenchPage = lazy(() => import('./pages/SqlWorkbenchPage').then((m) => ({ default: m.SqlWorkbenchPage })));
const DataManagerPage = lazy(() => import('./pages/DataManagerPage').then((m) => ({ default: m.DataManagerPage })));

const GO_SHORTCUTS: Record<string, Route> = {
  o: 'overview',
  t: 'trends',
  r: 'raw',
  s: 'sleep',
  i: 'insights',
  q: 'sql',
  d: 'data',
};

function PageFallback() {
  return (
    <div className="flex items-center justify-center gap-2 py-24 text-[12px] text-muted" role="status" aria-live="polite">
      <Loader size={14} className="spin" /> Loading view…
    </div>
  );
}

function UploadModal({
  open,
  initialFile,
  onClose,
}: {
  open: boolean;
  initialFile: File | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose, busy]);

  if (!open) return null;

  const requestClose = () => {
    if (!busy) onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <div
        className="anim-fade absolute inset-0 bg-black/65 backdrop-blur-[4px]"
        onClick={requestClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="anim-in relative w-full max-w-[560px] overflow-hidden rounded-2xl border border-line bg-[#0B0F16] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-emerald/25 bg-emerald/10 text-emerald">
              <FileArchive size={16} />
            </span>
            <div>
              <h2 id={titleId} className="text-[14.5px] font-semibold text-ink">
                Ingest a snapshot
              </h2>
              <p className="text-[11.5px] text-muted">
                {busy ? 'Upload in progress — cancel to close this dialog.' : 'Export from OpenStrap Edge and drop it here.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            className="ring-focus grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-white/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
            aria-label="Close uploader"
            title={busy ? 'Upload in progress — cancel first to close' : 'Close uploader'}
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-5">
          <UploadPanel initialFile={initialFile} onBusyChange={setBusy} />
        </div>
        <div className="flex items-center gap-2 border-t border-line bg-[#0A0D13] px-5 py-2.5 text-[10.5px] text-faint">
          <HardDriveDownload size={11} />
          <span>
            {busy
              ? 'Upload is in flight — use Cancel above before closing.'
              : 'iPhone: OpenStrap Edge › Settings › Your data › Export the database'}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash).route);
  const [selectedDay, setSelectedDay] = useState<string | null>(() => parseRoute(window.location.hash).day);
  const [routeParams, setRouteParams] = useState<URLSearchParams>(() => parseRoute(window.location.hash).params);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('openstrap.sidebar.collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const gPressedRef = useRef<number | null>(null);
  const gTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onHash = () => {
      const parsed = parseRoute(window.location.hash);
      setRoute(parsed.route);
      setSelectedDay(parsed.day);
      setRouteParams(parsed.params);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.title = `${routeMeta(route).label} · OpenStrap Local`;
  }, [route]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route]);

  useEffect(() => {
    try {
      window.localStorage.setItem('openstrap.sidebar.collapsed', collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  const navigate = useCallback((next: Route, opts?: NavigateOptions) => {
    const nextHash = buildHash(next, opts);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    const parsed = parseRoute(nextHash);
    setRoute(next);
    setSelectedDay(parsed.day);
    setRouteParams(parsed.params);
  }, []);

  const preservedParams = useCallback(
    (exclude: string): Record<string, string> => {
      const entries: Record<string, string> = {};
      routeParams.forEach((value, key) => {
        if (key !== exclude) entries[key] = value;
      });
      return entries;
    },
    [routeParams],
  );

  const selectDay = useCallback(
    (date: string) => {
      navigate(route, { day: date, params: preservedParams('day') });
    },
    [navigate, route, preservedParams],
  );

  const closeDay = useCallback(() => {
    navigate(route, { params: preservedParams('day') });
  }, [navigate, route, preservedParams]);

  const openUpload = useCallback(() => {
    setPendingFile(null);
    setUploadOpen(true);
  }, []);

  const onGlobalDrop = useCallback((file: File) => {
    setPendingFile(file);
    setUploadOpen(true);
  }, []);

  const dragging = useGlobalFileDrop(onGlobalDrop);

  /* Keyboard shortcuts: g+route, u, ?, Escape */
  useEffect(() => {
    const clearG = () => {
      if (gTimerRef.current !== null) {
        window.clearTimeout(gTimerRef.current);
        gTimerRef.current = null;
      }
      gPressedRef.current = null;
    };

    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (mobileOpen) {
          setMobileOpen(false);
          return;
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        return;
      }
      if (isEditable(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (uploadOpen) return;

      if (e.key === '?') {
        if (e.repeat) return;
        e.preventDefault();
        clearG();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return;

      if (e.key === 'g' || e.key === 'G') {
        if (e.repeat) return;
        gPressedRef.current = Date.now();
        if (gTimerRef.current !== null) window.clearTimeout(gTimerRef.current);
        gTimerRef.current = window.setTimeout(() => {
          gPressedRef.current = null;
          gTimerRef.current = null;
        }, 900);
        return;
      }

      if (gPressedRef.current !== null) {
        const next = GO_SHORTCUTS[e.key.toLowerCase()];
        clearG();
        if (next) {
          e.preventDefault();
          navigate(next);
        }
        return;
      }

      if (e.key === 'u' || e.key === 'U') {
        if (e.repeat) return;
        e.preventDefault();
        openUpload();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      clearG();
    };
  }, [mobileOpen, shortcutsOpen, uploadOpen, navigate, openUpload]);

  return (
    <ErrorBoundary
      title="OpenStrap Local hit an unexpected error"
      onReturnToOverview={() => {
        window.location.hash = '#/overview';
        window.location.reload();
      }}
    >
      <div className="relative z-10 min-h-full">
        <Sidebar
          route={route}
          onNavigate={navigate}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <div
          className={`flex min-h-screen flex-col transition-[padding] duration-200 ease-out ${
            collapsed ? 'lg:pl-[76px]' : 'lg:pl-[248px]'
          }`}
        >
          <TopBar route={route} onOpenMobile={() => setMobileOpen(true)} onUpload={openUpload} />

          <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <ErrorBoundary
              resetKey={route}
              title="This view hit an unexpected error"
              onReturnToOverview={() => navigate('overview')}
            >
              <Suspense fallback={<PageFallback />}>
                {route === 'overview' ? <OverviewPage onNavigate={navigate} onSelectDay={selectDay} /> : null}
                {route === 'trends' ? <TrendsPage onSelectDay={selectDay} params={routeParams} /> : null}
                {route === 'raw' ? <RawExplorerPage /> : null}
                {route === 'sleep' ? <SleepWorkoutsPage onSelectDay={selectDay} params={routeParams} /> : null}
                {route === 'insights' ? <InsightsPage onSelectDay={selectDay} params={routeParams} /> : null}
                {route === 'sql' ? <SqlWorkbenchPage /> : null}
                {route === 'data' ? <DataManagerPage /> : null}
              </Suspense>
            </ErrorBoundary>
          </main>

          <footer className="mx-auto w-full max-w-[1480px] px-4 pb-8 pt-2 sm:px-6 lg:px-8">
            <div className="flex flex-col items-center justify-between gap-2 border-t border-line pt-4 text-[11px] text-muted sm:flex-row">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1 w-1 rounded-full bg-emerald" />
                OpenStrap Local · every byte stays on this machine
              </span>
              <span className="flex items-center gap-3">
                <span className="text-muted">Read-only API · /api/v1</span>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  className="ring-focus inline-flex items-center gap-1 rounded-md border border-line bg-raised px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:border-line-strong hover:text-ink"
                  aria-label="Show keyboard shortcuts"
                >
                  Shortcuts <kbd className="font-mono text-[10px] text-dim">?</kbd>
                </button>
              </span>
            </div>
          </footer>
        </div>

        <DragDropOverlay visible={dragging} />
        <UploadModal
          open={uploadOpen}
          initialFile={pendingFile}
          onClose={() => {
            setUploadOpen(false);
            setPendingFile(null);
          }}
        />
        <DayDetailDrawer date={selectedDay} onClose={closeDay} />
        <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      </div>
    </ErrorBoundary>
  );
}
