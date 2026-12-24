import type { BuiltComposedEffect } from '../../game/fx/composedEffect';
import type { EffectAction } from '../../game/fx/composedEffectEdits';
import type { CopyOutcome } from '../../services/definitions/copyDefinitionIntoMod';
import type { EffectEditOutcome } from '../../services/fx/composedEffects';

export interface FxEditQueueHooks {
  findShown(revision: number): BuiltComposedEffect | undefined;
  apply(built: BuiltComposedEffect, action: EffectAction, isAsking: boolean): Promise<EffectEditOutcome>;
  report(outcome: CopyOutcome): Promise<unknown>;
  show(built: BuiltComposedEffect | string): Promise<unknown>;
  refresh(isForced?: boolean): Promise<unknown>;
}

export interface FxEditQueue {
  run(revision: number, action: EffectAction, isAsking?: boolean): Promise<CopyOutcome>;
}

export const createFxEditQueue = (hooks: FxEditQueueHooks): FxEditQueue => {
  let last: Promise<unknown> = Promise.resolve();

  const runOne = async (revision: number, action: EffectAction, isAsking: boolean): Promise<CopyOutcome> => {
    const built = hooks.findShown(revision);

    if (!built) {
      await hooks.report({ kind: 'stale' });
      await hooks.refresh();
      return { kind: 'stale' };
    }

    const { outcome, built: read } = await hooks.apply(built, action, isAsking);

    await hooks.report(outcome);
    if (outcome.kind !== 'applied') {
      await hooks.refresh(true);
    } else if (read !== undefined) {
      await hooks.show(read);
    }
    return outcome;
  };

  return {
    run(revision, action, isAsking = true) {
      const next = last.then(() => runOne(revision, action, isAsking));

      last = next.catch(() => undefined);
      return next;
    },
  };
};
