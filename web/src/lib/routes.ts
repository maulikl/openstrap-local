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

export type RouteGroup = 'Start' | 'Explore' | 'Tools';

export interface RouteDef {
  id: Route;
  label: string;
  group: RouteGroup;
  icon: LucideIcon;
  title: string;
  subtitle: string;
}

export interface NavigateOptions {
  day?: string;
  params?: Record<string, string>;
}

export interface ParsedRoute {
  route: Route;
  day: string | null;
  params: URLSearchParams;
}

export const ROUTE_GROUPS: RouteGroup[] = ['Start', 'Explore', 'Tools'];

export const ROUTES: RouteDef[] = [
  {
    id: 'overview',
    label: 'Overview',
    group: 'Start',
    icon: LayoutDashboard,
    title: 'Overview',
    subtitle: 'Your 90-day trajectory and what to focus on next',
  },
  {
    id: 'trends',
    label: 'Trends',
    group: 'Explore',
    icon: LineChart,
    title: 'Trends',
    subtitle: 'How key metrics moved over months and what moves together',
  },
  {
    id: 'sleep',
    label: 'Sleep & Training',
    group: 'Explore',
    icon: Dumbbell,
    title: 'Sleep & Training',
    subtitle: 'Sleep duration, schedule consistency, and training load',
  },
  {
    id: 'insights',
    label: 'Insights & Briefs',
    group: 'Explore',
    icon: Brain,
    title: 'Insights & Briefs',
    subtitle: 'Key patterns, experiments, and plain-English briefs',
  },
  {
    id: 'raw',
    label: 'Raw Telemetry',
    group: 'Tools',
    icon: Activity,
    title: 'Raw Telemetry',
    subtitle: 'Inspect 1 Hz and beat-to-beat sensor waveforms',
  },
  {
    id: 'sql',
    label: 'SQL Workbench',
    group: 'Tools',
    icon: Table2,
    title: 'SQL Workbench',
    subtitle: 'Run and save custom DuckDB queries',
  },
  {
    id: 'data',
    label: 'Data & Uploads',
    group: 'Tools',
    icon: Database,
    title: 'Data & Uploads',
    subtitle: 'Import exports, view changes, and check archive health',
  },
];

export function routeMeta(route: Route): RouteDef {
  return ROUTES.find((r) => r.id === route) ?? ROUTES[0];
}

/** Parse a hash route plus its query parameters (day, metric, range, tab, …). */
export function parseRoute(hash: string): ParsedRoute {
  const cleaned = hash.replace(/^#\/?/, '');
  const queryStart = cleaned.indexOf('?');
  const pathPart = queryStart === -1 ? cleaned : cleaned.slice(0, queryStart);
  const queryPart = queryStart === -1 ? '' : cleaned.slice(queryStart + 1);
  const raw = pathPart.split('/')[0] ?? '';
  const route = (ROUTES.find((r) => r.id === raw)?.id ?? 'overview') as Route;
  const params = new URLSearchParams(queryPart);
  const dayParam = params.get('day');
  const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : null;
  return { route, day, params };
}

/** Build a hash string for a route, preserving optional day + query params. */
export function buildHash(route: Route, opts?: NavigateOptions): string {
  const params = new URLSearchParams();
  if (opts?.day) params.set('day', opts.day);
  if (opts?.params) {
    for (const [key, value] of Object.entries(opts.params)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, value);
    }
  }
  const query = params.toString();
  return `#/${route}${query ? `?${query}` : ''}`;
}

/** Parse an optional `?day=YYYY-MM-DD` deep link from the hash. */
export function parseHashDay(hash: string): string | null {
  return parseRoute(hash).day;
}

/** Parse all query parameters from a hash string. */
export function parseHashParams(hash: string): URLSearchParams {
  return parseRoute(hash).params;
}
