import { Fragment, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FolderSearch,
  HardDrive,
  Radio,
  ScanLine,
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
import {
  ErrorState,
  MathDisclosure,
  SectionHeader,
  Skeleton,
  StatusBadge,
  type StatusTone,
} from '../components/ui';
import { useToast } from '../components/Toast';
import {
  DASH,
  fmtBytes,
  fmtCount,
  fmtDateTime,
  fmtDay,
  fmtNumber,
  fmtRelative,
  fmtSleepHours,
  titleCase,
} from '../lib/format';
import type { RegimeSummary, UploadDiff, UploadRun } from '../lib/types';

function StatBlock({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="tnum mt-1 text-[14px] font-medium text-ink">{value}</p>
      {sub ? <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{sub}</p> : null}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-medium text-ink">{value}</p>
    </div>
  );
}

function Detail({
  label,
  value,
  mono = false,
  breakAll = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  breakAll?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p
        className={`mt-0.5 text-[12px] text-dim ${mono ? 'font-mono' : ''} ${breakAll ? 'break-all' : 'truncate'}`}
        title={value}
      >
        {value}
      </p>
    </div>
  );
}

function fmtUnit(v: number | null | undefined, digits: number, unit: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return `${fmtNumber(v, digits)} ${unit}`;
}

function uploadStatus(u: UploadRun): { label: string; tone: StatusTone } {
  if (u.duplicate) return { label: 'Duplicate', tone: 'watch' };
  const raw = typeof u.status === 'string' ? u.status.trim() : '';
  if (!raw) return { label: 'Unknown', tone: 'learning' };
  const lower = raw.toLowerCase();
  if (lower === 'error' || lower === 'failed' || lower === 'failure') {
    return { label: titleCase(raw), tone: 'attention' };
  }
  if (
    lower === 'complete' ||
    lower === 'completed' ||
    lower === 'ok' ||
    lower === 'success' ||
    lower === 'done' ||
    lower === 'ingested'
  ) {
    return { label: titleCase(raw), tone: 'good' };
  }
  return { label: titleCase(raw), tone: 'learning' };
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

function LatestUploadChangelogBody({ upload, diff }: { upload: UploadRun; diff: UploadDiff }) {
  const dayWord = diff.newDays === 1 ? 'day' : 'days';
  const updatedWord = diff.updatedDays === 1 ? 'day' : 'days';
  const sessionWord = diff.newSessions === 1 ? 'session' : 'sessions';
  const tiles = [
    { label: 'New days', value: `+${fmtCount(diff.newDays)} new ${dayWord}` },
    {
      label: 'New date span',
      value: diff.newDaysMin && diff.newDaysMax ? `${diff.newDaysMin} → ${diff.newDaysMax}` : DASH,
    },
    { label: 'Updated days', value: `+${fmtCount(diff.updatedDays)} updated ${updatedWord}` },
    { label: 'New sessions', value: `+${fmtCount(diff.newSessions)} ${sessionWord}` },
    { label: 'New 1 Hz rows', value: `+${fmtCount(diff.newOneHzRows)}` },
    { label: 'New RR rows', value: `+${fmtCount(diff.newRRRows)}` },
  ];
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-ink">Latest upload changelog</h3>
          <p className="mt-0.5 break-all text-[12px] text-muted">
            {upload.filename}
            {upload.createdAt ? ` · ${fmtRelative(upload.createdAt)}` : ''}
          </p>
        </div>
        <span className="text-[11.5px] text-muted">Compared with previous snapshot</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <StatBlock key={t.label} label={t.label} value={t.value} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2 text-[12px] text-muted">
        <span className="font-medium text-dim">Source changes</span>
        {diff.newSeams?.length ? (
          diff.newSeams.map((seam) => (
            <span key={seam} className="inline-flex items-start gap-1 text-left text-amber">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>{seam}</span>
            </span>
          ))
        ) : (
          <span>No new provenance seams in this upload.</span>
        )}
      </div>
      <p className="tnum mt-2 text-[12px] text-muted">
        After this upload: {fmtCount(diff.totalDaysAfter)} days · {fmtCount(diff.totalSessionsAfter)} sessions
        {diff.previousSnapshotId ? ` · previous snapshot ${diff.previousSnapshotId}` : ''}
      </p>
    </div>
  );
}

function sensorPeriodTitle(r: RegimeSummary): string {
  const s = (r.source ?? '').toLowerCase();
  const d = (r.deviceFamily ?? '').toLowerCase();
  if (s.includes('whoop')) return 'WHOOP historical import';
  if (s === 'band' || s.includes('native') || d.includes('gen5')) return 'Native Gen5 band';
  const base = r.source ? titleCase(r.source) : 'Sensor';
  return r.deviceFamily ? `${base} · ${titleCase(r.deviceFamily)}` : base;
}

function SensorPeriodsSection() {
  const cohortsQuery = useCohorts('month');
  const insightsQuery = useDeterministicInsights('all');

  const cohortsRegimes = cohortsQuery.data?.regimes ?? [];
  const regimes: RegimeSummary[] =
    cohortsRegimes.length > 0 ? cohortsRegimes : insightsQuery.data?.longitudinal?.regimes ?? [];
  const loading =
    cohortsQuery.isLoading && !cohortsQuery.data && insightsQuery.isLoading && !insightsQuery.data;
  const error = cohortsQuery.isError && insightsQuery.isError ? cohortsQuery.error : null;

  return (
    <section>
      <SectionHeader
        title="Sensor periods & calibration"
        subtitle="Each sensor and algorithm version keeps its own baseline — they are never blended."
        action={
          <span className="tnum text-[12px] text-muted">
            {regimes.length} period{regimes.length === 1 ? '' : 's'}
          </span>
        }
      />
      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-[180px] rounded-2xl" />
          ))}
        </div>
      ) : error ? (
        <ErrorState
          title="Could not load sensor periods"
          error={error}
          onRetry={() => {
            void cohortsQuery.refetch();
            void insightsQuery.refetch();
          }}
        />
      ) : regimes.length === 0 ? (
        <p className="surface px-4 py-8 text-center text-[12px] leading-relaxed text-muted">
          No sensor periods yet. Import history to see WHOOP-era exports and native Gen5 captures kept separate.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {regimes.map((r, idx) => {
            const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
            const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
            const title = sensorPeriodTitle(r);
            const heading = r.calibrating
              ? `${title} · Calibrating (${r.days} of ${target} nights)`
              : `${title} · ${r.days} days`;
            return (
              <article key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`} className="surface p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-semibold leading-snug text-ink">{heading}</h3>
                    {r.from && r.to ? (
                      <p className="mt-1 text-[12px] text-muted">
                        {fmtDay(r.from, { month: 'short', day: 'numeric', year: 'numeric' })} →{' '}
                        {fmtDay(r.to, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </p>
                    ) : null}
                  </div>
                  <StatusBadge tone={r.calibrating ? 'learning' : 'good'} size="sm" />
                </div>

                {r.calibrating ? (
                  <div className="mt-3">
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${pct}%`, background: '#F59E0B' }}
                      />
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-muted">
                      {Math.round(pct)}% of the way to a stable personal baseline
                    </p>
                  </div>
                ) : null}

                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <MiniStat label="Readiness" value={fmtNumber(r.readiness ?? r.readinessMean, 1)} />
                  <MiniStat label="HRV" value={fmtUnit(r.rmssd ?? r.rmssdMean, 1, 'ms')} />
                  <MiniStat label="Resting HR" value={fmtUnit(r.rhr ?? r.rhrMean, 1, 'bpm')} />
                  <MiniStat label="Sleep" value={fmtSleepHours(r.tstMin ?? r.tstMinMean)} />
                  <MiniStat label="Strain" value={fmtNumber(r.strain ?? r.strainMean, 2)} />
                </div>

                <MathDisclosure label="Show sensor identifiers" variant="plain" className="mt-3">
                  <p className="break-all font-mono text-[11.5px] text-muted">
                    {r.source || 'unknown'} / {r.deviceFamily || 'unknown'} / v{r.algoVersion}
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted">
                    Calibration target {target} nights
                    {r.from && r.to ? ` · ${r.from} → ${r.to}` : ''}
                  </p>
                </MathDisclosure>
              </article>
            );
          })}
        </div>
      )}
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

