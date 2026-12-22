import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  AlertTriangle,
  Braces,
  ChevronDown,
  ChevronRight,
  Download,
  FolderSearch,
  History,
  Loader,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Save,
  Search,
  Table2,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Button, EmptyState, ErrorState, Pill, Skeleton } from '../components/ui';
import { useToast } from '../components/Toast';
import {
  useCreateSavedQuery,
  useDeleteSavedQuery,
  useSavedQueries,
  useSqlSchema,
} from '../lib/hooks';
import { exportSql, runSql } from '../lib/api';
import { fmtCount, fmtNumber, fmtRelative } from '../lib/format';
import type { SavedQuery, SqlQueryResult, SqlTable } from '../lib/types';

const HISTORY_KEY = 'openstrap.sql.history';
const HISTORY_LIMIT = 15;

interface QueryHistoryEntry {
  sql: string;
  at: string;
  ok: boolean;
  rowCount?: number;
  durationMs?: number;
}

function loadHistory(): QueryHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: QueryHistoryEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.sql !== 'string' || typeof rec.at !== 'string') continue;
      out.push({
        sql: rec.sql,
        at: rec.at,
        ok: typeof rec.ok === 'boolean' ? rec.ok : true,
        rowCount: typeof rec.rowCount === 'number' ? rec.rowCount : undefined,
        durationMs: typeof rec.durationMs === 'number' ? rec.durationMs : undefined,
      });
      if (out.length >= HISTORY_LIMIT) break;
    }
    return out;
  } catch {
    return [];
  }
}

function persistHistory(entries: QueryHistoryEntry[]) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
  } catch {
    /* storage unavailable */
  }
}

function isNumericColumn(result: SqlQueryResult, colIndex: number): boolean {
  let seen = 0;
  for (const row of result.rows.slice(0, 25)) {
    const v = row[colIndex];
    if (v === null || v === undefined) continue;
    if (typeof v !== 'number') return false;
    seen += 1;
  }
  return seen > 0;
}

function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="italic text-faint">NULL</span>;
  }
  if (typeof value === 'boolean') {
    return <span className="text-cyan">{String(value)}</span>;
  }
  if (typeof value === 'object') {
    return (
      <span className="text-muted" title={JSON.stringify(value)}>
        {JSON.stringify(value)}
      </span>
    );
  }
  if (typeof value === 'number') {
    const formatted = Number.isInteger(value)
      ? fmtCount(value)
      : value.toLocaleString('en-US', { maximumFractionDigits: 4 });
    return <span className="tnum text-dim">{formatted}</span>;
  }
  const s = String(value);
  return (
    <span className="text-dim" title={s.length > 80 ? s : undefined}>
      {s}
    </span>
  );
}

