import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Inbox, RefreshCw } from 'lucide-react';
import { fmtSigned } from '../lib/format';

export function Spinner({ size = 15, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`spin ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.18" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function ErrorState({
  title = 'Could not load this view',
  error,
  onRetry,
}: {
  title?: string;
  error: unknown;
  onRetry?: () => void;
}) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unexpected error';
  return (
    <div className="surface flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-rose/10 text-rose">
        <AlertTriangle size={18} />
      </span>
      <div>
        <p className="text-[14px] font-medium text-ink">{title}</p>
        <p className="mt-1 max-w-[420px] text-[12px] leading-relaxed text-muted">{message}</p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 text-[12px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink"
        >
          <RefreshCw size={12} /> Retry
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-surface/40 px-6 py-12 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-xl border border-line bg-raised text-muted">
        {icon ?? <Inbox size={18} />}
      </span>
      <div>
        <p className="text-[13.5px] font-medium text-ink">{title}</p>
        {description ? <p className="mt-1 max-w-[440px] text-[12px] leading-relaxed text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Pill({
  children,
  color = '#98A2B3',
  bg,
  border,
  className = '',
  title,
}: {
  children: ReactNode;
  color?: string;
  bg?: string;
  border?: string;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-[3px] text-[10.5px] font-medium leading-none ${className}`}
      style={{
        color,
        background: bg ?? `${color}14`,
        border: `1px solid ${border ?? `${color}33`}`,
      }}
    >
      {children}
    </span>
  );
}

export function DeltaBadge({
  delta,
  digits = 1,
  unit = '',
  positiveIsGood = true,
  suffix = 'vs 28d',
  compact = false,
}: {
  delta: number | null | undefined;
  digits?: number;
  unit?: string;
  positiveIsGood?: boolean;
  suffix?: string;
  compact?: boolean;
}) {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return <span className="text-[11px] text-faint">No baseline</span>;
  }
  const good = (delta >= 0) === positiveIsGood;
  const flat = Math.abs(delta) < 0.05 * 10 ** -digits;
  const color = flat ? '#6B7488' : good ? '#10B981' : '#F43F5E';
  const Icon = delta >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color }}>
      {flat ? null : <Icon size={12} strokeWidth={2.2} />}
      <span className="tnum">{fmtSigned(delta, digits, unit)}</span>
      {!compact && suffix ? <span className="font-normal text-faint">{suffix}</span> : null}
    </span>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className = '',
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-[10px] border border-line bg-[#0A0D13] p-0.5 ${className}`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`rounded-[7px] font-medium transition-all ${
              size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-[12px]'
            } ${
              active
                ? 'bg-elevated text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.4)]'
                : 'text-muted hover:text-dim'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  action,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3.5 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow ? <p className="label mb-1">{eyebrow}</p> : null}
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-all disabled:cursor-not-allowed disabled:opacity-45 ring-focus';
  const sizes = size === 'sm' ? 'px-2.5 py-1.5 text-[11.5px]' : 'px-3.5 py-2 text-[12.5px]';
  const variants: Record<ButtonVariant, string> = {
    primary:
      'bg-emerald text-[#04120c] hover:bg-[#0ea472] shadow-[0_1px_0_rgba(255,255,255,0.18)_inset,0_6px_16px_-6px_rgba(16,185,129,0.6)]',
    secondary:
      'border border-line bg-raised text-dim hover:border-line-strong hover:bg-elevated hover:text-ink',
    ghost: 'text-muted hover:bg-white/5 hover:text-ink',
    danger: 'border border-rose/30 bg-rose/10 text-rose hover:bg-rose/15',
  };
  return (
    <button className={`${base} ${sizes} ${variants[variant]} ${className}`} disabled={rest.disabled || loading} {...rest}>
      {loading ? <Spinner size={13} /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid h-7 w-7 place-items-center rounded-md text-muted transition-colors hover:bg-white/5 hover:text-ink ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
