import { openDB, type DBSchema } from 'idb';
import { z } from 'zod';
import { maxDrawingBytes } from '../ai/gemini-contract.ts';

/**
 * Technical drawings (PDF) attached to a project, stored byte-for-byte next to the project snapshot.
 * They are kept apart from `ProjectSnapshot` so the canonical project schema and RFQ contract stay unchanged.
 */
export const maxDrawingsPerProject = 6;

const drawingMetaSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(255),
  size: z.number().int().min(1).max(maxDrawingBytes),
  type: z.literal('application/pdf'),
});
export type StoredDrawingMeta = z.infer<typeof drawingMetaSchema>;
export type StoredDrawing = StoredDrawingMeta & { blob: Blob };

type DrawingRecord = { projectId: string; drawings: StoredDrawing[]; updatedAt: string };

interface DrawingDatabase extends DBSchema {
  drawings: { key: string; value: DrawingRecord };
}

const storeName = 'drawings';

function validate(drawings: StoredDrawing[]): StoredDrawing[] {
  if (drawings.length > maxDrawingsPerProject) throw new Error(`At most ${maxDrawingsPerProject} drawings per project.`);
  return drawings.map(item => {
    const meta = drawingMetaSchema.parse({ id: item.id, name: item.name, size: item.size, type: item.type });
    if (!(item.blob instanceof Blob) || item.blob.size !== meta.size)
      throw new Error(`Stored drawing does not match its metadata: ${meta.name}.`);
    return { ...meta, blob: item.blob };
  });
}

export async function openDrawingStore(database = 'light-forge-drawings') {
  const db = await openDB<DrawingDatabase>(database, 1, {
    upgrade(instance) {
      instance.createObjectStore(storeName, { keyPath: 'projectId' });
    },
  });
  return {
    async get(projectId: string): Promise<StoredDrawing[]> {
      const record = await db.get(storeName, projectId);
      return record ? validate(record.drawings) : [];
    },
    async put(projectId: string, drawings: StoredDrawing[]): Promise<void> {
      if (!drawings.length) {
        await db.delete(storeName, projectId);
        return;
      }
      await db.put(storeName, { projectId, drawings: validate(drawings), updatedAt: new Date().toISOString() });
    },
    async remove(projectId: string): Promise<void> {
      await db.delete(storeName, projectId);
    },
    close(): void {
      db.close();
    },
  };
}
