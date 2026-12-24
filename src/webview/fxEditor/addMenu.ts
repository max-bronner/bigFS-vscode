import { l10n } from '../../core/l10n';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import { FX_NUGGET_KINDS } from '../../game/fx/fxNuggetKinds';
import { PARTICLE_MODULE_SLOTS } from '../../game/fx/particleModuleSlots';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import type { EffectDefinition } from '../../game/fx/composedEffect';

export type AddChoice = { heading: string } | { label: string; title?: string; action: EffectAction | 'newEffect' };

const CHAINED_FIELDS = [
  { field: 'SlaveSystem', label: () => l10n.t('New slave system') },
  { field: 'PerParticleAttachedSystem', label: () => l10n.t('New per-particle system') },
];

export const listAddChoices = (definition: EffectDefinition | undefined, block: number | undefined): AddChoice[] => {
  const choices: AddChoice[] = [];

  if (definition?.kind === 'fxList') {
    const selected = definition.nuggets.findIndex((nugget) => nugget.line === block);
    const index = selected < 0 ? definition.nuggets.length : selected + 1;

    choices.push({ heading: l10n.t('Nugget') });
    for (const kind of FX_NUGGET_KINDS) {
      choices.push({ label: kind.keyword, action: { kind: 'addNugget', definition: definition.id, nugget: kind.keyword, index } });
    }
    choices.push({ heading: l10n.t('New particle system, started by a nugget') });
    PARTICLE_TEMPLATES.forEach((template, at) =>
      choices.push({
        label: template.label,
        title: template.detail,
        action: { kind: 'createDefinition', definitionKind: 'particleSystem', template: at, definition: definition.id, wire: { kind: 'nugget', index } },
      }),
    );
  } else if (definition?.form === 'block') {
    const present = new Set(definition.modules.map((module) => module.slot.toLowerCase()));
    const missing = PARTICLE_MODULE_SLOTS.filter((slot) => !present.has(slot.slot.toLowerCase()));

    if (missing.length) {
      choices.push({ heading: l10n.t('Module') });
      for (const slot of missing) {
        for (const kind of slot.slot === 'System' ? [undefined] : slot.kinds) {
          choices.push({
            label: kind?.name ? `${slot.slot} · ${kind.name}` : slot.slot,
            action: { kind: 'addModule', definition: definition.id, slot: slot.slot, ...(kind?.name ? { moduleKind: kind.name } : {}) },
          });
        }
      }
    }

    const system = definition.modules.find((module) => module.slot === 'System');

    if (system) {
      for (const chained of CHAINED_FIELDS) {
        choices.push({ heading: chained.label() });
        PARTICLE_TEMPLATES.forEach((template, at) =>
          choices.push({
            label: template.label,
            title: template.detail,
            action: {
              kind: 'createDefinition',
              definitionKind: 'particleSystem',
              template: at,
              definition: definition.id,
              wire: { kind: 'field', block: system.line, field: chained.field },
            },
          }),
        );
      }
    }
  }
  choices.push({ heading: l10n.t('Effect') });
  choices.push({ label: l10n.t('New effect…'), action: 'newEffect' });
  return choices;
};
