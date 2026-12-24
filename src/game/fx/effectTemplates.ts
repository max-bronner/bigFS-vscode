import { l10n } from '../../core/l10n';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import type { ParticleTemplate } from '../../formats/particles/particleTemplates';
import type { EffectDefinitionKind } from './composedEffect';
import type { EffectCategory, EffectTemplate } from './effectTemplate';
import { listCombatEffects } from './listCombatEffects';
import { listFireEffects } from './listFireEffects';
import { listMagicEffects } from './listMagicEffects';
import { listSiegeEffects } from './listSiegeEffects';
import { listWorldEffects } from './listWorldEffects';
import { writeParticleSpec } from './particleSpec';

export type EffectChoice =
  | { source: 'template'; template: string; isSystemOnly?: boolean }
  | { source: 'existing'; effectKind: EffectDefinitionKind; name: string; isSharing: boolean }
  | { source: 'empty' };

export interface NewEffectDefinition {
  kind: EffectDefinitionKind;
  name: string;
  lines: string[];
}

export const DEFAULT_NUGGET_FIELDS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  viewshake: [['Type', 'NORMAL']],
  terrainscorch: [
    ['Type', 'RANDOM'],
    ['Radius', '20'],
  ],
  lightpulse: [
    ['Color', 'R:255 G:170 B:80'],
    ['Radius', '60'],
    ['IncreaseTime', '0'],
    ['DecreaseTime', '600'],
  ],
};

export const listEffectCategories = (): { id: EffectCategory; label: string }[] => [
  { id: 'fire', label: l10n.t('Fire') },
  { id: 'combat', label: l10n.t('Combat') },
  { id: 'siege', label: l10n.t('Buildings and siege') },
  { id: 'magic', label: l10n.t('Magic') },
  { id: 'ambient', label: l10n.t('Ambient and weather') },
  { id: 'water', label: l10n.t('Water') },
  { id: 'layer', label: l10n.t('Single layer') },
];

const SINGLE_LAYERS: readonly [ParticleTemplate['id'], string][] = [
  ['fire', 'Fire'],
  ['smoke', 'Smoke'],
  ['sparks', 'Sparks'],
  ['dust', 'Dust'],
  ['glow', 'Glow'],
];

export const listEffectTemplates = (): EffectTemplate[] => [
  ...listFireEffects(),
  ...listCombatEffects(),
  ...listSiegeEffects(),
  ...listMagicEffects(),
  ...listWorldEffects(),
  ...SINGLE_LAYERS.map(([particle, suffix]): EffectTemplate => {
    const { label, detail } = PARTICLE_TEMPLATES.find((each) => each.id === particle)!;

    return { id: particle, category: 'layer', label, detail, name: `FX_${suffix}`, layers: [{ particle, suffix }] };
  }),
];

const writeParticleBody = (id: ParticleTemplate['id'], values: Readonly<Record<string, string>> = {}): string[] => {
  const lines = PARTICLE_TEMPLATES.find((each) => each.id === id)!
    .body.replace(/\$\{\d+:([^}]*)\}/g, '$1')
    .split(/\r?\n/);

  for (const [field, value] of Object.entries(values)) {
    const pattern = new RegExp(`^(\\s*${field} =).*$`);
    const at = lines.findIndex((line) => pattern.test(line));

    if (at >= 0) {
      lines[at] = lines[at].replace(pattern, `$1 ${value}`);
    } else {
      lines.splice(lines.indexOf('  End'), 0, `    ${field} = ${value}`);
    }
  }
  return lines;
};

const writeDefinition = (name: string, body: readonly string[]): NewEffectDefinition => ({
  kind: 'particleSystem',
  name,
  lines: [`FXParticleSystem ${name}`, ...body, 'End'],
});

export const writeParticleSystem = (name: string, id: ParticleTemplate['id'], values?: Readonly<Record<string, string>>): NewEffectDefinition =>
  writeDefinition(name, writeParticleBody(id, values));

export const findFreeName = (name: string, isTaken: (name: string) => boolean): string => {
  let free = name;

  for (let number = 2; isTaken(free); number++) {
    free = `${name}_${number}`;
  }
  return free;
};

export const writeEffectFromTemplate = (
  template: EffectTemplate | undefined,
  name: string,
  isTaken: (name: string) => boolean,
  isSystemOnly = false,
): NewEffectDefinition[] => {
  const [first] = template?.layers ?? [];

  if (isSystemOnly && template?.category === 'layer' && first && 'particle' in first) {
    return [writeParticleSystem(name, first.particle, first.values)];
  }

  const systems: NewEffectDefinition[] = [];
  const list = [`FXList ${name}`];

  for (const layer of template?.layers ?? []) {
    let keyword: string;
    let fields: readonly (readonly [string, string])[];

    if ('suffix' in layer) {
      const system = findFreeName(`${name}_${layer.suffix}`, (each) => isTaken(each) || systems.some((made) => made.name === each));

      systems.push('system' in layer ? writeDefinition(system, writeParticleSpec(layer.system)) : writeParticleSystem(system, layer.particle, layer.values));
      keyword = 'ParticleSystem';
      fields = [['Name', system], ...(layer.nugget ?? [])];
    } else {
      keyword = layer.nuggetKind;
      fields = layer.fields;
    }
    list.push(`  ${keyword}`, ...fields.map(([field, value]) => `    ${field} = ${value}`), '  End');
  }
  return [{ kind: 'fxList', name, lines: [...list, 'End'] }, ...systems];
};

export const readEffectChoice = (value: unknown): EffectChoice | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const choice = value as Record<string, unknown>;
  const isName = (each: unknown): each is string => typeof each === 'string' && each.length > 0 && each.length <= 1000;

  switch (choice.source) {
    case 'empty':
      return { source: 'empty' };
    case 'template':
      return isName(choice.template) ? { source: 'template', template: choice.template, ...(choice.isSystemOnly === true ? { isSystemOnly: true } : {}) } : undefined;
    case 'existing':
      return (choice.effectKind === 'fxList' || choice.effectKind === 'particleSystem') && isName(choice.name)
        ? { source: 'existing', effectKind: choice.effectKind, name: choice.name, isSharing: choice.isSharing === true }
        : undefined;
    default:
      return undefined;
  }
};
