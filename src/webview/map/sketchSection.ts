import { createLayoutSketch, listSketchStarts, type LayoutSketch } from '../../game/mapgen/sketch/layoutSketch';
import { MAX_SKETCH_IMAGE_SIDE, readPictureSize, readSketchImage } from '../../game/mapgen/sketch/sketchImage';
import { getSketchSize } from '../../game/mapgen/sketch/sketchRaster';
import { traceSketchGrid } from '../../game/mapgen/sketch/sketchTrace';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import type { GeneratorBiomeChoice } from './generator/generatorProtocol';
import { createSketchBoard } from './sketchBoard';

export interface SketchSectionHost {
  onChange(sketch: LayoutSketch | undefined): void;
  post(message: { kind: 'createSketchImport' } | { kind: 'createSketchExport'; sketch: LayoutSketch; width: number; height: number }): void;
  announce(text: string): void;
  getPreview(): { canvas: HTMLCanvasElement; border: number } | undefined;
  showBoard(board: HTMLElement | undefined): void;
}

export interface SketchSection {
  readonly element: HTMLElement;
  setArea(width: number, height: number): void;
  setSketch(sketch: LayoutSketch | undefined): void;
  setBiomes(choices: readonly GeneratorBiomeChoice[]): void;
  takeImage(name: string, bytes: Uint8Array): void;
  takePreview(): void;
  isDrawing(): boolean;
  closeBoard(): void;
}

export const createSketchSection = (host: SketchSectionHost): SketchSection => {
  const root = element('details', undefined, 'create-group create-sketch');
  const summary = element('summary', l10n.t('Layout sketch'));
  const openButton = element('button', l10n.t('Sketch layout'), 'primary');
  const readout = element('div', undefined, 'create-readout muted');
  const clear = element('button', l10n.t('Clear'));
  const importButton = element('button', l10n.t('Import picture…'));
  const exportButton = element('button', l10n.t('Export picture…'));
  const actions = element('div', undefined, 'create-inline');
  let area: [number, number] = [1, 1];

  const board = createSketchBoard({
    onChange(sketch) {
      showState();
      host.onChange(sketch);
    },
    announce: (text) => host.announce(text),
    getPreview: () => host.getPreview(),
    onClose: () => {
      closeBoard();
      openButton.focus();
    },
  });
  const closeBoard = () => {
    board.close();
    host.showBoard(undefined);
    openButton.setAttribute('aria-pressed', 'false');
  };

  root.id = 'createSketch';
  root.open = true;
  openButton.id = 'createSketchOpen';
  openButton.title = l10n.t('Draw the map\'s first draft on the map view: the bases, the routes between them, the land, the places worth fighting for and the look');
  openButton.setAttribute('aria-pressed', 'false');
  importButton.title = l10n.t(
    'Read a PNG or JPEG as the sketch, traced into shapes by its colours: blue water, cyan river, brown high ground, sand low ground, grey mountains, black cliff, yellow path, dark green forest, red dots the bases, white blank',
  );
  exportButton.title = l10n.t('Write the sketch as a PNG in the same colours, to draw on in another program');
  clear.title = l10n.t('Clear the whole sketch: the map type plans the map alone again');
  for (const button of [openButton, clear, importButton, exportButton]) {
    button.type = 'button';
  }
  clear.id = 'createSketchClear';
  importButton.id = 'createSketchImport';
  exportButton.id = 'createSketchExport';
  actions.append(importButton, exportButton, clear);
  root.append(summary, openButton, readout, actions);

  const showState = () => {
    const sketch = board.getSketch();
    const bases = listSketchStarts(sketch).length;

    clear.disabled = !sketch.shapes.length;
    exportButton.disabled = !sketch.shapes.length;
    readout.textContent = !sketch.shapes.length
      ? l10n.t('Nothing drawn: the map type plans the map alone')
      : bases
        ? bases === 1
          ? l10n.t('1 base and {0} other shapes drawn: a campaign or fun map for one player', sketch.shapes.length - 1)
          : l10n.t('{0} bases and {1} other shapes drawn: the map is for {0} players', bases, sketch.shapes.length - bases)
        : l10n.t('{0} shapes drawn, no bases: the map type places them', sketch.shapes.length);
  };

  openButton.onclick = () => {
    if (board.isOpen()) {
      closeBoard();
      return;
    }
    host.showBoard(board.element);
    board.open();
    openButton.setAttribute('aria-pressed', 'true');
  };
  clear.onclick = () => {
    board.replaceSketch(createLayoutSketch());
    host.announce(l10n.t('Sketch cleared'));
  };
  importButton.onclick = () => host.post({ kind: 'createSketchImport' });
  exportButton.onclick = () => host.post({ kind: 'createSketchExport', sketch: board.getSketch(), width: area[0], height: area[1] });

  showState();

  return {
    element: root,
    setArea(width, height) {
      area = [width, height];
      board.setArea(width, height);
    },
    setSketch(sketch) {
      board.setSketch(sketch);
      root.open ||= !!sketch;
      showState();
    },
    setBiomes: (choices) => board.setBiomes(choices),
    takeImage(name, bytes) {
      const picture = readPictureSize(bytes);

      if (!picture || picture[0] < 1 || picture[1] < 1 || picture[0] > MAX_SKETCH_IMAGE_SIDE || picture[1] > MAX_SKETCH_IMAGE_SIDE) {
        host.announce(l10n.t('{0} is no PNG or JPEG up to {1} pixels a side', name, MAX_SKETCH_IMAGE_SIDE));
        return;
      }
      createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]))
        .then((bitmap) => {
          const reader = document.createElement('canvas');

          reader.width = bitmap.width;
          reader.height = bitmap.height;
          const context = reader.getContext('2d', { willReadFrequently: true });

          if (!context) {
            throw new Error(l10n.t('No canvas to read the picture with'));
          }
          context.drawImage(bitmap, 0, 0);
          bitmap.close();
          const { data } = context.getImageData(0, 0, reader.width, reader.height);
          const { columns, rows } = getSketchSize(area[0], area[1]);
          const traced = traceSketchGrid(readSketchImage({ width: reader.width, height: reader.height, pixels: new Uint8Array(data.buffer) }, columns, rows));
          const kept = board.getSketch();
          const biomes = kept.shapes.filter((shape) => shape.kind === 'area' && shape.area === 'biome');

          board.replaceSketch({ ...traced, symmetry: kept.symmetry, shapes: [...traced.shapes, ...biomes] });
          root.open = true;
          host.announce(l10n.t('Sketch read from {0}: {1} bases, {2} shapes', name, listSketchStarts(traced).length, traced.shapes.length));
        })
        .catch((error: unknown) => host.announce(l10n.t('{0} could not be read: {1}', name, error instanceof Error ? error.message : String(error))));
    },
    takePreview: () => board.takePreview(),
    isDrawing: () => board.isOpen(),
    closeBoard,
  };
};
