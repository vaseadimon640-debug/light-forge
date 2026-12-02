import assert from 'node:assert/strict';
import test from 'node:test';
import { suggestMaterialsFromAiPhoto } from '../src/domain/material-library.ts';
import { createMyline } from '../src/domain/myline.ts';
import {
  lightChoiceSource,
  newComponent,
  newProject,
  projectSchema,
  withSourcedLightChoice,
  withUserLightChoice,
  withUserMaterialChoice,
  type Project,
} from '../src/domain/project.ts';
import { resolveComposition } from '../src/geometry/resolve.ts';
import { buildDetailedRfq, textDetailedRfq } from '../src/rfq/detailed.ts';
import { buildQuickRfq, textQuickRfq } from '../src/rfq/quick.ts';
import { evidencedStatus } from '../src/server/gemini-client.ts';
import { buildPreviewCompositionFromProject, solveArcFromEnvelope } from '../src/ui/configurator/installationAnd3d.ts';

const rfqText = (project: Project, composition?: ReturnType<typeof buildPreviewCompositionFromProject>['composition']) =>
  textQuickRfq(buildQuickRfq(composition ? { project, composition } : { project }), 'en');

test('the 3D preview never relabels a placeholder with the provenance of a rejected value', () => {
  const project = newProject();
  project.kind = 'linear';
  project.components = [{ ...newComponent('linear'), dimensions: {
    length: { value: 30, source: 'user' }, // too short for the preview → placeholder
    width: { value: 5, source: 'documentation' }, // too thin → placeholder
    height: { value: 70, source: 'user' },
  } }];
  const shape = buildPreviewCompositionFromProject(project).composition.elements[0].shape;
  assert.equal(shape.type, 'linear');
  if (shape.type !== 'linear') return;
  assert.deepEqual(shape.lengthMm, { value: 1200, source: 'estimated' });
  assert.equal(shape.widthMm.source, 'estimated');
  assert.deepEqual(shape.heightMm, { value: 70, source: 'user' });
});

test('arc preview solves chord and rise from the overall envelope (GEOMETRY.md), not width = chord', () => {
  const solved = solveArcFromEnvelope(700, 200, 40);
  assert.ok(solved);
  const project = newProject();
  project.kind = 'arc';
  project.components = [{ ...newComponent('arc'), dimensions: {
    width: { value: 700, source: 'user' },
    height: { value: 200, source: 'user' },
    profileThickness: { value: 40, source: 'user' },
    depth: { value: 30, source: 'user' },
  } }];
  const { composition } = buildPreviewCompositionFromProject(project);
  const element = resolveComposition(composition).elements[0];
  assert.equal(composition.elements[0].shape.type, 'arc');
  assert.ok(Math.abs(element.geometry.widthMm - 700) < 0.001, `width ${element.geometry.widthMm}`);
  assert.ok(Math.abs(element.geometry.heightMm - 200) < 0.001, `height ${element.geometry.heightMm}`);
  // The RFQ accepts the layout and keeps the user's provenance for the stated envelope.
  assert.match(rfqText(project, composition), /Width: 700 mm · User-supplied/);

  // Taller than a half circle (the MYLINE U-arc): no arc fits, so the preview stays an envelope.
  assert.equal(solveArcFromEnvelope(900, 700, 40), null);
  const myline = buildPreviewCompositionFromProject(createMyline()).composition;
  assert.ok(myline.elements.every(item => item.shape.type === 'envelope'));
});

test('a preview layout linked to MYLINE never issues suspension lengths or invented levels', () => {
  const project = createMyline();
  const { composition } = buildPreviewCompositionFromProject(project);
  let text = rfqText(project, composition);
  assert.doesNotMatch(text, /(Path|Cut) length[^\n]*\d+(\.\d+)? mm/);
  assert.match(text, /Tabletop above finished floor: To be confirmed/);

  // Even with a tabletop level, a length that relies on estimated attachment points is withheld.
  project.mounting.tabletopFromFloorMm = { value: 750, source: 'user' };
  text = rfqText(project, buildPreviewCompositionFromProject(project).composition);
  assert.doesNotMatch(text, /(Path|Cut) length[^\n]*\d+(\.\d+)? mm/);
  assert.match(text, /3D layout estimate only, not issued/);
});

