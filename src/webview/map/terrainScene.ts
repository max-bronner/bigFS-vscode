import { describeError } from '../../core/errors';
import type { MapLight } from '../../formats/map/mapFile';
import { decodeDds, decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { overrideTexture } from '../shared/uploadTextures';
import { createTerrainTypeImages } from './terrainTypeImages';
import type { TerrainTypeImage } from './terrainTypeImages';
import {
  createRtsCamera,
  frameMap,
  jumpTo,
  snapZoom,
  getClipRange,
  getEye,
  getPointerRay,
  getTacticalFovY,
  getTowardsEye,
  getViewProjection,
  keepAboveGround,
  pickGround,
  setPitch,
  updateCamera,
  type RtsCameraState,
} from '../../game/terrain/rtsCamera';
import {
  buildRiverRibbon,
  getRiverColor,
  getRiverUniforms,
  RIVER_UNIFORM_ROWS,
  RIVER_VERTEX_FLOATS,
  type RiverRibbon,
} from '../../game/terrain/riverRibbon';
import { createBuiltTerrain } from '../../game/terrain/builtTerrain';
import {
  ALL_LAYERS,
  BASE_LAYER,
  CELL_SIZE,
  VERTEX_FLOATS,
  VISIBLE_PLANE,
  buildTerrainChunk,
  rewritePartRows,
  getGroundHeight,
  getSurfaceHeight,
  listChunkExtents,
  planTerrain,
  type ChunkExtent,
  type TerrainLayer,
  type TerrainSource,
} from '../../game/terrain/terrainChunk';
import {
  FLAT_NORMAL_TEXEL,
  TIMES_OF_DAY,
  WATER_SET_NAMES,
  getCloudLayer,
  getSunCloudFactor,
  getDefaultTimeOfDay,
  getMacroTransform,
  getObjectRig,
  getTerrainRig,
  type TerrainRig,
  type Vec3,
} from '../../game/terrain/terrainLighting';
import { buildMipChain, getClassMipLevels } from '../../game/terrain/terrainMip';
import { ROAD_POINT_FLAGS } from '../../game/terrain/objectBatches';
import { layOutBatch, listBatchRanges, type BatchSlice } from '../../game/terrain/terrainBatches';
import { getMapCliffClass } from '../../game/terrain/cellCliff';
import {
  SHADOW_CASCADES,
  SHADOW_CASCADE_BLEND,
  SHADOW_LIGHTNESS,
  SHADOW_MAP_SIZE,
  TERRAIN_SHADOW_LIGHTNESS,
  fitShadowCascades,
  type WorldBox,
} from '../../game/terrain/shadowCascades';
import { triangulatePolygon } from '../../game/terrain/triangulatePolygon';
import { buildShoreWaves, getShoreWaveUniforms, type ShoreWaveArea } from '../../game/terrain/shoreWaves';
import { getOverlayGrid, getOverlayTransform, type OverlayGrid } from '../../game/terrain/groundOverlay';
import type { TerrainRect } from '../../formats/map/mapTerrain';
import {
  WATER_TINT,
  WATER_UNIFORM_ROWS,
  getDefaultWaterParams,
  getDefaultWaterTransparency,
  getWaterSkySet,
  getWaterUniforms,
  type WaterIni,
  type WaterLook,
  type WaterMaterial,
} from '../../game/terrain/waterShader';
import { composeViewProjection } from '../shared/viewProjection';
import { isWaypoint } from './mapModel';
import { createObjectPass, type HouseColourMode, type MapOwners, type PlacedParticles } from './objectPass';
import { pickBoxes, type PickBounds, type PickRay } from '../../game/terrain/objectPick';
import { createPcaWaterLayer } from './pcaWaterLayer';
import { createRoadPass } from './roadPass';
import { EDIT_AID_HELP } from './editAidKeys';
import type {
  HeightsView,
  ObjectModelMessage,
  ObjectView,
  RoadStylesMessage,
  TerrainAssetMessage,
  TerrainTextureMessage,
  TerrainTypeTextureMessage,
  TerrainView,
  WaterSettingsMessage,
} from './protocol';
import { STROKE_MIRROR_MS, STROKE_SHADOW_MS, createRedrawGate, getStrokeWait, planClockRedraw } from './redrawGate';
import { createMarkerLayer, type LineBatch, type MarkerSpec } from './markerLayer';
import { CONTROL_HELP, attachTerrainControls } from './terrainControls';
import { createCheckMenu, type CheckMenuItem } from './checkMenu';
import { PANEL_HELP } from './barLayout';
import { TOOL_HELP } from './mapTools';
import { emptyBox, getFrustumPlanes, growBox, invertMatrix, isBoxVisible, type Box } from './frustum';
import {
  SHADOW_UNIT,
  bindFrameBlock,
  createFrameBuffer,
  type AmbientMotion,
  type FrameShadow,
  writeFrameBlock,
  type SceneFrame,
  type TerrainScenePass,
} from './terrainFrame';
import {
  COMPOSITE_FRAGMENT,
  FLAT_FRAGMENT,
  FLAT_VERTEX,
  RIVER_FRAGMENT,
  RIVER_VERTEX,
  SCREEN_VERTEX,
  SHORE_WAVE_FRAGMENT,
  SHORE_WAVE_VERTEX,
  SKY_FRAGMENT,
  TERRAIN_FRAGMENT,
  TERRAIN_VERTEX,
  WATER_FRAGMENT,
  WATER_VERTEX,
  createProgram,
} from './terrainShaders';
import { l10n } from '../../core/l10n';

export interface TerrainSceneLayers {
  objects: boolean;
  markers: boolean;
  water?: boolean;
  roads?: boolean;
}

export interface TerrainView3d {
  focus: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
}

export interface TerrainScene {
  receiveTexture(message: TerrainTextureMessage): void;
  preloadTexture(message: TerrainTypeTextureMessage): void;
  hasTypeImage(name: string): boolean;
  overrideTexture(stem: string, image: RgbaImage | undefined): void;
  receiveAsset(message: TerrainAssetMessage): void;
  receiveWaterSettings(message: WaterSettingsMessage): void;
  setWater(isPreview?: boolean): void;
  setObjects(objects: readonly ObjectView[], selected: number | undefined, owners: MapOwners, hidden?: ReadonlySet<number>): void;
  receiveObjectModel(message: ObjectModelMessage): void;
  listObjectParticles(): readonly PlacedParticles[];
  forgetObjectTextures(): void;
  receiveRoadStyles(message: RoadStylesMessage): void;
  previewRoads(objects: readonly ObjectView[]): void;
  flyTo(index: number): void;
  setLayers(layers: TerrainSceneLayers): void;
  setGroundOverlay(pixels: Uint8Array | undefined): void;
  readonly overlayGrid: OverlayGrid;
  addPass(pass: TerrainScenePass): () => void;
  readonly canvas: HTMLCanvasElement;
  pickGround(clientX: number, clientY: number): Vec3 | undefined;
  projectToClient(point: Vec3): [number, number] | undefined;
  requestDraw(): void;
  requestFrame(): void;
  setStroking(isStroking: boolean): void;
  isPaused(): boolean;
  closeHelp(): boolean;
  readonly gl: WebGL2RenderingContext | undefined;
  getGroundPoint(x: number, y: number): Vec3;
  getSurfaceHeight(x: number, y: number): number;
  getCentre(): Vec3;
  flyToPoint(point: Vec3): void;
  getPlayableArea(): readonly [number, number, number, number];
  setPointerClaim(claim: ((event: PointerEvent) => boolean) | undefined): void;
  getRay(clientX: number, clientY: number): PickRay | undefined;
  pickModels(clientX: number, clientY: number): number[];
  getObjectShape(index: number): { transform: Float32Array; bounds: PickBounds; scale: number } | undefined;
  getObjectPosition(index: number): Vec3 | undefined;
  previewObjects(indexes: readonly number[]): void;
  frameArea(centre: Vec3, radius: number): void;
  getView(): TerrainView3d;
  setView(view: TerrainView3d): void;
  refreshTerrain(rect: TerrainRect): void;
  setTextureClasses(): void;
  dispose(): void;
}

const CLEAR_COLOR = [0.2478, 0.2717, 0.3133] as const;
export const MARKER_HEIGHT = 30;
const OVERLAY_UNIT = 4;
const BUILD_BUDGET_MS = 12;
const ANISOTROPY = 16;
const MAX_MIRRORS = 4;
const MIRROR_HEIGHT_EPSILON = 0.01;
const RIVER_MIRROR_TOLERANCE = 4;
const MIRROR_CLIP_BIAS = 2;
const MIRROR_VISIBILITY_MARGIN = 512;
const SKY_PLANE_HEIGHT = 600;
const MIRROR_REFRESH_SECONDS = 0.1;
const FOCUS_SETTLE_MS = 300;

const DEFAULT_LIGHTS: MapLight[] = [
  { ambient: [0.35, 0.35, 0.35], color: [0.75, 0.75, 0.7], direction: [0.5, 0.5, -0.7] },
  { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] },
  { ambient: [0, 0, 0], color: [0, 0, 0], direction: [0, 0, -1] },
];

export const getFallbackColour = (name: string): [number, number, number] => {
  let hash = 0;

  for (const char of name.toLowerCase()) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return [0.35 + (hash & 63) / 255, 0.35 + ((hash >> 6) & 63) / 255, 0.3 + ((hash >> 12) & 63) / 255];
};

interface TerrainBatch {
  layer: TerrainLayer;
  textureClass: number | undefined;
  vao: WebGLVertexArrayObject;
  vertexBuffer: WebGLBuffer;
  slices: BatchSlice[];
}

interface UploadedPart {
  layer: TerrainLayer;
  textureClass: number | undefined;
  count: number;
  cells: Uint16Array;
  indices: Uint16Array;
  own?: { vao: WebGLVertexArrayObject; vertexBuffer: WebGLBuffer };
  merged?: { batch: TerrainBatch; slice: BatchSlice };
}

interface TerrainDraw {
  textureClass: number | undefined;
  vao: WebGLVertexArrayObject;
  offset: number;
  count: number;
  indexType: number;
}

const byClass = (a: { textureClass: number | undefined }, b: { textureClass: number | undefined }) =>
  (a.textureClass ?? Number.MAX_SAFE_INTEGER) - (b.textureClass ?? Number.MAX_SAFE_INTEGER);

const getBatchKey = ({ layer, textureClass }: { layer: TerrainLayer; textureClass: number | undefined }) =>
  `${layer}/${textureClass ?? ''}`;

const VERTEX_BYTES = VERTEX_FLOATS * 4;

const MERGE_DELAY_MS = 300;

interface UploadedChunk {
  parts: UploadedPart[];
  box: Box;
}

interface WaterBody {
  index: number;
  vao: WebGLVertexArrayObject;
  count: number;
  box: Box;
  mirror: number | undefined;
}

