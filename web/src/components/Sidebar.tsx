import {
  ChevronsLeft,
  ChevronsRight,
  Database,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ROUTES, ROUTE_GROUPS, type Route } from '../lib/routes';
import { useHealth, useStatus } from '../lib/hooks';
import { fmtCount } from '../lib/format';

function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <span
      className="relative grid shrink-0 place-items-center rounded-[10px] border border-emerald/25 bg-[#0B1512]"
      style={{ width: size, height: size }}
    >
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M2.5 13h4l2.2-6 3.6 10 2.4-7H21.5"
          stroke="#10B981"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function Sidebar({
  route,
  onNavigate,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  route: Route;
  onNavigate: (r: Route) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const statusQuery = useStatus();
  const healthQuery = useHealth();
  const status = statusQuery.data;
  const health = healthQuery.data;
  const offline = statusQuery.isError || healthQuery.isError;
  const online = Boolean(status) && !offline;
  const version = health?.version ? `v${health.version}` : status ? `schema v${status.schemaVersion}` : '—';

  return (
    <>
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      ) : null}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col border-r border-line bg-[#090C12]/95 backdrop-blur-xl transition-[width,transform] duration-200 ease-out ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 ${collapsed ? 'lg:w-[76px]' : 'lg:w-[248px]'}`}
      >
        {/* Brand */}
        <div className={`flex h-[64px] items-center gap-2.5 border-b border-line ${collapsed ? 'lg:justify-center lg:px-0' : ''} px-4`}>
          <LogoMark />
          <div className={`min-w-0 flex-1 ${collapsed ? 'lg:hidden' : ''}`}>
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-semibold tracking-[0.08em] text-ink">OpenStrap</span>
              <span className="rounded border border-emerald/25 bg-emerald/10 px-1 py-px text-[11px] font-medium leading-none text-emerald">
                Local
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-muted">Personal biometric archive</p>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="ring-focus grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-white/5 hover:text-ink lg:hidden"
            aria-label="Close navigation"
          >
            <X size={15} />
          </button>
        </div>

        {/* Nav */}
        <nav className={`flex-1 overflow-y-auto px-2.5 py-4 ${collapsed ? 'lg:px-2' : ''}`}>
          {ROUTE_GROUPS.map((group) => {
            const items = ROUTES.filter((r) => r.group === group);
            return (
              <div key={group} className="mb-5 last:mb-0">
                <p
                  className={`mb-1.5 px-2.5 text-[11.5px] font-medium text-faint ${
                    collapsed ? 'lg:hidden' : ''
                  }`}
                >
                  {group}
                </p>
                <ul className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = item.id === route;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          title={collapsed ? item.label : undefined}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            onNavigate(item.id);
                            onCloseMobile();
                          }}
                          className={`ring-focus group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'bg-white/[0.055] text-ink'
                              : 'text-dim hover:bg-white/[0.03] hover:text-ink'
                          } ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
                        >
                          <Icon
                            size={15}
                            strokeWidth={active ? 2.1 : 1.8}
                            className="shrink-0"
                            style={{ color: active ? '#10B981' : undefined }}
                          />
                          <span className={`flex-1 truncate text-[13px] font-medium ${collapsed ? 'lg:hidden' : ''}`}>
                            {item.label}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        {/* Footer */}
        <div className="border-t border-line p-2.5">
          <div
            className={`mb-2 rounded-lg bg-[#0B0F16]/70 px-2.5 py-2 ${
              collapsed ? 'lg:hidden' : ''
            }`}
          >
            <div className="flex items-center gap-1.5">
              <ShieldCheck size={12} className={offline ? 'text-rose' : 'text-emerald'} />
              <span className="text-[11.5px] font-medium text-dim">
                {offline ? 'Backend offline' : online ? 'Local only' : 'Connecting…'}
              </span>
              <span
                className={`ml-auto h-1.5 w-1.5 rounded-full ${
                  offline ? 'bg-rose' : online ? 'bg-emerald' : 'bg-faint'
                }`}
                aria-hidden="true"
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted">
              <span className="tnum inline-flex items-center gap-1">
                <Database size={11} />
                {offline
                  ? 'unreachable'
                  : status
                    ? `${fmtCount(status.counts.days)} days`
                    : statusQuery.isLoading
                      ? 'connecting…'
                      : '—'}
              </span>
              <span className="tnum">{offline ? '—' : version}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            className="ring-focus hidden w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[11.5px] text-muted transition-colors hover:bg-white/5 hover:text-dim lg:flex"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronsRight size={14} /> : <ChevronsLeft size={14} />}
            <span className={collapsed ? 'hidden' : ''}>Collapse sidebar</span>
          </button>
        </div>
      </aside>
    </>
  );
}
