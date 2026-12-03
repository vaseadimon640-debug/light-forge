'use client';

/** Bodies, materials and hangers of the showcase. Pictures only; nothing here is stored. */

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mmToMeters, type VisualMaterialPreset } from '../helpers';
import { cradleFromEnvelope, estimatedStrapAnchors, type Point2 } from './forms';
import type { MaterialFamily, ShowcaseForm } from './kinds';
export function useBrass(preset: VisualMaterialPreset, selected: boolean) {
  const material = useMemo(() => new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(preset.color),
    metalness: 1,
    roughness: Math.min(0.34, Math.max(0.16, preset.roughness * 0.75)),
    clearcoat: 0.3,
    clearcoatRoughness: 0.25,
  }), [preset.color, preset.roughness]);
  useEffect(() => {
    material.emissive = new THREE.Color(selected ? '#4f8c85' : '#000000');
    material.emissiveIntensity = selected ? 0.28 : 0;
  }, [material, selected]);
  useEffect(() => () => material.dispose(), [material]);
  return material;
}

export const leatherProps = { color: '#3e2618', roughness: 0.78, sheen: 0.7, sheenRoughness: 0.55, sheenColor: '#8a5a3a' } as const;

export function outlineShape(outer: Point2[], inner: Point2[]): THREE.Shape {
  const shape = new THREE.Shape();
  outer.forEach((p, i) => (i === 0 ? shape.moveTo(p.x / 1000, p.z / 1000) : shape.lineTo(p.x / 1000, p.z / 1000)));
  for (let i = inner.length - 1; i >= 0; i--) shape.lineTo(inner[i].x / 1000, inner[i].z / 1000);
  shape.closePath();
  return shape;
}

export function extrudeCentered(shape: THREE.Shape, depthM: number, bevelM = Math.min(0.0015, depthM * 0.06)) {
  const core = Math.max(0.0005, depthM - bevelM * 2);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: bevelM > 0,
    bevelThickness: bevelM,
    bevelSize: bevelM,
    bevelSegments: 2,
    curveSegments: 96,
  });
  geometry.translate(0, 0, -core / 2);
  geometry.computeVertexNormals();
  return geometry;
}

/** A thin shell on one face of the band: the opal LED diffuser. */
function offsetCurve(points: Point2[], towardCentre: boolean, distanceMm: number, centre: Point2): Point2[] {
  return points.map(p => {
    const dx = centre.x - p.x;
    const dz = centre.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    const sign = towardCentre ? 1 : -1;
    return { x: p.x + (sign * distanceMm * dx) / len, z: p.z + (sign * distanceMm * dz) / len };
  });
}

export function CradleBody({
  widthMm, heightMm, depthMm, material, glow, tint,
}: {
  widthMm: number; heightMm: number; depthMm: number; material: THREE.Material;
  glow: { inner: boolean; outer: boolean }; tint: string;
}) {
  const outline = useMemo(() => cradleFromEnvelope(widthMm, heightMm), [widthMm, heightMm]);
  const depthM = mmToMeters(depthMm);
  const body = useMemo(() => extrudeCentered(outlineShape(outline.outer, outline.inner), depthM), [outline, depthM]);
  const centre = { x: 0, z: heightMm };
  const trim = (pts: Point2[]) => pts.slice(3, -3);
  const innerGlow = useMemo(() => {
    const edge = trim(outline.inner);
    return extrudeCentered(outlineShape(offsetCurve(edge, true, 2.6, centre), offsetCurve(edge, false, 0.6, centre)), depthM * 0.82, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline, depthM]);
  const outerGlow = useMemo(() => {
    const edge = trim(outline.outer);
    return extrudeCentered(outlineShape(offsetCurve(edge, true, 0.6, centre), offsetCurve(edge, false, 2.6, centre)), depthM * 0.82, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline, depthM]);
  const led = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(3.2), toneMapped: false }), [tint]);
  useEffect(() => () => { body.dispose(); innerGlow.dispose(); outerGlow.dispose(); led.dispose(); }, [body, innerGlow, outerGlow, led]);

  // Brass caps where the straps clamp the tips.
  const t = outline.radialThicknessMm;
  const capH = mmToMeters(Math.min(70, heightMm * 0.09));
  const anchors = estimatedStrapAnchors(widthMm, heightMm);

  return (
    <group>
      <mesh geometry={body} material={material} castShadow receiveShadow />
      {glow.inner && <mesh geometry={innerGlow} material={led} />}
      {glow.outer && <mesh geometry={outerGlow} material={led} />}
      {anchors.map(anchor => (
        <mesh key={anchor.x} position={[anchor.x / 1000, anchor.z / 1000 - capH / 2 + 0.004, 0]} material={material} castShadow>
          <boxGeometry args={[mmToMeters(t + 5), capH, depthM + 0.004]} />
        </mesh>
      ))}
    </group>
  );
}

