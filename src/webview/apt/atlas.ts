import { fitRunTo, getRunTextureBox } from '../../formats/apt/aptGeometry';
import type { RuRun, TextureBox } from '../../formats/apt/aptGeometry';
import type { Character } from '../../formats/apt/aptMovie';
import { HANDLE_RADIUS, drawBoxHandles } from '../shared/drawBoxHandles';
import { getResizeScale } from '../shared/getResizeScale';
import { pickBox } from '../shared/pickBox';
import type { BoxGrab } from '../shared/pickBox';
import { getVsCodeApi } from '../shared/vscodeApi';
import { showNotice } from '../shared/noticeBar';
import { PICTURE_FILES, readPicture, readPixels } from './readPicture';
import { createButton, byId, createHeading, createRow } from './dom';
import type { FromPage, PageMovie } from './protocol';
import { resolve } from './resolve';
import { apply, getImageTexture } from './scene';
import type { Affine } from './scene';
import { getInspectedInstance, render } from './stage';
import { movie, state } from './state';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

const panel = byId('atlas');
const WIDTH = 360;

export interface DrawingTarget {
  movie: PageMovie;
  id: number;
  character: Character;
}

interface Drag {
  run: number;
  mode: BoxGrab;
  start: [number, number];
  transform: Affine;
  original: RuRun[];
  moved: boolean;
}

let drag: Drag | undefined;
let canvas: HTMLCanvasElement | undefined;
let scale = 1;

export const getDrawingTarget = (): DrawingTarget | undefined => {
  const instance = getInspectedInstance();
  const picked = instance?.character && {
    movie: instance.movie,
    id: instance.id,
    character: instance.character,
  };
  const listed = state.movie && {
    movie: movie(),
    id: state.selected,
    character: movie().characters[state.selected],
  };

  return [picked, listed].find(
    (each) => each && ['shape', 'image'].includes(each.character?.type),
  ) as DrawingTarget | undefined;
};

const runsOf = (shape: DrawingTarget): RuRun[] => shape.movie.shapes[shape.id] ?? [];

export const getImageRegion = (
  source: PageMovie,
  image: number,
): [number, number, number, number] => {
  const found = resolve(source, image);
  const location = found?.movie.imageLocations[found.id];
  const texture = getImageTexture(source, image);

  return location?.kind === 'standalone'
    ? location.rect
    : [0, 0, texture?.width ?? 1, texture?.height ?? 1];
};

const send = (shape: DrawingTarget, runs: RuRun[]) =>
  vscode.postMessage({ kind: 'geometry', shape: shape.id, runs });

const retexture = (source: PageMovie, run: RuRun, image: number): RuRun =>
  fitRunTo(run, image, getImageRegion(source, image));