test('picking only a finish or colour never declares a base material', () => {
  const entry = withUserMaterialChoice({ id: 'a', part: 'Корпус' }, { finish: 'brushedBrass', color: 'RAL 1036' });
  assert.equal(entry.material, undefined);
  const project = newProject();
  project.components[0].materials = [entry];
  projectSchema.parse(project);
  const text = rfqText(project);
  assert.match(text, /Material · Корпус: To be confirmed by manufacturer \| Finish: Brushed brass/);
  assert.doesNotMatch(text, /Use solid brass/);
  const detailed = buildDetailedRfq({ project });
  assert.ok(detailed.readiness.unknownItems.some(item => /Base material/.test(item.labelEn)));
});

test('an estimated material is printed as an estimate and never becomes a no-substitution clause', () => {
  const project = newProject();
  project.components[0].materials = [
    { id: 'body', part: 'Body', material: 'solidBrass', materialSource: 'estimated', finish: 'brushedBrass', finishSource: 'estimated' },
    { id: 'strap', part: 'Strap', material: 'genuineLeather' },
  ];
  const text = rfqText(project);
  assert.match(text, /Material · Body: Solid brass · Estimated \| Finish: Brushed brass · Estimated/);
  assert.doesNotMatch(text, /Use solid brass/);
  assert.match(text, /Use genuine leather/);
  const detailed = textDetailedRfq(buildDetailedRfq({ project }), 'en');
  assert.match(detailed, /Material: Solid brass \(Estimated\)/);
  assert.doesNotMatch(detailed, /Solid brass only \(no plated substitutes\)/);
  assert.match(detailed, /Genuine leather only \(no PU\/PVC\)/);

  // Once the user picks it, the material becomes binding.
  project.components[0].materials[0] = withUserMaterialChoice(project.components[0].materials[0], { material: 'solidBrass' });
  assert.equal(project.components[0].materials[0].materialSource, undefined);
  assert.equal(project.components[0].materials[0].finishSource, 'estimated', 'the untouched finish keeps its provenance');
  assert.match(rfqText(project), /Use solid brass/);
});

test('enumerated light choices keep their provenance and a manual choice clears it', () => {
  const project = newProject();
  const light = withSourcedLightChoice({}, 'ip', 'IP44', 'estimated');
  project.components[0].light = withSourcedLightChoice(light, 'dimming', 'DALI', 'documentation');
  assert.equal(lightChoiceSource(project.components[0].light, 'ip'), 'estimated');
  projectSchema.parse(project);
  const text = rfqText(project);
  assert.match(text, /IP rating: IP44 · Estimated/);
  assert.match(text, /Dimming: DALI · Verified by documentation/);

  project.components[0].light = withUserLightChoice(project.components[0].light, 'ip', 'IP20');
  assert.equal(lightChoiceSource(project.components[0].light, 'ip'), 'user');
  assert.match(rfqText(project), /IP rating: IP20\n/);
  project.components[0].light = withUserLightChoice(project.components[0].light, 'dimming', undefined);
  assert.equal(project.components[0].light.sources, undefined);
});

test('photo colours only rank finishes; they never pick a base material', () => {
  const base = {
    photoName: 'photo.jpg',
    primaryColors: ['золотистый', 'коричневый'],
    suspectedMaterial: { key: null, label: null },
    suspectedFinish: { key: null, label: null },
    suspensionType: { value: 'ремни' },
    hasDiffuser: { value: false },
  };
  const suggestion = suggestMaterialsFromAiPhoto(base as unknown as Parameters<typeof suggestMaterialsFromAiPhoto>[0]);
  assert.ok(suggestion);
  assert.equal(suggestion.bodyMaterial, undefined);
  assert.equal(suggestion.suspensionMaterial, undefined, 'a strap shape does not reveal genuine leather');
  assert.ok(suggestion.suggestedFinishes.includes('brushedBrass'));
});

test('a Gemini “confirmed” value only counts as documentation with a page and a snippet', () => {
  assert.equal(evidencedStatus({ status: 'confirmed', page: 2, snippet: 'Ø900' }), 'confirmed');
  assert.equal(evidencedStatus({ status: 'confirmed', page: 2, snippet: '  ' }), 'estimated');
  assert.equal(evidencedStatus({ status: 'confirmed', snippet: 'Ø900' }), 'estimated');
  assert.equal(evidencedStatus({ status: 'estimated' }), 'estimated');
  assert.equal(evidencedStatus({ status: 'unknown' }), 'unknown');
});
