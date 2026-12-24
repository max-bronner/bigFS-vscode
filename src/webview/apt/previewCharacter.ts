import type { Rect } from '../../formats/apt/aptMovie';
import { buildMaskArea, paintLeaf } from './paint';
import { Player } from './player';
import type { PageMovie } from './protocol';
import { resolve } from './resolve';
import { collect, getImageTexture, getLeafBounds } from './scene';

export interface CharacterPreview {
  bounds: Rect;
  isEmpty: boolean;
  paint(ctx: CanvasRenderingContext2D): void;
}

const MAX_TICKS = 60;

export const previewCharacter = (movie: PageMovie, id: number): CharacterPreview => {
  const found = resolve(movie, id);
  const character = found?.character;

  if (found && character?.type === 'image') {
    const texture = getImageTexture(movie, id);

    return {
      bounds: [0, 0, texture?.width ?? 100, texture?.height ?? 100],
      isEmpty: !texture,
      paint: (ctx) => texture && ctx.drawImage(texture, 0, 0),
    };
  }

  const player = new Player(movie, id, { resolve, scripts: false, rootScripts: false });
  let { leaves } = collect(player);

  for (let tick = 0; tick < MAX_TICKS && !leaves.length; tick++) {
    player.tick();
    ({ leaves } = collect(player));
  }
  player.dispose();

  const own = character && 'bounds' in character ? character.bounds : undefined;

  return {
    bounds: getLeafBounds(leaves) ?? own ?? [0, 0, 100, 100],
    isEmpty: !leaves.length,
    paint: (ctx) => {
      for (const leaf of leaves) {
        ctx.save();
        for (const mask of leaf.masks ?? []) {
          if (mask.length) {
            ctx.clip(buildMaskArea(mask));
          }
        }
        ctx.transform(...leaf.matrix);
        ctx.globalAlpha *= leaf.alpha;
        paintLeaf(ctx, leaf);
        ctx.restore();
      }
    },
  };
};
