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

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      className={`group relative w-full overflow-hidden rounded-xl border border-line bg-surface p-4 text-left transition-all ${
        onOpen ? 'card-hover cursor-pointer' : 'cursor-default'
      }`}
    >
      <span className="absolute inset-y-0 left-0 w-[2px]" style={{ background: tone.color }} />
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg"
          style={{ background: tone.bg, color: tone.color, border: `1px solid ${tone.border}` }}
        >
          <Icon size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-semibold uppercase tracking-[0.12em]" style={{ color: tone.color }}>
              {card.severity}
            </span>
            <span className="text-[9px] uppercase tracking-[0.12em] text-faint">· {card.category}</span>
            {card.metric ? (
              <span className="ml-auto rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                {card.metric}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] font-medium leading-snug text-ink">{card.title}</p>
          <p className={`mt-1 text-[11.5px] leading-relaxed text-muted ${dense ? 'line-clamp-2' : ''}`}>{card.detail}</p>
          {card.evidence ? (
            <p className="mt-2 truncate rounded border border-line/70 bg-[#0A0D13] px-2 py-1 font-mono text-[9.5px] text-faint">
              {card.evidence}
            </p>
          ) : null}
        </div>
      </div>
    </button>
  );
}
