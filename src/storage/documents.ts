import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { z } from 'zod';
import type { Project } from '../domain/project.ts';
import type { Composition } from '../geometry/schema.ts';
import { rfqTierSchema, type RfqTier } from '../rfq/detailed.ts';
import { languageSchema, type RfqLanguage } from '../rfq/quick.ts';

export const documentStatusSchema = z.enum(['draft', 'ready', 'sent']);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const documentRevisionMetaSchema = z.strictObject({
  id: z.string().uuid(),
  projectId: z.string().min(1).max(128),
  projectName: z.string().min(1).max(160),
  projectCode: z.string().max(80),
  revision: z.number().int().min(1).max(999),
  tier: rfqTierSchema,
  language: languageSchema,
  status: documentStatusSchema,
  fingerprint: z.string().min(1).max(200_000),
  compositionId: z.string().max(128).optional(),
  compositionName: z.string().max(160).optional(),
  photoCount: z.number().int().min(0).max(8),
  unknownCount: z.number().int().min(0).max(500),
  pdfFilename: z.string().min(1).max(255),
  pdfSizeBytes: z.number().int().positive(),
  note: z.string().max(400),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type DocumentRevisionMeta = z.infer<typeof documentRevisionMetaSchema>;
export type DocumentRevision = DocumentRevisionMeta & { pdfBlob: Blob };

type StoredDocumentRecord = {
  meta: DocumentRevisionMeta;
  pdfBlob: Blob;
};

/** Per-project revision counter. `byContent` maps a content key to its revision number. */
type RevisionCounter = { projectId: string; last: number; byContent: Record<string, number> };

interface DocumentDatabase extends DBSchema {
  revisions: {
    key: string;
    value: StoredDocumentRecord;
    indexes: {
      'by-project-id': string;
      'by-created-at': string;
    };
  };
  counters: { key: string; value: RevisionCounter };
}

const storeName = 'revisions';
const counterStore = 'counters';
export const maxRevision = 999;

export class RevisionLimitReached extends Error {}

/** Compact, stable hash (cyrb53) so a long fingerprint can key a revision without storing it twice. */
function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * Identifies the content of a document independent of its language: the EN, 中文 and EN/中文 copies
 * of the same project state share one revision number, while any change of content gets a new one.
 */
export function computeRevisionContentKey(
  project: Project,
  composition: Composition | undefined,
  tier: RfqTier,
): string {
  const { createdAt: _c, updatedAt: _u, ...stableProject } = project;
  return `${tier}:${hashText(JSON.stringify({ project: stableProject, composition: composition ?? null }))}`;
}

export function computeDocumentFingerprint(
  project: Project,
  composition: Composition | undefined,
  tier: RfqTier,
  language: RfqLanguage,
): string {
  const { createdAt: _c, updatedAt: _u, ...stableProject } = project;
  return JSON.stringify({
    tier,
    language,
    project: stableProject,
    composition: composition ?? null,
  });
}

function validateRecord(record: StoredDocumentRecord): DocumentRevision {
  const meta = documentRevisionMetaSchema.parse(record.meta);
  if (!(record.pdfBlob instanceof Blob) || record.pdfBlob.size !== meta.pdfSizeBytes) {
    throw new Error(`Stored PDF blob does not match metadata for ${meta.pdfFilename}.`);
  }
  return { ...meta, pdfBlob: record.pdfBlob };
}

export type SaveRevisionInput = {
  projectId: string;
  projectName: string;
  projectCode: string;
  tier: RfqTier;
  language: RfqLanguage;
  status?: DocumentStatus;
  fingerprint: string;
  compositionId?: string;
  compositionName?: string;
  photoCount: number;
  unknownCount: number;
  pdfFilename: string;
  pdfBlob: Blob;
  note?: string;
  revision?: number;
};

export interface DocumentStore {
  nextRevisionNumber(projectId: string): Promise<number>;
  /**
   * Atomically assigns the revision number for this content before the PDF is rendered. Two tabs
   * issuing different content always get different numbers; re-issuing the same content (for example
   * in another language) reuses its number. Throws `RevisionLimitReached` after revision 999.
   */
  reserveRevision(projectId: string, contentKey: string): Promise<number>;
  saveRevision(input: SaveRevisionInput): Promise<DocumentRevision>;
  get(id: string): Promise<DocumentRevision | undefined>;
  list(projectId?: string): Promise<DocumentRevisionMeta[]>;
  updateMeta(
    id: string,
    patch: { status?: DocumentStatus; note?: string },
  ): Promise<DocumentRevisionMeta | undefined>;
  remove(id: string): Promise<void>;
  close(): void;
}

export async function openDocumentStore(
  database = 'light-forge-documents',
): Promise<DocumentStore> {
  let active: IDBPDatabase<DocumentDatabase> | undefined;
  const db = await openDB<DocumentDatabase>(database, 2, {
    upgrade(dbInstance, oldVersion) {
      if (oldVersion < 1) {
        const store = dbInstance.createObjectStore(storeName, { keyPath: 'meta.id' });
        store.createIndex('by-project-id', 'meta.projectId');
        store.createIndex('by-created-at', 'meta.createdAt');
      }
      if (oldVersion < 2) dbInstance.createObjectStore(counterStore, { keyPath: 'projectId' });
    },
    blocking() {
      active?.close();
    },
  });
  active = db;

  async function nextRevisionNumber(projectId: string): Promise<number> {
    const [existing, counter] = await Promise.all([
      db.getAllFromIndex(storeName, 'by-project-id', projectId),
      db.get(counterStore, projectId),
    ]);
    let maxRev = counter?.last ?? 0;
    for (const item of existing) {
      if (item.meta.revision > maxRev) maxRev = item.meta.revision;
    }
    return maxRev + 1;
  }

  async function reserveRevision(projectId: string, contentKey: string): Promise<number> {
    // One readwrite transaction over both stores: IndexedDB serialises it against other tabs.
    const tx = db.transaction([storeName, counterStore], 'readwrite');
    const counters = tx.objectStore(counterStore);
    let counter = await counters.get(projectId);
    if (!counter) {
      const existing = await tx.objectStore(storeName).index('by-project-id').getAll(projectId);
      const byContent: Record<string, number> = {};
      counter = { projectId, last: existing.reduce((max, item) => Math.max(max, item.meta.revision), 0), byContent };
    }
    const known = counter.byContent[contentKey];
    if (known) {
      await tx.done;
      return known;
    }
    if (counter.last >= maxRevision) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new RevisionLimitReached(`Revision limit (${maxRevision}) reached for this project.`);
    }
    const revision = counter.last + 1;
    await counters.put({ projectId, last: revision, byContent: { ...counter.byContent, [contentKey]: revision } });
    await tx.done;
    return revision;
  }

  return {
    nextRevisionNumber,
    reserveRevision,
    async saveRevision(input) {
      if (!(input.pdfBlob instanceof Blob) || input.pdfBlob.size <= 0) {
        throw new Error('Document revision requires a non-empty PDF file.');
      }
      const now = new Date().toISOString();
      const revision = input.revision ?? (await reserveRevision(
        input.projectId,
        `unkeyed:${hashText(input.fingerprint)}`,
      ));
      const meta = documentRevisionMetaSchema.parse({
        id: crypto.randomUUID(),
        projectId: input.projectId,
        projectName: input.projectName.trim() || 'Проект без названия',
        projectCode: input.projectCode.trim(),
        revision,
        tier: input.tier,
        language: input.language,
        status: input.status ?? 'draft',
        fingerprint: input.fingerprint,
        compositionId: input.compositionId,
        compositionName: input.compositionName,
        photoCount: input.photoCount,
        unknownCount: input.unknownCount,
        pdfFilename: input.pdfFilename,
        pdfSizeBytes: input.pdfBlob.size,
        note: (input.note ?? '').trim().slice(0, 400),
        createdAt: now,
        updatedAt: now,
      });
      const record: StoredDocumentRecord = { meta, pdfBlob: input.pdfBlob };
      await db.put(storeName, record);
      return validateRecord(record);
    },
    async get(id) {
      const found = await db.get(storeName, id);
      return found ? validateRecord(found) : undefined;
    },
    async list(projectId) {
      const records = projectId
        ? await db.getAllFromIndex(storeName, 'by-project-id', projectId)
        : await db.getAllFromIndex(storeName, 'by-created-at');
      return records
        .map(record => documentRevisionMetaSchema.parse(record.meta))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.revision - a.revision);
    },
    async updateMeta(id, patch) {
      const found = await db.get(storeName, id);
      if (!found) return undefined;
      const updatedMeta = documentRevisionMetaSchema.parse({
        ...found.meta,
        status: patch.status ?? found.meta.status,
        note: patch.note !== undefined ? patch.note.trim().slice(0, 400) : found.meta.note,
        updatedAt: new Date().toISOString(),
      });
      await db.put(storeName, { meta: updatedMeta, pdfBlob: found.pdfBlob });
      return updatedMeta;
    },
    async remove(id) {
      await db.delete(storeName, id);
    },
    close() {
      db.close();
    },
  };
}
