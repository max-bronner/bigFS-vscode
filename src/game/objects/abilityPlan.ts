import type { ParticleDef } from '../../formats/particles/particleDef';
import type { FxListDef } from '../../formats/particles/particleIni';
import { getNuggetDelayFrames, MAX_LIST_DEPTH, STEP_HZ } from '../../formats/particles/particleSimulation';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { pickPlayingClip, pickPlayingState } from './drawStates';
import type { AbilityPlace, ObjectAbility } from './objectAbilities';
import { readStateConditions } from './objectScene';
import type { ObjectScene, SceneState } from './objectScene';

export interface PlannedEffect {
  kind: 'fxList' | 'system';
  name: string;
  bone?: string;
  offset?: Vec3;
  delay?: number;
  until?: number;
}

export interface PlannedPhase {
  start: number;
  end: number;
  state?: SceneState;
  clip?: string;
  conditions: string[];
  phases: number[];
}

export interface AbilityPlan {
  phases: PlannedPhase[];
  effects: PlannedEffect[];
  settled: number;
  end: number;
}

export interface AbilityPlanSources {
  getClip(name: string): { seconds: number; frameRate: number } | undefined;
  findSystem(name: string): ParticleDef | undefined;
  findFxList(name: string): FxListDef | undefined;
}

export interface PlannedClip {
  name: string;
  startsAt: number;
  playsOnce: boolean;
}

const OFFSETS: Record<AbilityPlace, Vec3 | undefined> = {
  self: undefined,
  target: [100, 0, 0],
  flight: [50, 0, 20],
};
const OPEN_ENDED_FRAMES = STEP_HZ * 4;
const MAX_SECONDS = 30;
const MAX_SYSTEM_DEPTH = 3;
const MAX_EVENT_TIMES = 64;

const isSameName = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase();

const estimateSystemFrames = (
  sources: AbilityPlanSources,
  name: string,
  depth = 0,
  systemLife?: number,
): number => {
  const def = sources.findSystem(name);

  if (!def || depth > MAX_SYSTEM_DEPTH) {
    return 0;
  }

  const lifetime =
    def.systemLifetime > 0 ? (systemLife && systemLife > 0 ? systemLife : def.systemLifetime) : OPEN_ENDED_FRAMES;
  const own =
    def.initialDelay.high +
    lifetime +
    Math.max(def.lifetime.low, def.lifetime.high);
  const children = [def.perParticleSystem, def.slaveSystem].map((child) =>
    child ? estimateSystemFrames(sources, child, depth + 1) : 0,
  );

  return own + Math.max(0, ...children);
};

const estimateListFrames = (sources: AbilityPlanSources, name: string, listDepth = 0): number => {
  const list = sources.findFxList(name);

  if (!list || listDepth > MAX_LIST_DEPTH) {
    return 0;
  }
  return Math.max(
    0,
    ...list.nuggets.map(
      (nugget) =>
        getNuggetDelayFrames(nugget.initialDelay.high) +
        estimateSystemFrames(sources, nugget.system, 0, nugget.systemLife),
    ),
    ...list.effects.map((effect) =>
      effect.fxList ? estimateListFrames(sources, effect.fxList, listDepth + 1) : 0,
    ),
  );
};

export const estimateEffectSeconds = (
  sources: AbilityPlanSources,
  { kind, name }: Pick<PlannedEffect, 'kind' | 'name'>,
): number => {
  if (kind === 'system') {
    return estimateSystemFrames(sources, name) / STEP_HZ;
  }
  return estimateListFrames(sources, name) / STEP_HZ;
};

const listOwnEffects = (ability: ObjectAbility, replaced: ReadonlySet<number>): PlannedEffect[] =>
  ability.effects
    .filter((effect) => effect.phase === undefined || !replaced.has(effect.phase))
    .flatMap(({ kind, name, place, bone, delay = 0, repeat }) => {
      const offset = OFFSETS[place];

      return Array.from({ length: 1 + (repeat?.count ?? 0) }, (_, at): PlannedEffect => {
        const time = delay + at * (repeat?.every ?? 0);

        return { kind, name, ...(bone ? { bone } : {}), ...(offset ? { offset } : {}), ...(time ? { delay: time } : {}) };
      });
    });

