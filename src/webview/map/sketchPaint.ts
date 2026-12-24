import type { LayoutSketch, SketchArea, SketchLine, SketchMarker, SketchShape, SketchSymmetry } from '../../game/mapgen/sketch/layoutSketch';
import { smoothOutline, smoothStroke, type SketchPoint } from '../../game/mapgen/sketch/sketchGeometry';
import { PLAYER_COLOURS } from './generator/previewDraw';

export interface SketchView {
  toScreen(point: SketchPoint): [number, number];
  longerSide: number;
}

export const MARKER_RADIUS = 11;

export const HANDLE_RADIUS = 5;

const AREA_COLOURS: Readonly<Record<Exclude<SketchArea, 'biome'>, { fill: string; line: string }>> = {
  water: { fill: 'rgb(48, 118, 228)', line: 'rgb(24, 70, 170)' },
  high: { fill: 'rgb(196, 142, 72)', line: 'rgb(130, 82, 30)' },
  low: { fill: 'rgb(122, 150, 96)', line: 'rgb(78, 104, 56)' },
  mountains: { fill: 'rgb(128, 126, 130)', line: 'rgb(62, 60, 64)' },
  forest: { fill: 'rgb(34, 112, 52)', line: 'rgb(16, 70, 28)' },
};

const LINE_COLOURS: Readonly<Record<SketchLine, { band: string; middle: string }>> = {
  path: { band: 'rgba(238, 216, 160, 0.7)', middle: 'rgba(255, 255, 255, 0.9)' },
  river: { band: 'rgba(58, 156, 240, 0.9)', middle: 'rgba(190, 230, 255, 0.6)' },
  cliff: { band: 'rgb(36, 28, 22)', middle: 'rgb(36, 28, 22)' },
};

const MARKER_COLOURS: Readonly<Record<Exclude<SketchMarker, 'start'>, string>> = {
  choke: 'rgb(230, 90, 60)',
  ramp: 'rgb(214, 170, 90)',
  outpost: 'rgb(240, 200, 60)',
  signalFire: 'rgb(255, 140, 50)',
  inn: 'rgb(200, 140, 230)',
  harbour: 'rgb(90, 200, 230)',
  tower: 'rgb(200, 200, 205)',
  lair: 'rgb(200, 60, 60)',
  farm: 'rgb(150, 210, 90)',
};

export const getBiomeColour = (id: string, alpha: number): string => {
  let hash = 0;

  for (const character of id) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return `hsla(${hash % 360}, 70%, 60%, ${alpha})`;
};

export const getShapeSwatch = (shape: Pick<SketchShape, 'kind'> & { area?: SketchArea; line?: SketchLine; marker?: SketchMarker }): string =>
  shape.kind === 'area'
    ? shape.area === 'biome'
      ? 'rgb(220, 200, 110)'
      : AREA_COLOURS[shape.area as Exclude<SketchArea, 'biome'>].fill
    : shape.kind === 'line'
      ? LINE_COLOURS[shape.line!].band
      : shape.marker === 'start'
        ? PLAYER_COLOURS[0]
        : MARKER_COLOURS[shape.marker as Exclude<SketchMarker, 'start'>];

const patterns = new WeakMap<CanvasRenderingContext2D, Partial<Record<SketchArea, CanvasPattern | null>>>();

const getPattern = (context: CanvasRenderingContext2D, area: SketchArea): CanvasPattern | undefined => {
  const made = patterns.get(context) ?? {};

  patterns.set(context, made);
  if (!(area in made)) {
    const tile = document.createElement('canvas');
    const paint = tile.getContext('2d');

    tile.width = 14;
    tile.height = 14;
    if (paint) {
      paint.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      paint.fillStyle = 'rgba(0, 0, 0, 0.3)';
      paint.lineWidth = 1.5;
      if (area === 'high') {
        paint.beginPath();
        paint.moveTo(0, 14);
        paint.lineTo(14, 0);
        paint.stroke();
      } else if (area === 'mountains') {
        paint.beginPath();
        paint.moveTo(2, 11);
        paint.lineTo(7, 3);
        paint.lineTo(12, 11);
        paint.stroke();
      } else if (area === 'forest') {
        paint.beginPath();
        paint.arc(4, 4, 2.5, 0, Math.PI * 2);
        paint.arc(11, 11, 2.5, 0, Math.PI * 2);
        paint.fill();
      }
    }
    made[area] = area === 'high' || area === 'mountains' || area === 'forest' ? context.createPattern(tile, 'repeat') : null;
  }
  return made[area] ?? undefined;
};

