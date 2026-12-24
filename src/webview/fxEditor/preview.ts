import { l10n } from '../../core/l10n';
import { getEffectStateAt } from '../../formats/particles/fxEffects';
import type { ParticleDef, Vec3 } from '../../formats/particles/particleDef';
import type { FxListDef } from '../../formats/particles/particleIni';
import { createPointLight } from '../../game/objects/lightDraw';
import { ParticleWorld, STEP_HZ } from '../../formats/particles/particleSimulation';
import type { ModelScene } from '../../formats/w3d/w3dScene';
import { createParticleRenderer } from '../shared/createParticleRenderer';
import { estimateReach, pushRing } from '../shared/emitterVolume';
import { element } from '../shared/element';
import { getPlannedFrames } from '../shared/fxListTiming';
import { createViewer } from '../shared/viewer/createViewer';
import { createSystemTextureState } from './createSystemTextureState';
import { createEmitterShapes, pushEmitterShapes } from './emitterShapes';
import { createShapeHandles, drawShapeHandles } from './shapeHandles';
import type { ViewerCamera } from '../shared/viewer/createViewer';
import { editorSettings, findDefinition, previewSettings, state } from './page';
import type { SampleEffect } from './protocol';

const MAX_FRAME_STEPS = 8;
const MAX_SEEK_STEPS = 1800;
const LOOP_PAUSE = 0.6;
const OPEN_ENDED_SECONDS = 4;
const PULSE_STRENGTH = 1.2;
const PULSE_HEIGHT = 30;
const LIST_REACH = 120;
const MIN_MADE_REACH = 45;
const MAX_MADE_REACH = 150;

const library = {
  systems: new Map<string, ParticleDef>(),
  fxLists: new Map<string, FxListDef>(),
};

const systemTexture = createSystemTextureState(
  () => library.systems,
  (system) => state.preview.systems[system],
);

let playList: (list: FxListDef) => FxListDef = (list) => list;

const WORLD_SEED = 7;

const PATH_RADIUS = 40;
const PATH_SECONDS = 2.4;
const PATH_HEIGHT = 10;

let isEmitterMoving = false;

const getPathPoint = (frame: number): Vec3 => {
  const angle = (frame / (PATH_SECONDS * STEP_HZ)) * Math.PI * 2;

  return [PATH_RADIUS * Math.cos(angle), PATH_RADIUS * Math.sin(angle), PATH_HEIGHT];
};

const stepWorld = () => {
  if (isEmitterMoving) {
    const origin = getPathPoint(world.frame + 1);

    roots.forEach((id) => world.setOrigin(id, origin));
  }
  world.step();
};

const createWorld = () => new ParticleWorld(
  {
    findSystem: (name) => library.systems.get(name.toLowerCase()),
    findFxList: (name) => {
      const list = library.fxLists.get(name.toLowerCase());

      return list && isRootList(name) ? playList(list) : list;
    },
  },
  WORLD_SEED,
);

const world = createWorld();
let sampled: SampleEffect['root'] | undefined;

const getRootDefinition = (): SampleEffect['root'] | undefined => sampled ?? findDefinition(state.effect?.root);

const isRootList = (name: string) => {
  const root = getRootDefinition();

  return root?.kind === 'fxList' && root.name.toLowerCase() === name.toLowerCase();
};

export const definitions = {
  findSystem: (name: string) => library.systems.get(name.toLowerCase()),
  findFxList: (name: string) => library.fxLists.get(name.toLowerCase()),
};

export const getWorld = (): ParticleWorld => world;

let roots: number[] = [];
let lastBusyTime = 0;
let peakParticles = 0;
let hud: HTMLElement;
let flash: HTMLElement;
let renderer: ReturnType<typeof createParticleRenderer>;
let viewer: ReturnType<typeof createViewer>;
let onFrameDrawn: () => void = () => {};

const start = () => {
  world.clear();
  lastBusyTime = 0;
  peakParticles = 0;

  const root = getRootDefinition();

  if (!root) {
    roots = [];
    return;
  }

  roots = startRoot(world);
};

const startRoot = (into: ParticleWorld): number[] => {
  const root = getRootDefinition();
  const origin: Vec3 = isEmitterMoving ? getPathPoint(0) : [0, 0, 0];

  if (!root) {
    return [];
  }
  return root.kind === 'fxList' ? into.fire(root.name, origin) : [into.spawn(root.name, origin)].filter((id): id is number => id !== undefined);
};

