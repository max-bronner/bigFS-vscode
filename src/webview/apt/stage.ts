import { engine, onEngineLog, watchMovie } from "./engineState";
import { fetchMovie } from "./movieLoads";
import type { Rect } from "../../formats/apt/aptMovie";
import { byId } from "./dom";
import { BACKDROP_CALL } from "../../game/apt/engineImages";
import { findGadgetOf, isEngineSurface } from "./gadgetModel";
import { getInstanceName } from "./componentNames";
import { isWithin } from "./focus";
import { isHidden, isPickable } from "./selection";
import { paintBackdrop, paintImageSurface } from "./imageSurface";
import { buildMaskArea, paintLeaf } from "./paint";
import { Player } from "./player";
import type { Instance } from "./instance";
import { resolve } from "./resolve";
import {
  getLeafBounds,
  collect,
  getLocalBounds,
  transformRect,
  union,
  multiply,
  IDENTITY,
} from "./scene";
import { previewCharacter } from "./previewCharacter";
import { isMovieSettled } from "./isMovieSettled";
import { growExtent } from "./stageExtent";
import { fitZoom, getFitSpace } from "./stageFit";
import { attachStagePointer } from "./stagePointer";
import type { StageTool } from "./stagePointer";
import { isDrawnAt } from "./hitTest";
import type { Affine, HitArea, Leaf } from "./scene";
import { movie, state } from "./state";
import { paintView3d } from "./view3dSurface";
import { l10n } from '../../core/l10n';

const EXTRA_SAMPLES = 240;
const MAX_SAMPLES = 600;
const MARGIN = 16;
const LOG_LINES = 8;

const FRAME_RATE = 30;

export const view = {
  origin: false,
  wireframe: false,
  onion: 0,
  boxes: false,
  masks: true,
  scripts: true,
  interact: false,
  playing: false,
  speed: 1,
};

const stage = byId<HTMLCanvasElement>("stage");
const zoomSelect = byId<HTMLSelectElement>("zoom");
const frameInput = byId<HTMLInputElement>("frame");
const frameLabel = byId("frame-label");
const logList = byId("log");

let onInspect: () => void = () => {};
let onRendered: () => void = () => {};

const afterRender: ((ctx: CanvasRenderingContext2D, base: Affine) => void)[] = [];

export const addRenderHook = (
  hook: (ctx: CanvasRenderingContext2D, base: Affine) => void,
): void => {
  afterRender.push(hook);
};

export const setInspectorView = (
  show: () => void,
  update: () => void,
): void => {
  onInspect = show;
  onRendered = update;
};

const tools: StageTool[] = [];

export const addFallbackTool = (next: StageTool): void => {
  tools.push(next);
};

export const addTool = (next: StageTool): void => {
  tools.unshift(next);
};

let player: Player | undefined;
let extent: Rect | undefined;
let room: Rect | undefined;
let scene: { leaves: Leaf[]; hits: HitArea[] } = { leaves: [], hits: [] };
let base: Affine = [1, 0, 0, 1, 0, 0];
const log: string[] = [];
const ghosts = new Map<number, Leaf[]>();

const ghostOf = (frame: number): Leaf[] => {
  let leaves = ghosts.get(frame);

  if (!leaves) {
    const ghost = newPlayer(false, false);

    while (ghost.ticks < frame) {
      ghost.tick();
    }
    leaves = collect(ghost).leaves;
    ghosts.set(frame, leaves);
  }
  return leaves;
};

const newPlayer = (rootScripts: boolean, logged: boolean) => {
  if (logged) {
    watchMovie(movie());
  }
  return new Player(movie(), state.selected, {
    resolve,
    scripts: view.scripts,
    rootScripts,
    log: logged ? addLog : undefined,
    engine: logged ? engine : undefined,
    fetchMovie: logged ? fetchMovie : undefined,
  });
};

let logDirty = false;

const flushLog = (): void => {
  if (!logDirty) {
    return;
  }
  logDirty = false;
  logList.replaceChildren(
    ...log.map((text) => {
      const element = document.createElement("div");

      element.textContent = text;
      return element;
    }),
  );
};

