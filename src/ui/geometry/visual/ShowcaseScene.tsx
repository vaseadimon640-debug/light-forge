'use client';

/**
 * Showcase view: the luminaire as it would look in a catalogue photograph — polished brass bands,
 * dark leather straps, an opal LED face that glows and a soft shadow on the table.
 * Everything drawn here is a picture of the project, never a source of data: shapes built from
 * envelopes, staged positions and angles, strap paths and the table are flagged as estimated by
 * the caller and are never stored.
 */

import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { ContactShadows, RoundedBox } from '@react-three/drei';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ResolvedComposition } from '@/geometry/result';
import { mmToMeters, toThreeMetres, type VisualMaterialPreset, type VisualSceneLayout } from '../helpers';
import {
  estimatedStrapAnchors,
  glowingFaces,
  ledTintForCct,
  stageShowcaseCluster,
  type Point2,
} from './forms';
import type { ComponentLook, ComponentLooks } from './looks';
import { formFor, type ProductKind } from './kinds';
import {
  BarBody, BoxBody, ChandelierBody, CradleBody, DiscBody, FlatRingBody, Hanger, LampBody, MeasuredArcBody,
  ShadeBody, useBrass, useLed, useSurface, WallBody,
} from './pieces';

type Selection = { kind: 'element' | 'canopy' | 'suspension'; id: string } | null;

export type ShowcasePlacement = {
  /** Three.js metres of the element's lowest point. */
  position: [number, number, number];
  yawRad: number;
  staged: boolean;
};

export type ShowcaseLayout = {
  placements: Record<string, ShowcasePlacement>;
  ceilingY: number;
  tabletopY: number | null;
  table: { widthM: number; depthM: number; centerX: number; centerZ: number } | null;
  center: [number, number, number];
  radius: number;
  anyEstimated: boolean;
};

const DEG2RAD = Math.PI / 180;

export const showcaseBackground = { light: '#cfc9bf', dark: '#121416' };

export function computeShowcaseLayout(resolved: ResolvedComposition, layout: VisualSceneLayout): ShowcaseLayout {
  const staging = stageShowcaseCluster(resolved.elements.map(el => ({
    id: el.id,
    widthMm: el.geometry.widthMm,
    // Only positions that come from the data are kept; estimated ones are re-staged for the picture.
    knownXMm: el.origin.x.quality === 'specified' ? el.origin.x.valueMm : null,
    knownYMm: el.origin.y.quality === 'specified' ? el.origin.y.valueMm : null,
    knownYawDeg: el.yawDeg && el.yawDeg.source !== 'estimated' ? el.yawDeg.value : null,
  })),
  // Bands (arcs) cross as such chandeliers are hung; separate bodies hang in a row.
  resolved.elements.every(el => el.shape.type === 'envelope' && el.shape.intendedShape === 'arc') ? 'cross' : 'row');

  const placements: Record<string, ShowcasePlacement> = {};
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let anyEstimated = false;
  for (const el of resolved.elements) {
    const stage = staging.get(el.id)!;
    const z = layout.elements[el.id]?.displayLowestZMm ?? 1600;
    const staged = stage.staged || (layout.elements[el.id]?.zMode ?? 'world') !== 'world';
    anyEstimated ||= staged || el.shape.type === 'envelope';
    placements[el.id] = {
      position: toThreeMetres({ x: stage.xMm, y: stage.yMm, z }),
      yawRad: stage.yawDeg * DEG2RAD,
      staged,
    };
    const half = Math.max(el.geometry.widthMm, el.geometry.depthMm) / 2;
    minX = Math.min(minX, stage.xMm - half);
    maxX = Math.max(maxX, stage.xMm + half);
    minY = Math.min(minY, stage.yMm - half);
    maxY = Math.max(maxY, stage.yMm + half);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z + el.geometry.heightMm);
  }
  if (!Number.isFinite(minX)) {
    minX = -500; maxX = 500; minY = -300; maxY = 300; minZ = 1200; maxZ = 1800;
  }

  const tabletopMm = layout.displayTabletopMm;
  const table = tabletopMm !== null
    ? {
      widthM: mmToMeters(Math.max(2200, maxX - minX + 900)),
      depthM: mmToMeters(Math.max(1000, Math.min(1200, maxY - minY + 300))),
      centerX: mmToMeters((minX + maxX) / 2),
      centerZ: -mmToMeters((minY + maxY) / 2),
    }
    : null;

  // Frame the luminaire itself, as a catalogue photo does: the table edge and the straps run out of frame.
  const centerMm = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 - 120 };
  const radiusMm = Math.hypot(Math.max(maxX - minX, 900), Math.max(maxY - minY, 500), Math.max(maxZ - minZ, 900)) / 2 * 0.82;

  return {
    placements,
    ceilingY: mmToMeters(layout.displayCeilingMm),
    tabletopY: tabletopMm !== null ? mmToMeters(tabletopMm) : null,
    table,
    center: toThreeMetres(centerMm),
    radius: mmToMeters(radiusMm),
    anyEstimated,
  };
}

