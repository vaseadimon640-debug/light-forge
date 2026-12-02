import { dimensions, directions, driverTypes, finishes, ledTypes, materials, productTypes, sources } from '../domain/project.ts';

/**
 * “What changed between two issued revisions”: compares the project stored in each revision's
 * fingerprint (see computeDocumentFingerprint) and lists human-readable field changes.
 * Language and tier are ignored — EN and 中文 copies of the same content show no changes.
 */
export type RevisionChange = { section: string; field: string; before: string; after: string };

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Leaf = { section: string; field: string; value: string };

const unknown = '—';
const lookup = (table: Record<string, readonly [string, string, string]>, key: Json) =>
  typeof key === 'string' && table[key] ? table[key][0] : String(key ?? unknown);

const fieldLabels: Record<string, string> = {
  name: 'Название', code: 'Артикул', kind: 'Тип', orderQuantity: 'Количество в заказе', currency: 'Валюта',
  strictMaterials: 'Strict Materials', notes: 'Примечания', quantity: 'Количество в комплекте',
  cct: 'CCT, K', cri: 'CRI', watts: 'Мощность, Вт', lumens: 'Поток, лм', beamAngleDeg: 'Угол, °',
  ledType: 'Источник LED', directionId: 'Направление света', voltage: 'Напряжение', driver: 'Драйвер',
  dimming: 'Диммирование', ip: 'IP', material: 'Материал', materialDetail: 'Уточнение материала',
  finish: 'Отделка', finishDetail: 'Уточнение отделки', color: 'Цвет / RAL',
  ceilingFromFloorMm: 'Потолок от пола, мм', tabletopFromFloorMm: 'Столешница от пола, мм',
  lowestAboveTabletopMm: 'Низ над столом, мм', xMm: 'X, мм', yMm: 'Y, мм',
  canopyDropMm: 'Свес основания, мм', attachmentAboveLowestMm: 'Крепление над низом, мм',
  primaryPhotoId: 'Главное фото',
};

function formatValue(key: string, value: Json): string {
  if (value === null || value === undefined) return unknown;
  if (typeof value === 'object' && !Array.isArray(value) && 'value' in value) {
    const source = typeof value.source === 'string' && value.source in sources
      ? ` (${sources[value.source as keyof typeof sources][0].toLowerCase()})` : '';
    return `${value.value}${source}`;
  }
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (key === 'kind') return lookup(productTypes, value);
  if (key === 'material') return lookup(materials, value);
  if (key === 'finish') return lookup(finishes, value);
  if (key === 'directionId') return lookup(directions, value);
  if (key === 'driver') return lookup(driverTypes, value);
  if (key === 'ledType') return lookup(ledTypes, value);
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function flatten(project: Record<string, Json>): Map<string, Leaf> {
  const leaves = new Map<string, Leaf>();
  const put = (key: string, section: string, field: string, value: Json) => leaves.set(key, { section, field, value: formatValue(field.split(' · ').pop()!, value) });
  const label = (key: string) => fieldLabels[key] ?? (key in dimensions ? `${dimensions[key as keyof typeof dimensions][0]}, мм` : key);

  for (const key of ['name', 'code', 'kind', 'orderQuantity', 'currency', 'strictMaterials', 'notes'])
    put(`p.${key}`, 'Проект', label(key), project[key] ?? null);

  const components = Array.isArray(project.components) ? project.components as Record<string, Json>[] : [];
  const componentName = new Map<string, string>();
  for (const component of components) {
    const id = String(component.id);
    const name = String(component.name);
    componentName.set(id, name);
    put(`c.${id}.quantity`, name, label('quantity'), component.quantity ?? null);
    put(`c.${id}.kind`, name, label('kind'), component.kind ?? null);
    for (const [key, value] of Object.entries((component.dimensions ?? {}) as Record<string, Json>))
      put(`c.${id}.dim.${key}`, name, label(key), value);
    for (const [key, value] of Object.entries((component.light ?? {}) as Record<string, Json>)) {
      if (key === 'sources') continue;
      leaves.set(`c.${id}.light.${key}`, { section: name, field: label(key), value: formatValue(key, value) });
    }
    for (const material of (Array.isArray(component.materials) ? component.materials : []) as Record<string, Json>[]) {
      const part = String(material.part);
      for (const key of ['material', 'materialDetail', 'finish', 'finishDetail', 'color'])
        if (material[key] !== undefined)
          leaves.set(`c.${id}.mat.${part}.${key}`, { section: `${name} · ${part}`, field: label(key), value: formatValue(key, material[key]) });
    }
  }

  const photos = Array.isArray(project.photos) ? project.photos as Record<string, Json>[] : [];
  for (const photo of photos) leaves.set(`photo.${photo.id}`, { section: 'Фото', field: String(photo.name), value: 'приложено' });

  const mounting = (project.mounting ?? {}) as Record<string, Json>;
  for (const key of ['ceilingFromFloorMm', 'tabletopFromFloorMm'])
    if (mounting[key] !== undefined) put(`m.${key}`, 'Монтаж', label(key), mounting[key]);
  const placements = Array.isArray(mounting.placements) ? mounting.placements as Record<string, Json>[] : [];
  placements.forEach((placement, index) => {
    const section = `Монтаж · отметка ${index + 1} (${componentName.get(String(placement.componentId)) ?? 'элемент'})`;
    for (const [key, value] of Object.entries(placement))
      if (!['id', 'componentId'].includes(key)) put(`m.pl.${placement.id}.${key}`, section, label(key), value);
  });
  return leaves;
}

function projectOf(fingerprint: string): Record<string, Json> | null {
  try {
    const parsed = JSON.parse(fingerprint) as { project?: Record<string, Json> };
    return parsed.project && typeof parsed.project === 'object' ? parsed.project : null;
  } catch {
    return null;
  }
}

/** Changes from `previous` to `next`; returns null when either fingerprint cannot be read. */
export function diffRevisionFingerprints(previous: string, next: string): RevisionChange[] | null {
  const before = projectOf(previous);
  const after = projectOf(next);
  if (!before || !after) return null;
  const a = flatten(before);
  const b = flatten(after);
  const changes: RevisionChange[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(key);
    const now = b.get(key);
    if (was?.value === now?.value) continue;
    const ref = now ?? was!;
    changes.push({ section: ref.section, field: ref.field, before: was?.value ?? unknown, after: now?.value ?? unknown });
  }
  return changes;
}
