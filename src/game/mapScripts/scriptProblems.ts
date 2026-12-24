import type { MapScriptNode } from '../../formats/map/mapFile';
import { isRequiredName } from './scriptParameters';
import { listScriptValues, type ScriptValueKind } from './scriptValues';
import { listScriptLines, toPathKey, walkScripts, type ScriptLine } from './scriptNodes';
import { getUseFamily, toBareName, toUseKey, type ScriptFacts, type ScriptUses } from './scriptUses';
import { l10n } from '../../core/l10n';

export type ScriptProblemSeverity = 'error' | 'warning' | 'note';

export interface ScriptProblem {
  path: number[];
  line?: ScriptLine;
  severity: ScriptProblemSeverity;
  code: 'missing' | 'empty' | 'neverOn' | 'neverSet' | 'neverTrue' | 'neverRun' | 'sameName';
  message: string;
  subject?: string;
}

export interface MapScriptNames {
  teams: ReadonlySet<string>;
  units: ReadonlySet<string>;
  areas: ReadonlySet<string>;
  waypoints: ReadonlySet<string>;
  paths: ReadonlySet<string>;
  players: ReadonlySet<string>;
}

export interface ScriptProblemInput {
  lists: readonly (readonly MapScriptNode[])[];
  sides: readonly string[];
  names: MapScriptNames;
  uses: ScriptUses;
  library?: ScriptFacts;
  isLibraryUnread?: boolean;
}

const THING_SETS: Partial<Record<ScriptValueKind, keyof MapScriptNames>> = {
  team: 'teams',
  unit: 'units',
  area: 'areas',
  waypoint: 'waypoints',
  path: 'paths',
  player: 'players',
};

const describeMissing = (kind: ScriptValueKind, name: string): string => {
  switch (kind) {
    case 'team':
      return l10n.t('The team "{0}" is not on the map', name);
    case 'unit':
      return l10n.t('No unit is named "{0}"', name);
    case 'area':
      return l10n.t('The area "{0}" is not on the map', name);
    case 'waypoint':
      return l10n.t('The waypoint "{0}" is not on the map', name);
    case 'path':
      return l10n.t('No path is named "{0}"', name);
    case 'player':
      return l10n.t('The player "{0}" is not on the map', name);
    default:
      return l10n.t('There is no script or group "{0}"', name);
  }
};

export const findScriptProblems = ({ lists, sides, names, uses, library, isLibraryUnread }: ScriptProblemInput): ScriptProblem[] => {
  const problems: ScriptProblem[] = [];
  const scriptNames = new Set<string>();
  const librarySets = new Set(library?.sets);
  const libraryStarts = new Set(library?.starts);
  const libraryNames = new Set(library?.names);
  const created = new Set<string>();

  const taken = new Set<string>();

  walkScripts(lists, ({ node, path }) => {
    scriptNames.add(node.name);
    const own = `${path[0]}/${node.kind}/${node.name}`;

    if (taken.has(own)) {
      problems.push({ path, severity: 'warning', code: 'sameName', message: l10n.t('Another script or group of this player is called "{0}", and the game finds only one by name', node.name) });
    }
    taken.add(own);
  });
  for (const [key, list] of uses) {
    if (list.some((use) => use.access === 'creates')) {
      created.add(key.slice(key.indexOf(':') + 1));
    }
  }

  const isStarted = (node: MapScriptNode): boolean =>
    libraryStarts.has(node.name) || (uses.get(toUseKey('script', node.name, ''))?.some((use) => use.access === 'switchesOn' || use.access === 'runs') ?? false);
  const reported = new Set<string>();

  walkScripts(lists, ({ node, path, groups }) => {
    const side = sides[path[0]] ?? '';
    const isInside = path.slice(1, -1).some((_, depth) => reported.has(toPathKey(path.slice(0, depth + 2))));

    if (!node.active && !isStarted(node) && !isInside && !isLibraryUnread) {
      problems.push({
        path,
        severity: 'note',
        code: 'neverOn',
        message: node.kind === 'group' ? l10n.t('This group is off and nothing switches it on') : l10n.t('This script is off and nothing switches it on'),
        subject: toUseKey('script', node.name, side),
      });
      if (node.kind === 'group') {
        reported.add(toPathKey(path));
      }
    }
    if (node.kind === 'group') {
      return;
    }
    if (node.subroutine && !isStarted(node) && !groups.some((group) => group.subroutine && isStarted(group)) && !isLibraryUnread) {
      problems.push({ path, severity: 'note', code: 'neverRun', message: l10n.t('This script runs only when called, and nothing calls it'), subject: toUseKey('script', node.name, side) });
    }
    if (!node.conditions.some((and) => and.length) && (node.actions.length || node.actionsFalse.length)) {
      problems.push({
        path,
        severity: node.actionsFalse.length ? 'note' : 'warning',
        code: 'neverTrue',
        message: l10n.t('This script has no condition, so its "Then" never runs. Add "Always" to run it at once'),
      });
    }
    for (const { line, call } of listScriptLines(node)) {
      const where = { path, line };

      listScriptValues(call).forEach((value, at) => {
        const family = getUseFamily(value.kind);
        const stored = call.record?.values[at];

        if (!family && stored && isRequiredName(stored.type) && !stored.text.trim()) {
          problems.push({ ...where, severity: 'error', code: 'empty', message: l10n.t('A value is left to choose') });
        }

        if (!family) {
          return;
        }
        if (!value.raw.trim()) {
          problems.push({ ...where, severity: 'error', code: 'empty', message: l10n.t('A name is left empty') });
          return;
        }

        const bare = toBareName(value.raw);
        const set = THING_SETS[value.kind];
        const subject = toUseKey(family, value.raw, side);

        if (bare.startsWith('<')) {
          return;
        }
        if (set) {
          const known = names[set].has(set === 'players' || set === 'paths' ? bare.toLowerCase() : bare);

          if (!known && !created.has(bare) && !libraryNames.has(bare) && !isLibraryUnread) {
            problems.push({ ...where, severity: 'error', code: 'missing', message: describeMissing(value.kind, bare), subject });
          }
        } else if (value.kind === 'script') {
          if (!scriptNames.has(bare) && !libraryStarts.has(bare) && !libraryNames.has(bare) && !isLibraryUnread) {
            problems.push({ ...where, severity: 'error', code: 'missing', message: describeMissing(value.kind, bare), subject });
          }
        }
      });
      if (line.part !== 'condition' || isLibraryUnread) {
        continue;
      }

      const [first, second] = listScriptValues(call);
      const family = first && getUseFamily(first.kind);

      if ((family !== 'flag' && family !== 'counter') || !first.raw) {
        continue;
      }

      const subject = toUseKey(family, first.raw, side);

      if (librarySets.has(subject) || uses.get(subject)?.some((use) => use.access === 'sets')) {
        continue;
      }
      if (call.name === 'TIMER_EXPIRED' || call.name === 'COUNTER_SECONDS') {
        problems.push({ ...where, severity: 'warning', code: 'neverSet', message: l10n.t('The timer "{0}" is never set', toBareName(first.raw)), subject });
      } else if (call.name === 'FLAG' && second?.raw !== undefined && call.record?.values[1]?.int) {
        problems.push({ ...where, severity: 'warning', code: 'neverSet', message: l10n.t('The flag "{0}" is never set', toBareName(first.raw)), subject });
      }
    }
  });
  return problems;
};
