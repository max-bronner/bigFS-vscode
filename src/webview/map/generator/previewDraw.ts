import { CELL_SIZE } from '../../../formats/map/mapGround';
import type { GeneratorPlanPreview, GeneratorPreview, PreviewPlan } from '../../../game/mapgen/generatorBackend';

const ROLE_DOTS: Partial<Record<string, { colour: string; size: number }>> = {
  tree: { colour: 'rgba(20, 70, 25, 0.95)', size: 2 },
  deadTree: { colour: 'rgba(90, 70, 45, 0.95)', size: 2 },
  undergrowth: { colour: 'rgba(70, 140, 50, 0.9)', size: 1 },
  reed: { colour: 'rgba(120, 160, 70, 0.9)', size: 1 },
  rock: { colour: 'rgba(170, 170, 165, 0.95)', size: 2 },
  waterStone: { colour: 'rgba(150, 150, 150, 0.95)', size: 1 },
  ruin: { colour: 'rgba(200, 160, 90, 0.95)', size: 2 },
  house: { colour: '#c98f5a', size: 3 },
  camp: { colour: '#a86a5a', size: 2 },
  spray: { colour: 'rgba(255, 255, 255, 0.95)', size: 2 },
  tower: { colour: '#c9a6ff', size: 6 },
  critter: { colour: 'rgba(240, 225, 190, 0.95)', size: 2 },
  waterLife: { colour: 'rgba(190, 230, 255, 0.9)', size: 1 },
  creep: { colour: '#e5484d', size: 7 },
  capture: { colour: '#f5c518', size: 7 },
  flag: { colour: '#ffffff', size: 3 },
};

const IMPASSABLE_TINT: [number, number, number, number] = [170, 50, 40, 0.35];

const RAMP: readonly [number, number, number][] = [
  [86, 120, 64],
  [120, 140, 72],
  [150, 138, 92],
  [168, 160, 150],
  [236, 236, 236],
];

export const PLAYER_COLOURS: readonly string[] = ['#e5484d', '#3e8ed0', '#46a758', '#f5d90a', '#8e4ec6', '#f76b15', '#12a594', '#d6409f'];

const ROLE_COLOURS: Readonly<Record<string, readonly [number, number, number]>> = {
  base: [90, 170, 90],
  expansion: [170, 200, 80],
  contested: [220, 180, 70],
  flank: [120, 150, 110],
  wild: [130, 100, 85],
  water: [60, 110, 210],
  highland: [175, 160, 140],
  open: [150, 185, 130],
};

const RIM_COLOURS: Readonly<Record<string, readonly [number, number, number]>> = {
  cliff: [40, 20, 20],
  steepBank: [120, 60, 30],
  brokenCliff: [90, 30, 60],
  slopeBand: [230, 230, 160],
  steppedTerraces: [20, 40, 90],
  woodedBank: [20, 90, 30],
};

const PLAN_TINTS: readonly (readonly [number, number, number])[] = [
  [255, 60, 60],
  [60, 90, 255],
  [255, 220, 40],
  [40, 220, 220],
  [220, 60, 220],
  [255, 140, 30],
  [140, 255, 80],
  [255, 255, 255],
];

const PLAN_COVER = 0.45;

export interface PreviewDrawOptions {
  farmRadius?: number;
  isPlanShown?: boolean;
}

const getPlanColour = (plan: PreviewPlan, at: number): readonly number[] => {
  const rim = plan.rims[at];

  if (rim) {
    return RIM_COLOURS[plan.rimNames[rim - 1]] ?? [0, 0, 0];
  }
  const region = plan.labels[at];
  const owner = plan.owners[region];
  const top = plan.layerCount - 1;
  let colour: number[] = [...(ROLE_COLOURS[plan.roleNames[plan.roles[region]]] ?? [128, 128, 128])];

  if (owner >= 0) {
    colour = colour.map((channel, index) => channel * 0.7 + PLAN_TINTS[owner % PLAN_TINTS.length][index] * 0.3);
  }
  if (top > 0) {
    colour = colour.map((channel) => channel * (0.6 + (0.4 * plan.layers[region]) / top));
  }
  return colour;
};