const tracePath = (context: CanvasRenderingContext2D, points: readonly [number, number][], isClosed: boolean) => {
  context.beginPath();
  points.forEach(([x, y], at) => (at ? context.lineTo(x, y) : context.moveTo(x, y)));
  if (isClosed) {
    context.closePath();
  }
};

export const getAreaOutline = (shape: Extract<SketchShape, { kind: 'area' }>, view: SketchView): [number, number][] =>
  (shape.isSmooth ? smoothOutline(shape.points) : shape.points).map(view.toScreen);

export const getLineCourse = (shape: Extract<SketchShape, { kind: 'line' }>, view: SketchView): [number, number][] => smoothStroke(shape.points).map(view.toScreen);

export const getLinePixels = (shape: Extract<SketchShape, { kind: 'line' }>, view: SketchView): number => Math.max(shape.line === 'cliff' ? 3 : 4, shape.width * view.longerSide);

const paintArea = (context: CanvasRenderingContext2D, shape: Extract<SketchShape, { kind: 'area' }>, view: SketchView) => {
  const outline = getAreaOutline(shape, view);
  const colours = shape.area === 'biome' ? { fill: getBiomeColour(shape.biome ?? '', 1), line: getBiomeColour(shape.biome ?? '', 1) } : AREA_COLOURS[shape.area];
  const pattern = getPattern(context, shape.area);

  tracePath(context, outline, true);
  context.globalAlpha = shape.area === 'biome' ? 0.3 : shape.area === 'low' ? 0.5 : 0.62;
  context.fillStyle = colours.fill;
  context.fill();
  if (pattern) {
    context.globalAlpha = 1;
    context.fillStyle = pattern;
    context.fill();
  }
  context.globalAlpha = 1;
  context.lineWidth = shape.area === 'high' || shape.area === 'mountains' ? 2.5 : 1.5;
  context.strokeStyle = colours.line;
  context.setLineDash(shape.area === 'biome' || shape.area === 'low' ? [6, 4] : []);
  context.stroke();
  context.setLineDash([]);
};

const paintLine = (context: CanvasRenderingContext2D, shape: Extract<SketchShape, { kind: 'line' }>, view: SketchView) => {
  const course = getLineCourse(shape, view);
  const width = getLinePixels(shape, view);
  const colours = LINE_COLOURS[shape.line];

  context.lineCap = 'round';
  context.lineJoin = 'round';
  tracePath(context, course, false);
  context.lineWidth = width;
  context.strokeStyle = colours.band;
  context.stroke();
  if (shape.line === 'path') {
    context.setLineDash([8, 6]);
    context.lineWidth = 1.5;
    context.strokeStyle = colours.middle;
    context.stroke();
    context.setLineDash([]);
  } else if (shape.line === 'cliff') {
    context.beginPath();
    let carried = 0;

    for (let at = 1; at < course.length; at++) {
      const [[ax, ay], [bx, by]] = [course[at - 1], course[at]];
      const length = Math.hypot(bx - ax, by - ay);

      for (let along = 8 - carried; along < length; along += 8) {
        const [x, y] = [ax + ((bx - ax) * along) / length, ay + ((by - ay) * along) / length];
        const [nx, ny] = [(by - ay) / length, -(bx - ax) / length];

        context.moveTo(x, y);
        context.lineTo(x + nx * (width / 2 + 5), y + ny * (width / 2 + 5));
      }
      carried = (carried + length) % 8;
    }
    context.lineWidth = 1.5;
    context.stroke();
  }
  context.lineCap = 'butt';
};

