import type { RgbaImage } from '../../formats/texture/textureTools';
import type { DrawnTexture, DrawnTextureRole, DrawnTextureUse } from '../../formats/w3d/w3dSceneDraws';
import { element } from '../shared/element';
import { openMenu } from '../shared/popupMenu';
import type { MenuEntry } from '../shared/popupMenu';
import type { TextureAction, TextureSource } from './protocol';
import { l10n } from '../../core/l10n';

export interface TextureList {
  list: HTMLElement;
  show(textures: readonly DrawnTexture[], images: readonly RgbaImage[]): void;
  setSources(sources: readonly TextureSource[]): void;
  replaceImage(stem: string, image: RgbaImage): void;
  overrideImage(stem: string, image: RgbaImage | undefined): void;
  openPicker(anchor: HTMLElement): void;
}

export interface TextureListEvents {
  onOpen(name: string): void;
  onAction(name: string, action: TextureAction): void;
}

export type TextureListLine =
  | { kind: 'heading'; text: string }
  | {
      kind: 'texture';
      texture: DrawnTexture;
      where: string;
      detail: string;
      isMissing: boolean;
      title: string;
    };

const ROLES: [DrawnTextureRole, string][] = [
  ['colour', l10n.t('Colour textures')],
  ['normalMap', l10n.t('Normal maps')],
  ['other', l10n.t('Other textures')],
];

const USE_LABELS: Record<DrawnTextureUse, string> = {
  detail: l10n.t('second stage'),
  environment: l10n.t('environment map'),
  moving: l10n.t('moving'),
  bump: l10n.t('bump map'),
  houseColour: l10n.t('house colour mask'),
};

const THUMBNAIL_SIDE = 28;

const describeWhere = (source: TextureSource | undefined, isMissing: boolean): string => {
  if (isMissing) {
    return l10n.t('missing');
  }
  if (!source?.location) {
    return source?.origin === 'game' ? l10n.t('game') : source?.origin === 'mod' ? l10n.t('mod') : '';
  }
  return source.origin === 'game'
    ? l10n.t('game · {0}', source.location.container)
    : l10n.t('mod · {0}', source.location.container);
};

export const layOutTextureList = (
  textures: readonly DrawnTexture[],
  sources: ReadonlyMap<string, TextureSource>,
): TextureListLine[] =>
  ROLES.flatMap(([role, heading]): TextureListLine[] => {
    const members = textures.filter((texture) => texture.role === role);

    if (!members.length) {
      return [];
    }
    return [
      { kind: 'heading', text: `${heading} (${members.length})` },
      ...members.map((texture): TextureListLine => {
        const source = sources.get(texture.stem);
        const isMissing = source ? source.origin === 'missing' : texture.texture === undefined;
        const uses = texture.uses.map((use) => USE_LABELS[use]);

        return {
          kind: 'texture',
          texture,
          where: describeWhere(source, isMissing),
          detail: [texture.meshes.join(', '), ...uses].join(' · '),
          isMissing,
          title: [
            texture.name,
            l10n.t('Meshes: {0}', texture.meshes.join(', ')),
            l10n.t('Passes: {0}', texture.passes.map((pass) => pass + 1).join(', ')),
            ...(source?.location ? [source.location.detail] : []),
          ].join('\n'),
        };
      }),
    ];
  });

