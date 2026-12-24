import type { RgbaImage } from '../../../formats/texture/textureTools';
import { l10n } from '../../../core/l10n';
import { readJpegSize } from '../../../formats/texture/jpegSize';
import { MAX_SKETCH_STARTS } from './layoutSketch';
import { SKETCH_GROUNDS, createSketchGrid, type SketchGrid, type SketchGround } from './sketchRaster';

export type SketchInk = 'blank' | 'water' | 'river' | 'high' | 'mountains' | 'cliff' | 'forest' | 'start' | 'low' | 'path';

export const SKETCH_PALETTE: Readonly<Record<SketchInk, readonly [number, number, number]>> = {
  blank: [255, 255, 255],
  water: [0, 0, 255],
  river: [0, 255, 255],
  high: [150, 100, 50],
  mountains: [128, 128, 128],
  cliff: [0, 0, 0],
  forest: [0, 100, 0],
  start: [255, 0, 0],
  low: [230, 200, 140],
  path: [255, 200, 0],
};

const INKS = Object.keys(SKETCH_PALETTE) as SketchInk[];

const INK_TOLERANCE = 110;

export const MAX_SKETCH_IMAGE_SIDE = 4096;

const FOREST_SHARE = 0.4;

const EXPORT_SCALE = 8;

const readInk = (red: number, green: number, blue: number, alpha: number): number => {
  if (alpha < 128) {
    return 0;
  }
  let best = 0;
  let least = Infinity;

  INKS.forEach((ink, code) => {
    const [r, g, b] = SKETCH_PALETTE[ink];
    const distance = (red - r) ** 2 + (green - g) ** 2 + (blue - b) ** 2;

    if (distance < least) {
      least = distance;
      best = code;
    }
  });
  return least <= INK_TOLERANCE ** 2 ? best : 0;
};

const findStartBlobs = (inks: Uint8Array, width: number, height: number, leastPixels: number): [number, number][] => {
  const start = INKS.indexOf('start');
  const seen = new Uint8Array(width * height);
  const blobs: { u: number; v: number; pixels: number }[] = [];
  const queue = new Int32Array(width * height);

  for (let first = 0; first < inks.length; first++) {
    if (inks[first] !== start || seen[first]) {
      continue;
    }
    let length = 0;
    let sumX = 0;
    let sumY = 0;

    queue[length++] = first;
    seen[first] = 1;
    for (let read = 0; read < length; read++) {
      const at = queue[read];
      const x = at % width;
      const y = (at - x) / width;

      sumX += x;
      sumY += y;
      for (const next of [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, y > 0 ? at - width : -1, y + 1 < height ? at + width : -1]) {
        if (next >= 0 && !seen[next] && inks[next] === start) {
          seen[next] = 1;
          queue[length++] = next;
        }
      }
    }
    if (length >= leastPixels) {
      blobs.push({ u: (sumX / length + 0.5) / width, v: (sumY / length + 0.5) / height, pixels: length });
    }
  }
  return blobs
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, MAX_SKETCH_STARTS)
    .sort((a, b) => Math.round(a.v * 16) - Math.round(b.v * 16) || a.u - b.u)
    .map(({ u, v }) => [u, v]);
};

export const readSketchImage = (image: RgbaImage, columns: number, rows: number): SketchGrid => {
  const { width, height, pixels } = image;

  if (width < 1 || height < 1 || width > MAX_SKETCH_IMAGE_SIDE || height > MAX_SKETCH_IMAGE_SIDE || pixels.length < width * height * 4) {
    throw new Error(l10n.t('The picture is empty, larger than {0} pixels a side or cut short', MAX_SKETCH_IMAGE_SIDE));
  }
  const inks = new Uint8Array(width * height);

  for (let at = 0; at < inks.length; at++) {
    inks[at] = readInk(pixels[at * 4], pixels[at * 4 + 1], pixels[at * 4 + 2], pixels[at * 4 + 3]);
  }
  const grid = createSketchGrid(columns, rows);
  const counts = new Uint32Array(columns * rows * INKS.length);
  const cellPixels = new Uint32Array(columns * rows);

  for (let y = 0; y < height; y++) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height));

    for (let x = 0; x < width; x++) {
      const cell = row * columns + Math.min(columns - 1, Math.floor((x * columns) / width));

      counts[cell * INKS.length + inks[y * width + x]]++;
      cellPixels[cell]++;
    }
  }
  const code = (ink: SketchInk) => INKS.indexOf(ink);

  for (let cell = 0; cell < columns * rows; cell++) {
    const count = (ink: SketchInk) => counts[cell * INKS.length + code(ink)];
    const total = cellPixels[cell];
    const line = Math.max(1, 0.5 * Math.sqrt(total));
    const areas: SketchInk[] = ['blank', 'water', 'high', 'mountains', 'low'];
    const area = areas.reduce((best, ink) => (count(ink) > count(best) ? ink : best), 'blank' as SketchInk);

    if (!total) {
      continue;
    }
    grid.ground[cell] = Math.max(0, SKETCH_GROUNDS.indexOf(area as SketchGround));
    grid.forests[cell] = count('forest') >= FOREST_SHARE * total ? 1 : 0;
    grid.rivers[cell] = count('river') >= line ? 1 : 0;
    grid.cliffs[cell] = count('cliff') >= line ? 1 : 0;
    grid.paths[cell] = count('path') >= line ? 1 : 0;
  }
  const pixelsPerCell = (width * height) / (columns * rows);

  grid.starts = findStartBlobs(inks, width, height, Math.max(1, Math.floor(pixelsPerCell / 4)));
  return grid;
};

export const drawSketchImage = (grid: SketchGrid, scale = EXPORT_SCALE): RgbaImage => {
  const width = grid.columns * scale;
  const height = grid.rows * scale;
  const pixels = new Uint8Array(width * height * 4);
  const paint = (x: number, y: number, ink: SketchInk) => {
    const at = (y * width + x) * 4;

    pixels.set(SKETCH_PALETTE[ink], at);
    pixels[at + 3] = 255;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = Math.floor(y / scale) * grid.columns + Math.floor(x / scale);
      const ground = SKETCH_GROUNDS[grid.ground[cell]];

      paint(x, y, grid.cliffs[cell] ? 'cliff' : grid.rivers[cell] ? 'river' : grid.paths[cell] ? 'path' : grid.forests[cell] ? 'forest' : ground === 'none' ? 'blank' : ground);
    }
  }
  const radius = scale;

  for (const [u, v] of grid.starts) {
    const [cx, cy] = [u * width, v * height];

    for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(height, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(width, Math.ceil(cx + radius)); x++) {
        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) {
          paint(x, y, 'start');
        }
      }
    }
  }
  return { width, height, pixels };
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const readPictureSize = (bytes: Uint8Array): [number, number] | undefined => {
  if (bytes.length >= 24 && PNG_SIGNATURE.every((byte, at) => bytes[at] === byte)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    return [view.getUint32(16), view.getUint32(20)];
  }
  return readJpegSize(bytes);
};