export function MeasuredArcBody({
  innerRadiusMm, outerRadiusMm, halfSweepRad, centerZMm, depthMm, material,
}: {
  innerRadiusMm: number; outerRadiusMm: number; halfSweepRad: number; centerZMm: number; depthMm: number; material: THREE.Material;
}) {
  const geometry = useMemo(() => {
    const outer: Point2[] = [];
    const inner: Point2[] = [];
    for (let i = 0; i <= 64; i++) {
      const a = Math.PI / 2 - halfSweepRad + (i / 64) * halfSweepRad * 2;
      outer.push({ x: Math.cos(a) * outerRadiusMm, z: centerZMm + Math.sin(a) * outerRadiusMm });
      inner.push({ x: Math.cos(a) * innerRadiusMm, z: centerZMm + Math.sin(a) * innerRadiusMm });
    }
    return extrudeCentered(outlineShape(outer, inner), mmToMeters(depthMm));
  }, [innerRadiusMm, outerRadiusMm, halfSweepRad, centerZMm, depthMm]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} material={material} castShadow receiveShadow />;
}

export function RingBody({ outerMm, innerMm, heightMm, material }: { outerMm: number; innerMm: number; heightMm: number; material: THREE.Material }) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, mmToMeters(outerMm) / 2, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, mmToMeters(innerMm) / 2, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geom = extrudeCentered(shape, mmToMeters(heightMm));
    geom.rotateX(-Math.PI / 2);
    geom.translate(0, mmToMeters(heightMm) / 2, 0);
    return geom;
  }, [outerMm, innerMm, heightMm]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} material={material} castShadow receiveShadow />;
}

/** A flat leather strap (or a fine steel cable) between two points, in metres. */
export function Hanger({ from, to, kind, widthM, yawRad = 0 }: {
  from: THREE.Vector3; to: THREE.Vector3; kind: 'leather' | 'cable'; widthM?: number; yawRad?: number;
}) {
  const { mid, length, quaternion } = useMemo(() => {
    const dir = new THREE.Vector3().subVectors(to, from);
    const q = new THREE.Quaternion();
    if (dir.length() > 1e-6) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad));
    return { mid: new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5), length: dir.length(), quaternion: q };
  }, [from, to, yawRad]);
  if (length < 1e-4) return null;
  return (
    <mesh position={mid} quaternion={quaternion} castShadow>
      {kind === 'leather'
        ? <boxGeometry args={[0.005, length, widthM ?? 0.03]} />
        : <cylinderGeometry args={[0.0011, 0.0011, length, 8]} />}
      {kind === 'leather'
        ? <meshPhysicalMaterial {...leatherProps} />
        : <meshStandardMaterial color="#c9ccce" metalness={1} roughness={0.25} />}
    </mesh>
  );
}


/* ---------- Surfaces for every material family ---------- */


const familyDefaults: Record<MaterialFamily, { color: string; metalness: number; roughness: number }> = {
  brass: { color: '#c9a45c', metalness: 1, roughness: 0.26 },
  metal: { color: '#c4c8ca', metalness: 1, roughness: 0.22 },
  blackMetal: { color: '#26282a', metalness: 0.6, roughness: 0.45 },
  glass: { color: '#f4f1ea', metalness: 0, roughness: 0.08 },
  fabric: { color: '#e6dfd2', metalness: 0, roughness: 0.92 },
  wood: { color: '#7a5a3e', metalness: 0, roughness: 0.62 },
  stone: { color: '#d8d3ca', metalness: 0, roughness: 0.7 },
  leather: { color: '#3e2618', metalness: 0, roughness: 0.78 },
  plain: { color: '#d9d6cf', metalness: 0.1, roughness: 0.55 },
};

