import * as vscode from 'vscode';
import { BIOME_CHOICE_IDS } from '../../game/mapgen/biomeChoices';
import { encodeLayoutSketch, type LayoutSketch } from '../../game/mapgen/sketch/layoutSketch';
import { getSketchSize, rasterizeSketch } from '../../game/mapgen/sketch/sketchRaster';
import { readLayoutSketch } from '../../game/mapgen/sketch/sketchTrace';
import { drawSketchImage } from '../../game/mapgen/sketch/sketchImage';
import { encodePng } from '../../node/png';

export const LAYOUT_SKETCH_KEY = 'bigfs.map.layoutSketch';

const MAX_SKETCH_IMAGE_BYTES = 32 * 1024 * 1024;

export const readStoredSketch = (state: vscode.Memento): LayoutSketch | undefined => {
  const sketch = readLayoutSketch(state.get<unknown>(LAYOUT_SKETCH_KEY), (id) => BIOME_CHOICE_IDS.includes(id));

  return sketch?.shapes.length ? encodeLayoutSketch(sketch) : undefined;
};

export const storeSketch = async (state: vscode.Memento, value: unknown): Promise<LayoutSketch | undefined> => {
  const sketch = readLayoutSketch(value, (id) => BIOME_CHOICE_IDS.includes(id));
  const stored = sketch?.shapes.length ? encodeLayoutSketch(sketch) : undefined;

  await state.update(LAYOUT_SKETCH_KEY, stored);
  return stored;
};

export const importSketchImage = async (): Promise<{ name: string; bytes: Uint8Array } | undefined> => {
  const [uri] =
    (await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: { [vscode.l10n.t('Pictures')]: ['png', 'jpg', 'jpeg'] },
      openLabel: vscode.l10n.t('Import'),
      title: vscode.l10n.t('Import a layout sketch picture'),
    })) ?? [];

  if (!uri) {
    return undefined;
  }
  const { size } = await vscode.workspace.fs.stat(uri);

  if (size > MAX_SKETCH_IMAGE_BYTES) {
    throw new Error(vscode.l10n.t('The picture is larger than {0} MB', MAX_SKETCH_IMAGE_BYTES / 1024 / 1024));
  }
  const bytes = await vscode.workspace.fs.readFile(uri);

  return { name: uri.path.split('/').pop() ?? '', bytes: new Uint8Array(bytes) };
};

export const exportSketchImage = async (value: unknown, width: number, height: number): Promise<vscode.Uri | undefined> => {
  const sketch = readLayoutSketch(value, (id) => BIOME_CHOICE_IDS.includes(id));

  if (!sketch) {
    throw new Error(vscode.l10n.t('The sketch does not read'));
  }
  const uri = await vscode.window.showSaveDialog({
    filters: { PNG: ['png'] },
    saveLabel: vscode.l10n.t('Export'),
    title: vscode.l10n.t('Export the layout sketch as a picture'),
  });

  if (uri) {
    const { columns, rows } = getSketchSize(Number(width) || 1, Number(height) || 1);

    await vscode.workspace.fs.writeFile(uri, encodePng(drawSketchImage(rasterizeSketch(sketch, columns, rows))));
  }
  return uri;
};