/** Soft studio reflections without downloading an HDRI: three's built-in room environment. */
function StudioEnvironment({ dark }: { dark: boolean }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const texture = pmrem.fromScene(room, 0.03).texture;
    scene.environment = texture;
    scene.environmentIntensity = dark ? 0.55 : 0.75;
    return () => {
      scene.environment = null;
      texture.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [dark, gl, scene]);
  return null;
}

function Table({ table, y, dark }: { table: NonNullable<ShowcaseLayout['table']>; y: number; dark: boolean }) {
  const thickness = 0.045;
  const top = dark ? '#2a2623' : '#3a3330';
  const base = dark ? '#1d1b1a' : '#2b2725';
  const legH = Math.max(0.05, y - thickness);
  const pedestalW = table.widthM * 0.42;
  return (
    <group position={[table.centerX, 0, table.centerZ]}>
      <RoundedBox args={[table.widthM, thickness, table.depthM]} radius={0.012} smoothness={4} position={[0, y - thickness / 2, 0]} receiveShadow castShadow>
        <meshPhysicalMaterial color={top} roughness={0.35} clearcoat={0.4} clearcoatRoughness={0.4} />
      </RoundedBox>
      {[-1, 1].map(side => (
        <RoundedBox key={side} args={[0.06, legH, table.depthM * 0.62]} radius={0.01} smoothness={3} position={[side * pedestalW, legH / 2, 0]} castShadow receiveShadow>
          <meshStandardMaterial color={base} roughness={0.5} metalness={0.2} />
        </RoundedBox>
      ))}
    </group>
  );
}

type ResolvedElement = ResolvedComposition['elements'][number];
type Anchor = [number, number, number];

/** Pieces that hang from the ceiling; their straps or cables are drawn when not modelled. */
const hangingKinds = new Set<ProductKind | undefined>(['arc', 'ring', 'linear', 'pendant', 'chandelier']);
const kindFromEnvelope = { arc: 'arc', ring: 'ring', linear: 'linear', custom: 'custom' } as const;

/**
 * One luminaire piece, for any product type: the form comes from the project (type, envelope,
 * material, finish, light direction); measured shapes from the composition always win.
 */