/**
 * Body surface of a piece. The project's recorded finish tints it; a finish chosen in 3D Studio
 * overrides the tint for the picture only.
 */
export function useSurface(
  family: MaterialFamily,
  tone: string | undefined,
  gloss: 'polished' | 'satin' | 'matte',
  override: VisualMaterialPreset | undefined,
  selected: boolean,
) {
  const material = useMemo(() => {
    const base = familyDefaults[family];
    const metallic = family === 'brass' || family === 'metal' || family === 'blackMetal';
    const roughness = gloss === 'polished' ? base.roughness * 0.8 : gloss === 'matte' ? Math.max(0.5, base.roughness) : base.roughness;
    const color = override && metallic ? override.color : tone ?? base.color;
    if (family === 'glass') {
      return new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(color), metalness: 0, roughness: 0.12, transmission: 0, transparent: true,
        opacity: 0.55, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide,
      });
    }
    if (family === 'fabric') {
      return new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), roughness, sheen: 0.8, sheenRoughness: 0.8, sheenColor: new THREE.Color('#ffffff'), side: THREE.DoubleSide });
    }
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color),
      metalness: override && metallic ? 1 : base.metalness,
      roughness: override && metallic ? Math.min(0.4, override.roughness * 0.75) : roughness,
      clearcoat: metallic ? 0.3 : 0.05,
      clearcoatRoughness: 0.25,
      side: THREE.DoubleSide,
    });
  }, [family, tone, gloss, override]);
  useEffect(() => {
    material.emissive = new THREE.Color(selected ? '#4f8c85' : '#000000');
    material.emissiveIntensity = selected ? 0.28 : 0;
  }, [material, selected]);
  useEffect(() => () => material.dispose(), [material]);
  return material;
}

export function useLed(tint: string) {
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(3.2), toneMapped: false, side: THREE.DoubleSide }), [tint]);
  useEffect(() => () => material.dispose(), [material]);
  return material;
}

const m = mmToMeters;

/* ---------- Bodies for every product type (local frame: lowest point at y = 0) ---------- */

/** Horizontal flat ring; light on its inner face or underside. */
export function FlatRingBody({ widthMm, bandMm, innerMm, material, led, glow }: {
  widthMm: number; bandMm: number; innerMm?: number; material: THREE.Material; led: THREE.Material; glow: { inner: boolean; outer: boolean };
}) {
  const wall = innerMm ? (widthMm - innerMm) / 2 : Math.max(8, Math.min(18, widthMm * 0.012));
  return (
    <group>
      <RingBody outerMm={widthMm} innerMm={widthMm - wall * 2} heightMm={bandMm} material={material} />
      {/* Down light: an opal strip under the ring; up light: on its top edge. */}
      {glow.outer && (
        <mesh position={[0, -0.0008, 0]} rotation={[Math.PI / 2, 0, 0]} material={led}>
          <ringGeometry args={[m(widthMm / 2 - wall * 1.6), m(widthMm / 2 - wall * 0.4), 128]} />
        </mesh>
      )}
      {glow.inner && (
        <mesh position={[0, m(bandMm) + 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]} material={led}>
          <ringGeometry args={[m(widthMm / 2 - wall * 1.6), m(widthMm / 2 - wall * 0.4), 128]} />
        </mesh>
      )}
    </group>
  );
}

/** Slim linear profile, diffuser underneath (down light) or on top (up light). */
export function BarBody({ widthMm, depthMm, heightMm, material, led, glow }: {
  widthMm: number; depthMm: number; heightMm: number; material: THREE.Material; led: THREE.Material; glow: { inner: boolean; outer: boolean };
}) {
  const w = m(widthMm), d = m(depthMm), h = m(heightMm);
  return (
    <group>
      <mesh position={[0, h / 2, 0]} material={material} castShadow receiveShadow>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      {glow.outer && (
        <mesh position={[0, -0.0008, 0]} rotation={[Math.PI / 2, 0, 0]} material={led}>
          <planeGeometry args={[w * 0.97, d * 0.7]} />
        </mesh>
      )}
      {glow.inner && (
        <mesh position={[0, h + 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]} material={led}>
          <planeGeometry args={[w * 0.97, d * 0.7]} />
        </mesh>
      )}
    </group>
  );
}

