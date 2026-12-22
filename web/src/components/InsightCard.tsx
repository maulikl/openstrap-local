import { Activity, Brain, Database, Flame, Moon, TrendingUp, type LucideIcon } from 'lucide-react';
import type { InsightCard } from '../lib/types';
import { severityTone } from '../lib/metrics';

const CATEGORY_ICON: Record<string, LucideIcon> = {
  load: TrendingUp,
  recovery: Activity,
  sleep: Moon,
  anomaly: Flame,
  correlation: Brain,
  raw: Database,
};

export function InsightCardView({
  card,
  onOpen,
  dense = false,
}: {
  card: InsightCard;
  onOpen?: () => void;
  dense?: boolean;
}) {
  const tone = severityTone(card.severity);
  const Icon = CATEGORY_ICON[card.category] ?? Brain;
  const hasPlainEnglish = Boolean(card.whatItMeans || card.whatToTry);

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      aria-label={`${card.title}. ${card.whatItMeans ?? card.detail}`}
      className={`group relative w-full overflow-hidden rounded-xl border border-line bg-surface p-4 text-left transition-all ${
        onOpen ? 'card-hover cursor-pointer' : 'cursor-default'
      }`}
    >
      <span className="absolute inset-y-0 left-0 w-[2px]" style={{ background: tone.color }} />
      <span
        className="pointer-events-none absolute -right-12 -top-12 h-28 w-28 rounded-full opacity-[0.06] blur-2xl"
        style={{ background: tone.color }}
      />
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg"
          style={{ background: tone.bg, color: tone.color, border: `1px solid ${tone.border}` }}
        >
          <Icon size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[9px] font-semibold uppercase tracking-[0.12em]" style={{ color: tone.color }}>
              {card.severity}
            </span>
            <span className="text-[9px] uppercase tracking-[0.12em] text-faint">· {card.category}</span>
            {card.metric ? (
              <span
                className="ml-auto rounded border border-line/70 bg-raised/60 px-1.5 py-px font-mono text-[8.5px] text-faint"
                title={`Metric: ${card.metric}`}
              >
                {card.metric}
              </span>
            ) : null}
          </div>

          <p className="mt-1 text-[13.5px] font-medium leading-snug text-ink">{card.title}</p>
          <p className={`mt-1 text-[12px] leading-relaxed text-muted ${dense ? 'line-clamp-2' : ''}`}>
            {card.detail}
          </p>

          {card.whatItMeans ? (
            <div className="mt-2.5 rounded-lg border border-line/70 bg-[#0B0F16] px-2.5 py-2">
              <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-dim">What this means for you</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-dim">{card.whatItMeans}</p>
            </div>
          ) : null}

          {card.whatToTry ? (
            <div
              className="mt-2 rounded-lg border px-2.5 py-2"
              style={{ borderColor: tone.border, background: tone.bg }}
            >
              <p className="text-[9px] font-semibold uppercase tracking-[0.1em]" style={{ color: tone.color }}>
                What to try
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-dim">{card.whatToTry}</p>
            </div>
          ) : null}

          {card.evidence ? (
            <p
              className={`mt-2 flex items-start gap-1.5 border-t border-line/60 pt-1.5 font-mono text-[9.5px] leading-relaxed text-faint ${
                dense && !hasPlainEnglish ? 'truncate' : ''
              }`}
              title={card.evidence}
            >
              <span className="shrink-0 uppercase tracking-[0.08em] text-faint/80">Evidence</span>
              <span className="min-w-0 break-words">{card.evidence}</span>
            </p>
          ) : null}
        </div>
      </div>
    </button>
  );
}
