import type { Vec3 } from './terrainLighting';
import { l10n } from '../../core/l10n';

export const ROAD_POINT_FLAGS = 0x2 | 0x4;

export const INSTANCE_SQUARE = 640;

export interface ObjectBudget {
  templates: number;
  templateTriangles: number;
  triangles: number;
  textureBytes: number;
}

export const OBJECT_BUDGET: ObjectBudget = {
  templates: 600,
  templateTriangles: 100_000,
  triangles: 3_000_000,
  textureBytes: 384 * 1024 * 1024,
};

export type PlacementKind = 'object' | 'waypoint' | 'road';

export interface TemplateGroup {
  key: string;
  name: string;
  placements: number[];
}

export const groupByTemplate = (
  objects: readonly { template: string; flags?: number }[],
  isWaypoint: (index: number) => boolean,
): { groups: TemplateGroup[]; kinds: PlacementKind[] } => {
  const groups = new Map<string, TemplateGroup>();
  const kinds: PlacementKind[] = [];

  objects.forEach((object, index) => {
    if (((object.flags ?? 0) & ROAD_POINT_FLAGS) !== 0) {
      kinds.push('road');
      return;
    }
    if (isWaypoint(index)) {
      kinds.push('waypoint');
      return;
    }
    kinds.push('object');

    const key = object.template.toLowerCase();
    let group = groups.get(key);

    if (!group) {
      group = { key, name: object.template, placements: [] };
      groups.set(key, group);
    }
    group.placements.push(index);
  });
  return { groups: [...groups.values()], kinds };
};

export const orderByDistance = (
  groups: readonly TemplateGroup[],
  positionOf: (index: number) => Vec3,
  focus: Vec3,
): TemplateGroup[] => {
  const nearest = new Map(
    groups.map((group) => [
      group,
      group.placements.reduce((best, index) => {
        const [x, y] = positionOf(index);

        return Math.min(best, (x - focus[0]) ** 2 + (y - focus[1]) ** 2);
      }, Infinity),
    ]),
  );

  return groups
    .map((group, order) => ({ group, order }))
    .sort((a, b) => nearest.get(a.group)! - nearest.get(b.group)! || a.order - b.order)
    .map(({ group }) => group);
};

export interface BudgetSpent {
  templates: number;
  triangles: number;
  textureBytes: number;
}

export const admitModel = (
  spent: BudgetSpent,
  model: { triangles: number; newTextureBytes: number },
  budget: ObjectBudget = OBJECT_BUDGET,
): string | undefined => {
  if (spent.templates >= budget.templates) {
    return l10n.t('over the budget of {0} distinct models', budget.templates);
  }
  if (model.triangles > budget.templateTriangles) {
    return l10n.t('its model has {0} triangles, over {1}', model.triangles, budget.templateTriangles);
  }
  if (spent.triangles + model.triangles > budget.triangles) {
    return l10n.t('over the budget of {0} model triangles', budget.triangles);
  }
  if (spent.textureBytes + model.newTextureBytes > budget.textureBytes) {
    return l10n.t('over the budget of {0} MB of model textures', Math.round(budget.textureBytes / 1048576));
  }
  return undefined;
};

export interface InstanceRun {
  start: number;
  count: number;
  box: [number, number, number, number, number, number];
}

export interface InstanceLayout {
  order: number[];
  runs: InstanceRun[];
}

export const layOutInstances = (
  placements: readonly number[],
  positionOf: (index: number) => Vec3,
  reach: number,
  square = INSTANCE_SQUARE,
): InstanceLayout => {
  const keyed = placements.map((index, order) => {
    const [x, y] = positionOf(index);

    return { index, order, column: Math.floor(x / square), row: Math.floor(y / square) };
  });

  keyed.sort((a, b) => a.row - b.row || a.column - b.column || a.order - b.order);

  const runs: InstanceRun[] = [];

  keyed.forEach(({ index, column, row }, at) => {
    const [x, y, z] = positionOf(index);
    const previous = keyed[at - 1];
    let run = runs.at(-1);

    if (!run || !previous || previous.column !== column || previous.row !== row) {
      run = { start: at, count: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
      runs.push(run);
    }
    run.count++;
    run.box[0] = Math.min(run.box[0], x - reach);
    run.box[1] = Math.min(run.box[1], y - reach);
    run.box[2] = Math.min(run.box[2], z - reach);
    run.box[3] = Math.max(run.box[3], x + reach);
    run.box[4] = Math.max(run.box[4], y + reach);
    run.box[5] = Math.max(run.box[5], z + reach);
  });
  return { order: keyed.map(({ index }) => index), runs };
};

export const listVisibleSpans = (
  runs: readonly InstanceRun[],
  isVisible: (box: InstanceRun['box']) => boolean,
): [start: number, count: number][] => {
  const spans: [number, number][] = [];

  for (const run of runs) {
    if (!isVisible(run.box)) {
      continue;
    }

    const last = spans.at(-1);

    if (last && last[0] + last[1] === run.start) {
      last[1] += run.count;
    } else {
      spans.push([run.start, run.count]);
    }
  }
  return spans;
};

export const getModelReach = (bounds: { min: Vec3; max: Vec3 }): number => {
  let reach = 0;

  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) {
        reach = Math.max(reach, Math.hypot(x, y, z));
      }
    }
  }
  return Number.isFinite(reach) ? reach : 0;
};

export const describeObjectCounts = (
  models: number,
  waiting: number,
  markers: ReadonlyMap<string, number>,
): string => {
  const total = [...markers.values()].reduce((sum, count) => sum + count, 0);
  const reasons = [...markers.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => `${count} ${reason}`);

  return [
    l10n.t('Objects: {0} drawn as models, {1} as markers', models, total),
    waiting ? l10n.t(', {0} loading', waiting) : '',
    reasons.length ? ` (${reasons.join('; ')})` : '',
  ].join('');
};