const addLog = (line: string): void => {
  log.push(line);
  log.splice(0, Math.max(0, log.length - LOG_LINES));
  if (!logDirty) {
    logDirty = true;
    requestAnimationFrame(flushLog);
  }
};

const rootScriptsRun = () => view.interact || view.scripts;

onEngineLog((line) => addLog(line));

export const currentPlayer = (): Player => {
  player ??= newPlayer(rootScriptsRun(), true);
  return player;
};

const discardPlayer = (): void => {
  player?.dispose();
  player = undefined;
};

export const restart = (): void => {
  discardPlayer();
  ghosts.clear();
  extent = undefined;
  stagePointer.reset();
  state.inspected = undefined;
};

export const remeasure = (): void => {
  extent = undefined;
};

export const setStageRoom = (box: Rect | undefined): void => {
  room = box;
  remeasure();
};

export const rootFrames = (): number => currentPlayer().root.frames.length;

export const goToFrame = (frame: number): void => {
  const count = rootFrames();
  const target = count ? Math.max(0, Math.min(count - 1, frame)) : 0;

  if (rootScriptsRun()) {
    const root = currentPlayer().root;

    if (target === root.frame) {
      root.playing = root.playing && view.playing;
    } else {
      currentPlayer().goTo(root, target, view.playing);
    }
  } else {
    if (target < currentPlayer().root.frame || currentPlayer().ticks > target) {
      player = newPlayer(false, true);
    }
    while (currentPlayer().ticks < target) {
      currentPlayer().tick();
    }
  }
  state.frame = currentPlayer().root.frame;
};

const measure = (): Rect => {
  const shown = resolve(movie(), state.selected);

  if (shown?.character.type === "movie") {
    return [
      0,
      0,
      shown.movie.record.screenWidth,
      shown.movie.record.screenHeight,
    ];
  }

  const sample = newPlayer(false, false);
  const samples = Math.min(
    MAX_SAMPLES,
    sample.root.frames.length + EXTRA_SAMPLES,
  );
  const boxes: Rect[] = [];

  for (let tick = 0; tick < samples; tick++) {
    const box = getLeafBounds(collect(sample).leaves, view.masks);

    if (box) {
      boxes.push(box);
    }
    sample.tick();
  }
  return union([...boxes, [0, 0, 0, 0]])!;
};

const round = (value: number) => Math.round(value * 10) / 10;
const formatRect = ([left, top, right, bottom]: Rect) =>
  l10n.t('{0}×{1} at ({2}, {3})', round(right - left), round(bottom - top), round(left), round(top));

export const getSceneLeaves = (): Leaf[] => scene.leaves;

export const getStageExtent = (): Rect | undefined => extent;

export const getPixelSize = (): number =>
  1 / (base[0] / (window.devicePixelRatio || 1));

export const getScope = (): Instance | undefined =>
  state.entered && !view.interact ? currentPlayer().find(state.entered) : undefined;

const inspectable = (leaf: Leaf, scope: Instance): Instance => {
  let at: Instance = leaf.instance;

  while (at.parent && at.parent !== scope && at !== scope) {
    at = at.parent;
  }
  return at;
};

export const measureInstanceBox = (instance: Instance): Rect | undefined =>
  getLeafBounds(
    scene.leaves.filter((leaf) => {
      for (let at: Instance | undefined = leaf.instance; at; at = at.parent) {
        if (at === instance) {
          return true;
        }
      }
      return false;
    }),
  );

const OUTSIDE_ALPHA = 0.25;
const OUTSIDE_BACKDROP = "#202020";

const HIDDEN_ALPHA = 0.25;

const outlineMasks = (ctx: CanvasRenderingContext2D) => {
  const masks = new Set(scene.leaves.flatMap((leaf) => leaf.masks ?? []));

  ctx.save();
  ctx.setTransform(...base);
  ctx.lineWidth = 2 / base[0];
  ctx.setLineDash([6 / base[0], 4 / base[0]]);
  ctx.strokeStyle = "rgba(0, 220, 255, 0.95)";
  ctx.fillStyle = "rgba(0, 220, 255, 0.08)";
  for (const mask of masks) {
    const area = buildMaskArea(mask);

    ctx.fill(area);
    ctx.stroke(area);
  }
  ctx.restore();
};