const planSystems = () => {
  const planned = createWorld();

  startRoot(planned);
  return planned.systems;
};

const stepTo = (time: number, maxSteps: number) => {
  const due = Math.floor(time * STEP_HZ);

  for (let steps = 0; world.frame < due && steps < maxSteps; steps++) {
    stepWorld();
    peakParticles = Math.max(peakParticles, world.liveParticles);
  }
  if (world.systems.length) {
    lastBusyTime = time;
  }
};

const getLength = (): number => {
  const root = getRootDefinition();

  if (!root) {
    return 0;
  }

  const list = root.kind === 'fxList' ? library.fxLists.get(root.name.toLowerCase()) : undefined;

  if (list) {
    return getPlannedFrames(list, definitions) / STEP_HZ;
  }

  const system = library.systems.get(root.name.toLowerCase());

  return system && system.systemLifetime > 0 ? Math.max(2, (system.systemLifetime + system.lifetime.high) / STEP_HZ) : OPEN_ENDED_SECONDS;
};

const draw = ({ matrix, basis }: ViewerCamera) => {
  const between = viewer.getTime() * STEP_HZ - world.frame;

  renderer?.draw(world.systems, matrix, basis, viewer.isPlaying() ? Math.max(0, Math.min(1, between)) : 1);

  const lines: number[] = [];
  pushEmitterShapes(lines);
  if (isEmitterMoving) {
    for (let step = 0; step < PATH_SECONDS * STEP_HZ; step += 2) {
      lines.push(...getPathPoint(step), 0.45, 0.6, 0.8, 0.6, ...getPathPoint(step + 1), 0.45, 0.6, 0.8, 0.6);
    }
  }

  const effects = getEffectStateAt(getRootList()?.effects ?? [], world.frame, STEP_HZ);

  for (const radius of effects.scorches) {
    pushRing(lines, [0, 0, 0], radius, [0.85, 0.5, 0.2, 1]);
  }
  if (lines.length) {
    viewer.drawLines(lines, matrix, false);
  }
};

const getRootList = () => {
  const root = getRootDefinition();

  return root?.kind === 'fxList' ? library.fxLists.get(root.name.toLowerCase()) : undefined;
};

const pulseLight = createPointLight();

const lightModel = (pulse: ReturnType<typeof getEffectStateAt>['flash']) => {
  if (pulse) {
    pulseLight.position[2] = PULSE_HEIGHT;
    for (let channel = 0; channel < 3; channel++) {
      pulseLight.diffuse[channel] = pulse.color[channel] * pulse.level * PULSE_STRENGTH;
    }
    pulseLight.radius = pulse.radius;
  } else {
    pulseLight.radius = 0;
  }
  if (viewer.getPointLight() !== pulseLight) {
    viewer.setPointLight(pulseLight);
  }
};

const prepareFrame = () => {
  const effects = getEffectStateAt(getRootList()?.effects ?? [], world.frame, STEP_HZ);

  flash.style.background = effects.flash
    ? `rgba(${effects.flash.color.map((channel) => Math.round(channel * 255)).join(', ')}, ${effects.flash.alpha})`
    : 'transparent';
  lightModel(effects.flash);
  return { shake: (effects.shake * Math.PI) / 180, modelOffset: [0, 0, 0] as Vec3 };
};

const showHud = () => {
  const counts = editorSettings.values.stats
    ? l10n.t('{0} systems · {1} particles · peak {2}', world.systems.length, world.liveParticles, peakParticles) +
      (renderer ? '' : `\n${l10n.t('WebGL is not available; nothing is drawn.')}`)
    : '';
  const text = [isEmitterMoving ? l10n.t('Moving emitter: the effect flies a circle') : '', counts].filter(Boolean).join('\n');

  if (hud.textContent !== text) {
    hud.textContent = text;
  }
};

