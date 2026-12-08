import type { DictValue } from './mapFile';
import type { ScriptReference } from './mapScriptRefs';
import { getDefaultTeamName, getPlayerName, getPlayerNumber, getStartWaypointName, type SideProperty, type SidesInput } from './mapSides';
import { l10n } from '../../core/l10n';

export interface PlayerRemovalInput extends SidesInput {
  objects: readonly { index: number; properties: readonly SideProperty[] }[];
  references: readonly ScriptReference[];
  scripts: readonly (readonly ScriptNodeShape[])[];
}

export type ScriptNodeShape =
  | { kind: 'group'; children: readonly ScriptNodeShape[] }
  | { kind: 'script'; active: boolean; activeAt: number };

export type PlayerRemovalEdit =
  | { kind: 'sideDelete'; index: number }
  | { kind: 'teamDelete'; index: number }
  | { kind: 'objectDelete'; index: number }
  | { kind: 'dict'; owner: { side: number } | { team: number }; key: string; value: DictValue }
  | { kind: 'property'; owner: { object: number }; key: string; value: DictValue }
  | { kind: 'scriptRename'; target: 'waypoint' | 'team' | 'player'; from: string; to: string; owner?: string; toOwner?: string }
  | { kind: 'scriptActive'; at: number; active: boolean };

export type PlayerRemovalPlan =
  | {
      edit: { kind: 'batch'; edits: PlayerRemovalEdit[]; label: string };
      renamed: [string, string][];
      orphanedScripts: number;
    }
  | { refusal: string };

const NEUTRAL_OWNER = '/team';

const readText = (properties: readonly SideProperty[], key: string): string | undefined => {
  const value = properties.find((property) => property.key === key)?.value;

  return value?.type === 'string' || value?.type === 'wide' ? value.value : undefined;
};

export const REMOVED_SUFFIX = ' (removed)';

const splitOwner = (owner: string): { player: string; team: string } => {
  const slash = owner.indexOf('/');

  return slash < 0 ? { player: '', team: owner } : { player: owner.slice(0, slash), team: owner.slice(slash + 1) };
};

const findScript = (scripts: PlayerRemovalInput['scripts'], path: readonly number[]): Extract<ScriptNodeShape, { kind: 'script' }> | undefined => {
  let nodes: readonly ScriptNodeShape[] | undefined = scripts?.[path[0]];
  let node: ScriptNodeShape | undefined;

  for (const place of path.slice(1)) {
    node = nodes?.[place];
    nodes = node?.kind === 'group' ? node.children : undefined;
  }
  return node?.kind === 'script' ? node : undefined;
};

const getStartNumber = (name: string): number | undefined => {
  const match = /^Player_(\d+)_Start$/i.exec(name);

  return match ? Number(match[1]) : undefined;
};

const renameTeam = (team: string, from: string, to: string): string => {
  const stem = getDefaultTeamName(from).toLowerCase();
  const lower = team.toLowerCase();

  if (lower === stem) {
    return getDefaultTeamName(to);
  }
  return lower.startsWith(`${stem}_`) ? `${getDefaultTeamName(to)}${team.slice(stem.length)}` : team;
};

const rewriteNames = (text: string, removed: string, renames: ReadonlyMap<string, string>): string =>
  text
    .split(/\s+/)
    .filter((name) => name && name.toLowerCase() !== removed)
    .map((name) => renames.get(name.toLowerCase()) ?? name)
    .join(' ');

