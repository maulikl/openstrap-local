import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as hooks from '../lib/hooks';
import { SqlWorkbenchPage } from './SqlWorkbenchPage';

vi.mock('../lib/hooks', () => ({
  useSqlSchema: vi.fn(),
  useSavedQueries: vi.fn(),
  useCreateSavedQuery: vi.fn(),
  useDeleteSavedQuery: vi.fn(),
}));

const savedQuery = {
  id: 'sq_1',
  title: 'Readiness by month',
  description: 'Monthly readiness averages',
  sql: 'SELECT month, AVG(readiness) FROM monthly_cohorts GROUP BY month',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const firstPresetSql = 'SELECT date, readiness, rmssd, rhr FROM daily_metrics ORDER BY date DESC LIMIT 30';

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SqlWorkbenchPage />
    </QueryClientProvider>,
  );
}

describe('SqlWorkbenchPage saved queries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(hooks.useSqlSchema).mockReturnValue({
      data: {
        tables: [
          {
            name: 'domain_rows',
            kind: 'table',
            rowCount: 3,
            columns: [
              { name: 'table_name', type: 'VARCHAR' },
              { name: 'row_key', type: 'VARCHAR' },
              { name: 'payload_json', type: 'VARCHAR' },
            ],
          },
          {
            name: 'daily_metrics',
            kind: 'table',
            rowCount: 400,
            columns: [
              { name: 'date', type: 'DATE' },
              { name: 'readiness', type: 'DOUBLE' },
              { name: 'midsleep_sec', type: 'DOUBLE' },
            ],
          },
        ],
        presets: [
          {
            id: 'recent-days',
            title: 'Recent days',
            description: 'Latest daily metrics',
            sql: firstPresetSql,
          },
          {
            id: 'longitudinal-readiness',
            title: 'Longitudinal readiness',
            description: 'Monthly cohorts and slopes',
            sql: 'SELECT period, readiness FROM cohorts ORDER BY period',
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(hooks.useSavedQueries).mockReturnValue({
      data: { queries: [savedQuery], saved: [savedQuery] },
      isLoading: false,
      isError: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    vi.mocked(hooks.useCreateSavedQuery).mockReturnValue({
      mutate: vi.fn((input, opts) => {
        opts?.onSuccess?.({ ...savedQuery, ...input, id: 'sq_2' });
      }),
      isPending: false,
      isError: false,
      error: null,
    } as any);
    vi.mocked(hooks.useDeleteSavedQuery).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    } as any);
  });

  it('lists server-saved queries, loads them, saves the active SQL and deletes saved queries', async () => {
    renderPage();

    const editor = screen.getByLabelText('SQL editor') as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toBe(firstPresetSql));
    expect(screen.getByRole('button', { name: 'Recent days' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Longitudinal readiness' })).toBeInTheDocument();
    expect(screen.getByText('domain_rows')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Readiness by month SQLITE' }));
    expect(editor.value).toBe(savedQuery.sql);

    fireEvent.click(screen.getByRole('button', { name: /Save Query/ }));
    expect(screen.getByText('Save query to server · persists across browsers & devices')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Title$/), { target: { value: 'My saved query' } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: 'Saved from the editor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const createHook = vi.mocked(hooks.useCreateSavedQuery).mock.results[0].value;
    expect(createHook.mutate).toHaveBeenCalledWith(
      {
        title: 'My saved query',
        description: 'Saved from the editor',
        sql: savedQuery.sql,
      },
      expect.anything(),
    );
    await waitFor(() => {
      expect(screen.queryByText('Save query to server · persists across browsers & devices')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete saved query Readiness by month' }));
    const deleteHook = vi.mocked(hooks.useDeleteSavedQuery).mock.results[0].value;
    expect(deleteHook.mutate).toHaveBeenCalledWith('sq_1', expect.anything());
  });
});
