import { decodeIniText } from '../../core/windows1252';
import { parseMap, type Dict, type MapFile, type MapScriptNode } from '../../formats/map/mapFile';
import { listScriptLibraries } from '../../formats/map/mapScriptExtras';
import { collectScriptFacts, type ScriptFacts } from './scriptUses';

export interface ScriptCallHelp {
  title: string;
  help: string;
  parts?: ('condition' | 'action')[];
}

export interface ScriptInfo {
  help: Record<string, ScriptCallHelp>;
  library: ScriptFacts;
  isPartial: boolean;
}

export type ScriptFileReader = (path: string) => Promise<Uint8Array | undefined>;

const SCRIPTS_INI = 'data/scripts/scripts.ini';

const NO_HELP = /^no help\.?$/i;

export const readScriptHelp = (text: string): Record<string, ScriptCallHelp> => {
  const help: Record<string, ScriptCallHelp> = {};
  let fields: Record<string, string> | undefined;
  let part: 'condition' | 'action' = 'action';

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (/^Script(Action|Condition)\b/.test(trimmed)) {
      part = trimmed.startsWith('ScriptCondition') ? 'condition' : 'action';
      fields = {};
    } else if (fields && /^End\b/i.test(trimmed)) {
      if (fields.InternalName) {
        const known = help[fields.InternalName]?.parts ?? [];

        help[fields.InternalName] = {
          title: fields.UIName ?? '',
          help: NO_HELP.test(fields.HelpText ?? '') ? '' : (fields.HelpText ?? ''),
          parts: known.includes(part) ? known : [...known, part],
        };
      }
      fields = undefined;
    } else if (fields) {
      const found = /^(\w+)\s*=\s*"(.*)"/.exec(trimmed);

      if (found) {
        fields[found[1]] = found[2];
      }
    }
  }
  return help;
};

const readEntry = (dict: Dict | undefined, key: string): string => String(dict?.entries.find((entry) => entry.key === key)?.value.value ?? '');

export const isLibraryMap = (path: string): boolean => /(^|[\\/])(libraries[\\/]|lib_[^\\/]*$)/i.test(path);

export const readScriptInfo = async (map: MapFile, path: string, read: ScriptFileReader): Promise<ScriptInfo> => {
  const ini = await read(SCRIPTS_INI);
  const lists: { side: string; nodes: MapScriptNode[] }[] = [];
  const names = new Set<string>();
  const libraries = new Map<string, Promise<MapFile | undefined>>();
  let isPartial = isLibraryMap(path);

  for (const [slot, paths] of listScriptLibraries(map).entries()) {
    for (const library of paths) {
      const key = library.replace(/\\/g, '/').toLowerCase();
      let loaded = libraries.get(key);

      if (!loaded) {
        loaded = read(key)
          .then((bytes) => bytes && parseMap(bytes))
          .catch(() => undefined);
        libraries.set(key, loaded);
      }

      const linked = await loaded;

      if (!linked) {
        isPartial = true;
        continue;
      }
      linked.scripts.forEach((nodes) => lists.push({ side: readEntry(map.sides[slot], 'playerName'), nodes }));
      linked.teams.forEach((team) => names.add(readEntry(team, 'teamName')));
      linked.objects.forEach((object) => {
        names.add(readEntry(object.properties, 'objectName'));
        names.add(readEntry(object.properties, 'waypointName'));
      });
      linked.triggerAreas.forEach((area) => names.add(area.name));
    }
  }

  const facts = collectScriptFacts(lists);

  names.delete('');
  facts.names.push(...names);
  return { help: ini ? readScriptHelp(decodeIniText(ini)) : {}, library: facts, isPartial };
};
