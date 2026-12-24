import type { ParticleDef } from '../../formats/particles/particleDef';

export interface SystemTextureState {
  show(system: string, name: string): void;
  end(): void;
  endOnNextEffect(): void;
  takeEffect(): void;
  apply(): void;
}

export const createSystemTextureState = (getSystems: () => Map<string, ParticleDef>, findOwn: (system: string) => ParticleDef | undefined): SystemTextureState => {
  let shown: { system: string; name: string } | undefined;
  let isEndingOnEffect = false;

  const apply = () => {
    const def = shown && getSystems().get(shown.system);

    if (shown && def) {
      getSystems().set(shown.system, { ...def, particleName: shown.name });
    }
  };

  const end = () => {
    const system = shown?.system;
    const own = system && findOwn(system);

    shown = undefined;
    isEndingOnEffect = false;
    if (own) {
      getSystems().set(system, own);
    }
  };

  return {
    show(system, name) {
      end();
      shown = { system: system.toLowerCase(), name };
      apply();
    },
    end,
    endOnNextEffect() {
      isEndingOnEffect = shown !== undefined;
    },
    takeEffect() {
      if (isEndingOnEffect) {
        shown = undefined;
        isEndingOnEffect = false;
        return;
      }
      apply();
    },
    apply,
  };
};
