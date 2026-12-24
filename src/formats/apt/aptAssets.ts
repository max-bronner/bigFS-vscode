import { encodeTga } from '../texture/textureEncode';
import {
  getTexturePath,
  isSizedDat,
  parseDat,
  getRunBounds,
  writeDat,
  writeRu,
} from './aptGeometry';
import type { DatLocation } from './aptGeometry';
import type { RuRun, TextureBox } from './aptGeometry';
import { parseAptMovie } from './aptMovie';
import { applyAptEdit } from './writer/applyAptEdit';
import type { AptImage } from './writer/aptImage';
import { l10n } from '../../core/l10n';

export const MAX_TEXTURE = 4096;

const powerOfTwo = (value: number) => 2 ** Math.ceil(Math.log2(value));

export const setShapeGeometry = (
  image: AptImage,
  movieOffset: number,
  name: string,
  shape: number,
  runs: RuRun[],
): Map<string, Uint8Array> => {
  const character = parseAptMovie(image.bytes, movieOffset).characters[shape];

  if (character?.type !== 'shape') {
    throw new Error(`#${shape} is not a shape`);
  }

  const bounds = getRunBounds(runs);

  if (bounds) {
    applyAptEdit(image, movieOffset, {
      kind: 'character',
      id: shape,
      change: { field: 'bounds', value: bounds },
    });
  }
  return new Map([
    [
      `${name}_geometry/${character.geometry}.ru`,
      new TextEncoder().encode(writeRu(runs)),
    ],
  ]);
};

export const addPictureShape = (
  image: AptImage,
  movieOffset: number,
  name: string,
  picture: number,
  [left, top, right, bottom]: TextureBox,
): { id: number; files: Map<string, Uint8Array> } => {
  const width = right - left;
  const height = bottom - top;

  if (parseAptMovie(image.bytes, movieOffset).characters[picture]?.type !== 'image') {
    throw new Error(l10n.t('#{0} is not an image', picture));
  }
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || width > MAX_TEXTURE || height > MAX_TEXTURE) {
    throw new Error(l10n.t('An image is 1 to {0} pixels a side', MAX_TEXTURE));
  }

  const id = applyAptEdit(image, movieOffset, { kind: 'addCharacter', type: 'shape' }).character!;
  const files = setShapeGeometry(image, movieOffset, name, id, [
    {
      style: { kind: 'texture', color: [255, 255, 255, 255], character: picture, transform: [1, 0, 0, 1, left, top] },
      triangles: [0, 0, width, 0, 0, height, width, 0, width, height, 0, height],
      lines: [],
    },
  ]);

  return { id, files };
};

export const addTexture = (
  image: AptImage,
  movieOffset: number,
  name: string,
  dat: string,
  texture: { width: number; height: number; pixels: Uint8Array },
): { id: number; files: Map<string, Uint8Array> } => {
  const { width, height, pixels } = texture;

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_TEXTURE ||
    height > MAX_TEXTURE ||
    pixels.length !== width * height * 4
  ) {
    throw new Error(l10n.t('An image is 1 to {0} pixels a side', MAX_TEXTURE));
  }

  const id = applyAptEdit(image, movieOffset, {
    kind: 'addCharacter',
    type: 'image',
  }).character!;

  applyAptEdit(image, movieOffset, {
    kind: 'character',
    id,
    change: { field: 'texture', value: id },
  });

  const padded = { width: powerOfTwo(width), height: powerOfTwo(height) };
  const out = new Uint8Array(padded.width * padded.height * 4);

  for (let row = 0; row < height; row++) {
    out.set(
      pixels.subarray(row * width * 4, (row + 1) * width * 4),
      row * padded.width * 4,
    );
  }

  const entries = parseDat(dat);
  const location: DatLocation = {
    kind: 'standalone',
    rect: [0, 0, width, height],
    ...(isSizedDat(entries, dat) && {
      textureSize: [padded.width, padded.height],
    }),
  };

  entries.set(id, location);
  return {
    id,
    files: new Map([
      [
        `${name}.dat`,
        Uint8Array.from(writeDat(entries), (c) => c.charCodeAt(0)),
      ],
      [
        getTexturePath(name, id, location),
        encodeTga({ ...padded, pixels: out }, true),
      ],
    ]),
  };
};
