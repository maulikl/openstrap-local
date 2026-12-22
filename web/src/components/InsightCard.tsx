import {
  Activity,
  Brain,
  ChevronRight,
  Database,
  Flame,
  Moon,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import type { InsightCard } from '../lib/types';
import { MathDisclosure, StatusBadge, statusToneFromSeverity } from './ui';

const CATEGORY_ICON: Record<string, LucideIcon> = {
  load: TrendingUp,
  recovery: Activity,
  sleep: Moon,
  anomaly: Flame,
  correlation: Brain,
  raw: Database,
};

const CATEGORY_LABEL: Record<string, string> = {
  load: 'Training load',
  recovery: 'Recovery',
  sleep: 'Sleep',
  anomaly: 'Anomaly',
  correlation: 'Correlation',
  raw: 'Sensor data',
};

function humanCategory(category: string): string {
  return CATEGORY_LABEL[category] ?? category.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function InsightCardView({
  card,
  onOpen,
  dense = false,
}: {
  card: InsightCard;
  onOpen?: () => void;
  dense?: boolean;
}) {
  const tone = statusToneFromSeverity(card.severity);
  const Icon = CATEGORY_ICON[card.category] ?? Brain;
  const body = card.whatItMeans ?? card.detail;

  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-dim">
          <Icon size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={tone} />
            <span className="text-[12px] text-muted">{humanCategory(card.category)}</span>
          </div>

          <h3 className="mt-2 text-[14px] font-semibold leading-snug text-ink">{card.title}</h3>
          {body ? (
            <p className={`mt-1 text-[13px] leading-relaxed text-body ${dense ? 'line-clamp-2' : ''}`}>{body}</p>
          ) : null}

          {card.whatToTry ? (
            <p className="mt-2 text-[13px] leading-relaxed text-dim">
              <span className="font-medium text-emerald">Try:</span> {card.whatToTry}
            </p>
          ) : null}

          {card.evidence ? (
            <MathDisclosure label="Show evidence" variant="plain" className="mt-3">
              <p className="break-words font-mono text-[11px] leading-relaxed text-muted">{card.evidence}</p>
            </MathDisclosure>
          ) : null}

          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="ring-focus mt-3 inline-flex items-center gap-1 rounded-md text-[12.5px] font-medium text-muted transition-colors hover:text-ink"
            >
              Open in Insights <ChevronRight size={13} />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
