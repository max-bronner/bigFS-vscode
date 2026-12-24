import { toBareName } from './scriptUses';
import type { ScriptEntry } from './indexScripts';
import type { ScriptLine } from './scriptNodes';

export type ScriptItemKind = 'team' | 'unit' | 'area' | 'waypoint' | 'path';

export type ScriptPoint = [number, number];

export interface ScriptItem {
  kind: ScriptItemKind;
  name: string;
  points: ScriptPoint[];
  objects: number[];
  area?: number;
  lines: ScriptLine[];
}

export interface ScriptArrow {
  from: ScriptPoint;
  to: ScriptPoint;
  line: ScriptLine;
}

export interface ScriptItemSource {
  objects: readonly { x: number; y: number; properties: readonly { key: string; value: { value: boolean | number | string } }[] }[];
  triggerAreas: readonly { name: string; points: readonly (readonly [number, number])[] }[];
}

const read = (object: ScriptItemSource['objects'][number], key: string): string =>
  String(object.properties.find((entry) => entry.key === key)?.value.value ?? '');

const MOVING = /MOVE|TELEPORT|FOLLOW|WANDER|ATTACK_AREA|GUARD_AREA|GARRISON|REINFORCEMENT|PANIC/;

export const getMiddle = (points: readonly (readonly [number, number])[]): ScriptPoint => [
  points.reduce((sum, point) => sum + point[0], 0) / points.length,
  points.reduce((sum, point) => sum + point[1], 0) / points.length,
];

export const createScriptItemFinder = (map: ScriptItemSource): ((kind: ScriptItemKind, name: string) => Omit<ScriptItem, 'lines'> | undefined) => {
  const units = new Map<string, number[]>();
  const teams = new Map<string, number[]>();
  const waypoints = new Map<string, number[]>();
  const paths = new Map<string, number[]>();
  const add = (into: Map<string, number[]>, key: string, index: number) => {
    if (key) {
      const known = into.get(key);

      if (known) {
        known.push(index);
      } else {
        into.set(key, [index]);
      }
    }
  };

  map.objects.forEach((object, index) => {
    add(units, read(object, 'objectName'), index);
    add(teams, toBareName(read(object, 'originalOwner')), index);
    add(waypoints, read(object, 'waypointName'), index);
    for (const at of [1, 2, 3]) {
      add(paths, read(object, `waypointPathLabel${at}`).toLowerCase(), index);
    }
  });

  return (kind, name) => {
    if (kind === 'area') {
      const area = map.triggerAreas.findIndex((candidate) => candidate.name === name);

      return area < 0 ? undefined : { kind, name, area, objects: [], points: map.triggerAreas[area].points.map(([x, y]) => [x, y]) };
    }

    const found = { team: teams, unit: units, waypoint: waypoints, path: paths }[kind].get(kind === 'path' ? name.toLowerCase() : name);

    return found && { kind, name, objects: found, points: found.map((index) => [map.objects[index].x, map.objects[index].y]) };
  };
};

const isItemKind = (kind: string): kind is ScriptItemKind => ['team', 'unit', 'area', 'waypoint', 'path'].includes(kind);

export const listScriptItems = (
  entry: ScriptEntry,
  find: ReturnType<typeof createScriptItemFinder>,
): { items: ScriptItem[]; arrows: ScriptArrow[] } => {
  const items = new Map<string, ScriptItem>();
  const arrows: ScriptArrow[] = [];

  for (const { line, call, values } of entry.lines) {
    const own: ScriptItem[] = [];

    for (const value of values) {
      if (!isItemKind(value.kind)) {
        continue;
      }

      const name = toBareName(value.raw);
      const key = `${value.kind}:${name}`;
      let item = items.get(key);

      if (!item) {
        const found = find(value.kind, name);

        if (!found) {
          continue;
        }
        item = { ...found, lines: [] };
        items.set(key, item);
      }
      item.lines.push(line);
      own.push(item);
    }
    if (line.part === 'condition' || !MOVING.test(call.name)) {
      continue;
    }

    const mover = own.find((item) => item.kind === 'team' || item.kind === 'unit');
    const goal = [...own].reverse().find((item) => item !== mover);

    if (mover && goal) {
      arrows.push({ from: getMiddle(mover.points), to: getMiddle(goal.points), line });
    }
  }
  return { items: [...items.values()], arrows };
};
