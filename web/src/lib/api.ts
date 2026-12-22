import type {
  AiConfig,
  AiConfigInput,
  AiReport,
  AiTestInput,
  AiTestResult,
  AnalyzeAIRequest,
  Annotation,
  AnnotationImpact,
  AnnotationInput,
  AnnotationsResponse,
  CohortsResponse,
  DayDetail,
  DeterministicInsightsResponse,
  DomainResponse,
  HealthResponse,
  OverviewResponse,
  PromptBundleResponse,
  RawBandResponse,
  RawRangesResponse,
  RawRrResponse,
  RawSeriesResponse,
  SavedQueriesResponse,
  SavedQuery,
  SavedQueryInput,
  ScanInboxResponse,
  ScatterResponse,
  SessionDetailResponse,
  SessionsResponse,
  SqlQueryResult,
  SqlSchemaResponse,
  StatusResponse,
  TrendsResponse,
  UploadResponse,
  UploadRun,
} from './types';

const BASE = '/api/v1';
const TOKEN_KEY = 'openstrap.auth.token';

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/* ----------------------------- API auth ----------------------------- */

type AuthEvent = 'unauthorized';
const authListeners = new Set<(event: AuthEvent) => void>();
let fallbackToken: string | null = null;

/** Read the locally stored bearer token (localStorage, sessionStorage fallback). */
export function getAuthToken(): string | null {
  try {
    if (typeof window !== 'undefined') {
      const stored =
        window.localStorage.getItem(TOKEN_KEY) ?? window.sessionStorage.getItem(TOKEN_KEY);
      if (stored !== null) return stored.trim() ? stored : null;
    }
  } catch {
    /* storage unavailable — fall back to memory */
  }
  return fallbackToken;
}

/** Store or clear the bearer token. Passing null/empty removes it. */
export function setAuthToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  fallbackToken = clean;
  try {
    if (typeof window !== 'undefined') {
      if (clean) {
        window.localStorage.setItem(TOKEN_KEY, clean);
        window.sessionStorage.removeItem(TOKEN_KEY);
      } else {
        window.localStorage.removeItem(TOKEN_KEY);
        window.sessionStorage.removeItem(TOKEN_KEY);
      }
    }
  } catch {
    /* memory fallback already set */
  }
}

export function subscribeAuth(listener: (event: AuthEvent) => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  for (const listener of authListeners) {
    try {
      listener('unauthorized');
    } catch {
      /* ignore listener errors */
    }
  }
}

