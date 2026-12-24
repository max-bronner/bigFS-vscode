import type { StaticModel } from '../../formats/w3d/bakeStaticModel';
import { isSurfaceAnimated } from '../../formats/w3d/isSurfaceAnimated';
import type { SceneTexture } from '../../formats/w3d/w3dSceneDraws';
import { createSceneReceiver } from '../../formats/w3d/w3dSceneTransfer';
import {
  OBJECT_BUDGET,
  admitModel,
  describeObjectCounts,
  getModelReach,
  groupByTemplate,
  layOutInstances,
  listVisibleSpans,
  orderByDistance,
  type InstanceLayout,
  type InstanceRun,
  type PlacementKind,
  type TemplateGroup,
} from '../../game/terrain/objectBatches';
import {
  GENERALS_BREEZE,
  BONE_FLOATS,
  MAX_POSED_BONES,
  createIdleRig,
  getIdleFrame,
  getIdleReach,
  getSurfaceUvTransforms,
  getSwayOffsets,
  getSwayType,
  writeBonePalette,
  type IdleRig,
} from '../../game/terrain/ambientMotion';
import { getPrototypeScale, placeObject, type ObjectPlacement } from '../../game/terrain/objectPlacement';
import type { PickBounds, PickBox } from '../../game/terrain/objectPick';
import { getCasterCulling } from '../../game/terrain/shadowCascades';
import type { TerrainSource } from '../../game/terrain/terrainChunk';
import { getPartLighting, type ObjectRig, type Vec3 } from '../../game/terrain/terrainLighting';
import { applyBlend } from '../shared/applyBlend';
import { orderDraws } from '../shared/orderDraws';
import { getDistance } from '../../core/rigidTransform';
import { countNewBytes, fitTextures } from '../../game/terrain/shrinkTextures';
import { releaseTextures, uploadTextures } from '../shared/uploadTextures';
import { getFrustumPlanes, isBoxVisible } from './frustum';
import { getOwnerColour, isWaypoint } from './mapModel';
import { OBJECT_ATTRIBUTES, OBJECT_FRAGMENT, OBJECT_SHADOW_FRAGMENT, OBJECT_VERTEX } from './objectShaders';
import type { DictEntryView, IdlePlayback, ObjectModelMessage, ObjectView, ParticleOrigin } from './protocol';
import { SHADOW_UNIT, bindFrameBlock, type AmbientMotion, type SceneFrame, type TerrainScenePass } from './terrainFrame';
import { createDrawStateCache, type DrawStateCache } from './drawStateCache';
import { createProgram } from './terrainShaders';
import { createUniformCache, type UniformCache } from './uniformCache';
import { l10n } from '../../core/l10n';

export type HouseColourMode = 'none' | 'owner';

export interface ObjectPassHost {
  gl: WebGL2RenderingContext;
  source: TerrainSource;
  requestModels(templates: string[]): void;
  onChange(): void;
  getFocus(): Vec3;
  getObjectRig(): ObjectRig;
  getCloud(): { texture: WebGLTexture; layer: [number, number, number, number] };
  whiteTexel: WebGLTexture;
}

export interface MapOwners {
  sides: readonly (readonly DictEntryView[])[];
  teams: readonly (readonly DictEntryView[])[];
}

const NOTHING_HIDDEN: ReadonlySet<number> = new Set();

export interface ObjectPass extends TerrainScenePass {
  setObjects(objects: readonly ObjectView[], selected: number | undefined, owners: MapOwners, hidden?: ReadonlySet<number>): void;
  receiveModel(message: ObjectModelMessage): void;
  forgetTextures(): void;
  isDrawnAsModel(index: number): boolean;
  getPosition(index: number): Vec3 | undefined;
  getShape(index: number): { transform: Float32Array; bounds: PickBounds; scale: number } | undefined;
  listPickBoxes(): PickBox[];
  listParticles(): readonly PlacedParticles[];
  preview(indexes: readonly number[], isQuiet?: boolean): void;
  setShown(isShown: boolean): void;
  setModelsOn(isOn: boolean): void;
  setHouseColours(mode: HouseColourMode): void;
  describe(): string;
  readonly stats: ObjectStats;
}

export interface PlacedParticles {
  index: number;
  system: string;
  origin: Vec3;
  turn: number;
}

export interface ObjectStats {
  templates: number;
  instances: number;
  modelTriangles: number;
  drawnTriangles: number;
  drawCalls: number;
  loadMs: number;
  swaying: number;
  scrolling: number;
  animated: number;
}

const BATCH = 8;
const ALPHA_CUTOFF = 96 / 255;
const MISSING_TEXTURE = [1, 0, 1, 1];
const UNSCALED = [1, 1, 1];
const NO_TEXTURE = [1, 1, 1, 1];
const INSTANCE_FLOATS = 22;
const HIGHLIGHT = 0.45;
const SWAY_REACH = 1.15;

export const isDrawnOverWater = (surface: Pick<StaticModel['meshes'][number]['draws'][number]['surface'], 'blend' | 'depthWrite'>): boolean =>
  surface.blend !== 'opaque' && !surface.depthWrite;

