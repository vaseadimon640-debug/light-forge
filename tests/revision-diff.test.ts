import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMyline } from '../src/domain/myline.ts';
import { diffRevisionFingerprints } from '../src/rfq/revision-diff.ts';
import { computeDocumentFingerprint } from '../src/storage/documents.ts';

test('revision diff lists readable field changes and ignores language and timestamps', () => {
  const v1 = createMyline();
  const v2 = structuredClone(v1);
  v2.updatedAt = '2030-01-01T00:00:00.000Z';
  v2.mounting.tabletopFromFloorMm = { value: 750, source: 'user' };
  v2.components[0].materials[0] = { ...v2.components[0].materials[0], finish: 'brushedBrass' };
  v2.components[1].dimensions.width = { value: 720, source: 'documentation' };

  const before = computeDocumentFingerprint(v1, undefined, 'detailed', 'en');
  const sameContentOtherLanguage = computeDocumentFingerprint(v1, undefined, 'detailed', 'zh');
  assert.deepEqual(diffRevisionFingerprints(before, sameContentOtherLanguage), []);

  const changes = diffRevisionFingerprints(before, computeDocumentFingerprint(v2, undefined, 'detailed', 'en-zh'));
  assert.ok(changes);
  assert.deepEqual(changes.find(item => item.section === 'Монтаж'), {
    section: 'Монтаж', field: 'Столешница от пола, мм', before: '—', after: '750 (от пользователя)',
  });
  assert.ok(changes.some(item => item.section.startsWith('Large arc') && item.field === 'Отделка' && item.after === 'Шлифованная латунь'));
  assert.ok(changes.some(item => item.section.startsWith('Small arc') && item.before === '700 (от пользователя)' && item.after === '720 (по документации)'));
  assert.equal(changes.length, 3);
  assert.equal(diffRevisionFingerprints('not json', before), null);
});
