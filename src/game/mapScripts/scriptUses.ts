import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { listScriptValues, type ScriptValue, type ScriptValueKind } from './scriptValues';
import { listScriptLines, walkScripts, type ScriptLine, type VisitedScript } from './scriptNodes';

export type ScriptAccess = 'sets' | 'reads' | 'switchesOn' | 'switchesOff' | 'runs' | 'creates';

export interface ScriptUse {
  access: ScriptAccess;
  path: number[];
  line?: ScriptLine;
}

export type ScriptUseFamily = 'flag' | 'counter' | 'script' | 'team' | 'unit' | 'area' | 'waypoint' | 'path' | 'player';

export type ScriptUses = ReadonlyMap<string, ScriptUse[]>;

export interface ScriptFacts {
  sets: string[];
  starts: string[];
  names: string[];
}

export const toBareName = (text: string): string => text.slice(text.indexOf('/') + 1);

const FAMILIES: Partial<Record<ScriptValueKind, ScriptUseFamily>> = {
  flag: 'flag',
  counter: 'counter',
  timer: 'counter',
  script: 'script',
  team: 'team',
  unit: 'unit',
  area: 'area',
  waypoint: 'waypoint',
  path: 'path',
  player: 'player',
};

export const getUseFamily = (kind: ScriptValueKind): ScriptUseFamily | undefined => FAMILIES[kind];

export const toUseKey = (family: ScriptUseFamily, text: string, side: string): string => {
  if (family === 'flag' || family === 'counter') {
    const slash = text.indexOf('/');

    return `${family}:${slash < 0 ? side : text.slice(0, slash)}/${text.slice(slash + 1)}`;
  }
  return `${family}:${family === 'path' || family === 'player' ? toBareName(text).toLowerCase() : toBareName(text)}`;
};

const READING_ACTIONS: ReadonlySet<string> = new Set([
  'STOP_TIMER',
  'RESTART_TIMER',
  'DISPLAY_COUNTDOWN_TIMER',
  'HIDE_COUNTDOWN_TIMER',
  'DISPLAY_COUNTER',
  'HIDE_COUNTER',
]);

const READ_PLACES: ReadonlySet<string> = new Set(['COUNTER_MATH_COUNTER#2', 'SET_COUNTER_TO_COUNTER#1']);

const CREATED_PLACES: ReadonlySet<string> = new Set([
  'CREATE_NAMED_ON_TEAM_AT_WAYPOINT#0',
  'CREATE_NAMED_ON_TEAM_AT_OBJECTTYPE#0',
  'UNIT_SPAWN_NAMED_LOCATION_ORIENTATION#0',
  'CREATE_DELAYED_CARRYOVER_UNIT_AT_WAYPOINT#3',
]);

const REFERENCE_TYPES: ReadonlySet<number> = new Set([54, 55]);

const getAccess = (call: MapScriptCall, index: number, value: ScriptValue, line: ScriptLine): ScriptAccess | undefined => {
  const name = call.name.toUpperCase();
  const type = call.record?.values[index]?.type ?? -1;

  if (line.part !== 'condition' && (CREATED_PLACES.has(`${name}#${index}`) || REFERENCE_TYPES.has(type))) {
    return 'creates';
  }

  const family = getUseFamily(value.kind);

  if (!family) {
    return undefined;
  }
  if (line.part === 'condition') {
    return 'reads';
  }
  if (family === 'script') {
    return name === 'ENABLE_SCRIPT' ? 'switchesOn' : name === 'DISABLE_SCRIPT' ? 'switchesOff' : 'runs';
  }
  if (family === 'flag' || family === 'counter') {
    return READING_ACTIONS.has(name) || READ_PLACES.has(`${name}#${index}`) ? 'reads' : 'sets';
  }
  return 'reads';
};

const listNamedValues = (
  visited: VisitedScript,
  side: string,
  visit: (key: string, access: ScriptAccess, line: ScriptLine, value: ScriptValue) => void,
): void => {
  for (const { line, call } of listScriptLines(visited.node)) {
    listScriptValues(call).forEach((value, index) => {
      const access = getAccess(call, index, value, line);

      if (!access || !value.raw) {
        return;
      }
      const family = getUseFamily(value.kind) ?? (call.record?.values[index]?.type === 55 ? 'team' : 'unit');

      visit(toUseKey(family, value.raw, side), access, line, value);
    });
  }
};

export const listScriptUses = (
  lists: readonly (readonly MapScriptNode[])[],
  sides: readonly string[],
  hooks: readonly { script: string; owner: string }[] = [],
): ScriptUses => {
  const uses = new Map<string, ScriptUse[]>();
  const add = (key: string, use: ScriptUse) => {
    const known = uses.get(key);

    if (known) {
      known.push(use);
    } else {
      uses.set(key, [use]);
    }
  };

  walkScripts(lists, (visited) => {
    listNamedValues(visited, sides[visited.path[0]] ?? '', (key, access, line) => add(key, { access, path: visited.path, line }));
  });
  for (const hook of hooks) {
    add(toUseKey('script', hook.script, hook.owner), { access: 'runs', path: [] });
  }
  return uses;
};

export const collectScriptFacts = (lists: readonly { side: string; nodes: readonly MapScriptNode[] }[]): ScriptFacts => {
  const sets = new Set<string>();
  const starts = new Set<string>();
  const names = new Set<string>();

  for (const { side, nodes } of lists) {
    walkScripts([nodes], (visited) => {
      listNamedValues(visited, side, (key, access, _line, value) => {
        if (access === 'sets') {
          sets.add(key);
        } else if (access === 'switchesOn' || access === 'runs') {
          starts.add(toBareName(value.raw));
        } else if (access === 'creates') {
          names.add(toBareName(value.raw));
        }
      });
    });
  }
  return { sets: [...sets], starts: [...starts], names: [...names] };
};