const drawThumbnail = (image: RgbaImage | undefined): HTMLCanvasElement => {
  const canvas = element('canvas', undefined, 'texture-thumbnail');
  const scale = window.devicePixelRatio || 1;

  canvas.width = canvas.height = Math.round(THUMBNAIL_SIDE * scale);
  if (!image || !image.width || !image.height || image.pixels.length < image.width * image.height * 4) {
    canvas.classList.add('missing');
    return canvas;
  }
  const full = document.createElement('canvas');
  const fit = Math.min(canvas.width / image.width, canvas.height / image.height);
  const width = Math.max(1, Math.round(image.width * fit));
  const height = Math.max(1, Math.round(image.height * fit));

  full.width = image.width;
  full.height = image.height;
  full.getContext('2d')?.putImageData(
    new ImageData(new Uint8ClampedArray(image.pixels.buffer as ArrayBuffer, image.pixels.byteOffset, image.width * image.height * 4), image.width, image.height),
    0,
    0,
  );
  canvas.getContext('2d')?.drawImage(full, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  return canvas;
};

export const createTextureList = ({ onOpen, onAction }: TextureListEvents): TextureList => {
  const list = element('div', undefined, 'model-textures');
  let textures: readonly DrawnTexture[] = [];
  const sources = new Map<string, TextureSource>();
  const images = new Map<string, RgbaImage>();
  const overrides = new Map<string, RgbaImage>();

  const getImage = (stem: string) => overrides.get(stem) ?? images.get(stem);
  const listActions = (line: Extract<TextureListLine, { kind: 'texture' }>): MenuEntry[] => {
    const { name } = line.texture;
    const enabled = !line.isMissing;

    return [
      { heading: line.isMissing ? l10n.t('{0} (missing)', name) : name },
      {
        label: l10n.t('Edit Image…'),
        title: l10n.t('Edit this image in Photoshop, GIMP, Paint.NET, Krita, Affinity Photo or another program; each save there comes back as an unsaved edit here, written with Ctrl+S'),
        enabled,
        run: () => onAction(name, 'editImage'),
      },
      {
        label: l10n.t('Normal Map…'),
        title: l10n.t('Build a normal map from this texture, or edit it as one, and see it live on this model as the sliders move'),
        enabled: enabled || line.texture.role === 'normalMap',
        run: () => onAction(name, 'normalMap'),
      },
      {
        label: l10n.t('Upscale…'),
        title: l10n.t('Upscale this texture to two or four times its size with Lanczos3 or xBRZ, sharpened if you like, compared before and after'),
        enabled,
        run: () => onAction(name, 'upscale'),
      },
    ];
  };
  const render = () => {
    const lines = layOutTextureList(textures, sources);

    list.replaceChildren(
      ...lines.map((line) => {
        if (line.kind === 'heading') {
          return element('div', line.text, 'side-group');
        }
        const row = element('div', undefined, 'texture-row');
        const open = element('button', undefined, 'texture-open');
        const text = element('span', undefined, 'texture-text');
        const more = element('button', '⋯', 'texture-more');

        text.append(element('span', line.texture.name, 'texture-name'), element('span', line.detail, 'texture-detail'));
        open.append(drawThumbnail(line.isMissing ? undefined : getImage(line.texture.stem)), text, element('span', line.where, line.isMissing ? 'where missing' : 'where'));
        open.title = line.title;
        open.disabled = line.isMissing;
        open.dataset.stem = line.texture.stem;
        open.onclick = () => onOpen(line.texture.name);
        more.title = l10n.t('Edit this texture: Edit Image…, Normal Map… or Upscale…');
        more.setAttribute('aria-haspopup', 'menu');
        more.onclick = () => openMenu(listActions(line), { below: more }, more);
        row.append(open, more);
        return row;
      }),
    );
  };

  return {
    list,
    show: (shown, sceneImages) => {
      textures = shown;
      images.clear();
      for (const texture of shown) {
        const image = texture.texture === undefined ? undefined : sceneImages[texture.texture];

        if (image) {
          images.set(texture.stem, image);
        }
      }
      render();
    },
    setSources: (found) => {
      found.forEach((source) => sources.set(source.stem, source));
      render();
    },
    replaceImage: (stem, image) => {
      images.set(stem, image);
      render();
    },
    overrideImage: (stem, image) => {
      if (image) {
        overrides.set(stem, image);
      } else {
        overrides.delete(stem);
      }
      render();
    },
    openPicker: (anchor) => {
      const lines = layOutTextureList(textures, sources);
      const entries = lines.map((line): MenuEntry =>
        line.kind === 'heading'
          ? { heading: line.text }
          : {
              label: line.texture.name,
              detail: [line.where, line.detail].filter(Boolean).join(' · '),
              icon: drawThumbnail(line.isMissing ? undefined : getImage(line.texture.stem)),
              title: line.title,
              run: () => openMenu(listActions(line), { below: anchor }, anchor),
            },
      );

      openMenu(entries.length ? entries : [{ heading: l10n.t('This model draws no texture') }], { below: anchor }, anchor);
    },
  };
};
