import { readGround, type GroundHeights, type MapGround } from '../../formats/map/mapGround';
import type { TerrainSource } from '../terrain/terrainChunk';
import type { DebugCheckId, DebugCheckResult } from './debugFinding';
import { findCrowdedStarts, type DebugStart } from './findCrowdedStarts';
import { findFarmRoom, type FarmRule } from './findFarmRoom';
import { findHardSeams } from './findHardSeams';
import { findObjectFlaws, type DebugObject } from './findObjectFlaws';
import { findRoadGaps } from './findRoadGaps';
import { findStretchedCliffs } from './findStretchedCliffs';
import { findUnreachableGround } from './findUnreachableGround';
import { findWaterEdges, type CheckedWater } from './findWaterEdges';
import { l10n } from '../../core/l10n';

export const DEBUG_CHECKS: readonly { id: DebugCheckId; label: string; title: string }[] = [
  { id: 'unreachable', label: l10n.t('Unreachable ground'), title: l10n.t('Walkable ground no ground unit reaches from a start, not marked impassable') },
  { id: 'seams', label: l10n.t('Hard texture edges'), title: l10n.t('Cell edges where the ground shows a cut between two textures: no blend, two blends trading places, or a fade stopping short at a corner') },
  { id: 'waterEdges', label: l10n.t('Visible water edges'), title: l10n.t('Lake edges standing over lower ground, so the water\'s border shows') },
  { id: 'stretchedCliffs', label: l10n.t('Stretched cliffs'), title: l10n.t('Steep cells with no cliff mapping, their texture stretched down the face') },
  { id: 'objects', label: l10n.t('Misplaced objects'), title: l10n.t('Objects off the map, floating or placed twice on one spot') },
  { id: 'roads', label: l10n.t('Roads that miss'), title: l10n.t('Road ends of one type a few units apart that do not join') },
  { id: 'starts', label: l10n.t('Crowded starts'), title: l10n.t('Starts whose castles overlap each other\'s ground') },
  { id: 'farmSpots', label: l10n.t('Farm spots'), title: l10n.t('Every spot a farm may take by the game\'s claim rule, on every layer, counted per start\'s area') },
];

export interface DebugMapInput {
  heights: GroundHeights | undefined;
  terrainVersion: number;
  textures: TerrainSource['textures'] | undefined;
  water: readonly CheckedWater[];
  rivers: readonly (readonly (readonly [number, number])[])[];
  objects: readonly DebugObject[];
  starts: readonly DebugStart[];
  castleRadius: number;
  farmRule?: FarmRule;
}

export const getRiverOutline = (lines: readonly { a: readonly [number, number]; b: readonly [number, number] }[]): [number, number][] => [
  ...lines.map(({ a }): [number, number] => [a[0], a[1]]),
  ...lines.map(({ b }): [number, number] => [b[0], b[1]]).reverse(),
];

interface Kept {
  key: readonly unknown[];
  result: DebugCheckResult;
}

const isSameKey = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((value, at) => value === b[at]);

export const createDebugChecker = () => {
  const kept = new Map<DebugCheckId, Kept>();
  let groundKey: readonly unknown[] = [];
  let ground: MapGround | undefined;

  const getGround = (input: DebugMapInput): MapGround | undefined => {
    const key = [input.heights, input.terrainVersion, input.water];

    if (!isSameKey(key, groundKey)) {
      groundKey = key;
      ground = input.heights && readGround(input.heights, input.water);
    }
    return ground;
  };

  const runCheck = (id: DebugCheckId, key: readonly unknown[], work: () => DebugCheckResult): DebugCheckResult => {
    const entry = kept.get(id);

    if (entry && isSameKey(entry.key, key)) {
      return entry.result;
    }
    const began = performance.now();
    const result = work();

    result.elapsed = performance.now() - began;
    kept.set(id, { key, result });
    return result;
  };

  const run = (input: DebugMapInput, ids: ReadonlySet<DebugCheckId>): DebugCheckResult[] => {
    const heights = input.heights;
    const source = heights && { ...heights, textures: input.textures };
    const startsKey = JSON.stringify(input.starts);

    return DEBUG_CHECKS.filter(({ id }) => ids.has(id)).map(({ id }): DebugCheckResult => {
      switch (id) {
        case 'unreachable': {
          const map = getGround(input);

          return runCheck(id, [map, startsKey], () => (map ? findUnreachableGround(map, input.starts.map(({ x, y }) => [x, y] as const)) : { id, findings: [] }));
        }
        case 'seams':
          return runCheck(id, [heights, input.terrainVersion, input.textures], () =>
            heights ? findHardSeams(heights, input.textures) : { id, findings: [] },
          );
        case 'waterEdges':
          return runCheck(id, [heights, input.terrainVersion, input.water], () => (source ? findWaterEdges(input.water, source) : { id, findings: [] }));
        case 'stretchedCliffs':
          return runCheck(id, [heights, input.terrainVersion, input.textures], () => (source ? findStretchedCliffs(source) : { id, findings: [] }));
        case 'objects': {
          const map = getGround(input);

          return runCheck(id, [input.objects, map, input.water, input.rivers], () => findObjectFlaws(input.objects, map, input.water, input.rivers));
        }
        case 'roads':
          return runCheck(id, [input.objects], () => findRoadGaps(input.objects));
        case 'starts':
          return runCheck(id, [startsKey, input.castleRadius], () => findCrowdedStarts(input.starts, input.castleRadius));
        case 'farmSpots': {
          const map = getGround(input);
          const rule = input.farmRule;

          return runCheck(id, [map, startsKey, JSON.stringify(rule)], () => (map && rule ? findFarmRoom(map, input.starts, rule) : { id, findings: [] }));
        }
      }
    });
  };

  return { run };
};
