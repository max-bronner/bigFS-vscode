import type { MapEdit } from '../../formats/map/mapEdit';
import { countScripts, listReferencesTo, type ScriptNameTarget } from '../../formats/map/mapScriptRefs';
import { labelRename } from './editLabels';
import { getObjectName, isWaypoint, joinOwner } from './mapModel';
import type { MapView } from './protocol';
import { l10n } from '../../core/l10n';

export type RenameTarget = { kind: 'waypoint' | 'area' | 'team'; index: number };

export const getTargetName = (map: MapView, target: RenameTarget): string => {
  if (target.kind === 'area') {
    return map.triggerAreas[target.index]?.name ?? '';
  }
  if (target.kind === 'team') {
    const value = map.teams[target.index]?.find((entry) => entry.key === 'teamName')?.value.value;

    return typeof value === 'string' ? value : '';
  }

  const object = map.objects[target.index];

  return object ? getObjectName(object) : '';
};

export const getTargetOwner = (map: MapView, target: RenameTarget): string => {
  const value = target.kind === 'team' ? map.teams[target.index]?.find((entry) => entry.key === 'teamOwner')?.value.value : undefined;

  return typeof value === 'string' ? value : '';
};

export const getScriptName = (map: MapView, target: RenameTarget): ScriptNameTarget =>
  target.kind === 'team'
    ? { kind: 'team', name: getTargetName(map, target), owner: getTargetOwner(map, target) }
    : { kind: target.kind, name: getTargetName(map, target) };

export const countNamingScripts = (map: MapView, target: RenameTarget): number =>
  countScripts(listReferencesTo(map.scriptReferences, [getScriptName(map, target)]));

const WAYPOINT_TEAM_KEYS = ['teamHome', 'teamReinforcementOrigin'];

export interface TeamWaypointField {
  team: number;
  teamName: string;
  key: string;
}

export const listTeamFieldsNaming = (map: MapView, waypoint: string): TeamWaypointField[] =>
  waypoint
    ? map.teams.flatMap((team, index) => {
        const teamName = team.find((entry) => entry.key === 'teamName')?.value.value;

        return team
          .filter((entry) => WAYPOINT_TEAM_KEYS.includes(entry.key) && entry.value.type === 'string' && entry.value.value === waypoint)
          .map((entry) => ({ team: index, teamName: typeof teamName === 'string' ? teamName : l10n.t('Team {0}', index + 1), key: entry.key }));
      })
    : [];

export const countNamingTeams = (map: MapView, target: RenameTarget): number =>
  target.kind === 'waypoint' ? new Set(listTeamFieldsNaming(map, getTargetName(map, target)).map((field) => field.team)).size : 0;

const listOtherNames = (map: MapView, target: RenameTarget): string[] => {
  if (target.kind === 'area') {
    return map.triggerAreas.filter((_, index) => index !== target.index).map((area) => area.name);
  }
  if (target.kind === 'waypoint') {
    return map.objects.filter((object) => object.index !== target.index && isWaypoint(object)).map(getObjectName);
  }

  const owner = getTargetOwner(map, target);

  return map.teams.flatMap((_, index) =>
    index !== target.index && getTargetOwner(map, { kind: 'team', index }) === owner ? [getTargetName(map, { kind: 'team', index })] : [],
  );
};

export const isDefaultTeam = (map: MapView, target: RenameTarget): boolean =>
  target.kind === 'team' && getTargetName(map, target).toLowerCase() === `team${getTargetOwner(map, target)}`.toLowerCase();

export const describeDefaultTeam = (map: MapView, target: RenameTarget): string =>
  l10n.t('The default team of {0} keeps its name: the game finds it as team{1}.', getTargetOwner(map, target) || l10n.t('the neutral player'), getTargetOwner(map, target));

const TEAM_NAME = /^[\x20-\x2e\x30-\x7e]{1,255}$/;

export const checkRename = (map: MapView, target: RenameTarget, to: string): string | undefined => {
  const name = to.trim().toLowerCase();

  if (isDefaultTeam(map, target)) {
    return describeDefaultTeam(map, target);
  }
  if (target.kind === 'team' && !TEAM_NAME.test(to.trim())) {
    return l10n.t('A team name is plain ASCII, without a slash.');
  }
  if (listOtherNames(map, target).some((other) => other.toLowerCase() === name)) {
    return target.kind === 'team'
      ? l10n.t('This name is taken by another team of {0}.', getTargetOwner(map, target) || l10n.t('the neutral player'))
      : l10n.t('This name is taken by another {0}.', target.kind);
  }
  return undefined;
};

const renameThing = (map: MapView, target: RenameTarget, from: string, to: string): MapEdit[] => {
  if (target.kind === 'area') {
    return [{ kind: 'areaSet', index: target.index, name: to }];
  }
  if (target.kind === 'waypoint') {
    return [{ kind: 'property', owner: { object: target.index }, key: 'waypointName', value: { type: 'string', value: to } }];
  }
  const player = getTargetOwner(map, target);

  return [
    { kind: 'dict', owner: { team: target.index }, key: 'teamName', value: { type: 'string', value: to } },
    ...map.objects.flatMap((object): MapEdit[] => {
      const owner = object.properties.find((entry) => entry.key === 'originalOwner')?.value;

      if (owner?.type !== 'string' || owner.value !== joinOwner({ player, team: from })) {
        return [];
      }
      return [{ kind: 'property', owner: { object: object.index }, key: 'originalOwner', value: { type: 'string', value: joinOwner({ player, team: to }) } }];
    }),
  ];
};

export const buildRenameBatch = (map: MapView, target: RenameTarget, to: string, withNamers: boolean): (MapEdit & { label: string }) | undefined => {
  const from = getTargetName(map, target);
  const name = to.trim();

  if (!name || name === from || checkRename(map, target, name)) {
    return undefined;
  }

  const scripts = withNamers ? countNamingScripts(map, target) : 0;
  const teamFields = withNamers && target.kind === 'waypoint' ? listTeamFieldsNaming(map, from) : [];

  return {
    kind: 'batch',
    label: labelRename(target.kind, name, scripts, new Set(teamFields.map((field) => field.team)).size),
    edits: [
      ...renameThing(map, target, from, name),
      ...teamFields.map((field): MapEdit => ({ kind: 'dict', owner: { team: field.team }, key: field.key, value: { type: 'string', value: name } })),
      ...(scripts
        ? [{ kind: 'scriptRename' as const, target: target.kind, from, to: name, ...(target.kind === 'team' ? { owner: getTargetOwner(map, target) } : {}) }]
        : []),
    ],
  };
};
