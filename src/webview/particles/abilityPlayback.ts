import {
  findAbilityClipAt,
  listPhaseClips,
  pickAbilityPhases,
  planAbility,
} from '../../game/objects/abilityPlan';
import type { AbilityPlan, AbilityPlanSources, PlannedPhase } from '../../game/objects/abilityPlan';
import { findBodyDraw } from '../../game/objects/drawStates';
import type { ObjectAbility } from '../../game/objects/objectAbilities';
import { getClipSeconds } from '../shared/viewer/clipTiming';
import type { Effect } from './effectsPanel';
import { findClip, loadClip, onStoreChanged } from './modelStore';
import type { LoadedClip } from './modelStore';
import { listShownConditions, objectView, onPanelClip, replayShownClip } from './objectPanel';
import { library, viewer } from './page';

export type AbilityPlayedEffect = Effect & {
  until?: number;
};

interface Playback {
  key: string;
  ability: ObjectAbility;
  picked: PlannedPhase[];
  plan: AbilityPlan;
  waiting: Set<string>;
  shown?: string;
  onEnd: () => void;
}

let playback: Playback | undefined;

const EMPTY_PLAN: AbilityPlan = { phases: [], effects: [], settled: 0, end: 0 };

const sources: AbilityPlanSources = {
  getClip: (name) => {
    const animation = findClip(name)?.animation;

    return animation && { seconds: getClipSeconds(animation), frameRate: animation.frameRate };
  },
  findSystem: (name) => library.systems.get(name.toLowerCase()),
  findFxList: (name) => library.fxLists.get(name.toLowerCase()),
};

const pickPhases = (ability: ObjectAbility): PlannedPhase[] => {
  const scene = objectView.scene;
  const draw = objectView.state?.draw ?? (scene && findBodyDraw(scene));

  return scene && draw ? pickAbilityPhases(ability, scene, draw, listShownConditions(scene), objectView.clip) : [];
};

export const syncAbilityClip = (time: number): void => {
  const current = playback;

  if (!current || current.waiting.size) {
    return;
  }

  const wanted = findAbilityClipAt(current.plan.phases, time, objectView.clip);
  const key = wanted && `${wanted.name}@${wanted.startsAt}`;
  const loaded: LoadedClip | null | undefined = wanted && findClip(wanted.name);

  if (key === current.shown || !wanted || !loaded) {
    return;
  }
  current.shown = key;
  viewer.switchClip({ id: wanted.name, ...loaded, startsAt: wanted.startsAt, playsOnce: wanted.playsOnce });
};

const start = (current: Playback) => {
  current.plan = planAbility(current.ability, current.picked, sources);

  const wanted = findAbilityClipAt(current.plan.phases, 0, objectView.clip);
  const loaded = wanted && findClip(wanted.name);

  if (wanted && loaded) {
    current.shown = `${wanted.name}@${wanted.startsAt}`;
    viewer.playClip({ id: wanted.name, ...loaded, startsAt: 0, playsOnce: wanted.playsOnce });
    viewer.showClipChoice(objectView.clip);
  } else {
    viewer.restart();
  }
};

export const stopAbility = (restores = true): void => {
  const current = playback;

  if (!current) {
    return;
  }
  playback = undefined;
  current.onEnd();
  if (restores) {
    replayShownClip();
  }
};

export const playAbility = (ability: ObjectAbility, key: string, onEnd: () => void): void => {
  stopAbility(false);

  const picked = pickPhases(ability);
  const current: Playback = {
    key,
    ability,
    picked,
    plan: EMPTY_PLAN,
    waiting: new Set(
      listPhaseClips(picked)
        .filter((clip) => findClip(clip) === undefined)
        .map((clip) => clip.toLowerCase()),
    ),
    onEnd,
  };

  playback = current;
  current.waiting.forEach(loadClip);
  if (!current.waiting.size) {
    start(current);
  }
};

export const isAbilityPlaying = (key?: string): boolean => !!playback && (key === undefined || playback.key === key);

export const listAbilityEffects = (): AbilityPlayedEffect[] =>
  playback && !playback.waiting.size ? playback.plan.effects : [];

export const getAbilitySeconds = (): number => (playback && !playback.waiting.size ? playback.plan.end : 0);

export const advanceAbility = (time: number, isRunning: boolean): void => {
  const plan = playback?.plan;

  if (playback && plan && !playback.waiting.size && (time >= plan.end || (time >= plan.settled && !isRunning))) {
    stopAbility();
    return;
  }
  syncAbilityClip(time);
};

onStoreChanged(() => {
  const current = playback;

  if (!current?.waiting.size) {
    return;
  }
  for (const clip of [...current.waiting]) {
    if (findClip(clip) !== undefined) {
      current.waiting.delete(clip);
    }
  }
  if (!current.waiting.size) {
    start(current);
  }
});

onPanelClip(() => stopAbility(false));
