import type { Composition } from '../../geometry/schema.ts';
import type { RfqTier } from '../../rfq/detailed.ts';
import type { RfqLanguage } from '../../rfq/quick.ts';
import {
  computeDocumentFingerprint,
  computeRevisionContentKey,
  openDocumentStore,
  RevisionLimitReached,
  type DocumentStatus,
} from '../../storage/documents.ts';
import type { ProjectSnapshot } from '../../storage/projects.ts';
import { requestDetailedRfqPdf, requestQuickRfqPdf } from '../quick-rfq/helpers.ts';

export type IssueRfqInput = {
  snapshot: ProjectSnapshot;
  composition?: Composition;
  tier: RfqTier;
  language: RfqLanguage;
  releaseNote?: string;
  /** Note stored with the revision in the history (defaults to the release note). */
  historyNote?: string;
  unknownCount: number;
  status?: DocumentStatus;
  signal?: AbortSignal;
};

export type IssuedRfqDocument = {
  blob: Blob;
  filename: string;
  /** Revision printed on the document and stored in the history; undefined if history is unavailable. */
  revision?: number;
  revisionId?: string;
  historySaved: boolean;
};

/**
 * The single way to issue a factory document from any workspace:
 * 1. reserve the revision number atomically (EN / 中文 copies of the same content share it),
 * 2. render the PDF with that number and the actual issue date,
 * 3. record the PDF in the document history.
 * If the history store is unavailable the PDF is still issued, without a revision number,
 * rather than with a number that the history does not know.
 */
export async function issueRfqDocument(input: IssueRfqInput): Promise<IssuedRfqDocument> {
  const { snapshot, composition, tier, language, signal } = input;
  const { project } = snapshot;
  const issuedAt = new Date().toISOString();
  const releaseNote = input.releaseNote?.trim() || undefined;

  let revision: number | undefined;
  try {
    const store = await openDocumentStore();
    try {
      revision = await store.reserveRevision(project.id, computeRevisionContentKey(project, composition, tier));
    } finally {
      store.close();
    }
  } catch (error) {
    if (error instanceof RevisionLimitReached) throw error;
    revision = undefined;
  }

  const { blob, filename } = tier === 'detailed'
    ? await requestDetailedRfqPdf(snapshot, language, { composition, revision, issuedAt, releaseNote }, signal)
    : await requestQuickRfqPdf(snapshot, language, composition, signal);
  signal?.throwIfAborted();

  if (revision === undefined) return { blob, filename, historySaved: false };
  try {
    const store = await openDocumentStore();
    try {
      const saved = await store.saveRevision({
        projectId: project.id,
        projectName: project.name,
        projectCode: project.code,
        tier,
        language,
        status: input.status ?? 'ready',
        revision,
        fingerprint: computeDocumentFingerprint(project, composition, tier, language),
        compositionId: composition?.id,
        compositionName: composition?.name,
        photoCount: project.photos.length,
        unknownCount: input.unknownCount,
        pdfFilename: filename,
        pdfBlob: blob,
        note: input.historyNote ?? releaseNote ?? '',
      });
      return { blob, filename, revision, revisionId: saved.id, historySaved: true };
    } finally {
      store.close();
    }
  } catch {
    return { blob, filename, revision, historySaved: false };
  }
}
