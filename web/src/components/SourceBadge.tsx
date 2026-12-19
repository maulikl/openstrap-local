import { FileArchive, HelpCircle, Radio } from 'lucide-react';
import { titleCase } from '../lib/format';
import { Pill } from './ui';

/**
 * Provenance is a first-class citizen: users must always be able to tell a
 * WHOOP export apart from native Gen5 band data — and never guess when the
 * provenance is missing.
 */
export function SourceBadge({
  source,
  deviceFamily,
  imported,
  algoVersion,
  compact = false,
}: {
  source?: string | null;
  deviceFamily?: string | null;
  imported?: boolean | null;
  algoVersion?: number | null;
  compact?: boolean;
}) {
  const hasSource = typeof source === 'string' && source.trim().length > 0;

  if (source === 'whoop_export' || imported === true) {
    return (
      <Pill color="#9AA6BA" title={source ?? 'Imported export'}>
        <FileArchive size={10} strokeWidth={2.2} />
        {compact ? 'Import' : 'WHOOP Import'}
      </Pill>
    );
  }

  const isBand = source === 'band' || (imported === false && (hasSource || Boolean(deviceFamily)));
  if (isBand) {
    return (
      <Pill color="#2DD4BF" title={algoVersion ? `Native band · algo v${algoVersion}` : 'Native band telemetry'}>
        <Radio size={10} strokeWidth={2.4} />
        {compact ? 'Native' : deviceFamily ? `Native ${deviceFamily.toUpperCase()}` : 'Native Band'}
        {!compact && algoVersion ? <span className="mono opacity-70">v{algoVersion}</span> : null}
      </Pill>
    );
  }

  if (!hasSource) {
    return (
      <Pill color="#6B7488" title={deviceFamily ? `Device: ${deviceFamily}` : 'No provenance recorded'}>
        <HelpCircle size={10} strokeWidth={2.2} />
        {compact ? 'Unknown' : 'Unknown'}
      </Pill>
    );
  }

  return (
    <Pill color="#6B7488" title={source ?? undefined}>
      <HelpCircle size={10} strokeWidth={1.8} />
      {titleCase(source)}
    </Pill>
  );
}
