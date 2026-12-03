import type { Project } from '@/domain/project';
import type { LightDirection } from './forms';
import { materialFamily, type MaterialFamily, type ProductKind } from './kinds';

/** What the showcase needs to know about a product component to draw it believably. */
export type ComponentLook = {
  kind?: ProductKind;
  /** Family of the body material (brass, glass, fabric…), from the project's material list. */
  family: MaterialFamily;
  direction?: LightDirection;
  cctK?: number;
  /** The project lists a leather strap for this component (material only, never a length). */
  leatherStraps: boolean;
  /** The project lists a cable, wire or chain for this component. */
  cable: boolean;
  /** Display tint of the recorded finish, when there is one (a picture, not a colour spec). */
  tone?: string;
  /** Finish reads as polished (sharper reflections) or matte. */
  gloss: 'polished' | 'satin' | 'matte';
};

const finishTone: Record<string, { tone: string; gloss: ComponentLook['gloss'] }> = {
  naturalSatinBrass: { tone: '#c9a45c', gloss: 'satin' },
  brushedBrass: { tone: '#bf9a55', gloss: 'satin' },
  polishedBrass: { tone: '#d6b062', gloss: 'polished' },
  antiqueBrass: { tone: '#8f7045', gloss: 'satin' },
  burnishedBrass: { tone: '#7a5a36', gloss: 'satin' },
  brushedBronze: { tone: '#6f5741', gloss: 'satin' },
  polishedChrome: { tone: '#dcdfe1', gloss: 'polished' },
  satinNickel: { tone: '#b8bcbc', gloss: 'satin' },
  matteBlack: { tone: '#2a2c2e', gloss: 'matte' },
  glossyBlack: { tone: '#202224', gloss: 'polished' },
  white: { tone: '#ecebe7', gloss: 'matte' },
};

export type ComponentLooks = Record<string, ComponentLook>;

const strapPart = /strap|band|belt|ремен|ремн|吊带|皮带/i;
const cablePart = /cable|wire|chain|трос|цеп|провод|钢丝|链/i;
const leather = new Set(['genuineLeather', 'artificialLeather']);

export function componentLooksFromProject(project: Project | undefined | null): ComponentLooks {
  const looks: ComponentLooks = {};
  for (const component of project?.components ?? []) {
    const parts = component.materials ?? [];
    const body = parts.find(part => !strapPart.test(part.part) && !cablePart.test(part.part)) ?? parts[0];
    looks[component.id] = {
      kind: component.kind as ProductKind,
      family: materialFamily(body?.material, body?.finish),
      direction: component.light?.directionId,
      cctK: component.light?.cct?.value,
      leatherStraps: parts.some(part => leather.has(part.material ?? '') && (strapPart.test(part.part) || part !== body)),
      cable: parts.some(part => cablePart.test(part.part)),
      tone: body?.finish ? finishTone[body.finish]?.tone : undefined,
      gloss: body?.finish ? finishTone[body.finish]?.gloss ?? 'satin' : 'satin',
    };
  }
  return looks;
}
