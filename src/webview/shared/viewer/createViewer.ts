import type { PointLight } from '../../../game/objects/lightDraw';
import {
  describeForeignClip,
  isOwnClip,
  poseAt,
} from '../../../formats/w3d/w3dPose';
import type { Pose, Vec3 } from '../../../formats/w3d/w3dPose';
import type { W3dAnimation } from '../../../formats/w3d/w3dAnimation';
import { isSurfaceAnimated } from '../../../formats/w3d/isSurfaceAnimated';
import type {
  SceneSkeleton,
  SceneMesh, SubObjectRule,
} from '../../../formats/w3d/w3dScene';
import { element } from '../element';
import { createModelRenderer } from '../modelRenderer';
import { overrideTexture, replaceTexture } from '../uploadTextures';
import type { SceneTexture } from '../../../formats/w3d/w3dSceneDraws';
import type { DrawOptions } from '../modelRenderer';
import { createOrbit } from '../orbit';
import type { Orbit } from '../orbit';
import type { CameraBasis, OrbitPlace } from '../orbitBasis';
import { buildGridLines } from './buildGridLines';
import { getClipFrame, getClipSeconds } from './clipTiming';
import { createClipPicker } from './createClipPicker';
import type { ClipList } from './createClipPicker';
import { createLineRenderer } from './createLineRenderer';
import type { DrawLines } from './createLineRenderer';
import { createPartsPanel } from './createPartsPanel';
import { createTransport } from './createTransport';
import type { TransportClock } from './createTransport';
import { createBoneLabels } from './createBoneLabels';
import { createViewControls } from './createViewControls';
import type { ViewControlsState } from './createViewControls';
import { describeDetailLevels, describeModel } from './describeModel';
import { isFieldKey } from './isFieldKey';
import type { ViewerModel } from './describeModel';
import { adoptViewerStyle } from './viewerStyle';
import type { PreviewSettings } from '../createPreviewSettings';
import { VIEWER_SECTION, VIEWER_SETTINGS } from './viewerSettings';
import { l10n } from '../../../core/l10n';

export interface ViewerCamera {
  basis: CameraBasis;
  matrix: Float32Array;
}

export interface FrameAdjustment {
  shake?: number;
  modelOffset?: Vec3;
}

export interface ViewerLayer {
  isIdle?(): boolean;
  getLength?(): number;
  isBusy?(): boolean;
  onAdvance?(time: number): void;
  onSeek?(time: number): void;
  onRestart?(): void;
  drawUnder?(camera: ViewerCamera): void;
  onFrame?(now: number): void;
  prepareFrame?(): FrameAdjustment;
  draw?(camera: ViewerCamera): void;
  onKey?(key: string): boolean;
}

export interface ViewerClip {
  id: string;
  animation: W3dAnimation;
  skeleton?: SceneSkeleton;
  startsAt?: number;
  playsOnce?: boolean;
}

export interface ViewerOptions {
  onPickClip(id: string): void;
  onPickBindPose?(): void;
  isKeyTarget?(): boolean;
  partsHint?: string;
  settings: PreviewSettings;
  target?: Vec3;
  radius?: number;
}

export interface ViewerState {
  camera: OrbitPlace;
  view: ViewControlsState;
  clock: TransportClock;
}

export type PartListener = (mesh: SceneMesh, on: boolean, othersShown: SceneMesh[]) => void;

export interface Viewer {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext | undefined;
  stage: HTMLElement;
  side: HTMLElement;
  bar: HTMLElement;
  toggles: HTMLElement;
  viewBar: HTMLElement;
  modelSection: HTMLDetailsElement;
  orbit: Orbit;
  drawLines: DrawLines;
  addLayer(layer: ViewerLayer): void;
  setModel(model: ViewerModel | undefined, showsBareSkeleton?: boolean): void;
  getModel(): ViewerModel | undefined;
  refreshMaterials(): void;
  getPose(): Pose | undefined;
  setClips(list: ClipList): void;
  playClip(clip: ViewerClip): void;
  switchClip(clip: ViewerClip): void;
  clearClip(notice?: string): void;
  showClipChoice(id: string | undefined): void;
  getDrawLook(): Pick<DrawOptions, 'showTextures' | 'houseColour'>;
  addSection(title: string, content: Node[], isOpen?: boolean): HTMLDetailsElement;
  setSubObjectRules(rules: SubObjectRule[], keepsSwitches?: boolean): void;
  holdParts(): void;
  onPartSwitched(listener: PartListener): void;
  restart(): void;
  getTime(): number;
  isPlaying(): boolean;
  setBoneTurns(
    source: (skeleton: SceneSkeleton, time: number) => ReadonlyMap<number, number> | undefined,
  ): void;
  drawModelShadow(matrix: number[], heightPlane: readonly number[]): void;
  showStatus(text: string): void;
  getCamera(): ViewerCamera;
  overrideTexture(stem: string, image: SceneTexture | undefined): boolean;
  replaceTexture(stem: string, image: SceneTexture): boolean;
  setLight(light: Vec3 | undefined): void;
  setPointLight(light: PointLight | undefined): void;
  getPointLight(): PointLight | undefined;
  getState(): ViewerState;
  setState(state: Partial<ViewerState>): void;
  onInput(listener: (part: keyof ViewerState) => void): void;
}

