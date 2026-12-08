import type { BufferedTemplate, DrawBufferKind, MapCheckFacts, ObjectLimits } from './mapCheck';
import { l10n } from '../../core/l10n';

export interface ObjectLimitTally {
  add(template: string): string | undefined;
  remove(template: string): void;
  readonly total: number;
}

const WAYPOINT_TEMPLATE = '*waypoints/waypoint';
const ROAD_POINT_FLAGS = 0x2 | 0x4;

const BUFFER_LABELS: Record<DrawBufferKind, { instances: keyof ObjectLimits; models: keyof ObjectLimits; label: string }> = {
  tree: { instances: 'trees', models: 'treeModels', label: 'tree' },
  shrub: { instances: 'shrubs', models: 'shrubModels', label: 'shrub' },
  prop: { instances: 'props', models: 'propModels', label: 'prop' },
};

const formatNumber = (value: number): string => value.toLocaleString('en-US');

export const createObjectLimitTally = (
  objects: readonly { template: string; flags: number }[],
  facts: Pick<MapCheckFacts, 'buffered'> | undefined,
  limits: ObjectLimits,
): ObjectLimitTally => {
  const buffered = new Map<string, BufferedTemplate>(facts?.buffered.map((entry) => [entry.template, entry]));
  const instances: Record<DrawBufferKind, number> = { tree: 0, shrub: 0, prop: 0 };
  const models: Record<DrawBufferKind, Map<string, number>> = { tree: new Map(), shrub: new Map(), prop: new Map() };
  let total = 0;

  const count = (template: string, step: 1 | -1) => {
    const entry = buffered.get(template.toLowerCase());

    total += step;
    if (entry) {
      const held = models[entry.kind];
      const left = (held.get(entry.model) ?? 0) + step;

      instances[entry.kind] += step;
      if (left > 0) {
        held.set(entry.model, left);
      } else {
        held.delete(entry.model);
      }
    }
  };

  objects.forEach((object) => {
    if (object.template.toLowerCase() !== WAYPOINT_TEMPLATE && (object.flags & ROAD_POINT_FLAGS) === 0) {
      count(object.template, 1);
    }
  });

  return {
    add(template) {
      if (total + 1 > limits.total.hard) {
        return l10n.t('Objects: the hard limit of {0} is reached', formatNumber(limits.total.hard));
      }

      const entry = buffered.get(template.toLowerCase());

      if (entry) {
        const { instances: instanceKey, models: modelKey, label } = BUFFER_LABELS[entry.kind];

        if (instances[entry.kind] + 1 > limits[instanceKey].hard) {
          return l10n.t(
            '{0}: the hard limit of {1} is reached; the game draws no more',
            { tree: l10n.t('Trees'), shrub: l10n.t('Shrubs'), prop: l10n.t('Props') }[entry.kind] ?? label,
            formatNumber(limits[instanceKey].hard),
          );
        }
        if (!models[entry.kind].has(entry.model) && models[entry.kind].size + 1 > limits[modelKey].hard) {
          return l10n.t('Distinct {0} models: the hard limit of {1} is reached', { tree: l10n.t('tree'), shrub: l10n.t('shrub'), prop: l10n.t('prop') }[entry.kind] ?? label, formatNumber(limits[modelKey].hard));
        }
      }
      count(template, 1);
      return undefined;
    },
    remove(template) {
      count(template, -1);
    },
    get total() {
      return total;
    },
  };
};
