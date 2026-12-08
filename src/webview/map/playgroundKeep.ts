import type { Vec3 } from '../../formats/w3d/w3dPose';
import { MAX_INSTANCES } from './playgroundStore';
import type { PlaygroundInstance } from './playgroundStore';

export interface KeptView {
  focus: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
}

export type KeptInstance = Pick<PlaygroundInstance, 'id' | 'template' | 'isDummy' | 'position' | 'angle' | 'houseColour' | 'conditions'>;

export interface KeptPlayground {
  is3d: boolean;
  view?: KeptView;
  instances: KeptInstance[];
}

const MAX_CONDITIONS = 64;

export const toKeptPlayground = (is3d: boolean, view: KeptView | undefined, instances: readonly PlaygroundInstance[]): KeptPlayground => ({
  is3d,
  ...(view ? { view: { focus: [...view.focus], yaw: view.yaw, pitch: view.pitch, distance: view.distance } } : {}),
  instances: instances.map(({ id, template, isDummy, position, angle, houseColour, conditions }) => ({
    id,
    template,
    ...(isDummy ? { isDummy } : {}),
    position: [...position],
    angle,
    houseColour: houseColour && [...houseColour],
    conditions: [...conditions],
  })),
});

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const readVec3 = (value: unknown): Vec3 | undefined =>
  Array.isArray(value) && value.length === 3 && value.every(isNumber) ? [value[0], value[1], value[2]] : undefined;

const readInstance = (value: unknown): KeptInstance | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const given = value as Record<string, unknown>;
  const position = readVec3(given.position);
  const houseColour = given.houseColour === null ? null : readVec3(given.houseColour);

  if (!isNumber(given.id) || typeof given.template !== 'string' || !position || !isNumber(given.angle) || houseColour === undefined) {
    return undefined;
  }
  return {
    id: given.id,
    template: given.template,
    ...(given.isDummy === true ? { isDummy: true } : {}),
    position,
    angle: given.angle,
    houseColour,
    conditions: Array.isArray(given.conditions) ? given.conditions.filter((each) => typeof each === 'string').slice(0, MAX_CONDITIONS) : [],
  };
};

export const readKeptPlayground = (state: unknown): KeptPlayground | undefined => {
  if (typeof state !== 'object' || state === null) {
    return undefined;
  }

  const given = state as Record<string, unknown>;
  const view = given.view as Record<string, unknown> | undefined;
  const focus = readVec3(view?.focus);
  const instances = (Array.isArray(given.instances) ? given.instances : [])
    .slice(0, MAX_INSTANCES)
    .map(readInstance)
    .filter((instance): instance is KeptInstance => !!instance)
    .filter((instance, at, all) => all.findIndex((each) => each.id === instance.id) === at);

  return {
    is3d: given.is3d === true,
    ...(focus && isNumber(view?.yaw) && isNumber(view?.pitch) && isNumber(view?.distance)
      ? { view: { focus, yaw: view.yaw, pitch: view.pitch, distance: view.distance } }
      : {}),
    instances,
  };
};
