import { l10n } from '../../core/l10n';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import { describeFlatForm } from '../../game/fx/composedEffectEdits';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import type { EffectNode, EffectPort, WiredReference } from './buildEffectNodes';

export type WireDropChoice =
  | { kind: 'edit'; label: string; tooltip: string; action: EffectAction }
  | { kind: 'pickName'; label: string; tooltip: string; references: WiredReference };

export type WireDropOutcome =
  | { kind: 'edit'; action: EffectAction }
  | { kind: 'choose'; title: string; choices: WireDropChoice[] }
  | { kind: 'refused'; reason: string }
  | { kind: 'none' };

const TAKEN_KINDS: Record<WiredReference, EffectNode['kind']> = {
  particleSystem: 'particleSystem',
  fxList: 'fxList',
  audioEvent: 'sound',
  texture: 'texture',
};

const describeReference = (references: WiredReference): string =>
  ({
    particleSystem: () => l10n.t('a particle system'),
    fxList: () => l10n.t('an FX list'),
    audioEvent: () => l10n.t('a sound'),
    texture: () => l10n.t('a texture'),
  })[references]();

const writeName = (port: EffectPort, name: string): EffectAction =>
  port.references === 'particleSystem' || port.references === 'fxList'
    ? { kind: 'setReference', definition: port.definition, name, ...port.place }
    : { kind: 'setField', definition: port.definition, value: name, ...port.place };

export const planNamePick = (port: EffectPort, name: string): EffectAction | undefined =>
  name.toLowerCase() === port.name?.toLowerCase() ? undefined : writeName(port, name);

export const planWireDrop = (port: EffectPort, node: EffectNode | undefined): WireDropOutcome => {
  if (!port.isEditable) {
    return { kind: 'refused', reason: describeFlatForm(port.definitionName) };
  }
  if (node) {
    if (node.stub?.references === port.references) {
      return {
        kind: 'refused',
        reason:
          node.stub.reason === 'missing'
            ? l10n.t('{0} is not defined in the load order', node.label)
            : l10n.t('{0} is past what the editor follows of the effect', node.label),
      };
    }
    if (node.kind !== TAKEN_KINDS[port.references]) {
      return { kind: 'refused', reason: l10n.t('{0} names {1}', port.field, describeReference(port.references)) };
    }

    const action = planNamePick(port, node.label);

    return action ? { kind: 'edit', action } : { kind: 'none' };
  }

  const choices: WireDropChoice[] = [];

  if (port.references === 'particleSystem') {
    PARTICLE_TEMPLATES.forEach((template, at) =>
      choices.push({
        kind: 'edit',
        label: l10n.t('New system: {0}', template.label),
        tooltip: template.detail,
        action: { kind: 'createDefinition', definitionKind: 'particleSystem', template: at, definition: port.definition, wire: { kind: 'field', ...port.place } },
      }),
    );
  } else if (port.references === 'fxList') {
    choices.push({
      kind: 'edit',
      label: l10n.t('New FX list'),
      tooltip: l10n.t('Write a new FX list and name it here'),
      action: { kind: 'createDefinition', definitionKind: 'fxList', definition: port.definition, wire: { kind: 'field', ...port.place } },
    });
  }
  choices.push({ kind: 'pickName', label: l10n.t('Existing name…'), tooltip: l10n.t('Pick {0} the game or the mod defines', describeReference(port.references)), references: port.references });
  if (port.name !== undefined) {
    choices.push({
      kind: 'edit',
      label: l10n.t('Unwire'),
      tooltip: l10n.t('Remove the {0} line', port.field),
      action: { kind: 'setField', definition: port.definition, ...port.place },
    });
  }
  return { kind: 'choose', title: port.field, choices };
};