const paintGlyph = (context: CanvasRenderingContext2D, marker: Exclude<SketchMarker, 'start'>) => {
  context.beginPath();
  switch (marker) {
    case 'choke':
      context.arc(-9, 0, 6, -Math.PI / 3, Math.PI / 3);
      context.moveTo(9 + 6 * Math.cos((2 * Math.PI) / 3), 6 * Math.sin((2 * Math.PI) / 3));
      context.arc(9, 0, 6, (2 * Math.PI) / 3, (4 * Math.PI) / 3);
      break;
    case 'ramp':
      context.moveTo(-5, 1);
      context.lineTo(0, -4);
      context.lineTo(5, 1);
      context.moveTo(-5, 5);
      context.lineTo(0, 0);
      context.lineTo(5, 5);
      break;
    case 'outpost':
      context.moveTo(-3, 6);
      context.lineTo(-3, -6);
      context.lineTo(5, -3);
      context.lineTo(-3, 0);
      break;
    case 'signalFire':
      context.moveTo(-6, 6);
      context.lineTo(6, 6);
      context.moveTo(0, 3);
      context.quadraticCurveTo(-7, -1, 0, -7);
      context.quadraticCurveTo(7, -1, 0, 3);
      break;
    case 'harbour':
      context.moveTo(0, -4);
      context.lineTo(0, 6);
      context.moveTo(-3, -1);
      context.lineTo(3, -1);
      context.moveTo(-6, 1);
      context.quadraticCurveTo(-5, 6, 0, 6);
      context.quadraticCurveTo(5, 6, 6, 1);
      context.moveTo(1.5, -5.5);
      context.arc(0, -5.5, 1.5, 0, Math.PI * 2);
      break;
    case 'tower':
      context.moveTo(-3, 6);
      context.lineTo(-3, -2);
      context.lineTo(-5, -2);
      context.lineTo(-5, -6);
      context.lineTo(-2, -6);
      context.lineTo(-2, -4);
      context.lineTo(2, -4);
      context.lineTo(2, -6);
      context.lineTo(5, -6);
      context.lineTo(5, -2);
      context.lineTo(3, -2);
      context.lineTo(3, 6);
      context.closePath();
      break;
    case 'inn':
      context.moveTo(-5, 5);
      context.lineTo(-5, -1);
      context.lineTo(0, -6);
      context.lineTo(5, -1);
      context.lineTo(5, 5);
      context.closePath();
      break;
    case 'lair':
      context.moveTo(-6, 5);
      context.quadraticCurveTo(0, -12, 6, 5);
      context.moveTo(-2, 5);
      context.quadraticCurveTo(0, -1, 2, 5);
      break;
    case 'farm':
      for (const y of [-4, 0, 4]) {
        context.moveTo(-5, y);
        context.lineTo(5, y);
      }
      break;
  }
  context.stroke();
};

const paintMarker = (context: CanvasRenderingContext2D, shape: Extract<SketchShape, { kind: 'marker' }>, view: SketchView, player: number) => {
  const [x, y] = view.toScreen(shape.point);

  context.save();
  context.translate(x, y);
  context.beginPath();
  context.arc(0, 0, MARKER_RADIUS + (shape.marker === 'start' ? 3 : 0), 0, Math.PI * 2);
  context.fillStyle = shape.marker === 'start' ? (PLAYER_COLOURS[player] ?? '#ffffff') : 'rgba(20, 20, 20, 0.85)';
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = shape.marker === 'start' ? 'rgb(20, 20, 20)' : MARKER_COLOURS[shape.marker];
  context.stroke();
  if (shape.marker === 'start') {
    context.fillStyle = 'rgb(20, 20, 20)';
    context.font = 'bold 13px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(player + 1), 0, 1);
  } else {
    context.lineWidth = 1.8;
    context.strokeStyle = MARKER_COLOURS[shape.marker];
    paintGlyph(context, shape.marker);
  }
  context.restore();
};

