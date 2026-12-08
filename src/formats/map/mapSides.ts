import type { DictValue, MapFile } from './mapFile';
import { l10n } from '../../core/l10n';

export const MAX_SIDES = 20;

export const MP_POSITION_COUNT = 8;

export const MAX_SKIRMISH_PLAYERS = 8;

export const CIVILIAN_FACTION = 'FactionCivilian';

export interface SideProperty {
  key: string;
  value: DictValue;
}

export interface SidesInput {
  sides: readonly (readonly SideProperty[])[];
  teams: readonly (readonly SideProperty[])[];
}

export const readSidesInput = (map: MapFile): SidesInput => ({
  sides: map.sides.map((side) => side.entries),
  teams: map.teams.map((team) => team.entries),
});

export interface PlannedSide {
  name: string;
  faction: string;
}

export type SidesEdit =
  | { kind: 'sideAdd'; properties: SideProperty[] }
  | { kind: 'teamAdd'; name: string; owner: string; singleton: boolean }
  | { kind: 'mpPositions'; count: number };

export type SkirmishPlayersPlan =
  | { edit: { kind: 'batch'; edits: SidesEdit[]; label: string }; sides: string[]; teams: string[] }
  | { refusal: string };

const readText = (properties: readonly SideProperty[], key: string): string | undefined => {
  const value = properties.find((property) => property.key === key)?.value;

  return value?.type === 'string' || value?.type === 'wide' ? value.value : undefined;
};

export const getPlayerName = (properties: readonly SideProperty[]): string | undefined => readText(properties, 'playerName');

export interface SkirmishFaction {
  faction: string;
  side: string;
}

export const getSkirmishSideName = (side: string): string => `Skirmish${side}`;

export const getStartWaypointName = (player: number): string => `Player_${player}_Start`;

export const getPlayerNumber = (name: string): number | undefined => {
  const match = /^Player_(\d+)$/i.exec(name);

  return match ? Number(match[1]) : undefined;
};

export const buildSideProperties = ({ name, faction }: PlannedSide): SideProperty[] => [
  { key: 'playerName', value: { type: 'string', value: name } },
  { key: 'playerIsHuman', value: { type: 'bool', value: false } },
  { key: 'playerDisplayName', value: { type: 'wide', value: name || 'Neutral' } },
  { key: 'playerFaction', value: { type: 'string', value: faction } },
  { key: 'playerAllies', value: { type: 'string', value: '' } },
  { key: 'playerEnemies', value: { type: 'string', value: '' } },
];

export const getDefaultTeamName = (player: string): string => `team${player}`;

export const listSkirmishSides = (count: number, factions: readonly SkirmishFaction[]): PlannedSide[] => {
  const skirmish = new Map<string, PlannedSide>();

  for (const { faction, side } of factions) {
    const name = getSkirmishSideName(side);

    if (!skirmish.has(name.toLowerCase())) {
      skirmish.set(name.toLowerCase(), { name, faction });
    }
  }
  return [
    { name: '', faction: '' },
    { name: 'PlyrCivilian', faction: CIVILIAN_FACTION },
    { name: 'PlyrCreeps', faction: CIVILIAN_FACTION },
    ...skirmish.values(),
    ...Array.from({ length: count }, (_, at) => ({ name: `Player_${at + 1}`, faction: CIVILIAN_FACTION })),
  ];
};

export const planSkirmishPlayers = (map: SidesInput, count: number, factions: readonly SkirmishFaction[]): SkirmishPlayersPlan => {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SKIRMISH_PLAYERS) {
    return { refusal: l10n.t('A skirmish map has 1 to {0} players', MAX_SKIRMISH_PLAYERS) };
  }

  const held = new Set(map.sides.map((side) => getPlayerName(side)?.toLowerCase()));
  const teams = new Set(map.teams.map((team) => readText(team, 'teamName')?.toLowerCase()));
  const wanted = listSkirmishSides(count, factions).filter((side) => side.name || !map.sides.length);
  const added = wanted.filter((side) => !held.has(side.name.toLowerCase()));
  const owners = new Map<string, string>();

  for (const side of map.sides) {
    const name = getPlayerName(side);

    if (name !== undefined) {
      owners.set(name.toLowerCase(), name);
    }
  }

  if (map.sides.length + added.length > MAX_SIDES) {
    return {
      refusal: l10n.t('Adding {0} players would give the map {1}; it holds up to {2}', added.length, map.sides.length + added.length, MAX_SIDES),
    };
  }

  const teamOwners = wanted
    .map((side) => owners.get(side.name.toLowerCase()) ?? side.name)
    .filter((owner) => !teams.has(getDefaultTeamName(owner).toLowerCase()));
  const edits: SidesEdit[] = [
    ...added.map((side): SidesEdit => ({ kind: 'sideAdd', properties: buildSideProperties(side) })),
    ...teamOwners.map((owner): SidesEdit => ({ kind: 'teamAdd', name: getDefaultTeamName(owner), owner, singleton: true })),
    { kind: 'mpPositions', count: MP_POSITION_COUNT },
  ];
  const players = wanted.filter((side) => getPlayerNumber(side.name) !== undefined).length;

  return {
    edit: { kind: 'batch', edits, label: l10n.t('Add skirmish players ({0})', players) },
    sides: added.map((side) => side.name || 'neutral'),
    teams: teamOwners.map(getDefaultTeamName),
  };
};

export type PlayerRelation = 'ally' | 'enemy' | 'neutral';

const splitNames = (text: string | undefined): string[] => (text ?? '').split(/\s+/).filter(Boolean);

export const getRelation = (properties: readonly SideProperty[], other: string): PlayerRelation => {
  const lower = other.toLowerCase();

  if (splitNames(readText(properties, 'playerAllies')).some((name) => name.toLowerCase() === lower)) {
    return 'ally';
  }
  return splitNames(readText(properties, 'playerEnemies')).some((name) => name.toLowerCase() === lower) ? 'enemy' : 'neutral';
};

export const setRelation = (
  properties: readonly SideProperty[],
  other: string,
  relation: PlayerRelation,
): { playerAllies: string; playerEnemies: string } => {
  const lower = other.toLowerCase();
  const without = (key: string) => splitNames(readText(properties, key)).filter((name) => name.toLowerCase() !== lower);
  const allies = without('playerAllies');
  const enemies = without('playerEnemies');

  return {
    playerAllies: [...allies, ...(relation === 'ally' ? [other] : [])].join(' '),
    playerEnemies: [...enemies, ...(relation === 'enemy' ? [other] : [])].join(' '),
  };
};

export const readPlayerColour = (properties: readonly SideProperty[]): string | undefined => {
  const value = properties.find((property) => property.key === 'playerColor')?.value;

  return value?.type === 'int' ? `#${(value.value & 0xffffff).toString(16).padStart(6, '0')}` : undefined;
};

export const toPlayerColour = (hex: string, previous?: number): number => {
  const rgb = parseInt(hex.replace(/^#/, ''), 16) & 0xffffff;

  return (((previous ?? 0) & 0xff000000) | rgb) | 0;
};
