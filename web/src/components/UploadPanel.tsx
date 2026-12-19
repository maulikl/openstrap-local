import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileArchive,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import { ApiError, uploadDatabase, type UploadHandle } from '../lib/api';
import type { UploadResponse } from '../lib/types';
import { fmtBytes, fmtCount } from '../lib/format';
import { useRefreshAll } from '../lib/hooks';
import { useToast } from './Toast';
import { Button } from './ui';

function isDatabaseFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.db') || name.endsWith('.db.gz') || name.endsWith('.sqlite') || name.endsWith('.osbk');
}

export function UploadPanel({
  onUploaded,
  initialFile,
  onBusyChange,
}: {
  onUploaded?: (res: UploadResponse) => void;
  initialFile?: File | null;
  onBusyChange?: (busy: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<UploadHandle | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<UploadResponse | null>(null);
  const refreshAll = useRefreshAll();
  const toast = useToast();

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const choose = useCallback((next: File | null) => {
    if (!next) return;
    if (!isDatabaseFile(next)) {
      setFile(null);
      setReceipt(null);
      setProgress(0);
      setError('Expected a .db, .db.gz, .sqlite or .osbk snapshot exported from OpenStrap Edge.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setError(null);
    setReceipt(null);
    setProgress(0);
    setFile(next);
  }, []);

  useEffect(() => {
    if (initialFile) choose(initialFile);
  }, [initialFile, choose]);

  const start = useCallback(async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    setProgress(0);
    const handle = uploadDatabase(file, setProgress);
    uploadRef.current = handle;
    try {
      const res = await handle.promise;
      setReceipt(res);
      refreshAll();
      const days = res.stats?.daysUpserted;
      const oneHz = res.stats?.oneHzRows;
      const duration = res.stats?.durationMs;
      toast.push({
        title: res.duplicate ? 'Snapshot already ingested' : 'Database ingested',
        message: res.duplicate
          ? `${res.filename} matched an existing SHA-256. No duplicate rows were written.`
          : `${days != null ? fmtCount(days) : '—'} days · ${oneHz != null ? fmtCount(oneHz) : '—'} 1 Hz rows · ${
              duration != null ? `${Math.round(duration)} ms` : '—'
            }`,
        tone: 'success',
      });
      onUploaded?.(res);
    } catch (e) {
      if (e instanceof ApiError && e.message === 'Upload cancelled') {
        setError(null);
        setProgress(0);
        toast.push({ title: 'Upload cancelled', message: 'No data was ingested.', tone: 'info' });
      } else {
        const message = e instanceof Error ? e.message : 'Upload failed';
        setError(message);
        toast.push({ title: 'Upload failed', message, tone: 'error' });
      }
    } finally {
      uploadRef.current = null;
      setBusy(false);
    }
  }, [file, busy, refreshAll, toast, onUploaded]);

  const cancel = useCallback(() => {
    uploadRef.current?.abort();
  }, []);

  const reset = () => {
    setFile(null);
    setProgress(0);
    setReceipt(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  if (receipt) {
    const stats = receipt.stats;
    const tiles: { label: string; value: string }[] = [
      { label: 'Days upserted', value: fmtCount(stats?.daysUpserted ?? null) },
      { label: 'Sessions', value: fmtCount(stats?.sessionsUpserted ?? null) },
      { label: '1 Hz rows', value: fmtCount(stats?.oneHzRows ?? null) },
      { label: 'RR rows', value: fmtCount(stats?.rrRows ?? null) },
      { label: 'Archive buckets', value: fmtCount(stats?.archiveBucketsDecoded ?? null) },
      { label: 'Quarantined', value: fmtCount(stats?.quarantinedBuckets ?? null) },
      { label: 'Schema', value: receipt.schemaVersion != null ? `v${receipt.schemaVersion}` : '—' },
      { label: 'Duration', value: stats?.durationMs != null ? `${stats.durationMs} ms` : '—' },
    ];
    return (
      <div className="rounded-2xl border border-emerald/25 bg-emerald/[0.04] p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald/12 text-emerald">
            <CheckCircle2 size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-ink">
              {receipt.duplicate ? 'Snapshot already present' : 'Ingest complete'}
            </p>
            <p className="mt-0.5 truncate font-mono text-[11.5px] text-muted">{receipt.filename}</p>
          </div>
          <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={reset}>
            New upload
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="bg-[#0B0F16] px-3 py-2.5">
              <p className="text-[9.5px] font-medium uppercase tracking-[0.1em] text-faint">{t.label}</p>
              <p className="tnum mt-0.5 text-[14px] font-medium text-ink">{t.value}</p>
            </div>
          ))}
        </div>
        {receipt.duplicate ? (
          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            SHA-256 matched an upload already in the archive. Existing data was left untouched.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept=".db,.db.gz,.sqlite,.osbk"
        className="hidden"
        onChange={(e) => choose(e.target.files?.[0] ?? null)}
      />
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          setDragOver(false);
        }}
        onDrop={(e) => {
          // preventDefault marks the native event so the global window drop
          // handler ignores it (no duplicate modal), while still letting the
          // bubble reach window to clear any active drag overlay state.
          e.preventDefault();
          setDragOver(false);
          choose(e.dataTransfer.files?.[0] ?? null);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`group relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center transition-all ${
          dragOver
            ? 'border-emerald/60 bg-emerald/[0.06]'
            : 'border-line-strong bg-[#0A0D13]/60 hover:border-white/25 hover:bg-[#0C1017]'
        }`}
      >
        <span
          className={`grid h-12 w-12 place-items-center rounded-2xl border transition-colors ${
            dragOver ? 'border-emerald/40 bg-emerald/15 text-emerald' : 'border-line bg-raised text-dim group-hover:text-ink'
          }`}
        >
          {file ? <FileArchive size={20} /> : <UploadCloud size={20} />}
        </span>
        {file ? (
          <>
            <div>
              <p className="text-[13.5px] font-medium text-ink">{file.name}</p>
              <p className="tnum mt-0.5 font-mono text-[11px] text-muted">{fmtBytes(file.size)}</p>
            </div>
            <p className="text-[11px] text-faint">Click to choose a different snapshot</p>
          </>
        ) : (
          <>
            <div>
              <p className="text-[13.5px] font-medium text-ink">Drop an OpenStrap snapshot</p>
              <p className="mt-1 text-[11.5px] text-muted">
                <span className="mono text-dim">.db</span> or <span className="mono text-dim">.db.gz</span> · up to 2 GB
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 text-[11.5px] font-medium text-dim transition-colors group-hover:text-ink">
              <Database size={12} /> Browse files
            </span>
          </>
        )}
      </div>

      {busy ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="text-muted">{progress > 0 ? 'Transferring snapshot…' : 'Preparing upload…'}</span>
            <span className="tnum font-mono text-dim">{progress}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald/70 to-emerald transition-[width] duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <p
          className="mt-3 flex items-start gap-1.5 rounded-lg border border-rose/25 bg-rose/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-rose"
          role="alert"
        >
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[10.5px] leading-relaxed text-faint">
          Stays on this machine. Parsed into local Parquet + DuckDB.
        </p>
        <div className="flex items-center gap-2">
          {busy ? (
            <Button variant="secondary" size="md" onClick={cancel} icon={<X size={13} />} className="shrink-0">
              Cancel
            </Button>
          ) : null}
          <Button
            variant="primary"
            className="shrink-0"
            onClick={start}
            disabled={!file || busy}
            loading={busy}
            icon={<UploadCloud size={14} />}
          >
            {busy ? 'Ingesting…' : 'Ingest database'}
          </Button>
        </div>
      </div>
    </div>
  );
}
