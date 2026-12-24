import {
  DEFAULT_LINE_WIDTHS,
  MAX_LINE_WIDTH,
  MAX_SHAPE_POINTS,
  MAX_SKETCH_SHAPES,
  MAX_SKETCH_STARTS,
  MIN_LINE_WIDTH,
  SKETCH_SYMMETRIES,
  createLayoutSketch,
  decodeLayoutSketch,
  encodeLayoutSketch,
  getSymmetryTransforms,
  isSameShape,
  listShapePoints,
  listSketchStarts,
  listSymmetryCopies,
  transformShape,
  type LayoutSketch,
  type SketchArea,
  type SketchLine,
  type SketchMarker,
  type SketchShape,
  type SketchSymmetry,
  type SketchTransform,
} from '../../game/mapgen/sketch/layoutSketch';
import { getLineDistance, isInsideOutline, simplifyStroke, type SketchPoint } from '../../game/mapgen/sketch/sketchGeometry';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import type { GeneratorBiomeChoice } from './generator/generatorProtocol';
import {
  HANDLE_RADIUS,
  MARKER_RADIUS,
  getAreaOutline,
  getBiomeColour,
  getLineCourse,
  getLinePixels,
  getShapeSwatch,
  paintDraft,
  paintSelection,
  paintSketch,
  paintSymmetryGuides,
  type SketchView,
} from './sketchPaint';

type BoardTool = 'select' | SketchMarker | SketchLine | SketchArea;

const TOOL_SHAPES: Readonly<Record<Exclude<BoardTool, 'select'>, 'area' | 'line' | 'marker'>> = {
  start: 'marker',
  choke: 'marker',
  ramp: 'marker',
  outpost: 'marker',
  signalFire: 'marker',
  inn: 'marker',
  harbour: 'marker',
  tower: 'marker',
  lair: 'marker',
  farm: 'marker',
  path: 'line',
  river: 'line',
  cliff: 'line',
  water: 'area',
  high: 'area',
  low: 'area',
  mountains: 'area',
  forest: 'area',
  biome: 'area',
};

interface ToolEntry {
  tool: BoardTool;
  label: string;
  title: string;
}

const TOOL_GROUPS: readonly { label: string; tools: readonly ToolEntry[] }[] = [
  {
    label: l10n.t('Bases'),
    tools: [{ tool: 'start', label: l10n.t('Base'), title: l10n.t('Place a player\'s base; with a symmetry its partners are placed too. The bases set the players, in the order placed') }],
  },
  {
    label: l10n.t('Routes'),
    tools: [
      { tool: 'path', label: l10n.t('Path'), title: l10n.t('Draw a route units walk: the map keeps a walkable way along it and ramps where it changes height') },
      { tool: 'choke', label: l10n.t('Choke'), title: l10n.t('Mark a choke on a path: the ground beside the path there turns impassable, so the way narrows') },
    ],
  },
  {
    label: l10n.t('Land'),
    tools: [
      { tool: 'water', label: l10n.t('Water'), title: l10n.t('Draw a lake or a sea') },
      { tool: 'river', label: l10n.t('River'), title: l10n.t('Draw a river\'s course; an end near the edge flows in from off the map. Paths cross it by fords and bridges') },
      { tool: 'high', label: l10n.t('High ground'), title: l10n.t('Draw high ground, raised to the top layer; ramps lead up where paths or ramp markers cross its edge') },
      { tool: 'low', label: l10n.t('Low ground'), title: l10n.t('Draw low ground, sunk to the bottom layer') },
      { tool: 'mountains', label: l10n.t('Mountains'), title: l10n.t('Draw impassable mountains, as a frame round the map or a wall between players') },
      { tool: 'cliff', label: l10n.t('Cliff'), title: l10n.t('Draw a cliff line: the ground either side stands a layer apart') },
      { tool: 'ramp', label: l10n.t('Ramp'), title: l10n.t('Mark a ramp on a high ground\'s edge') },
    ],
  },
  {
    label: l10n.t('Places'),
    tools: [
      { tool: 'outpost', label: l10n.t('Outpost'), title: l10n.t('Mark an outpost: the capturable building that gives its owner resources, with its flag') },
      { tool: 'signalFire', label: l10n.t('Signal fire'), title: l10n.t('Mark a signal fire, capturable, with its flag') },
      { tool: 'inn', label: l10n.t('Inn'), title: l10n.t('Mark an inn, capturable, with its flag') },
      { tool: 'harbour', label: l10n.t('Harbour'), title: l10n.t('Mark a harbour, capturable: it stands on the shore nearest the marker where the water is deep and wide enough for ships') },
      { tool: 'tower', label: l10n.t('Tower'), title: l10n.t('Mark a tower troops garrison') },
      { tool: 'lair', label: l10n.t('Creep lair'), title: l10n.t('Mark a creep lair; it stands where its creeps have room to come out') },
      { tool: 'farm', label: l10n.t('Farm room'), title: l10n.t('Mark open ground kept flat and clear for farms, the nearest base\'s') },
    ],
  },
  {
    label: l10n.t('Look'),
    tools: [
      { tool: 'biome', label: l10n.t('Biome'), title: l10n.t('Draw the area a biome covers, the one picked in the bar') },
      { tool: 'forest', label: l10n.t('Forest'), title: l10n.t('Draw a forest') },
    ],
  },
];

