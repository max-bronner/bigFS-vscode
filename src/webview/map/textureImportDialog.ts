import type { MapTextureClass } from '../../formats/map/mapBlendTiles';
import { MAX_TEXTURE_TILES } from '../../formats/map/mapCheck';
import { TILE_PIXELS } from '../../formats/map/mapTextureClasses';
import { decodeDds, decodeTga } from '../../formats/texture/textureTools';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { usesAlpha } from '../../game/imageExchange/readImageShape';
import {
  TERRAIN_TEXTURE_SIDES,
  describeTerrainTextureFit,
  fitTerrainTexture,
  suggestTerrainTextureSide,
} from '../../game/terrain/fitTerrainTexture';
import type { TerrainTextureFit } from '../../game/terrain/fitTerrainTexture';
import {
  MAX_IMPORTED_TEXTURES,
  TERRAIN_CLASS_TYPES,
  checkTerrainTypeName,
  describeImportRefusal,
  guessClassType,
  pairNormalMaps,
  suggestTerrainTypeName,
} from '../../game/terrain/terrainTypeImport';
import type { ImportedTerrainTexture, TerrainClassType } from '../../game/terrain/terrainTypeImport';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';
import type { ImportTargetChoice, ImportTargetView, TerrainImageFile } from './protocol';
import { countTextureTiles, formatTileBudget } from './texturePicker';

export interface TextureImportDialogHost {
  getClasses(): readonly MapTextureClass[];
  getTerrainTypes(): readonly string[] | undefined;
  requestTargets(): void;
  send(textures: ImportedTerrainTexture[], target: ImportTargetChoice): void;
}

export interface TextureImportDialog {
  open(files: readonly TerrainImageFile[]): Promise<void>;
  receiveTargets(targets: readonly ImportTargetView[], takenTextures: readonly string[]): void;
  receiveResult(result: { names: readonly string[]; message: string; isError?: boolean }): void;
  readonly isOpen: boolean;
}

const MAX_SIDE = 8192;

const THUMBNAIL_PIXELS = 40;

interface DecodedImage {
  file: string;
  image: RgbaImage;
  usesAlpha: boolean;
}

interface ImportRow {
  texture: DecodedImage;
  normal?: DecodedImage;
  name: string;
  classType: TerrainClassType;
  side: number;
  fit: TerrainTextureFit;
}

const decodeImageFile = async ({ name, bytes }: TerrainImageFile): Promise<RgbaImage> => {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  let image: RgbaImage;

  if (extension === 'tga') {
    image = decodeTga(bytes).levels[0];
  } else if (extension === 'dds') {
    let isFirst = true;

    image = decodeDds(bytes, () => {
      const wanted = isFirst;

      isFirst = false;
      return wanted;
    }).levels[0];
  } else {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

    try {
      if (bitmap.width > MAX_SIDE || bitmap.height > MAX_SIDE) {
        throw new Error(l10n.t('{0}×{1} is larger than {2} on a side', bitmap.width, bitmap.height, MAX_SIDE));
      }

      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;

      context.drawImage(bitmap, 0, 0);

      const data = context.getImageData(0, 0, bitmap.width, bitmap.height);

      image = { width: data.width, height: data.height, pixels: new Uint8Array(data.data.buffer) };
    } finally {
      bitmap.close();
    }
  }
  if (!image || image.width > MAX_SIDE || image.height > MAX_SIDE) {
    throw new Error(image ? l10n.t('{0}×{1} is larger than {2} on a side', image.width, image.height, MAX_SIDE) : l10n.t('No image in it'));
  }
  return image;
};

const drawThumbnail = (image: RgbaImage): HTMLCanvasElement => {
  const canvas = element('canvas', undefined, 'texture-import-thumbnail');
  const source = document.createElement('canvas');
  const sourceContext = source.getContext('2d');
  const context = canvas.getContext('2d');

  canvas.width = THUMBNAIL_PIXELS;
  canvas.height = THUMBNAIL_PIXELS;
  if (!sourceContext || !context) {
    return canvas;
  }
  source.width = image.width;
  source.height = image.height;

  const data = sourceContext.createImageData(image.width, image.height);

  data.data.set(image.pixels.subarray(0, image.width * image.height * 4));
  for (let at = 3; at < data.data.length; at += 4) {
    data.data[at] = 255;
  }
  sourceContext.putImageData(data, 0, 0);
  context.drawImage(source, 0, 0, THUMBNAIL_PIXELS, THUMBNAIL_PIXELS);
  return canvas;
};

