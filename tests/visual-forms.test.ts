import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMylineComposition } from '../src/geometry/examples.ts';
import {
  cradleFromEnvelope,
  estimatedStrapAnchors,
  glowingFaces,
  ledTintForCct,
  stageShowcaseCluster,
} from '../src/ui/geometry/visual/forms.ts';
import { formFor, materialFamily, profileFitsEnvelope, type ProductKind } from '../src/ui/geometry/visual/kinds.ts';

test('a cradle drawn from an envelope stays inside it: lowest point on the base, tips at the top', () => {
  for (const [w, h] of [[900, 700], [700, 550], [1200, 300], [300, 900]]) {
    const cradle = cradleFromEnvelope(w, h);
    for (const p of [...cradle.outer, ...cradle.inner]) {
      assert.ok(Math.abs(p.x) <= w / 2 + 1e-6, `x inside width for ${w}×${h}`);
      assert.ok(p.z >= -1e-6 && p.z <= h + 1e-6, `z inside height for ${w}×${h}`);
    }
    assert.ok(Math.abs(Math.min(...cradle.outer.map(p => p.z))) < 1e-6, 'lowest point on the base');
    assert.ok(Math.abs(cradle.outer[0].x - w / 2) < 1e-6 && Math.abs(cradle.outer[0].z - h) < 1e-6, 'tip at the top corner');
    assert.equal(cradle.estimated, true, 'band thickness is not in the data and is flagged');
    assert.ok(cradle.radialThicknessMm >= 8 && cradle.radialThicknessMm <= 16);
  }
});

test('straps meet the cradle at its two tips', () => {
  const [left, right] = estimatedStrapAnchors(900, 700);
  assert.equal(left.x, -right.x);
  assert.equal(left.z, 700);
  assert.ok(right.x < 450 && right.x > 430);
});

test('light glows only where the project says; unknown direction glows nowhere', () => {
  assert.deepEqual(glowingFaces('up'), { inner: true, outer: false });
  assert.deepEqual(glowingFaces('down'), { inner: false, outer: true });
  assert.deepEqual(glowingFaces(undefined), { inner: false, outer: false });
  assert.match(ledTintForCct(3000), /^#[0-9a-f]{6}$/);
  assert.notEqual(ledTintForCct(2200), ledTintForCct(6500));
});

test('showcase staging keeps known positions and angles and never touches the composition', () => {
  const composition = createMylineComposition();
  const before = JSON.stringify(composition);
  const staged = stageShowcaseCluster([
    ...composition.elements.map(el => ({ id: el.id, widthMm: 900, knownXMm: null, knownYMm: null, knownYawDeg: null })),
    { id: 'fixed', widthMm: 500, knownXMm: 2000, knownYMm: -300, knownYawDeg: 15 },
  ]);
  assert.equal(JSON.stringify(composition), before);
  assert.deepEqual(staged.get('fixed'), { xMm: 2000, yMm: -300, yawDeg: 15, staged: false });
  const yaws = composition.elements.map(el => staged.get(el.id)!.yawDeg);
  assert.equal(new Set(yaws).size, yaws.length, 'each staged piece gets its own angle');
  assert.ok(composition.elements.every(el => staged.get(el.id)!.staged));
});


test('every product type gets its own showcase form, not a box', () => {
  const expected: Record<ProductKind, string> = {
    arc: 'cradle', ring: 'flatRing', linear: 'bar', pendant: 'shade', chandelier: 'chandelier',
    wall: 'wall', ceiling: 'disc', floor: 'lamp', table: 'lamp', custom: 'box',
  };
  for (const [kind, form] of Object.entries(expected) as [ProductKind, string][])
    assert.equal(formFor(kind, 'brass', 600, 600, 400).kind, form, kind);
});

test('pendant shades follow proportions and material, and stay inside the envelope', () => {
  const cases: [number, number, number, ReturnType<typeof materialFamily>, string][] = [
    [600, 600, 200, 'brass', 'dome'],
    [300, 300, 700, 'brass', 'drum'],
    [400, 400, 400, 'glass', 'globe'],
    [500, 500, 400, 'brass', 'cone'],
    [500, 500, 400, 'fabric', 'drum'],
  ];
  for (const [w, d, h, family, style] of cases) {
    const form = formFor('pendant', family, w, d, h);
    assert.equal(form.kind, 'shade');
    if (form.kind !== 'shade') continue;
    assert.equal(form.style, style, `${w}×${d}×${h} ${family}`);
    assert.ok(profileFitsEnvelope(form.profile, w, d, h), `${style} fits ${w}×${d}×${h}`);
  }
  const lamp = formFor('floor', 'metal', 500, 500, 1600);
  assert.ok(lamp.kind === 'lamp' && profileFitsEnvelope(lamp.shadeProfile, 500, 500, 1600));
});

test('material families come from the recorded material and finish', () => {
  assert.equal(materialFamily('solidBrass'), 'brass');
  assert.equal(materialFamily('glass'), 'glass');
  assert.equal(materialFamily('textile'), 'fabric');
  assert.equal(materialFamily('steel', 'matteBlack'), 'blackMetal');
  assert.equal(materialFamily('solidBrass', 'polishedChrome'), 'metal');
  assert.equal(materialFamily(undefined), 'brass');
});

test('separate bodies are staged side by side and never overlap', () => {
  const items = [1, 2, 3].map(i => ({ id: `g${i}`, widthMm: 400, knownXMm: null, knownYMm: null, knownYawDeg: null }));
  const staged = stageShowcaseCluster(items, 'row');
  const xs = items.map(item => staged.get(item.id)!.xMm).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 400, 'no two bodies inside each other');
});
