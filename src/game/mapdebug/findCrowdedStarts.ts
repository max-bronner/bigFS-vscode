import type { DebugCheckResult, DebugFinding } from './debugFinding';
import { l10n } from '../../core/l10n';

export interface DebugStart {
  name: string;
  x: number;
  y: number;
}

export interface CrowdedStarts extends DebugCheckResult {
  id: 'starts';
  lines: number[];
}

export const findCrowdedStarts = (starts: readonly DebugStart[], castleRadius: number): CrowdedStarts => {
  const lines: number[] = [];
  const findings: DebugFinding[] = [];

  starts.forEach((start, at) => {
    for (const other of starts.slice(at + 1)) {
      const distance = Math.hypot(other.x - start.x, other.y - start.y);

      if (distance < 2 * castleRadius) {
        lines.push(start.x, start.y, other.x, other.y);
        findings.push({
          severity: 'warning',
          message: l10n.t('{0} and {1} stand {2} apart; their castles (radius {3}) overlap', start.name, other.name, Math.round(distance), castleRadius),
          at: [(start.x + other.x) / 2, (start.y + other.y) / 2],
        });
      }
    }
  });
  return { id: 'starts', findings, lines };
};
