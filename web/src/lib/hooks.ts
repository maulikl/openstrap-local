import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  analyzeAI,
  createAnnotation,
  createSavedQuery,
  deleteAiConfig,
  deleteAiReport,
  deleteAnnotation,
  deleteSavedQuery,
  fetchAIDossier,
  fetchAnnotations,
  fetchAnnotationImpact,
  fetchCohorts,
  fetchDomain,
  fetchSavedQueries,
  fetchScatter,
  fetchTrends,
  getAiConfig,
  getAiReports,
  getDay,
  getDeterministicInsights,
  getHealth,
  getOverview,
  getRawBand,
  getRawRanges,
  getRawRr,
  getRawSeries,
  getSessionDetail,
  getSessions,
  getSqlSchema,
  getStatus,
  getUploads,
  putAiConfig,
  scanInbox,
  testAi,
  updateAnnotation,
  type AIDossierArgs,
  type AnnotationsArgs,
  type DomainArgs,
  type ScatterArgs,
} from './api';
import type {
  AiConfigInput,
  AiReport,
  AiTestInput,
  AnalyzeAIRequest,
  AnnotationInput,
  SavedQueryInput,
  SessionRow,
} from './types';

export const qk = {
  health: ['health'] as const,
  status: ['status'] as const,
  overview: ['overview'] as const,
  trends: (
    from: string,
    to: string,
    bucket = 'day',
    compare = 'prev',
    metrics = '',
  ) => ['trends', from, to, bucket, compare, metrics] as const,
  scatter: (x: string, y: string, lag: number, from: string, to: string, regime: string) =>
    ['trends', 'scatter', x, y, lag, from, to, regime] as const,
  cohorts: (granularity: string, from: string, to: string) =>
    ['cohorts', granularity, from, to] as const,
  annotations: (from: string, to: string, category: string) =>
    ['annotations', from, to, category] as const,
  annotationImpact: (id: string) => ['annotations', 'impact', id] as const,
  day: (date: string) => ['day', date] as const,
  rawRanges: ['raw', 'ranges'] as const,
  rawSeries: (from: number, to: number, px: number, device: string) => ['raw', 'series', from, to, px, device] as const,
  rawRr: (from: number, to: number, px: number, device: string) => ['raw', 'rr', from, to, px, device] as const,
  rawBand: (from: number, to: number) => ['raw', 'band', from, to] as const,
  sessions: (from: string, to: string) => ['sessions', from, to] as const,
  sessionDetail: (id: string) => ['sessions', 'detail', id] as const,
  sessionHr: (id: string, from: number, to: number) => ['sessions', 'hr', id, from, to] as const,
  insights: (window: string) => ['insights', window] as const,
  aiConfig: ['ai', 'config'] as const,
  aiReports: ['ai', 'reports'] as const,
  aiDossier: (preset: string, window: string, question: string) =>
    ['ai', 'dossier', preset, window, question] as const,
  sqlSchema: ['sql', 'schema'] as const,
  savedQueries: ['sql', 'saved'] as const,
  domain: (table: string, limit: number) => ['domain', table, limit] as const,
  uploads: ['uploads'] as const,
};

export function useHealth() {
  return useQuery({ queryKey: qk.health, queryFn: getHealth, staleTime: 10_000, retry: 1 });
}

export function useStatus() {
  return useQuery({ queryKey: qk.status, queryFn: getStatus, staleTime: 15_000 });
}

export function useOverview() {
  return useQuery({ queryKey: qk.overview, queryFn: getOverview, staleTime: 15_000 });
}

export function useTrends(
  from: string | null,
  to: string | null,
  metrics: string[],
  opts?: { bucket?: 'day' | 'week' | 'month'; compare?: 'prev' | 'yoy' },
) {
  const bucket = opts?.bucket ?? 'day';
  const compare = opts?.compare ?? 'prev';
  const metricKey = metrics.join(',');
  return useQuery({
    queryKey: qk.trends(from ?? '', to ?? '', bucket, compare, metricKey),
    queryFn: () => fetchTrends({ from, to, metrics, bucket, compare }),
    enabled: Boolean(from && to),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useScatter(args: ScatterArgs | null) {
  return useQuery({
    queryKey: qk.scatter(
      args?.x ?? '',
      args?.y ?? '',
      args?.lag ?? 0,
      args?.from ?? '',
      args?.to ?? '',
      args?.regime ?? 'all',
    ),
    queryFn: () => fetchScatter(args!),
    enabled: Boolean(args && args.x && args.y),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useCohorts(
  granularity: 'week' | 'month' = 'month',
  from?: string | null,
  to?: string | null,
) {
  return useQuery({
    queryKey: qk.cohorts(granularity, from ?? '', to ?? ''),
    queryFn: () => fetchCohorts({ granularity, from, to }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useAnnotations(args: AnnotationsArgs = {}) {
  return useQuery({
    queryKey: qk.annotations(args.from ?? '', args.to ?? '', args.category ?? ''),
    queryFn: () => fetchAnnotations(args),
    staleTime: 30_000,
  });
}

export function useCreateAnnotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AnnotationInput) => createAnnotation(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['annotations'] });
      void qc.invalidateQueries({ queryKey: ['insights'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useUpdateAnnotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { id: string; input: Partial<AnnotationInput> }) =>
      updateAnnotation(vars.id, vars.input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['annotations'] });
      void qc.invalidateQueries({ queryKey: ['insights'] });
    },
  });
}

export function useDeleteAnnotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAnnotation(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['annotations'] });
      void qc.invalidateQueries({ queryKey: ['insights'] });
    },
  });
}