function useLathe(profile: Point2[]) {
  const geometry = useMemo(() => new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(m(p.x), m(p.z))), 96), [profile]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return geometry;
}

/** Turned shade (dome, drum, cone) or a globe, with the light inside. */
export function ShadeBody({ profile, style, material, led, lit, heightMm, tint, translucent }: {
  profile: Point2[]; style: 'dome' | 'drum' | 'cone' | 'globe'; material: THREE.Material; led: THREE.Material; lit: boolean; heightMm: number;
  tint: string; translucent: boolean;
}) {
  const geometry = useLathe(profile);
  const rim = profile[0]?.x ?? 100;
  // Opal glass and fabric glow softly through when lit; metal stays dark outside.
  const glowing = useMemo(() => (lit && translucent
    ? new THREE.MeshPhysicalMaterial({
      color: style === 'globe' ? '#fbf8f2' : (material as THREE.MeshPhysicalMaterial).color,
      roughness: style === 'globe' ? 0.35 : 0.9,
      emissive: new THREE.Color(tint),
      emissiveIntensity: style === 'globe' ? 1.05 : 0.22,
      side: THREE.DoubleSide,
    })
    : null), [lit, translucent, style, material, tint]);
  useEffect(() => () => glowing?.dispose(), [glowing]);
  if (style === 'globe') {
    return <mesh geometry={geometry} material={glowing ?? material} castShadow />;
  }
  return (
    <group>
      <mesh geometry={geometry} material={glowing ?? material} castShadow receiveShadow />
      {lit && (
        <mesh position={[0, m(Math.min(heightMm * 0.35, 40)), 0]} rotation={[Math.PI / 2, 0, 0]} material={led}>
          <circleGeometry args={[m(rim * 0.86), 64]} />
        </mesh>
      )}
    </group>
  );
}

/** Flush ceiling disc with a diffuser below. */
export function DiscBody({ widthMm, heightMm, material, led, lit }: {
  widthMm: number; heightMm: number; material: THREE.Material; led: THREE.Material; lit: boolean;
}) {
  const r = m(widthMm / 2), h = m(heightMm);
  return (
    <group>
      <mesh position={[0, h / 2, 0]} material={material} castShadow receiveShadow>
        <cylinderGeometry args={[r, r * 0.96, h, 96]} />
      </mesh>
      {lit && (
        <mesh position={[0, -0.0008, 0]} rotation={[Math.PI / 2, 0, 0]} material={led}>
          <circleGeometry args={[r * 0.9, 96]} />
        </mesh>
      )}
    </group>
  );
}

/** Floor or table lamp: base, stem, fabric shade lit from inside. */
export function LampBody({ form, heightMm, material, led, lit }: {
  form: Extract<ShowcaseForm, { kind: 'lamp' }>; heightMm: number; material: THREE.Material; led: THREE.Material; lit: boolean;
}) {
  const shadeBottom = form.shadeProfile[0].z;
  const shadeGeom = useLathe(form.shadeProfile.map(p => ({ x: p.x, z: p.z - shadeBottom })));
  const shade = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#efe8da', roughness: 0.9, sheen: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 0.94 }), []);
  useEffect(() => () => shade.dispose(), [shade]);
  return (
    <group>
      <mesh position={[0, m(form.baseHeightMm) / 2, 0]} material={material} castShadow receiveShadow>
        <cylinderGeometry args={[m(form.baseRadiusMm), m(form.baseRadiusMm), m(form.baseHeightMm), 64]} />
      </mesh>
      <mesh position={[0, m(shadeBottom) / 2, 0]} material={material} castShadow>
        <cylinderGeometry args={[m(form.stemRadiusMm), m(form.stemRadiusMm), m(shadeBottom), 24]} />
      </mesh>
      <mesh geometry={shadeGeom} position={[0, m(shadeBottom), 0]} material={shade} castShadow />
      {lit && (
        <mesh position={[0, m(shadeBottom + (heightMm - shadeBottom) * 0.35), 0]} material={led}>
          <sphereGeometry args={[m(Math.min(35, form.shadeProfile[1].x * 0.25)), 24, 16]} />
        </mesh>
      )}
    </group>
  );
}

