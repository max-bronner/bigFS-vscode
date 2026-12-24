import { toBareName } from './scriptUses';
import type { ScriptIndex } from './indexScripts';
import { listScriptLines } from './scriptNodes';
import type { ScriptChoiceSource } from './scriptParameters';
import { l10n } from '../../core/l10n';

export interface ScriptChoices {
  templates: string[];
  sounds: string[];
  speech: string[];
  music: string[];
  movies: string[];
  sciences: string[];
  upgrades: string[];
  specialPowers: string[];
  commandButtons: string[];
  labels: { label: string; text: string }[];
}

type Entries = readonly { key: string; value: { value: unknown } }[];

export interface ScriptChoiceMap {
  teams: readonly Entries[];
  sides: readonly Entries[];
  objects: readonly { template: string; properties: Entries }[];
  triggerAreas: readonly { name: string }[];
  cameras?: readonly string[];
}

export interface Choice {
  value: string;
  label: string;
  detail?: string;
}

export interface ChoiceSources {
  map: ScriptChoiceMap;
  index: ScriptIndex;
  ini: ScriptChoices | undefined;
  type: number;
  side: string;
}

const read = (entries: Entries, key: string): string => String(entries.find((entry) => entry.key === key)?.value.value ?? '');

const getName = (object: ScriptChoiceMap['objects'][number]): string => read(object.properties, 'waypointName') || read(object.properties, 'objectName');

const isWaypoint = (object: ScriptChoiceMap['objects'][number]): boolean => object.template.toLowerCase() === '*waypoints/waypoint';

const plain = (names: readonly string[]): Choice[] => names.map((value) => ({ value, label: value }));

const listUsedValues = (index: ScriptIndex, type: number): Choice[] => {
  const counts = new Map<string, number>();

  for (const entry of index.entries) {
    for (const { call } of listScriptLines(entry.node)) {
      for (const value of call.record?.values ?? []) {
        if (value.type === type && value.text) {
          counts.set(value.text, (counts.get(value.text) ?? 0) + 1);
        }
      }
    }
  }
  return [...counts].sort().map(([value, count]) => ({ value, label: value, detail: l10n.t('used {0} times', count) }));
};

const listSpecialPlayers = (): Choice[] => [
  { value: '<This Player>', label: l10n.t('This player'), detail: '<This Player>' },
  { value: '<Local Player>', label: l10n.t('The human player'), detail: '<Local Player>' },
  { value: "<This Player's Enemies>", label: l10n.t('This player’s enemies'), detail: "<This Player's Enemies>" },
  { value: "<This Player's Allies incl Self>", label: l10n.t('This player and allies'), detail: "<This Player's Allies incl Self>" },
  { value: "<Local Player's Enemies>", label: l10n.t('The human player’s enemies'), detail: "<Local Player's Enemies>" },
  { value: '<All Players>', label: l10n.t('All players'), detail: '<All Players>' },
];

export const listChoices = (source: ScriptChoiceSource, { map, index, ini, type, side }: ChoiceSources): Choice[] => {
  switch (source) {
    case 'team':
      return [
        { value: '<This Team>', label: l10n.t('This team'), detail: l10n.t('the team that runs the script') },
        ...map.teams.map((entries): Choice => {
          const name = read(entries, 'teamName');
          const owner = read(entries, 'teamOwner');

          return { value: owner === side ? name : `${owner}/${name}`, label: name, detail: owner || l10n.t('Neutral') };
        }),
      ];
    case 'unit':
      return map.objects.flatMap((object): Choice[] => {
        const name = getName(object);

        return name && !isWaypoint(object) ? [{ value: name, label: name, detail: object.template }] : [];
      });
    case 'waypoint':
      return [
        ...map.objects.flatMap((object): Choice[] => {
          const name = isWaypoint(object) ? getName(object) : '';

          return name ? [{ value: name, label: name }] : [];
        }),
        ...(map.cameras ?? []).map((value) => ({ value, label: value, detail: l10n.t('camera') })),
      ];
    case 'area':
      return map.triggerAreas.map((area) => ({ value: area.name, label: area.name }));
    case 'path':
      return plain([...new Set(map.objects.flatMap((object) => object.properties.filter((entry) => /^waypointPathLabel\d$/.test(entry.key) && entry.value.value).map((entry) => String(entry.value.value))))].sort());
    case 'player':
      return [
        ...listSpecialPlayers(),
        ...map.sides.flatMap((entries): Choice[] => {
          const name = read(entries, 'playerName');

          return name ? [{ value: name, label: name }] : [];
        }),
      ];
    case 'script':
      return index.entries.map((entry) => ({
        value: entry.side === side ? entry.node.name : `${entry.side}/${entry.node.name}`,
        label: entry.node.name,
        detail: [entry.side || l10n.t('Neutral'), ...entry.groups].join(' › '),
      }));
    case 'flag':
    case 'counter': {
      const counts = new Map<string, number>();

      for (const entry of index.entries) {
        for (const line of entry.lines) {
          for (const value of line.values) {
            if (value.raw && (source === 'flag' ? value.kind === 'flag' : value.kind === 'counter' || value.kind === 'timer')) {
              const name = entry.side === side || !entry.side || value.raw.includes('/') ? value.raw.replace(/^\//, '') : `${entry.side}/${toBareName(value.raw)}`;

              counts.set(name, (counts.get(name) ?? 0) + 1);
            }
          }
        }
      }
      return [...counts].sort().map(([value, count]) => ({ value, label: value, detail: l10n.t('used {0} times', count) }));
    }
    case 'template':
      return plain(ini?.templates ?? []);
    case 'sound':
      return plain(ini?.sounds ?? []);
    case 'speech':
      return plain(ini?.speech ?? []);
    case 'music':
      return plain(ini?.music ?? []);
    case 'movie':
      return plain(ini?.movies ?? []);
    case 'science':
      return plain(ini?.sciences ?? []);
    case 'upgrade':
      return plain(ini?.upgrades ?? []);
    case 'specialPower':
      return plain(ini?.specialPowers ?? []);
    case 'commandButton':
      return plain(ini?.commandButtons ?? []);
    case 'label':
      return (ini?.labels ?? []).map(({ label, text }) => ({ value: label, label, detail: text }));
    case 'used':
      return listUsedValues(index, type);
  }
};

export const isIniSource = (source: ScriptChoiceSource): boolean =>
  ['template', 'sound', 'speech', 'music', 'movie', 'science', 'upgrade', 'specialPower', 'commandButton', 'label'].includes(source);

export const findNearName = (value: string, names: readonly string[]): string | undefined => {
  const lower = value.toLowerCase();

  return names.find((name) => {
    const other = name.toLowerCase();

    if (other === lower || Math.abs(other.length - lower.length) > 1 || lower.length < 4) {
      return false;
    }

    let start = 0;

    while (start < lower.length && lower[start] === other[start]) {
      start++;
    }

    const rest = (text: string, skip: number) => text.slice(start + skip);

    return rest(lower, 1) === rest(other, 1) || rest(lower, 0) === rest(other, 1) || rest(lower, 1) === rest(other, 0);
  });
};
