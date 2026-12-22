import { Fragment, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  BatteryMedium,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileArchive,
  FolderSearch,
  HardDrive,
  Radio,
  ScanLine,
  ShieldCheck,
} from 'lucide-react';
import { UploadPanel } from '../components/UploadPanel';
import {
  useCohorts,
  useDeterministicInsights,
  useDomain,
  useScanInbox,
  useStatus,
  useUploads,
} from '../lib/hooks';
import { ErrorState, Pill, Skeleton } from '../components/ui';
import { useToast } from '../components/Toast';
import {
  DASH,
  fmtBytes,
  fmtCount,
  fmtDateTime,
  fmtNumber,
  fmtRelative,
  prettyKey,
  titleCase,
} from '../lib/format';
import type { RegimeSummary, UploadDiff, UploadRun } from '../lib/types';

function StorageCard({
  label,
  value,
  sub,
  icon,
  color,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  color: string;
}) {
  return (
    <div className="surface card-hover p-4">
      <div className="flex items-center justify-between">
        <span className="text-[9.5px] font-medium uppercase tracking-[0.1em] text-muted">{label}</span>
        <span style={{ color }}>{icon}</span>
      </div>
      <p className="tnum mt-2 text-[21px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</p>
      <p className="mt-1.5 text-[10.5px] text-faint">{sub}</p>
    </div>
  );
}

function CountTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-[#0B0F16] px-3 py-2.5">
      <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">{label}</p>
      <p className="tnum mt-0.5 font-mono text-[13px] text-ink">{value}</p>
      {sub ? <p className="truncate font-mono text-[8.5px] text-faint">{sub}</p> : null}
    </div>
  );
}

function Detail({ label, value, mono = false, breakAll = false }: { label: string; value: string; mono?: boolean; breakAll?: boolean }) {
  return (
    <div>
      <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">{label}</p>
      <p
        className={`mt-0.5 text-[10.5px] text-dim ${mono ? 'font-mono' : ''} ${breakAll ? 'break-all' : 'truncate'}`}
        title={value}
      >
        {value}
      </p>
    </div>
  );
}

function uploadStatus(u: UploadRun): { label: string; color: string } {
  if (u.duplicate) return { label: 'Duplicate', color: '#F59E0B' };
  const raw = typeof u.status === 'string' ? u.status.trim() : '';
  if (!raw) return { label: 'Unknown', color: '#6B7488' };
  const lower = raw.toLowerCase();
  if (lower === 'error' || lower === 'failed' || lower === 'failure') {
    return { label: titleCase(raw), color: '#F43F5E' };
  }
  if (
    lower === 'complete' ||
    lower === 'completed' ||
    lower === 'ok' ||
    lower === 'success' ||
    lower === 'done' ||
    lower === 'ingested'
  ) {
    return { label: titleCase(raw), color: '#10B981' };
  }
  return { label: titleCase(raw), color: '#6B7488' };
}

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  ta.remove();
  if (!ok) throw new Error('Clipboard is unavailable in this browser');
}

