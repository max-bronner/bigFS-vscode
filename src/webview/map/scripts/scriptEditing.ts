import type { MapScriptNode } from '../../../formats/map/mapFile';
import type { MapEdit } from '../../../formats/map/mapEdit';
import { applyScriptEdits, checkScriptNode, type ScriptEdit } from '../../../formats/map/mapScriptEdit';
import { readScriptVersions } from '../../../game/mapScripts/callCatalogue';
import {
  copyScriptNode,
  copyWithNewNames,
  createGroup,
  createScript,
  listHookRenameEdits,
  listPlayerScriptNames,
  listRenameEdits,
  makeUniqueScriptName,
  renameWithin,
} from '../../../game/mapScripts/editScripts';
import type { ScriptEntry, ScriptIndex } from '../../../game/mapScripts/indexScripts';
import { toPathKey } from '../../../game/mapScripts/scriptNodes';
import type { MapView } from '../protocol';
import { l10n } from '../../../core/l10n';

export interface ScriptEditingHost {
  getMap(): MapView;
  getIndex(): ScriptIndex;
  commit(edit: MapEdit & { label: string }, scripts: ScriptEdit[]): void;
  select(keys: string[]): void;
  notify(message: string): void;
}

export const SCRIPT_CLIPBOARD_HEADER = 'bigFS script clipboard 1';

const MAX_CLIPBOARD = 16 * 1024 * 1024;

export interface ScriptPlace {
  parent: number[];
  index: number;
}

export interface ScriptEditing {
  set(entry: ScriptEntry, node: MapScriptNode, label: string, others?: MapEdit[]): void;
  setMany(changes: { entry: ScriptEntry; node: MapScriptNode }[], label: string): void;
  findPlace(selected: ScriptEntry | undefined, slot: number): ScriptPlace;
  addScript(place: ScriptPlace): void;
  addGroup(place: ScriptPlace): void;
  delete(entries: ScriptEntry[]): void;
  duplicate(entries: ScriptEntry[]): void;
  move(entries: ScriptEntry[], place: ScriptPlace): void;
  step(entry: ScriptEntry, by: 1 | -1): void;
  rename(entry: ScriptEntry, name: string): boolean;
  copy(entries: ScriptEntry[]): string;
  paste(text: string, place: ScriptPlace): boolean;
}

export const listOutermost = (entries: readonly ScriptEntry[]): ScriptEntry[] => {
  const keys = new Set(entries.map((entry) => entry.key));

  return entries.filter((entry) => !entry.path.some((_, depth) => depth >= 2 && keys.has(toPathKey(entry.path.slice(0, depth)))));
};