const SYMMETRY_LABELS: Readonly<Record<SketchSymmetry, string>> = {
  none: l10n.t('None'),
  mirrorX: l10n.t('Mirror left and right'),
  mirrorY: l10n.t('Mirror top and bottom'),
  rotate2: l10n.t('Rotate 2'),
  rotate3: l10n.t('Rotate 3'),
  rotate4: l10n.t('Rotate 4'),
};

type BoardView = 'sketch' | 'result' | 'both';

const GROUND_COLOUR = 'rgb(92, 99, 80)';

const MAX_UNDO = 100;

const DRAG_PIXELS = 4;

const STROKE_TOLERANCE = 3;

const CLOSE_PIXELS = 10;

const PICK_PIXELS = 6;

const ZOOMS: [number, number] = [0.5, 12];

const FIT_MARGIN = 24;

export interface SketchBoardHost {
  onChange(sketch: LayoutSketch | undefined): void;
  announce(text: string): void;
  getPreview(): { canvas: HTMLCanvasElement; border: number } | undefined;
  onClose(): void;
}

export interface SketchBoard {
  readonly element: HTMLElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
  setArea(width: number, height: number): void;
  setSketch(sketch: LayoutSketch | undefined): void;
  replaceSketch(sketch: LayoutSketch): void;
  getSketch(): LayoutSketch;
  setBiomes(choices: readonly GeneratorBiomeChoice[]): void;
  takePreview(): void;
}

type Press =
  | { kind: 'pan'; from: [number, number]; offset: [number, number] }
  | { kind: 'draw'; from: [number, number]; points: SketchPoint[]; isFreehand: boolean }
  | { kind: 'box'; from: [number, number]; to: [number, number]; kept: readonly number[] }
  | {
      kind: 'move' | 'point' | 'scale';
      from: [number, number];
      held: HeldShape[];
      point?: number;
      before: LayoutSketch;
      isMoved: boolean;
    };

interface HeldShape {
  shape: number;
  base: SketchShape;
  partners: { shape: number; transform: SketchTransform }[];
}

let takeKeys: ((event: KeyboardEvent) => void) | undefined;

export const listenForSketchBoardKeys = (): void => {
  window.addEventListener('keydown', (event) => takeKeys?.(event), true);
};

const NUDGE_PAUSE = 800;