const drawPlanLines = (context: CanvasRenderingContext2D, plan: PreviewPlan, toCanvas: (point: [number, number]) => [number, number]): void => {
  const trace = (points: readonly [number, number][], isClosed: boolean) => {
    context.beginPath();
    points.forEach((point, at) => {
      const [x, y] = toCanvas(point);

      if (at) {
        context.lineTo(x, y);
      } else {
        context.moveTo(x, y);
      }
    });
    if (isClosed) {
      context.closePath();
    }
    context.stroke();
  };

  context.lineWidth = 1.5;
  context.setLineDash([5, 3]);
  context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  plan.routes.forEach((route) => trace(route, false));
  context.setLineDash([]);
  context.strokeStyle = 'rgb(255, 120, 0)';
  plan.ramps.forEach((ramp) => trace(ramp, true));
};

export const drawPlanPreview = (canvas: HTMLCanvasElement, preview: GeneratorPlanPreview): void => {
  const { width, height, border, plan } = preview;

  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d')!;
  const image = context.createImageData(width, height);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const pixel = ((height - 1 - row) * width + column) * 4;
      const isInPlay = column >= border && row >= border && column < width - border && row < height - border;
      const colour = getPlanColour(plan, row * width + column);

      for (let channel = 0; channel < 3; channel++) {
        image.data[pixel + channel] = colour[channel] * (isInPlay ? 1 : 0.4);
      }
      image.data[pixel + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  const toCanvas = ([x, y]: [number, number]): [number, number] => [x / CELL_SIZE + border, height - 1 - (y / CELL_SIZE + border)];

  drawPlanLines(context, plan, toCanvas);
  drawStarts(context, preview.starts, toCanvas);
};

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const drawPreview = (canvas: HTMLCanvasElement, preview: GeneratorPreview, options: PreviewDrawOptions = {}): void => {
  const { width, height, border, samples, heightStep } = preview;
  const plan = options.isPlanShown ? preview.plan : undefined;

  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d')!;
  const image = context.createImageData(width, height);
  let low = Infinity;
  let high = -Infinity;

  for (const sample of samples) {
    low = Math.min(low, sample);
    high = Math.max(high, sample);
  }

  const span = Math.max(high - low, 1);

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const at = row * width + column;
      const left = samples[row * width + Math.max(column - 1, 0)];
      const right = samples[row * width + Math.min(column + 1, width - 1)];
      const south = samples[Math.max(row - 1, 0) * width + column];
      const north = samples[Math.min(row + 1, height - 1) * width + column];
      const dx = ((right - left) * heightStep) / (2 * CELL_SIZE);
      const dy = ((north - south) * heightStep) / (2 * CELL_SIZE);
      const shade = Math.min(1.25, Math.max(0.45, 0.9 + (-dx + dy) * 0.9));
      const level = ((samples[at] - low) / span) * (RAMP.length - 1);
      const step = Math.min(Math.floor(level), RAMP.length - 2);
      const t = level - step;
      const pixel = ((height - 1 - row) * width + column) * 4;

      for (let channel = 0; channel < 3; channel++) {
        image.data[pixel + channel] = Math.min(255, mix(RAMP[step][channel], RAMP[step + 1][channel], t) * shade);
      }
      if (plan) {
        const colour = getPlanColour(plan, at);

        for (let channel = 0; channel < 3; channel++) {
          image.data[pixel + channel] = mix(image.data[pixel + channel], colour[channel], PLAN_COVER);
        }
      }
      if (preview.planes[at]) {
        for (let channel = 0; channel < 3; channel++) {
          image.data[pixel + channel] = mix(image.data[pixel + channel], IMPASSABLE_TINT[channel], IMPASSABLE_TINT[3]);
        }
      }
      image.data[pixel + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  const toCanvas = ([x, y]: [number, number]): [number, number] => [x / CELL_SIZE + border, height - 1 - (y / CELL_SIZE + border)];
  const trace = (points: readonly [number, number][], isClosed: boolean) => {
    context.beginPath();
    points.forEach((point, at) => {
      const [x, y] = toCanvas(point);

      if (at) {
        context.lineTo(x, y);
      } else {
        context.moveTo(x, y);
      }
    });
    if (isClosed) {
      context.closePath();
    }
  };
  const circle = ([x, y]: [number, number], radius: number) => {
    const [cx, cy] = toCanvas([x, y]);

    context.beginPath();
    context.arc(cx, cy, radius / CELL_SIZE, 0, 2 * Math.PI);
  };

  context.fillStyle = 'rgba(48, 98, 168, 0.85)';
  context.strokeStyle = 'rgba(150, 200, 255, 0.9)';
  context.lineWidth = 1;
  for (const outline of preview.water) {
    trace(outline, true);
    context.fill('evenodd');
    context.stroke();
  }

  for (const quad of preview.rivers) {
    trace(quad, true);
    context.fill();
  }

  const { xs, ys, roles } = preview.objects;

  for (const pass of [0, 1]) {
    for (let at = 0; at < roles.length; at++) {
      const dot = ROLE_DOTS[preview.roleNames[roles[at]]];

      if (dot && (dot.size >= 3 ? 1 : 0) === pass) {
        const [x, y] = toCanvas([xs[at], ys[at]]);

        context.fillStyle = dot.colour;
        context.fillRect(Math.round(x - dot.size / 2), Math.round(y - dot.size / 2), dot.size, dot.size);
      }
    }
  }

  context.strokeStyle = 'rgba(255, 236, 190, 0.55)';
  context.lineWidth = 2;
  for (const path of preview.paths) {
    trace(path, false);
    context.stroke();
  }
  if (plan) {
    drawPlanLines(context, plan, toCanvas);
  }

  context.strokeStyle = 'rgba(255, 220, 90, 0.7)';
  context.lineWidth = 1;
  context.setLineDash([4, 4]);
  context.strokeRect(border, border, width - 2 * border - 1, height - 2 * border - 1);

  context.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  for (const farm of preview.farms) {
    circle(farm.centre, farm.radius);
    context.stroke();
  }
  context.setLineDash([]);

  if (options.farmRadius) {
    drawFarmSpots(context, preview, options.farmRadius, toCanvas);
  }

  preview.starts.forEach((start) => {
    circle(start, preview.zoneRadius);
    context.fillStyle = 'rgba(240, 140, 40, 0.35)';
    context.fill();
    context.strokeStyle = 'rgba(255, 170, 60, 0.95)';
    context.lineWidth = 2;
    context.stroke();
  });
  drawStarts(context, preview.starts, toCanvas);
};

const drawStarts = (context: CanvasRenderingContext2D, starts: readonly [number, number][], toCanvas: (point: [number, number]) => [number, number]): void => {
  context.font = 'bold 12px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  starts.forEach((start, at) => {
    const [x, y] = toCanvas(start);

    context.fillStyle = '#fff';
    context.strokeStyle = '#000';
    context.lineWidth = 3;
    context.strokeText(`P${at + 1}`, x, y);
    context.fillText(`P${at + 1}`, x, y);
  });
};

const drawFarmSpots = (
  context: CanvasRenderingContext2D,
  preview: GeneratorPreview,
  farmRadius: number,
  toCanvas: (point: [number, number]) => [number, number],
): void => {
  const { xs, ys, owners } = preview.farmSpots;

  context.lineWidth = 1;
  for (let at = 0; at < owners.length; at++) {
    const [x, y] = toCanvas([xs[at], ys[at]]);
    const colour = PLAYER_COLOURS[owners[at]] ?? '#9a9a9a';

    context.beginPath();
    context.arc(x, y, farmRadius / CELL_SIZE, 0, 2 * Math.PI);
    context.globalAlpha = 0.18;
    context.fillStyle = colour;
    context.fill();
    context.globalAlpha = 0.85;
    context.strokeStyle = colour;
    context.stroke();
    context.globalAlpha = 1;
    context.fillRect(Math.round(x - 2), Math.round(y - 2), 4, 4);
  }
};
