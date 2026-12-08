import { ROAD_POINT_FLAGS } from '../../game/terrain/objectBatches';
import { isObjectLayerShown } from './mapModel';
import type { ObjectView } from './protocol';
import { l10n } from '../../core/l10n';

export type MapThingKind = 'object' | 'area' | 'water' | 'river' | 'wave' | 'road';

export type MapThingId = `${MapThingKind}:${number}`;

export type MapSelection = ReadonlySet<MapThingId>;

export type SelectionCombine = 'replace' | 'add' | 'toggle';

export const toObjectId = (index: number): MapThingId => `object:${index}`;

export const toAreaId = (index: number): MapThingId => `area:${index}`;

export const parseThingId = (id: string): { kind: MapThingKind; index: number } | undefined => {
  const match = /^(object|area|water|river|wave|road):(\d+)$/.exec(id);

  return match ? { kind: match[1] as MapThingKind, index: Number(match[2]) } : undefined;
};

export const listSelected = (selection: MapSelection, kind: MapThingKind): number[] =>
  [...selection].flatMap((id) => {
    const thing = parseThingId(id);

    return thing?.kind === kind ? [thing.index] : [];
  });

export const getLastSelected = (selection: MapSelection, kind: MapThingKind): number | undefined =>
  listSelected(selection, kind).pop();

export const getCombine = (modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey?: boolean }): SelectionCombine =>
  modifiers.ctrlKey || modifiers.metaKey ? 'toggle' : modifiers.shiftKey ? 'add' : 'replace';

export const combineSelection = (
  selection: MapSelection,
  things: readonly MapThingId[],
  combine: SelectionCombine,
): Set<MapThingId> => {
  if (combine === 'replace') {
    return new Set(things);
  }

  const next = new Set(selection);

  for (const id of things) {
    if (combine === 'toggle' && next.has(id)) {
      next.delete(id);
    } else {
      next.delete(id);
      next.add(id);
    }
  }

  return next;
};

export const pruneSelection = (
  selection: MapSelection,
  counts: Partial<Record<MapThingKind, number>>,
): Set<MapThingId> =>
  new Set(
    [...selection].filter((id) => {
      const thing = parseThingId(id);

      return !!thing && thing.index < (counts[thing.kind] ?? 0);
    }),
  );

const KIND_NAMES: Record<MapThingKind, [string, string]> = {
  object: [l10n.t('object'), l10n.t('objects')],
  area: [l10n.t('area'), l10n.t('areas')],
  water: [l10n.t('water area'), l10n.t('water areas')],
  river: [l10n.t('river'), l10n.t('rivers')],
  wave: [l10n.t('wave line'), l10n.t('wave lines')],
  road: [l10n.t('road segment'), l10n.t('road segments')],
};

export const formatCount = (count: number, kind: MapThingKind): string =>
  `${count} ${KIND_NAMES[kind][count === 1 ? 0 : 1]}`;

export const describeSelection = (selection: MapSelection): string => {
  const parts = (Object.keys(KIND_NAMES) as MapThingKind[]).flatMap((kind) => {
    const count = listSelected(selection, kind).length;

    return count ? [formatCount(count, kind)] : [];
  });

  if (!parts.length) {
    return l10n.t('Nothing selected');
  }

  const last = parts.pop()!;

  return l10n.t('{0} selected', parts.length ? l10n.t('{0} and {1}', parts.join(', '), last) : last);
};

export interface BoxCandidate {
  id: MapThingId;
  points: readonly (readonly [number, number])[];
}

export const listObjectCandidates = (
  objects: readonly ObjectView[],
  layers: { objects: boolean; waypoints: boolean; starts: boolean },
  project: (object: ObjectView) => readonly [number, number] | undefined,
): BoxCandidate[] =>
  objects.flatMap((object) => {
    if ((object.flags & ROAD_POINT_FLAGS) !== 0 || !isObjectLayerShown(object, layers)) {
      return [];
    }

    const at = project(object);

    return at ? [{ id: toObjectId(object.index), points: [at] }] : [];
  });

export const selectInBox = (
  candidates: readonly BoxCandidate[],
  [left, top, right, bottom]: readonly [number, number, number, number],
): MapThingId[] =>
  candidates
    .filter(
      ({ points }) =>
        points.length > 0 && points.every(([x, y]) => x >= left && x <= right && y >= top && y <= bottom),
    )
    .map(({ id }) => id);