/** Wall light: back plate, body standing off the wall, light down or up. */
export function WallBody({ widthMm, depthMm, heightMm, material, led, glow }: {
  widthMm: number; depthMm: number; heightMm: number; material: THREE.Material; led: THREE.Material; glow: { inner: boolean; outer: boolean };
}) {
  const w = m(widthMm), d = m(depthMm), h = m(heightMm);
  const plate = Math.min(0.012, d * 0.15);
  return (
    <group position={[0, 0, -d / 2]}>
      <mesh position={[0, h / 2, plate / 2]} material={material} castShadow receiveShadow>
        <boxGeometry args={[w * 0.45, h, plate]} />
      </mesh>
      <mesh position={[0, h / 2, d / 2 + plate / 2]} material={material} castShadow receiveShadow>
        <boxGeometry args={[w, h * 0.32, d - plate]} />
      </mesh>
      {glow.outer && (
        <mesh position={[0, h / 2 - h * 0.16 - 0.0008, d / 2 + plate / 2]} rotation={[Math.PI / 2, 0, 0]} material={led}>
          <planeGeometry args={[w * 0.9, (d - plate) * 0.8]} />
        </mesh>
      )}
      {glow.inner && (
        <mesh position={[0, h / 2 + h * 0.16 + 0.0008, d / 2 + plate / 2]} rotation={[-Math.PI / 2, 0, 0]} material={led}>
          <planeGeometry args={[w * 0.9, (d - plate) * 0.8]} />
        </mesh>
      )}
    </group>
  );
}

/** Chandelier frame: centre stem, a ring of arms, small lit shades at the tips. */
export function ChandelierBody({ widthMm, heightMm, arms, material, led, lit }: {
  widthMm: number; heightMm: number; arms: number; material: THREE.Material; led: THREE.Material; lit: boolean;
}) {
  const r = m(widthMm / 2) * 0.86;
  const h = m(heightMm);
  const ringY = h * 0.3;
  const tube = Math.max(0.004, r * 0.012);
  return (
    <group>
      <mesh position={[0, h * 0.55, 0]} material={material} castShadow>
        <cylinderGeometry args={[tube * 1.4, tube * 1.4, h * 0.9, 16]} />
      </mesh>
      <mesh position={[0, ringY, 0]} rotation={[Math.PI / 2, 0, 0]} material={material} castShadow>
        <torusGeometry args={[r, tube, 12, 96]} />
      </mesh>
      {Array.from({ length: arms }, (_, i) => {
        const a = (i / arms) * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        return (
          <group key={i}>
            <mesh position={[x / 2, ringY, z / 2]} rotation={[0, -a, Math.PI / 2]} material={material} castShadow>
              <cylinderGeometry args={[tube, tube, r, 10]} />
            </mesh>
            <mesh position={[x, ringY + h * 0.06, z]} material={material} castShadow>
              <cylinderGeometry args={[r * 0.06, r * 0.08, h * 0.12, 24, 1, true]} />
            </mesh>
            {lit && (
              <mesh position={[x, ringY + h * 0.03, z]} material={led}>
                <sphereGeometry args={[r * 0.035, 16, 12]} />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}

/** Any other piece: a softly rounded body. */
export function BoxBody({ widthMm, depthMm, heightMm, material }: { widthMm: number; depthMm: number; heightMm: number; material: THREE.Material }) {
  const geometry = useMemo(() => {
    const w = m(widthMm), d = m(depthMm), h = m(heightMm);
    const r = Math.min(w, d, h) * 0.18;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    const geom = extrudeCentered(shape, d, Math.min(r, 0.004));
    geom.translate(0, h / 2, 0);
    return geom;
  }, [widthMm, depthMm, heightMm]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh geometry={geometry} material={material} castShadow receiveShadow />;
}
