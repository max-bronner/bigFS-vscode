import type { MapEdit } from '../../formats/map/mapEdit';
import { getDefaultTeamName } from '../../formats/map/mapSides';
import { joinOwner, splitOwner } from './mapModel';
import type { MapView } from './protocol';
import { countNamingScripts, describeDefaultTeam, getTargetName, getTargetOwner, isDefaultTeam } from './renameEdits';
import { l10n } from '../../core/l10n';

const TEAM_NAME = /^[\x20-\x2e\x30-\x7e]{1,255}$/;

export const buildAddTeam = (
  map: Pick<MapView, 'teams'>,
  owner: string,
  name: string,
): { kind: 'teamAdd'; name: string; owner: string; label: string } | { refusal: string } => {
  const trimmed = name.trim();

  if (!TEAM_NAME.test(trimmed)) {
    return { refusal: l10n.t('A team name is plain ASCII, without a slash.') };
  }
  if (map.teams.some((team) => String(team.find((entry) => entry.key === 'teamName')?.value.value ?? '').toLowerCase() === trimmed.toLowerCase())) {
    return { refusal: l10n.t('A team is called {0} already.', trimmed) };
  }
  return { kind: 'teamAdd', name: trimmed, owner, label: l10n.t('Add team {0}', trimmed) };
};

export const buildDeleteTeam = (map: MapView, index: number): { batch: MapEdit & { label: string }; scripts: number } | { refusal: string } => {
  const target = { kind: 'team' as const, index };
  const name = getTargetName(map, target);
  const owner = getTargetOwner(map, target);

  if (!map.teams[index]) {
    return { refusal: l10n.t('There is no such team.') };
  }
  if (isDefaultTeam(map, target)) {
    return { refusal: describeDefaultTeam(map, target) };
  }

  const readKey = (team: (typeof map.teams)[number], key: string) => String(team.find((entry) => entry.key === key)?.value.value ?? '').toLowerCase();
  const fallback = map.teams.some((team) => readKey(team, 'teamName') === getDefaultTeamName(owner).toLowerCase() && readKey(team, 'teamOwner') === owner.toLowerCase())
    ? joinOwner({ player: owner, team: getDefaultTeamName(owner) })
    : joinOwner({ player: '', team: 'team' });
  const isNameUnique = map.teams.filter((team) => readKey(team, 'teamName') === name.toLowerCase()).length === 1;
  const isOwnedHere = (value: string) => {
    const parts = splitOwner(value);

    return (
      parts.team.toLowerCase() === name.toLowerCase() &&
      (value.includes('/') ? parts.player.toLowerCase() === owner.toLowerCase() : isNameUnique)
    );
  };
  const moved = map.objects.flatMap((object): MapEdit[] => {
    const value = object.properties.find((entry) => entry.key === 'originalOwner')?.value;

    return value?.type === 'string' && value.value && isOwnedHere(value.value)
      ? [{ kind: 'property', owner: { object: object.index }, key: 'originalOwner', value: { type: 'string', value: fallback } }]
      : [];
  });

  return {
    batch: { kind: 'batch', label: l10n.t('Delete team {0}', name || l10n.t('Team {0}', index + 1)), edits: [{ kind: 'teamDelete', index }, ...moved] },
    scripts: name ? countNamingScripts(map, target) : 0,
  };
};
