import { getTexturePath, writeDat, writeRu } from './aptGeometry';
import type { DatLocation } from './aptGeometry';
import type { Character, Rect } from './aptMovie';

export const writeBoxRu = ([left, top, right, bottom]: Rect): Uint8Array =>
  new TextEncoder().encode(
    writeRu([
      {
        style: { kind: 'solid', color: [255, 255, 255, 255] },
        triangles: [
          left, top, right, top, left, bottom,
          right, top, right, bottom, left, bottom,
        ],
        lines: [],
      },
    ]),
  );

export const listRemovalFiles = (
  name: string,
  removed: Character,
  characters: Character[],
  dat: Map<number, DatLocation>,
): Map<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>();
  const others = characters.filter((each) => each.id !== removed.id);

  if (
    removed.type === 'shape' &&
    !others.some(
      (each) => each.type === 'shape' && each.geometry === removed.geometry,
    )
  ) {
    files.set(`${name}_geometry/${removed.geometry}.ru`, new Uint8Array());
  } else if (removed.type === 'image') {
    const location = dat.get(removed.texture);
    const isStillUsed = others.some(
      (each) => each.type === 'image' && each.texture === removed.texture,
    );

    if (location && !isStillUsed) {
      const path = getTexturePath(name, removed.texture, location);

      dat.delete(removed.texture);
      files.set(
        `${name}.dat`,
        Uint8Array.from(writeDat(dat), (c) => c.charCodeAt(0)),
      );
      if (
        ![...dat].some(
          ([id, place]) => getTexturePath(name, id, place) === path,
        )
      ) {
        files.set(path, new Uint8Array());
      }
    }
  }
  return files;
};
