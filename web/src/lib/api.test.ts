import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  analyzeAI,
  createAnnotation,
  createSavedQuery,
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
  getAuthToken,
  normalizeAnalyzeRequest,
  request,
  setAuthToken,
  subscribeAuth,
  updateAnnotation,
} from './api';

function mockResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

describe('api auth token handling', () => {
  beforeEach(() => {
    setAuthToken(null);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAuthToken(null);
  });

  it('stores and reads the bearer token via localStorage', () => {
    expect(getAuthToken()).toBeNull();
    setAuthToken('  secret-token  ');
    expect(getAuthToken()).toBe('secret-token');
    expect(window.localStorage.getItem('openstrap.auth.token')).toBe('secret-token');
    setAuthToken(null);
    expect(getAuthToken()).toBeNull();
  });

  it('injects Authorization: Bearer <token> on fetch requests when a token is stored', async () => {
    setAuthToken('secret-token');
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await request('/status');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/status');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret-token');
    expect(headers.Accept).toBe('application/json');
  });

  it('omits Authorization when no token is stored', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await request('/status');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('notifies auth subscribers and rejects with ApiError on HTTP 401', async () => {
    setAuthToken('bad-token');
    const listener = vi.fn();
    const unsubscribe = subscribeAuth(listener);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(mockResponse({ error: 'token required' }, 401, 'Unauthorized')),
    );

    await expect(request('/status')).rejects.toBeInstanceOf(ApiError);
    await expect(request('/status')).rejects.toMatchObject({ status: 401, message: 'token required' });
    expect(listener).toHaveBeenCalledWith('unauthorized');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('stops notifying subscribers after unsubscribe', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAuth(listener);
    unsubscribe();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse({ error: 'nope' }, 401, 'Unauthorized')));

    await expect(request('/status')).rejects.toMatchObject({ status: 401 });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Wave C longitudinal API helpers', () => {
  beforeEach(() => {
    setAuthToken(null);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetchTrends sends from/to/metrics/bucket/compare query parameters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ days: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchTrends({
      from: '2026-01-01',
      to: '2026-03-31',
      metrics: ['readiness', 'rmssd'],
      bucket: 'week',
      compare: 'yoy',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      '/api/v1/trends?from=2026-01-01&to=2026-03-31&metrics=readiness%2Crmssd&bucket=week&compare=yoy',
    );
  });

  it('fetchScatter encodes x/y/lag/range/regime and omits regime=all', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ points: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchScatter({ x: 'strain', y: 'rmssd', lag: 1, from: '2026-01-01', to: '2026-02-01', regime: 'band' });
    await fetchScatter({ x: 'strain', y: 'rmssd', lag: -2, regime: 'all' });

    const urls = fetchMock.mock.calls.map((c) => (c as [string])[0]);
    expect(urls[0]).toBe(
      '/api/v1/trends/scatter?x=strain&y=rmssd&lag=1&from=2026-01-01&to=2026-02-01&regime=band',
    );
    expect(urls[1]).toBe('/api/v1/trends/scatter?x=strain&y=rmssd&lag=-2');
  });

  it('fetchCohorts defaults to monthly granularity', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ cohorts: [] }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchCohorts();
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('/api/v1/cohorts?granularity=month');
  });

  it('annotation CRUD helpers hit the expected routes and bodies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ ok: true, annotations: [], count: 0 }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchAnnotations({ from: '2026-01-01', to: '2026-02-01', category: 'travel' });
    await createAnnotation({ date: '2026-01-10', category: 'experiment', title: 'Creatine', notes: '5g/day', tags: [] });
    await updateAnnotation('ann_1', { title: 'Updated' });
    await fetchAnnotationImpact('ann_1');
    await deleteAnnotation('ann_1');

    const calls = fetchMock.mock.calls as [string, RequestInit?][];
    expect(calls[0][0]).toBe('/api/v1/annotations?from=2026-01-01&to=2026-02-01&category=travel');
    expect(calls[1][0]).toBe('/api/v1/annotations');
    expect(calls[1][1]?.method).toBe('POST');
    expect(JSON.parse(String(calls[1][1]?.body))).toMatchObject({ title: 'Creatine', category: 'experiment' });
    expect(calls[2][0]).toBe('/api/v1/annotations/ann_1');
    expect(calls[2][1]?.method).toBe('PUT');
    expect(calls[3][0]).toBe('/api/v1/annotations/ann_1/impact');
    expect(calls[4][0]).toBe('/api/v1/annotations/ann_1');
    expect(calls[4][1]?.method).toBe('DELETE');
  });

  it('analyzeAI normalizes window aliases and sends offline/byok mode', async () => {
    expect(normalizeAnalyzeRequest({ preset: 'executive', window: 'all', mode: 'offline' })).toMatchObject({
      preset: 'executive',
      windowDays: 3650,
      mode: 'offline',
    });
    expect(normalizeAnalyzeRequest({ preset: 'executive', window: '90', question: 'Why?' })).toMatchObject({
      windowDays: 90,
      question: 'Why?',
    });

    const fetchMock = vi.fn().mockResolvedValue(mockResponse({ id: 'air_1' }));
    vi.stubGlobal('fetch', fetchMock);
    await analyzeAI({ preset: 'quarterly_review', window: 90, mode: 'offline', allowOffline: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/ai/analyze');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      preset: 'quarterly_review',
      windowDays: 90,
      mode: 'offline',
      allowOffline: true,
    });
  });

  it('fetchAIDossier, saved queries and domain hit their endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse({}));
    vi.stubGlobal('fetch', fetchMock);

    await fetchAIDossier({ preset: 'sleep_circadian', window: '90', question: 'Regularity?' });
    await fetchSavedQueries();
    await createSavedQuery({ title: 'RHR', sql: 'SELECT 1' });
    await deleteSavedQuery('sq_1');
    await fetchDomain({ table: 'journal', limit: 25 });

    const calls = fetchMock.mock.calls as [string, RequestInit?][];
    expect(calls[0][0]).toBe(
      '/api/v1/ai/dossier?preset=sleep_circadian&window=90&question=Regularity%3F',
    );
    expect(calls[1][0]).toBe('/api/v1/sql/saved');
    expect(calls[2][0]).toBe('/api/v1/sql/saved');
    expect(calls[2][1]?.method).toBe('POST');
    expect(calls[3][0]).toBe('/api/v1/sql/saved/sq_1');
    expect(calls[3][1]?.method).toBe('DELETE');
    expect(calls[4][0]).toBe('/api/v1/domain?table=journal&limit=25');
  });
});