const DEFAULT_TARGET: Vec3 = [0, 0, 20];
const DEFAULT_RADIUS = 85;
const CONTROLS_HELP = [
  l10n.t('Drag to orbit, right-drag to pan, scroll to zoom, double-click to reset the camera.'),
  l10n.t('Space plays and pauses, R restarts, . steps one frame, B shows the bones.'),
].join('\n');
const MAX_FRAME_SECONDS = 0.25;

const getBoundsSphere = ({ bounds }: ViewerModel): [Vec3, number] => [
  [0, 1, 2].map((axis) => (bounds.min[axis] + bounds.max[axis]) / 2) as Vec3,
  Math.max(
    1e-3,
    Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis] - bounds.min[axis])) / 2,
  ),
];

const openContext = (canvas: HTMLCanvasElement, onTexturesChanged: () => void) => {
  const gl =
    canvas.getContext('webgl', { antialias: true, alpha: false, stencil: true }) ?? undefined;

  try {
    return (
      gl && {
        gl,
        renderer: createModelRenderer(gl, onTexturesChanged),
        drawLines: createLineRenderer(gl),
      }
    );
  } catch (error) {
    console.error(error);
    return undefined;
  }
};

export const createViewer = (
  root: HTMLElement,
  {
    onPickClip,
    onPickBindPose,
    isKeyTarget = () => true,
    partsHint,
    settings,
    target = DEFAULT_TARGET,
    radius = DEFAULT_RADIUS,
  }: ViewerOptions,
): Viewer => {
  adoptViewerStyle();

  const layers: ViewerLayer[] = [];
  const canvas = element('canvas', undefined, 'viewer-canvas');
  const stage = element('div', undefined, 'viewer-stage');
  const side = element('div', undefined, 'viewer-side');
  const main = element('div', undefined, 'viewer-main');
  const transportBar = element('div', undefined, 'viewer-bar');
  const playback = element('div', undefined, 'viewer-group');
  const toggles = element('div', undefined, 'viewer-group');
  const viewBar = element('div', undefined, 'viewer-bar viewer-settings');
  const settingsButton = element('button', '⚙', 'viewer-settings-button');
  const help = element('span', '?', 'viewer-help');
  const status = element('span', undefined, 'viewer-status');
  const facts = element('p');
  const clipNotice = element('p');
  const levelFacts = element('p');
  const graphics = openContext(canvas, () => invalidate());
  const inputListeners: ((part: keyof ViewerState) => void)[] = [];
  const reportInput = (part: keyof ViewerState) => inputListeners.forEach((listener) => listener(part));
  const orbit = createOrbit(canvas, target, radius, () => invalidate(), () => reportInput('camera'));
  const viewerSettings = settings.section(VIEWER_SECTION, VIEWER_SETTINGS);

  let model: ViewerModel | undefined;
  let clip: ViewerClip | undefined;
  let pose: Pose | undefined;
  let rules: SubObjectRule[] = [];
  let animatesMaterials = false;
  let isFramed = false;
  let needsDraw = true;
  let grid = buildGridLines(0);
  let lastFrame = performance.now();
  let viewLight: Vec3 | undefined;
  let pointLight: PointLight | undefined;

  const invalidate = () => {
    needsDraw = true;
  };
  const showStatus = (text: string) => {
    status.textContent = text;
  };

  let getBoneTurns: Parameters<Viewer['setBoneTurns']>[0] | undefined;

  const getFrameAt = (time: number) =>
    clip ? getClipFrame(clip.animation, time - (clip.startsAt ?? 0), clip.playsOnce) : 0;

  const applyTime = () => {
    const skeleton = model?.skeleton;
    const time = transport.getTime();
    const frame = getFrameAt(time);

    pose =
      skeleton && poseAt(skeleton, clip?.animation, frame, getBoneTurns?.(skeleton, time));
    if (skeleton) {
      graphics?.renderer.setPose(pose);
    }
    invalidate();
  };

  const describeTime = (time: number) => {
    if (!clip) {
      return { text: `${time.toFixed(1)} s`, title: l10n.t('Seconds since the start') };
    }

    const { name, frameCount, frameRate } = clip.animation;

    return {
      text: `${getFrameAt(time).toFixed(1)} / ${frameCount}`,
      title: l10n.t('Frame of {0}, {1} frames at {2} fps', name, frameCount, frameRate),
    };
  };

  const transport = createTransport({
    getLength: () =>
      Math.max(
        clip ? (clip.startsAt ?? 0) + getClipSeconds(clip.animation) : 0,
        ...layers.map((layer) => layer.getLength?.() ?? 0),
      ),
    isBusy: () => layers.some((layer) => layer.isBusy?.()),
    canPlay: () => !!clip || animatesMaterials || layers.some((layer) => !layer.isIdle?.()),
    describeTime,
    onAdvance: (time) => {
      applyTime();
      layers.forEach((layer) => layer.onAdvance?.(time));
    },
    onSeek: (time) => {
      applyTime();
      layers.forEach((layer) => layer.onSeek?.(time));
    },
    onRestart: () => {
      applyTime();
      layers.forEach((layer) => layer.onRestart?.());
    },
    onInput: () => reportInput('clock'),
  }, viewerSettings);
  const picker = createClipPicker((id) => {
    transport.setPlaying(true);
    if (!id) {
      clearClip();
      onPickBindPose?.();
      return;
    }
    showStatus(l10n.t('Loading {0}…', id));
    onPickClip(id);
  });
  const view = createViewControls((text) => {
    showStatus(text);
    parts.refresh();
    invalidate();
  }, viewerSettings, () => reportInput('view'));
  const boneLabels = createBoneLabels(canvas, () => {
    if (view.choices.showBones) {
      invalidate();
    }
  });
  const partListeners: PartListener[] = [];
  const parts = createPartsPanel(view.choices, () => rules, partsHint, invalidate, (...switched) =>
    partListeners.forEach((listener) => listener(...switched)),
  );

  const describeClipFit = () =>
    clip && model?.skeleton && !isOwnClip(model.skeleton, clip.animation, clip.skeleton)
      ? describeForeignClip(clip.animation)
      : '';

  const refreshModelSection = () => {
    modelSection.hidden = ![...modelSection.children].some(
      (child) => child.tagName !== 'SUMMARY' && child.textContent,
    );
  };

  const clearClip = (notice = '') => {
    clip = undefined;
    picker.show(undefined);
    clipNotice.textContent = notice;
    refreshModelSection();
    showStatus('');
    transport.restart();
  };

  const getCamera = (shake?: number): ViewerCamera => {
    const basis = orbit.getBasis(shake);

    return {
      basis,
      matrix: orbit.getViewProjection(basis, canvas.width / Math.max(1, canvas.height)),
    };
  };

  const fitCanvas = (gl: WebGLRenderingContext) => {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
  };

  const draw = () => {
    if (!graphics) {
      return;
    }

    const { gl, renderer, drawLines } = graphics;
    const { choices } = view;
    const sky = choices.sky;
    const adjustments = layers.map((layer) => layer.prepareFrame?.() ?? {});
    const shake = adjustments.reduce((total, each) => total + (each.shake ?? 0), 0);
    const offset = adjustments.find((each) => each.modelOffset)?.modelOffset;

    fitCanvas(gl);
    gl.clearColor(
      parseInt(sky.slice(1, 3), 16) / 255,
      parseInt(sky.slice(3, 5), 16) / 255,
      parseInt(sky.slice(5, 7), 16) / 255,
      1,
    );
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const camera = getCamera(shake);
    const { basis, matrix } = camera;

    layers.forEach((layer) => layer.drawUnder?.(camera));
    if (choices.showGrid) {
      drawLines(grid, matrix, true);
    }
    renderer.draw(matrix, {
      offset,
      pointLight,
      light: viewLight
        ? ([0, 1, 2].map(
            (axis) => basis.right[axis] * viewLight![0] + basis.up[axis] * viewLight![1] - basis.forward[axis] * viewLight![2],
          ) as Vec3)
        : (basis.forward.map((axis) => -axis) as Vec3),
      showBones: choices.showBones,
      showMeshes: choices.showMeshes,
      showTextures: choices.showTextures,
      houseColour: choices.houseColour,
      lod: choices.lod,
      subObjectRules: rules,
      partOverrides: parts.overrides,
      showBoxes: choices.showBoxes,
      seconds: transport.getMaterialSeconds(),
      camera: {
        eye: basis.eye,
        rotation: [
          basis.right[0], basis.up[0], -basis.forward[0],
          basis.right[1], basis.up[1], -basis.forward[1],
          basis.right[2], basis.up[2], -basis.forward[2],
        ],
      },
    });
    boneLabels.update({
      skeleton: model?.skeleton,
      pose,
      matrix,
      offset,
      showAll: choices.showBoneNames,
      showBones: choices.showBones,
    });
    layers.forEach((layer) => layer.draw?.(camera));
  };

  const hasResized = () => {
    const ratio = window.devicePixelRatio || 1;

    return (
      canvas.width !== Math.round(canvas.clientWidth * ratio) ||
      canvas.height !== Math.round(canvas.clientHeight * ratio)
    );
  };

  const runFrame = (now: number) => {
    if (!canvas.isConnected) {
      return;
    }

    const seconds = Math.min(MAX_FRAME_SECONDS, (now - lastFrame) / 1000);

    lastFrame = now;
    try {
      if (transport.isPlaying()) {
        transport.advance(Math.max(0, seconds));
      }
      layers.forEach((layer) => layer.onFrame?.(now));
      if (needsDraw || layers.length || transport.isPlaying() || hasResized()) {
        needsDraw = false;
        draw();
      }
    } finally {
      requestAnimationFrame(runFrame);
    }
  };

  const refreshMaterials = () => {
    animatesMaterials = !!model?.meshes.some((mesh) =>
      mesh.draws?.some((each) => isSurfaceAnimated(each.surface)),
    );
    invalidate();
    transport.refresh();
  };

  const setModel = (next: ViewerModel | undefined, showsBareSkeleton = false) => {
    model = next;
    graphics?.renderer.setModel(next);
    animatesMaterials = !!next?.meshes.some((mesh) =>
      mesh.draws?.some((each) => isSurfaceAnimated(each.surface)),
    );
    view.setModel(next, showsBareSkeleton);
    parts.setModel(next);
    picker.setHasSkeleton(!!next?.skeleton);
    facts.textContent = next ? describeModel(next) : '';
    levelFacts.textContent = next ? describeDetailLevels(next) : '';
    if (clip) {
      clipNotice.textContent = describeClipFit();
    }
    refreshModelSection();
    if (next) {
      const [centre, size] = getBoundsSphere(next);

      grid = buildGridLines(size);
      if (!isFramed) {
        isFramed = true;
        orbit.frame(centre, size);
      }
    }
    applyTime();
    transport.refresh();
  };

  canvas.addEventListener('webglcontextlost', () =>
    showStatus(l10n.t('The 3D view lost its graphics context. Close and reopen the preview.')),
  );
  window.addEventListener('keydown', (event) => {
    const { target } = event;

    if (
      (target instanceof HTMLElement &&
        (target.isContentEditable ||
          isFieldKey(
            target.tagName,
            target instanceof HTMLInputElement ? target.type : undefined,
            event.key,
          ))) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !isKeyTarget()
    ) {
      return;
    }

    const key = event.key.toLowerCase();

    if (key === ' ') {
      event.preventDefault();
      transport.togglePlaying();
      reportInput('clock');
    } else if (key === 'r') {
      transport.restart();
      reportInput('clock');
    } else if (key === '.') {
      transport.step();
      reportInput('clock');
    } else if (key === 'b') {
      if (model?.skeleton && !event.repeat) {
        view.toggleBones();
        reportInput('view');
      }
    } else {
      layers.some((layer) => layer.onKey?.(key));
    }
  });

  const setSettingsOpen = (isOpen: boolean) => {
    viewBar.hidden = !isOpen;
    settingsButton.setAttribute('aria-pressed', String(isOpen));
    settingsButton.setAttribute('aria-expanded', String(isOpen));
  };

  settingsButton.id = 'viewerSettings';
  settingsButton.title =
    l10n.t('View settings: bone names, model, textures, boxes, grid, detail, house colour, background');
  settingsButton.setAttribute('aria-label', l10n.t('View settings'));
  settingsButton.onclick = () => {
    const isOpen = !!viewBar.hidden;

    setSettingsOpen(isOpen);
    viewerSettings.set('isSettingsOpen', isOpen);
  };
  setSettingsOpen(viewerSettings.values.isSettingsOpen);
  help.title = CONTROLS_HELP;
  help.tabIndex = 0;
  help.setAttribute('role', 'img');
  help.setAttribute('aria-label', CONTROLS_HELP);
  playback.append(...transport.buttons);
  toggles.append(...view.basicControls);
  transportBar.append(playback, picker.select, ...transport.timeline, toggles, settingsButton);
  viewBar.append(...view.settingsControls);
  main.append(transportBar, viewBar, stage);
  stage.append(canvas, boneLabels.layer, status, help);
  const addSection = (title: string, content: Node[], isOpen = true) => {
    const section = element('details', undefined, 'viewer-section');

    section.open = isOpen;
    section.append(element('summary', title), ...content);
    side.append(section);
    return section;
  };

  const modelSection = addSection(l10n.t('Model'), [clipNotice, facts, levelFacts]);

  refreshModelSection();
  side.append(parts.panel);
  root.classList.add('viewer');
  root.replaceChildren(main, side);
  if (!graphics) {
    showStatus(l10n.t('This view needs WebGL, which is not available here.'));
  }
  view.setModel(undefined);
  transport.refresh();
  requestAnimationFrame(runFrame);

  return {
    canvas,
    gl: graphics?.gl,
    stage,
    side,
    bar: transportBar,
    toggles,
    viewBar,
    modelSection,
    orbit,
    drawLines: (lines, matrix, depthTest) => graphics?.drawLines(lines, matrix, depthTest),
    addLayer: (layer) => {
      layers.push(layer);
      transport.refresh();
    },
    setModel,
    refreshMaterials,
    overrideTexture: (stem, image) => {
      const isDrawn = !!graphics && overrideTexture(graphics.gl, stem, image);

      invalidate();
      return isDrawn;
    },
    replaceTexture: (stem, image) => {
      const isDrawn = !!graphics && replaceTexture(graphics.gl, stem, image, invalidate);

      invalidate();
      return isDrawn;
    },
    setLight: (light) => {
      viewLight = light;
      invalidate();
    },
    setPointLight: (light) => {
      pointLight = light;
      invalidate();
    },
    getPointLight: () => pointLight,
    getModel: () => model,
    getPose: () => pose,
    setClips: (list) => {
      picker.setList(list);
      picker.show(clip?.id);
    },
    playClip: (next) => {
      clip = next;
      picker.show(next.id);
      clipNotice.textContent = describeClipFit();
      refreshModelSection();
      transport.restart();
      transport.playUnlessPaused();
    },
    switchClip: (next) => {
      clip = next;
      clipNotice.textContent = describeClipFit();
      refreshModelSection();
      applyTime();
      transport.refresh();
    },
    clearClip,
    showClipChoice: (id) => picker.show(id),
    getDrawLook: () => ({
      showTextures: view.choices.showTextures,
      houseColour: view.choices.houseColour,
    }),
    addSection,
    onPartSwitched: (listener) => {
      partListeners.push(listener);
    },
    holdParts: parts.hold,
    setSubObjectRules: (next, keepsSwitches) => {
      rules = next;
      parts.refresh(keepsSwitches);
      invalidate();
    },
    restart: () => transport.restart(),
    getTime: () => transport.getTime(),
    isPlaying: () => transport.isPlaying(),
    setBoneTurns: (source) => {
      getBoneTurns = source;
    },
    drawModelShadow: (matrix, heightPlane) => {
      if (graphics && view.choices.showMeshes) {
        graphics.renderer.drawShadow(matrix, {
          heightPlane,
          lod: view.choices.lod,
          subObjectRules: rules,
          partOverrides: parts.overrides,
        });
      }
    },
    showStatus,
    getCamera: () => getCamera(),
    getState: () => ({ camera: orbit.getPlace(), view: view.getState(), clock: transport.getClock() }),
    setState: ({ camera, view: choices, clock }) => {
      if (camera) {
        orbit.setPlace(camera);
      }
      if (choices) {
        view.setState(choices);
        parts.refresh();
        invalidate();
      }
      if (clock) {
        transport.setClock(clock);
      }
    },
    onInput: (listener) => {
      inputListeners.push(listener);
    },
  };
};
