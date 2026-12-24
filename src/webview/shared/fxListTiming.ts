import type { ParticleDef } from '../../formats/particles/particleDef';
import type { FxListDef, FxListEntry, FxNugget } from '../../formats/particles/particleIni';
import { getEffectLength } from '../../formats/particles/fxEffects';
import { getNuggetDelayFrames, MAX_LIST_DEPTH, STEP_HZ } from '../../formats/particles/particleSimulation';

export interface FxDefinitionSource {
  findSystem(name: string): ParticleDef | undefined;
  findFxList(name: string): FxListDef | undefined;
}

const LEAST_FRAMES = STEP_HZ * 2;
const OPEN_ENDED_FRAMES = STEP_HZ * 4;

export const getNuggetDurationFrames = (
  nugget: Pick<FxNugget, 'system' | 'systemLife'>,
  source: Pick<FxDefinitionSource, 'findSystem'>,
): number | undefined => {
  const def = source.findSystem(nugget.system);

  if (!def) {
    return undefined;
  }
  return def.systemLifetime > 0
    ? (nugget.systemLife && nugget.systemLife > 0 ? nugget.systemLife : def.systemLifetime) + Math.max(def.lifetime.low, def.lifetime.high)
    : Number.POSITIVE_INFINITY;
};

export const getEntryStartFrames = (entry: FxListEntry): { early: number; late: number } => {
  if (entry.kind === 'particleSystem') {
    return { early: getNuggetDelayFrames(entry.nugget.initialDelay.low), late: getNuggetDelayFrames(entry.nugget.initialDelay.high) };
  }

  const at = entry.kind === 'effect' ? entry.effect.delayFrames : 0;

  return { early: at, late: at };
};

const listEndFrames = (list: FxListDef, source: FxDefinitionSource, listDepth = 0): number[] =>
  list.entries.flatMap((entry) => {
    if (entry.kind === 'particleSystem') {
      return [getNuggetDelayFrames(entry.nugget.initialDelay.high) + (getNuggetDurationFrames(entry.nugget, source) ?? 0)];
    }
    if (entry.kind !== 'effect') {
      return [];
    }

    const nested = entry.effect.fxList && source.findFxList(entry.effect.fxList);

    return nested && listDepth < MAX_LIST_DEPTH
      ? listEndFrames(nested, source, listDepth + 1)
      : [entry.effect.delayFrames + (getEffectLength(entry.effect) / 1000) * STEP_HZ];
  });

export const getPlannedFrames = (list: FxListDef, source: FxDefinitionSource): number => {
  const ends = listEndFrames(list, source);
  const finite = ends.filter(Number.isFinite);

  return Math.max(LEAST_FRAMES, ...finite, ...(finite.length < ends.length ? [OPEN_ENDED_FRAMES] : []));
};
