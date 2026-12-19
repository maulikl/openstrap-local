import { Activity, Database, Menu, ShieldCheck, UploadCloud } from 'lucide-react';
import { routeMeta, type Route } from '../lib/routes';
import { useHealth, useStatus } from '../lib/hooks';
import { Button } from './ui';

export function TopBar({
  route,
  onOpenMobile,
  onUpload,
}: {
  route: Route;
  onOpenMobile: () => void;
  onUpload: () => void;
}) {
  const meta = routeMeta(route);
  const statusQuery = useStatus();
  const healthQuery = useHealth();
  const status = statusQuery.data;
  const health = healthQuery.data;
  const offline = statusQuery.isError || healthQuery.isError;
  const loading = !offline && !status && !health && (statusQuery.isLoading || healthQuery.isLoading);
  const hasData = !offline && (status?.hasData ?? health?.hasData ?? false);
  const duckdb = !offline && (health?.duckdbReady ?? false);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/75 backdrop-blur-xl">
      <div className="flex h-[64px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenMobile}
          className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-muted lg:hidden"
          aria-label="Open navigation"
        >
          <Menu size={16} />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-ink">{meta.title}</h1>
            {hasData ? (
              <span className="hidden items-center gap-1 rounded-full border border-emerald/25 bg-emerald/[0.08] px-1.5 py-px text-[9px] font-medium tracking-wide text-emerald sm:inline-flex">
                <span className="h-1 w-1 rounded-full bg-emerald" /> LIVE
              </span>
            ) : null}
          </div>
          <p className="hidden truncate text-[11px] text-muted sm:block">{meta.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-2 rounded-lg border border-line bg-[#0B0F16]/80 px-2.5 py-1.5 md:flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                offline ? 'bg-rose' : hasData ? 'bg-emerald live-dot' : loading ? 'bg-faint' : 'bg-amber'
              }`}
            />
            <span className={`text-[11px] font-medium ${offline ? 'text-rose' : 'text-dim'}`}>
              {offline ? 'Offline' : hasData ? 'Local data' : loading ? 'Connecting' : 'No data'}
            </span>
            <span className="h-3 w-px bg-line" />
            <span className="tnum font-mono text-[10.5px] text-muted">
              {offline ? '—' : status ? `${status.counts.days}d` : '—'}
            </span>
          </div>

          <div
            className="hidden items-center gap-1.5 rounded-lg border border-line bg-[#0B0F16]/80 px-2.5 py-1.5 sm:flex"
            title={offline ? 'Backend unreachable' : duckdb ? 'DuckDB is ready for SQL' : 'DuckDB is not initialized yet'}
          >
            <Database size={11} className={duckdb ? 'text-emerald' : 'text-faint'} />
            <span className="text-[10.5px] font-medium text-muted">DuckDB</span>
            <span className={`h-1 w-1 rounded-full ${offline ? 'bg-rose' : duckdb ? 'bg-emerald' : 'bg-faint'}`} />
          </div>

          <div className="hidden items-center gap-1.5 rounded-lg border border-line bg-[#0B0F16]/80 px-2.5 py-1.5 xl:flex">
            <Activity size={11} className={offline ? 'text-faint' : 'text-cyan'} />
            <span className="font-mono text-[10px] text-muted">{offline ? '—' : health?.version ? `v${health.version}` : '—'}</span>
          </div>

          <Button
            variant="primary"
            size="sm"
            icon={<UploadCloud size={13} />}
            onClick={onUpload}
            className="shrink-0"
            title="Upload database (u)"
          >
            <span className="hidden sm:inline">Upload DB</span>
            <span className="sm:hidden">Upload</span>
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-center gap-1.5 border-t border-line/60 bg-[#0A0D13]/40 px-4 py-1 md:hidden">
        <ShieldCheck size={9} className={offline ? 'text-rose' : 'text-emerald'} />
        <span className={`font-mono text-[9px] tracking-wide ${offline ? 'text-rose' : 'text-faint'}`}>
          {offline
            ? 'OFFLINE · BACKEND UNREACHABLE'
            : hasData
              ? `LOCAL ONLY · ${status?.counts.days ?? 0} DAYS ON DISK`
              : loading
                ? 'LOCAL ONLY · CONNECTING…'
                : 'LOCAL ONLY · AWAITING FIRST SNAPSHOT'}
        </span>
      </div>
    </header>
  );
}
