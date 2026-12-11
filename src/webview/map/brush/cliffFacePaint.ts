import type { MapCliffRecord } from '../../../formats/map/mapBlendTiles';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT } from '../../../formats/map/mapTerrain';
import type { TerrainPatch } from '../../../formats/map/mapTerrain';
import { createTileLayout } from '../../../game/terrain/tileLayout';
import type { HeightsView, TerrainView } from '../protocol';
import { getFootprint, joinRects } from './brushCore';
import type { BrushSettings, CellRect } from './brushCore';
import type { BrushPoint, BrushStrokeTarget } from './brushEngine';
import { relayCliffRecords } from './terrainSculpt';
import type { CliffCells } from './terrainSculpt';
import { l10n } from '../../../core/l10n';

export interface CliffFacePaintHost {
  readonly brush: BrushSettings;
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  getEditRefusal(): string | undefined;
  isAdding(): boolean;
  isCliffTextureCleared?(): boolean;
  send(patch: TerrainPatch, label: string): void;
  onChange(rect: CellRect): void;
}

export const createCliffFacePaint = (host: CliffFacePaintHost): BrushStrokeTarget => {
  let stroke: { isAdding: boolean; before: Uint32Array; brushed: Uint8Array; width: number; dirty?: CellRect; frameDirty?: CellRect } | undefined;

  const getTextures = () => host.getTerrain()?.textures;

  const dab = (at: BrushPoint) => {
    const heights = host.getHeights();
    const textures = getTextures();
    const footprint = stroke && heights && textures && getFootprint(at[0], at[1], { ...host.brush, falloff: 'hard' }, heights.width, heights.height);

    if (!stroke || !footprint || !textures) {
      return;
    }

    const { rect, weights } = footprint;
    const cliffs = textures.cliffs as CliffCells['cliffs'];

    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        if (weights[(y - rect.y) * rect.width + x - rect.x] > 0) {
          stroke.brushed[y * stroke.width + x] = 1;
          if (!stroke.isAdding) {
            cliffs[y * stroke.width + x] = 0;
          }
        }
      }
    }
    stroke.dirty = joinRects(stroke.dirty, rect);
    stroke.frameDirty = joinRects(stroke.frameDirty, rect);
  };

  return {
    kind: 'dabs',
    refuse() {
      const refusal = host.getEditRefusal();
      const textures = getTextures();

      if (refusal) {
        return refusal;
      }
      if (!host.getHeights() || !textures) {
        return l10n.t('This map has no texture layout to paint');
      }
      if ((host.getTerrain()?.passability?.version ?? 0) < PAINTED_CLIFF_VERSION) {
        return TOO_OLD_TO_EDIT;
      }
      if (host.isCliffTextureCleared?.() && !textures.cliffRecords.length) {
        return l10n.t('This map has no cliff texture: pick one under Cliff texture first');
      }
      return undefined;
    },
    begin(_at, isInverted) {
      const heights = host.getHeights()!;

      stroke = {
        isAdding: host.isAdding() !== isInverted,
        before: Uint32Array.from(getTextures()!.cliffs),
        brushed: new Uint8Array(heights.width * heights.height),
        width: heights.width,
      };
    },
    dab,
    dabAtPointer: dab,
    flush() {
      if (stroke?.frameDirty) {
        host.onChange(stroke.frameDirty);
        stroke.frameDirty = undefined;
      }
    },
    end() {
      const done = stroke;
      const heights = host.getHeights();
      const textures = getTextures();

      stroke = undefined;
      if (!done?.dirty || !heights || !textures) {
        return;
      }

      const { dirty: rect, brushed, before, width } = done;
      const cells: CliffCells = {
        ...textures,
        cliffs: textures.cliffs as CliffCells['cliffs'],
        cliffRecords: textures.cliffRecords as MapCliffRecord[],
        isCliffTextureCleared: host.isCliffTextureCleared?.(),
      };
      const isBrushed = (x: number, y: number) => brushed[y * width + x] === 1;
      const relaid = done.isAdding
        ? relayCliffRecords(heights, cells, createTileLayout(textures.textureClasses), rect, (x, y) => !isBrushed(x, y) || before[y * width + x] > 0)
        : relayCliffRecords(heights, cells, createTileLayout(textures.textureClasses), rect, (x, y) => !isBrushed(x, y), (x, y) => !isBrushed(x, y));
      const out = new Array<number>(rect.width * rect.height);
      let isChanged = !!relaid?.cliffRecords;

      for (let row = 0; row < rect.height; row++) {
        for (let column = 0; column < rect.width; column++) {
          const at = (rect.y + row) * width + rect.x + column;

          out[row * rect.width + column] = cells.cliffs[at];
          isChanged ||= cells.cliffs[at] !== before[at];
        }
      }
      host.onChange(rect);
      if (isChanged) {
        host.send({ rect, cliffs: out, ...(relaid?.cliffRecords && { cliffRecords: relaid.cliffRecords }) }, done.isAdding ? l10n.t('Add cliff faces') : l10n.t('Remove cliff faces'));
      }
    },
    cancel() {
      const done = stroke;
      const textures = getTextures();

      stroke = undefined;
      if (!done?.dirty || !textures) {
        return;
      }

      const cliffs = textures.cliffs as CliffCells['cliffs'];
      const { dirty: rect, before, width } = done;

      for (let y = rect.y; y < rect.y + rect.height; y++) {
        for (let x = rect.x; x < rect.x + rect.width; x++) {
          cliffs[y * width + x] = before[y * width + x];
        }
      }
      host.onChange(rect);
    },
  };
};