let drawPass = 0;

const paintOnStage = (ctx: CanvasRenderingContext2D, leaf: Leaf): void => {
  const current = currentPlayer();
  const gadget = leaf.surfaceBox && findGadgetOf(current, leaf.instance);

  if (!gadget) {
    paintLeaf(ctx, leaf);
  } else if (gadget.kind === "image") {
    paintImageSurface(ctx, leaf, gadget, leaf.surfaceBox!);
  } else if (gadget.kind === "view3d") {
    paintView3d(ctx, gadget, leaf.surfaceBox!, {
      player: current,
      pass: drawPass,
      isPlaying: view.playing,
    });
  }
};

export const render = (): void => {
  flushLog();
  const current = currentPlayer();

  drawPass++;
  scene = collect(current, (instance) => isEngineSurface(current, instance));

  const frameBox = getLeafBounds(scene.leaves, view.masks);

  extent ??= measure();
  extent = growExtent(extent, frameBox, {
    isScreen: resolve(movie(), state.selected)?.character.type === "movie",
    isAnimating: view.playing || view.interact,
  });
  extent = room ? union([extent, room])! : extent;

  const [left, top, right, bottom] = extent;
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  const zoom =
    zoomSelect.value === "fit"
      ? fitZoom(getFitSpace(stage, window.innerHeight), { width, height }, MARGIN)
      : Number(zoomSelect.value);
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.ceil((width + 2 * MARGIN) * zoom * ratio);
  const pixelHeight = Math.ceil((height + 2 * MARGIN) * zoom * ratio);

  if (stage.width !== pixelWidth || stage.height !== pixelHeight) {
    stage.width = pixelWidth;
    stage.height = pixelHeight;
    stage.style.width = pixelWidth / ratio + "px";
    stage.style.height = pixelHeight / ratio + "px";
  }

  const ctx = stage.getContext("2d")!;
  const scale = zoom * ratio;

  base = [scale, 0, 0, scale, (MARGIN - left) * scale, (MARGIN - top) * scale];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, stage.width, stage.height);

  const shown = resolve(movie(), state.selected);

  if (shown?.character.type === "movie" && engine.calls.has(BACKDROP_CALL.toLowerCase())) {
    const { screenWidth, screenHeight } = shown.movie.record;

    ctx.save();
    ctx.setTransform(...base);
    paintBackdrop(ctx, [0, 0, screenWidth, screenHeight]);
    ctx.restore();
  }

  if (view.onion && !view.interact && !view.playing) {
    const root = current.root.frame;

    for (let offset = -view.onion; offset <= view.onion; offset++) {
      const frame = root + offset;

      if (!offset || frame < 0 || frame >= current.root.frames.length) {
        continue;
      }
      for (const leaf of ghostOf(frame)) {
        ctx.save();
        ctx.setTransform(...base);
        ctx.transform(...leaf.matrix);
        ctx.globalAlpha = (leaf.alpha * 0.3) / Math.abs(offset);
        paintLeaf(ctx, leaf);
        ctx.restore();
      }
    }
  }
  const scope = getScope();

  if (scope) {
    ctx.save();
    ctx.setTransform(...base);
    ctx.fillStyle = OUTSIDE_BACKDROP;
    ctx.fillRect(extent[0], extent[1], width, height);
    ctx.restore();
  }

  for (const leaf of scene.leaves) {
    if (!view.interact && isHidden(leaf.instance.path)) {
      continue;
    }
    const shade = scope && !isWithin(leaf.instance.path, scope.path) ? OUTSIDE_ALPHA : 1;

    if (!view.masks && leaf.masks) {
      ctx.save();
      ctx.setTransform(...base);
      ctx.transform(...leaf.matrix);
      ctx.globalAlpha = leaf.alpha * HIDDEN_ALPHA * shade;
      paintOnStage(ctx, leaf);
      ctx.restore();
    }
    ctx.save();
    ctx.setTransform(...base);
    for (const mask of leaf.masks ?? []) {
      if (!mask.length) {
        continue;
      }
      ctx.clip(buildMaskArea(mask));
    }
    ctx.transform(...leaf.matrix);
    ctx.globalAlpha = leaf.alpha * shade;
    paintOnStage(ctx, leaf);
    ctx.restore();
  }
  if (!view.masks) {
    outlineMasks(ctx);
  }

  ctx.setTransform(...base);
  overlays(ctx, frameBox, scale, extent);
  showFrame(frameBox);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  afterRender.forEach((hook) => hook(ctx, base));
  onRendered();
};

