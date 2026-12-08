import { formatCount } from './mapSelection';
import { l10n } from '../../core/l10n';

export const labelMove = (count: number): string => (count === 1 ? l10n.t('Move object') : l10n.t('Move {0}', formatCount(count, 'object')));

export const labelTurn = (count: number): string => (count === 1 ? l10n.t('Turn object') : l10n.t('Turn {0}', formatCount(count, 'object')));

const labelThings = (verb: string, objects: number, areaNames: readonly string[]): string => {
  if (!objects && areaNames.length === 1) {
    return l10n.t({ message: '{0} area {1}', comment: 'an action, then the area it acts on' }, verb, areaNames[0]);
  }

  const parts = [
    ...(objects ? [objects === 1 && !areaNames.length ? l10n.t('object') : formatCount(objects, 'object')] : []),
    ...(areaNames.length ? [formatCount(areaNames.length, 'area')] : []),
  ];

  return l10n.t({ message: '{0} {1}', comment: 'an action, then what it acts on' }, verb, parts.join(l10n.t(' and ')));
};

export const labelDelete = (objects: number, areaNames: readonly string[]): string => labelThings(l10n.t({ message: 'Delete', comment: 'an action in an undo label' }), objects, areaNames);

export const labelCut = (objects: number, areaNames: readonly string[]): string => labelThings(l10n.t({ message: 'Cut', comment: 'an action in an undo label' }), objects, areaNames);

export const labelPaste = (objects: number, areaNames: readonly string[]): string => labelThings(l10n.t({ message: 'Paste', comment: 'an action in an undo label' }), objects, areaNames);

export const labelReplaceTemplate = (from: string, to: string, count: number): string =>
  l10n.t('Replace {0} with {1} on {2}', from, to, formatCount(count, 'object'));

export const labelAddObject = (template: string, isWaypoint: boolean): string =>
  isWaypoint ? l10n.t('Add waypoint') : l10n.t('Add {0}', template);

export const labelLink = (from: string, to: string, isAdded: boolean): string =>
  `${isAdded ? l10n.t('Link') : l10n.t('Remove link')} ${from} → ${to}`;

export const labelAddArea = (name: string): string => l10n.t('Add area {0}', name);

export const labelMovePoint = (areaName: string): string => l10n.t('Move point of {0}', areaName);

export const describeNamers = (scripts: number, teams = 0): string => {
  const parts = [
    ...(scripts ? [scripts === 1 ? l10n.t('1 script') : l10n.t('{0} scripts', scripts)] : []),
    ...(teams ? [teams === 1 ? l10n.t('1 team') : l10n.t('{0} teams', teams)] : []),
  ];

  return parts.length === 2 ? l10n.t('{0} and {1}', parts[0], parts[1]) : (parts[0] ?? '');
};

export const labelRename = (kind: 'waypoint' | 'area' | 'team', name: string, scripts = 0, teams = 0): string => {
  const namers = describeNamers(scripts, teams);
  const where = namers ? l10n.t(' in {0}', namers) : '';

  return kind === 'waypoint'
    ? l10n.t('Rename waypoint to {0}{1}', name, where)
    : kind === 'area'
      ? l10n.t('Rename area to {0}{1}', name, where)
      : l10n.t('Rename team to {0}{1}', name, where);
};

export const labelAddPoint = (areaName: string): string => l10n.t('Add point to {0}', areaName);

export const labelRemovePoint = (areaName: string): string => l10n.t('Remove point of {0}', areaName);

export const labelSetField = (field: string, thing: string): string => l10n.t('Set {0} of {1}', field, thing);

export const labelRemoveProperty = (key: string, thing: string): string => l10n.t('Remove {0} from {1}', key, thing);

export const labelChangeTemplate = (thing: string, template: string): string =>
  l10n.t('Change template of {0} to {1}', thing, template);

export const labelDuplicate = (count: number): string =>
  count === 1 ? l10n.t('Duplicate object') : l10n.t('Duplicate {0}', formatCount(count, 'object'));

export const labelRaise = (count: number, dz: number): string => {
  const objects = count === 1 ? l10n.t('object') : formatCount(count, 'object');

  return dz < 0 ? l10n.t('Lower {0}', objects) : l10n.t('Raise {0}', objects);
};

export const labelAddFromPlayground = (count: number): string =>
  l10n.t('Add {0} from the playground', count === 1 ? l10n.t('object') : formatCount(count, 'object'));

export const labelAddLinkedWaypoint = (from: string): string => l10n.t('Add waypoint linked from {0}', from);

export const labelAddStart = (name: string): string => l10n.t('Add start position {0}', name);

export const labelMoveArea = (areaName: string): string => l10n.t('Move area {0}', areaName);

export const labelAddTeam = (name: string): string => l10n.t('Add team {0}', name);