interface RiverDraw {
  ribbon: RiverRibbon;
  vao: WebGLVertexArrayObject;
  count: number;
  indexType: number;
  box: Box;
  mirror: number | undefined;
  isOverWater: boolean;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  color: WebGLTexture;
  depth: WebGLTexture | WebGLRenderbuffer;
  width: number;
  height: number;
}

export interface TerrainSceneRequests {
  requestModels(templates: string[]): void;
  requestRoads(names: string[]): void;
  requestAssets(names: string[]): void;
}

const NO_REQUESTS: TerrainSceneRequests = { requestModels: () => {}, requestRoads: () => {}, requestAssets: () => {} };

const FLY_TO_DISTANCE = 220;

export const createTerrainScene = (
  container: HTMLElement,
  heights: HeightsView,
  terrain: TerrainView | undefined,
  storedTimeOfDay: number | undefined,
  onStatus: (text: string, statistics?: string) => void,
  requests: TerrainSceneRequests = NO_REQUESTS,
): TerrainScene => {
  const before = new Set(Array.from(container.children));

  try {
    return buildTerrainScene(container, heights, terrain, storedTimeOfDay, onStatus, requests);
  } catch (error) {
    for (const child of Array.from(container.children)) {
      if (before.has(child)) {
        continue;
      }
      if (child instanceof HTMLCanvasElement) {
        child.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      }
      child.remove();
    }
    throw error;
  }
};