export const paintSketch = (context: CanvasRenderingContext2D, sketch: LayoutSketch, view: SketchView): void => {
  for (const shape of sketch.shapes) {
    if (shape.kind === 'area') {
      paintArea(context, shape, view);
    }
  }
  for (const shape of sketch.shapes) {
    if (shape.kind === 'line') {
      paintLine(context, shape, view);
    }
  }
  let player = 0;

  for (const shape of sketch.shapes) {
    if (shape.kind === 'marker') {
      paintMarker(context, shape, view, shape.marker === 'start' ? player++ : -1);
    }
  }
};

export const paintSelection = (context: CanvasRenderingContext2D, shape: SketchShape, view: SketchView, accent: string, scaleHandle: [number, number] | undefined, hasHandles = true): void => {
  context.lineWidth = 2;
  context.strokeStyle = accent;
  if (shape.kind === 'marker') {
    const [x, y] = view.toScreen(shape.point);

    context.beginPath();
    context.arc(x, y, MARKER_RADIUS + 6, 0, Math.PI * 2);
    context.stroke();
    return;
  }
  tracePath(context, shape.kind === 'area' ? getAreaOutline(shape, view) : getLineCourse(shape, view), shape.kind === 'area');
  context.setLineDash([5, 3]);
  context.stroke();
  context.setLineDash([]);
  for (const point of hasHandles ? shape.points : []) {
    const [x, y] = view.toScreen(point);

    context.fillStyle = '#ffffff';
    context.fillRect(x - HANDLE_RADIUS, y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
    context.strokeRect(x - HANDLE_RADIUS, y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
  }
  if (scaleHandle) {
    context.beginPath();
    context.arc(scaleHandle[0], scaleHandle[1], HANDLE_RADIUS + 1, 0, Math.PI * 2);
    context.fillStyle = accent;
    context.fill();
    context.strokeStyle = '#ffffff';
    context.stroke();
  }
};

export const paintSymmetryGuides = (context: CanvasRenderingContext2D, symmetry: SketchSymmetry, view: SketchView): void => {
  if (symmetry === 'none') {
    return;
  }
  context.save();
  context.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  context.lineWidth = 1;
  context.setLineDash([10, 6]);
  context.beginPath();
  if (symmetry === 'mirrorX' || symmetry === 'mirrorY') {
    const [from, to]: SketchPoint[] = symmetry === 'mirrorX' ? [[0.5, 0], [0.5, 1]] : [[0, 0.5], [1, 0.5]];

    context.moveTo(...view.toScreen(from));
    context.lineTo(...view.toScreen(to));
  } else {
    const turns = Number(symmetry.slice(-1));

    for (let turn = 0; turn < turns; turn++) {
      const angle = -Math.PI / 4 + (2 * Math.PI * turn) / turns + Math.PI / turns;

      context.moveTo(...view.toScreen([0.5, 0.5]));
      context.lineTo(...view.toScreen([0.5 + 0.75 * Math.cos(angle), 0.5 + 0.75 * Math.sin(angle)]));
    }
  }
  context.stroke();
  context.restore();
};

export const paintDraft = (context: CanvasRenderingContext2D, points: readonly SketchPoint[], view: SketchView, colour: string, isArea: boolean, width: number): void => {
  if (!points.length) {
    return;
  }
  const screen = points.map(view.toScreen);

  context.lineCap = 'round';
  context.lineJoin = 'round';
  tracePath(context, screen, false);
  context.lineWidth = isArea ? 2 : Math.max(3, width);
  context.strokeStyle = colour;
  context.globalAlpha = isArea ? 1 : 0.8;
  context.stroke();
  context.globalAlpha = 1;
  if (isArea && screen.length > 2) {
    context.setLineDash([4, 4]);
    tracePath(context, [screen[screen.length - 1], screen[0]], false);
    context.stroke();
    context.setLineDash([]);
  }
  for (const [x, y] of screen.length < 40 ? screen : []) {
    context.fillStyle = colour;
    context.fillRect(x - 3, y - 3, 6, 6);
  }
  context.lineCap = 'butt';
};