const listPhaseEffects = (sources: AbilityPlanSources, { state, start, end, clip }: PlannedPhase): PlannedEffect[] => {
  if (!state) {
    return [];
  }

  const loaded = clip ? sources.getClip(clip) : undefined;
  const rate = loaded?.frameRate || STEP_HZ;
  const pass = loaded && !state.playsOnce ? loaded.seconds : Infinity;
  const at = (time: number) => (time > 0 ? { delay: time } : {});

  return [
    ...state.particles.map(
      ({ bone, system }): PlannedEffect => ({
        kind: 'system',
        name: system,
        ...(/^none$/i.test(bone) ? {} : { bone }),
        ...at(start),
        until: end,
      }),
    ),
    ...state.fx.map((name): PlannedEffect => ({ kind: 'fxList', name, ...at(start) })),
    ...(state.fxEvents ?? []).flatMap(({ name, frame }) => {
      const times: number[] = [];

      for (let time = start + frame / rate; time < end && times.length < MAX_EVENT_TIMES; time += pass) {
        times.push(time);
      }
      return times.map((time): PlannedEffect => ({ kind: 'fxList', name, ...at(time) }));
    }),
  ];
};

export const pickAbilityPhases = (
  ability: ObjectAbility,
  scene: ObjectScene,
  draw: string,
  held: readonly string[],
  shownClip: string | undefined,
): PlannedPhase[] => {
  const played: PlannedPhase[] = [];

  ability.phases.forEach(({ conditions, start, length }, at) => {
    const all = [...new Set([...held, ...conditions])];
    const picked = pickPlayingState(scene, draw, all);
    const state =
      picked && readStateConditions(picked).some((condition) => conditions.includes(condition)) ? picked : undefined;
    const clip = state ? pickPlayingClip(scene, draw, all) : shownClip;
    const end = length === undefined ? NaN : start + length;
    const previous = played[played.length - 1];

    if (previous && previous.state === state && isSameName(previous.clip, clip)) {
      previous.end = end;
      previous.phases.push(at);
    } else {
      played.push({ start, end, ...(state ? { state } : {}), ...(clip ? { clip } : {}), conditions: all, phases: [at] });
    }
  });
  return played;
};

export const listPhaseClips = (phases: readonly PlannedPhase[]): string[] => [
  ...new Set(phases.flatMap((phase) => phase.clip ?? [])),
];

export const planAbility = (
  ability: ObjectAbility,
  picked: readonly PlannedPhase[],
  sources: AbilityPlanSources,
): AbilityPlan => {
  const phases = picked.map((phase) => ({
    ...phase,
    end: Number.isNaN(phase.end) ? phase.start + ((phase.clip && sources.getClip(phase.clip)?.seconds) || 0) : phase.end,
  }));
  const replaced = new Set(phases.filter((phase) => phase.state).flatMap((phase) => phase.phases));
  const effects = [
    ...listOwnEffects(ability, replaced),
    ...phases.flatMap((phase) => listPhaseEffects(sources, phase)),
  ];

  return {
    phases,
    effects,
    settled: Math.max(0, ...phases.map((phase) => phase.end), ...effects.map((effect) => effect.delay ?? 0)),
    end: Math.min(
      MAX_SECONDS,
      Math.max(
        0,
        ...phases.map((phase) => phase.end),
        ...effects.map((effect) => (effect.until ?? effect.delay ?? 0) + estimateEffectSeconds(sources, effect)),
      ),
    ),
  };
};

export const findPhaseAt = (phases: readonly PlannedPhase[], time: number): PlannedPhase | undefined =>
  phases.find((phase) => time >= phase.start && time < phase.end);

export const findAbilityClipAt = (
  phases: readonly PlannedPhase[],
  time: number,
  shownClip: string | undefined,
): PlannedClip | undefined => {
  const phase = phases.find((each) => each.clip && time >= each.start && time < each.end);
  const last = phases[phases.length - 1];

  if (phase) {
    return { name: phase.clip!, startsAt: phase.start, playsOnce: !!phase.state?.playsOnce };
  }
  const startsAt = last && time >= last.end ? last.end : 0;

  return shownClip ? { name: shownClip, startsAt, playsOnce: false } : undefined;
};
