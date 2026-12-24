import { l10n } from '../../core/l10n';
import { findEffectDefinition, findSystemModule } from '../../game/fx/composedEffect';
import type { BuiltComposedEffect } from '../../game/fx/composedEffect';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import { isAdditiveSystem } from '../../game/fxTextures/isAdditiveSystem';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import type { FxTextureSaveOutcome, FxTextureSaveRequest } from '../../services/fx/saveFxTexture';
import type { SaveTextureMessage } from '../../webview/fxEditor/protocol';

export interface CreatedTextureHooks {
  findShown(revision: number): BuiltComposedEffect | undefined;
  save(request: FxTextureSaveRequest): Promise<FxTextureSaveOutcome>;
  edit(revision: number, action: EffectAction): Promise<CopyOutcome>;
  say(text: string, isError: boolean): unknown;
  announce(name: string): unknown;
  announceFailure(): unknown;
}

export const saveCreatedTexture = async (hooks: CreatedTextureHooks, message: SaveTextureMessage): Promise<void> => {
  const built = hooks.findShown(message.revision);
  const definition = built && findEffectDefinition(built.effect, message.definition);
  const system = findSystemModule(definition);
  const refuse = async (text: string) => {
    await hooks.say(text, true);
    await hooks.announceFailure();
  };

  if (!built) {
    await refuse(l10n.t('A file changed since the effect was drawn; save the texture again'));
    return;
  }
  if (definition?.kind !== 'particleSystem') {
    await refuse(l10n.t('A texture is set on a particle system; select one'));
    return;
  }
  if (!system) {
    await refuse(l10n.t('{0} has no System module to set the texture in', definition.name));
    return;
  }

  const outcome = await hooks.save({ stem: message.stem, settings: message.settings, isAdditive: isAdditiveSystem(definition) });

  if (!('iniName' in outcome)) {
    await refuse(outcome.message);
    return;
  }

  const field = system.fields.find((each) => each.name.toLowerCase() === 'particlename');
  const edited = await hooks.edit(message.revision, {
    kind: 'setField',
    definition: definition.id,
    block: system.line,
    field: field?.name ?? 'ParticleName',
    line: field?.line,
    value: outcome.iniName,
  });

  if (edited.kind !== 'applied') {
    const reason =
      edited.kind === 'refused'
        ? edited.reason
        : edited.kind === 'stale'
          ? l10n.t('a file changed since the effect was drawn')
          : l10n.t('the edit was cancelled');

    await refuse(l10n.t('{0} was written, but ParticleName was not set to {1}: {2}', outcome.gamePath, outcome.iniName, reason));
    return;
  }
  await hooks.say(outcome.message, false);
  await hooks.announce(outcome.iniName);
};
