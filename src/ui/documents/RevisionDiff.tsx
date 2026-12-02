'use client';

import { useMemo } from 'react';
import { diffRevisionFingerprints } from '@/rfq/revision-diff';

/** Collapsible list of field changes between two revisions (or a revision and the current project). */
export function RevisionDiff({ title, before, after }: { title: string; before: string; after: string }) {
  const changes = useMemo(() => diffRevisionFingerprints(before, after), [after, before]);
  if (changes === null) return null;
  return (
    <details className="lfw-more lf-docs-diff">
      <summary>
        {title}
        <span className="lfw-more-hint">{changes.length ? `${changes.length} изм.` : 'без изменений содержания'}</span>
      </summary>
      {changes.length > 0 && (
        <table className="lf-docs-diff-table">
          <thead>
            <tr><th scope="col">Где</th><th scope="col">Было</th><th scope="col">Стало</th></tr>
          </thead>
          <tbody>
            {changes.slice(0, 60).map(change => (
              <tr key={`${change.section}|${change.field}`}>
                <th scope="row"><span>{change.section}</span>{change.field}</th>
                <td>{change.before}</td>
                <td>{change.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {changes.length > 60 && <p className="lfw-more-hint">Показаны первые 60 изменений из {changes.length}.</p>}
    </details>
  );
}
