import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { describeCall, toSentenceText } from './describeScript';
import { findScriptProblems, type MapScriptNames, type ScriptProblem } from './scriptProblems';
import { listScriptLines, toPathKey, walkScripts, type ScriptLine } from './scriptNodes';
import { listScriptValues, type ScriptValue } from './scriptValues';
import { getUseFamily, listScriptUses, toBareName, toUseKey, type ScriptFacts, type ScriptUses } from './scriptUses';

interface EntryList {
  readonly entries: readonly { key: string; value: { value: boolean | number | string } }[];
}

export interface ScriptMapSource {
  scripts: readonly (readonly MapScriptNode[])[];
  sides: readonly EntryList['entries'][];
  teams: readonly EntryList['entries'][];
  objects: readonly { properties: EntryList['entries'] }[];
  triggerAreas: readonly { name: string }[];
  cameras: readonly string[];
}

export interface ScriptLineEntry {
  line: ScriptLine;
  call: MapScriptCall;
  values: ScriptValue[];
  text: string;
}

export interface ScriptEntry {
  node: MapScriptNode;
  path: number[];
  key: string;
  side: string;
  groups: string[];
  lines: ScriptLineEntry[];
  search: string;
}

export interface ScriptIndex {
  entries: ScriptEntry[];
  byKey: ReadonlyMap<string, ScriptEntry>;
  sides: string[];
  uses: ScriptUses;
  problems: ScriptProblem[];
  problemsByKey: ReadonlyMap<string, ScriptProblem[]>;
}

const TEAM_HOOK = /^team(OnCreateScript|OnIdleScript|OnUnitDestroyedScript|OnDestroyedScript|AllClearScript|EnemySightedScript|ProductionCondition|GenericScriptHook\d+)$/i;

const read = (entries: EntryList['entries'], key: string): string => String(entries.find((entry) => entry.key === key)?.value.value ?? '');

export const readScriptNames = (map: ScriptMapSource): MapScriptNames => {
  const list = (key: string) => map.objects.map((object) => read(object.properties, key)).filter(Boolean);

  return {
    teams: new Set(map.teams.map((team) => read(team, 'teamName'))),
    units: new Set(list('objectName')),
    areas: new Set(map.triggerAreas.map((area) => area.name)),
    waypoints: new Set([...list('waypointName'), ...map.cameras]),
    paths: new Set([1, 2, 3].flatMap((at) => list(`waypointPathLabel${at}`)).map((name) => name.toLowerCase())),
    players: new Set(map.sides.map((side) => read(side, 'playerName').toLowerCase())),
  };
};

export const listTeamHooks = (teams: ScriptMapSource['teams']): { script: string; owner: string; team: string }[] =>
  teams.flatMap((team) =>
    team
      .filter((entry) => TEAM_HOOK.test(entry.key) && typeof entry.value.value === 'string' && entry.value.value)
      .map((entry) => ({ script: String(entry.value.value), owner: read(team, 'teamOwner'), team: read(team, 'teamName') })),
  );

export const indexScripts = (map: ScriptMapSource, facts?: { library: ScriptFacts; isPartial: boolean }): ScriptIndex => {
  const sides = map.sides.map((side) => read(side, 'playerName'));
  const uses = listScriptUses(map.scripts, sides, listTeamHooks(map.teams));
  const entries: ScriptEntry[] = [];
  const problems = findScriptProblems({
    lists: map.scripts,
    sides,
    names: readScriptNames(map),
    uses,
    library: facts?.library,
    isLibraryUnread: facts?.isPartial ?? true,
  });
  const problemsByKey = new Map<string, ScriptProblem[]>();

  walkScripts(map.scripts, ({ node, path, groups }) => {
    const lines = listScriptLines(node).map(({ line, call }) => {
      const values = listScriptValues(call);

      return { line, call, values, text: toSentenceText(describeCall(call, line, values)) };
    });
    const comments = node.kind === 'script' ? [node.comment, node.conditionComment, node.actionComment] : [];

    entries.push({
      node,
      path,
      key: toPathKey(path),
      side: sides[path[0]] ?? '',
      groups: groups.map((group) => group.name),
      lines,
      search: [node.name, ...comments, ...groups.map((group) => group.name), ...lines.flatMap((line) => [line.call.name, line.text, ...line.values.map((value) => value.raw)])]
        .join('\n')
        .toLowerCase(),
    });
  });
  for (const problem of problems) {
    const key = toPathKey(problem.path);
    const known = problemsByKey.get(key);

    if (known) {
      known.push(problem);
    } else {
      problemsByKey.set(key, [problem]);
    }
  }
  return { entries, byKey: new Map(entries.map((entry) => [entry.key, entry])), sides, uses, problems, problemsByKey };
};

export interface UsedName {
  key: string;
  family: string;
  name: string;
}

export const listUsedNames = (entry: ScriptEntry): UsedName[] => {
  const found = new Map<string, UsedName>();
  const own = toUseKey('script', entry.node.name, entry.side);

  found.set(own, { key: own, family: 'script', name: entry.node.name });
  for (const line of entry.lines) {
    for (const value of line.values) {
      const family = getUseFamily(value.kind);

      if ((family === 'flag' || family === 'counter' || family === 'script') && value.raw && !value.raw.includes('<This')) {
        const key = toUseKey(family, value.raw, entry.side);

        found.set(key, { key, family: value.kind, name: toBareName(value.raw) });
      }
    }
  }
  return [...found.values()];
};

export const listCounterNames = (index: ScriptIndex): Set<string> =>
  new Set(index.entries.flatMap((entry) => entry.lines.flatMap((line) => line.values.filter((value) => getUseFamily(value.kind) === 'counter' && value.raw).map((value) => value.raw))));

export const listScriptReferrers = (index: ScriptIndex, going: readonly ScriptEntry[]): (string | undefined)[] => {
  const gone = index.entries.filter((entry) => going.some((top) => entry.key === top.key || entry.key.startsWith(`${top.key}/`)));
  const goneKeys = new Set(gone.map((entry) => entry.key));

  return [
    ...new Set(
      gone.flatMap((entry) =>
        (index.uses.get(toUseKey('script', entry.node.name, entry.side)) ?? []).flatMap((use) => {
          const from = toPathKey(use.path);

          return !use.path.length ? [undefined] : goneKeys.has(from) ? [] : [index.byKey.get(from)?.node.name ?? ''];
        }),
      ),
    ),
  ];
};

export const matchesSearch = (entry: ScriptEntry, words: readonly string[]): boolean => words.every((word) => entry.search.includes(word));

export const findMatchedLine = (entry: ScriptEntry, words: readonly string[]): ScriptLineEntry | undefined =>
  entry.lines.find((line) => words.some((word) => line.text.toLowerCase().includes(word) || line.call.name.toLowerCase().includes(word)));