export const createScriptEditing = (host: ScriptEditingHost): ScriptEditing => {
  const scripts = () => host.getMap().scripts as MapScriptNode[][];

  const send = (edits: ScriptEdit[], label: string, chosen: MapScriptNode[] = [], others: MapEdit[] = []) => {
    const after = applyScriptEdits(scripts(), edits);
    const edit: MapEdit & { label: string } = edits.length + others.length === 1 ? { ...(edits[0] ?? others[0]), label } : { kind: 'batch', edits: [...edits, ...others], label };
    const keys: string[] = [];
    const find = (nodes: MapScriptNode[], path: number[]) => {
      nodes.forEach((node, at) => {
        if (chosen.includes(node) || chosen.some((mark) => mark.kind === 'group' && node.kind === 'group' && mark.record === node.record)) {
          keys.push(toPathKey([...path, at]));
        }
        if (node.kind === 'group') {
          find(node.children, [...path, at]);
        }
      });
    };

    after.forEach((list, slot) => find(list, [slot]));
    host.commit(edit, edits);
    if (chosen.length) {
      host.select(keys);
    }
  };

  const siblings = (path: readonly number[]): number => {
    let nodes: MapScriptNode[] = scripts()[path[0]] ?? [];

    for (const at of path.slice(1)) {
      const node = nodes[at];

      nodes = node?.kind === 'group' ? node.children : [];
    }
    return nodes.length;
  };

  const namesOf = (slot: number) => listPlayerScriptNames(scripts()[slot] ?? []);

  return {
    set(entry, node, label, others = []) {
      send([{ kind: 'scriptSet', path: entry.path, node }], label, [], others);
    },
    setMany(changes, label) {
      if (changes.length) {
        send(
          changes.map(({ entry, node }) => ({ kind: 'scriptSet' as const, path: entry.path, node })),
          label,
        );
      }
    },
    findPlace(selected, slot) {
      if (selected?.node.kind === 'group') {
        return { parent: selected.path, index: selected.node.children.length };
      }
      if (selected) {
        return { parent: selected.path.slice(0, -1), index: selected.path[selected.path.length - 1] + 1 };
      }
      return { parent: [slot], index: siblings([slot]) };
    },
    addScript({ parent, index }) {
      const node = createScript(makeUniqueScriptName(l10n.t('New script'), namesOf(parent[0])), readScriptVersions(scripts()));

      send([{ kind: 'scriptInsert', parent, index, nodes: [node] }], l10n.t('Add script'), [node]);
    },
    addGroup({ parent, index }) {
      const node = createGroup(makeUniqueScriptName(l10n.t('New group'), namesOf(parent[0])), readScriptVersions(scripts()));

      send([{ kind: 'scriptInsert', parent, index, nodes: [node] }], l10n.t('Add script group'), [node]);
    },
    delete(entries) {
      const outer = listOutermost(entries);

      send(
        outer.map((entry) => ({ kind: 'scriptDelete' as const, path: entry.path })),
        outer.length === 1 ? l10n.t('Delete script {0}', outer[0].node.name) : l10n.t('Delete {0} scripts', outer.length),
      );
    },
    duplicate(entries) {
      const outer = listOutermost(entries);
      const taken = new Map<number, Set<string>>();
      const copies: MapScriptNode[] = [];
      const edits = outer.map((entry): ScriptEdit => {
        const slot = entry.path[0];
        const names = taken.get(slot) ?? namesOf(slot);

        taken.set(slot, names);

        const [copy] = copyWithNewNames([entry.node], names);

        names.add(copy.name.toLowerCase());
        copies.push(copy);
        return { kind: 'scriptInsert', parent: entry.path.slice(0, -1), index: entry.path[entry.path.length - 1] + 1, nodes: [copy] };
      });

      send(edits, l10n.t('Duplicate script'), copies);
    },
    move(entries, { parent, index }) {
      const outer = listOutermost(entries);
      const target = toPathKey(parent);

      if (outer.some((entry) => target === entry.key || target.startsWith(`${entry.key}/`))) {
        host.notify(l10n.t('A group cannot move into itself'));
        return;
      }
      if (!outer.length) {
        return;
      }
      send([{ kind: 'scriptMove', paths: outer.map((entry) => entry.path), parent, index }], l10n.t('Move script'), outer.map((entry) => entry.node));
    },
    step(entry, by) {
      const at = entry.path[entry.path.length - 1];
      const parent = entry.path.slice(0, -1);
      const index = by < 0 ? at - 1 : at + 2;

      if (index >= 0 && index <= siblings(parent)) {
        send([{ kind: 'scriptMove', paths: [entry.path], parent, index }], l10n.t('Move script'), [entry.node]);
      }
    },
    rename(entry, raw) {
      const name = raw.trim();
      const slot = entry.path[0];
      const old = entry.node.name;

      if (name === old) {
        return true;
      }
      if (!name || name.includes('/') || name.length > 200) {
        host.notify(l10n.t('A script name cannot be empty or hold a slash'));
        return false;
      }
      if (name.toLowerCase() !== old.toLowerCase() && namesOf(slot).has(name.toLowerCase())) {
        host.notify(l10n.t('This player already has a script or group called {0}', name));
        return false;
      }

      const sides = host.getIndex().sides;
      const node = entry.node.kind === 'script' ? { ...renameWithin(entry.node, sides, slot, old, name), name } : { ...entry.node, name };
      const isAmbiguous = host.getIndex().entries.some((other) => other !== entry && other.path[0] === slot && other.node.name === old);
      const edits: ScriptEdit[] = [{ kind: 'scriptSet', path: entry.path, node }, ...(isAmbiguous ? [] : listRenameEdits(scripts(), sides, slot, old, name, entry.key))];
      const teams = isAmbiguous ? [] : listHookRenameEdits(host.getMap().teams, sides[slot] ?? '', old, name);

      send(edits, l10n.t('Rename script {0} to {1}', old, name), [], teams);
      return true;
    },
    copy(entries) {
      return `${SCRIPT_CLIPBOARD_HEADER}\n${JSON.stringify(listOutermost(entries).map((entry) => copyScriptNode(entry.node)))}`;
    },
    paste(text, { parent, index }) {
      if (!text.startsWith(SCRIPT_CLIPBOARD_HEADER)) {
        return false;
      }

      let nodes: MapScriptNode[];

      try {
        if (text.length > MAX_CLIPBOARD) {
          throw new Error();
        }
        nodes = JSON.parse(text.slice(SCRIPT_CLIPBOARD_HEADER.length)) as MapScriptNode[];
        if (!Array.isArray(nodes) || !nodes.length) {
          throw new Error();
        }
        nodes.forEach((node) => checkScriptNode(node));
      } catch {
        host.notify(l10n.t('The clipboard does not hold scripts this editor can read'));
        return true;
      }

      const copies = copyWithNewNames(nodes, namesOf(parent[0]));

      send([{ kind: 'scriptInsert', parent, index, nodes: copies }], l10n.t('Paste scripts'), copies);
      return true;
    },
  };
};