function SchemaBrowser({
  tables,
  search,
  onInsert,
}: {
  tables: SqlTable[];
  search: string;
  onInsert: (name: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const filtered = tables.filter((t) => t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-1">
      {filtered.map((table) => {
        const open = expanded === table.name;
        return (
          <div key={table.name} className="rounded-lg border border-line/70 bg-[#0B0F16]">
            <div className="flex items-center gap-1.5 px-2 py-1.5">
              <button
                type="button"
                onClick={() => onInsert(table.name)}
                title={`Insert ${table.name} at cursor`}
                className="min-w-0 flex-1 text-left"
              >
                <span className="block truncate font-mono text-[11px] text-dim hover:text-ink">{table.name}</span>
                <span className="block font-mono text-[8.5px] text-faint">
                  {table.kind} · {fmtCount(table.rowCount)} rows
                </span>
              </button>
              <button
                type="button"
                onClick={() => setExpanded(open ? null : table.name)}
                className="rounded p-0.5 text-faint transition-colors hover:text-dim"
                aria-label={open ? 'Collapse columns' : 'Show columns'}
              >
                {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
            </div>
            {open ? (
              <div className="space-y-0.5 border-t border-line/60 px-2 py-1.5">
                {table.columns.map((c) => (
                  <div key={c.name} className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[9.5px] text-muted">{c.name}</span>
                    <span className="shrink-0 font-mono text-[8.5px] text-faint">{c.type}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
      {filtered.length === 0 ? (
        <p className="px-2 py-6 text-center text-[10.5px] text-muted">No tables match “{search}”.</p>
      ) : null}
    </div>
  );
}

export function SqlWorkbenchPage() {
  const schema = useSqlSchema();
  const savedQueriesQuery = useSavedQueries();
  const createSavedQuery = useCreateSavedQuery();
  const deleteSavedQuery = useDeleteSavedQuery();
  const toast = useToast();
  const [schemaOpen, setSchemaOpen] = useState(true);
  const [tableSearch, setTableSearch] = useState('');
  const [sql, setSql] = useState('');
  const [executedSql, setExecutedSql] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [savedQueryId, setSavedQueryId] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'parquet' | null>(null);
  const [history, setHistory] = useState<QueryHistoryEntry[]>(() => loadHistory());
  const [historyOpen, setHistoryOpen] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);

  const savedQueries: SavedQuery[] =
    savedQueriesQuery.data?.queries ?? savedQueriesQuery.data?.saved ?? [];

  useEffect(() => {
    if (initialized.current || !schema.data) return;
    initialized.current = true;
    const first = schema.data.presets?.[0];
    setSql(first?.sql ?? 'SELECT date, readiness, rmssd, rhr, strain, tst_min, efficiency, source\nFROM daily_metrics\nORDER BY date DESC\nLIMIT 30');
    setPresetId(first?.id ?? null);
  }, [schema.data]);

  const recordHistory = (query: string, entry: { ok: boolean; rowCount?: number; durationMs?: number }) => {
    setHistory((prev) => {
      const next: QueryHistoryEntry[] = [
        {
          sql: query,
          at: new Date().toISOString(),
          ok: entry.ok,
          rowCount: entry.rowCount,
          durationMs: entry.durationMs,
        },
        ...prev.filter((h) => h.sql.trim() !== query.trim()),
      ].slice(0, HISTORY_LIMIT);
      persistHistory(next);
      return next;
    });
  };

  const run = useMutation({ mutationFn: (query: string) => runSql(query) });

  const execute = () => {
    const trimmed = sql.trim().replace(/;\s*$/, '');
    if (!trimmed) {
      toast.push({ title: 'Nothing to run', message: 'Write a SELECT statement first.', tone: 'error' });
      return;
    }
    const query = sql;
    run.mutate(query, {
      onSuccess: (res, executed) => {
        setExecutedSql(executed);
        recordHistory(executed, { ok: true, rowCount: res.rowCount, durationMs: res.durationMs });
      },
      onError: (e, failed) => {
        recordHistory(failed, { ok: false });
        toast.push({ title: 'Query failed', message: (e as Error).message, tone: 'error' });
      },
    });
  };

  const insertTable = (name: string) => {
    const el = editorRef.current;
    const start = el ? el.selectionStart : sql.length;
    const end = el ? el.selectionEnd : sql.length;
    const next = `${sql.slice(0, start)}${name}${sql.slice(end)}`;
    setSql(next);
    setPresetId(null);
    setSavedQueryId(null);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const caret = start + name.length;
      el.selectionStart = el.selectionEnd = caret;
    });
  };

  const clearHistory = () => {
    setHistory([]);
    persistHistory([]);
  };

  const loadSavedQuery = (q: SavedQuery) => {
    setSql(q.sql);
    setPresetId(null);
    setSavedQueryId(q.id);
    editorRef.current?.focus();
  };

  const removeSavedQuery = (q: SavedQuery) => {
    deleteSavedQuery.mutate(q.id, {
      onSuccess: () => {
        if (savedQueryId === q.id) setSavedQueryId(null);
        toast.push({ title: 'Saved query deleted', message: q.title, tone: 'info' });
      },
      onError: (e) =>
        toast.push({ title: 'Could not delete saved query', message: (e as Error).message, tone: 'error' }),
    });
  };

  const submitSavedQuery = () => {
    const query = sql.trim();
    if (!query) {
      toast.push({ title: 'Nothing to save', message: 'Write a SELECT statement first.', tone: 'error' });
      return;
    }
    createSavedQuery.mutate(
      {
        title: saveTitle.trim() || undefined,
        description: saveDescription.trim() || undefined,
        sql: query,
      },
      {
        onSuccess: (q) => {
          setSaveOpen(false);
          setSaveTitle('');
          setSaveDescription('');
          setSavedQueryId(q.id);
          toast.push({
            title: 'Query saved',
            message: `${q.title} · persisted in meta.sqlite on the server`,
            tone: 'success',
          });
        },
        onError: (e) =>
          toast.push({ title: 'Could not save query', message: (e as Error).message, tone: 'error' }),
      },
    );
  };

  const exportResult = async (format: 'csv' | 'parquet') => {
    if (!executedSql || run.isError) return;
    setExporting(format);
    try {
      await exportSql(executedSql, format);
      toast.push({ title: `Exported ${format.toUpperCase()}`, message: 'Download started.', tone: 'success' });
    } catch (e) {
      toast.push({ title: 'Export failed', message: (e as Error).message, tone: 'error' });
    } finally {
      setExporting(null);
    }
  };

  const result = run.data;
  const lines = useMemo(() => sql.split('\n').length, [sql]);
  const numericCols = useMemo(
    () => (result ? result.columns.map((_, i) => isNumericColumn(result, i)) : []),
    [result],
  );
  const hasUnexecutedEdits = executedSql !== null && sql.trim() !== executedSql.trim();
  const exportDisabled = !executedSql || !result || run.isError || run.isPending || exporting !== null;
  const exportTitle = !executedSql
    ? 'Run a query before exporting'
    : run.isError
      ? 'Last query failed — fix and rerun to enable export'
      : hasUnexecutedEdits
        ? 'Exports the last executed query (not unexecuted editor edits)'
        : 'Export last executed query';

  return (
    <div className="anim-in space-y-4">
      <div className={`grid gap-4 ${schemaOpen ? 'lg:grid-cols-[276px_1fr]' : 'lg:grid-cols-1'}`}>
        {/* Schema browser */}
        {schemaOpen ? (
          <aside className="surface flex max-h-[calc(100vh-160px)] flex-col overflow-hidden lg:sticky lg:top-[84px]">
            <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
              <div className="flex items-center gap-1.5">
                <Braces size={13} className="text-emerald" />
                <span className="text-[11.5px] font-medium text-ink">Schema</span>
                <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                  {schema.data?.tables.length ?? 0}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSchemaOpen(false)}
                className="rounded p-1 text-faint hover:text-dim"
                aria-label="Collapse schema"
              >
                <PanelLeftClose size={13} />
              </button>
            </div>
            <div className="border-b border-line p-2">
              <div className="relative">
                <Search size={11} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Filter tables…"
                  className="field h-7 py-0 pl-8 text-[10.5px]"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {schema.isLoading ? (
                <div className="space-y-1.5">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <Skeleton key={i} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : schema.isError ? (
                <ErrorState error={schema.error} onRetry={() => void schema.refetch()} />
              ) : (
                <SchemaBrowser tables={schema.data?.tables ?? []} search={tableSearch} onInsert={insertTable} />
              )}
            </div>
            <div className="border-t border-line px-3 py-2 text-[9px] leading-relaxed text-faint">
              Read-only. Click a table to insert its name at the cursor.
            </div>
          </aside>
        ) : null}

        <div className="min-w-0 space-y-4">
          {/* Editor */}
          <section className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                {!schemaOpen ? (
                  <button
                    type="button"
                    onClick={() => setSchemaOpen(true)}
                    className="mr-1 rounded-md border border-line bg-raised p-1.5 text-muted hover:text-ink"
                    aria-label="Show schema"
                  >
                    <PanelLeftOpen size={13} />
                  </button>
                ) : null}
                <Terminal size={13} className="text-emerald" />
                <span className="text-[11.5px] font-medium text-ink">Query</span>
                <span className="hidden rounded border border-line bg-raised px-1.5 py-px font-mono text-[8.5px] text-faint sm:inline">
                  ⌘ / Ctrl + ↵
                </span>
                {presetId ? <Pill color="#10B981">PRESET</Pill> : null}
                {savedQueryId ? <Pill color="#A78BFA">SAVED · SERVER</Pill> : null}
                <button
                  type="button"
                  onClick={() => setHistoryOpen((v) => !v)}
                  className={`ring-focus inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
                    historyOpen
                      ? 'border-emerald/40 bg-emerald/10 text-emerald'
                      : 'border-line bg-raised text-muted hover:text-ink'
                  }`}
                  aria-expanded={historyOpen}
                  title="Toggle local query history"
                >
                  <History size={11} /> History
                  <span className="font-mono text-[9px] text-faint">{history.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSaveOpen((v) => !v)}
                  aria-expanded={saveOpen}
                  className={`ring-focus inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
                    saveOpen
                      ? 'border-violet/40 bg-violet/10 text-violet'
                      : 'border-line bg-raised text-muted hover:text-ink'
                  }`}
                  title="Save this query on the server (meta.sqlite)"
                >
                  <Save size={11} /> Save Query
                </button>
              </div>
              <div className="flex items-center gap-2">
                {result ? (
                  <span className="hidden font-mono text-[9.5px] text-faint sm:inline">
                    {fmtCount(result.rowCount)} rows · {fmtNumber(result.durationMs, 0)} ms
                  </span>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={execute}
                  loading={run.isPending}
                  icon={<Play size={12} />}
                >
                  Run
                </Button>
              </div>
            </div>

            {saveOpen ? (
              <form
                className="border-b border-line bg-[#0A0D13]/60 px-3 py-2.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitSavedQuery();
                }}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[9px] uppercase tracking-[0.09em] text-faint">
                    Save query to server · persists across browsers &amp; devices
                  </span>
                  <button
                    type="button"
                    onClick={() => setSaveOpen(false)}
                    className="text-[9.5px] text-faint transition-colors hover:text-dim"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(140px,0.8fr)_minmax(180px,1.2fr)_auto]">
                  <label className="block">
                    <span className="mb-1 block text-[9px] uppercase tracking-[0.08em] text-faint">Title</span>
                    <input
                      className="field h-8 text-[11.5px]"
                      value={saveTitle}
                      onChange={(e) => setSaveTitle(e.target.value)}
                      placeholder="e.g. Monthly readiness averages"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[9px] uppercase tracking-[0.08em] text-faint">
                      Description <span className="normal-case tracking-normal text-faint">(optional)</span>
                    </span>
                    <input
                      className="field h-8 text-[11.5px]"
                      value={saveDescription}
                      onChange={(e) => setSaveDescription(e.target.value)}
                      placeholder="What this query is for"
                    />
                  </label>
                  <div className="flex items-end">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={createSavedQuery.isPending}
                      disabled={!sql.trim()}
                      icon={<Save size={12} />}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              </form>
            ) : null}

            {schema.data?.presets?.length ? (
              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line px-3 py-2 no-scrollbar">
                <span className="shrink-0 pr-1 text-[9px] uppercase tracking-[0.09em] text-faint">Presets</span>
                {schema.data.presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    title={p.description}
                    onClick={() => {
                      setSql(p.sql);
                      setPresetId(p.id);
                      setSavedQueryId(null);
                      editorRef.current?.focus();
                    }}
                    className={`shrink-0 rounded-full border px-2.5 py-[3px] text-[10px] font-medium transition-colors ${
                      presetId === p.id
                        ? 'border-emerald/40 bg-emerald/10 text-emerald'
                        : 'border-line text-muted hover:text-dim'
                    }`}
                  >
                    {p.title}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line px-3 py-2 no-scrollbar">
              <span className="shrink-0 pr-1 text-[9px] uppercase tracking-[0.09em] text-faint">Saved queries</span>
              <span className="shrink-0 rounded border border-line bg-raised px-1.5 py-px font-mono text-[8px] text-faint">
                server
              </span>
              {savedQueriesQuery.isLoading ? (
                <Skeleton className="h-5 w-28 shrink-0 rounded-full" />
              ) : savedQueriesQuery.isError ? (
                <button
                  type="button"
                  onClick={() => void savedQueriesQuery.refetch()}
                  className="shrink-0 rounded-full border border-amber/30 px-2.5 py-[3px] text-[10px] text-amber hover:bg-amber/10"
                >
                  Saved queries unavailable — retry
                </button>
              ) : savedQueries.length === 0 ? (
                <span className="text-[10px] text-faint">
                  No saved queries yet — use Save Query to persist one in meta.sqlite.
                </span>
              ) : (
                savedQueries.map((q) => (
                  <span
                    key={q.id}
                    className={`inline-flex shrink-0 items-center overflow-hidden rounded-full border transition-colors ${
                      savedQueryId === q.id
                        ? 'border-violet/50 bg-violet/10 text-violet'
                        : 'border-line text-muted hover:border-line-strong'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => loadSavedQuery(q)}
                      title={q.description || 'Load saved query'}
                      className="py-[3px] pl-2.5 pr-1.5 text-[10px] font-medium"
                    >
                      {q.title}{' '}
                      <span className="ml-1 font-mono text-[8px] text-faint">SQLITE</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSavedQuery(q)}
                      disabled={deleteSavedQuery.isPending}
                      aria-label={`Delete saved query ${q.title}`}
                      title="Delete saved query"
                      className="ring-focus border-l border-line/70 px-1.5 py-[3px] text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-30"
                    >
                      <Trash2 size={10} />
                    </button>
                  </span>
                ))
              )}
            </div>

            {historyOpen ? (
              <div className="border-b border-line bg-[#0A0D13]/50 px-3 py-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[9px] uppercase tracking-[0.09em] text-faint">
                    Local query history · last {HISTORY_LIMIT}
                  </span>
                  {history.length > 0 ? (
                    <button
                      type="button"
                      onClick={clearHistory}
                      className="text-[9.5px] text-faint transition-colors hover:text-dim"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                {history.length === 0 ? (
                  <p className="py-2 text-[10.5px] text-muted">
                    No queries run yet. Executed queries are saved locally in this browser.
                  </p>
                ) : (
                  <div className="max-h-[180px] space-y-1 overflow-y-auto">
                    {history.map((entry, idx) => (
                      <button
                        key={`${entry.at}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSql(entry.sql);
                          setPresetId(null);
                          setSavedQueryId(null);
                          editorRef.current?.focus();
                        }}
                        className="group flex w-full items-start gap-2 rounded-md border border-line/60 bg-[#0B0F16] px-2 py-1.5 text-left transition-colors hover:border-line-strong"
                        title="Load query into editor"
                      >
                        <span
                          className={`mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                            entry.ok === false ? 'bg-rose' : 'bg-emerald'
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[10px] text-dim group-hover:text-ink">
                            {entry.sql.replace(/\s+/g, ' ').trim()}
                          </span>
                          <span className="mt-0.5 block font-mono text-[8.5px] text-faint">
                            {fmtRelative(entry.at)}
                            {entry.ok === false
                              ? ' · failed'
                              : entry.rowCount != null
                                ? ` · ${fmtCount(entry.rowCount)} rows`
                                : ''}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <div className="relative flex overflow-x-auto bg-[#0A0D13] focus-within:ring-2 focus-within:ring-inset focus-within:ring-emerald/45">
              <div
                ref={gutterRef}
                className="w-10 shrink-0 select-none overflow-hidden border-r border-line/60 py-3 text-right font-mono text-[11px] leading-5 text-faint"
                aria-hidden="true"
              >
                {Array.from({ length: lines }, (_, i) => (
                  <div key={i} className="pr-2">
                    {i + 1}
                  </div>
                ))}
              </div>
              <textarea
                ref={editorRef}
                value={sql}
                aria-label="SQL editor"
                wrap="off"
                onChange={(e) => {
                  setSql(e.target.value);
                  setPresetId(null);
                  setSavedQueryId(null);
                }}
                onScroll={(e) => {
                  if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    execute();
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const value = sql;
                    if (!e.shiftKey) {
                      if (start === end) {
                        const next = `${value.slice(0, start)}  ${value.slice(end)}`;
                        setSql(next);
                        setPresetId(null);
                        setSavedQueryId(null);
                        requestAnimationFrame(() => {
                          el.selectionStart = el.selectionEnd = start + 2;
                        });
                      } else {
                        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
                        const block = value.slice(lineStart, end);
                        const indented = block
                          .split('\n')
                          .map((line) => `  ${line}`)
                          .join('\n');
                        const added = indented.length - block.length;
                        const next = value.slice(0, lineStart) + indented + value.slice(end);
                        setSql(next);
                        setPresetId(null);
                        setSavedQueryId(null);
                        requestAnimationFrame(() => {
                          el.selectionStart = start + 2;
                          el.selectionEnd = end + added;
                        });
                      }
                    } else {
                      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
                      const rawEnd = value.indexOf('\n', end);
                      const blockEnd = rawEnd === -1 ? value.length : rawEnd;
                      const block = value.slice(lineStart, blockEnd);
                      const linesArr = block.split('\n');
                      let removedFirst = 0;
                      const nextLines = linesArr.map((line, idx) => {
                        const match = /^ {1,2}/.exec(line);
                        const remove = match ? match[0].length : 0;
                        if (idx === 0) removedFirst = remove;
                        return line.slice(remove);
                      });
                      const nextBlock = nextLines.join('\n');
                      if (nextBlock === block) return;
                      const delta = block.length - nextBlock.length;
                      const next = value.slice(0, lineStart) + nextBlock + value.slice(blockEnd);
                      setSql(next);
                      setPresetId(null);
                      setSavedQueryId(null);
                      requestAnimationFrame(() => {
                        const nextStart = Math.max(lineStart, start - removedFirst);
                        el.selectionStart = nextStart;
                        el.selectionEnd = Math.max(nextStart, end - delta);
                      });
                    }
                  }
                }}
                spellCheck={false}
                placeholder="SELECT * FROM daily_overview LIMIT 100;"
                className="min-h-[190px] w-full min-w-0 resize-y bg-transparent px-3 py-3 font-mono text-[12px] leading-5 text-[#D7DEEA] outline-none placeholder:text-faint focus-visible:outline-none"
              />
            </div>
          </section>

          {/* Results */}
          <section className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Table2 size={13} className="text-cyan" />
                <span className="text-[11.5px] font-medium text-ink">Results</span>
                {result ? (
                  <span className="font-mono text-[9.5px] text-faint">
                    {fmtCount(result.rowCount)} rows · {fmtNumber(result.durationMs, 0)} ms
                  </span>
                ) : null}
                {result?.truncated ? <Pill color="#F59E0B">TRUNCATED</Pill> : null}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {hasUnexecutedEdits ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-amber/25 bg-amber/[0.06] px-2 py-1 text-[9.5px] text-amber"
                    title="CSV and Parquet export always uses the last executed query, not the editor buffer."
                  >
                    <AlertTriangle size={10} /> Unexecuted edits — export uses last run
                  </span>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={exportDisabled}
                  loading={exporting === 'csv'}
                  onClick={() => void exportResult('csv')}
                  icon={<Download size={12} />}
                  title={exportTitle}
                >
                  CSV
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={exportDisabled}
                  loading={exporting === 'parquet'}
                  onClick={() => void exportResult('parquet')}
                  icon={<Download size={12} />}
                  title={exportTitle}
                >
                  Parquet
                </Button>
              </div>
            </div>

            {run.isError ? (
              <div className="p-4">
                <div className="rounded-lg border border-rose/25 bg-rose/[0.05] px-3 py-2.5">
                  <p className="text-[11px] font-medium text-rose">Query error</p>
                  <pre className="mt-1 whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed text-rose/80">
                    {(run.error as Error).message}
                  </pre>
                </div>
              </div>
            ) : run.isPending && !result ? (
              <div className="flex items-center gap-2 px-4 py-10 text-[11.5px] text-muted">
                <Loader size={13} className="spin" /> Executing…
              </div>
            ) : !result ? (
              <div className="p-4">
                <EmptyState
                  icon={<Table2 size={17} />}
                  title="No query run yet"
                  description="Pick a preset or write SQL, then press ⌘/Ctrl + Enter. Results stream back as a read-only grid."
                  action={
                    <Button size="sm" variant="secondary" onClick={execute} icon={<Play size={12} />}>
                      Run current query
                    </Button>
                  }
                />
              </div>
            ) : result.columns.length === 0 ? (
              <div className="px-4 py-8 text-center text-[11.5px] text-muted">Query returned no columns.</div>
            ) : (
              <>
                <div className="max-h-[560px] overflow-auto">
                  <table className="w-full min-w-[620px] border-collapse text-[11px]">
                    <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                      <tr className="border-b border-line text-[9px] uppercase tracking-[0.06em] text-faint">
                        <th className="w-10 border-r border-line/60 px-2 py-2 text-right font-normal">#</th>
                        {result.columns.map((c, ci) => (
                          <th key={`${ci}-${c}`} className="whitespace-nowrap px-3 py-2 font-medium">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.slice(0, 1000).map((row, ri) => (
                        <tr key={ri} className="border-b border-line/50 transition-colors last:border-b-0 hover:bg-white/[0.025]">
                          <td className="border-r border-line/50 px-2 py-1.5 text-right font-mono text-[9px] text-faint">
                            {ri + 1}
                          </td>
                          {result.columns.map((c, ci) => (
                            <td
                              key={`${ci}-${c}`}
                              className={`max-w-[340px] truncate whitespace-nowrap px-3 py-1.5 font-mono text-[10.5px] ${
                                numericCols[ci] ? 'text-right' : ''
                              }`}
                            >
                              <Cell value={row[ci]} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3.5 py-2 text-[9.5px] text-faint">
                  <span className="inline-flex items-center gap-1.5">
                    <FolderSearch size={10} />
                    {result.truncated
                      ? 'Response truncated by the server'
                      : result.rowCount > 1000
                        ? `Browser view shows the first 1,000 of ${fmtCount(result.rowCount)} rows — export for the full set`
                        : 'Complete result set'}
                  </span>
                  <span className="font-mono">
                    showing {fmtCount(Math.min(1000, result.rows.length))} of {fmtCount(result.rowCount)}
                  </span>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
