/**
 * Showcase forms for every product type. A form is chosen from what the project knows — the
 * product type, the envelope W × D × H and the body material — and always fits inside that
 * envelope. It is a picture for the eye, flagged as estimated, never stored and never sent to a
 * factory. Units: millimetres, z up from the lowest point of the piece.
 */

import type { Point2 } from './forms.ts';

export type MaterialFamily = 'brass' | 'metal' | 'blackMetal' | 'glass' | 'fabric' | 'wood' | 'stone' | 'leather' | 'plain';

export type ShowcaseForm =
  /** Flat metal band hanging as a U, strapped at both tips. */
  | { kind: 'cradle' }
  /** Horizontal flat ring: outer diameter = width, band height = height. */
  | { kind: 'flatRing'; bandMm: number }
  /** Slim linear profile with a diffuser underneath. */
  | { kind: 'bar' }
  /** Lathe-turned shade (dome, drum, cone) or globe; profile in (radius, z). */
  | { kind: 'shade'; profile: Point2[]; style: 'dome' | 'drum' | 'cone' | 'globe' }
  /** Flush ceiling disc with a glowing diffuser below. */
  | { kind: 'disc' }
  /** Floor or table lamp: base, stem and shade. */
  | { kind: 'lamp'; baseRadiusMm: number; baseHeightMm: number; stemRadiusMm: number; shadeProfile: Point2[] }
  /** Wall light: back plate and a body standing off it. */
  | { kind: 'wall' }
  /** Chandelier frame: centre stem, a ring of arms and small shades. */
  | { kind: 'chandelier'; arms: number }
  /** Anything else: a softly rounded body. */
  | { kind: 'box' };

export type ProductKind = 'pendant' | 'chandelier' | 'ring' | 'linear' | 'arc' | 'wall' | 'ceiling' | 'floor' | 'table' | 'custom';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function materialFamily(material: string | undefined, finish?: string): MaterialFamily {
  const f = finish ?? '';
  if (/black|graphite|anthracite/i.test(f)) return 'blackMetal';
  if (/chrome|nickel|steel|silver|aluminium/i.test(f)) return 'metal';
  switch (material) {
    case 'solidBrass':
    case 'copper': return 'brass';
    case 'stainlessSteel':
    case 'aluminium':
    case 'steel': return 'metal';
    case 'glass':
    case 'crystal':
    case 'acrylic':
    case 'polycarbonate': return 'glass';
    case 'textile': return 'fabric';
    case 'wood': return 'wood';
    case 'stone':
    case 'ceramic': return 'stone';
    case 'genuineLeather':
    case 'artificialLeather': return 'leather';
    default: return material ? 'plain' : 'brass';
  }
}

/** A dome: a quarter-ellipse from the rim (z = 0) up to the crown (z = height). */
function domeProfile(radius: number, height: number, steps = 32): Point2[] {
  const pts: Point2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push({ x: Math.max(0.5, Math.cos(a) * radius), z: Math.sin(a) * height });
  }
  return pts;
}

function globeProfile(radius: number, height: number, steps = 40): Point2[] {
  const pts: Point2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI;
    pts.push({ x: Math.max(0.5, Math.cos(a) * radius), z: height / 2 + Math.sin(a) * (height / 2) });
  }
  return pts;
}

/**
 * Picks the form for one piece. Proportions decide between a dome, a drum, a cone and a globe so
 * a pendant drawn from a 400 × 400 envelope looks different from one drawn from 200 × 600.
 */
export function formFor(kind: ProductKind | undefined, family: MaterialFamily, widthMm: number, depthMm: number, heightMm: number): ShowcaseForm {
  const r = Math.min(widthMm, depthMm) / 2;
  const aspect = heightMm / Math.max(1, widthMm);
  switch (kind) {
    case 'arc':
      return { kind: 'cradle' };
    case 'ring':
      return { kind: 'flatRing', bandMm: clamp(heightMm, 10, 200) };
    case 'linear':
      return { kind: 'bar' };
    case 'ceiling':
      return { kind: 'disc' };
    case 'wall':
      return { kind: 'wall' };
    case 'chandelier':
      return { kind: 'chandelier', arms: widthMm >= 900 ? 8 : 6 };
    case 'floor':
    case 'table': {
      const shadeH = heightMm * (kind === 'floor' ? 0.22 : 0.4);
      const shadeR = r;
      const shadeTop = shadeR * 0.72;
      return {
        kind: 'lamp',
        baseRadiusMm: Math.min(r * 0.75, 220),
        baseHeightMm: clamp(heightMm * 0.025, 12, 40),
        stemRadiusMm: clamp(r * 0.04, 6, 14),
        shadeProfile: [
          { x: shadeR, z: heightMm - shadeH },
          { x: shadeTop, z: heightMm },
        ],
      };
    }
    case 'pendant': {
      if (family === 'glass' && aspect > 0.75 && aspect < 1.35) return { kind: 'shade', style: 'globe', profile: globeProfile(r, heightMm) };
      if (aspect >= 1.35) return { kind: 'shade', style: 'drum', profile: [{ x: r, z: 0 }, { x: r, z: heightMm }] };
      if (family === 'fabric') return { kind: 'shade', style: 'drum', profile: [{ x: r, z: 0 }, { x: r * 0.92, z: heightMm }] };
      if (aspect < 0.45) return { kind: 'shade', style: 'dome', profile: domeProfile(r, heightMm) };
      return { kind: 'shade', style: 'cone', profile: [{ x: r, z: 0 }, { x: r * 0.18, z: heightMm }] };
    }
    default:
      return { kind: 'box' };
  }
}

/** Every point of a lathe profile stays inside the envelope (radius ≤ half the smaller side). */
export function profileFitsEnvelope(profile: Point2[], widthMm: number, depthMm: number, heightMm: number): boolean {
  const r = Math.min(widthMm, depthMm) / 2 + 1e-6;
  return profile.every(p => p.x <= r && p.z >= -1e-6 && p.z <= heightMm + 1e-6);
}
