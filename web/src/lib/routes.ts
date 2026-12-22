import {
  Activity,
  Brain,
  Database,
  Dumbbell,
  LayoutDashboard,
  LineChart,
  Table2,
  type LucideIcon,
} from 'lucide-react';

export type Route = 'overview' | 'trends' | 'raw' | 'sleep' | 'insights' | 'sql' | 'data';

export interface RouteDef {
  id: Route;
  label: string;
  group: 'Command' | 'Analysis' | 'Data';
  icon: LucideIcon;
  title: string;
  subtitle: string;
}

export const ROUTES: RouteDef[] = [
  {
    id: 'overview',
    label: 'Overview',
    group: 'Command',
    icon: LayoutDashboard,
    title: 'Command Center',
    subtitle: 'Longitudinal trends, recovery patterns and provenance-aware baselines',
  },
  {
    id: 'trends',
    label: 'Trends',
    group: 'Command',
    icon: LineChart,
    title: 'Trends',
    subtitle: 'Multi-year daily trajectories with provenance seams',
  },
  {
    id: 'raw',
    label: 'Raw Telemetry',
    group: 'Command',
    icon: Activity,
    title: 'Raw Telemetry Lab',
    subtitle: '1 Hz sensor streams and beat-to-beat RR intervals',
  },
  {
    id: 'sleep',
    label: 'Sleep & Workouts',
    group: 'Analysis',
    icon: Dumbbell,
    title: 'Sleep & Workouts',
    subtitle: 'Architecture, debt, consistency and training load',
  },
  {
    id: 'insights',
    label: 'Insights Studio',
    group: 'Analysis',
    icon: Brain,
    title: 'Insights Studio',
    subtitle: 'Deterministic local math, with optional BYOK AI',
  },
  {
    id: 'sql',
    label: 'SQL Workbench',
    group: 'Data',
    icon: Table2,
    title: 'SQL Workbench',
    subtitle: 'Read-only DuckDB queries over your local archive',
  },
  {
    id: 'data',
    label: 'Data & Uploads',
    group: 'Data',
    icon: Database,
    title: 'Data & Uploads',
    subtitle: 'Ingest snapshots and inspect local storage',
  },
];

export function routeMeta(route: Route): RouteDef {
  return ROUTES.find((r) => r.id === route) ?? ROUTES[0];
}

export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '').split('?')[0];
  return (ROUTES.find((r) => r.id === raw)?.id ?? 'overview') as Route;
}

/** Parse an optional `?day=YYYY-MM-DD` deep link from the hash. */
export function parseHashDay(hash: string): string | null {
  const queryStart = hash.indexOf('?');
  if (queryStart === -1) return null;
  const params = new URLSearchParams(hash.slice(queryStart + 1));
  const day = params.get('day');
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}