export function useAnnotationImpact(id: string | null) {
  return useQuery({
    queryKey: qk.annotationImpact(id ?? ''),
    queryFn: () => fetchAnnotationImpact(id!),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

export function useDayDetail(date: string | null) {
  return useQuery({
    queryKey: qk.day(date ?? ''),
    queryFn: () => getDay(date!),
    enabled: Boolean(date),
    staleTime: 60_000,
  });
}

export function useRawRanges() {
  return useQuery({ queryKey: qk.rawRanges, queryFn: getRawRanges, staleTime: 30_000 });
}

export function useRawSeries(args: { from: number; to: number; px: number; device: string } | null) {
  return useQuery({
    queryKey: qk.rawSeries(args?.from ?? 0, args?.to ?? 0, args?.px ?? 0, args?.device ?? ''),
    queryFn: ({ signal }) =>
      getRawSeries(
        {
          from: args!.from,
          to: args!.to,
          px: args!.px,
          device: args!.device || undefined,
          fields: ['hr', 'skin_temp_c', 'dyn_accel_g', 'signal_quality_logvar', 'band_sleep_state', 'step_count'],
        },
        signal,
      ),
    enabled: Boolean(args),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useRawRr(args: { from: number; to: number; px: number; device: string } | null) {
  return useQuery({
    queryKey: qk.rawRr(args?.from ?? 0, args?.to ?? 0, args?.px ?? 0, args?.device ?? ''),
    queryFn: ({ signal }) =>
      getRawRr({ from: args!.from, to: args!.to, px: args!.px, device: args!.device || undefined }, signal),
    enabled: Boolean(args),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useRawBand(range: { from: number; to: number } | null) {
  return useQuery({
    queryKey: qk.rawBand(range?.from ?? 0, range?.to ?? 0),
    queryFn: ({ signal }) => getRawBand({ from: range!.from, to: range!.to }, signal),
    enabled: Boolean(range),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useSessions(from: string | null, to: string | null) {
  return useQuery({
    queryKey: qk.sessions(from ?? '', to ?? ''),
    queryFn: () => getSessions(from!, to!),
    enabled: Boolean(from && to),
    staleTime: 60_000,
  });
}

export function useSessionDetail(id: string | null) {
  return useQuery({
    queryKey: qk.sessionDetail(id ?? ''),
    queryFn: () => getSessionDetail(id!),
    enabled: Boolean(id),
    staleTime: 60_000,
  });
}

export function useSessionHr(session: SessionRow | null | undefined, enabled = true) {
  const from = session?.startTsMs ?? 0;
  const to = session?.endTsMs ?? 0;
  const id = session ? String(session.id) : '';
  return useQuery({
    queryKey: qk.sessionHr(id, from, to),
    queryFn: ({ signal }) => getRawSeries({ from, to, px: 720, fields: ['hr'] }, signal),
    enabled: Boolean(enabled && session && from > 0 && to > from),
    staleTime: 60_000,
  });
}

export function useInsights(window: string) {
  return useQuery({
    queryKey: qk.insights(window),
    queryFn: () => getDeterministicInsights(window),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/** Longitudinal alias for the deterministic insights query. */
export const useDeterministicInsights = useInsights;

export function useAiConfig() {
  return useQuery({ queryKey: qk.aiConfig, queryFn: getAiConfig, staleTime: 10_000, retry: 1 });
}

export function useAiReports() {
  return useQuery({ queryKey: qk.aiReports, queryFn: getAiReports, staleTime: 10_000 });
}

export function useAiDossier(args: AIDossierArgs | null) {
  return useQuery({
    queryKey: qk.aiDossier(
      args?.preset ?? '',
      String(args?.window ?? ''),
      args?.question ?? '',
    ),
    queryFn: () => fetchAIDossier(args!),
    enabled: Boolean(args),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useSqlSchema() {
  return useQuery({ queryKey: qk.sqlSchema, queryFn: getSqlSchema, staleTime: 60_000 });
}

export function useSavedQueries() {
  return useQuery({ queryKey: qk.savedQueries, queryFn: fetchSavedQueries, staleTime: 30_000 });
}

export function useCreateSavedQuery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SavedQueryInput) => createSavedQuery(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.savedQueries });
    },
  });
}

export function useDeleteSavedQuery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteSavedQuery(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.savedQueries });
    },
  });
}

export function useDomain(args: DomainArgs = {}) {
  return useQuery({
    queryKey: qk.domain(args.table ?? '', args.limit ?? 100),
    queryFn: () => fetchDomain(args),
    staleTime: 30_000,
  });
}

export function useUploads() {
  return useQuery({
    queryKey: qk.uploads,
    queryFn: getUploads,
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
}

export function useSaveAiConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AiConfigInput) => putAiConfig(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ai'] });
    },
  });
}

export function useClearAiConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => deleteAiConfig(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ai'] });
    },
  });
}

export function useTestAi() {
  return useMutation({ mutationFn: (input?: AiTestInput) => testAi(input) });
}

export function useAnalyzeAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: AnalyzeAIRequest) => analyzeAI(args),
    onSuccess: (report) => {
      qc.setQueryData<{ reports: AiReport[] }>(qk.aiReports, (prev) => {
        const existing = prev?.reports ?? [];
        return { reports: [report, ...existing.filter((r) => r.id !== report.id)] };
      });
      void qc.invalidateQueries({ queryKey: qk.aiReports });
    },
  });
}

export function useDeleteAiReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAiReport(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.aiReports });
    },
  });
}

export function useScanInbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => scanInbox(),
    onSuccess: () => {
      void qc.invalidateQueries();
    },
  });
}

/** Invalidate every read path after a database upload. */
export function useRefreshAll() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export function useDataRange(): { from: string | null; to: string | null } {
  const { data } = useStatus();
  const daily = data?.dateRanges?.daily ?? null;
  if (!daily) return { from: null, to: null };
  return { from: daily.min, to: daily.max };
}
