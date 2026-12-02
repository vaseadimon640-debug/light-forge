import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMyline } from '../src/domain/myline.ts';
import { openDocumentStore, computeRevisionContentKey, RevisionLimitReached } from '../src/storage/documents.ts';
import { openDrawingStore } from '../src/storage/drawings.ts';
import { openProjectStore, ProjectConflictError } from '../src/storage/projects.ts';
import { removePhotoFromSnapshot } from '../src/ui/quick-rfq/helpers.ts';
import {
  commitWizardProject,
  COALESCE_WINDOW_MS,
  createWizardHistory,
  originalsForProject,
  redoWizardHistory,
  undoWizardHistory,
} from '../src/ui/configurator/wizardState.ts';

const photoProject = () => {
  const project = createMyline();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  project.photos = [{ id: 'photo-a', name: 'a.jpg', type: 'image/jpeg', size: bytes.length }];
  project.primaryPhotoId = 'photo-a';
  return { project, blob: new Blob([bytes], { type: 'image/jpeg' }) };
};

test('undoing a photo removal restores its original bytes and the snapshot stays savable', async () => {
  const { project, blob } = photoProject();
  const pool = { 'photo-a': blob };
  let history = createWizardHistory(project);
  const removed = removePhotoFromSnapshot({ project, originals: originalsForProject(project, pool) }, 'photo-a');
  history = commitWizardProject(history, removed.project);
  assert.deepEqual(originalsForProject(history.present, pool), {});

  history = undoWizardHistory(history);
  const restored = { project: history.present, originals: originalsForProject(history.present, pool) };
  const store = await openProjectStore('wizard-undo-photo');
  try {
    const saved = await store.save(restored);
    assert.deepEqual(new Uint8Array(await saved.originals['photo-a'].arrayBuffer()), new Uint8Array([1, 2, 3, 4]));
    // Redo removes it again; the saved snapshot then carries no orphan blob.
    history = redoWizardHistory(history);
    await store.save({ project: history.present, originals: originalsForProject(history.present, pool) },
      { expectedUpdatedAt: saved.project.updatedAt });
  } finally {
    store.close();
  }
});

test('consecutive keystrokes in one field form a single undo step', () => {
  const base = createMyline();
  let history = createWizardHistory(base);
  const named = (name: string) => ({ ...history.present, name });
  history = commitWizardProject(history, named('M'), 'name', 1000);
  history = commitWizardProject(history, named('MY'), 'name', 1300);
  history = commitWizardProject(history, named('MYL'), 'name', 1600);
  assert.equal(history.past.length, 1);
  assert.equal(undoWizardHistory(history).present.name, base.name);
  // Another field, or the same field after a pause, starts a new step.
  history = commitWizardProject(history, { ...history.present, code: 'X' }, 'code', 1700);
  history = commitWizardProject(history, named('MYLI'), 'name', 1700 + COALESCE_WINDOW_MS + 1);
  assert.equal(history.past.length, 3);
});

test('a save based on an outdated copy is refused instead of overwriting another tab', async () => {
  const project = createMyline();
  const store = await openProjectStore('conflict-test');
  try {
    const first = await store.save({ project, originals: {} });
    // Another tab saves a newer version.
    await new Promise(resolve => setTimeout(resolve, 2));
    const other = await store.save({ project: { ...first.project, name: 'Other tab' }, originals: {} },
      { expectedUpdatedAt: first.project.updatedAt });
    await assert.rejects(
      store.save({ project: { ...first.project, name: 'Stale tab' }, originals: {} }, { expectedUpdatedAt: first.project.updatedAt }),
      (error: unknown) => error instanceof ProjectConflictError && error.storedUpdatedAt === other.project.updatedAt,
    );
    assert.equal((await store.get(project.id))?.project.name, 'Other tab');
  } finally {
    store.close();
  }
});

test('revision numbers are reserved atomically and shared by language copies of the same content', async () => {
  const project = createMyline();
  const store = await openDocumentStore('revisions-reserve-test');
  try {
    const keyA = computeRevisionContentKey(project, undefined, 'detailed');
    const keyB = computeRevisionContentKey({ ...project, notes: 'changed' }, undefined, 'detailed');
    const keyQuick = computeRevisionContentKey(project, undefined, 'quick');
    // updatedAt alone does not change the content.
    assert.equal(computeRevisionContentKey({ ...project, updatedAt: '2030-01-01T00:00:00.000Z' }, undefined, 'detailed'), keyA);

    const [first, second] = await Promise.all([store.reserveRevision(project.id, keyA), store.reserveRevision(project.id, keyB)]);
    assert.notEqual(first, second, 'concurrent issues of different content never share a number');
    assert.deepEqual([first, second].sort(), [1, 2]);
    assert.equal(await store.reserveRevision(project.id, keyA), first, 'the 中文 copy reuses the EN number');
    assert.equal(await store.reserveRevision(project.id, keyQuick), 3);
    assert.equal(await store.nextRevisionNumber(project.id), 4);
  } finally {
    store.close();
  }
});

test('reservations continue after existing revisions and stop at the limit instead of repeating 999', async () => {
  const project = createMyline();
  const store = await openDocumentStore('revisions-limit-test');
  try {
    await store.saveRevision({
      projectId: project.id, projectName: project.name, projectCode: project.code, tier: 'detailed', language: 'en',
      fingerprint: 'f', photoCount: 0, unknownCount: 0, pdfFilename: 'a.pdf',
      pdfBlob: new Blob([new Uint8Array([1])], { type: 'application/pdf' }), revision: 998,
    });
    assert.equal(await store.reserveRevision(project.id, 'k1'), 999);
    await assert.rejects(store.reserveRevision(project.id, 'k2'), RevisionLimitReached);
    assert.equal(await store.reserveRevision(project.id, 'k1'), 999);
  } finally {
    store.close();
  }
});

test('attached PDF drawings are stored byte-for-byte per project', async () => {
  const store = await openDrawingStore('drawings-test');
  try {
    const bytes = new Uint8Array([37, 80, 68, 70, 45]);
    await store.put('p1', [{ id: 'd1', name: 'spec.pdf', size: bytes.length, type: 'application/pdf', blob: new Blob([bytes]) }]);
    const [restored] = await store.get('p1');
    assert.equal(restored.name, 'spec.pdf');
    assert.deepEqual(new Uint8Array(await restored.blob.arrayBuffer()), bytes);
    await store.put('p1', []);
    assert.deepEqual(await store.get('p1'), []);
    await assert.rejects(store.put('p2', [{ id: 'd', name: 'x.pdf', size: 99, type: 'application/pdf', blob: new Blob([bytes]) }]));
  } finally {
    store.close();
  }
});