interface GpuDraw {
  vao: WebGLVertexArrayObject;
  count: number;
  indexType: number;
  surface: StaticModel['meshes'][number]['draws'][number]['surface'];
  texture?: WebGLTexture;
  detail?: WebGLTexture;
  houseMask?: WebGLTexture;
  normalMap?: WebGLTexture;
  textured: boolean;
  hasNormals: boolean;
}

interface GpuModel {
  draws: GpuDraw[];
  underWater: GpuDraw[];
  overWater: GpuDraw[];
  textures: WebGLTexture[];
  buffers: WebGLBuffer[];
  instances: WebGLBuffer;
  layout: InstanceLayout;
  slots: Map<number, number>;
  isPreviewed: boolean;
  scrolls: boolean;
  idle?: { rig: IdleRig; playback: IdlePlayback; palette: Float32Array; frame?: number };
  reach: number;
  triangles: number;
}

interface TemplateState {
  group: TemplateGroup;
  status: 'waiting' | 'asked' | 'model' | 'marker';
  reason?: string;
  isOverBudget?: boolean;
  anchor?: [number, number];
  sways?: boolean;
  model?: StaticModel;
  gpu?: GpuModel;
  particles?: ParticleOrigin[];
}

const UNIFORMS = [
  'uTexture', 'uDetail', 'uHouseMask', 'uNormalMap', 'uCloud', 'uCloudLayer', 'uObjectLightDirections',
  'uObjectLightColors', 'uObjectAmbient', 'uHasTexture', 'uUntextured', 'uHasDetail', 'uDetailColor', 'uDetailAlpha',
  'uHasHouseMask', 'uHasNormalMap', 'uHasNormals', 'uAlphaCutoff', 'uMaterialAlpha', 'uWritesOpaque',
  'uMaterialAmbient', 'uMaterialDiffuse', 'uMaterialEmissive', 'uUnlit', 'uModulate2x', 'uAmbientFromVertex',
  'uDiffuseFromVertex', 'uVertexIsLit', 'uVertexMultiplies', 'uVertexScale', 'uVertexAlphaScale', 'uHighlight',
  'uShadowMap', 'uLightGain', 'uSwayOffsets', 'uUvLinear', 'uUvOffset', 'uDetailUvLinear', 'uDetailUvOffset', 'uPosed',
  'uBoneRows',
] as const;

const isSamePlacing = (
  before: readonly number[],
  after: readonly number[],
  beforeObjects: readonly ObjectView[],
  afterObjects: readonly ObjectView[],
): boolean => {
  if (before.length !== after.length) {
    return false;
  }
  for (let at = 0; at < after.length; at++) {
    const a = beforeObjects[before[at]];
    const b = afterObjects[after[at]];

    if (
      before[at] !== after[at] ||
      !a ||
      !b ||
      (a !== b &&
        (a.x !== b.x ||
          a.y !== b.y ||
          a.z !== b.z ||
          a.angle !== b.angle ||
          a.flags !== b.flags ||
          a.properties.length !== b.properties.length ||
          a.properties.some((entry, index) => entry.key !== b.properties[index].key || entry.value.value !== b.properties[index].value.value)))
    ) {
      return false;
    }
  }
  return true;
};

interface HeldPose {
  palette?: Float32Array;
  frame?: number;
  slots: number;
}