function DomainRecords() {
  const domainQuery = useDomain({ limit: 100 });
  const domainCounts = Object.entries(domainQuery.data?.counts ?? {})
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  const domainTotal = domainCounts.reduce((acc, [, n]) => acc + n, 0);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Database size={13} className="text-muted" />
          <h3 className="text-[13px] font-semibold text-ink">Linked records</h3>
        </div>
        <span className="tnum text-[12px] text-muted">{fmtCount(domainTotal)} records</span>
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-muted">
        Optional journal, food, medication, lab and ECG rows from imported snapshots. Missing tables stay empty —
        nothing is invented.
      </p>
      {domainQuery.isLoading ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : domainQuery.isError ? (
        <div className="mt-3">
          <ErrorState
            title="Could not load linked records"
            error={domainQuery.error}
            onRetry={() => void domainQuery.refetch()}
          />
        </div>
      ) : domainCounts.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-5 text-center text-[12px] leading-relaxed text-muted">
          No linked records in these exports yet.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
          {domainCounts.map(([table, count]) => (
            <MiniStat
              key={table}
              label={DOMAIN_TABLE_LABELS[table] ?? titleCase(table)}
              value={fmtCount(count)}
            />
          ))}
        </div>
      )}
    </div>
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

  const healthTone: StatusTone = statusQuery.isError
    ? 'attention'
    : !status
      ? 'learning'
      : counts?.quarantinedBuckets
        ? 'watch'
        : 'good';
  const healthWord = statusQuery.isError
    ? 'Archive unavailable'
    : !status
      ? 'Checking archive'
      : counts?.quarantinedBuckets
        ? 'Needs review'
        : 'Healthy';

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
      {/* Archive health + upload/inbox */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="surface p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-emerald">
                <Activity size={14} />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Archive health</h2>
                <p className="mt-1 text-[12px] text-muted">Local Parquet archive and latest upload changes.</p>
              </div>
            </div>
            <StatusBadge tone={healthTone} />
          </div>

          {statusQuery.isLoading && !status ? (
            <div className="mt-4 space-y-2">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-28 w-full rounded-xl" />
            </div>
          ) : statusQuery.isError ? (
            <div className="mt-4">
              <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
            </div>
          ) : (
            <>
              <p className="tnum mt-4 text-[15px] font-medium text-ink">
                {healthWord}{' '}
                <span className="font-normal text-dim">
                  · {fmtCount(counts?.days ?? null)} days · {fmtCount(counts?.sessions ?? null)} sessions
                </span>
              </p>
              <p className="mt-1 text-[12px] text-muted">
                {status?.dateRanges?.daily
                  ? `${status.dateRanges.daily.min} → ${status.dateRanges.daily.max}`
                  : 'No daily rows yet'}
                {status?.latestSnapshot ? ` · latest snapshot ${fmtRelative(status.latestSnapshot.createdAt)}` : ''}
              </p>
              {latestDiffUpload?.diff ? (
                <LatestUploadChangelogBody upload={latestDiffUpload} diff={latestDiffUpload.diff} />
              ) : (
                <p className="mt-4 border-t border-line pt-4 text-[12px] text-muted">
                  No upload changelog yet — import a snapshot to see what changed.
                </p>
              )}
            </>
          )}
        </section>

        <section className="surface p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-cyan">
              <FolderSearch size={14} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Upload &amp; inbox</h2>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">
                Parsed locally into Parquet + DuckDB. Duplicate SHA-256 is rejected safely.
              </p>
            </div>
          </div>

          <div className="mt-4">
            <UploadPanel />
          </div>

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-[13px] font-semibold text-ink">Inbox scan</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              Drop exports into{' '}
              <span className="break-all font-mono text-[11.5px] text-dim">
                {status?.inboxPath || '/data/inbox'}
              </span>{' '}
              from an SMB share or home-server sync. New files are polled every 15 seconds, or scan now.
              Duplicates are skipped by SHA-256.
            </p>
            <button
              type="button"
              onClick={runScan}
              disabled={scan.isPending}
              className="ring-focus mt-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-raised px-3.5 py-2 text-[12.5px] font-medium text-dim transition-all hover:border-line-strong hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
            >
              {scan.isPending ? (
                <span className="spin inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <ScanLine size={13} />
              )}
              Scan inbox folder
            </button>
            {scan.data ? (
              <div className="mt-3 space-y-1 text-[12px] text-muted">
                <p className="flex items-center justify-between gap-3">
                  <span>Scanned</span>
                  <span className="tnum text-ink">{scan.data.scanned}</span>
                </p>
                <p className="flex items-center justify-between gap-3">
                  <span>Ingested</span>
                  <span className="tnum text-ink">{scan.data.ingested.length}</span>
                </p>
                {scan.data.ingested.slice(0, 4).map((u) => (
                  <p key={u.uploadId ?? u.filename} className="truncate text-[11.5px] text-muted">
                    · {u.filename}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {/* Authoritative sensor periods */}
      <SensorPeriodsSection />

      {/* Collapsed technical inventory & storage */}
      <details className="surface group overflow-hidden">
        <summary className="ring-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 sm:px-5 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0">
            <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <HardDrive size={15} className="shrink-0 text-muted" />
              Technical Inventory &amp; Storage
            </span>
            <span className="tnum mt-1 block text-[12px] text-muted">
              {status
                ? `${fmtCount(counts?.days ?? null)} days · ${fmtCount(counts?.sessions ?? null)} sessions · ${fmtBytes(
                    storage?.parquetBytes ?? null,
                  )} Parquet`
                : 'Storage details'}
            </span>
          </div>
          <ChevronDown
            size={16}
            className="shrink-0 text-muted transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="space-y-5 border-t border-line p-4 sm:p-5">
          {statusQuery.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 rounded-xl" />
              ))}
            </div>
          ) : statusQuery.isError ? (
            <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
          ) : (
            <>
              <div>
                <h3 className="text-[13px] font-semibold text-ink">Storage</h3>
                <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
                  <StatBlock
                    label="Parquet store"
                    value={fmtBytes(storage?.parquetBytes ?? null)}
                    sub="Columnar archive · daily + raw"
                  />
                  <StatBlock
                    label="Snapshots"
                    value={fmtBytes(storage?.snapshotsBytes ?? null)}
                    sub="Raw .db sources retained"
                  />
                  <StatBlock
                    label="Metadata DB"
                    value={fmtBytes(storage?.metaBytes ?? null)}
                    sub="DuckDB catalog + uploads"
                  />
                  <StatBlock
                    label="Schema version"
                    value={status?.schemaVersion != null ? `v${status.schemaVersion}` : DASH}
                    sub="Snapshot format"
                  />
                  <StatBlock
                    label="Algorithm versions"
                    value={status?.algoVersions?.length ? status.algoVersions.map((v) => `v${v}`).join(', ') : DASH}
                    sub="Present in daily rows"
                  />
                  <StatBlock
                    label="Quarantine"
                    value={fmtCount(counts?.quarantinedBuckets ?? null)}
                    sub={
                      counts?.quarantinedBuckets == null
                        ? DASH
                        : counts.quarantinedBuckets
                          ? 'Buckets rejected by validation'
                          : 'All buckets decoded cleanly'
                    }
                  />
                </div>
              </div>

              <div className="border-t border-line pt-4">
                <h3 className="text-[13px] font-semibold text-ink">Inventory</h3>
                <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
                  <StatBlock
                    label="Days"
                    value={fmtCount(counts?.days ?? null)}
                    sub={
                      counts
                        ? `${fmtCount(counts.nativeDays)} native · ${fmtCount(counts.importedDays)} imported`
                        : undefined
                    }
                  />
                  <StatBlock label="Sessions" value={fmtCount(counts?.sessions ?? null)} sub="Workouts" />
                  <StatBlock label="1 Hz rows" value={fmtCount(counts?.oneHzRows ?? null)} sub="Band telemetry" />
                  <StatBlock label="RR rows" value={fmtCount(counts?.rrRows ?? null)} sub="Beat-to-beat" />
                  <StatBlock label="Archive buckets" value={fmtCount(counts?.archiveBuckets ?? null)} sub="Decoded" />
                  <StatBlock label="Battery rows" value={fmtCount(counts?.batteryRows ?? null)} sub="Discharge samples" />
                  <StatBlock label="Band events" value={fmtCount(counts?.bandEvents ?? null)} sub="Firmware signals" />
                  <StatBlock label="Raw frames" value={fmtCount(counts?.rawFrames ?? null)} sub="Archive diagnostics" />
                  <StatBlock
                    label="Date range"
                    value={
                      status?.dateRanges.daily
                        ? `${status.dateRanges.daily.min.slice(5)} → ${status.dateRanges.daily.max.slice(5)}`
                        : DASH
                    }
                    sub={
                      status?.dateRanges.daily && counts
                        ? `${fmtCount(counts.days)} daily rows`
                        : status?.dateRanges.daily
                          ? undefined
                          : 'No daily rows'
                    }
                  />
                  <StatBlock
                    label="Latest day"
                    value={status?.dateRanges.daily?.max ?? DASH}
                    sub={
                      counts
                        ? counts.quarantinedBuckets
                          ? 'Quarantine active'
                          : 'Archive healthy'
                        : undefined
                    }
                  />
                </div>
              </div>

              {status?.latestSnapshot ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-[12px] text-muted">
                  <span>Latest snapshot</span>
                  <span className="truncate font-mono text-[11.5px] text-dim">
                    {status.latestSnapshot.filename}
                  </span>
                  <span className="tnum">{fmtBytes(status.latestSnapshot.bytes)}</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11.5px]">
                    sha256 {status.latestSnapshot.sha256.slice(0, 12)}…
                    <button
                      type="button"
                      onClick={() => void copySha(status.latestSnapshot!.sha256, 'latest')}
                      className="ring-focus rounded p-1 text-muted transition-colors hover:bg-white/5 hover:text-ink"
                      aria-label="Copy latest snapshot SHA-256"
                      title={copiedKey === 'latest' ? 'Copied' : 'Copy full SHA-256'}
                    >
                      {copiedKey === 'latest' ? <Check size={11} className="text-emerald" /> : <Copy size={11} />}
                    </button>
                  </span>
                  <span className="tnum ml-auto">
                    {fmtDateTime(Date.parse(status.latestSnapshot.createdAt))}
                  </span>
                </div>
              ) : null}
            </>
          )}

          <div className="border-t border-line pt-4">
            <DomainRecords />
          </div>
        </div>
      </details>

      {/* Upload history */}
      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-semibold text-ink">Upload history</h2>
            <span className="tnum text-[12px] text-muted">{uploads.length}</span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11.5px] text-muted">
            <Radio size={10} /> {uploadsQuery.isFetching ? 'Syncing…' : 'Auto-refresh · 15s'}
          </span>
        </div>

        {uploadsQuery.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-9 rounded" />
            ))}
          </div>
        ) : uploadsQuery.isError ? (
          <div className="p-4">
            <p className="rounded-lg border border-amber/25 bg-amber/[0.05] px-3 py-2 text-[12px] text-amber">
              Upload history is unavailable. The endpoint may not be enabled on this server yet.
            </p>
          </div>
        ) : uploads.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-muted">
            No uploads recorded yet. Drop a snapshot above to start the archive.
          </p>
        ) : (
          <div className="max-h-[460px] overflow-auto">
            <table className="w-full min-w-[840px] border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                <tr className="border-b border-line text-[11.5px] text-muted">
                  <th className="px-4 py-2.5 font-medium">When</th>
                  <th className="px-3 py-2.5 font-medium">File</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 text-right font-medium">Days</th>
                  <th className="px-3 py-2.5 text-right font-medium">1 Hz</th>
                  <th className="px-3 py-2.5 text-right font-medium">RR</th>
                  <th className="px-3 py-2.5 text-right font-medium">Size</th>
                  <th className="px-3 py-2.5 text-right font-medium">Duration</th>
                  <th className="w-8 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {uploads.map((u, i) => {
                  const key = u.uploadId ?? `${u.filename}-${i}`;
                  const statusInfo = uploadStatus(u);
                  const expanded = expandedRow === key;
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-line/60 align-top transition-colors last:border-b-0 hover:bg-white/[0.025]">
                        <td className="whitespace-nowrap px-4 py-2.5 text-[11.5px] text-muted">
                          {u.createdAt ? fmtRelative(u.createdAt) : DASH}
                        </td>
                        <td className="max-w-[280px] px-3 py-2.5">
                          <div className="flex items-center gap-1">
                            <span
                              className="block min-w-0 flex-1 truncate font-mono text-[11.5px] text-dim"
                              title={u.filename}
                            >
                              {u.filename}
                            </span>
                            {u.sha256 ? (
                              <button
                                type="button"
                                onClick={() => void copySha(u.sha256!, key)}
                                className="ring-focus shrink-0 rounded p-1 text-muted transition-colors hover:bg-white/5 hover:text-ink"
                                aria-label={`Copy SHA-256 for ${u.filename}`}
                                title={copiedKey === key ? 'Copied' : `Copy SHA-256 · ${u.sha256.slice(0, 12)}…`}
                              >
                                {copiedKey === key ? (
                                  <Check size={11} className="text-emerald" />
                                ) : (
                                  <Copy size={11} />
                                )}
                              </button>
                            ) : null}
                          </div>
                          {u.duplicate ? <span className="text-[11px] text-amber">Duplicate SHA-256</span> : null}
                          {u.diff ? (
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
                              <span className="text-emerald">
                                +{u.diff.newDays} new {u.diff.newDays === 1 ? 'day' : 'days'}
                              </span>
                              {u.diff.newSessions > 0 ? (
                                <span className="text-cyan">
                                  +{u.diff.newSessions} {u.diff.newSessions === 1 ? 'session' : 'sessions'}
                                </span>
                              ) : null}
                              {u.diff.updatedDays > 0 ? (
                                <span className="text-amber">+{u.diff.updatedDays} updated</span>
                              ) : null}
                              {u.diff.newSeams?.length ? (
                                <span className="text-amber" title={u.diff.newSeams.join('\n')}>
                                  {u.diff.newSeams.length} seam{u.diff.newSeams.length === 1 ? '' : 's'}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </td>
                        <td className="max-w-[230px] px-3 py-2.5">
                          <StatusBadge tone={statusInfo.tone} label={statusInfo.label} size="sm" />
                          {u.error ? (
                            <p className="mt-1 whitespace-normal break-words text-[11.5px] leading-snug text-rose">
                              {u.error}
                            </p>
                          ) : null}
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">
                          {fmtCount(u.stats?.daysUpserted ?? null)}
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">
                          {fmtCount(u.stats?.oneHzRows ?? null)}
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">
                          {fmtCount(u.stats?.rrRows ?? null)}
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">{fmtBytes(u.bytes ?? null)}</td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">
                          {u.stats?.durationMs != null ? `${fmtNumber(u.stats.durationMs, 0)} ms` : DASH}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedRow(expanded ? null : key)}
                            aria-expanded={expanded}
                            aria-label={expanded ? `Hide details for ${u.filename}` : `Show details for ${u.filename}`}
                            title={expanded ? 'Hide details' : 'Show details'}
                            className="ring-focus grid h-7 w-7 place-items-center rounded text-muted transition-colors hover:bg-white/5 hover:text-ink"
                          >
                            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="border-b border-line/60 bg-[#0A0D13]/70">
                          <td colSpan={9} className="px-4 py-3.5">
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                              <p className="mt-3 rounded-lg border border-rose/25 bg-rose/[0.05] px-3 py-2 text-[12px] leading-relaxed text-rose">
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

      <p className="text-[11.5px] leading-relaxed text-muted">
        .db and .db.gz snapshots are hashed before ingest. Nothing is uploaded anywhere — the server only writes to
        local Parquet and DuckDB.
      </p>
    </div>
  );
}
