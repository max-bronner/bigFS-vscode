export type LightColour = [number, number, number];

export interface SceneLight {
  draw: string;
  ambient: LightColour;
  diffuse: LightColour;
  specular: LightColour;
  radius: number;
  intensity: number;
  flickerAmplitude: number;
  flickerFrequency: number;
  pulseAmplitude: number;
  pulseFrequency: number;
  bone?: string;
  model?: string;
}

const DEFAULTS = { radius: 0, intensity: 1 };

export const createLight = (draw: string): SceneLight => ({
  draw,
  ambient: [0, 0, 0],
  diffuse: [255, 255, 255],
  specular: [0, 0, 0],
  radius: DEFAULTS.radius,
  intensity: DEFAULTS.intensity,
  flickerAmplitude: 0,
  flickerFrequency: 0,
  pulseAmplitude: 0,
  pulseFrequency: 0,
});

const readColour = (values: readonly string[], from: LightColour): LightColour => {
  const next: LightColour = [from[0], from[1], from[2]];

  for (const value of values) {
    const match = /^([rgb]):\s*(-?[\d.]+)$/i.exec(value);

    if (match && Number.isFinite(Number(match[2]))) {
      next['rgb'.indexOf(match[1].toLowerCase())] = Math.min(255, Math.max(0, Number(match[2])));
    }
  }
  return next;
};

const readNumber = (value: string | undefined, fallback: number): number => {
  const number = value === undefined ? NaN : Number(value);

  return Number.isFinite(number) ? number : fallback;
};

export const readLightField = (light: SceneLight, key: string, values: readonly string[]): boolean => {
  switch (key) {
    case 'ambient':
      light.ambient = readColour(values, light.ambient);
      return true;
    case 'diffuse':
      light.diffuse = readColour(values, light.diffuse);
      return true;
    case 'specular':
      light.specular = readColour(values, light.specular);
      return true;
    case 'radius':
      light.radius = Math.max(0, readNumber(values[0], light.radius));
      return true;
    case 'intensity':
      light.intensity = Math.max(0, readNumber(values[0], light.intensity));
      return true;
    case 'flickeramplitude':
      light.flickerAmplitude = Math.max(0, readNumber(values[0], 0));
      return true;
    case 'flickerfrequency':
      light.flickerFrequency = Math.max(0, readNumber(values[0], 0));
      return true;
    case 'pulseamplitude':
      light.pulseAmplitude = Math.max(0, readNumber(values[0], 0));
      return true;
    case 'pulsefrequency':
      light.pulseFrequency = Math.max(0, readNumber(values[0], 0));
      return true;
    case 'attachtoboneinanothermodule':
      light.bone = values[0];
      return true;
    case 'modelname':
      light.model = values[0];
      return true;
    default:
      return false;
  }
};

const hash = (at: number): number => {
  const x = Math.sin(at * 127.1 + 311.7) * 43758.5453;

  return x - Math.floor(x);
};

const getNoise = (at: number): number => {
  const whole = Math.floor(at);
  const along = at - whole;
  const eased = along * along * (3 - 2 * along);

  return (hash(whole) + (hash(whole + 1) - hash(whole)) * eased) * 2 - 1;
};

export const getLightLevel = (light: SceneLight, seconds: number): number => {
  const flicker = light.flickerAmplitude * getNoise(seconds * light.flickerFrequency);
  const pulse = light.pulseAmplitude * Math.sin(seconds * light.pulseFrequency * Math.PI * 2);

  return Math.max(0, 1 + flicker + pulse);
};

export interface PointLight {
  position: [number, number, number];
  diffuse: [number, number, number];
  ambient: [number, number, number];
  radius: number;
}

export const createPointLight = (): PointLight => ({ position: [0, 0, 0], diffuse: [0, 0, 0], ambient: [0, 0, 0], radius: 0 });

export const fillPointLight = (out: PointLight, light: SceneLight, seconds: number, x: number, y: number, z: number): PointLight => {
  const level = (light.intensity * getLightLevel(light, seconds)) / 255;

  out.position[0] = x;
  out.position[1] = y;
  out.position[2] = z;
  for (let channel = 0; channel < 3; channel++) {
    out.diffuse[channel] = light.diffuse[channel] * level;
    out.ambient[channel] = light.ambient[channel] * level;
  }
  out.radius = light.radius;
  return out;
};

export const getLightHeight = (light: SceneLight): number => Math.min(30, light.radius * 0.3);