export const createObjectPass = (host: ObjectPassHost): ObjectPass => {
  const { gl } = host;
  const program = createProgram(gl, OBJECT_VERTEX, OBJECT_FRAGMENT);
  const casterProgram = createProgram(gl, OBJECT_VERTEX, OBJECT_SHADOW_FRAGMENT);

  bindFrameBlock(gl, program);
  bindFrameBlock(gl, casterProgram);

  const uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Record<
    (typeof UNIFORMS)[number],
    WebGLUniformLocation | null
  >;
  const casterUniforms = {
    texture: gl.getUniformLocation(casterProgram, 'uTexture'),
    hasTexture: gl.getUniformLocation(casterProgram, 'uHasTexture'),
    cutoff: gl.getUniformLocation(casterProgram, 'uAlphaCutoff'),
    swayOffsets: gl.getUniformLocation(casterProgram, 'uSwayOffsets'),
    uvLinear: gl.getUniformLocation(casterProgram, 'uUvLinear'),
    uvOffset: gl.getUniformLocation(casterProgram, 'uUvOffset'),
    posed: gl.getUniformLocation(casterProgram, 'uPosed'),
    bones: gl.getUniformLocation(casterProgram, 'uBoneRows'),
  };
  const set = createUniformCache(gl);
  const setCaster = createUniformCache(gl);
  const heldPose: HeldPose = { slots: 0 };
  const heldCasterPose: HeldPose = { slots: 0 };
  const pointedFrom = new WeakMap<WebGLVertexArrayObject, number>();
  const receiver = createSceneReceiver();
  const templates = new Map<string, TemplateState>();
  const stats: ObjectStats = {
    templates: 0,
    instances: 0,
    modelTriangles: 0,
    drawnTriangles: 0,
    drawCalls: 0,
    loadMs: 0,
    swaying: 0,
    scrolling: 0,
    animated: 0,
  };
  let objects: readonly ObjectView[] = [];
  let owners: MapOwners = { sides: [], teams: [] };
  let hidden: ReadonlySet<number> = NOTHING_HIDDEN;
  let kinds: PlacementKind[] = [];
  let selected: number | undefined;
  let isShown = true;
  let isModelsOn = true;
  let houseColours: HouseColourMode = 'none';
  let placements: (ObjectPlacement | undefined)[] = [];
  let firstAsked: number | undefined;
  let isDisposed = false;
  let ambient: AmbientMotion = 'still';
  let swaySeconds: number | undefined;
  let swayOffsets = getSwayOffsets(GENERALS_BREEZE, 0);
  let spansView: Float32Array | undefined;
  const visibleRuns = new Map<GpuModel, InstanceRun[]>();
  let listedParticles: PlacedParticles[] | undefined;

  const getSway = (seconds: number) => {
    if (seconds !== swaySeconds) {
      swaySeconds = seconds;
      swayOffsets = getSwayOffsets(GENERALS_BREEZE, seconds);
    }
    return swayOffsets;
  };

  const unanchored = (index: number): Vec3 => {
    const object = objects[index];

    return [object?.x ?? 0, object?.y ?? 0, object?.z ?? 0];
  };
  const positionOf = (index: number): Vec3 => placements[index]?.position ?? unanchored(index);

  const askNext = () => {
    if (isDisposed || [...templates.values()].some((state) => state.status === 'asked')) {
      return;
    }

    const waiting = [...templates.values()].filter((state) => state.status === 'waiting').map((state) => state.group);

    if (!waiting.length) {
      return;
    }

    const next = orderByDistance(waiting, unanchored, host.getFocus()).slice(0, BATCH);

    firstAsked ??= performance.now();
    next.forEach((group) => {
      templates.get(group.key)!.status = 'asked';
    });
    host.requestModels(next.map((group) => group.name));
  };

  const getHouseColour = (index: number): [number, number, number, number] => {
    const colour = houseColours === 'owner' ? getOwnerColour(objects[index], owners.sides, owners.teams) : undefined;

    return colour ? [...colour, 1] : [0, 0, 0, 0];
  };

  const writeInstances = (state: TemplateState) => {
    const gpu = state.gpu;

    if (!gpu) {
      return;
    }

    let scale = 1;

    for (const index of state.group.placements) {
      placements[index] = placeObject(host.source, objects[index], state.anchor);
      scale = Math.max(scale, Math.hypot(placements[index]!.transform[0], placements[index]!.transform[1], placements[index]!.transform[2]));
    }
    gpu.layout = layOutInstances(state.group.placements, positionOf, gpu.reach * scale * (state.sways ? SWAY_REACH : 1));
    gpu.slots = new Map(gpu.layout.order.map((index, at) => [index, at]));
    gpu.isPreviewed = false;

    const data = new Float32Array(gpu.layout.order.length * INSTANCE_FLOATS);

    gpu.layout.order.forEach((index, at) => writeInstance(state, index, data, at * INSTANCE_FLOATS));
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.instances);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };

  const writeInstance = (state: TemplateState, index: number, data: Float32Array, offset: number) => {
    const { transform } = placements[index]!;

    data.set(transform, offset);
    data.set(getHouseColour(index), offset + 16);
    data.set([state.sways ? getSwayType(transform[12], transform[13]) : 0, transform[14]], offset + 20);
  };

  const createBuffer = (target: number, data: ArrayBufferView, buffers: WebGLBuffer[]) => {
    const buffer = gl.createBuffer()!;

    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data as ArrayBufferView<ArrayBuffer>, gl.STATIC_DRAW);
    buffers.push(buffer);
    return buffer;
  };

  const pointInstances = (buffer: WebGLBuffer, start: number) => {
    const stride = INSTANCE_FLOATS * 4;

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let column = 0; column < 4; column++) {
      gl.vertexAttribPointer(OBJECT_ATTRIBUTES.transform + column, 4, gl.FLOAT, false, stride, start * stride + column * 16);
    }
    gl.vertexAttribPointer(OBJECT_ATTRIBUTES.houseColour, 4, gl.FLOAT, false, stride, start * stride + 64);
    gl.vertexAttribPointer(OBJECT_ATTRIBUTES.sway, 2, gl.FLOAT, false, stride, start * stride + 80);
  };

  const uploadModel = (model: StaticModel, rig: IdleRig | undefined): GpuModel => {
    const buffers: WebGLBuffer[] = [];
    const textures = uploadTextures(gl as unknown as WebGLRenderingContext, model, () => host.onChange());
    const instances = gl.createBuffer()!;
    const shared = new Map<ArrayBufferView, WebGLBuffer>();
    const arrayBuffer = (data: Float32Array | Uint8Array) => {
      let buffer = shared.get(data);

      if (!buffer) {
        buffer = createBuffer(gl.ARRAY_BUFFER, data, buffers);
        shared.set(data, buffer);
      }
      return buffer;
    };
    const draws: GpuDraw[] = [];

    for (const mesh of model.meshes) {
      const vertexCount = mesh.positions.length / 3;
      const boneSlots = rig && mesh.bones?.length === vertexCount ? Float32Array.from(mesh.bones, (bone) => rig.slots[bone] ?? 0) : undefined;

      for (const draw of mesh.draws) {
        const vao = gl.createVertexArray()!;
        let max = 0;

        draw.indices.forEach((index) => {
          max = Math.max(max, index);
        });
        if (max >= vertexCount || !draw.indices.length) {
          continue;
        }
        gl.bindVertexArray(vao);

        const attribute = (location: number, data: Float32Array | Uint8Array | undefined, size: number) => {
          if (!data || data.length < vertexCount * size) {
            gl.disableVertexAttribArray(location);
            return;
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, arrayBuffer(data));
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, size, data instanceof Uint8Array ? gl.UNSIGNED_BYTE : gl.FLOAT, data instanceof Uint8Array, 0, 0);
        };

        attribute(OBJECT_ATTRIBUTES.position, mesh.positions, 3);
        attribute(OBJECT_ATTRIBUTES.normal, mesh.normals, 3);
        attribute(OBJECT_ATTRIBUTES.uv, draw.uvs, 2);
        attribute(OBJECT_ATTRIBUTES.detailUv, draw.detailUvs ?? draw.uvs, 2);
        attribute(OBJECT_ATTRIBUTES.color, draw.colors, 4);
        attribute(OBJECT_ATTRIBUTES.bone, boneSlots, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, instances);
        for (let column = 0; column < 6; column++) {
          gl.enableVertexAttribArray(OBJECT_ATTRIBUTES.transform + column);
          gl.vertexAttribDivisor(OBJECT_ATTRIBUTES.transform + column, 1);
        }
        pointInstances(instances, 0);
        pointedFrom.set(vao, 0);

        const indices = max < 65536 ? Uint16Array.from(draw.indices) : draw.indices;

        createBuffer(gl.ELEMENT_ARRAY_BUFFER, indices, buffers);
        gl.bindVertexArray(null);
        draws.push({
          vao,
          count: indices.length,
          indexType: indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
          surface: draw.surface,
          texture: draw.texture === undefined ? undefined : textures[draw.texture],
          detail: draw.detailTexture === undefined ? undefined : textures[draw.detailTexture],
          houseMask: draw.houseMask === undefined ? undefined : textures[draw.houseMask],
          normalMap: draw.normalMap === undefined ? undefined : textures[draw.normalMap],
          textured: draw.textured,
          hasNormals: !!mesh.normals && mesh.normals.length >= vertexCount * 3,
        });
      }
    }
    return {
      draws,
      underWater: draws.filter((draw) => !isDrawnOverWater(draw.surface)),
      overWater: draws.filter((draw) => isDrawnOverWater(draw.surface)),
      textures,
      buffers,
      instances,
      layout: { order: [], runs: [] },
      slots: new Map(),
      isPreviewed: false,
      scrolls: draws.some((draw) => isSurfaceAnimated(draw.surface)),
      reach: rig ? Math.max(getModelReach(model.bounds), getIdleReach(rig, model.bounds)) : getModelReach(model.bounds),
      triangles: model.triangles,
    };
  };

  const freeModel = (gpu: GpuModel | undefined) => {
    if (!gpu || gl.isContextLost()) {
      return;
    }
    gpu.draws.forEach((draw) => gl.deleteVertexArray(draw.vao));
    gpu.buffers.forEach((buffer) => gl.deleteBuffer(buffer));
    gl.deleteBuffer(gpu.instances);
    releaseTextures(gl as unknown as WebGLRenderingContext, gpu.textures);
  };

  const listHeldImages = () => new Set([...templates.values()].flatMap((state) => (state.gpu ? state.model!.textures : [])));

  const getSpent = (held: ReadonlySet<SceneTexture>) => {
    const loaded = [...templates.values()].filter((state) => state.gpu);

    return {
      templates: loaded.length,
      triangles: loaded.reduce((sum, state) => sum + state.gpu!.triangles, 0),
      textureBytes: [...held].reduce((sum, image) => sum + image.pixels.byteLength, 0),
    };
  };

  const releaseUnplaced = () => {
    for (const [key, state] of templates) {
      if (!state.group.placements.length && (state.status === 'model' || state.status === 'marker')) {
        freeModel(state.gpu);
        templates.delete(key);
      }
    }
  };

  const fitModel = (model: StaticModel): { model: StaticModel } | { refusal: string } => {
    const tryFit = () => {
      const held = listHeldImages();
      const spent = getSpent(held);
      const textures = fitTextures(model.textures, OBJECT_BUDGET.textureBytes - spent.textureBytes, held);
      const newTextureBytes = countNewBytes(textures ?? model.textures, held);

      return { textures, refusal: admitModel(spent, { triangles: model.triangles, newTextureBytes }, OBJECT_BUDGET) };
    };
    let { textures, refusal } = tryFit();

    if (refusal || textures?.some((image, at) => image !== model.textures[at])) {
      releaseUnplaced();
      ({ textures, refusal } = tryFit());
    }
    return refusal ? { refusal } : { model: textures ? { ...model, textures } : model };
  };

  const updateStats = () => {
    const loaded = [...templates.values()].filter((state) => state.gpu);

    stats.templates = loaded.length;
    stats.instances = loaded.reduce((sum, state) => sum + state.group.placements.length, 0);
    stats.modelTriangles = loaded.reduce((sum, state) => sum + state.gpu!.triangles, 0);
    stats.swaying = loaded.filter((state) => state.sways).length;
    stats.scrolling = loaded.filter((state) => state.gpu!.scrolls).length;
    stats.animated = loaded.filter((state) => state.gpu!.idle).length;
  };

  const applySurfaceUniforms = (draw: GpuDraw, rig: ObjectRig, seconds: number, drawState: DrawStateCache) => {
    const { surface } = draw;
    const { vertexColour } = surface;
    const lighting = getPartLighting(surface, rig);
    const [uv, detailUv] = getSurfaceUvTransforms(surface, seconds);

    drawState.depthFunc(gl.NEVER + surface.depthCompare);
    drawState.cullBackFaces(!surface.twoSided);
    set.setVec(uniforms.uUvLinear, uv.linear);
    set.setVec(uniforms.uUvOffset, uv.offset);
    set.setVec(uniforms.uDetailUvLinear, detailUv.linear);
    set.setVec(uniforms.uDetailUvOffset, detailUv.offset);
    set.setVec(uniforms.uMaterialAmbient, surface.ambient);
    set.setVec(uniforms.uMaterialDiffuse, surface.diffuse);
    set.setVec(uniforms.uMaterialEmissive, surface.emissive);
    set.setInt(uniforms.uUnlit, surface.unlit ? 1 : 0);
    set.setInt(uniforms.uModulate2x, lighting.modulate2x ? 1 : 0);
    set.setFloat(uniforms.uLightGain, lighting.gain);
    set.setInt(uniforms.uAmbientFromVertex, vertexColour?.ambient ? 1 : 0);
    set.setInt(uniforms.uDiffuseFromVertex, vertexColour?.diffuse ? 1 : 0);
    set.setInt(uniforms.uVertexIsLit, vertexColour?.replacesLighting ? 1 : 0);
    set.setInt(uniforms.uVertexMultiplies, vertexColour?.multipliesResult ? 1 : 0);
    set.setVec(uniforms.uVertexScale, vertexColour?.scale ?? UNSCALED);
    set.setFloat(uniforms.uVertexAlphaScale, vertexColour?.alphaScale ?? 1);
    set.setInt(uniforms.uDetailColor, surface.detailColor);
    set.setInt(uniforms.uDetailAlpha, surface.detailAlpha);
    set.setFloat(uniforms.uAlphaCutoff, surface.alphaTest ? ALPHA_CUTOFF : -1);
    set.setFloat(uniforms.uMaterialAlpha, surface.blend === 'alpha' && !vertexColour?.diffuse ? surface.opacity : 1);
    set.setInt(uniforms.uWritesOpaque, surface.blend === 'opaque' ? 1 : 0);
    set.setInt(uniforms.uHasNormals, draw.hasNormals ? 1 : 0);
    set.setInt(uniforms.uHasTexture, draw.texture ? 1 : 0);
    set.setVec(uniforms.uUntextured, draw.textured ? MISSING_TEXTURE : NO_TEXTURE);

    const houseMask = houseColours === 'owner' ? draw.houseMask : undefined;
    const detail = draw.houseMask ? undefined : draw.detail;

    set.setInt(uniforms.uHasDetail, detail ? 1 : 0);
    set.setInt(uniforms.uHasHouseMask, houseMask ? 1 : 0);
    set.setInt(uniforms.uHasNormalMap, draw.normalMap && draw.hasNormals ? 1 : 0);
    drawState.bindTexture(0, draw.texture ?? host.whiteTexel);
    drawState.bindTexture(1, detail ?? host.whiteTexel);
    drawState.bindTexture(2, houseMask ?? host.whiteTexel);
    drawState.bindTexture(3, draw.normalMap ?? host.whiteTexel);
  };

  const applyPose = (
    gpu: GpuModel,
    seconds: number,
    setter: UniformCache,
    held: HeldPose,
    posed: WebGLUniformLocation | null,
    bones: WebGLUniformLocation | null,
  ) => {
    const { idle } = gpu;

    setter.setInt(posed, idle ? 1 : 0);
    if (!idle) {
      return;
    }

    const { playback, rig } = idle;
    const frame = getIdleFrame(playback.mode, rig.animation.frameCount, rig.animation.frameRate, playback.start, seconds);

    if (frame !== idle.frame) {
      idle.frame = frame;
      writeBonePalette(rig, frame, idle.palette);
    }
    if (held.palette === idle.palette && held.frame === frame) {
      return;
    }

    const slots = rig.bones.length + 1;

    gl.uniform4fv(bones, idle.palette, 0, Math.min(Math.max(slots, held.slots) * BONE_FLOATS, idle.palette.length));
    Object.assign(held, { palette: idle.palette, frame, slots });
  };

  const drawSpans = (gpu: GpuModel, draw: GpuDraw, spans: readonly [number, number][], counts: boolean) => {
    gl.bindVertexArray(draw.vao);
    for (const [start, count] of spans) {
      if (pointedFrom.get(draw.vao) !== start) {
        pointInstances(gpu.instances, start);
        pointedFrom.set(draw.vao, start);
      }
      gl.drawElementsInstanced(gl.TRIANGLES, draw.count, draw.indexType, 0, count);
      if (counts) {
        stats.drawCalls++;
        stats.drawnTriangles += (draw.count / 3) * count;
      }
    }
  };

  const listLoaded = () => [...templates.values()].filter((state) => state.gpu && state.gpu.layout.order.length);

  const drawModels = (frame: SceneFrame, part: 'underWater' | 'overWater' | 'all') => {
    const isMain = !frame.isMirror;

    if (!isShown || !isModelsOn) {
      return;
    }

    if (frame.viewProjection !== spansView) {
      spansView = frame.viewProjection;
      visibleRuns.clear();
    }

    const planes = getFrustumPlanes(frame.viewProjection);
    const queued: {
      gpu: GpuModel;
      draw: GpuDraw;
      spans: [number, number][];
      blend: GpuDraw['surface']['blend'];
      sortLevel: number;
      distance: number;
    }[] = [];

    for (const state of listLoaded()) {
      const gpu = state.gpu!;
      const draws = part === 'all' ? gpu.draws : part === 'overWater' ? gpu.overWater : gpu.underWater;
      let runs = draws.length ? visibleRuns.get(gpu) : [];

      if (!runs) {
        runs = gpu.layout.runs.filter(({ box }) => gpu.isPreviewed || isBoxVisible(planes, box));
        visibleRuns.set(gpu, runs);
      }

      if (runs.length) {
        const spans = listVisibleSpans(runs, () => true);

        for (const draw of draws) {
          const { blend, sortLevel } = draw.surface;

          if (blend === 'opaque' || sortLevel > 0) {
            queued.push({ gpu, draw, spans, blend, sortLevel, distance: 0 });
            continue;
          }
          for (const { start, count, box } of runs) {
            const centre: [number, number, number] = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2];

            queued.push({ gpu, draw, spans: [[start, count]], blend, sortLevel, distance: getDistance(frame.eye, centre) });
          }
        }
        if (isMain && (state.sways || gpu.idle)) {
          ambient = 'casters';
        } else if (isMain && gpu.scrolls && ambient === 'still') {
          ambient = 'surface';
        }
      }
    }

    const chosen = selected === undefined || part === 'overWater' ? undefined : templates.get(objects[selected]?.template.toLowerCase() ?? '');
    const at = chosen?.gpu ? chosen.gpu.layout.order.indexOf(selected!) : -1;
    const isChosenDrawn = !!chosen?.gpu && at >= 0 && pass.isDrawnAsModel(selected!);

    if (!queued.length && !isChosenDrawn) {
      return;
    }

    const rig = host.getObjectRig();
    const cloud = host.getCloud();
    const drawState = createDrawStateCache(gl);

    gl.useProgram(program);
    set.setInt(uniforms.uTexture, 0);
    set.setInt(uniforms.uDetail, 1);
    set.setInt(uniforms.uHouseMask, 2);
    set.setInt(uniforms.uNormalMap, 3);
    set.setInt(uniforms.uCloud, 4);
    set.setInt(uniforms.uShadowMap, SHADOW_UNIT);
    set.setVec(uniforms.uCloudLayer, cloud.layer);
    drawState.bindTexture(4, cloud.texture);
    gl.uniform3fv(uniforms.uObjectLightDirections, rig.lights.flatMap((light) => light.direction));
    gl.uniform3fv(uniforms.uObjectLightColors, rig.lights.flatMap((light) => light.color));
    set.setVec(uniforms.uObjectAmbient, rig.ambient);
    set.setFloat(uniforms.uHighlight, 0);
    gl.uniform3fv(uniforms.uSwayOffsets, getSway(frame.seconds));
    gl.vertexAttrib2f(OBJECT_ATTRIBUTES.uv, 0, 0);
    gl.vertexAttrib2f(OBJECT_ATTRIBUTES.detailUv, 0, 0);
    gl.vertexAttrib4f(OBJECT_ATTRIBUTES.color, 1, 1, 1, 1);
    gl.vertexAttrib3f(OBJECT_ATTRIBUTES.normal, 0, 0, 0);

    let posedAs: GpuModel | undefined;

    for (const { gpu, draw, spans, blend } of orderDraws(queued)) {
      if (gpu !== posedAs) {
        posedAs = gpu;
        applyPose(gpu, frame.seconds, set, heldPose, uniforms.uPosed, uniforms.uBoneRows);
      }
      drawState.blend(blend, blend === 'opaque' || (draw.surface.blend !== 'opaque' && draw.surface.depthWrite));
      applySurfaceUniforms(draw, rig, frame.seconds, drawState);
      drawSpans(gpu, draw, spans, isMain);
    }

    if (chosen?.gpu && isChosenDrawn) {
      set.setFloat(uniforms.uHighlight, HIGHLIGHT);
      drawState.blend('opaque', false);
      applyPose(chosen.gpu, frame.seconds, set, heldPose, uniforms.uPosed, uniforms.uBoneRows);
      for (const draw of chosen.gpu.draws) {
        applySurfaceUniforms(draw, rig, frame.seconds, drawState);
        drawState.depthFunc(gl.LEQUAL);
        drawSpans(chosen.gpu, draw, [[at, 1]], false);
      }
      set.setFloat(uniforms.uHighlight, 0);
    }
    gl.activeTexture(gl.TEXTURE3);
    gl.bindVertexArray(null);
    applyBlend(gl as unknown as WebGLRenderingContext, 'opaque', true);
    gl.disable(gl.CULL_FACE);
    gl.depthFunc(gl.LESS);
  };

  const pass: ObjectPass = {
    stats,
    setObjects(next, nextSelected, nextOwners, nextHidden = NOTHING_HIDDEN) {
      selected = nextSelected;
      if (next === objects && nextHidden === hidden) {
        host.onChange();
        return;
      }
      const previous = { objects, owners, placements };

      listedParticles = undefined;
      objects = next;
      owners = nextOwners;
      hidden = nextHidden;
      placements = [];

      const grouped = groupByTemplate(objects, (index) => isWaypoint(objects[index]) || hidden.has(index));
      const isColourKept = houseColours === 'none' || previous.owners === owners;

      kinds = grouped.kinds;
      for (const group of grouped.groups) {
        const state = templates.get(group.key);

        if (state) {
          const isKept =
            isColourKept && !!state.gpu && !state.gpu.isPreviewed && isSamePlacing(state.group.placements, group.placements, previous.objects, objects);

          state.group = group;
          if (isKept) {
            group.placements.forEach((index) => (placements[index] = previous.placements[index]));
          } else {
            writeInstances(state);
          }
        } else {
          templates.set(group.key, { group, status: 'waiting' });
        }
      }
      for (const [key, state] of templates) {
        if (!grouped.groups.some((group) => group.key === key)) {
          state.group = { ...state.group, placements: [] };
          writeInstances(state);
        }
      }
      const refused = [...templates.values()].filter((state) => state.isOverBudget && state.group.placements.length);

      if (refused.length && [...templates.values()].some((state) => state.gpu && !state.group.placements.length)) {
        releaseUnplaced();
        refused.forEach((state) => {
          state.status = 'waiting';
          state.isOverBudget = false;
        });
      }
      updateStats();
      askNext();
      host.onChange();
    },
    receiveModel(message) {
      const state = templates.get(message.template.toLowerCase());

      if (isDisposed || !state || state.status !== 'asked') {
        return;
      }
      state.anchor = message.anchor;
      state.sways = message.sways;
      state.particles = message.particles;
      listedParticles = undefined;
      if (message.model) {
        const received = receiver.receive<StaticModel>(message.model);
        const fitted = received.meshes.length ? fitModel(received) : { refusal: l10n.t('its model has no mesh shown at rest') };

        if ('refusal' in fitted) {
          state.status = 'marker';
          state.reason = fitted.refusal;
          state.isOverBudget = received.meshes.length > 0;
        } else {
          const { model } = fitted;

          state.status = 'model';
          state.model = model;
          const rig = message.idle && model.meshes.some((mesh) => mesh.bones) ? createIdleRig(message.idle.skeleton, message.idle.animation) : undefined;

          state.gpu = uploadModel(model, rig);
          if (rig) {
            state.gpu.idle = { rig, playback: message.idle!, palette: new Float32Array(MAX_POSED_BONES * BONE_FLOATS) };
          }
          writeInstances(state);
        }
      } else {
        state.status = 'marker';
        state.reason = message.reason;
      }
      if (![...templates.values()].some((each) => each.status === 'waiting' || each.status === 'asked')) {
        stats.loadMs = firstAsked === undefined ? 0 : performance.now() - firstAsked;
      }
      updateStats();
      askNext();
      host.onChange();
    },
    forgetTextures() {
      receiver.reset();
    },
    getAmbientMotion: () => ambient,
    isDrawnAsModel(index) {
      if (!isShown || !isModelsOn || kinds[index] !== 'object') {
        return false;
      }

      const state = templates.get(objects[index]?.template.toLowerCase() ?? '');

      return !!state?.gpu;
    },
    getPosition(index) {
      return objects[index] ? positionOf(index) : undefined;
    },
    getShape(index) {
      const object = objects[index];
      const state = object && pass.isDrawnAsModel(index) ? templates.get(object.template.toLowerCase()) : undefined;
      const placement = placements[index];

      return state?.model && placement
        ? { transform: placement.transform, bounds: state.model.bounds, scale: getPrototypeScale(object) }
        : undefined;
    },
    listParticles() {
      if (listedParticles) {
        return listedParticles;
      }
      listedParticles = [];
      if (!isShown) {
        return listedParticles;
      }
      for (const state of templates.values()) {
        if (!state.particles?.length) {
          continue;
        }
        for (const index of state.group.placements) {
          if (kinds[index] !== 'object' || !objects[index]) {
            continue;
          }
          const { transform: m } = placements[index] ?? placeObject(host.source, objects[index], state.anchor);

          for (const { system, origin: [x, y, z] } of state.particles) {
            listedParticles.push({
              index,
              system,
              turn: Math.atan2(m[1], m[0]),
              origin: [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]],
            });
          }
        }
      }
      return listedParticles;
    },
    listPickBoxes() {
      const boxes: PickBox[] = [];

      if (!isShown || !isModelsOn) {
        return boxes;
      }
      for (const state of templates.values()) {
        if (!state.gpu || !state.model) {
          continue;
        }
        for (const index of state.group.placements) {
          const placement = placements[index];

          if (placement && kinds[index] === 'object') {
            boxes.push({ id: index, transform: placement.transform, bounds: state.model.bounds });
          }
        }
      }
      return boxes;
    },
    preview(indexes, isQuiet = false) {
      const floats = new Float32Array(INSTANCE_FLOATS);

      listedParticles = undefined;
      for (const index of indexes) {
        const object = objects[index];
        const state = object && templates.get(object.template.toLowerCase());

        if (!state) {
          continue;
        }
        placements[index] = placeObject(host.source, object, state.anchor);

        const slot = state.gpu?.slots.get(index);

        if (state.gpu && slot !== undefined) {
          writeInstance(state, index, floats, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, state.gpu.instances);
          gl.bufferSubData(gl.ARRAY_BUFFER, slot * INSTANCE_FLOATS * 4, floats);
          state.gpu.isPreviewed = true;
        }
      }
      if (!isQuiet) {
        host.onChange();
      }
    },
    setShown(next) {
      isShown = next;
      listedParticles = undefined;
      host.onChange();
    },
    setModelsOn(next) {
      isModelsOn = next;
      host.onChange();
    },
    setHouseColours(mode) {
      houseColours = mode;
      templates.forEach(writeInstances);
      host.onChange();
    },
    describe() {
      const markers = new Map<string, number>();
      let models = 0;
      let waiting = 0;

      for (const state of templates.values()) {
        const count = state.group.placements.length;

        if (!count) {
          continue;
        }
        if (state.gpu) {
          if (isModelsOn) {
            models += count;
          } else {
            markers.set(l10n.t('with models off [P]'), (markers.get('with models off [P]') ?? 0) + count);
          }
        } else if (state.status === 'marker') {
          const reason = state.reason ?? l10n.t('it draws nothing');

          markers.set(reason, (markers.get(reason) ?? 0) + count);
        } else {
          waiting += count;
        }
      }
      return describeObjectCounts(models, waiting, markers);
    },
    drawOpaque(frame: SceneFrame) {
      const isMain = !frame.isMirror;

      if (isMain) {
        stats.drawCalls = 0;
        stats.drawnTriangles = 0;
        ambient = 'still';
      }
      drawModels(frame, isMain ? 'underWater' : 'all');
    },
    drawTransparent(frame: SceneFrame) {
      if (!frame.isMirror) {
        drawModels(frame, 'overWater');
      }
    },
    drawShadowCasters(frame: SceneFrame) {
      if (!isShown || !isModelsOn) {
        return;
      }

      const planes = getFrustumPlanes(frame.viewProjection);

      const drawState = createDrawStateCache(gl);

      gl.useProgram(casterProgram);
      setCaster.setInt(casterUniforms.texture, 0);
      gl.uniform3fv(casterUniforms.swayOffsets, getSway(frame.seconds));
      gl.frontFace(gl.CCW);
      gl.cullFace(gl.BACK);
      for (const state of listLoaded()) {
        const gpu = state.gpu!;
        const spans = listVisibleSpans(gpu.layout.runs, (box) => gpu.isPreviewed || isBoxVisible(planes, box));

        if (!spans.length) {
          continue;
        }
        applyPose(gpu, frame.seconds, setCaster, heldCasterPose, casterUniforms.posed, casterUniforms.bones);
        for (const draw of gpu.draws) {
          if (draw.surface.blend !== 'opaque' && !draw.surface.alphaTest) {
            continue;
          }
          drawState.cullBackFaces(getCasterCulling(draw.surface) === 'back');
          setCaster.setInt(casterUniforms.hasTexture, draw.surface.alphaTest && draw.texture ? 1 : 0);
          setCaster.setFloat(casterUniforms.cutoff, ALPHA_CUTOFF);

          const [uv] = getSurfaceUvTransforms(draw.surface, frame.seconds);

          setCaster.setVec(casterUniforms.uvLinear, uv.linear);
          setCaster.setVec(casterUniforms.uvOffset, uv.offset);
          drawState.bindTexture(0, draw.texture ?? host.whiteTexel);
          drawSpans(gpu, draw, spans, false);
        }
      }
      gl.bindVertexArray(null);
      gl.disable(gl.CULL_FACE);
    },
    dispose() {
      isDisposed = true;
      templates.forEach((state) => freeModel(state.gpu));
      templates.clear();
      if (!gl.isContextLost()) {
        gl.deleteProgram(program);
        gl.deleteProgram(casterProgram);
      }
    },
  };

  return pass;
};