const draw = (shape: DrawingTarget) => {
  if (!canvas) {
    return;
  }

  const runs = runsOf(shape);
  const run = runs[state.run];
  const image =
    shape.character.type === 'image'
      ? shape.id
      : run?.style.kind === 'texture'
        ? run.style.character
        : undefined;
  const texture =
    image === undefined
      ? undefined
      : getImageTexture(shape.movie, image);
  const ctx = canvas.getContext('2d')!;

  if (!texture) {
    canvas.width = WIDTH;
    canvas.height = 40;
    ctx.fillStyle = 'gray';
    ctx.fillText(
      image === undefined
        ? l10n.t('a solid fill: pick an image to texture it')
        : l10n.t('texture not found'),
      8,
      24,
    );
    return;
  }

  scale = Math.min(4, WIDTH / Math.max(texture.width, texture.height));
  canvas.width = Math.ceil(texture.width * scale);
  canvas.height = Math.ceil(texture.height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(texture, 0, 0);

  const region = new Path2D();

  region.rect(0, 0, texture.width, texture.height);
  if (shape.character.type === 'image') {
    const [l, t, r, b] = getImageRegion(shape.movie, shape.id);

    region.rect(l, t, r - l, b - t);
  } else if (run?.style.kind === 'texture') {
    const m = run.style.transform;
    const tri = run.triangles;

    for (let i = 0; i < tri.length; i += 6) {
      region.moveTo(...apply(m, [tri[i], tri[i + 1]]));
      region.lineTo(...apply(m, [tri[i + 2], tri[i + 3]]));
      region.lineTo(...apply(m, [tri[i + 4], tri[i + 5]]));
      region.closePath();
    }
  }
  ctx.fillStyle = 'rgba(0,0,0,0.62)';
  ctx.fill(region, 'evenodd');

  if (run?.style.kind === 'texture' && shape.character.type === 'shape') {
    const m = run.style.transform;
    const tri = run.triangles;

    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = 'rgba(0,255,140,0.95)';
    ctx.beginPath();
    for (let i = 0; i < tri.length; i += 6) {
      ctx.moveTo(...apply(m, [tri[i], tri[i + 1]]));
      ctx.lineTo(...apply(m, [tri[i + 2], tri[i + 3]]));
      ctx.lineTo(...apply(m, [tri[i + 4], tri[i + 5]]));
      ctx.closePath();
    }
    ctx.stroke();

    if (shape.movie === state.movie) {
      const [l, t, r, b] = mappedBox(run);

      ctx.strokeStyle = 'rgba(30,140,255,1)';
      ctx.strokeRect(l, t, r - l, b - t);
      drawBoxHandles(ctx, [l, t, r, b], scale);
    }
  }
};

const mappedBox = (run: RuRun): TextureBox =>
  getRunTextureBox(run) ?? [0, 0, 0, 0];

const pointOn = (event: MouseEvent): [number, number] => [
  event.offsetX / scale,
  event.offsetY / scale,
];

const grabAt = (
  shape: DrawingTarget,
  point: [number, number],
): { mode: NonNullable<Drag['mode']>; transform: Affine } | undefined => {
  const run = runsOf(shape)[state.run];

  if (shape.movie !== state.movie || run?.style.kind !== 'texture') {
    return undefined;
  }

  const mode = pickBox(mappedBox(run), point, (HANDLE_RADIUS + 2) / scale);

  return mode && { mode, transform: [...run.style.transform] as Affine };
};

const pressAt = (shape: DrawingTarget, point: [number, number]): Drag | undefined => {
  const grab = grabAt(shape, point);

  return (
    grab && {
      mode: grab.mode,
      run: state.run,
      start: point,
      transform: grab.transform,
      original: structuredClone(runsOf(shape)),
      moved: false,
    }
  );
};

const dragTo = (shape: DrawingTarget, point: [number, number], uniform: boolean) => {
  const { mode, start, transform, original } = drag!;
  const [a, b, c, d, e, f] = transform;
  let next: Affine;

  if (mode === 'move') {
    next = [a, b, c, d, e + point[0] - start[0], f + point[1] - start[1]];
  } else {
    const [ax, ay] = mode.anchor;
    const [sx, sy] = getResizeScale(mode, point, uniform);

    next = [
      sx * a,
      sy * b,
      sx * c,
      sy * d,
      sx * (e - ax) + ax,
      sy * (f - ay) + ay,
    ];
  }

  const runs = structuredClone(original);
  const style = runs[drag!.run].style;

  if (style.kind === 'texture') {
    style.transform = next;
  }
  shape.movie.shapes[shape.id] = runs;
  drag!.moved = true;
  draw(shape);
  render();
};

export const showAtlas = (): void => {
  const shape = getDrawingTarget();

  canvas = undefined;
  if (!shape) {
    panel.replaceChildren();
    return;
  }

  const runs = runsOf(shape);

  if (shape.character.type === 'shape' && !runs.length) {
    panel.replaceChildren();
    return;
  }

  const parts: HTMLElement[] = [createHeading(l10n.t('Texture'))];
  const isOwn = shape.movie === state.movie;

  if (shape.character.type === 'shape') {
    state.run = Math.min(state.run, Math.max(0, runs.length - 1));

    const run = runs[state.run];

    if (runs.length > 1) {
      const choose = document.createElement('select');

      runs.forEach((each, index) => {
        choose.add(
          new Option(
            l10n.t('run {0} · {1}', index, each.style.kind),
            String(index),
            false,
            index === state.run,
          ),
        );
      });
      choose.onchange = () => {
        state.run = Number(choose.value);
        showAtlas();
      };
      parts.push(createRow(l10n.t({ message: 'Run', comment: 'a text run' }), choose));
    }

    if (run && run.style.kind !== 'line' && isOwn) {
      const images = shape.movie.characters.filter(
        (each) => each.type === 'image',
      );
      const pick = document.createElement('select');
      const file = document.createElement('input');

      pick.add(new Option(run.style.kind === 'solid' ? l10n.t('solid fill') : '—', ''));
      for (const image of images) {
        const texture = state.textures.get(shape.movie.imageTextures[image.id]);
        const [l, t, r, b] = getImageRegion(shape.movie, image.id);

        pick.add(
          new Option(
            `#${image.id} · ${(shape.movie.imageTextures[image.id] ?? l10n.t('no texture')).split('/').pop()} · ${r - l}×${b - t}` +
              (texture ? '' : l10n.t(' (not found)')),
            String(image.id),
            false,
            run.style.kind === 'texture' && run.style.character === image.id,
          ),
        );
      }
      pick.onchange = () => {
        if (!pick.value) {
          return;
        }

        const next = structuredClone(runs);

        next[state.run] = retexture(
          shape.movie,
          next[state.run],
          Number(pick.value),
        );
        send(shape, next);
      };

      file.type = 'file';
      file.accept = PICTURE_FILES;
      file.hidden = true;
      file.onchange = async () => {
        const chosen = file.files?.[0];

        if (chosen) {
          let picture: HTMLCanvasElement;

          try {
            picture = await readPicture(chosen);
          } catch (error) {
            showNotice(error instanceof Error ? error.message : String(error));
            return;
          }

          vscode.postMessage({
            kind: 'importTexture',
            width: picture.width,
            height: picture.height,
            pixels: readPixels(picture, 0, 0, picture.width, picture.height),
            assign: {
              shape: shape.id,
              run: state.run,
              runs: structuredClone(runs),
            },
          });
        }
      };

      parts.push(
        createRow(l10n.t('Image'), pick),
        createRow(
          '',
          createButton(l10n.t('Fit to image'), () => {
            if (run.style.kind === 'texture') {
              const next = structuredClone(runs);

              next[state.run] = retexture(
                shape.movie,
                next[state.run],
                run.style.character,
              );
              send(shape, next);
            }
          }),
          createButton(l10n.t('Import image…'), () => file.click()),
          file,
        ),
      );
    } else if (!isOwn) {
      parts.push(
        createRow(
          '',
          document.createTextNode(l10n.t('From {0}: edit it there', shape.movie.name)),
        ),
      );
    }
  }

  canvas = document.createElement('canvas');
  canvas.className = 'atlas';
  canvas.onmousedown = (event) => {
    drag = pressAt(shape, pointOn(event));
  };
  canvas.onmousemove = (event) => {
    const point = pointOn(event);

    if (drag) {
      dragTo(shape, point, event.shiftKey);
    } else {
      const grab = grabAt(shape, point);

      canvas!.style.cursor = !grab
        ? 'default'
        : grab.mode === 'move'
          ? 'move'
          : 'nwse-resize';
    }
  };
  parts.push(canvas);
  panel.replaceChildren(...parts);
  draw(shape);
};

window.addEventListener('mouseup', () => {
  const shape = getDrawingTarget();

  if (drag?.moved && shape) {
    send(shape, runsOf(shape));
  }
  drag = undefined;
});