const createSelect = <T extends string | number>(
  options: readonly { value: T; label: string }[],
  value: T,
  label: string,
  onChange: (value: T) => void,
): HTMLSelectElement => {
  const select = element('select');

  select.setAttribute('aria-label', label);
  select.title = label;
  for (const option of options) {
    const item = element('option', option.label);

    item.value = String(option.value);
    item.selected = option.value === value;
    select.append(item);
  }
  select.onchange = () => onChange(options[select.selectedIndex].value);
  return select;
};

export const createTextureImportDialog = (host: TextureImportDialogHost): TextureImportDialog => {
  const backdrop = element('div', undefined, 'texture-import-backdrop');
  const dialog = element('div', undefined, 'texture-import');
  const heading = element('h2', l10n.t('Import textures'), 'texture-import-heading');
  const about = element(
    'p',
    l10n.t('Each image becomes a terrain type: a 24-bit TGA under art\\terrain\\ and a Terrain block in terrain.ini, written into the mod; its classes then join this map. Undo takes the classes off the map; the files stay.'),
    'texture-import-about muted',
  );
  const table = element('div', undefined, 'texture-import-rows');
  const skipped = element('div', undefined, 'texture-import-skipped muted');
  const targetRow = element('label', undefined, 'texture-import-target');
  const targetSelect = element('select');
  const budget = element('div', undefined, 'texture-import-budget');
  const status = element('div', undefined, 'texture-import-status');
  const importButton = element('button', l10n.t('Import'), 'texture-import-confirm');
  const cancelButton = element('button', l10n.t('Cancel'), 'texture-import-cancel');
  const buttons = element('div', undefined, 'texture-import-buttons');
  let rows: ImportRow[] = [];
  let showProblems: (() => void)[] = [];
  let targets: readonly ImportTargetView[] | undefined;
  let takenTextures = new Set<string>();
  let isSending = false;

  backdrop.hidden = true;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'textureImportHeading');
  heading.id = 'textureImportHeading';
  targetSelect.setAttribute('aria-label', l10n.t('Where the textures and terrain.ini go'));
  targetRow.append(element('span', l10n.t('Write into')), targetSelect);
  importButton.type = 'button';
  cancelButton.type = 'button';
  status.setAttribute('role', 'status');
  buttons.append(importButton, cancelButton);
  dialog.append(heading, about, table, skipped, targetRow, budget, status, buttons);
  backdrop.append(dialog);

  const isTaken = (name: string) => {
    const key = name.toLowerCase();

    return (
      !!host.getTerrainTypes()?.some((type) => type.toLowerCase() === key) ||
      host.getClasses().some((entry) => entry.name.toLowerCase() === key) ||
      takenTextures.has(key) ||
      takenTextures.has(`${key}_nrm`)
    );
  };

  const checkName = (row: ImportRow) =>
    checkTerrainTypeName(
      row.name,
      isTaken,
      rows.slice(0, rows.indexOf(row)).map((each) => each.name),
    );

  const showState = () => {
    const classes = host.getClasses();
    const used = countTextureTiles(classes);
    const added = rows.reduce((sum, row) => sum + (row.side / TILE_PIXELS) ** 2, 0);
    const refusal = describeImportRefusal(
      classes,
      rows.map((row) => row.side / TILE_PIXELS),
    );
    const hasNameProblem = rows.some((row) => checkName(row));

    budget.replaceChildren(
      element('span', formatTileBudget(used + added)),
      element('span', ` (${l10n.t('{0} new', added.toLocaleString('en-US'))})`, 'muted'),
      ...(refusal ? [element('div', refusal, 'texture-import-refusal')] : []),
    );
    budget.classList.toggle('over-hard', used + added > MAX_TEXTURE_TILES);
    importButton.disabled = isSending || !rows.length || !!refusal || hasNameProblem || !targets;
  };

  const showRow = (row: ImportRow): HTMLElement => {
    const item = element('div', undefined, 'texture-import-row');
    const files = element('div', undefined, 'texture-import-files');
    const nameInput = element('input', undefined, 'texture-import-name');
    const problem = element('div', undefined, 'texture-import-problem');
    const notes = element('ul', undefined, 'texture-import-notes');
    const choices = element('div', undefined, 'texture-import-choices');
    const sizeLabel = element('span', undefined, 'texture-import-size muted');

    const showNotes = () => {
      const { width, height } = row.texture.image;
      const lines = describeTerrainTextureFit({ width, height, usesAlpha: row.texture.usesAlpha }, row.side, row.fit);

      if (row.normal) {
        const normal = row.normal.image;

        if (normal.width !== width || normal.height !== height) {
          lines.push(l10n.t('The normal map is {0}×{1}, fitted the same way', normal.width, normal.height));
        }
        if (row.normal.usesAlpha) {
          lines.push(l10n.t('The normal map\'s alpha is dropped'));
        }
      }
      notes.replaceChildren(...lines.map((line) => element('li', line)));
      notes.hidden = !lines.length;
    };

    const showProblem = () => {
      const text = checkName(row);

      problem.textContent = text ?? '';
      problem.hidden = !text;
      nameInput.setAttribute('aria-invalid', String(!!text));
    };

    files.append(
      element('span', row.texture.file, 'texture-import-file'),
      element(
        'span',
        row.normal ? l10n.t('normal map {0}', row.normal.file) : l10n.t('no normal map'),
        'texture-import-normal muted',
      ),
      sizeLabel,
    );
    nameInput.type = 'text';
    nameInput.value = row.name;
    nameInput.spellcheck = false;
    nameInput.setAttribute('aria-label', l10n.t('Name of the terrain type {0} becomes', row.texture.file));
    nameInput.oninput = () => {
      row.name = nameInput.value.trim();
      showProblems.forEach((show) => show());
      showState();
    };
    showProblems.push(showProblem);

    const showSize = () => {
      sizeLabel.textContent = l10n.t('{0}×{1} → {2}×{2} TGA, {3} tiles', row.texture.image.width, row.texture.image.height, row.side, (row.side / TILE_PIXELS) ** 2);
      showNotes();
    };
    const refreshSize = () => {
      showSize();
      showState();
    };

    choices.append(
      createSelect(
        TERRAIN_CLASS_TYPES.map((type) => ({ value: type, label: type })),
        row.classType,
        l10n.t('Type, which Worldbuilder groups terrain types by'),
        (value) => (row.classType = value),
      ),
      createSelect(
        TERRAIN_TEXTURE_SIDES.map((side) => ({ value: side, label: l10n.t('{0} px, {1} tiles', side, (side / TILE_PIXELS) ** 2) })),
        row.side,
        l10n.t('Size: a whole number of 64-pixel tiles, at most 1024 pixels'),
        (value) => {
          row.side = value;
          refreshSize();
        },
      ),
      createSelect(
        [
          { value: 'scale', label: l10n.t('Scale') },
          { value: 'pad', label: l10n.t('Pad or cut') },
        ] as { value: TerrainTextureFit; label: string }[],
        row.fit,
        l10n.t('Scale resamples the whole image; Pad or cut keeps its pixels, repeating a smaller image and cutting the middle out of a larger one'),
        (value) => {
          row.fit = value;
          refreshSize();
        },
      ),
    );
    item.append(drawThumbnail(row.texture.image), files, element('div', undefined, 'texture-import-fields'));
    item.lastElementChild!.append(nameInput, problem, choices, notes);
    showSize();
    showProblem();
    return item;
  };

  const showTargets = () => {
    const options = [
      ...(targets ?? []).map((target) => ({ value: `${target.kind}:${target.fsPath}`, label: target.label, title: target.fsPath })),
      { value: 'ask', label: targets?.length ? l10n.t('Another place…') : l10n.t('Choose a place…'), title: '' },
    ];

    targetSelect.replaceChildren(
      ...options.map(({ value, label, title }) => {
        const item = element('option', label);

        item.value = value;
        item.title = title;
        return item;
      }),
    );
    targetSelect.disabled = !targets;
    if (!targets) {
      targetSelect.replaceChildren(element('option', l10n.t('Reading the places…')));
    }
  };

  const readTarget = (): ImportTargetChoice => {
    const picked = targets?.find((target) => `${target.kind}:${target.fsPath}` === targetSelect.value);

    return picked ? { kind: picked.kind, fsPath: picked.fsPath } : 'ask';
  };

  const close = () => {
    backdrop.hidden = true;
    rows = [];
    showProblems = [];
    table.replaceChildren();
    isSending = false;
  };

  importButton.onclick = () => {
    if (importButton.disabled) {
      return;
    }

    let textures: ImportedTerrainTexture[];

    try {
      textures = rows.map((row) => {
        const image = fitTerrainTexture(row.texture.image, row.side, row.fit);
        const normal = row.normal && fitTerrainTexture(row.normal.image, row.side, row.fit);

        return normal ? { name: row.name, classType: row.classType, image, normal } : { name: row.name, classType: row.classType, image };
      });
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
      status.classList.add('texture-import-error');
      return;
    }
    isSending = true;
    status.textContent = l10n.t('Importing…');
    status.classList.remove('texture-import-error');
    showState();
    host.send(textures, readTarget());
  };
  cancelButton.onclick = () => close();
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' && !isSending) {
      close();
    }
  });
  dialog.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });

  return {
    async open(files) {
      document.body.append(backdrop);

      const decoded: DecodedImage[] = [];
      const failures: string[] = [];

      for (const file of files.slice(0, MAX_IMPORTED_TEXTURES * 2)) {
        try {
          const image = await decodeImageFile(file);

          decoded.push({ file: file.name, image, usesAlpha: usesAlpha(image) });
        } catch (error) {
          failures.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      const { pairs, unpaired } = pairNormalMaps(decoded.map((each) => ({ ...each, name: each.file })));
      const names: string[] = [];

      rows = pairs.slice(0, MAX_IMPORTED_TEXTURES).map(({ texture, normal }) => {
        const name = suggestTerrainTypeName(texture.file, (candidate) => isTaken(candidate) || names.some((each) => each.toLowerCase() === candidate.toLowerCase()));

        names.push(name);
        return {
          texture,
          ...(normal && { normal }),
          name,
          classType: guessClassType(texture.file),
          side: suggestTerrainTextureSide(texture.image.width, texture.image.height, 'scale'),
          fit: 'scale',
        };
      });
      skipped.replaceChildren(
        ...failures.map((text) => element('div', text)),
        ...unpaired.map((normal) => element('div', l10n.t('{0} is a normal map whose texture was not picked, so it was left out', normal.file))),
        ...(pairs.length > MAX_IMPORTED_TEXTURES ? [element('div', l10n.t('One import brings in {0} textures at most; the rest were left out', MAX_IMPORTED_TEXTURES))] : []),
      );
      skipped.hidden = !skipped.childElementCount;
      showProblems = [];
      table.replaceChildren(...(rows.length ? rows.map(showRow) : [element('div', l10n.t('No image here could be read'), 'muted')]));
      status.textContent = '';
      status.classList.remove('texture-import-error');
      isSending = false;
      showTargets();
      showState();
      backdrop.hidden = false;
      host.requestTargets();
      (table.querySelector<HTMLElement>('.texture-import-name') ?? cancelButton).focus();
    },
    receiveTargets(given, taken) {
      targets = given;
      takenTextures = new Set(taken.map((name) => name.toLowerCase()));
      showTargets();
      showProblems.forEach((show) => show());
      showState();
    },
    receiveResult({ names, message, isError }) {
      if (backdrop.hidden) {
        return;
      }
      isSending = false;
      if (names.length && !isError) {
        close();
        return;
      }
      status.textContent = message;
      status.classList.toggle('texture-import-error', !!isError);
      showState();
    },
    get isOpen() {
      return !backdrop.hidden;
    },
  };
};
