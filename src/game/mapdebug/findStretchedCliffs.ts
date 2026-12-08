import type { TerrainSource } from '../terrain/terrainChunk';
import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { getCellCentre } from './findUnreachableGround';
import { groupCells } from './groupCells';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

export const STRETCH_RANGE = 60;

export const MAX_LISTED_CLIFFS = 200;

const WARNING_CELLS = 8;

export interface StretchedCliffs extends DebugCheckResult {
  id: 'stretchedCliffs';
  cells: Uint8Array;
}

export const findStretchedCliffs = (source: Pick<TerrainSource, 'width' | 'height' | 'border' | 'samples' | 'verticalScale' | 'textures'>): StretchedCliffs => {
  const { width, height, samples, textures } = source;
  const columns = Math.max(0, width - 1);
  const rows = Math.max(0, height - 1);
  const cells = new Uint8Array(columns * rows);
  const scale = Number.isFinite(source.verticalScale) ? Math.abs(source.verticalScale) : 0;

  if (!textures || !scale || samples.length < width * height) {
    return { id: 'stretchedCliffs', findings: [], cells };
  }
  const limit = STRETCH_RANGE / scale;

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const at = row * width + column;
      const a = Number(samples[at]);
      const b = Number(samples[at + 1]);
      const c = Number(samples[at + width]);
      const d = Number(samples[at + width + 1]);

      if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > limit && !Number(textures.cliffs[at] ?? 0)) {
        cells[row * columns + column] = 1;
      }
    }
  }
  const findings = groupCells(cells, columns, rows)
    .slice(0, MAX_LISTED_CLIFFS)
    .map((group): DebugFinding => ({
      severity: group.count >= WARNING_CELLS ? 'warning' : 'note',
      message: l10n.t('{0} with no cliff mapping: the texture shows stretched', formatCount(group.count, l10n.t('steep cell'), l10n.t('steep cells'))),
      at: getCellCentre({ columns, border: source.border }, group.centre),
    }));

  return { id: 'stretchedCliffs', findings, cells };
};