const overlays = (
  ctx: CanvasRenderingContext2D,
  frameBox: Rect | undefined,
  scale: number,
  [left, top, right, bottom]: Rect,
) => {
  const pixel = (window.devicePixelRatio || 1) / scale;
  const box = ([l, t, r, b]: Rect) => ctx.strokeRect(l, t, r - l, b - t);

  ctx.lineWidth = pixel;
  ctx.font = `${11 * pixel}px sans-serif`;
  ctx.textBaseline = "bottom";

  if (view.boxes) {
    const byChild = new Map<number, Rect[]>();

    for (const leaf of scene.leaves) {
      if (leaf.top !== undefined) {
        const boxes = byChild.get(leaf.top) ?? [];

        boxes.push(transformRect(leaf.matrix, getLocalBounds(leaf)));
        byChild.set(leaf.top, boxes);
      }
    }

    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(0,200,255,0.55)";
    ctx.fillStyle = "rgba(0,200,255,0.9)";
    for (const [depth, boxes] of byChild) {
      const rect = union(boxes)!;

      box(rect);
      ctx.fillText(`@${depth}`, rect[0] + 2 * pixel, rect[1] - pixel);
    }

    if (frameBox) {
      ctx.setLineDash([6 * pixel, 4 * pixel]);
      ctx.strokeStyle = "rgba(255,220,0,0.95)";
      box(frameBox);
    }
  }

  if (view.origin) {
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(255,60,60,0.8)";
    ctx.beginPath();
    ctx.moveTo(left - MARGIN, 0);
    ctx.lineTo(right + MARGIN, 0);
    ctx.moveTo(0, top - MARGIN);
    ctx.lineTo(0, bottom + MARGIN);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 3 * pixel, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const each of [...tools].reverse()) {
    ctx.save();
    each.draw(ctx, pixel);
    ctx.restore();
  }

  ctx.setLineDash([6 * pixel, 4 * pixel]);
  const scope = getScope();
  const scopeBox = scope && measureInstanceBox(scope);

  if (scopeBox) {
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    box(scopeBox);
  }
  if (scope && state.showUses) {
    ctx.strokeStyle = "rgba(255,170,0,0.95)";
    for (const each of currentPlayer().all()) {
      const rect = each.id === scope.id && each.movie === scope.movie && measureInstanceBox(each);

      if (rect) {
        box(rect);
      }
    }
  }
  const flashed = state.flash === undefined ? undefined : currentPlayer().find(state.flash);
  const flashBox = flashed && measureInstanceBox(flashed);

  if (flashBox) {
    ctx.fillStyle = "rgba(255,220,0,0.3)";
    ctx.fillRect(flashBox[0], flashBox[1], flashBox[2] - flashBox[0], flashBox[3] - flashBox[1]);
  }

  drawUndrawn(ctx, pixel);
  ctx.setLineDash([]);
  for (const [instance, colour, width] of [
    [stagePointer.getHovered(), "rgba(255,0,255,0.6)", 1],
    [getInspectedInstance(), "rgba(255,0,255,1)", 2],
  ] as const) {
    const rect = instance && measureInstanceBox(instance);

    if (rect) {
      ctx.lineWidth = pixel * width;
      ctx.strokeStyle = colour;
      box(rect);
    }
  }
};

const boxes = new WeakMap<object, Map<number, Rect>>();