export const createPreview = (root: HTMLElement, onFrame: () => void) => {
  const holder = element('div');

  root.append(holder);
  viewer = createViewer(holder, { onPickClip: () => {}, settings: previewSettings });
  hud = element('div', undefined, 'fx-hud');
  flash = element('div');
  flash.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  viewer.stage.append(flash, hud);
  createShapeHandles(viewer);
  createEmitterShapes(viewer.stage, { findSystem: definitions.findSystem, planSystems, liveSystems: () => world.systems });
  onFrameDrawn = onFrame;
  renderer = viewer.gl && createParticleRenderer(viewer.gl, viewer.canvas, (name) => library.systems.get(name.toLowerCase()));
  viewer.addLayer({
    getLength,
    isBusy: () => roots.length > 0 && viewer.getTime() - lastBusyTime <= LOOP_PAUSE,
    onAdvance: (time) => stepTo(time, MAX_FRAME_STEPS),
    onSeek: (time) => {
      if (time * STEP_HZ < world.frame) {
        start();
      }
      stepTo(time, MAX_SEEK_STEPS);
    },
    onRestart: start,
    onFrame: () => {
      showHud();
      drawShapeHandles();
      onFrameDrawn();
    },
    prepareFrame,
    draw,
  });
  return viewer;
};

const frameAndRestart = () => {
  const root = getRootDefinition();
  const system = root?.kind === 'particleSystem' ? library.systems.get(root.name.toLowerCase()) : undefined;
  const isMade = !!sampled || !!findDefinition(state.effect?.root)?.source.isNew;
  const listReach = isMade && library.systems.size
      ? Math.min(MAX_MADE_REACH, Math.max(MIN_MADE_REACH, ...[...library.systems.values()].map(estimateReach)))
      : LIST_REACH;
  const ownReach = system ? estimateReach(system) : listReach;
  const reach = isEmitterMoving ? Math.max(ownReach, PATH_RADIUS * 1.6) : ownReach;

  viewer.orbit.frame([0, 0, Math.min(80, reach / 3)], (reach * 2.2) / 2.6);
  viewer.restart();
};

let onMovingChange: (isMoving: boolean) => void = () => {};

export const setEmitterMoving = (isMoving: boolean): void => {
  if (isMoving !== isEmitterMoving) {
    isEmitterMoving = isMoving;
    onMovingChange(isMoving);
    frameAndRestart();
  }
};

export const watchEmitterMoving = (listener: (isMoving: boolean) => void): void => {
  onMovingChange = listener;
};

let isNextEffectTrail = false;

export const moveNextEffect = (): void => {
  isNextEffectTrail = true;
};

export const showEffect = (isNewEffect: boolean): void => {
  if (sampled) {
    return;
  }
  const layers = getRootList()?.entries.length;

  library.systems = new Map(Object.entries(state.preview.systems));
  library.fxLists = new Map(Object.entries(state.preview.fxLists));
  renderer?.loadTextures(state.preview.textures);
  if (isNewEffect) {
    setEmitterMoving(isNextEffectTrail);
    isNextEffectTrail = false;
    frameAndRestart();
  } else if (getRootList()?.entries.length !== layers) {
    viewer.restart();
  }
  systemTexture.takeEffect();
};

let wasMovingBeforeSample = false;

export const showSample = ({ root, preview }: SampleEffect, isTrail: boolean): void => {
  wasMovingBeforeSample = sampled ? wasMovingBeforeSample : isEmitterMoving;
  sampled = root;
  setEmitterMoving(isTrail);
  library.systems = new Map(Object.entries(preview.systems));
  library.fxLists = new Map(Object.entries(preview.fxLists));
  renderer?.loadTextures(preview.textures);
  frameAndRestart();
};

export const endSample = (): void => {
  if (sampled) {
    sampled = undefined;
    showEffect(true);
    setEmitterMoving(wasMovingBeforeSample);
  }
};

export const showTextureOnSystem = (system: string, name: string, source: string | null): void => {
  renderer?.loadTextures({ [name.toLowerCase()]: source });
  systemTexture.show(system, name);
};

export const endTextureOnSystem = (): void => systemTexture.end();

export const endTextureOnNextEffect = (): void => systemTexture.endOnNextEffect();

export const previewDefinitions = (systems: Record<string, ParticleDef>, fxLists: Record<string, FxListDef>): void => {
  Object.entries(systems).forEach(([name, def]) => library.systems.set(name, def));
  Object.entries(fxLists).forEach(([name, list]) => library.fxLists.set(name, list));
  systemTexture.apply();
};

export const setPlayList = (played: (list: FxListDef) => FxListDef): void => {
  playList = played;
  viewer.restart();
};

export const showModel = (model: { name: string; scene: ModelScene } | undefined): void => {
  viewer.setModel(model?.scene, false);
  viewer.restart();
};



