import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getAuthToken, request, setAuthToken, subscribeAuth } from './api';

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