const drawUndrawn = (ctx: CanvasRenderingContext2D, pixel: number) => {
  const instance = getInspectedInstance();

  if (!instance?.parent || instance.id < 0 || measureInstanceBox(instance)) {
    return;
  }

  let byId = boxes.get(instance.movie);

  if (!byId) {
    byId = new Map();
    boxes.set(instance.movie, byId);
  }

  let own = byId.get(instance.id);

  if (!own) {
    own = previewCharacter(instance.movie, instance.id).bounds;
    byId.set(instance.id, own);
  }

  let matrix = IDENTITY;

  for (let at: Instance | undefined = instance; at?.parent; at = at.parent) {
    matrix = multiply([...at.matrix, ...at.translate], matrix);
  }

  const [left, top, right, bottom] = transformRect(matrix, own);

  ctx.save();
  ctx.setLineDash([3 * pixel, 3 * pixel]);
  ctx.lineWidth = 2 * pixel;
  ctx.strokeStyle = 'rgba(255,0,255,1)';
  ctx.strokeRect(left, top, right - left, bottom - top);
  ctx.restore();
};

export const getInspectedInstance = (): Instance | undefined =>
  state.inspected === undefined
    ? undefined
    : currentPlayer().find(state.inspected);

const showFrame = (frameBox: Rect | undefined) => {
  const count = rootFrames();
  const ticks = currentPlayer().ticks;

  frameInput.value = String(state.frame);
  frameLabel.textContent =
    (count ? l10n.t('frame {0} of {1}', state.frame, count) : l10n.t('no timeline')) +
    (ticks !== state.frame ? l10n.t(' · tick {0}', ticks) : "") +
    (frameBox ? ` · ${formatRect(frameBox)}` : "");
};

export const pointAt = (event: MouseEvent): [number, number] => {
  const ratio = window.devicePixelRatio || 1;

  return [
    (event.offsetX * ratio - base[4]) / base[0],
    (event.offsetY * ratio - base[5]) / base[3],
  ];
};

export const findInstanceAt = (point: [number, number]): Instance | undefined => {
  const scope = getScope();

  for (let index = scene.leaves.length - 1; index >= 0; index--) {
    const leaf = scene.leaves[index];

    if ((!scope || isWithin(leaf.instance.path, scope.path)) && isDrawnAt(leaf, point)) {
      const found = inspectable(leaf, scope ?? currentPlayer().root);

      if (isPickable(found.path) && isPickable(leaf.instance.path)) {
        return found;
      }
    }
  }
  return undefined;
};

export const onStageEnter = (enter: (path: string) => void): void => {
  stage.addEventListener("dblclick", (event) => {
    const hit = state.movie && !view.interact ? findInstanceAt(pointAt(event)) : undefined;

    if (hit) {
      enter(hit.path);
    }
  });
};

const stagePointer = attachStagePointer(stage, {
  tools,
  isInteractive: () => view.interact,
  hasMovie: () => !!state.movie,
  getPlayer: currentPlayer,
  getHits: () => scene.hits,
  pointAt,
  findInstanceAt,
  describe: getInstanceName,
  inspect: (instance) => {
    state.inspected = instance?.path;
    onInspect();
    render();
  },
  render,
});

let lastTime: number | undefined;
let owed = 0;
let pendingFrame: number | undefined;

const scheduleLoop = (): void => {
  pendingFrame ??= requestAnimationFrame((time) => {
    pendingFrame = undefined;
    loop(time);
  });
};

const loop = (time: number) => {
  if (!view.playing) {
    lastTime = undefined;
    return;
  }

  owed +=
    lastTime === undefined
      ? 0
      : ((time - lastTime) / 1000) * FRAME_RATE * view.speed;
  lastTime = time;

  const steps = Math.min(8, Math.floor(owed));

  if (steps > 0) {
    owed -= Math.floor(owed);
    for (let step = 0; step < steps; step++) {
      currentPlayer().tick();
    }
    if (isMovieSettled(currentPlayer().root, currentPlayer().ticks)) {
      engine.makeRepeatedCalls();
    }
    state.frame = currentPlayer().root.frame;
    render();
    if (stagePointer.updateAfterFrame()) {
      render();
    }
  }
  scheduleLoop();
};

export const playFrom = (frame: number): void => {
  discardPlayer();
  if (frame) {
    currentPlayer().goTo(currentPlayer().root, frame, true);
  }
  state.frame = currentPlayer().root.frame;
  play(true);
  render();
};

export const play = (playing: boolean): void => {
  view.playing = playing;
  owed = 0;
  byId("play").textContent = playing ? "⏸" : "▶";
  if (playing) {
    scheduleLoop();
  }
};