function LatestUploadChangelog({ upload, diff }: { upload: UploadRun; diff: UploadDiff }) {
  const dayWord = diff.newDays === 1 ? 'day' : 'days';
  const updatedWord = diff.updatedDays === 1 ? 'day' : 'days';
  const sessionWord = diff.newSessions === 1 ? 'session' : 'sessions';
  const tiles = [
    { label: 'New days', value: `+${fmtCount(diff.newDays)} new ${dayWord}`, color: '#10B981' },
    {
      label: 'New date span',
      value: diff.newDaysMin && diff.newDaysMax ? `${diff.newDaysMin} → ${diff.newDaysMax}` : DASH,
      color: '#22D3EE',
    },
    { label: 'Updated days', value: `+${fmtCount(diff.updatedDays)} updated ${updatedWord}`, color: '#F59E0B' },
    { label: 'New sessions', value: `+${fmtCount(diff.newSessions)} ${sessionWord}`, color: '#A78BFA' },
    { label: 'New 1 Hz rows', value: `+${fmtCount(diff.newOneHzRows)}`, color: '#2DD4BF' },
    { label: 'New RR rows', value: `+${fmtCount(diff.newRRRows)}`, color: '#FB7185' },
  ];
  return (
    <section className="surface overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-emerald/25 bg-emerald/10 text-emerald">
            <Activity size={14} />
          </span>
          <div>
            <p className="label">Upload changelog</p>
            <h2 className="mt-0.5 text-[13px] font-semibold text-ink">Latest Upload Changelog</h2>
            <p className="mt-0.5 break-all font-mono text-[9.5px] text-faint">
              {upload.filename}
              {upload.createdAt ? ` · ${fmtRelative(upload.createdAt)}` : ''}
            </p>
          </div>
        </div>
        <Pill color="#10B981">DIFF VS PREVIOUS SNAPSHOT</Pill>
      </div>
      <div className="p-4">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3 xl:grid-cols-6">
          {tiles.map((t) => (
            <div key={t.label} className="bg-[#0B0F16] px-3 py-2.5">
              <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">{t.label}</p>
              <p className="tnum mt-0.5 truncate font-mono text-[11.5px]" style={{ color: t.color }} title={t.value}>
                {t.value}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-faint">New seams</span>
            {diff.newSeams?.length ? (
              diff.newSeams.map((seam) => (
                <Pill key={seam} color="#F59E0B" className="max-w-full !whitespace-normal !leading-relaxed text-left">
                  <AlertTriangle size={10} className="shrink-0" /> {seam}
                </Pill>
              ))
            ) : (
              <span className="text-[10px] text-muted">No new provenance seams in this upload.</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9.5px] text-faint">
            <span>total after: {fmtCount(diff.totalDaysAfter)} days</span>
            <span>· {fmtCount(diff.totalSessionsAfter)} sessions</span>
            {diff.previousSnapshotId ? <span>· prev snapshot {diff.previousSnapshotId}</span> : null}
          </div>
        </div>
      </div>
    </section>
  );
}

const DOMAIN_TABLE_LABELS: Record<string, string> = {
  journal: 'Journal',
  journal_metric: 'Journal metrics',
  food: 'Food',
  food_entry: 'Food entries',
  meds: 'Medications',
  med_dose: 'Medication doses',
  labs: 'Labs',
  lab_result: 'Lab results',
  workout_route: 'Workout routes',
  ecg_reading: 'ECG readings',
};

function ProvenanceDomainSection() {
  const cohortsQuery = useCohorts('month');
  const insightsQuery = useDeterministicInsights('all');
  const domainQuery = useDomain({ limit: 100 });

  const cohortsRegimes = cohortsQuery.data?.regimes ?? [];
  const regimes: RegimeSummary[] =
    cohortsRegimes.length > 0 ? cohortsRegimes : insightsQuery.data?.longitudinal?.regimes ?? [];
  const regimesLoading = (cohortsQuery.isLoading && !cohortsQuery.data) && (insightsQuery.isLoading && !insightsQuery.data);
  const regimesError = cohortsQuery.isError && insightsQuery.isError ? cohortsQuery.error : null;

  const domainCounts = Object.entries(domainQuery.data?.counts ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const domainTotal = domainCounts.reduce((acc, [, n]) => acc + n, 0);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="label">Data inventory</p>
          <h2 className="mt-0.5 text-[13px] font-semibold text-ink">Provenance Regimes &amp; Domain Data</h2>
        </div>
        <Pill color="#22D3EE">SAME-SENSOR BASELINES · DOMAIN_ROWS</Pill>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="surface overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex items-center gap-1.5">
              <Activity size={13} className="text-violet" />
              <h3 className="text-[12px] font-semibold text-ink">Provenance regimes</h3>
              <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                {regimes.length}
              </span>
            </div>
            <span className="text-[9.5px] text-faint">source / device / algorithm</span>
          </div>
          <div className="p-4">
            {regimesLoading ? (
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <Skeleton key={i} className="h-20 rounded-xl" />
                ))}
              </div>
            ) : regimesError ? (
              <ErrorState
                title="Could not load provenance regimes"
                error={regimesError}
                onRetry={() => {
                  void cohortsQuery.refetch();
                  void insightsQuery.refetch();
                }}
              />
            ) : regimes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[10.5px] leading-relaxed text-muted">
                No provenance regimes yet. Import history to see WHOOP-era exports and native Gen5 captures kept
                separate.
              </p>
            ) : (
              <div className="space-y-2.5">
                {regimes.map((r, idx) => {
                  const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
                  const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
                  const color = idx % 2 === 0 ? '#A78BFA' : '#2DD4BF';
                  return (
                    <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`} className="rounded-xl border border-line bg-[#0B0F16] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-dim">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                          {r.source || 'unknown'} / {r.deviceFamily || 'unknown'} / v{r.algoVersion}
                        </span>
                        <Pill color={r.calibrating ? '#F59E0B' : '#10B981'} className="!text-[8.5px]">
                          {r.calibrating ? `${r.days}/${target}d calibrating` : `${r.days}d calibrated`}
                        </Pill>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 font-mono text-[9px] text-faint">
                        <span>{fmtCount(r.days)} days</span>
                        {r.from && r.to ? (
                          <span>
                            {r.from} → {r.to}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${pct}%`, background: r.calibrating ? '#F59E0B' : color }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="surface overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex items-center gap-1.5">
              <Database size={13} className="text-cyan" />
              <h3 className="text-[12px] font-semibold text-ink">Domain data</h3>
              <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                {fmtCount(domainTotal)}
              </span>
            </div>
            <span className="text-[9.5px] text-faint">journal · food · meds · labs</span>
          </div>
          <div className="p-4">
            {domainQuery.isLoading ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16 rounded-xl" />
                ))}
              </div>
            ) : domainQuery.isError ? (
              <ErrorState
                title="Could not load domain rows"
                error={domainQuery.error}
                onRetry={() => void domainQuery.refetch()}
              />
            ) : domainCounts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[10.5px] leading-relaxed text-muted">
                No journal/domain rows in current exports yet
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {domainCounts.map(([table, count]) => (
                    <div key={table} className="rounded-xl border border-line bg-[#0B0F16] px-3 py-2.5">
                      <p className="truncate text-[8.5px] font-medium uppercase tracking-[0.08em] text-faint" title={table}>
                        {DOMAIN_TABLE_LABELS[table] ?? prettyKey(table)}
                      </p>
                      <p className="tnum mt-0.5 font-mono text-[13px] text-cyan">{fmtCount(count)}</p>
                      <p className="truncate font-mono text-[8.5px] text-faint">{table}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-2.5 text-[9.5px] leading-relaxed text-faint">
                  Optional domain rows mirrored from imported snapshots into the local meta store and `domain_rows`
                  table. Missing domain tables stay empty — they are never synthesized.
                </p>
              </>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}

export function DataManagerPage() {
  const statusQuery = useStatus();
  const uploadsQuery = useUploads();
  const scan = useScanInbox();
  const toast = useToast();
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const status = statusQuery.data;
  const storage = status?.storage;
  const counts = status?.counts;
  const uploads = uploadsQuery.data?.uploads ?? [];
  const latestDiffUpload = uploads.find((u) => Boolean(u.diff));

  const copySha = async (sha: string, key: string) => {
    try {
      await writeClipboard(sha);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
      toast.push({ title: 'SHA-256 copied', message: `${sha.slice(0, 16)}…`, tone: 'success' });
    } catch (e) {
      toast.push({ title: 'Could not copy SHA-256', message: (e as Error).message, tone: 'error' });
    }
  };

  const runScan = () => {
    scan.mutate(undefined, {
      onSuccess: (res) => {
        toast.push({
          title: res.scanned > 0 ? `Scan complete · ${res.ingested.length} ingested` : 'Inbox is empty',
          message: `${res.scanned} file(s) scanned in ${res.inboxPath ?? status?.inboxPath ?? 'inbox'}`,
          tone: res.ingested.length > 0 ? 'success' : 'info',
        });
      },
      onError: (e) => toast.push({ title: 'Inbox scan failed', message: (e as Error).message, tone: 'error' }),
    });
  };

  return (
    <div className="anim-in space-y-5">
      {/* Upload + inbox */}
      <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
        <section className="surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Ingest</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">Upload a snapshot</h2>
              <p className="mt-0.5 text-[11px] text-muted">
                Parsed locally into Parquet + DuckDB. Duplicate SHA-256 is rejected safely.
              </p>
            </div>
          </div>
          <UploadPanel />
        </section>

        <section className="surface flex flex-col p-4 sm:p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="label">Watched folder</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">Inbox scan</h2>
            </div>
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-cyan">
              <FolderSearch size={14} />
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Drop exports into the server inbox from an SMB share or home-server sync. New files are picked up
            automatically on the server poll interval, or immediately via Scan.
          </p>
          <div className="mt-3 rounded-lg border border-line bg-[#0A0D13] px-3 py-2">
            <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Inbox path</p>
            <p className="mt-0.5 truncate font-mono text-[11px] text-dim">{status?.inboxPath || '/data/inbox'}</p>
          </div>

          <div className="mt-4 space-y-2.5">
            {[
              ['Drop a snapshot in', 'Copy a .db / .db.gz via SMB, rsync or Finder.'],
              ['Auto-ingested or scan now', 'Polled automatically every 15s (INBOX_POLL), or trigger immediately below.'],
              ['Upsert by SHA-256', 'Duplicates are skipped without touching existing rows.'],
            ].map(([title, body], i) => (
              <div key={title} className="flex gap-2.5">
                <span className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-md border border-line bg-raised font-mono text-[9px] text-cyan">
                  {i + 1}
                </span>
                <div>
                  <p className="text-[10.5px] font-medium text-dim">{title}</p>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-faint">{body}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-auto pt-4">
            <button
              type="button"
              onClick={runScan}
              disabled={scan.isPending}
              className="ring-focus inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-raised px-3.5 py-2 text-[12.5px] font-medium text-dim transition-all hover:border-line-strong hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              {scan.isPending ? (
                <span className="spin inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <ScanLine size={13} />
              )}
              Scan inbox folder
            </button>
            {scan.data ? (
              <div className="mt-3 rounded-lg border border-line bg-[#0B0F16] p-2.5">
                <p className="flex items-center justify-between text-[10px]">
                  <span className="text-faint">Scanned</span>
                  <span className="font-mono text-dim">{scan.data.scanned}</span>
                </p>
                <p className="mt-1 flex items-center justify-between text-[10px]">
                  <span className="text-faint">Ingested</span>
                  <span className="font-mono" style={{ color: scan.data.ingested.length ? '#10B981' : '#6B7488' }}>
                    {scan.data.ingested.length}
                  </span>
                </p>
                {scan.data.ingested.slice(0, 4).map((u) => (
                  <p key={u.uploadId ?? u.filename} className="mt-1 truncate font-mono text-[9px] text-faint">
                    · {u.filename}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {/* Storage */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <HardDrive size={13} className="text-emerald" />
            <h2 className="text-[12.5px] font-semibold text-ink">Storage & inventory</h2>
          </div>
          <span className="font-mono text-[9.5px] text-faint">
            {status?.latestSnapshot ? `snapshot ${fmtRelative(status.latestSnapshot.createdAt)}` : 'no snapshot'}
          </span>
        </div>
        {statusQuery.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-[104px] rounded-xl" />
            ))}
          </div>
        ) : statusQuery.isError ? (
          <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <StorageCard
                label="Parquet store"
                value={fmtBytes(storage?.parquetBytes ?? null)}
                sub="columnar archive · daily + raw"
                icon={<Database size={14} />}
                color="#10B981"
              />
              <StorageCard
                label="Snapshots"
                value={fmtBytes(storage?.snapshotsBytes ?? null)}
                sub="raw .db sources retained"
                icon={<Archive size={14} />}
                color="#22D3EE"
              />
              <StorageCard
                label="Metadata DB"
                value={fmtBytes(storage?.metaBytes ?? null)}
                sub="DuckDB catalog + uploads"
                icon={<HardDrive size={14} />}
                color="#A78BFA"
              />
              <StorageCard
                label="Schema version"
                value={status?.schemaVersion != null ? `v${status.schemaVersion}` : DASH}
                sub="OpenStrap Edge snapshot format"
                icon={<ShieldCheck size={14} />}
                color="#F59E0B"
              />
              <StorageCard
                label="Algorithm versions"
                value={status?.algoVersions?.length ? status.algoVersions.join(', ') : DASH}
                sub="present in daily rows"
                icon={<Activity size={14} />}
                color="#FB7185"
              />
              <StorageCard
                label="Quarantine"
                value={fmtCount(counts?.quarantinedBuckets ?? null)}
                sub={
                  counts?.quarantinedBuckets == null
                    ? DASH
                    : counts.quarantinedBuckets
                      ? 'buckets rejected by validation'
                      : 'all buckets decoded cleanly'
                }
                icon={<FileArchive size={14} />}
                color={
                  counts?.quarantinedBuckets == null
                    ? '#6B7488'
                    : counts.quarantinedBuckets
                      ? '#F43F5E'
                      : '#2DD4BF'
                }
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
              <CountTile
                label="Days"
                value={fmtCount(counts?.days ?? null)}
                sub={
                  counts
                    ? `${fmtCount(counts.nativeDays)} native · ${fmtCount(counts.importedDays)} imported`
                    : DASH
                }
              />
              <CountTile label="Sessions" value={fmtCount(counts?.sessions ?? null)} sub="workouts" />
              <CountTile label="1 Hz rows" value={fmtCount(counts?.oneHzRows ?? null)} sub="band telemetry" />
              <CountTile label="RR rows" value={fmtCount(counts?.rrRows ?? null)} sub="beat-to-beat" />
              <CountTile label="Archive buckets" value={fmtCount(counts?.archiveBuckets ?? null)} sub="decoded" />
              <CountTile label="Battery rows" value={fmtCount(counts?.batteryRows ?? null)} sub="discharge samples" />
              <CountTile label="Band events" value={fmtCount(counts?.bandEvents ?? null)} sub="firmware signals" />
              <CountTile label="Raw frames" value={fmtCount(counts?.rawFrames ?? null)} sub="archive diagnostics" />
              <CountTile
                label="Date range"
                value={
                  status?.dateRanges.daily
                    ? `${status.dateRanges.daily.min.slice(5)} → ${status.dateRanges.daily.max.slice(5)}`
                    : DASH
                }
                sub={
                  status?.dateRanges.daily
                    ? counts
                      ? `${fmtCount(counts.days)} daily rows`
                      : DASH
                    : 'no daily rows'
                }
              />
              <CountTile
                label="Latest day"
                value={status?.dateRanges.daily?.max ?? DASH}
                sub={
                  counts
                    ? counts.quarantinedBuckets
                      ? 'quarantine active'
                      : 'archive healthy'
                    : DASH
                }
              />
            </div>

            {status?.latestSnapshot ? (
              <div className="surface mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
                <span className="inline-flex items-center gap-1.5 text-[10px] text-faint">
                  <FileArchive size={11} className="text-emerald" /> Latest snapshot
                </span>
                <span className="truncate font-mono text-[10.5px] text-dim">{status.latestSnapshot.filename}</span>
                <span className="font-mono text-[9.5px] text-faint">{fmtBytes(status.latestSnapshot.bytes)}</span>
                <span className="inline-flex items-center gap-1 font-mono text-[9px] text-faint">
                  sha256 {status.latestSnapshot.sha256.slice(0, 12)}…
                  <button
                    type="button"
                    onClick={() => void copySha(status.latestSnapshot!.sha256, 'latest')}
                    className="ring-focus rounded p-1 text-faint transition-colors hover:bg-white/5 hover:text-ink"
                    aria-label="Copy latest snapshot SHA-256"
                    title={copiedKey === 'latest' ? 'Copied' : 'Copy full SHA-256'}
                  >
                    {copiedKey === 'latest' ? <Check size={10} className="text-emerald" /> : <Copy size={10} />}
                  </button>
                </span>
                <span className="ml-auto font-mono text-[9.5px] text-faint">
                  {fmtDateTime(Date.parse(status.latestSnapshot.createdAt))}
                </span>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* Latest upload changelog */}
      {latestDiffUpload?.diff ? (
        <LatestUploadChangelog upload={latestDiffUpload} diff={latestDiffUpload.diff} />
      ) : null}

      {/* Upload history */}
      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-1.5">
            <BatteryMedium size={13} className="text-teal" />
            <h2 className="text-[12.5px] font-semibold text-ink">Upload history</h2>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
              {uploads.length}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[9.5px] text-faint">
            <Radio size={9} /> {uploadsQuery.isFetching ? 'syncing…' : 'auto-refresh · 15s'}
          </span>
        </div>

        {uploadsQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-8 rounded" />
            ))}
          </div>
        ) : uploadsQuery.isError ? (
          <div className="p-4">
            <p className="rounded-lg border border-amber/25 bg-amber/[0.05] px-3 py-2 text-[11px] text-amber">
              Upload history is unavailable. The endpoint may not be enabled on this server yet.
            </p>
          </div>
        ) : uploads.length === 0 ? (
          <p className="px-4 py-8 text-center text-[11px] text-muted">
            No uploads recorded yet. Drop a snapshot above to start the archive.
          </p>
        ) : (
          <div className="max-h-[460px] overflow-auto">
            <table className="w-full min-w-[840px] border-collapse text-[11px]">
              <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                <tr className="border-b border-line text-[9px] uppercase tracking-[0.07em] text-faint">
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">File</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Days</th>
                  <th className="px-3 py-2 text-right font-medium">1 Hz</th>
                  <th className="px-3 py-2 text-right font-medium">RR</th>
                  <th className="px-3 py-2 text-right font-medium">Size</th>
                  <th className="px-3 py-2 text-right font-medium">Duration</th>
                  <th className="w-8 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {uploads.map((u, i) => {
                  const key = u.uploadId ?? `${u.filename}-${i}`;
                  const statusInfo = uploadStatus(u);
                  const expanded = expandedRow === key;
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-line/60 transition-colors last:border-b-0 hover:bg-white/[0.025]">
                        <td className="whitespace-nowrap px-4 py-2 font-mono text-[9.5px] text-faint">
                          {u.createdAt ? fmtRelative(u.createdAt) : DASH}
                        </td>
                        <td className="max-w-[280px] px-3 py-2">
                          <div className="flex items-center gap-1">
                            <span className="block min-w-0 flex-1 truncate font-mono text-[10px] text-dim" title={u.filename}>
                              {u.filename}
                            </span>
                            {u.sha256 ? (
                              <button
                                type="button"
                                onClick={() => void copySha(u.sha256!, key)}
                                className="ring-focus shrink-0 rounded p-1 text-faint transition-colors hover:bg-white/5 hover:text-ink"
                                aria-label={`Copy SHA-256 for ${u.filename}`}
                                title={copiedKey === key ? 'Copied' : `Copy SHA-256 · ${u.sha256.slice(0, 12)}…`}
                              >
                                {copiedKey === key ? <Check size={10} className="text-emerald" /> : <Copy size={10} />}
                              </button>
                            ) : null}
                          </div>
                          {u.duplicate ? <span className="text-[8.5px] text-amber">duplicate SHA-256</span> : null}
                          {u.diff ? (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <span className="rounded-full border border-emerald/25 bg-emerald/10 px-1.5 py-[1px] font-mono text-[8.5px] text-emerald">
                                +{u.diff.newDays} new {u.diff.newDays === 1 ? 'day' : 'days'}
                              </span>
                              {u.diff.newSessions > 0 ? (
                                <span className="rounded-full border border-cyan/25 bg-cyan/10 px-1.5 py-[1px] font-mono text-[8.5px] text-cyan">
                                  +{u.diff.newSessions} {u.diff.newSessions === 1 ? 'session' : 'sessions'}
                                </span>
                              ) : null}
                              {u.diff.updatedDays > 0 ? (
                                <span className="rounded-full border border-amber/25 bg-amber/10 px-1.5 py-[1px] font-mono text-[8.5px] text-amber">
                                  +{u.diff.updatedDays} updated
                                </span>
                              ) : null}
                              {u.diff.newSeams?.length ? (
                                <span
                                  className="rounded-full border border-amber/30 bg-amber/10 px-1.5 py-[1px] font-mono text-[8.5px] text-amber"
                                  title={u.diff.newSeams.join('\n')}
                                >
                                  {u.diff.newSeams.length} seam{u.diff.newSeams.length === 1 ? '' : 's'}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </td>
                        <td className="max-w-[230px] px-3 py-2">
                          <Pill color={statusInfo.color}>{statusInfo.label}</Pill>
                          {u.error ? (
                            <p className="mt-1 whitespace-normal break-words text-[9px] leading-snug text-rose">
                              {u.error}
                            </p>
                          ) : null}
                        </td>
                        <td className="tnum px-3 py-2 text-right font-mono text-muted">
                          {fmtCount(u.stats?.daysUpserted ?? null)}
                        </td>
                        <td className="tnum px-3 py-2 text-right font-mono text-muted">
                          {fmtCount(u.stats?.oneHzRows ?? null)}
                        </td>
                        <td className="tnum px-3 py-2 text-right font-mono text-muted">
                          {fmtCount(u.stats?.rrRows ?? null)}
                        </td>
                        <td className="tnum px-3 py-2 text-right font-mono text-muted">{fmtBytes(u.bytes ?? null)}</td>
                        <td className="tnum px-3 py-2 text-right font-mono text-muted">
                          {u.stats?.durationMs != null ? `${fmtNumber(u.stats.durationMs, 0)} ms` : DASH}
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedRow(expanded ? null : key)}
                            aria-expanded={expanded}
                            aria-label={expanded ? `Hide details for ${u.filename}` : `Show details for ${u.filename}`}
                            title={expanded ? 'Hide details' : 'Show details'}
                            className="ring-focus grid h-6 w-6 place-items-center rounded text-faint transition-colors hover:bg-white/5 hover:text-ink"
                          >
                            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </button>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="border-b border-line/60 bg-[#0A0D13]/70">
                          <td colSpan={9} className="px-4 py-3">
                            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                              <Detail label="Upload ID" value={u.uploadId ?? DASH} mono />
                              <Detail label="SHA-256" value={u.sha256 ?? DASH} mono breakAll />
                              <Detail
                                label="Schema"
                                value={u.schemaVersion != null ? `v${u.schemaVersion}` : DASH}
                                mono
                              />
                              <Detail
                                label="Created"
                                value={u.createdAt ? fmtDateTime(Date.parse(u.createdAt)) : DASH}
                                mono
                              />
                              <Detail label="Bytes" value={fmtBytes(u.bytes ?? null)} mono />
                              <Detail
                                label="Sessions upserted"
                                value={fmtCount(u.stats?.sessionsUpserted ?? null)}
                                mono
                              />
                              <Detail
                                label="Archive buckets"
                                value={fmtCount(u.stats?.archiveBucketsDecoded ?? null)}
                                mono
                              />
                              <Detail
                                label="Quarantined"
                                value={fmtCount(u.stats?.quarantinedBuckets ?? null)}
                                mono
                              />
                            </div>
                            {u.error ? (
                              <p className="mt-2.5 rounded-lg border border-rose/25 bg-rose/[0.05] px-3 py-2 text-[10.5px] leading-relaxed text-rose">
                                {u.error}
                              </p>
                            ) : null}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProvenanceDomainSection />

      <p className="text-[10px] text-faint">
        .db and .db.gz snapshots are hashed before ingest. Nothing is uploaded anywhere — the server only writes to local
        Parquet and DuckDB.
      </p>
    </div>
  );
}