export const createSketchBoard = (host: SketchBoardHost): SketchBoard => {
  const root = element('div', undefined, 'sketch-board');
  const bar = element('div', undefined, 'sketch-bar');
  const body = element('div', undefined, 'sketch-body');
  const strip = element('div', undefined, 'sketch-strip');
  const canvas = element('canvas', undefined, 'sketch-board-canvas');
  const status = element('div', undefined, 'sketch-status');
  const symmetrySelect = element('select');
  const widthInput = element('input');
  const widthLabel = element('label', undefined, 'sketch-bar-item');
  const biomeChips = element('div', undefined, 'sketch-biomes');
  const viewGroup = element('div', undefined, 'sketch-views');
  const opacityInput = element('input');
  const opacityLabel = element('label', undefined, 'sketch-bar-item');
  const deleteButton = element('button', l10n.t('Delete'));
  const undoButton = element('button', l10n.t('Undo'));
  const redoButton = element('button', l10n.t('Redo'));
  const fitButton = element('button', l10n.t('Fit'));
  const doneButton = element('button', l10n.t('Done'), 'primary');
  let sketch: LayoutSketch = createLayoutSketch();
  let area: [number, number] = [1, 1];
  let tool: BoardTool = 'start';
  let view: BoardView = 'sketch';
  let biomes: readonly GeneratorBiomeChoice[] = [];
  let biome = '';
  let selection: readonly number[] = [];
  let nudgedAt = -Infinity;
  let press: Press | undefined;
  let clicks: SketchPoint[] = [];
  let hover: [number, number] | undefined;
  let isSpaceHeld = false;
  let isStale = false;
  let zoom = 1;
  let offset: [number, number] = [0, 0];
  const done: LayoutSketch[] = [];
  const undone: LayoutSketch[] = [];

  root.id = 'sketchBoard';
  root.hidden = true;
  canvas.id = 'sketchBoardCanvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', l10n.t('Layout sketch board: draw the bases, routes, land, places and look of the map'));
  strip.setAttribute('role', 'radiogroup');
  strip.setAttribute('aria-label', l10n.t('Sketch tool'));
  status.setAttribute('aria-live', 'polite');

  symmetrySelect.id = 'sketchSymmetry';
  symmetrySelect.title = l10n.t('Copies each base and shape drawn to the other players\' parts; a sketch whose bases follow it makes a symmetric, fair map');
  symmetrySelect.append(
    ...SKETCH_SYMMETRIES.map((each) => {
      const option = element('option', SYMMETRY_LABELS[each]);

      option.value = each;
      return option;
    }),
  );
  const symmetryLabel = element('label', l10n.t('Symmetry'), 'sketch-bar-item');

  symmetryLabel.append(symmetrySelect);
  widthInput.type = 'range';
  widthInput.id = 'sketchWidth';
  widthInput.min = String(MIN_LINE_WIDTH);
  widthInput.max = String(MAX_LINE_WIDTH / 2);
  widthInput.step = '0.001';
  widthLabel.append(l10n.t('Width'), widthInput);
  widthLabel.title = l10n.t('The width of a new line, or of the selected one');
  biomeChips.setAttribute('role', 'radiogroup');
  biomeChips.setAttribute('aria-label', l10n.t('Biome'));
  viewGroup.setAttribute('role', 'radiogroup');
  viewGroup.setAttribute('aria-label', l10n.t('View'));
  const viewButtons = (
    [
      ['sketch', l10n.t('Sketch'), l10n.t('The sketch over a plain ground')],
      ['result', l10n.t('Result'), l10n.t('The latest preview of the map the sketch makes')],
      ['both', l10n.t('Both'), l10n.t('The sketch over the latest preview')],
    ] as const
  ).map(([each, label, title]) => {
    const button = element('button', label);

    button.type = 'button';
    button.dataset.view = each;
    button.title = title;
    button.setAttribute('role', 'radio');
    button.onclick = () => {
      view = each;
      showBar();
      draw();
    };
    return button;
  });

  viewGroup.append(...viewButtons);
  opacityInput.type = 'range';
  opacityInput.id = 'sketchOpacity';
  opacityInput.min = '0.1';
  opacityInput.max = '1';
  opacityInput.step = '0.05';
  opacityInput.value = '0.7';
  opacityLabel.append(l10n.t('Opacity'), opacityInput);
  opacityLabel.title = l10n.t('How strongly the sketch shows over the result');
  for (const button of [deleteButton, undoButton, redoButton, fitButton, doneButton]) {
    button.type = 'button';
  }
  deleteButton.id = 'sketchDelete';
  undoButton.id = 'sketchUndo';
  redoButton.id = 'sketchRedo';
  doneButton.id = 'sketchDone';
  deleteButton.title = l10n.t('Delete what is selected, with its symmetry copies (Delete)');
  undoButton.title = l10n.t('Undo the last change to the sketch (Ctrl+Z)');
  redoButton.title = l10n.t('Redo (Ctrl+Y or Ctrl+Shift+Z)');
  fitButton.title = l10n.t('Fit the map to the board');
  doneButton.title = l10n.t('Close the board and go back to the map');
  const spacer = element('span', undefined, 'sketch-spacer');

  bar.append(element('strong', l10n.t('Layout sketch')), symmetryLabel, widthLabel, biomeChips, spacer, viewGroup, opacityLabel, deleteButton, undoButton, redoButton, fitButton, doneButton);

  const toolButtons: HTMLButtonElement[] = [];
  const addTool = ({ tool: each, label, title }: ToolEntry) => {
    const button = element('button', undefined, 'sketch-tool');
    const swatch = element('span', undefined, `sketch-swatch ${each === 'select' ? 'select' : TOOL_SHAPES[each]}`);

    button.type = 'button';
    button.dataset.tool = each;
    button.title = title;
    button.setAttribute('role', 'radio');
    if (each !== 'select') {
      const kind = TOOL_SHAPES[each];

      swatch.style.setProperty('--swatch', getShapeSwatch({ kind, [kind]: each }));
    }
    button.append(swatch, element('span', label));
    button.onclick = () => pickTool(each);
    toolButtons.push(button);
    return button;
  };

  strip.append(addTool({ tool: 'select', label: l10n.t('Select'), title: l10n.t('Select bases, places, lines and areas to move or delete them (V); Shift+click or a dragged box selects several') }));
  TOOL_GROUPS.forEach((group, at) => {
    const heading = element('div', `${at + 1} ${group.label}`, 'sketch-group');

    strip.append(heading, ...group.tools.map(addTool));
  });
  body.append(strip, canvas, status);
  root.append(bar, body);

  const pickTool = (next: BoardTool) => {
    tool = next;
    clicks = [];
    if (next !== 'select') {
      selection = [];
    }
    if (TOOL_SHAPES[next as Exclude<BoardTool, 'select'>] === 'line') {
      widthInput.value = String(DEFAULT_LINE_WIDTHS[next as SketchLine]);
    }
    showBar();
    draw();
  };

  const getSelected = () => (selection.length === 1 ? sketch.shapes[selection[0]] : undefined);

  const showBar = () => {
    toolButtons.forEach((button) => {
      const isChecked = button.dataset.tool === tool;

      button.setAttribute('aria-checked', String(isChecked));
      button.tabIndex = isChecked ? 0 : -1;
    });
    viewButtons.forEach((button) => button.setAttribute('aria-checked', String(button.dataset.view === view)));
    const chosen = getSelected();
    const isLine = TOOL_SHAPES[tool as Exclude<BoardTool, 'select'>] === 'line' || chosen?.kind === 'line';

    widthLabel.hidden = !isLine;
    if (chosen?.kind === 'line') {
      widthInput.value = String(chosen.width);
    }
    biomeChips.hidden = tool !== 'biome';
    opacityLabel.hidden = view !== 'both';
    symmetrySelect.value = sketch.symmetry;
    deleteButton.disabled = !selection.length;
    undoButton.disabled = !done.length && !clicks.length;
    redoButton.disabled = !undone.length;
    showStatus();
  };

  const showStatus = () => {
    const shape = TOOL_SHAPES[tool as Exclude<BoardTool, 'select'>];
    const hint =
      tool === 'select'
        ? selection.length
          ? l10n.t('{0} selected: drag to move, arrow keys nudge, Delete removes', selection.length)
          : l10n.t('Click to select, Shift+click or drag a box for several; drag to move')
        : shape === 'marker'
          ? l10n.t('Click to place; drag one that stands already to move it; Delete removes it')
          : clicks.length
            ? shape === 'area'
              ? l10n.t('Click to add a corner; click the first one, double-click or press Enter to close; Esc cancels')
              : l10n.t('Click to add a point; double-click or press Enter to finish; Esc cancels')
            : l10n.t('Drag to draw freehand, or click point by point');
    const pending = isStale && view !== 'sketch' ? l10n.t(' · Updating the result…') : '';
    const missing = view !== 'sketch' && !host.getPreview() ? l10n.t(' · No result yet') : '';

    status.textContent = `${hint} · ${l10n.t('Wheel zooms, right or middle drag pans')}${pending}${missing}`;
  };

  const getFitted = (): [number, number] => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const scale = Math.max(0.01, Math.min((width - 2 * FIT_MARGIN) / area[0], (height - 2 * FIT_MARGIN) / area[1]));

    return [area[0] * scale, area[1] * scale];
  };
  const fit = () => {
    const [width, height] = getFitted();

    zoom = 1;
    offset = [(canvas.clientWidth - width) / 2, (canvas.clientHeight - height) / 2];
    draw();
  };
  const getView = (): SketchView => {
    const [width, height] = getFitted();

    return {
      toScreen: ([u, v]) => [offset[0] + u * width * zoom, offset[1] + v * height * zoom],
      longerSide: Math.max(width, height) * zoom,
    };
  };
  const toShare = ([x, y]: [number, number]): SketchPoint => {
    const [width, height] = getFitted();

    return [(x - offset[0]) / (width * zoom), (y - offset[1]) / (height * zoom)];
  };
  const clampShare = ([u, v]: SketchPoint): SketchPoint => [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))];
  const toPixels = (event: PointerEvent | WheelEvent | MouseEvent): [number, number] => {
    const box = canvas.getBoundingClientRect();

    return [event.clientX - box.left, event.clientY - box.top];
  };

  const draw = () => {
    if (root.hidden) {
      return;
    }
    const ratio = window.devicePixelRatio || 1;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];

    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const shown = getView();
    const [x0, y0] = shown.toScreen([0, 0]);
    const [x1, y1] = shown.toScreen([1, 1]);
    const preview = view === 'sketch' ? undefined : host.getPreview();

    if (preview) {
      const { canvas: source, border } = preview;

      context.imageSmoothingEnabled = true;
      context.drawImage(source, border, border, source.width - 2 * border, source.height - 2 * border, x0, y0, x1 - x0, y1 - y0);
    } else {
      context.fillStyle = GROUND_COLOUR;
      context.fillRect(x0, y0, x1 - x0, y1 - y0);
      context.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      context.lineWidth = 1;
      context.beginPath();
      for (let step = 1; step < 8; step++) {
        context.moveTo(x0 + ((x1 - x0) * step) / 8, y0);
        context.lineTo(x0 + ((x1 - x0) * step) / 8, y1);
        context.moveTo(x0, y0 + ((y1 - y0) * step) / 8);
        context.lineTo(x1, y0 + ((y1 - y0) * step) / 8);
      }
      context.stroke();
    }
    context.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    context.lineWidth = 1;
    context.strokeRect(x0 - 0.5, y0 - 0.5, x1 - x0 + 1, y1 - y0 + 1);
    paintSymmetryGuides(context, sketch.symmetry, shown);
    if (view !== 'result') {
      const layer = document.createElement('canvas');

      layer.width = canvas.width;
      layer.height = canvas.height;
      const paint = layer.getContext('2d');

      if (paint) {
        paint.setTransform(ratio, 0, 0, ratio, 0, 0);
        paintSketch(paint, sketch, shown);
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = view === 'both' && preview ? Number(opacityInput.value) : 1;
        context.drawImage(layer, 0, 0);
        context.globalAlpha = 1;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
    }
    const accent = getComputedStyle(root).getPropertyValue('--vscode-focusBorder').trim() || '#3794ff';
    const chosen = getSelected();

    if (view !== 'result') {
      for (const index of selection) {
        paintSelection(context, sketch.shapes[index], shown, accent, chosen && tool === 'select' ? getScaleHandle(chosen, shown) : undefined, !!chosen && tool === 'select');
      }
    }
    if (press?.kind === 'box') {
      const { from, to } = press;

      context.setLineDash([4, 3]);
      context.lineWidth = 1;
      context.strokeStyle = accent;
      context.strokeRect(from[0], from[1], to[0] - from[0], to[1] - from[1]);
      context.setLineDash([]);
    }
    if (tool !== 'select') {
      const kind = TOOL_SHAPES[tool];
      const draft = press?.kind === 'draw' && press.isFreehand ? press.points : clicks.length && hover ? [...clicks, toShare(hover)] : clicks;
      const colour = tool === 'biome' ? getBiomeColour(biome, 1) : getShapeSwatch({ kind, [kind]: tool });

      paintDraft(context, draft, shown, colour, kind === 'area', Number(widthInput.value) * shown.longerSide);
    }
  };

  const getScaleHandle = (shape: SketchShape, shown: SketchView): [number, number] | undefined => {
    if (shape.kind === 'marker') {
      return undefined;
    }
    const points = shape.points.map(shown.toScreen);

    return [Math.max(...points.map(([x]) => x)) + 8, Math.max(...points.map(([, y]) => y)) + 8];
  };

  const findShape = (pixel: [number, number]): number | undefined => {
    const shown = getView();
    const order = sketch.shapes.map((shape, at) => ({ shape, at })).reverse();
    const marker = order.find(({ shape }) => shape.kind === 'marker' && Math.hypot(...subtract(shown.toScreen(shape.point), pixel)) <= MARKER_RADIUS + 3);
    const line = order.find(({ shape }) => shape.kind === 'line' && getLineDistance(pixel, getLineCourse(shape, shown)) <= Math.max(PICK_PIXELS, getLinePixels(shape, shown) / 2));
    const outline = order.find(
      ({ shape }) => shape.kind === 'area' && (isInsideOutline(pixel, getAreaOutline(shape, shown)) || getLineDistance(pixel, getAreaOutline(shape, shown), true) <= PICK_PIXELS),
    );

    return (marker ?? line ?? outline)?.at;
  };
  const listInBox = ([ax, ay]: [number, number], [bx, by]: [number, number]): number[] => {
    const shown = getView();
    const isInside = ([x, y]: [number, number]) => x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && y >= Math.min(ay, by) && y <= Math.max(ay, by);

    return sketch.shapes.flatMap((shape, at) =>
      (shape.kind === 'marker' ? [shown.toScreen(shape.point)] : shape.kind === 'line' ? getLineCourse(shape, shown) : getAreaOutline(shape, shown)).some(isInside) ? [at] : [],
    );
  };
  const subtract = ([ax, ay]: [number, number], [bx, by]: [number, number]): [number, number] => [ax - bx, ay - by];

  const listPartners = (index: number): { shape: number; transform: SketchTransform }[] => {
    const shape = sketch.shapes[index];
    const partners: { shape: number; transform: SketchTransform }[] = [];

    for (const transform of getSymmetryTransforms(sketch.symmetry).slice(1)) {
      const copy = transformShape(shape, transform);
      const found = sketch.shapes.findIndex((each, at) => at !== index && !partners.some((partner) => partner.shape === at) && isSameShape(each, copy));

      if (found >= 0) {
        partners.push({ shape: found, transform });
      }
    }
    return partners;
  };

  const commit = (before: LayoutSketch) => {
    done.push(before);
    done.splice(0, done.length - MAX_UNDO);
    undone.length = 0;
    changed();
  };
  const changed = () => {
    isStale = true;
    showBar();
    draw();
    host.onChange(sketch.shapes.length ? encodeLayoutSketch(sketch) : undefined);
  };
  const copySketch = (): LayoutSketch => structuredClone(sketch);
  const step = (from: LayoutSketch[], to: LayoutSketch[]) => {
    const next = from.pop();

    press = undefined;
    nudgedAt = -Infinity;
    if (next) {
      to.push(sketch);
      sketch = next;
      selection = [];
      changed();
    }
  };
  const undo = () => {
    if (clicks.length) {
      clicks = clicks.slice(0, -1);
      showBar();
      draw();
    } else {
      step(done, undone);
    }
  };
  const redo = () => {
    if (!clicks.length) {
      step(undone, done);
    }
  };

  const addShape = (shape: SketchShape) => {
    const shapes = [shape, ...listSymmetryCopies(shape, sketch.symmetry)];
    const starts = listSketchStarts(sketch).length + shapes.filter((each) => each.kind === 'marker' && each.marker === 'start').length;

    if (starts > MAX_SKETCH_STARTS) {
      host.announce(l10n.t('A map holds {0} bases at most', MAX_SKETCH_STARTS));
      return;
    }
    if (sketch.shapes.length + shapes.length > MAX_SKETCH_SHAPES) {
      host.announce(l10n.t('A sketch holds {0} shapes at most', MAX_SKETCH_SHAPES));
      return;
    }
    const before = copySketch();

    sketch = { ...sketch, shapes: [...sketch.shapes, ...shapes] };
    selection = [before.shapes.length];
    commit(before);
    host.announce(shapes.length > 1 ? l10n.t('{0} added with {1} copies', getToolLabel(tool), shapes.length - 1) : l10n.t('{0} added', getToolLabel(tool)));
  };
  const getToolLabel = (each: BoardTool) => TOOL_GROUPS.flatMap((group) => group.tools).find((entry) => entry.tool === each)?.label ?? each;

  const finishShape = (points: SketchPoint[], isFreehand: boolean) => {
    clicks = [];
    if (tool === 'select' || TOOL_SHAPES[tool] === 'marker') {
      return;
    }
    const kind = TOOL_SHAPES[tool];
    const tolerance = STROKE_TOLERANCE / Math.max(1, getView().longerSide);
    const kept = (isFreehand ? simplifyStroke(points, tolerance) : points)
      .filter((point, at, all) => !at || Math.hypot(point[0] - all[at - 1][0], point[1] - all[at - 1][1]) > tolerance)
      .slice(0, MAX_SHAPE_POINTS)
      .map(clampShare);

    if (kind === 'area') {
      if (kept.length < 3) {
        draw();
        return;
      }
      if (tool === 'biome' && !biome) {
        host.announce(l10n.t('Pick a biome first'));
        draw();
        return;
      }
      addShape({ kind: 'area', area: tool as SketchArea, points: kept, isSmooth: isFreehand, ...(tool === 'biome' ? { biome } : {}) });
    } else if (kept.length >= 2) {
      addShape({ kind: 'line', line: tool as SketchLine, points: kept, width: Number(widthInput.value) });
    } else {
      draw();
    }
  };

  const holdShapes = (shapes: readonly number[]): HeldShape[] => {
    const held: HeldShape[] = [];

    for (const shape of shapes) {
      if (!held.some((each) => each.partners.some((partner) => partner.shape === shape))) {
        held.push({ shape, base: structuredClone(sketch.shapes[shape]), partners: listPartners(shape).filter((partner) => !held.some((each) => each.shape === partner.shape)) });
      }
    }
    return held;
  };

  const placeHeld = (held: readonly HeldShape[], change: (base: SketchShape) => SketchShape) => {
    const shapes = [...sketch.shapes];

    for (const { shape, base, partners } of held) {
      const next = change(base);

      shapes[shape] = next;
      for (const partner of partners) {
        shapes[partner.shape] = transformShape(next, partner.transform);
      }
    }
    sketch = { ...sketch, shapes };
  };

  const limitMove = (held: readonly HeldShape[], [du, dv]: SketchPoint): SketchPoint => {
    const points = held.flatMap(({ base }) => listShapePoints(base));
    const limit = (move: number, values: readonly number[]) => Math.min(1 - Math.max(...values), Math.max(-Math.min(...values), move));

    return [limit(du, points.map(([u]) => u)), limit(dv, points.map(([, v]) => v))];
  };

  const applyDrag = (drag: Extract<Press, { kind: 'move' | 'point' | 'scale' }>, pixel: [number, number]) => {
    const [from, to] = [toShare(drag.from), toShare(pixel)];

    if (drag.kind === 'move') {
      const [du, dv] = limitMove(drag.held, [to[0] - from[0], to[1] - from[1]]);

      placeHeld(drag.held, (base) => transformShape(base, ([u, v]) => [u + du, v + dv]));
    } else if (drag.kind === 'point') {
      placeHeld(drag.held, (base) => (base.kind === 'marker' ? base : { ...base, points: base.points.map((point, at) => (at === drag.point ? clampShare(to) : point)) }));
    } else {
      placeHeld(drag.held, (base) => {
        const points = listShapePoints(base);
        const middle: SketchPoint = [(Math.min(...points.map(([u]) => u)) + Math.max(...points.map(([u]) => u))) / 2, (Math.min(...points.map(([, v]) => v)) + Math.max(...points.map(([, v]) => v))) / 2];
        const factor = Math.max(0.05, Math.hypot(to[0] - middle[0], to[1] - middle[1]) / Math.max(1e-6, Math.hypot(from[0] - middle[0], from[1] - middle[1])));

        return transformShape(base, ([u, v]) => [middle[0] + (u - middle[0]) * factor, middle[1] + (v - middle[1]) * factor]);
      });
    }
  };

  const deleteSelected = () => {
    if (!selection.length) {
      return;
    }
    const before = copySketch();
    const gone = new Set(selection.flatMap((index) => [index, ...listPartners(index).map((partner) => partner.shape)]));

    sketch = { ...sketch, shapes: sketch.shapes.filter((_, at) => !gone.has(at)) };
    selection = [];
    commit(before);
    host.announce(gone.size > 1 ? l10n.t('{0} shapes deleted', gone.size) : l10n.t('Shape deleted'));
  };

  const nudge = (columns: number, rows: number, time: number) => {
    const held = holdShapes(selection);
    const [du, dv] = limitMove(held, [columns / area[0], rows / area[1]]);
    const before = copySketch();

    placeHeld(held, (base) => transformShape(base, ([u, v]) => [u + du, v + dv]));
    if (time - nudgedAt < NUDGE_PAUSE) {
      changed();
    } else {
      commit(before);
    }
    nudgedAt = time;
  };

  const holdSelection = (kind: 'move' | 'point' | 'scale', from: [number, number], point?: number): Press => ({ kind, from, held: holdShapes(selection), point, before: copySketch(), isMoved: false });

  const pressSelect = (pixel: [number, number], isAdding: boolean): Press | undefined => {
    const shown = getView();
    const chosen = getSelected();
    const handle = chosen && chosen.kind !== 'marker' ? chosen.points.findIndex((point) => Math.max(...subtract(shown.toScreen(point), pixel).map(Math.abs)) <= HANDLE_RADIUS + 2) : -1;
    const scale = chosen && getScaleHandle(chosen, shown);

    if (scale && Math.hypot(...subtract(scale, pixel)) <= HANDLE_RADIUS + 3) {
      return holdSelection('scale', pixel);
    }
    if (handle >= 0) {
      return holdSelection('point', pixel, handle);
    }
    const found = findShape(pixel);

    if (found === undefined) {
      const kept = isAdding ? selection : [];

      selection = kept;
      return { kind: 'box', from: pixel, to: pixel, kept };
    }
    if (isAdding) {
      selection = selection.includes(found) ? selection.filter((each) => each !== found) : [...selection, found];
      return undefined;
    }
    selection = selection.includes(found) ? selection : [found];
    return holdSelection('move', pixel);
  };

  const findMarker = (pixel: [number, number]) => {
    const found = findShape(pixel);

    return found !== undefined && sketch.shapes[found].kind === 'marker' ? found : undefined;
  };

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    canvas.focus();
    const pixel = toPixels(event);

    if (event.button === 1 || event.button === 2 || (event.button === 0 && isSpaceHeld)) {
      press = { kind: 'pan', from: pixel, offset: [...offset] };
    } else if (event.button !== 0) {
      return;
    } else if (tool === 'select') {
      press = pressSelect(pixel, event.shiftKey || event.ctrlKey || event.metaKey);
      showBar();
    } else if (TOOL_SHAPES[tool] === 'marker') {
      const found = findMarker(pixel);

      if (found === undefined) {
        addShape({ kind: 'marker', marker: tool as SketchMarker, point: clampShare(toShare(pixel)) });
        return;
      }
      selection = [found];
      press = holdSelection('move', pixel);
      showBar();
    } else {
      press = { kind: 'draw', from: pixel, points: [toShare(pixel)], isFreehand: false };
    }
    if (press) {
      canvas.setPointerCapture(event.pointerId);
    }
    draw();
  });
  canvas.addEventListener('pointermove', (event) => {
    const pixel = toPixels(event);

    hover = pixel;
    if (!press) {
      const isOverShape = tool === 'select' ? findShape(pixel) !== undefined : TOOL_SHAPES[tool] === 'marker' && findMarker(pixel) !== undefined;

      canvas.style.cursor = isSpaceHeld ? 'grab' : isOverShape ? 'move' : tool === 'select' ? 'default' : 'crosshair';
      if (clicks.length) {
        draw();
      }
      return;
    }
    const travelled = Math.hypot(...subtract(pixel, press.from)) > DRAG_PIXELS;

    if (press.kind === 'box') {
      const { kept, from } = press;

      press.to = pixel;
      selection = travelled ? [...new Set([...kept, ...listInBox(from, pixel)])] : kept;
      showBar();
    } else if (press.kind === 'pan') {
      offset = [press.offset[0] + pixel[0] - press.from[0], press.offset[1] + pixel[1] - press.from[1]];
    } else if (press.kind === 'draw') {
      press.isFreehand ||= travelled && !clicks.length;
      if (press.isFreehand) {
        press.points.push(toShare(pixel));
      }
    } else if (press.isMoved || travelled) {
      press.isMoved = true;
      applyDrag(press, pixel);
    }
    draw();
  });
  const release = (event: PointerEvent) => {
    const finished = press;

    press = undefined;
    if (!finished) {
      return;
    }
    if (finished.kind === 'draw') {
      if (finished.isFreehand) {
        finishShape(finished.points, true);
        return;
      }
      if (event.type === 'pointercancel') {
        return;
      }
      const point = toShare(toPixels(event));
      const first = clicks[0];
      const isClosing = TOOL_SHAPES[tool as Exclude<BoardTool, 'select'>] === 'area' && clicks.length >= 3 && Math.hypot(...subtract(getView().toScreen(first), toPixels(event))) <= CLOSE_PIXELS;

      if (isClosing) {
        finishShape(clicks, false);
      } else {
        clicks = [...clicks, point];
        showStatus();
        draw();
      }
    } else if (finished.kind === 'pan') {
      const pixel = toPixels(event);
      const found = event.button === 2 && Math.hypot(...subtract(pixel, finished.from)) <= DRAG_PIXELS ? findShape(pixel) : undefined;

      if (found !== undefined) {
        pickTool('select');
        selection = selection.includes(found) ? selection : [found];
        showBar();
        draw();
      }
    } else if (finished.kind === 'box') {
      draw();
    } else if (finished.isMoved) {
      commit(finished.before);
    }
  };

  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => {
    hover = undefined;
  });
  canvas.addEventListener('dblclick', (event) => {
    event.preventDefault();
    if (clicks.length >= 2) {
      finishShape(clicks.slice(0, -1), false);
    }
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const pixel = toPixels(event);
      const next = Math.min(ZOOMS[1], Math.max(ZOOMS[0], zoom * Math.exp(-event.deltaY * 0.0015)));

      offset = [pixel[0] - ((pixel[0] - offset[0]) * next) / zoom, pixel[1] - ((pixel[1] - offset[1]) * next) / zoom];
      zoom = next;
      draw();
    },
    { passive: false },
  );
  const takeKey = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    const target = event.target instanceof HTMLElement ? event.target : undefined;
    const isTyping = !!target?.closest('textarea, input:not([type=range]):not([type=checkbox]):not([type=radio]), [contenteditable=true]');
    const isCommand = event.ctrlKey || event.metaKey;
    const isOnBoard = !target || target === canvas || target === document.body || target === root;
    const isOnButton = !!target && root.contains(target) && !!target.closest('button');

    if (isTyping || event.altKey) {
      return;
    }
    const take = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    if (isCommand && (key === 'z' || key === 'y')) {
      take();
      if (key === 'y' || event.shiftKey) {
        redo();
      } else {
        undo();
      }
    } else if (isCommand && key === 'a' && (isOnBoard || isOnButton)) {
      take();
      pickTool('select');
      selection = sketch.shapes.map((_, at) => at);
      showBar();
      draw();
    } else if (isCommand) {
      return;
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && (selection.length || isOnBoard)) {
      take();
      deleteSelected();
    } else if (event.key === 'Escape') {
      take();
      if (clicks.length) {
        clicks = [];
      } else if (selection.length) {
        selection = [];
      } else if (tool !== 'select') {
        pickTool('select');
      }
      showBar();
      draw();
    } else if (isOnBoard && event.key === 'Enter' && clicks.length) {
      take();
      finishShape(clicks, false);
    } else if (isOnBoard && event.key === ' ') {
      take();
      isSpaceHeld = true;
    } else if (!isOnBoard && !isOnButton) {
      if (event.key.length === 1) {
        event.stopImmediatePropagation();
      }
    } else if (key === 'v') {
      take();
      pickTool('select');
    } else if (event.key.startsWith('Arrow') && selection.length) {
      const cells = event.shiftKey ? 5 : 1;

      take();
      nudge(key === 'arrowleft' ? -cells : key === 'arrowright' ? cells : 0, key === 'arrowup' ? -cells : key === 'arrowdown' ? cells : 0, event.timeStamp);
    } else if (event.key.length === 1 && event.key !== ' ') {
      event.stopImmediatePropagation();
    }
  };

  window.addEventListener('keyup', (event) => {
    if (event.key === ' ') {
      isSpaceHeld = false;
    }
  });
  symmetrySelect.onchange = () => {
    const before = copySketch();

    sketch = { ...sketch, symmetry: symmetrySelect.value as SketchSymmetry };
    commit(before);
  };
  widthInput.oninput = () => {
    if (getSelected()?.kind === 'line') {
      const shapes = [...sketch.shapes];
      const index = selection[0];
      const partners = listPartners(index);

      shapes[index] = { ...(shapes[index] as Extract<SketchShape, { kind: 'line' }>), width: Number(widthInput.value) };
      partners.forEach((partner) => (shapes[partner.shape] = { ...(shapes[partner.shape] as Extract<SketchShape, { kind: 'line' }>), width: Number(widthInput.value) }));
      sketch = { ...sketch, shapes };
      draw();
    }
  };
  let widthBefore: LayoutSketch | undefined;

  widthInput.onpointerdown = () => (widthBefore = copySketch());
  widthInput.onchange = () => {
    if (getSelected()?.kind === 'line') {
      commit(widthBefore ?? copySketch());
    }
    widthBefore = undefined;
  };
  opacityInput.oninput = () => draw();
  deleteButton.onclick = deleteSelected;
  undoButton.onclick = undo;
  redoButton.onclick = redo;
  fitButton.onclick = fit;
  doneButton.onclick = () => host.onClose();
  new ResizeObserver(() => fit()).observe(canvas);

  const showBiomes = () => {
    biomeChips.replaceChildren(
      ...biomes.map((choice) => {
        const chip = element('button', choice.label, 'sketch-biome');

        chip.type = 'button';
        chip.setAttribute('role', 'radio');
        chip.setAttribute('aria-checked', String(choice.id === biome));
        chip.style.setProperty('--swatch', getBiomeColour(choice.id, 1));
        chip.onclick = () => {
          biome = choice.id;
          showBiomes();
        };
        return chip;
      }),
    );
  };

  showBar();

  return {
    element: root,
    open() {
      root.hidden = false;
      view = host.getPreview() ? 'both' : 'sketch';
      showBar();
      fit();
      canvas.focus();
      takeKeys = takeKey;
    },
    close() {
      root.hidden = true;
      press = undefined;
      clicks = [];
      isSpaceHeld = false;
      takeKeys = undefined;
    },
    isOpen: () => !root.hidden,
    setArea(width, height) {
      if (width !== area[0] || height !== area[1]) {
        area = [Math.max(1, width), Math.max(1, height)];
        fit();
      }
    },
    setSketch(next) {
      const taken = (next && decodeLayoutSketch(next)) ?? createLayoutSketch(sketch.symmetry);

      if (JSON.stringify(encodeLayoutSketch(taken)) === JSON.stringify(encodeLayoutSketch(sketch))) {
        return;
      }
      sketch = taken;
      selection = [];
      done.length = 0;
      undone.length = 0;
      showBar();
      draw();
    },
    replaceSketch(next) {
      const before = copySketch();

      sketch = next;
      selection = [];
      commit(before);
    },
    getSketch: () => sketch,
    setBiomes(choices) {
      biomes = choices;
      biome = choices.some((choice) => choice.id === biome) ? biome : (choices[0]?.id ?? '');
      showBiomes();
    },
    takePreview() {
      isStale = false;
      showStatus();
      draw();
    },
  };
};