const buildTerrainScene = (
  container: HTMLElement,
  heights: HeightsView,
  terrain: TerrainView | undefined,
  storedTimeOfDay: number | undefined,
  onStatus: (text: string, statistics?: string) => void,
  requests: TerrainSceneRequests,
): TerrainScene => {
  const canvas = document.createElement('canvas');

  canvas.className = 'terrain3d';
  canvas.setAttribute('aria-label', l10n.t('The map in 3D; press ? for the controls'));
  container.append(canvas);

  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true });
  const none: TerrainScene = {
    receiveTexture() {},
    preloadTexture() {},
    hasTypeImage: () => false,
    receiveAsset() {},
    receiveWaterSettings() {},
    setWater() {},
    setObjects() {},
    receiveObjectModel() {},
    listObjectParticles: () => [],
    forgetObjectTextures() {},
    receiveRoadStyles() {},
    previewRoads() {},
    flyTo() {},
    setLayers() {},
    setGroundOverlay() {},
    overlayGrid: getOverlayGrid(heights.width, heights.height, heights.border, CELL_SIZE),
    addPass: () => () => {},
    canvas,
    pickGround: () => undefined,
    projectToClient: () => undefined,
    requestDraw: () => {},
    requestFrame: () => {},
    setStroking() {},
    isPaused: () => false,
    closeHelp: () => false,
    gl: undefined,
    getGroundPoint: (x, y) => [x, y, 0],
    getSurfaceHeight: () => 0,
    getCentre: () => [0, 0, 0],
    flyToPoint() {},
    getPlayableArea: () => [0, 0, 0, 0],
    setPointerClaim() {},
    getRay: () => undefined,
    pickModels: () => [],
    getObjectShape: () => undefined,
    getObjectPosition: () => undefined,
    previewObjects() {},
    frameArea() {},
    getView: () => ({ focus: [0, 0, 0], yaw: 0, pitch: 0, distance: 0 }),
    setView() {},
    refreshTerrain() {},
    overrideTexture() {},
    setTextureClasses() {},
    dispose: () => canvas.remove(),
  };

  if (!gl) {
    onStatus(
      l10n.t('WebGL 2 is not available here, so the 3D view cannot draw. VS Code\'s webviews have it when hardware acceleration is on; check "disable-hardware-acceleration" in argv.json.'),
    );
    canvas.remove();
    return none;
  }

  const bottomStack = document.createElement('div');
  const cornerControls = document.createElement('div');
  const modeLine = document.createElement('div');
  const help = document.createElement('div');
  const timeSelect = document.createElement('select');
  const helpButton = document.createElement('button');
  const motionButton = document.createElement('button');
  let isModeLineShown = false;
  const viewMenu = createCheckMenu(l10n.t('View'), l10n.t('What the 3D view draws, each with its key'), () => listViewSwitches(), 'above');

  bottomStack.className = 'terrain3dBottom';
  cornerControls.className = 'terrain3dControls';
  modeLine.className = 'terrain3dModes';
  modeLine.hidden = true;
  help.className = 'terrain3dHelp';
  help.hidden = true;
  helpButton.textContent = '?';
  helpButton.title = l10n.t('The 3D view\'s controls (?)');
  helpButton.setAttribute('aria-label', l10n.t('Show the 3D view\'s controls'));
  timeSelect.title = l10n.t('Time of day (T)');
  timeSelect.setAttribute('aria-label', l10n.t('Time of day'));
  timeSelect.classList.add('terrain3dOverlay');
  viewMenu.element.classList.add('terrain3dOverlay');
  helpButton.classList.add('terrain3dOverlay');
  TIMES_OF_DAY.forEach((name, index) =>
    timeSelect.append(Object.assign(document.createElement('option'), { value: String(index + 1), textContent: name })),
  );
  cornerControls.append(timeSelect, viewMenu.element, motionButton, helpButton);
  bottomStack.append(cornerControls, modeLine);
  const addHelpSection = (title: string, lines: readonly [string, string][]) =>
    help.append(
      Object.assign(document.createElement('strong'), { textContent: title }),
      ...lines.map(([keys, action]) => {
        const line = document.createElement('div');

        line.append(Object.assign(document.createElement('kbd'), { textContent: keys }), ` ${action}`);
        return line;
      }),
    );

  addHelpSection(l10n.t('Edit tools'), TOOL_HELP);
  addHelpSection(l10n.t('Editing aids'), EDIT_AID_HELP);
  addHelpSection(l10n.t('3D controls'), CONTROL_HELP);
  addHelpSection(l10n.t('Panels'), PANEL_HELP);
  container.append(bottomStack, help);

  let isDisposed = false;
  let isLost = false;
  let frame = 0;
  let heightsEditedAt = -Infinity;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let isStroking = false;
  let shadowDrawnAt = -Infinity;
  let mirrorsDrawnAt = -Infinity;
  let strokeTimer: ReturnType<typeof setTimeout> | undefined;
  let building = 0;
  let lastTime: number | undefined;
  let clock = 0;
  const chunks: UploadedChunk[] = [];
  const batches = new Map<string, TerrainBatch>();
  const staleBatches = new Set<string>();
  let mergeTimer: ReturnType<typeof setTimeout> | undefined;
  const classTextures = new Map<number, { color: WebGLTexture; normal: WebGLTexture | undefined }>();
  const classImages = new Map<
    number,
    { tiles: number; color: RgbaImage; colorStem: string; normal: RgbaImage | undefined; normalStem: string }
  >();
  const textureOverrides = new Map<string, RgbaImage>();
  const missing = new Map<number, string>();
  const typeImages = createTerrainTypeImages({
    getClasses: () => classes,
    isDrawn: (textureClass) => classTextures.has(textureClass) || missing.has(textureClass),
    draw: (textureClass, image) => drawClass(textureClass, image),
  });
  const texturedAt: Record<string, number> = {};
  const assets = new Map<string, WebGLTexture>();
  const missingAssets = new Map<string, string>();
  const buffers = new Set<WebGLBuffer>();
  const vaos = new Set<WebGLVertexArrayObject>();
  const vaoBuffers = new Map<WebGLVertexArrayObject, WebGLBuffer[]>();
  const passes: TerrainScenePass[] = [];
  let lastViewProjection: Float32Array | undefined;
  const markers = createMarkerLayer(gl);
  let layers: TerrainSceneLayers = { objects: true, markers: true };
  let water: WaterIni | undefined;
  let waterProblems: string[] = [];
  const materials = new Map<string, WaterMaterial>();
  let timeOfDay = getDefaultTimeOfDay(storedTimeOfDay);
  let look: WaterLook = 'game';
  let isReliefOn = true;
  let isCloudOn = true;
  let isMacroOn = true;
  let isModelsOn = true;
  let isShadowOn = true;
  let isShoreWavesOn = true;
  let isPcaWavesOn = true;
  let shadowMap: { texture: WebGLTexture; framebuffer: WebGLFramebuffer } | undefined;
  let shadowTexels: number[] = [];
  let lastShadow: FrameShadow | undefined;
  const shadowGate = createRedrawGate();
  const mirrorGate = createRedrawGate(MIRROR_REFRESH_SECONDS);
  let casterVersion = 0;
  let sceneVersion = 0;
  let houseColours: HouseColourMode = 'none';
  let objectViews: readonly ObjectView[] = [];
  let hiddenObjects: ReadonlySet<number> | undefined;
  let selectedObject: number | undefined;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let isPaused = !!reducedMotion?.matches;

  const source: TerrainSource = {
    width: heights.width,
    height: heights.height,
    border: heights.border,
    samples: heights.samples,
    verticalScale: terrain?.verticalScale ?? 0.0390625,
    planes: (terrain?.passability?.planes ?? 0) > VISIBLE_PLANE ? terrain?.passability?.flags : undefined,
    textures: terrain?.textures,
  };
  let classes = source.textures?.textureClasses ?? [];
  const extents = listChunkExtents(source.width, source.height);
  const plan = planTerrain(source);
  const builtTerrain = createBuiltTerrain(plan, extents);
  const left = -source.border * CELL_SIZE;
  const bottom = -source.border * CELL_SIZE;
  const right = left + (source.width - 1) * CELL_SIZE;
  const top = bottom + (source.height - 1) * CELL_SIZE;
  const groundHeight = (x: number, y: number) => getGroundHeight(source, x, y);
  const isOnMap = (x: number, y: number) => x >= left && x <= right && y >= bottom && y <= top;
  const [boundaryX, boundaryY] = heights.boundaries[0] ?? [];
  const playable: [number, number, number, number] =
    boundaryX && boundaryY ? [0, 0, boundaryX * CELL_SIZE, boundaryY * CELL_SIZE] : [left, bottom, right, top];
  const mapExtent: [number, number, number, number] = [left, bottom, right - left, top - bottom];

  const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');
  const programs = {
    terrain: createProgram(gl, TERRAIN_VERTEX, TERRAIN_FRAGMENT),
    composite: createProgram(gl, SCREEN_VERTEX, COMPOSITE_FRAGMENT),
    sky: createProgram(gl, SCREEN_VERTEX, SKY_FRAGMENT),
    water: createProgram(gl, WATER_VERTEX, WATER_FRAGMENT),
    river: createProgram(gl, RIVER_VERTEX, RIVER_FRAGMENT),
    shoreWave: createProgram(gl, SHORE_WAVE_VERTEX, SHORE_WAVE_FRAGMENT),
    flat: createProgram(gl, FLAT_VERTEX, FLAT_FRAGMENT),
  };

  Object.values(programs).forEach((program) => bindFrameBlock(gl, program));

  const locate = (program: WebGLProgram, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
  const terrainUniforms = locate(programs.terrain, [
    'uBase', 'uNormalMap', 'uCloud', 'uMacro', 'uTextured', 'uFallback', 'uOverlay', 'uRelief',
    'uCloudLayer', 'uSunFactor', 'uMacroUv', 'uMacroStrength', 'uShadowMap',
    'uGroundOverlay', 'uGroundOverlayUv', 'uGroundOverlayOn',
  ]);
  const compositeUniforms = locate(programs.composite, ['uColor', 'uDepth']);
  const skyUniforms = locate(programs.sky, ['uSky', 'uInverseViewProjection', 'uEye', 'uSkyLayer', 'uTint', 'uPlaneHeight']);
  const waterUniforms = locate(programs.water, [
    'uWater', 'uBump', 'uEnv', 'uWave', 'uReflection', 'uSceneDepth', 'uSceneColor',
  ]);
  const riverUniforms = locate(programs.river, [
    'uRiver', 'uSurface', 'uOpacity', 'uNoise', 'uSparkle', 'uRipple', 'uReflection', 'uSceneDepth', 'uSceneColor',
  ]);
  const shoreWaveUniforms = locate(programs.shoreWave, ['uWaveMotion', 'uWaveHeight', 'uWaveTexture']);
  const flatUniforms = locate(programs.flat, ['uPointSize', 'uColor']);
  const frameBuffer = createFrameBuffer(gl);
  const screenVao = gl.createVertexArray()!;

  const createTexture = (
    width: number,
    height: number,
    levels: readonly Uint8Array[],
    widths: readonly number[] = [width],
    heightsOf: readonly number[] = [height],
  ): WebGLTexture => {
    const texture = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    levels.forEach((pixels, level) =>
      gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA8, widths[level], heightsOf[level], 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
  };
  const setMipFiltering = (levels: number) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.max(levels - 1, 0));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (anisotropic && levels > 1) {
      gl.texParameterf(
        gl.TEXTURE_2D,
        anisotropic.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(ANISOTROPY, gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number),
      );
    }
  };
  const createPixel = (texel: readonly number[]) => {
    const texture = createTexture(1, 1, [Uint8Array.from(texel)]);

    setMipFiltering(1);
    return texture;
  };
  const whiteTexel = createPixel([255, 255, 255, 255]);
  const overlayGrid = getOverlayGrid(source.width, source.height, source.border, CELL_SIZE);
  let groundOverlay: WebGLTexture | undefined;
  const flatNormalTexel = createPixel(FLAT_NORMAL_TEXEL);
  const createShadowTexture = (size: number, layers: number): WebGLTexture => {
    const texture = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, size, size, layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    return texture;
  };
  const noShadowTexture = createShadowTexture(1, 1);
  const bindShadowTexture = (texture: WebGLTexture) => {
    gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  };

  const decodeTexture = (bytes: Uint8Array, path: string | undefined) => {
    const [image] = (/\.dds$/i.test(path ?? '') ? decodeDds(bytes) : decodeTga(bytes)).levels;

    return { width: image.width, height: image.height, pixels: new Uint8Array(image.pixels) };
  };
  const uploadClassTexture = (
    image: { width: number; height: number; pixels: Uint8Array },
    tiles: number,
  ): WebGLTexture => {
    const chain = buildMipChain(image, getClassMipLevels(image.width, image.height, tiles));
    const texture = createTexture(
      image.width,
      image.height,
      chain.map((level) => level.pixels),
      chain.map((level) => level.width),
      chain.map((level) => level.height),
    );

    setMipFiltering(chain.length);
    return texture;
  };
  const uploadNamedTexture = (image: { width: number; height: number; pixels: Uint8Array }): WebGLTexture => {
    const texture = createTexture(image.width, image.height, [image.pixels]);

    gl.generateMipmap(gl.TEXTURE_2D);
    setMipFiltering(1 + Math.floor(Math.log2(Math.max(image.width, image.height))));
    return texture;
  };

  const createBuffer = (target: number, data: BufferSource | number): WebGLBuffer => {
    const buffer = gl.createBuffer()!;

    gl.bindBuffer(target, buffer);
    if (typeof data === 'number') {
      gl.bufferData(target, data, gl.STATIC_DRAW);
    } else {
      gl.bufferData(target, data, gl.STATIC_DRAW);
    }
    buffers.add(buffer);
    return buffer;
  };
  const createVao = (
    vertices: Float32Array<ArrayBuffer> | number,
    sizes: number[],
    indices?: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
  ) => {
    const vao = gl.createVertexArray()!;
    const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;

    gl.bindVertexArray(vao);

    const owned = [createBuffer(gl.ARRAY_BUFFER, vertices)];

    sizes.reduce((offset, size, location) => {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset * 4);
      return offset + size;
    }, 0);
    if (indices) {
      owned.push(createBuffer(gl.ELEMENT_ARRAY_BUFFER, indices));
    }
    gl.bindVertexArray(null);
    vaos.add(vao);
    vaoBuffers.set(vao, owned);
    return vao;
  };
  const deleteVao = (vao: WebGLVertexArrayObject) => {
    for (const buffer of vaoBuffers.get(vao) ?? []) {
      gl.deleteBuffer(buffer);
      buffers.delete(buffer);
    }
    gl.deleteVertexArray(vao);
    vaoBuffers.delete(vao);
    vaos.delete(vao);
  };

  const camera: RtsCameraState = createRtsCamera();

  camera.farReach = Math.hypot(right - left, top - bottom, 2000);
  frameMap(camera, playable, groundHeight);
  keepAboveGround(camera, groundHeight);


  let mirrorHeights: number[] = [];
  const findMirror = (height: number, tolerance: number) => {
    const found = mirrorHeights.findIndex((known) => Math.abs(known - height) <= tolerance);

    if (found >= 0 || tolerance > MIRROR_HEIGHT_EPSILON) {
      return found >= 0 ? found : undefined;
    }
    if (mirrorHeights.length < MAX_MIRRORS) {
      mirrorHeights.push(height);
      return mirrorHeights.length - 1;
    }
    return undefined;
  };
  let waterBodies: WaterBody[] = [];
  let riverDraws: RiverDraw[] = [];
  let riverSkips: string[] = [];
  let shoreWaves: ReturnType<typeof buildShoreWaves> = { areas: [], skips: [] };
  let waveDraws: { area: ShoreWaveArea; vao: WebGLVertexArrayObject; count: number }[] = [];

  const buildWaterDraws = () => {
    mirrorHeights = [];
    waterBodies = [];
    riverDraws = [];
    riverSkips = [];

    (terrain?.water ?? []).forEach((area, index) => {
      const positions: number[] = [];
      const box = emptyBox();

      for (const triangle of triangulatePolygon(area.points)) {
        for (const corner of triangle) {
          const [x, y] = area.points[corner];

          positions.push(x, y, area.height);
          growBox(box, x, y, area.height);
        }
      }
      if (positions.length) {
        waterBodies.push({
          index,
          vao: createVao(new Float32Array(positions), [3]),
          count: positions.length / 3,
          box,
          mirror: findMirror(area.height, MIRROR_HEIGHT_EPSILON),
        });
      }
    });

    for (const river of terrain?.rivers ?? []) {
      const ribbon = buildRiverRibbon(river);

      if (typeof ribbon === 'string') {
        riverSkips.push(`${river.name || l10n.t('river {0}', river.id)}: ${ribbon}`);
        continue;
      }

      const box = emptyBox();

      for (let at = 0; at < ribbon.vertices.length; at += RIVER_VERTEX_FLOATS) {
        growBox(box, ribbon.vertices[at], ribbon.vertices[at + 1], ribbon.vertices[at + 2]);
      }

      const isOverWater = waterBodies.some(
        (body) =>
          Math.abs((terrain?.water[body.index].height ?? 0) - river.height) <= 12 &&
          ribbon.centre[0] >= body.box[0] && ribbon.centre[0] <= body.box[3] &&
          ribbon.centre[1] >= body.box[1] && ribbon.centre[1] <= body.box[4],
      );

      riverDraws.push({
        ribbon,
        vao: createVao(ribbon.vertices, [3, 2, 2, 1], ribbon.indices),
        count: ribbon.indices.length,
        indexType: ribbon.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
        box,
        mirror: ribbon.isLava || isOverWater ? undefined : findMirror(river.height, RIVER_MIRROR_TOLERANCE),
        isOverWater,
      });
    }

    shoreWaves = buildShoreWaves(terrain?.waves ?? [], terrain?.water ?? [], (x, y) =>
      isOnMap(x, y) ? groundHeight(x, y) : undefined,
    );
    waveDraws = shoreWaves.areas.map((area) => ({
      area,
      vao: createVao(area.vertices, [2, 2, 2, 2], area.indices),
      count: area.indices.length,
    }));
  };

  const freeWaterDraws = () => {
    [...waterBodies, ...riverDraws, ...waveDraws].forEach(({ vao }) => deleteVao(vao));
    mirrorTargets.forEach(freeTarget);
    mirrorTargets.length = 0;
  };

  buildWaterDraws();

  const isWaveVisible = (frustum: number[][]) =>
    isShoreWavesOn && waveDraws.some(({ area }) => isBoxVisible(frustum, area.box));

  let sceneTarget: RenderTarget | undefined;
  const mirrorTargets: (RenderTarget | undefined)[] = [];

  const createTarget = (width: number, height: number, hasDepthTexture: boolean): RenderTarget => {
    const framebuffer = gl.createFramebuffer()!;
    const color = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);

    let depth: WebGLTexture | WebGLRenderbuffer;

    if (hasDepthTexture) {
      depth = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    } else {
      depth = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { framebuffer, color, depth, width, height };
  };
  const freeTarget = (target: RenderTarget | undefined) => {
    if (target) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.color);
      if (target.depth instanceof WebGLTexture) {
        gl.deleteTexture(target.depth);
      } else {
        gl.deleteRenderbuffer(target.depth);
      }
    }
  };

  const describeStatus = () => {
    const received = classTextures.size + missing.size;
    const progress = [
      building < extents.length ? l10n.t('Building terrain: {0} of {1} chunks', building, extents.length) : '',
      classes.length && received < classes.length ? l10n.t('Loading textures: {0} of {1}', received, classes.length) : '',
    ];
    const statistics = [
      missing.size
        ? l10n.t('Drawn in flat colour: {0}', [...missing.entries()]
            .map(([index, reason]) => `${classes[index]?.name ?? index} (${reason})`)
            .join('; '))
        : '',
      terrain?.textures ? '' : l10n.t('This map has no readable texture layout; the ground is drawn in a flat colour.'),
      terrain?.lights ? '' : l10n.t('This map has no readable GlobalLighting; it is lit by a neutral stand-in.'),
      missingAssets.size ? l10n.t('Not found: {0}', [...missingAssets.values()].join('; ')) : '',
      waterProblems.length ? waterProblems.join('; ') : '',
      pcaWater.problem,
      riverSkips.length ? l10n.t('Rivers not drawn: {0}', riverSkips.join('; ')) : '',
      shoreWaves.skips.length ? l10n.t('Shore waves not drawn: {0}', shoreWaves.skips.join('; ')) : '',
      roadPass.describe(),
      objectViews.length && layers.objects ? objectPass.describe() : '',
    ];

    onStatus(progress.filter(Boolean).join('\n'), statistics.filter(Boolean).join('\n'));
  };

  const getRig = (): TerrainRig =>
    getTerrainRig(terrain?.lights?.[timeOfDay - 1] ?? DEFAULT_LIGHTS, terrain?.lights ? terrain.overbright : 1);
  const getAsset = (name: string | undefined) => (name ? assets.get(name.toLowerCase()) : undefined);
  const pcaWater = createPcaWaterLayer({ gl, createVao, deleteVao, getAsset, createPixel });
  const buildPcaBodies = () =>
    pcaWater.build(
      waterBodies
        .filter((body) => getBodyMaterial(body.index)?.pca)
        .map((body) => ({ index: body.index, points: terrain!.water[body.index].points, height: terrain!.water[body.index].height })),
      terrain?.waves ?? [],
      (x, y) => (isOnMap(x, y) ? groundHeight(x, y) : undefined),
    );
  const objectPass = createObjectPass({
    gl,
    source,
    requestModels: (templates) => requests.requestModels(templates),
    onChange: () => {
      casterVersion++;
      describeStatus();
      updateMarkers();
      requestDraw();
    },
    getFocus: () => camera.focus,
    getObjectRig: () =>
      getObjectRig(terrain?.objectLights?.[timeOfDay - 1] ?? DEFAULT_LIGHTS, terrain?.objectLights ? terrain.overbright : 1),
    getCloud: () => {
      const texture = getAsset(terrain?.environment?.cloudTexture);

      return {
        texture: texture ?? whiteTexel,
        layer: getCloudLayer(clock, isCloudOn && !!texture) as [number, number, number, number],
      };
    },
    whiteTexel,
  });

  const roadPass = createRoadPass({
    gl,
    source,
    requestRoads: (names) => requests.requestRoads(names),
    requestAssets: (names) => requests.requestAssets(names),
    getAsset,
    onChange: () => {
      describeStatus();
      requestDraw();
    },
    whiteTexel,
  });

  passes.push(roadPass, objectPass);

  const describeModes = () => {
    const stored = getDefaultTimeOfDay(storedTimeOfDay);

    modeLine.textContent = [
      l10n.t('Time of day: {0}{1} [T]', TIMES_OF_DAY[timeOfDay - 1], timeOfDay === stored ? l10n.t(' (the map\'s own)') : l10n.t(' (the map\'s own: {0})', TIMES_OF_DAY[stored - 1])),
      l10n.t('Water: {0} [V]', look === 'game' ? l10n.t('game composite') : l10n.t('mint2 viewer')),
      l10n.t('Shore waves: {0} [B]', isShoreWavesOn ? 'on' : 'off'),
      l10n.t('3D waves: {0} [X]', isPcaWavesOn ? 'on' : 'off'),
      l10n.t('Relief: {0} [N]', isReliefOn ? 'on' : 'off'),
      l10n.t('Clouds: {0} [C]', isCloudOn ? 'on' : 'off'),
      l10n.t('Macro: {0} [Shift+M]', isMacroOn ? 'on' : 'off'),
      l10n.t('Objects: {0} [P]', isModelsOn ? 'models' : 'markers'),
      l10n.t('House colour: {0} [H]', houseColours === 'none' ? l10n.t('none (mint2\'s map view)') : l10n.t('owner\'s player colour')),
      l10n.t('Shadows: {0} [Shift+G]', isShadowOn
          ? l10n.t('on, {0} cascades of {1}², tent edge{2}', SHADOW_CASCADES, SHADOW_MAP_SIZE, shadowTexels.length ? l10n.t(', {0} world units a texel', shadowTexels.map((texel) => texel.toFixed(2)).join(' / ')) : '')
          : 'off'),
      isPaused ? l10n.t('Motion: paused{0}', reducedMotion?.matches ? l10n.t(' (reduced motion)') : '') : '',
    ]
      .filter(Boolean)
      .join('  ·  ');
    modeLine.hidden = !isModeLineShown;
    timeSelect.value = String(timeOfDay);
    motionButton.textContent = isPaused ? l10n.t('Play') : l10n.t('Pause');
    motionButton.title = l10n.t('{0} the map\'s motion: clouds, water, swaying trees and animations', isPaused ? l10n.t('Play') : l10n.t('Pause'));
    motionButton.setAttribute('aria-pressed', String(isPaused));
  };

  const applyModeKey = (key: string) => {
    if (key === 'T') {
      timeOfDay = (timeOfDay % 4) + 1;
    } else if (key === 'V') {
      look = look === 'game' ? 'viewer' : 'game';
    } else if (key === 'B') {
      isShoreWavesOn = !isShoreWavesOn;
    } else if (key === 'X') {
      isPcaWavesOn = !isPcaWavesOn;
    } else if (key === 'N') {
      isReliefOn = !isReliefOn;
    } else if (key === 'C') {
      isCloudOn = !isCloudOn;
    } else if (key === 'M') {
      isMacroOn = !isMacroOn;
    } else if (key === 'P') {
      isModelsOn = !isModelsOn;
      objectPass.setModelsOn(isModelsOn);
    } else if (key === 'G') {
      isShadowOn = !isShadowOn;
      shadowGate.reset();
    } else if (key === 'H') {
      houseColours = houseColours === 'none' ? 'owner' : 'none';
      objectPass.setHouseColours(houseColours);
    }
    describeModes();
    requestDraw();
  };

  const listViewSwitches = (): CheckMenuItem[] => [
    { label: l10n.t('Time of day: {0} (T)', TIMES_OF_DAY[timeOfDay - 1]), onSelect: () => applyModeKey('T') },
    { label: l10n.t('Game water (V)'), isChecked: look === 'game', onSelect: () => applyModeKey('V') },
    { label: l10n.t('Shore waves (B)'), isChecked: isShoreWavesOn, onSelect: () => applyModeKey('B') },
    { label: l10n.t('3D waves (X)'), isChecked: isPcaWavesOn, onSelect: () => applyModeKey('X') },
    { label: l10n.t('Relief (N)'), isChecked: isReliefOn, onSelect: () => applyModeKey('N') },
    { label: l10n.t('Clouds (C)'), isChecked: isCloudOn, onSelect: () => applyModeKey('C') },
    { label: l10n.t('Macro texture (Shift+M)'), isChecked: isMacroOn, onSelect: () => applyModeKey('M') },
    { label: l10n.t('Object models (P)'), isChecked: isModelsOn, onSelect: () => applyModeKey('P') },
    { label: l10n.t('House colours (H)'), isChecked: houseColours === 'owner', onSelect: () => applyModeKey('H') },
    { label: l10n.t('Shadows (Shift+G)'), isChecked: isShadowOn, onSelect: () => applyModeKey('G') },
    {
      label: l10n.t('Mode line'),
      isChecked: isModeLineShown,
      onSelect: () => {
        isModeLineShown = !isModeLineShown;
        describeModes();
      },
    },
  ];

  const showHelp = (isShown: boolean) => {
    help.hidden = !isShown;
    helpButton.setAttribute('aria-expanded', String(isShown));
  };

  const getAspect = () => canvas.width / Math.max(canvas.height, 1);
  let pointerClaim: ((event: PointerEvent) => boolean) | undefined;
  const controls = attachTerrainControls(canvas, {
    camera,
    getRay: (x, y) => getPointerRay(camera, x, y, getAspect()),
    pickGround: (x, y) => pickGround(getPointerRay(camera, x, y, getAspect()), groundHeight, isOnMap),
    onChange: () => requestDraw(),
    frameMap: () => {
      frameMap(camera, playable, groundHeight);
      requestDraw();
    },
    onModeKey: (key) => applyModeKey(key),
    toggleHelp: () => showHelp(!!help.hidden),
    closeHelp: () => showHelp(false),
    claimsPointer: (event) => pointerClaim?.(event) ?? false,
  });

  timeSelect.onchange = () => {
    timeOfDay = getDefaultTimeOfDay(Number(timeSelect.value));
    describeModes();
    requestDraw();
    canvas.focus();
  };
  helpButton.onclick = () => showHelp(!!help.hidden);
  motionButton.onclick = () => {
    isPaused = !isPaused;
    describeModes();
    requestDraw();
  };

  const drawTerrain = (frustum: number[][], seconds: number, isMirror = false) => {
    const cloudTexture = getAsset(terrain?.environment?.cloudTexture);
    const macroTexture = getAsset(terrain?.environment?.macroTexture);
    const visible = chunks.map((chunk) => isBoxVisible(frustum, chunk.box));

    gl.useProgram(programs.terrain);
    gl.uniform1i(terrainUniforms.uBase, 0);
    gl.uniform1i(terrainUniforms.uNormalMap, 1);
    gl.uniform1i(terrainUniforms.uCloud, 2);
    gl.uniform1i(terrainUniforms.uMacro, 3);
    gl.uniform1i(terrainUniforms.uShadowMap, SHADOW_UNIT);
    gl.uniform1i(terrainUniforms.uRelief, isReliefOn ? 1 : 0);
    gl.uniform4fv(terrainUniforms.uCloudLayer, getCloudLayer(seconds, isCloudOn && !!cloudTexture));
    gl.uniform3fv(terrainUniforms.uSunFactor, getSunCloudFactor(terrain?.noCloudFactor, isCloudOn && !!cloudTexture));
    gl.uniform4fv(
      terrainUniforms.uMacroUv,
      getMacroTransform(terrain?.environment?.isMacroTextureStretched ?? false, mapExtent),
    );
    gl.uniform1f(terrainUniforms.uMacroStrength, isMacroOn && macroTexture ? 1 : 0);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, cloudTexture ?? whiteTexel);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, macroTexture ?? whiteTexel);
    gl.uniform1i(terrainUniforms.uGroundOverlay, OVERLAY_UNIT);
    gl.uniform1i(terrainUniforms.uGroundOverlayOn, groundOverlay && !isMirror ? 1 : 0);
    gl.uniform4fv(terrainUniforms.uGroundOverlayUv, getOverlayTransform(overlayGrid));
    gl.activeTexture(gl.TEXTURE0 + OVERLAY_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, groundOverlay ?? whiteTexel);

    let drawCalls = 0;

    for (const layer of [0, 1, 2] as TerrainLayer[]) {
      if (layer === BASE_LAYER) {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
      } else {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.depthFunc(gl.LEQUAL);
      }
      gl.uniform1i(terrainUniforms.uOverlay, layer === BASE_LAYER ? 0 : 1);

      let boundClass: number | undefined | null = null;

      for (const { textureClass, vao, offset, count, indexType } of listLayerDraws(layer, (chunk) => visible[chunk])) {
        if (textureClass !== boundClass) {
          const textures = textureClass === undefined ? undefined : classTextures.get(textureClass);

          boundClass = textureClass;
          gl.uniform1i(terrainUniforms.uTextured, textures ? 1 : 0);
          gl.uniform3fv(
            terrainUniforms.uFallback,
            getFallbackColour(textureClass === undefined ? '' : (classes[textureClass]?.name ?? '')),
          );
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, textures?.color ?? whiteTexel);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, textures?.normal ?? flatNormalTexel);
        }
        gl.bindVertexArray(vao);
        gl.drawElements(gl.TRIANGLES, count, indexType, offset);
        drawCalls++;
      }
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.BLEND);
    return drawCalls;
  };

  const drawFlat = (batch: LineBatch | undefined, mode: number, color: readonly number[], pointSize = 1) => {
    if (!batch?.count) {
      return;
    }
    gl.useProgram(programs.flat);
    gl.uniform1f(flatUniforms.uPointSize, pointSize);
    gl.uniform4fv(flatUniforms.uColor, color);
    gl.bindVertexArray(batch.vao);
    gl.drawArrays(mode, 0, batch.count);
    gl.bindVertexArray(null);
  };

  const fitTarget = (target: RenderTarget | undefined, width: number, height: number, hasDepthTexture: boolean) => {
    if (target && target.width === width && target.height === height) {
      return target;
    }
    freeTarget(target);
    return createTarget(width, height, hasDepthTexture);
  };

  const getBodyMaterial = (index: number) => {
    const fxShader = terrain?.water[index]?.fxShader ?? '';

    return fxShader ? materials.get(fxShader.toLowerCase()) : undefined;
  };
  const getPcaBody = (index: number) => {
    const material = getBodyMaterial(index);

    return isPcaWavesOn && material?.pca && pcaWater.has(index) ? { ...material, pca: material.pca } : undefined;
  };
  const getBodyTextures = (index: number) => {
    const area = terrain?.water[index];
    const material = getBodyMaterial(index);

    return {
      env: getAsset(material?.envTexture ?? area?.skyTexture),
      bump: getAsset(material?.bumpTexture ?? area?.bumpTexture),
      wave: getAsset(material?.waveTexture),
    };
  };
  const getRippleName = () => terrain?.water.find((area) => area.bumpTexture)?.bumpTexture ?? 'WaterRippleBump.tga';

  const isMirrorNeeded = (mirror: number, frustum: number[][]) => {
    const grown = (box: Box): Box => [
      box[0] - MIRROR_VISIBILITY_MARGIN, box[1] - MIRROR_VISIBILITY_MARGIN, box[2] - MIRROR_VISIBILITY_MARGIN,
      box[3] + MIRROR_VISIBILITY_MARGIN, box[4] + MIRROR_VISIBILITY_MARGIN, box[5] + MIRROR_VISIBILITY_MARGIN,
    ];

    return (
      waterBodies.some(
        (body) =>
          body.mirror === mirror &&
          (!!getPcaBody(body.index) ||
            (!!getBodyTextures(body.index).env && (getBodyMaterial(body.index)?.params?.reflectionStrength ?? 0) > 0)) &&
          isBoxVisible(frustum, grown(body.box)),
      ) ||
      (look === 'viewer' &&
        riverDraws.some((river) => river.mirror === mirror && !river.ribbon.isLava && isBoxVisible(frustum, grown(river.box))))
    );
  };

  const drawMirror = (
    mirror: number,
    rig: TerrainRig,
    seconds: number,
    width: number,
    height: number,
    shadow: FrameShadow | undefined,
  ) => {
    const plane = mirrorHeights[mirror];
    const target = (mirrorTargets[mirror] = fitTarget(mirrorTargets[mirror], Math.ceil(width / 2), Math.ceil(height / 2), false));
    const back = getTowardsEye(camera);
    const eye = getEye(camera);
    const mirroredEye: Vec3 = [eye[0], eye[1], 2 * plane - eye[2]];
    const [near, far] = getClipRange(camera);
    const viewProjection = composeViewProjection({
      eye: mirroredEye,
      towardsEye: [back[0], back[1], -back[2]],
      up: [0, 0, -1],
      focalLength: 1 / Math.tan(camera.fovY / 2),
      aspect: width / Math.max(height, 1),
      near,
      far,
    });
    const sceneFrame: SceneFrame = {
      gl,
      viewProjection,
      eye: mirroredEye,
      rig,
      clipPlane: [0, 0, 1, -(plane - MIRROR_CLIP_BIAS)],
      isMirror: true,
      seconds,
      near,
      far,
      width: target.width,
      height: target.height,
      shadow,
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.clearColor(CLEAR_COLOR[0], CLEAR_COLOR[1], CLEAR_COLOR[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    writeFrameBlock(gl, frameBuffer, sceneFrame);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);

    const set = getWaterSkySet(water, WATER_SET_NAMES[timeOfDay - 1]);
    const skyTexture = getAsset(set.texture);

    if (skyTexture) {
      const travel = set.travel * seconds;
      const phase = ((travel / set.repeat) % 1 + 1) % 1;

      gl.useProgram(programs.sky);
      gl.depthFunc(gl.ALWAYS);
      gl.uniform1i(skyUniforms.uSky, 0);
      gl.uniformMatrix4fv(skyUniforms.uInverseViewProjection, false, invertMatrix(viewProjection));
      gl.uniform3fv(skyUniforms.uEye, mirroredEye);
      gl.uniform4fv(skyUniforms.uSkyLayer, [1 / set.repeat, phase, phase, 1]);
      gl.uniform1f(skyUniforms.uTint, set.tint);
      gl.uniform1f(skyUniforms.uPlaneHeight, SKY_PLANE_HEIGHT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, skyTexture);
      gl.bindVertexArray(screenVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthFunc(gl.LESS);
    }
    drawTerrain(getFrustumPlanes(viewProjection), seconds, true);
    passes.forEach((pass) => pass.drawOpaque?.(sceneFrame));
  };

  const measureWorldBox = (): WorldBox => {
    const [low, high] = builtTerrain.getSampleRange() ?? [0, 0];

    return [
      [left, bottom, low * source.verticalScale],
      [right, top, high * source.verticalScale],
    ];
  };
  let worldBox = measureWorldBox();

  const drawShadowMap = (rig: TerrainRig, eye: Vec3, near: number, far: number, aspect: number, seconds: number): FrameShadow | undefined => {
    const cascades = fitShadowCascades(
      rig.lights[0]?.direction ?? [0, 0, 0],
      { eye, target: camera.focus, up: [0, 0, 1], fovY: camera.fovY, near, far },
      aspect,
      worldBox,
    );

    if (!cascades.length) {
      return undefined;
    }
    if (!shadowMap) {
      const framebuffer = gl.createFramebuffer()!;

      shadowMap = { texture: createShadowTexture(SHADOW_MAP_SIZE, SHADOW_CASCADES), framebuffer };
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowMap.framebuffer);
    gl.viewport(0, 0, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    cascades.forEach((cascade, layer) => {
      const frame: SceneFrame = {
        gl,
        viewProjection: cascade.viewProjection,
        eye,
        rig,
        clipPlane: [0, 0, 0, 1],
        isMirror: false,
        seconds,
        near,
        far,
        width: SHADOW_MAP_SIZE,
        height: SHADOW_MAP_SIZE,
      };
      const planes = getFrustumPlanes(cascade.viewProjection);

      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, shadowMap!.texture, 0, layer);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      writeFrameBlock(gl, frameBuffer, frame);
      gl.useProgram(programs.flat);
      const casting = chunks.map((chunk) => isBoxVisible(planes, chunk.box));

      for (const { vao, offset, count, indexType } of listLayerDraws(BASE_LAYER, (chunk) => casting[chunk])) {
        gl.bindVertexArray(vao);
        gl.drawElements(gl.TRIANGLES, count, indexType, offset);
      }
      gl.bindVertexArray(null);
      passes.forEach((pass) => pass.drawShadowCasters?.(frame));
    });
    const texels = cascades.map((cascade) => cascade.texel);

    if (texels.map((texel) => texel.toFixed(2)).join() !== shadowTexels.map((texel) => texel.toFixed(2)).join()) {
      shadowTexels = texels;
      describeModes();
    }
    return {
      cascades: cascades.map((cascade) => cascade.viewProjection),
      biases: cascades.map((cascade) => cascade.bias),
      lightness: SHADOW_LIGHTNESS,
      terrainLightness: TERRAIN_SHADOW_LIGHTNESS,
      blend: SHADOW_CASCADE_BLEND,
    };
  };

  const drawWater = (seconds: number, frustum: number[][]) => {
    const target = sceneTarget!;
    const transparency = {
      ...getDefaultWaterTransparency(),
      ...(water?.transparency ?? {}),
      mapDepth: terrain?.environment?.waterMaxAlphaDepth,
      mapAlpha: terrain?.environment?.deepWaterAlpha,
    };

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.depthFunc(gl.LESS);
    gl.useProgram(programs.water);
    [
      ['uBump', 0], ['uEnv', 1], ['uWave', 2], ['uReflection', 3], ['uSceneDepth', 4], ['uSceneColor', 5],
    ].forEach(([name, unit]) => gl.uniform1i(waterUniforms[name], unit as number));
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, target.depth as WebGLTexture);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, target.color);
    for (const body of waterBodies) {
      if (!isBoxVisible(frustum, body.box) || getPcaBody(body.index)) {
        continue;
      }

      const area = terrain!.water[body.index];
      const material = getBodyMaterial(body.index);
      const textures = getBodyTextures(body.index);
      const mirrorTarget = body.mirror === undefined ? undefined : mirrorTargets[body.mirror];
      const uniforms = getWaterUniforms(
        material?.params ?? getDefaultWaterParams(),
        {
          look,
          hasEnvironment: !!textures.env,
          hasMirror: !!mirrorTarget,
          additive: area.additiveBlend,
          isFromMaterial: !!material?.diffuse,
          color: material?.diffuse ?? WATER_TINT,
          transparency,
        },
        seconds,
      );
      const isAdditive = area.additiveBlend && !material?.diffuse;

      gl.blendFunc(isAdditive ? gl.ONE : gl.SRC_ALPHA, isAdditive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform4fv(waterUniforms.uWater, WATER_UNIFORM_ROWS.flatMap((row) => uniforms[row]));
      [textures.bump, textures.env, textures.wave, mirrorTarget?.color].forEach((texture, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture ?? whiteTexel);
      });
      gl.bindVertexArray(body.vao);
      gl.drawArrays(gl.TRIANGLES, 0, body.count);
    }

    for (const body of waterBodies) {
      const material = getPcaBody(body.index);
      const box = material && pcaWater.getBox(body.index, material.pca);

      if (material && box && isBoxVisible(frustum, box)) {
        pcaWater.draw(
          body.index,
          {
            material,
            mirror: body.mirror === undefined ? undefined : mirrorTargets[body.mirror]?.color,
            alpha: material.diffuse?.[3] ?? 1,
            seconds,
          },
          true,
        );
      }
    }

    if (isShoreWavesOn) {
      gl.useProgram(programs.shoreWave);
      gl.uniform1i(shoreWaveUniforms.uWaveTexture, 0);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const { area, vao, count } of waveDraws) {
        const texture = getAsset(area.wave.waveTexture);

        if (!texture || !isBoxVisible(frustum, area.box) || (area.wave.pcaWave === 1 && getPcaBody(area.bodyIndex))) {
          continue;
        }
        gl.uniform4fv(shoreWaveUniforms.uWaveMotion, getShoreWaveUniforms(area.motion, seconds));
        gl.uniform1f(shoreWaveUniforms.uWaveHeight, area.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.bindVertexArray(vao);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      }
    }

    gl.useProgram(programs.river);
    [
      ['uSurface', 0], ['uOpacity', 1], ['uNoise', 2], ['uSparkle', 3], ['uRipple', 4], ['uReflection', 5],
      ['uSceneDepth', 6], ['uSceneColor', 7],
    ].forEach(([name, unit]) => gl.uniform1i(riverUniforms[name], unit as number));
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, target.depth as WebGLTexture);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, target.color);

    const ripple = getAsset(getRippleName());
    const rig = getRig();
    const waterDiffuse = getWaterSkySet(water, WATER_SET_NAMES[timeOfDay - 1]).diffuse;

    for (const river of riverDraws) {
      if (!isBoxVisible(frustum, river.box)) {
        continue;
      }

      const { ribbon } = river;
      const mirrorTarget = river.mirror === undefined ? undefined : mirrorTargets[river.mirror];
      const uniforms = getRiverUniforms(
        ribbon,
        {
          look,
          hasRippleTexture: !!ripple,
          hasMirror: !!mirrorTarget,
          refracts: !river.isOverWater,
          color: getRiverColor(ribbon, rig, waterDiffuse),
        },
        seconds,
      );

      gl.blendFunc(ribbon.river.additiveBlend ? gl.ONE : gl.SRC_ALPHA, ribbon.river.additiveBlend ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform4fv(riverUniforms.uRiver, RIVER_UNIFORM_ROWS.flatMap((row) => uniforms[row]));
      [
        getAsset(ribbon.river.riverTexture),
        getAsset(ribbon.river.alphaEdgeTexture),
        getAsset(ribbon.river.noiseTexture),
        getAsset(ribbon.river.sparkleTexture),
        ripple,
        mirrorTarget?.color,
      ].forEach((texture, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture ?? whiteTexel);
      });
      gl.bindVertexArray(river.vao);
      gl.drawElements(gl.TRIANGLES, river.count, river.indexType, 0);
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  };

  const stats = {
    drawCalls: 0,
    chunksDrawn: 0,
    mirrors: 0,
    frameMs: 0,
    frames: 0,
    shadowDraws: 0,
    mirrorDraws: 0,
    ambient: 'still' as AmbientMotion,
    isPaused,
  };

  (window as unknown as { __terrain3d?: unknown }).__terrain3d = {
    stats,
    camera,
    objects: objectPass.stats,
    get roads() {
      return roadPass.stats;
    },
    get shoreWaves() {
      return { areas: waveDraws.length, waves: waveDraws.reduce((sum, { area }) => sum + area.count, 0) };
    },
    get water() {
      return { bodies: waterBodies.length, rivers: riverDraws.length, riverSkips, waveSkips: shoreWaves.skips };
    },
    pcaWater: pcaWater.stats,
    texturedAt,
  };

  const draw = (now: number) => {
    frame = 0;
    if (isDisposed || isLost) {
      return;
    }

    const started = performance.now();
    const dt = lastTime === undefined ? 0 : Math.min((now - lastTime) / 1000, 0.1);

    lastTime = now;

    if (!isPaused) {
      clock += dt;
    }

    const isHolding = controls.update(dt);
    const isMoving = updateCamera(camera, dt);
    const sinceEdit = performance.now() - heightsEditedAt;
    const isEditingGround = sinceEdit < FOCUS_SETTLE_MS;
    const isEasing = keepAboveGround(camera, groundHeight, isEditingGround ? 0 : dt);

    if (isEditingGround && !settleTimer) {
      settleTimer = setTimeout(() => {
        settleTimer = undefined;
        scheduleFrame();
      }, FOCUS_SETTLE_MS - sinceEdit);
    }

    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(container.clientWidth * ratio));
    const height = Math.max(1, Math.round(container.clientHeight * ratio));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    camera.fovY = getTacticalFovY(width, height) ?? camera.fovY;

    const rig = getRig();
    const viewProjection = getViewProjection(camera, width / height);
    const movingPasses = passes.filter((pass) => !!pass.update?.(clock));
    const isPassMoving = movingPasses.length > 0;

    if (movingPasses.some((pass) => pass.drawShadowCasters)) {
      casterVersion++;
    }
    stats.frames++;

    lastViewProjection = viewProjection;
    const frustum = getFrustumPlanes(viewProjection);
    const [near, far] = getClipRange(camera);
    const eye = getEye(camera);
    const seconds = clock;

    bindShadowTexture(noShadowTexture);

    const shadowKey = [rig.lights[0]?.direction, eye, camera.focus, camera.fovY, near, far, width / height, building, casterVersion].join('|');

    const { shadowInterval } = planClockRedraw({ isPaused, isSceneMoving: false, ambient: getAmbientMotion() });

    const shadowWait = getStrokeWait(isStroking, shadowDrawnAt, started, STROKE_SHADOW_MS);

    if (isShadowOn && !shadowWait && shadowGate.isDue(shadowKey, seconds, shadowInterval)) {
      lastShadow = drawShadowMap(rig, eye, near, far, width / height, seconds);
      shadowDrawnAt = started;
      stats.shadowDraws++;
    }

    const shadow = isShadowOn ? lastShadow : undefined;

    if (shadow) {
      bindShadowTexture(shadowMap!.texture);
    }

    const mirrorKey = [viewProjection.join(), timeOfDay, look, width, height, sceneVersion, isPassMoving, building, isShadowOn].join('|');
    const mirrorWait = getStrokeWait(isStroking, mirrorsDrawnAt, started, STROKE_MIRROR_MS);
    const isMirrorDue = !mirrorWait && mirrorGate.isDue(mirrorKey, seconds);

    if ((shadowWait || mirrorWait) && !strokeTimer) {
      strokeTimer = setTimeout(() => {
        strokeTimer = undefined;
        scheduleFrame();
      }, Math.max(shadowWait, mirrorWait));
    }
    stats.mirrors = 0;
    mirrorHeights.forEach((_, mirror) => {
      if (isMirrorNeeded(mirror, frustum)) {
        if (isMirrorDue || !mirrorTargets[mirror]) {
          drawMirror(mirror, rig, seconds, width, height, shadow);
          mirrorsDrawnAt = started;
          stats.mirrorDraws++;
        }
        stats.mirrors++;
      } else {
        freeTarget(mirrorTargets[mirror]);
        mirrorTargets[mirror] = undefined;
      }
    });

    sceneTarget = fitTarget(sceneTarget, width, height, true);

    const sceneFrame: SceneFrame = {
      gl,
      viewProjection,
      eye,
      rig,
      clipPlane: [0, 0, 0, 1],
      isMirror: false,
      seconds,
      near,
      far,
      width,
      height,
      shadow,
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.clearColor(CLEAR_COLOR[0], CLEAR_COLOR[1], CLEAR_COLOR[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    writeFrameBlock(gl, frameBuffer, sceneFrame);
    stats.drawCalls = drawTerrain(frustum, seconds);
    stats.chunksDrawn = chunks.filter((chunk) => isBoxVisible(frustum, chunk.box)).length;
    passes.forEach((pass) => pass.drawOpaque?.(sceneFrame));

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.depthFunc(gl.ALWAYS);
    gl.useProgram(programs.composite);
    gl.uniform1i(compositeUniforms.uColor, 0);
    gl.uniform1i(compositeUniforms.uDepth, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTarget.color);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sceneTarget.depth as WebGLTexture);
    gl.bindVertexArray(screenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthFunc(gl.LESS);
    if (layers.water !== false) {
      drawWater(seconds, frustum);
    }
    passes.forEach((pass) => pass.drawTransparent?.(sceneFrame));

    for (const { spec, lines, points } of markers.groups) {
      if (spec.layer === 'selected' || layers[spec.layer]) {
        drawFlat(lines, gl.LINES, spec.color);
        drawFlat(points, gl.POINTS, spec.color, spec.pointSize);
      }
    }
    stats.frameMs = performance.now() - started;

    stats.ambient = getAmbientMotion();
    stats.isPaused = isPaused;

    const { keepsDrawing } = planClockRedraw({
      isPaused,
      isSceneMoving:
        waterBodies.some((body) => isBoxVisible(frustum, body.box)) ||
        riverDraws.some((river) => isBoxVisible(frustum, river.box)) ||
        isWaveVisible(frustum) ||
        (isCloudOn && !!getAsset(terrain?.environment?.cloudTexture)) ||
        stats.mirrors > 0,
      ambient: stats.ambient,
    });

    if (isHolding || isMoving || isEasing || keepsDrawing || isPassMoving) {
      scheduleFrame();
    } else {
      lastTime = undefined;
    }
  };

  function getAmbientMotion(): AmbientMotion {
    const motions = passes.map((pass) => pass.getAmbientMotion?.() ?? 'still');

    return motions.includes('casters') ? 'casters' : motions.includes('surface') ? 'surface' : 'still';
  }

  function scheduleFrame() {
    if (!frame && !isDisposed) {
      frame = requestAnimationFrame(draw);
    }
  }

  function requestDraw() {
    sceneVersion++;
    scheduleFrame();
  }

  const measureChunkBox = ({ x0, y0, x1, y1 }: ChunkExtent): Box => {
    const box = emptyBox();

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        growBox(
          box,
          Math.fround((x - source.border) * CELL_SIZE),
          Math.fround((y - source.border) * CELL_SIZE),
          Math.fround((source.samples[y * source.width + x] ?? 0) * source.verticalScale),
        );
      }
    }
    return box;
  };

  const uploadChunk = (extent: ChunkExtent, layers = ALL_LAYERS, kept: readonly UploadedPart[] = []): UploadedChunk => {
    const built = buildTerrainChunk(plan, extent, layers).map((part): UploadedPart => {
      const vao = createVao(part.vertices, [3, 3, 2, 1], part.indices);
      const [vertexBuffer] = vaoBuffers.get(vao)!;

      staleBatches.add(getBatchKey(part));
      return {
        layer: part.layer,
        textureClass: part.textureClass,
        count: part.indices.length,
        cells: part.cells,
        indices: part.indices,
        own: { vao, vertexBuffer },
      };
    });
    const parts = [...kept.filter((part) => !(layers & (1 << part.layer))), ...built].sort((a, b) => a.layer - b.layer || byClass(a, b));

    return { parts, box: measureChunkBox(extent) };
  };

  const rewriteChunkRows = (index: number, y0: number, y1: number) => {
    const extent = extents[index];
    const chunk = chunks[index];

    for (const part of chunk.parts) {
      const rewrite = rewritePartRows(plan, extent, part, y0, y1);

      if (!rewrite) {
        continue;
      }
      part.indices.set(rewrite.indices, rewrite.firstQuad * 6);
      if (part.own) {
        gl.bindBuffer(gl.ARRAY_BUFFER, part.own.vertexBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, rewrite.firstQuad * 4 * VERTEX_BYTES, rewrite.vertices);
        gl.bindVertexArray(part.own.vao);
        gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, rewrite.firstQuad * 6 * 2, rewrite.indices);
      } else if (part.merged) {
        const { batch, slice } = part.merged;

        gl.bindBuffer(gl.ARRAY_BUFFER, batch.vertexBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, (slice.vertexBase + rewrite.firstQuad * 4) * VERTEX_BYTES, rewrite.vertices);
        gl.bindVertexArray(batch.vao);
        gl.bufferSubData(
          gl.ELEMENT_ARRAY_BUFFER,
          (slice.firstIndex + rewrite.firstQuad * 6) * 4,
          Uint32Array.from(rewrite.indices, (index) => index + slice.vertexBase),
        );
      }
      gl.bindVertexArray(null);
    }
    chunk.box = measureChunkBox(extent);
  };

  const releasePart = (part: UploadedPart) => {
    if (part.own) {
      deleteVao(part.own.vao);
    } else if (part.merged) {
      const { slices } = part.merged.batch;

      slices.splice(slices.indexOf(part.merged.slice), 1);
    }
    staleBatches.add(getBatchKey(part));
  };

  const mergeStaleBatches = () => {
    const members = new Map<string, { chunk: number; part: UploadedPart }[]>([...staleBatches].map((key) => [key, []]));

    chunks.forEach(({ parts }, chunk) =>
      parts.forEach((part) => members.get(getBatchKey(part))?.push({ chunk, part })),
    );
    staleBatches.clear();
    for (const [key, parts] of members) {
      const previous = batches.get(key);

      batches.delete(key);
      if (parts.length) {
        const layout = layOutBatch(
          parts.map(({ chunk, part }) => ({ chunk, indices: part.indices, vertexCount: part.cells.length * 4 })),
        );
        const vao = createVao(layout.vertexCount * VERTEX_BYTES, [3, 3, 2, 1], layout.indices);
        const [vertexBuffer] = vaoBuffers.get(vao)!;
        const batch: TerrainBatch = { layer: parts[0].part.layer, textureClass: parts[0].part.textureClass, vao, vertexBuffer, slices: layout.slices };

        gl.bindBuffer(gl.COPY_WRITE_BUFFER, vertexBuffer);
        parts.forEach(({ part }, at) => {
          const slice = layout.slices[at];
          const [source, from] = part.own
            ? [part.own.vertexBuffer, 0]
            : [part.merged!.batch.vertexBuffer, part.merged!.slice.vertexBase * VERTEX_BYTES];

          gl.bindBuffer(gl.COPY_READ_BUFFER, source);
          gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, from, slice.vertexBase * VERTEX_BYTES, part.cells.length * 4 * VERTEX_BYTES);
        });
        for (const [at, { part }] of parts.entries()) {
          if (part.own) {
            deleteVao(part.own.vao);
            part.own = undefined;
          }
          part.merged = { batch, slice: layout.slices[at] };
        }
        batches.set(key, batch);
      }
      if (previous) {
        deleteVao(previous.vao);
      }
    }
    gl.bindBuffer(gl.COPY_READ_BUFFER, null);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  };

  const scheduleMerge = () => {
    clearTimeout(mergeTimer);
    mergeTimer = setTimeout(() => {
      mergeTimer = undefined;
      if (isDisposed || isLost || building < extents.length) {
        return;
      }
      if (isStroking) {
        scheduleMerge();
        return;
      }
      mergeStaleBatches();
      requestDraw();
    }, MERGE_DELAY_MS);
  };

  const listLayerDraws = (layer: TerrainLayer, isDrawn: (chunk: number) => boolean): TerrainDraw[] => {
    const draws: TerrainDraw[] = [];

    for (const batch of batches.values()) {
      if (batch.layer !== layer) {
        continue;
      }
      for (const [firstIndex, count] of listBatchRanges(batch.slices, isDrawn)) {
        draws.push({ textureClass: batch.textureClass, vao: batch.vao, offset: firstIndex * 4, count, indexType: gl.UNSIGNED_INT });
      }
    }
    chunks.forEach(({ parts }, chunk) => {
      if (!isDrawn(chunk)) {
        return;
      }
      for (const part of parts) {
        if (part.layer === layer && part.own) {
          draws.push({ textureClass: part.textureClass, vao: part.own.vao, offset: 0, count: part.count, indexType: gl.UNSIGNED_SHORT });
        }
      }
    });
    return draws.sort(byClass);
  };

  const buildSome = () => {
    if (isDisposed || isLost) {
      return;
    }

    const started = performance.now();

    while (building < extents.length && performance.now() - started < BUILD_BUDGET_MS) {
      chunks.push(uploadChunk(extents[building]));
      building++;
    }
    if (building === extents.length) {
      mergeStaleBatches();
    }
    describeStatus();
    requestDraw();
    if (building < extents.length) {
      setTimeout(buildSome, 0);
    }
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    isLost = true;
    onStatus(l10n.t('The 3D view lost its WebGL context. Switch to 2D and back to 3D to build it again.'));
  };
  const onMotionChange = () => {
    isPaused = !!reducedMotion?.matches;
    describeModes();
    requestDraw();
  };
  const resize = new ResizeObserver(() => requestDraw());

  canvas.addEventListener('webglcontextlost', onContextLost);
  reducedMotion?.addEventListener?.('change', onMotionChange);
  resize.observe(container);
  describeStatus();
  describeModes();
  setTimeout(buildSome, 0);

  function updateMarkers() {
    if (isDisposed || isLost) {
      return;
    }

    const asModels = objectViews.map((_, index) => (objectPass.isDrawnAsModel(index) ? '1' : '0')).join('');

    markers.update(`${selectedObject ?? ''}|${asModels}`, () => {
      const specs: MarkerSpec[] = [];

      for (const [waypoints, color] of [[false, [1, 0.6, 0.2, 1]]] as const) {
        const stems: number[] = [];
        const tops: number[] = [];

        objectViews.forEach((object, index) => {
          if (waypoints ? !isWaypoint(object) || hiddenObjects?.has(index) : !isMarked(index)) {
            return;
          }

          const [x, y] = objectPass.getPosition(index) ?? [object.x, object.y];
          const ground = groundHeight(x, y) + object.z;

          stems.push(x, y, ground, x, y, ground + MARKER_HEIGHT);
          tops.push(x, y, ground + MARKER_HEIGHT);
        });
        specs.push({ layer: 'markers', color, pointSize: 5, lines: stems, points: tops });
      }

      const chosen = selectedObject === undefined ? undefined : objectViews[selectedObject];

      if (chosen && !isWaypoint(chosen) && !objectPass.isDrawnAsModel(selectedObject!)) {
        const [x, y] = objectPass.getPosition(selectedObject!) ?? [chosen.x, chosen.y];

        specs.push({
          layer: 'selected',
          color: [1, 1, 1, 1],
          pointSize: 9,
          lines: [],
          points: [x, y, groundHeight(x, y) + chosen.z + MARKER_HEIGHT],
        });
      }
      return specs;
    });
  }

  function isMarked(index: number) {
    const object = objectViews[index];

    return !!object && !isWaypoint(object) && !objectPass.isDrawnAsModel(index) && !hiddenObjects?.has(index) && (object.flags & ROAD_POINT_FLAGS) === 0;
  }

  function isOnMarker(index: number) {
    const object = objectViews[index];

    return isMarked(index) || (index === selectedObject && !!object && !isWaypoint(object) && !objectPass.isDrawnAsModel(index));
  }

  function getClientRay(clientX: number, clientY: number): PickRay {
    const box = canvas.getBoundingClientRect();

    return getPointerRay(camera, (clientX - box.left) / Math.max(box.width, 1), (clientY - box.top) / Math.max(box.height, 1), getAspect());
  }

  const uploadClass = (textureClass: number) => {
    const images = classImages.get(textureClass);
    const old = classTextures.get(textureClass);

    if (!images) {
      return;
    }
    if (old) {
      gl.deleteTexture(old.color);
      if (old.normal) {
        gl.deleteTexture(old.normal);
      }
    }
    const colorOverride = textureOverrides.get(images.colorStem);
    const color = colorOverride ? { ...colorOverride, pixels: colorOverride.pixels.map((value, at) => (at % 4 === 3 ? 255 : value)) } : images.color;
    const normal = textureOverrides.get(images.normalStem) ?? images.normal;

    classTextures.set(textureClass, {
      color: uploadClassTexture(color, images.tiles),
      normal: normal && uploadClassTexture(normal, images.tiles),
    });
  };
  const drawClass = (textureClass: number, image: TerrainTypeImage) => {
    if ('missing' in image) {
      missing.set(textureClass, image.missing);
      return;
    }
    missing.delete(textureClass);
    classImages.set(textureClass, { tiles: classes[textureClass]?.width ?? 0, ...image });
    uploadClass(textureClass);
    texturedAt[classes[textureClass]?.name ?? ''] ??= Date.now();
  };
  const tryDecode = (bytes: Uint8Array, path: string | undefined, onFailure: (reason: string) => void) => {
    try {
      return decodeTexture(bytes, path);
    } catch (error) {
      onFailure(`${path}: ${describeError(error)}`);
      return undefined;
    }
  };

  return {
    receiveTexture(message) {
      if (isDisposed || isLost || message.textureClass >= classes.length) {
        return;
      }
      if (message.isReplacing) {
        missing.delete(message.textureClass);
      } else if (classTextures.has(message.textureClass) || missing.has(message.textureClass)) {
        return;
      }
      typeImages.receiveClassTexture(message);
      describeStatus();
      requestDraw();
    },
    preloadTexture(message) {
      if (isDisposed || isLost) {
        return;
      }
      if (typeImages.preload(message)) {
        describeStatus();
        requestDraw();
      }
    },
    hasTypeImage: (name) => typeImages.has(name),
    receiveAsset(message) {
      if (isDisposed || isLost || assets.has(message.name) || missingAssets.has(message.name)) {
        return;
      }

      const image = message.bytes
        ? tryDecode(new Uint8Array(message.bytes), message.path, (reason) => missingAssets.set(message.name, reason))
        : undefined;

      if (!message.bytes) {
        missingAssets.set(message.name, message.missing ?? message.name);
      }
      if (image) {
        assets.set(message.name, uploadNamedTexture(image));
      }
      describeStatus();
      requestDraw();
    },
    receiveWaterSettings(message) {
      if (isDisposed || isLost) {
        return;
      }
      water = {
        sets: new Map(message.sets.map((set) => [set.name.toUpperCase(), set])),
        transparency: { ...getDefaultWaterTransparency(), ...(message.transparency ?? {}) },
      };
      materials.clear();
      message.materials.forEach(({ fxShader, material }) => materials.set(fxShader.toLowerCase(), material));
      buildPcaBodies();
      waterProblems = message.problems;
      describeStatus();
      requestDraw();
    },
    setWater(isPreview = false) {
      if (isDisposed || isLost) {
        return;
      }
      freeWaterDraws();
      buildWaterDraws();
      pcaWater.clear();
      if (!isPreview) {
        buildPcaBodies();
      }
      describeStatus();
      requestDraw();
    },
    setObjects(objects, selected, owners, hidden) {
      if (isDisposed || isLost) {
        return;
      }
      objectViews = objects;
      selectedObject = selected;
      hiddenObjects = hidden;
      markers.invalidate();
      objectPass.setObjects(objects, selected, owners, hidden);
      roadPass.setObjects(objects);
      updateMarkers();
      describeStatus();
      requestDraw();
    },
    receiveObjectModel(message) {
      if (!isDisposed && !isLost) {
        objectPass.receiveModel(message);
      }
    },
    forgetObjectTextures() {
      objectPass.forgetTextures();
    },
    listObjectParticles: () => (layers.objects ? objectPass.listParticles() : []),
    receiveRoadStyles(message) {
      if (!isDisposed && !isLost) {
        roadPass.receiveStyles(message);
      }
    },
    previewRoads(objects) {
      if (!isDisposed && !isLost) {
        roadPass.setObjects(objects);
        requestDraw();
      }
    },
    flyTo(index) {
      const position = objectPass.getPosition(index);

      if (position) {
        camera.zoomTarget = Math.min(Math.max(FLY_TO_DISTANCE, camera.minDistance), camera.maxDistance);
        snapZoom(camera);
        jumpTo(camera, position);
        requestDraw();
      }
    },
    overlayGrid,
    setGroundOverlay(pixels) {
      if (isDisposed || isLost) {
        return;
      }
      if (!pixels) {
        if (groundOverlay) {
          gl.deleteTexture(groundOverlay);
        }
        groundOverlay = undefined;
        scheduleFrame();
        return;
      }
      if (!groundOverlay) {
        groundOverlay = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, groundOverlay);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, overlayGrid.columns, overlayGrid.rows);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      gl.bindTexture(gl.TEXTURE_2D, groundOverlay);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, overlayGrid.columns, overlayGrid.rows, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      scheduleFrame();
    },
    setLayers(next) {
      layers = next;
      objectPass.setShown(next.objects);
      roadPass.setShown(next.objects && next.roads !== false);
      requestDraw();
    },
    canvas,
    pickGround(clientX, clientY) {
      const box = canvas.getBoundingClientRect();
      const x = (clientX - box.left) / Math.max(box.width, 1);
      const y = (clientY - box.top) / Math.max(box.height, 1);

      return pickGround(getPointerRay(camera, x, y, getAspect()), groundHeight, isOnMap);
    },
    projectToClient(point) {
      const m = lastViewProjection;

      if (!m) {
        return undefined;
      }

      const [x, y, z] = point;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];

      if (w <= 0.001) {
        return undefined;
      }

      const box = canvas.getBoundingClientRect();
      const clipX = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
      const clipY = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;

      return [box.left + ((clipX + 1) / 2) * box.width, box.top + ((1 - clipY) / 2) * box.height];
    },
    requestDraw,
    requestFrame: scheduleFrame,
    setStroking(next) {
      if (next === isStroking) {
        return;
      }
      isStroking = next;
      if (!next) {
        requestDraw();
      }
    },
    isPaused: () => isPaused,
    closeHelp() {
      const wasShown = !help.hidden;

      showHelp(false);
      return wasShown;
    },
    gl,
    getGroundPoint: (x, y) => [x, y, groundHeight(x, y)],
    getSurfaceHeight: (x, y) => getSurfaceHeight(source, x, y, plan.layout),
    getCentre() {
      const x = (playable[0] + playable[2]) / 2;
      const y = (playable[1] + playable[3]) / 2;

      return [x, y, groundHeight(x, y)];
    },
    flyToPoint(point) {
      camera.zoomTarget = Math.min(Math.max(FLY_TO_DISTANCE, camera.minDistance), camera.maxDistance);
      snapZoom(camera);
      jumpTo(camera, point);
      requestDraw();
    },
    getPlayableArea: () => playable,
    setPointerClaim(claim) {
      pointerClaim = claim;
    },
    getRay: getClientRay,
    pickModels: (clientX, clientY) => (layers.objects ? pickBoxes(getClientRay(clientX, clientY), objectPass.listPickBoxes()) : []),
    getObjectShape: (index) => objectPass.getShape(index),
    getObjectPosition: (index) => objectPass.getPosition(index),
    previewObjects(indexes) {
      if (isDisposed || isLost) {
        return;
      }
      objectPass.preview(indexes);
      markers.invalidate();
      updateMarkers();
      requestDraw();
    },
    frameArea(centre, radius) {
      camera.zoomTarget = Math.min(Math.max(FLY_TO_DISTANCE, radius * 2.5, camera.minDistance), camera.maxDistance);
      snapZoom(camera);
      jumpTo(camera, centre);
      requestDraw();
    },
    getView: () => ({ focus: [...camera.focus], yaw: camera.yaw, pitch: camera.pitch, distance: camera.zoomTarget }),
    setView(view) {
      camera.zoomTarget = Math.min(Math.max(view.distance, camera.minDistance), camera.maxDistance);
      snapZoom(camera);
      camera.yaw = view.yaw;
      setPitch(camera, view.pitch);
      jumpTo(camera, view.focus);
      keepAboveGround(camera, groundHeight);
      requestDraw();
    },
    overrideTexture(stem, image) {
      if (image) {
        textureOverrides.set(stem, image);
      } else {
        textureOverrides.delete(stem);
      }
      if (isDisposed || isLost) {
        return;
      }
      classImages.forEach((images, textureClass) => {
        if (images.colorStem === stem || images.normalStem === stem) {
          uploadClass(textureClass);
        }
      });
      overrideTexture(gl as unknown as WebGLRenderingContext, stem, image);
      requestDraw();
    },
    setTextureClasses() {
      classes = source.textures?.textureClasses ?? [];
      Object.assign(plan, planTerrain(source));
      for (const textureClass of [...classTextures.keys(), ...missing.keys()]) {
        if (textureClass >= classes.length) {
          const textures = classTextures.get(textureClass);

          if (textures && !isLost) {
            gl.deleteTexture(textures.color);
            if (textures.normal) {
              gl.deleteTexture(textures.normal);
            }
          }
          classTextures.delete(textureClass);
          classImages.delete(textureClass);
          missing.delete(textureClass);
        }
      }
      if (typeImages.drawWaiting()) {
        requestDraw();
      }
      describeStatus();
    },
    refreshTerrain(rect) {
      if (isDisposed || isLost) {
        return;
      }

      plan.cliffClass = getMapCliffClass(plan.layout, source.textures?.cliffRecords ?? []);

      const { heights: heightChange, textures: textureChange, layers } = builtTerrain.compare(rect);

      for (let index = 0; index < building; index++) {
        const { x0, y0, x1, y1 } = extents[index];
        const isRetextured = !!textureChange && textureChange.x0 < x1 && textureChange.x1 >= x0 && textureChange.y0 < y1 && textureChange.y1 >= y0;
        const isMoved = !!heightChange && heightChange.x0 - 2 < x1 && heightChange.x1 + 1 >= x0 && heightChange.y0 - 2 < y1 && heightChange.y1 + 1 >= y0;

        if (isRetextured) {
          const rebuilt = isMoved ? ALL_LAYERS : layers;
          const kept = chunks[index].parts;

          kept.filter((part) => rebuilt & (1 << part.layer)).forEach(releasePart);
          chunks[index] = uploadChunk(extents[index], rebuilt, kept);
          scheduleMerge();
        } else if (isMoved) {
          rewriteChunkRows(index, heightChange.y0 - 2, heightChange.y1 + 1);
        }
      }
      if (!heightChange) {
        requestDraw();
        return;
      }
      worldBox = measureWorldBox();
      heightsEditedAt = performance.now();

      const low = [heightChange.x0 - 1, heightChange.y0 - 1];
      const high = [heightChange.x1 + 1, heightChange.y1 + 1];

      const margin = 2 * CELL_SIZE;
      const minX = (low[0] - source.border) * CELL_SIZE - margin;
      const minY = (low[1] - source.border) * CELL_SIZE - margin;
      const maxX = (high[0] - source.border) * CELL_SIZE + margin;
      const maxY = (high[1] - source.border) * CELL_SIZE + margin;
      const moved = objectViews.flatMap((object, index) =>
        object.x >= minX && object.x <= maxX && object.y >= minY && object.y <= maxY ? [index] : [],
      );

      if (moved.length) {
        objectPass.preview(moved, true);
        if (moved.some(isOnMarker)) {
          markers.invalidate();
          updateMarkers();
        }
      }
      roadPass.refreshGround([minX, minY, maxX, maxY]);
      casterVersion++;
      requestDraw();
    },
    addPass(pass) {
      passes.push(pass);
      requestDraw();
      return () => {
        const at = passes.indexOf(pass);

        if (at >= 0) {
          passes.splice(at, 1);
          if (!isLost) {
            pass.dispose?.(gl);
          }
          requestDraw();
        }
      };
    },
    dispose() {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      resize.disconnect();
      controls.dispose();
      reducedMotion?.removeEventListener?.('change', onMotionChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      if (frame) {
        cancelAnimationFrame(frame);
      }
      clearTimeout(settleTimer);
      clearTimeout(strokeTimer);
      clearTimeout(mergeTimer);
      if (!isLost) {
        passes.forEach((pass) => pass.dispose?.(gl));
        markers.dispose();
        if (groundOverlay) {
          gl.deleteTexture(groundOverlay);
        }
        vaos.forEach((vao) => gl.deleteVertexArray(vao));
        gl.deleteVertexArray(screenVao);
        buffers.forEach((buffer) => gl.deleteBuffer(buffer));
        gl.deleteBuffer(frameBuffer);
        classTextures.forEach(({ color, normal }) => {
          gl.deleteTexture(color);
          if (normal) {
            gl.deleteTexture(normal);
          }
        });
        assets.forEach((texture) => gl.deleteTexture(texture));
        gl.deleteTexture(whiteTexel);
        gl.deleteTexture(noShadowTexture);
        if (shadowMap) {
          gl.deleteTexture(shadowMap.texture);
          gl.deleteFramebuffer(shadowMap.framebuffer);
        }
        gl.deleteTexture(flatNormalTexel);
        freeTarget(sceneTarget);
        mirrorTargets.forEach(freeTarget);
        Object.values(programs).forEach((program) => gl.deleteProgram(program));
        pcaWater.dispose();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      delete (window as unknown as { __terrain3d?: unknown }).__terrain3d;
      canvas.remove();
      bottomStack.remove();
      help.remove();
    },
  };
};