function Piece({
  element, place, look, override, selected, ceilingY, modelledHanging, onSelect,
}: {
  element: ResolvedElement;
  place: ShowcasePlacement;
  look: ComponentLook | undefined;
  override: VisualMaterialPreset | undefined;
  selected: boolean;
  ceilingY: number;
  modelledHanging: boolean;
  onSelect: () => void;
}) {
  const shape = element.shape;
  const W = element.geometry.widthMm;
  const D = element.geometry.depthMm;
  const H = element.geometry.heightMm;
  const family = look?.family ?? 'brass';
  const surface = useSurface(family, look?.tone, look?.gloss ?? 'satin', override, selected);
  const tint = ledTintForCct(look?.cctK);
  const led = useLed(tint);
  const faces = glowingFaces(look?.direction);
  const lit = faces.inner || faces.outer;
  const kind: ProductKind | undefined = look?.kind ?? (shape.type === 'envelope' ? kindFromEnvelope[shape.intendedShape] : undefined);
  const form = useMemo(() => formFor(kind, family, W, D, H), [kind, family, W, D, H]);

  let body: React.ReactNode;
  let anchors: Anchor[] = [];
  if (shape.type === 'ring') {
    const outer = shape.outerDiameterMm.value;
    body = <FlatRingBody widthMm={outer} innerMm={shape.innerDiameterMm.value} bandMm={shape.profileHeightMm.value} material={surface} led={led} glow={faces} />;
    anchors = [0, 1, 2].map(i => {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      return [Math.cos(a) * (outer / 2 - 10), shape.profileHeightMm.value, Math.sin(a) * (outer / 2 - 10)] as Anchor;
    });
  } else if (shape.type === 'arc' && element.geometry.arc) {
    body = (
      <MeasuredArcBody
        innerRadiusMm={element.geometry.arc.innerRadiusMm}
        outerRadiusMm={element.geometry.arc.outerRadiusMm}
        halfSweepRad={element.geometry.arc.halfSweepRad}
        centerZMm={element.geometry.arc.centerZMm}
        depthMm={shape.depthMm.value}
        material={surface}
      />
    );
  } else if (shape.type === 'linear') {
    body = <BarBody widthMm={W} depthMm={D} heightMm={H} material={surface} led={led} glow={faces} />;
    anchors = [[-W * 0.36, H, 0], [W * 0.36, H, 0]];
  } else {
    switch (form.kind) {
      case 'cradle':
        body = <CradleBody widthMm={W} heightMm={H} depthMm={D} material={surface} glow={faces} tint={tint} />;
        anchors = estimatedStrapAnchors(W, H).map(a => [a.x, a.z, 0]);
        break;
      case 'flatRing':
        body = <FlatRingBody widthMm={W} bandMm={form.bandMm} material={surface} led={led} glow={faces} />;
        anchors = [0, 1, 2].map(i => {
          const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
          return [Math.cos(a) * (W / 2 - 10), form.bandMm, Math.sin(a) * (W / 2 - 10)] as Anchor;
        });
        break;
      case 'bar':
        body = <BarBody widthMm={W} depthMm={D} heightMm={H} material={surface} led={led} glow={faces} />;
        anchors = [[-W * 0.36, H, 0], [W * 0.36, H, 0]];
        break;
      case 'shade':
        body = <ShadeBody profile={form.profile} style={form.style} material={surface} led={led} lit={lit} heightMm={H} tint={tint} translucent={family === 'glass' || family === 'fabric'} />;
        anchors = [[0, H, 0]];
        break;
      case 'disc':
        body = <DiscBody widthMm={W} heightMm={H} material={surface} led={led} lit={lit} />;
        break;
      case 'lamp':
        body = <LampBody form={form} heightMm={H} material={surface} led={led} lit={lit} />;
        break;
      case 'wall':
        body = <WallBody widthMm={W} depthMm={D} heightMm={H} material={surface} led={led} glow={faces} />;
        break;
      case 'chandelier':
        body = <ChandelierBody widthMm={W} heightMm={H} arms={form.arms} material={surface} led={led} lit={lit} />;
        anchors = [[0, H, 0]];
        break;
      default:
        body = <BoxBody widthMm={W} depthMm={D} heightMm={H} material={surface} />;
    }
  }

  const hang = !modelledHanging && hangingKinds.has(kind) ? anchors : [];
  const [px, py, pz] = place.position;
  const cos = Math.cos(place.yawRad);
  const sin = Math.sin(place.yawRad);
  const strapKind = look?.leatherStraps ? 'leather' : 'cable';

  return (
    <group>
      <group
        position={place.position}
        rotation={[0, place.yawRad, 0]}
        onClick={event => {
          event.stopPropagation();
          onSelect();
        }}
      >
        {body}
      </group>
      {hang.map(([ax, ay, az], index) => {
        const x = px + mmToMeters(ax) * cos + mmToMeters(az) * sin;
        const z = pz - mmToMeters(ax) * sin + mmToMeters(az) * cos;
        const from = new THREE.Vector3(x, py + mmToMeters(ay) - (form.kind === 'cradle' ? 0.02 : 0), z);
        const to = new THREE.Vector3(x, ceilingY, z);
        return (
          <group key={index}>
            <Hanger from={from} to={to} kind={strapKind} widthM={mmToMeters(D) * 0.92} yawRad={place.yawRad} />
            <mesh position={[x, ceilingY - 0.008, z]} material={surface}>
              <cylinderGeometry args={[0.028, 0.028, 0.016, 32]} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

export function ShowcaseContent({
  resolved,
  showcase,
  materialPreset,
  finishOverride,
  looks,
  selection,
  onSelect,
  dark,
  glow = true,
}: {
  resolved: ResolvedComposition;
  showcase: ShowcaseLayout;
  materialPreset: VisualMaterialPreset;
  /** A finish picked in 3D Studio; otherwise each piece shows its recorded finish. */
  finishOverride?: VisualMaterialPreset;
  looks: ComponentLooks;
  selection: Selection;
  onSelect: (target: Selection) => void;
  dark: boolean;
  glow?: boolean;
}) {
  const brass = useBrass(materialPreset, false);
  const background = dark ? showcaseBackground.dark : showcaseBackground.light;
  const floorColor = dark ? '#171a1b' : '#b9b1a4';
  const wallColor = dark ? '#15181a' : '#cbc5bb';
  const lights: { key: string; position: [number, number, number]; color: string }[] = [];
  for (const element of resolved.elements) {
    const look = element.productComponentId ? looks[element.productComponentId] : undefined;
    const faces = glowingFaces(look?.direction);
    if (!faces.inner && !faces.outer) continue;
    const [px, py, pz] = showcase.placements[element.id].position;
    // Down light sits just under the piece, up light just above: never inside it, next to a cable.
    const h = mmToMeters(element.geometry.heightMm);
    lights.push({ key: element.id, position: [px, faces.outer ? py - 0.14 : py + h * 0.6, pz], color: ledTintForCct(look?.cctK) });
  }

  const bodies = resolved.elements.map(element => (
    <Piece
      key={element.id}
      element={element}
      place={showcase.placements[element.id]}
      look={element.productComponentId ? looks[element.productComponentId] : undefined}
      override={finishOverride}
      selected={selection?.kind === 'element' && selection.id === element.id}
      ceilingY={showcase.ceilingY}
      modelledHanging={resolved.suspensions.some(s => s.to.elementId === element.id
        && s.points.every(p => p.x.valueMm !== null && p.y.valueMm !== null && p.z.valueMm !== null))}
      onSelect={() => onSelect({ kind: 'element', id: element.id })}
    />
  ));

  return (
    <group>
      <color attach="background" args={[background]} />
      <fog attach="fog" args={[background, showcase.radius * 6, showcase.radius * 16]} />
      <StudioEnvironment dark={dark} />
      <ambientLight intensity={dark ? 0.06 : 0.12} />
      <directionalLight
        position={[showcase.center[0] + 2.2, showcase.center[1] + 4.5, showcase.center[2] + 2.6]}
        intensity={dark ? 0.5 : 0.85}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-4}
        shadow-camera-right={4}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
      />
      {lights.slice(0, 8).map(light => (
        <pointLight key={light.key} position={light.position} color={light.color} intensity={dark ? 2.2 : 1.1} distance={3} decay={2} />
      ))}

      {/* A quiet room: floor, back wall and ceiling — no grid. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[80, 80]} />
        <meshStandardMaterial color={floorColor} roughness={0.9} envMapIntensity={0.35} />
      </mesh>
      <mesh position={[0, showcase.ceilingY / 2, -Math.max(3.2, showcase.radius * 3)]} receiveShadow>
        <planeGeometry args={[80, Math.max(8, showcase.ceilingY * 2)]} />
        <meshStandardMaterial color={wallColor} roughness={0.95} envMapIntensity={0.3} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, showcase.ceilingY, 0]}>
        <planeGeometry args={[80, 80]} />
        <meshStandardMaterial color={wallColor} roughness={1} envMapIntensity={0.3} />
      </mesh>

      {showcase.table && showcase.tabletopY !== null && (
        <>
          <Table table={showcase.table} y={showcase.tabletopY} dark={dark} />
          <ContactShadows
            position={[showcase.table.centerX, showcase.tabletopY + 0.002, showcase.table.centerZ]}
            scale={[showcase.table.widthM, showcase.table.depthM]}
            opacity={dark ? 0.6 : 0.42}
            blur={2.4}
            far={2.6}
            resolution={512}
            frames={1}
          />
        </>
      )}
      <ContactShadows position={[0, 0.002, 0]} scale={12} opacity={dark ? 0.5 : 0.3} blur={3} far={1.2} resolution={512} frames={1} />

      {bodies}

      {resolved.canopies.map(canopy => {
        const diameter = canopy.footprint.type === 'round'
          ? canopy.footprint.diameterMm.value
          : Math.max(canopy.footprint.widthMm.value, canopy.footprint.depthMm.value);
        const pos = toThreeMetres({
          x: canopy.origin.x.valueMm ?? 0,
          y: canopy.origin.y.valueMm ?? 0,
          z: canopy.origin.z.valueMm ?? showcase.ceilingY * 1000 - canopy.dropMm.value,
        });
        return (
          <mesh
            key={canopy.id}
            position={[pos[0], pos[1] + mmToMeters(canopy.dropMm.value) / 2, pos[2]]}
            material={brass}
            castShadow
            onClick={event => { event.stopPropagation(); onSelect({ kind: 'canopy', id: canopy.id }); }}
          >
            <cylinderGeometry args={[mmToMeters(diameter) / 2, mmToMeters(diameter) / 2, mmToMeters(canopy.dropMm.value), 48]} />
          </mesh>
        );
      })}

      {resolved.suspensions.map(suspension => {
        const pts = suspension.points.map(p => (p.x.valueMm !== null && p.y.valueMm !== null && p.z.valueMm !== null
          ? new THREE.Vector3(...toThreeMetres({ x: p.x.valueMm, y: p.y.valueMm, z: p.z.valueMm }))
          : null));
        if (pts.some(p => p === null)) return null;
        const known = pts as THREE.Vector3[];
        return (
          <group key={suspension.id} onClick={event => { event.stopPropagation(); onSelect({ kind: 'suspension', id: suspension.id }); }}>
            {known.slice(1).map((to, index) => (
              <Hanger key={index} from={known[index]} to={to} kind={suspension.type === 'decorativeStrap' ? 'leather' : 'cable'} />
            ))}
          </group>
        );
      })}

      {glow && (
        <EffectComposer multisampling={4}>
          <Bloom mipmapBlur intensity={dark ? 1.1 : 0.85} luminanceThreshold={1} luminanceSmoothing={0.05} />
        </EffectComposer>
      )}
    </group>
  );
}
