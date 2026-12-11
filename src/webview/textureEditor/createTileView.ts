import type { RgbaImage } from '../../formats/texture/textureTools';
import { composeTerrainBlend } from '../../game/textureEditing/composeTerrainBlend';
import { mapSeamHeat } from '../../game/textureEditing/mapSeamHeat';
import { offsetByHalf } from '../../game/textureEditing/offsetByHalf';

export type ViewMode = 'tiles' | 'afar' | 'blend';

export interface TileViewSettings {
  mode: ViewMode;
  tiles: number;
  isOffset: boolean;
  showSeams: boolean;
  channels: 'rgb' | 'rgba' | 'alpha';
  zoom: number;
}

export interface TileView {
  readonly element: HTMLElement;
  readonly settings: Readonly<TileViewSettings>;
  show(image: RgbaImage, partner: RgbaImage | undefined): void;
  set(settings: Partial<TileViewSettings>): void;
  getScale(): number;
}

const AFAR_TILES = 8;
const MAX_BITMAP_SIDE = 4096;
const MARGIN = 24;
const MAX_FIT_SCALE = 8;

const toCanvas = (image: RgbaImage, channels: TileViewSettings['channels']): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  const data = new ImageData(image.width, image.height);
  const { pixels } = image;

  for (let at = 0; at < pixels.length; at += 4) {
    if (channels === 'alpha') {
      data.data.fill(pixels[at + 3], at, at + 3);
      data.data[at + 3] = 255;
    } else {
      data.data[at] = pixels[at];
      data.data[at + 1] = pixels[at + 1];
      data.data[at + 2] = pixels[at + 2];
      data.data[at + 3] = channels === 'rgb' ? 255 : pixels[at + 3];
    }
  }
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(data, 0, 0);
  return canvas;
};

export const createTileView = (initial: TileViewSettings): TileView => {
  const root = document.createElement('div');
  const canvas = document.createElement('canvas');
  const settings = { ...initial };
  let image: RgbaImage | undefined;
  let partner: RgbaImage | undefined;
  let source: HTMLCanvasElement | undefined;
  let heat: HTMLCanvasElement | undefined;
  let scale = 1;

  root.className = 'view checker';
  canvas.className = 'view-canvas';
  root.append(canvas);

  const prepare = () => {
    if (!image) {
      return;
    }
    if (settings.mode === 'blend' && partner) {
      source = toCanvas(composeTerrainBlend(image, partner), 'rgb');
      heat = undefined;
      return;
    }
    const shown = settings.isOffset ? offsetByHalf(image) : image;

    source = toCanvas(shown, settings.channels);
    heat = settings.showSeams ? toCanvas(mapSeamHeat(shown), 'rgba') : undefined;
  };
  const draw = () => {
    if (!source) {
      return;
    }
    const isBlend = settings.mode === 'blend' && partner !== undefined;
    const copies = isBlend ? 1 : settings.mode === 'afar' ? AFAR_TILES : settings.tiles;
    const contentWidth = source.width * copies;
    const contentHeight = source.height * copies;
    const fit = Math.min((root.clientWidth - MARGIN) / contentWidth, (root.clientHeight - MARGIN) / contentHeight);

    scale = settings.mode === 'afar' ? Math.max(fit, 0.01) : settings.zoom || Math.max(0.01, Math.min(MAX_FIT_SCALE, fit));
    const cssWidth = contentWidth * scale;
    const cssHeight = contentHeight * scale;
    const bitmapScale = Math.min(window.devicePixelRatio || 1, MAX_BITMAP_SIDE / Math.max(cssWidth, cssHeight));

    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    canvas.width = Math.max(1, Math.round(cssWidth * bitmapScale));
    canvas.height = Math.max(1, Math.round(cssHeight * bitmapScale));
    canvas.classList.toggle('pixelated', scale > 1);
    const context = canvas.getContext('2d')!;
    const tileWidth = canvas.width / copies;
    const tileHeight = canvas.height / copies;

    context.imageSmoothingEnabled = scale * bitmapScale < 1;
    context.imageSmoothingQuality = 'high';
    for (let row = 0; row < copies; row++) {
      for (let column = 0; column < copies; column++) {
        context.drawImage(source, column * tileWidth, row * tileHeight, tileWidth, tileHeight);
        if (heat) {
          context.drawImage(heat, column * tileWidth, row * tileHeight, tileWidth, tileHeight);
        }
      }
    }
  };

  new ResizeObserver(() => requestAnimationFrame(draw)).observe(root);
  return {
    element: root,
    settings,
    show(next, nextPartner) {
      if (next === image && nextPartner === partner) {
        return;
      }
      image = next;
      partner = nextPartner;
      prepare();
      draw();
    },
    set(changed) {
      Object.assign(settings, changed);
      prepare();
      draw();
    },
    getScale: () => scale,
  };
};
