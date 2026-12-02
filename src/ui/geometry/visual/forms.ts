/**
 * Visual forms for the 3D showcase.
 *
 * These are pictures, not data. They turn what the project knows (an envelope W × D × H, a ring,
 * an arc) into a believable body for the eye. Nothing here is ever written back to a project,
 * a composition, an RFQ or a PDF. Every value that is drawn but not known is reported as
 * `estimated` so the UI can say so.
 *
 * Units: millimetres in a local element frame — x across the width, z up from the lowest point,
 * y through the depth.
 */

export type Point2 = { x: number; z: number };

export type ArcOutline = {
  /** Outer edge of the band, from one tip through the lowest point to the other tip. */
  outer: Point2[];
  /** Inner edge of the band, same order. */
  inner: Point2[];
  /** Radial thickness drawn for the band (mm). Not in the data for an envelope: estimated. */
  radialThicknessMm: number;
  /** True when the outline is drawn from an envelope rather than from a measured arc. */
  estimated: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Radial thickness of a flat band whose section is not in the data. A thin metal band seen
 * edge-on: about 1.4 % of the smaller side, 8–16 mm.
 */
export function estimatedRadialThicknessMm(widthMm: number, heightMm: number): number {
  return Math.round(clamp(Math.min(widthMm, heightMm) * 0.014, 8, 16));
}

function bandThickness(widthMm: number, heightMm: number) {
  return Math.min(estimatedRadialThicknessMm(widthMm, heightMm), widthMm / 4, heightMm / 2);
}

/**
 * A hanging cradle (∪) that fits exactly inside an envelope of width × height: the lowest point
 * of the band sits on z = 0, both tips reach z = height and touch the sides. Semi-elliptical, so
 * the sides rise vertically at the tips where the straps meet them — without inventing a chord,
 * a rise or a radius.
 */
export function cradleFromEnvelope(widthMm: number, heightMm: number, segments = 96): ArcOutline {
  const t = bandThickness(widthMm, heightMm);
  const outerRx = widthMm / 2;
  const outerRz = heightMm;
  const innerRx = Math.max(1, outerRx - t);
  const innerRz = Math.max(1, outerRz - t);
  const outer: Point2[] = [];
  const inner: Point2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI;
    outer.push({ x: Math.cos(a) * outerRx, z: heightMm - Math.sin(a) * outerRz });
    inner.push({ x: Math.cos(a) * innerRx, z: heightMm - Math.sin(a) * innerRz });
  }
  return { outer, inner, radialThicknessMm: t, estimated: true };
}

/**
 * Where the straps meet a cradle: the centre of each tip. Drawing only; the project says the
 * pieces hang on leather straps but not their path or length.
 */
export function estimatedStrapAnchors(widthMm: number, heightMm: number): Point2[] {
  const t = bandThickness(widthMm, heightMm);
  return [{ x: -(widthMm / 2 - t / 2), z: heightMm }, { x: widthMm / 2 - t / 2, z: heightMm }];
}

export type LightDirection = 'up' | 'down' | 'both' | 'diffuse' | 'adjustable';

/**
 * Which faces of a cradle glow. Its inner face looks up, its outer face looks down.
 * Unknown direction → nothing glows (no invented light).
 */
export function glowingFaces(direction: LightDirection | undefined): { inner: boolean; outer: boolean } {
  switch (direction) {
    case 'up': return { inner: true, outer: false };
    case 'down': return { inner: false, outer: true };
    case 'both':
    case 'diffuse':
    case 'adjustable': return { inner: true, outer: true };
    default: return { inner: false, outer: false };
  }
}

/**
 * Approximate display colour of white light at a colour temperature (K). Only a tint for the
 * picture; when the CCT is unknown a neutral warm white is used and nothing is claimed.
 */
export function ledTintForCct(cctK: number | undefined): string {
  if (!cctK) return '#ffe2c0';
  const table: [number, string][] = [
    [1800, '#ff9a3c'], [2200, '#ffb46a'], [2700, '#ffcd94'], [3000, '#ffd9ad'],
    [3500, '#ffe4c6'], [4000, '#ffeedc'], [5000, '#fff6ee'], [6500, '#f4f6ff'],
  ];
  let best = table[0];
  for (const entry of table) if (Math.abs(entry[0] - cctK) < Math.abs(best[0] - cctK)) best = entry;
  return best[1];
}

export type StageInput = {
  id: string;
  widthMm: number;
  knownXMm: number | null;
  knownYMm: number | null;
  knownYawDeg: number | null;
};
export type StagedPosition = { xMm: number; yMm: number; yawDeg: number; staged: boolean };

/**
 * Showcase arrangement for pieces whose plan position is unknown: a loose cluster around one
 * centre, each piece turned to its own angle so the bands cross, as such chandeliers are hung.
 * Known coordinates and angles are kept exactly. Staged values are for display only and flagged.
 */
export function stageShowcaseCluster(items: StageInput[], arrangement: 'cross' | 'row' = 'cross'): Map<string, StagedPosition> {
  const out = new Map<string, StagedPosition>();
  const staged = items.filter(item => item.knownXMm === null || item.knownYMm === null);
  const n = staged.length;
  const meanWidth = n ? staged.reduce((sum, item) => sum + item.widthMm, 0) / n : 0;
  if (arrangement === 'row') {
    // Separate bodies (globes, domes, drums…) hang side by side, never inside each other.
    const gap = Math.max(150, meanWidth * 0.4);
    const total = staged.reduce((sum, item) => sum + item.widthMm, 0) + Math.max(0, n - 1) * gap;
    let cursor = -total / 2;
    staged.forEach((item, index) => {
      out.set(item.id, {
        xMm: item.knownXMm ?? cursor + item.widthMm / 2,
        yMm: item.knownYMm ?? (n > 2 ? (index % 2 === 0 ? -1 : 1) * meanWidth * 0.15 : 0),
        yawDeg: item.knownYawDeg ?? 0,
        staged: true,
      });
      cursor += item.widthMm + gap;
    });
    for (const item of items) {
      if (!out.has(item.id)) out.set(item.id, { xMm: item.knownXMm!, yMm: item.knownYMm!, yawDeg: item.knownYawDeg ?? 0, staged: false });
    }
    return out;
  }
  const spread = meanWidth * 0.16;
  staged.forEach((item, index) => {
    // Points on a small circle, each band turned a further 180°/n so neighbours cross.
    const angle = n > 1 ? (index / n) * Math.PI * 2 : 0;
    out.set(item.id, {
      xMm: item.knownXMm ?? Math.cos(angle) * spread,
      yMm: item.knownYMm ?? Math.sin(angle) * spread,
      yawDeg: item.knownYawDeg ?? (n > 1 ? 20 + (index * 180) / n : 0),
      staged: true,
    });
  });
  for (const item of items) {
    if (!out.has(item.id)) {
      out.set(item.id, { xMm: item.knownXMm!, yMm: item.knownYMm!, yawDeg: item.knownYawDeg ?? 0, staged: false });
    }
  }
  return out;
}
