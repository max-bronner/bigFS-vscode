import { MAX_TEXTURE } from '../../formats/apt/aptAssets';
import type { TextureBox } from '../../formats/apt/aptGeometry';
import { getVsCodeApi } from '../shared/vscodeApi';
import { showNotice } from '../shared/noticeBar';
import { l10n } from '../../core/l10n';
import { createButton } from './dom';
import { openDialog } from './dialog';
import type { FromPage, PictureSource } from './protocol';
import { PICTURE_FILES, readPicture, readPixels } from './readPicture';
import { getImageTexture } from './scene';
import { startPlacement } from './placeTool';
import { movie } from './state';

const vscode = getVsCodeApi<FromPage>();

const VIEW_SIZE = 520;

interface Source {
  name: string;
  picture: HTMLCanvasElement;
  image?: number;
}

const listSheets = (): { image: number; name: string }[] => {
  const seen = new Set<string>();

  return Object.entries(movie().imageTextures).flatMap(([id, path]) => {
    if (seen.has(path) || !getImageTexture(movie(), Number(id))) {
      return [];
    }
    seen.add(path);
    return [{ image: Number(id), name: path.split('/').pop()! }];
  });
};

export const openAddImage = (): void => {
  const dialog = openDialog(l10n.t('Add image'));
  const file = document.createElement('input');
  const sheets = document.createElement('select');
  const canvas = document.createElement('canvas');
  const info = document.createElement('div');
  const hint = document.createElement('div');
  const row = document.createElement('div');
  const place = createButton(l10n.t('Place on stage'), () => confirm());
  let source: Source | undefined;
  let box: TextureBox | undefined;
  let scale = 1;
  let anchor: [number, number] | undefined;

  const getBox = (): TextureBox => box ?? [0, 0, source!.picture.width, source!.picture.height];

  const draw = () => {
    canvas.hidden = !source;
    place.disabled = !source;
    if (!source) {
      info.textContent = l10n.t('Choose a file, or a texture this movie already uses.');
      return;
    }

    const { picture } = source;
    const [left, top, right, bottom] = getBox();

    scale = Math.min(4, VIEW_SIZE / Math.max(picture.width, picture.height));
    canvas.width = Math.ceil(picture.width * scale);
    canvas.height = Math.ceil(picture.height * scale);

    const ctx = canvas.getContext('2d')!;
    const dim = new Path2D();

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    dim.rect(0, 0, canvas.width, canvas.height);
    dim.rect(left * scale, top * scale, (right - left) * scale, (bottom - top) * scale);
    ctx.fill(dim, 'evenodd');
    ctx.strokeStyle = 'rgba(30,140,255,1)';
    ctx.strokeRect(left * scale, top * scale, (right - left) * scale, (bottom - top) * scale);
    info.textContent = box
      ? l10n.t('{0}: a part of {1}×{2} at {3}, {4}', source.name, right - left, bottom - top, left, top)
      : l10n.t('{0}: all of {1}×{2}. Drag on it to take a part.', source.name, right - left, bottom - top);
  };

  const show = (next: Source) => {
    source = next;
    box = undefined;
    hint.textContent =
      next.image === undefined
        ? l10n.t('Adds a texture file, an image, a shape and the .dat line.')
        : l10n.t('Reuses the movie\'s texture: only a shape is added.');
    draw();
  };

  const confirm = () => {
    if (!source) {
      return;
    }

    const { picture, image, name } = source;
    const [left, top, right, bottom] = getBox();
    const width = right - left;
    const height = bottom - top;

    if (width > MAX_TEXTURE || height > MAX_TEXTURE) {
      showNotice(l10n.t('An image is 1 to {0} pixels a side', MAX_TEXTURE));
      return;
    }

    const taken: PictureSource =
      image === undefined
        ? { width, height, pixels: readPixels(picture, left, top, width, height) }
        : { image, box: [left, top, right, bottom] };
    const refused = startPlacement({
      name,
      bounds: [0, 0, width, height],
      paint: (ctx) => ctx.drawImage(picture, left, top, width, height, 0, 0, width, height),
      commit: (at) => vscode.postMessage({ kind: 'addPicture', picture: taken, at }),
    });

    if (refused) {
      showNotice(refused);
      return;
    }
    dialog.close();
  };

  const pointOn = (event: MouseEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value / scale)));

    return [
      clamp(event.clientX - rect.left, source!.picture.width),
      clamp(event.clientY - rect.top, source!.picture.height),
    ];
  };

  canvas.className = 'atlas add-sheet';
  canvas.onpointerdown = (event) => {
    anchor = pointOn(event);
    box = undefined;
    canvas.setPointerCapture(event.pointerId);
    draw();
  };
  canvas.onpointermove = (event) => {
    if (!anchor) {
      return;
    }

    const [x, y] = pointOn(event);
    const next: TextureBox = [Math.min(anchor[0], x), Math.min(anchor[1], y), Math.max(anchor[0], x), Math.max(anchor[1], y)];

    box = next[2] > next[0] && next[3] > next[1] ? next : undefined;
    draw();
  };
  canvas.onpointerup = () => (anchor = undefined);

  file.type = 'file';
  file.accept = PICTURE_FILES;
  file.hidden = true;
  file.onchange = async () => {
    const chosen = file.files?.[0];

    if (!chosen) {
      return;
    }
    try {
      show({ name: chosen.name, picture: await readPicture(chosen) });
      sheets.value = '';
    } catch (error) {
      showNotice(error instanceof Error ? error.message : String(error));
    }
    file.value = '';
  };

  const listed = listSheets();

  sheets.add(new Option(l10n.t('Texture of this movie…'), ''));
  listed.forEach(({ image, name }) => sheets.add(new Option(name, String(image))));
  sheets.disabled = !listed.length;
  sheets.onchange = () => {
    const found = listed.find((each) => String(each.image) === sheets.value);

    if (found) {
      show({ name: found.name, picture: getImageTexture(movie(), found.image)!, image: found.image });
    }
  };

  row.className = 'field';
  row.append(createButton(l10n.t('Choose file…'), () => file.click()), sheets, file);
  hint.className = 'muted';
  place.className = 'chosen';
  dialog.body.append(row, info, canvas, hint);
  dialog.actions.append(place);
  draw();
};
