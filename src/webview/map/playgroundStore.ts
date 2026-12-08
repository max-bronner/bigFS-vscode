import type { FxListDef } from '../../formats/particles/particleIni';
import type { ParticleDef } from '../../formats/particles/particleDef';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import type { PlayerColour } from '../../formats/w3d/w3dHouseColour';
import type { ModelScene, SceneSkeleton } from '../../formats/w3d/w3dScene';
import { createSceneReceiver } from '../../formats/w3d/w3dSceneTransfer';
import type { TextureLayers } from '../../formats/w3d/w3dTextureSwaps';
import type { PlannedPhase, AbilityPlan } from '../../game/objects/abilityPlan';
import { toConditionsKey } from '../../game/objects/conditionsKey';
import type { AbilityGroup, ObjectAbility } from '../../game/objects/objectAbilities';
import type { ObjectComposition } from '../../game/objects/objectComposition';
import type { ObjectScene } from '../../game/objects/objectScene';
import type { UnitProfile } from '../../game/objects/unitProfile';
import type { WeaponClock, WeaponPhase } from '../../game/objects/weaponCycle';
import { vscode } from './messaging';
import type { MapToPage } from './protocol';
import { l10n } from '../../core/l10n';

export interface PlayingAbility {
  ability: ObjectAbility;
  picked: PlannedPhase[];
  plan?: AbilityPlan;
  start?: number;
  started: Set<number>;
}

export type PlaygroundOrder =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'turn'; angle: number }
  | { kind: 'attack'; target: number };

export interface PlaygroundAction {
  isMoving: boolean;
  turning: -1 | 0 | 1;
  isHighSpeed?: boolean;
  speed?: number;
  isAttacking: boolean;
  weapon?: { slot: number; phase: WeaponPhase };
}

export interface PlaygroundInstance {
  id: number;
  template: string;
  isDummy?: boolean;
  position: Vec3;
  angle: number;
  houseColour: Vec3 | null;
  conditions: string[];
  playing?: PlayingAbility;
  order?: PlaygroundOrder;
  action?: PlaygroundAction;
  weaponClock?: WeaponClock;
  shots?: number;
  hitUntil?: number;
}

export interface PlaygroundProjectile {
  template: string;
  points: [number, number, number][];
  start: number;
  seconds: number;
  target: number;
  detonationFx?: string;
  houseColour: Vec3 | null;
}

export interface PlaygroundGhost {
  template: string;
  isDummy?: boolean;
  position: Vec3;
  angle: number;
  houseColour: Vec3 | null;
  isPlaceable: boolean;
}

export interface PlaygroundTemplate {
  scene?: ObjectScene;
  reason?: string;
  unit?: UnitProfile;
  abilities?: AbilityGroup[];
}

export interface PlaygroundClip {
  animation: W3dAnimation;
  skeleton?: SceneSkeleton;
}

export const MAX_INSTANCES = 64;
export const MAX_PROJECTILES = 128;
export const TARGET_DUMMY = l10n.t('Target dummy');

const receiver = createSceneReceiver();
const listeners = new Set<() => void>();
const templates = new Map<string, PlaygroundTemplate | undefined>();
const compositions = new Map<string, ObjectComposition | undefined>();
const models = new Map<string, ModelScene | null | undefined>();
const clips = new Map<string, PlaygroundClip | null | undefined>();

export const playground = {
  instances: [] as PlaygroundInstance[],
  selected: undefined as number | undefined,
  selection: new Set<number>(),
  projectiles: [] as PlaygroundProjectile[],
  ghost: undefined as PlaygroundGhost | undefined,
  nextId: 1,
  library: {
    systems: new Map<string, ParticleDef>(),
    fxLists: new Map<string, FxListDef>(),
  },
  textures: {} as Record<string, string | null>,
  colours: [] as PlayerColour[],
  generation: 0,
};

export const onPlaygroundChanged = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const changed = () => listeners.forEach((listener) => listener());

