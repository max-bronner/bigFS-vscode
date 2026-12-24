import { createPointLight, fillPointLight, getLightHeight } from '../../game/objects/lightDraw';
import type { SceneLight } from '../../game/objects/lightDraw';
import type { FxEffectState } from '../../formats/particles/fxEffects';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { viewer } from './page';

const light = createPointLight();
const PULSE_STRENGTH = 1.2;
const PULSE_HEIGHT = 30;

let lights: readonly SceneLight[] = [];

export const setSceneLights = (next: readonly SceneLight[] | undefined): void => {
  lights = next ?? [];
};

export const updateSceneLight = (seconds: number, origin: Vec3, flash: FxEffectState['flash']): void => {
  const [x, y, z] = origin;

  if (lights.length) {
    fillPointLight(light, lights[0], seconds, x, y, z + getLightHeight(lights[0]));
  } else if (flash) {
    light.position[0] = x;
    light.position[1] = y;
    light.position[2] = z + PULSE_HEIGHT;
    for (let channel = 0; channel < 3; channel++) {
      light.diffuse[channel] = flash.color[channel] * flash.level * PULSE_STRENGTH;
      light.ambient[channel] = 0;
    }
    light.radius = flash.radius;
  } else {
    light.radius = 0;
  }
  if (viewer.getPointLight() !== light) {
    viewer.setPointLight(light);
  }
};