export const planRemovePlayer = (map: PlayerRemovalInput, index: number): PlayerRemovalPlan => {
  const side = map.sides[index];
  const name = side && getPlayerName(side);

  if (!side || name === undefined) {
    return { refusal: l10n.t('There is no such player') };
  }
  if (!name) {
    return { refusal: l10n.t('The neutral player stays: every map holds it') };
  }

  const removed = name.toLowerCase();
  const number = getPlayerNumber(name);
  const renames = new Map<string, string>();

  if (number !== undefined) {
    for (const other of map.sides) {
      const otherName = getPlayerName(other) ?? '';
      const otherNumber = getPlayerNumber(otherName);

      if (otherNumber !== undefined && otherNumber > number) {
        renames.set(otherName.toLowerCase(), otherName.replace(/\d+$/, String(otherNumber - 1)));
      }
    }
  }

  const edits: PlayerRemovalEdit[] = [{ kind: 'sideDelete', index }];
  const startRenames = new Map<string, string>();
  const removedTeams = new Set<string>();
  const teamRenames = new Map<string, { name: string; owner: string }>();

  map.sides.forEach((other, at) => {
    const otherName = getPlayerName(other) ?? '';
    const renamed = renames.get(otherName.toLowerCase());

    if (at === index) {
      return;
    }
    if (renamed) {
      edits.push({ kind: 'dict', owner: { side: at }, key: 'playerName', value: { type: 'string', value: renamed } });

      const display = other.find((property) => property.key === 'playerDisplayName')?.value;

      if ((display?.type === 'wide' || display?.type === 'string') && display.value.toLowerCase() === otherName.toLowerCase()) {
        edits.push({ kind: 'dict', owner: { side: at }, key: 'playerDisplayName', value: { type: display.type, value: renamed } });
      }
    }
    for (const key of ['playerAllies', 'playerEnemies']) {
      const text = readText(other, key);
      const next = text === undefined ? undefined : rewriteNames(text, removed, renames);

      if (text !== undefined && next !== undefined && next !== text.split(/\s+/).filter(Boolean).join(' ')) {
        edits.push({ kind: 'dict', owner: { side: at }, key, value: { type: 'string', value: next } });
      }
    }
  });

  map.objects.forEach((object) => {
    const waypoint = readText(object.properties, 'waypointName');
    const start = waypoint === undefined ? undefined : getStartNumber(waypoint);

    if (waypoint === undefined || start === undefined || number === undefined) {
      return;
    }
    if (start === number) {
      edits.push({ kind: 'objectDelete', index: object.index });
    } else if (start > number) {
      const to = getStartWaypointName(start - 1);

      startRenames.set(waypoint.toLowerCase(), to);
      edits.push({ kind: 'property', owner: { object: object.index }, key: 'waypointName', value: { type: 'string', value: to } });
    }
  });

  map.teams.forEach((team, at) => {
    const owner = readText(team, 'teamOwner') ?? '';
    const teamName = readText(team, 'teamName') ?? '';
    const newOwner = renames.get(owner.toLowerCase());

    if (owner.toLowerCase() === removed) {
      removedTeams.add(teamName.toLowerCase());
      edits.push({ kind: 'teamDelete', index: at });
      return;
    }
    if (newOwner) {
      const newName = renameTeam(teamName, owner, newOwner);

      teamRenames.set(`${owner}/${teamName}`.toLowerCase(), { name: newName, owner: newOwner });
      edits.push({ kind: 'dict', owner: { team: at }, key: 'teamOwner', value: { type: 'string', value: newOwner } });
      if (newName !== teamName) {
        edits.push({ kind: 'dict', owner: { team: at }, key: 'teamName', value: { type: 'string', value: newName } });
      }
    }
    for (const key of ['teamHome', 'teamReinforcementOrigin']) {
      const home = readText(team, key);
      const to = home === undefined ? undefined : startRenames.get(home.toLowerCase());

      if (to) {
        edits.push({ kind: 'dict', owner: { team: at }, key, value: { type: 'string', value: to } });
      }
    }
  });

  const teamsByName = new Map<string, number>();

  for (const team of map.teams) {
    const teamName = (readText(team, 'teamName') ?? '').toLowerCase();

    teamsByName.set(teamName, (teamsByName.get(teamName) ?? 0) + 1);
  }

  map.objects.forEach((object) => {
    const owner = readText(object.properties, 'originalOwner');

    if (owner === undefined || !owner) {
      return;
    }

    const { player, team } = splitOwner(owner);
    const isBare = !owner.includes('/');
    const bareRename = isBare && teamsByName.get(team.toLowerCase()) === 1 ? [...teamRenames].find(([key]) => key.endsWith(`/${team.toLowerCase()}`))?.[1] : undefined;
    const isRemoved = player.toLowerCase() === removed || (!player && removedTeams.has(team.toLowerCase()) && (!isBare || teamsByName.get(team.toLowerCase()) === 1));
    const renamed = isBare ? bareRename : teamRenames.get(owner.toLowerCase());
    const next = isRemoved ? NEUTRAL_OWNER : renamed ? (isBare ? renamed.name : `${renamed.owner}/${renamed.name}`) : owner;

    if (next !== owner) {
      edits.push({ kind: 'property', owner: { object: object.index }, key: 'originalOwner', value: { type: 'string', value: next } });
    }
  });

  const scriptRenames = new Map<string, PlayerRemovalEdit>();
  const orphaned = new Map<string, readonly number[]>();
  const removedName = `${name}${REMOVED_SUFFIX}`;
  const orphan = (reference: ScriptReference, key: string, rename: PlayerRemovalEdit) => {
    scriptRenames.set(key, rename);
    if (reference.path[0] !== index) {
      orphaned.set(reference.path.join('/'), reference.path);
    }
  };

  for (const reference of map.references) {
    const lower = reference.name.toLowerCase();

    if (reference.kind === 'waypoint') {
      const to = startRenames.get(lower);

      if (to && to !== reference.name) {
        scriptRenames.set(`waypoint:${reference.name}`, { kind: 'scriptRename', target: 'waypoint', from: reference.name, to });
      } else if (number !== undefined && getStartNumber(reference.name) === number) {
        orphan(reference, `waypoint:${reference.name}`, { kind: 'scriptRename', target: 'waypoint', from: reference.name, to: `${reference.name}${REMOVED_SUFFIX}` });
      }
    } else if (reference.kind === 'team') {
      const owner = reference.owner ?? '';
      const newOwner = renames.get(owner.toLowerCase());

      if (owner.toLowerCase() === removed) {
        orphan(reference, `team:${owner}/${reference.name}`, {
          kind: 'scriptRename',
          target: 'team',
          from: reference.name,
          to: reference.name,
          owner,
          toOwner: removedName,
        });
      } else if (newOwner) {
        scriptRenames.set(`team:${owner}/${reference.name}`, {
          kind: 'scriptRename',
          target: 'team',
          from: reference.name,
          to: renameTeam(reference.name, owner, newOwner),
          owner,
          toOwner: newOwner,
        });
      }
    } else if (reference.kind === 'player') {
      const to = renames.get(lower);

      if (lower === removed) {
        orphan(reference, `player:${lower}`, { kind: 'scriptRename', target: 'player', from: reference.name, to: removedName });
      } else if (to) {
        scriptRenames.set(`player:${lower}`, { kind: 'scriptRename', target: 'player', from: reference.name, to });
      }
    }
  }
  edits.push(...scriptRenames.values());

  const turnedOff = [...orphaned.values()].flatMap((path) => {
    const script = findScript(map.scripts, path);

    return script?.active ? [script.activeAt] : [];
  });

  edits.push(...turnedOff.map((at): PlayerRemovalEdit => ({ kind: 'scriptActive', at, active: false })));

  const renamed = [...renames].map(([from, to]): [string, string] => [
    map.sides.map((other) => getPlayerName(other) ?? '').find((each) => each.toLowerCase() === from) ?? from,
    to,
  ]);

  return {
    edit: {
      kind: 'batch',
      edits,
      label: renamed.length ? l10n.t('Remove player {0} and renumber {1}', name, renamed.length === 1 ? l10n.t('one player') : l10n.t('{0} players', renamed.length)) : l10n.t('Remove player {0}', name),
    },
    renamed,
    orphanedScripts: turnedOff.length,
  };
};