const getCompositionKey = (template: string, conditions: readonly string[], shared: readonly string[]) =>
  `${template.toLowerCase()}|${toConditionsKey(conditions)}|${toConditionsKey(shared)}`;

const getModelKey = (name: string, textures: TextureLayers | undefined) =>
  `${name.toLowerCase()}|${textures ? JSON.stringify(textures).toLowerCase() : ''}`;

export const findTemplate = (name: string): PlaygroundTemplate | undefined => {
  const key = name.toLowerCase();

  if (!templates.has(key)) {
    templates.set(key, undefined);
    vscode.postMessage({ kind: 'loadPlaygroundObject', template: name });
  }
  return templates.get(key);
};

export const findComposition = (
  template: string,
  conditions: readonly string[],
  shared: readonly string[] = [],
): ObjectComposition | undefined => {
  const key = getCompositionKey(template, conditions, shared);

  if (!compositions.has(key)) {
    compositions.set(key, undefined);
    vscode.postMessage({ kind: 'composePlayground', template, conditions: [...conditions], shared: [...shared] });
  }
  return compositions.get(key);
};

export const findModel = (name: string, textures?: TextureLayers): ModelScene | null | undefined => {
  const key = getModelKey(name, textures);

  if (!models.has(key)) {
    models.set(key, undefined);
    vscode.postMessage({ kind: 'loadPlaygroundModel', name, ...(textures ? { textures } : {}) });
  }
  return models.get(key);
};

export const findClip = (name: string): PlaygroundClip | null | undefined => {
  const key = name.toLowerCase();

  if (!clips.has(key)) {
    clips.set(key, undefined);
    vscode.postMessage({ kind: 'loadPlaygroundClip', name });
  }
  return clips.get(key);
};

export const loadEffects = (effects: readonly { name: string; list: boolean }[]): void => {
  const missing = effects.filter(({ name, list }) =>
    !(list ? playground.library.fxLists : playground.library.systems).has(name.toLowerCase()),
  );

  if (missing.length) {
    vscode.postMessage({ kind: 'loadPlaygroundEffects', effects: missing });
  }
};

export const receivePlayground = (message: MapToPage): boolean => {
  switch (message.kind) {
    case 'playgroundObject':
      templates.set(message.template.toLowerCase(), {
        ...templates.get(message.template.toLowerCase()),
        scene: message.scene,
        unit: message.unit,
        reason: message.reason,
      });
      break;
    case 'playgroundAbilities': {
      const key = message.template.toLowerCase();

      templates.set(key, { ...templates.get(key), abilities: message.groups });
      break;
    }
    case 'playgroundComposition':
      compositions.set(`${message.template.toLowerCase()}|${message.conditions}|${message.shared ?? ''}`, message.composition);
      break;
    case 'playgroundEffects':
      for (const [name, def] of Object.entries(message.systems)) {
        playground.library.systems.set(name.toLowerCase(), def);
      }
      for (const [name, def] of Object.entries(message.fxLists)) {
        playground.library.fxLists.set(name.toLowerCase(), def);
      }
      Object.assign(playground.textures, message.textures);
      break;
    case 'playgroundModel':
      models.set(
        getModelKey(message.name, message.textures),
        message.scene ? receiver.receive<ModelScene>(message.scene) : null,
      );
      break;
    case 'forgetPlaygroundTextures':
      receiver.reset();
      break;
    case 'forgetPlayground':
      receiver.reset();
      [templates, compositions, models, clips].forEach((held) => held.clear());
      playground.library.systems.clear();
      playground.library.fxLists.clear();
      playground.textures = {};
      playground.generation++;
      break;
    case 'playgroundColours':
      playground.colours = message.colours;
      break;
    case 'playgroundClip':
      clips.set(
        message.name.toLowerCase(),
        message.animation ? { animation: message.animation, skeleton: message.skeleton } : null,
      );
      break;
    default:
      return false;
  }
  changed();
  return true;
};
