import { sources, type Source } from '@/domain/project';

const shortLabels: Record<Source | 'unknown', string> = {
  documentation: 'документ',
  user: 'вы',
  estimated: 'оценка',
  unknown: 'неизвестно',
};

/**
 * Compact provenance marker used next to values: ● documented, ● entered by the user,
 * ◐ estimate, ○ unknown. The full meaning is in the tooltip and for screen readers.
 */
export function ProvenanceMark({ source }: { source: Source | 'unknown' }) {
  const full = source === 'unknown' ? 'Неизвестно — на подтверждение фабрике' : sources[source][0];
  return (
    <span className={`lf-prov lf-prov--${source}`} title={full}>
      <span className="lf-prov-dot" aria-hidden="true" />
      <span className="lf-prov-label" aria-hidden="true">{shortLabels[source]}</span>
      <span className="lf-sr-only">{full}</span>
    </span>
  );
}