function authHeaders(): Record<string, string> {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

type Params = Record<string, string | number | boolean | null | undefined>;

export function qs(params: Params): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function errorFrom(res: Response): Promise<ApiError> {
  let message = `${res.status} ${res.statusText}`;
  let detail: unknown;
  try {
    const text = await res.text();
    if (text) {
      try {
        const body = JSON.parse(text) as Record<string, unknown>;
        detail = body;
        const candidate = body.error ?? body.message ?? body.detail;
        if (typeof candidate === 'string' && candidate.trim()) message = candidate;
      } catch {
        message = text.slice(0, 300);
      }
    }
  } catch {
    /* ignore */
  }
  return new ApiError(res.status, message, detail);
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...authHeaders(),
      ...init?.headers,
    },
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw await errorFrom(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

/* ------------------------------ System ------------------------------ */

export const getHealth = () => request<HealthResponse>('/health');
export const getStatus = () => request<StatusResponse>('/status');

/* --------------------------- Overview/Trends ------------------------ */

export const getOverview = () => request<OverviewResponse>('/overview');

export interface TrendsArgs {
  from?: string | null;
  to?: string | null;
  metrics?: string[];
  bucket?: 'day' | 'week' | 'month';
  compare?: 'prev' | 'yoy';
}

export function fetchTrends(args: TrendsArgs = {}): Promise<TrendsResponse> {
  return request<TrendsResponse>(
    `/trends${qs({
      from: args.from ?? undefined,
      to: args.to ?? undefined,
      metrics: args.metrics?.length ? args.metrics.join(',') : undefined,
      bucket: args.bucket,
      compare: args.compare,
    })}`,
  );
}

export function getTrends(from: string, to: string, metrics: string[]): Promise<TrendsResponse> {
  return fetchTrends({ from, to, metrics });
}

export interface ScatterArgs {
  x: string;
  y: string;
  lag?: number;
  from?: string | null;
  to?: string | null;
  regime?: string;
}

export function fetchScatter(args: ScatterArgs): Promise<ScatterResponse> {
  return request<ScatterResponse>(
    `/trends/scatter${qs({
      x: args.x,
      y: args.y,
      lag: args.lag ?? 0,
      from: args.from ?? undefined,
      to: args.to ?? undefined,
      regime: args.regime && args.regime !== 'all' ? args.regime : undefined,
    })}`,
  );
}

export interface CohortsArgs {
  granularity?: 'week' | 'month';
  from?: string | null;
  to?: string | null;
}

export function fetchCohorts(args: CohortsArgs = {}): Promise<CohortsResponse> {
  return request<CohortsResponse>(
    `/cohorts${qs({
      granularity: args.granularity ?? 'month',
      from: args.from ?? undefined,
      to: args.to ?? undefined,
    })}`,
  );
}

export function getDay(date: string): Promise<DayDetail> {
  return request<DayDetail>(`/days/${encodeURIComponent(date)}`);
}

/* ------------------------------ Raw -------------------------------- */

export const getRawRanges = () => request<RawRangesResponse>('/raw/ranges');

export function getRawSeries(args: {
  from: number;
  to: number;
  px: number;
  device?: string;
  fields?: string[];
}, signal?: AbortSignal): Promise<RawSeriesResponse> {
  return request<RawSeriesResponse>(
    `/raw/series${qs({
      from: args.from,
      to: args.to,
      px: args.px,
      device: args.device,
      fields: args.fields?.join(','),
    })}`,
    { signal },
  );
}

export function getRawRr(
  args: { from: number; to: number; px: number; device?: string },
  signal?: AbortSignal,
): Promise<RawRrResponse> {
  return request<RawRrResponse>(`/raw/rr${qs(args)}`, { signal });
}

export function getRawBand(args: { from: number; to: number }, signal?: AbortSignal): Promise<RawBandResponse> {
  return request<RawBandResponse>(`/raw/band${qs(args)}`, { signal });
}

/* ----------------------------- Sessions ----------------------------- */

export function getSessions(from: string, to: string, type?: string): Promise<SessionsResponse> {
  return request<SessionsResponse>(`/sessions${qs({ from, to, type })}`);
}

export function getSessionDetail(id: string): Promise<SessionDetailResponse> {
  return request<SessionDetailResponse>(`/sessions/${encodeURIComponent(id)}`);
}

/* ----------------------------- Insights ----------------------------- */

export function getDeterministicInsights(window: string): Promise<DeterministicInsightsResponse> {
  return request<DeterministicInsightsResponse>(`/insights/deterministic${qs({ window })}`);
}

/* -------------------------------- AI -------------------------------- */

export const getAiConfig = () => request<AiConfig>('/ai/config');
export const putAiConfig = (input: AiConfigInput) => request<AiConfig>('/ai/config', { method: 'PUT', body: JSON.stringify(input) });
export const deleteAiConfig = () =>
  request<{ ok?: boolean; configured?: boolean }>('/ai/config', { method: 'DELETE' });
export const testAi = (input?: AiTestInput) => postJson<AiTestResult>('/ai/test', input ?? {});
export const getAiReports = () => request<{ reports: AiReport[] }>('/ai/reports');

/** Normalize an analyze request so `window` and `windowDays` both work. */
export function normalizeAnalyzeRequest(args: AnalyzeAIRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    preset: args.preset,
    windowDays: args.windowDays ?? (typeof args.window === 'number' ? args.window : undefined),
    question: args.question,
    mode: args.mode,
    allowOffline: args.allowOffline,
  };
  if (body.windowDays === undefined) {
    if (args.window === 'all') body.windowDays = 3650;
    else if (typeof args.window === 'string' && args.window.trim()) {
      const n = Number(args.window);
      if (Number.isFinite(n) && n > 0) body.windowDays = n;
    }
  }
  return body;
}

export function analyzeAI(args: AnalyzeAIRequest): Promise<AiReport> {
  return postJson<AiReport>('/ai/analyze', normalizeAnalyzeRequest(args));
}

/** Backwards-compatible alias for callers using the older camel-case name. */
export const analyzeAi = analyzeAI;

export interface AIDossierArgs {
  preset?: string;
  window?: string | number;
  question?: string;
}

export function fetchAIDossier(args: AIDossierArgs = {}): Promise<PromptBundleResponse> {
  return request<PromptBundleResponse>(
    `/ai/dossier${qs({
      preset: args.preset,
      window: args.window,
      question: args.question,
    })}`,
  );
}

export const deleteAiReport = (id: string) =>
  request<{ ok: boolean }>(`/ai/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });

/* --------------------------- Annotations --------------------------- */

export interface AnnotationsArgs {
  from?: string | null;
  to?: string | null;
  category?: string;
}

export function fetchAnnotations(args: AnnotationsArgs = {}): Promise<AnnotationsResponse> {
  return request<AnnotationsResponse>(
    `/annotations${qs({
      from: args.from ?? undefined,
      to: args.to ?? undefined,
      category: args.category,
    })}`,
  );
}

export function createAnnotation(input: AnnotationInput): Promise<Annotation> {
  return postJson<Annotation>('/annotations', input);
}

export function updateAnnotation(
  id: string,
  input: Partial<AnnotationInput>,
): Promise<Annotation> {
  return request<Annotation>(`/annotations/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function deleteAnnotation(id: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchAnnotationImpact(id: string): Promise<AnnotationImpact> {
  return request<AnnotationImpact>(`/annotations/${encodeURIComponent(id)}/impact`);
}

/* -------------------------------- SQL -------------------------------- */

export const getSqlSchema = () => request<SqlSchemaResponse>('/sql/schema');
export const runSql = (sql: string) => postJson<SqlQueryResult>('/sql/query', { sql });

export function fetchSavedQueries(): Promise<SavedQueriesResponse> {
  return request<SavedQueriesResponse>('/sql/saved');
}

export function createSavedQuery(input: SavedQueryInput): Promise<SavedQuery> {
  return postJson<SavedQuery>('/sql/saved', input);
}

export function deleteSavedQuery(id: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/sql/saved/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/* ------------------------------- Domain ------------------------------ */

export interface DomainArgs {
  table?: string;
  limit?: number;
}

export function fetchDomain(args: DomainArgs = {}): Promise<DomainResponse> {
  return request<DomainResponse>(
    `/domain${qs({
      table: args.table,
      limit: args.limit,
    })}`,
  );
}

/* ----------------------------- Uploads ------------------------------ */

export const getUploads = () => request<{ uploads: UploadRun[] }>('/uploads');
export const scanInbox = () => postJson<ScanInboxResponse>('/uploads/scan-inbox', {});

export interface UploadHandle {
  promise: Promise<UploadResponse>;
  abort: () => void;
}

/** Upload with real progress events (fetch cannot report upload progress) and cancellation. */
export function uploadDatabase(file: File, onProgress?: (pct: number) => void): UploadHandle {
  let xhrRef: XMLHttpRequest | null = null;
  let settled = false;

  const promise = new Promise<UploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhrRef = xhr;
    xhr.open('POST', `${BASE}/uploads`);
    xhr.responseType = 'text';
    xhr.timeout = 0;
    const token = getAuthToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.upload.onload = () => onProgress?.(100);

    xhr.onerror = () => {
      settled = true;
      reject(new ApiError(0, 'Network error during upload'));
    };
    xhr.onabort = () => {
      settled = true;
      reject(new ApiError(0, 'Upload cancelled'));
    };
    xhr.ontimeout = () => {
      settled = true;
      reject(new ApiError(0, 'Upload timed out'));
    };

    xhr.onload = () => {
      settled = true;
      if (xhr.status === 401) notifyUnauthorized();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          onProgress?.(100);
          resolve(JSON.parse(xhr.responseText) as UploadResponse);
        } catch {
          reject(new ApiError(xhr.status, 'Upload succeeded but the response could not be parsed'));
        }
        return;
      }
      let message = `${xhr.status} ${xhr.statusText}`;
      try {
        const body = JSON.parse(xhr.responseText) as Record<string, unknown>;
        const candidate = body.error ?? body.message ?? body.detail;
        if (typeof candidate === 'string') message = candidate;
      } catch {
        /* keep default */
      }
      reject(new ApiError(xhr.status, message));
    };

    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });

  const abort = () => {
    if (settled || !xhrRef) return;
    try {
      xhrRef.abort();
    } catch {
      /* ignore */
    }
  };

  return { promise, abort };
}

/* ----------------------------- Export ------------------------------- */

async function streamExport(sql: string, format: 'csv' | 'parquet'): Promise<Blob> {
  const res = await fetch(`${BASE}/sql/export?format=${format}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: '*/*', ...authHeaders() },
    body: JSON.stringify({ sql }),
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) throw await errorFrom(res);
  return res.blob();
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function exportSql(sql: string, format: 'csv' | 'parquet'): Promise<void> {
  const blob = await streamExport(sql, format);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadBlob(blob, `openstrap-export-${stamp}.${format}`);
}
