import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import type { ScriptEdit } from '../../formats/map/mapScriptEdit';
import type { MapEdit } from '../../formats/map/mapEdit';
import { createCall, type ScriptVersions } from './callCatalogue';
import { formatParameter, getParameterSpec } from './scriptParameters';
import { walkScripts } from './scriptNodes';

export type ScriptOfKind = Extract<MapScriptNode, { kind: 'script' }>;
export type GroupOfKind = Extract<MapScriptNode, { kind: 'group' }>;

export const copyScriptNode = <Node extends MapScriptNode>(node: Node): Node =>
  JSON.parse(JSON.stringify(node, (key, value) => (key === 'sounds' ? undefined : value))) as Node;

export const createScript = (name: string, versions: ScriptVersions): ScriptOfKind => ({
  kind: 'script',
  name,
  comment: '',
  conditionComment: '',
  actionComment: '',
  active: true,
  activeAt: -1,
  oneShot: true,
  difficulties: ['easy', 'normal', 'hard'],
  subroutine: false,
  delaySeconds: 0,
  ...(versions.script >= 3 ? { sequence: { runSequentially: false, loop: false, loopCount: 0, targetIsUnit: true, target: '', ...(versions.script >= 4 ? { phases: 'ALL' } : {}) } } : {}),
  conditions: [[createCall({ name: 'CONDITION_TRUE', part: 'condition', ordinal: 3, types: [] }, versions)]],
  actions: [],
  actionsFalse: [],
  record: { version: versions.script, orVersions: [versions.or] },
});

export const createGroup = (name: string, versions: ScriptVersions): GroupOfKind => ({
  kind: 'group',
  name,
  active: true,
  activeAt: -1,
  subroutine: false,
  children: [],
  record: { version: versions.group },
});

export const makeUniqueScriptName = (name: string, taken: ReadonlySet<string>): string => {
  const has = (candidate: string) => taken.has(candidate.toLowerCase());

  if (!has(name)) {
    return name;
  }

  const stem = name.replace(/ \d+$/, '');
  let number = 2;

  while (has(`${stem} ${number}`)) {
    number++;
  }
  return `${stem} ${number}`;
};

export const listPlayerScriptNames = (list: readonly MapScriptNode[]): Set<string> => {
  const names = new Set<string>();

  walkScripts([list], ({ node }) => names.add(node.name.toLowerCase()));
  return names;
};

const isScriptValue = (call: MapScriptCall, index: number): boolean => {
  const type = call.record?.values[index]?.type ?? -1;
  const { input } = getParameterSpec(type);

  return input.control === 'name' && input.source === 'script';
};

const rewriteCalls = (node: ScriptOfKind, map: (text: string) => string | undefined): ScriptOfKind => {
  let isChanged = false;
  const rewrite = (call: MapScriptCall): MapScriptCall => {
    const values = call.record?.values.map((value, at) => {
      const next = isScriptValue(call, at) ? map(value.text) : undefined;

      return next === undefined || next === value.text ? value : { ...value, text: next };
    });

    if (!values || values.every((value, at) => value === call.record!.values[at])) {
      return call;
    }
    isChanged = true;
    return { ...call, parameters: values.map(formatParameter), record: { ...call.record!, values } };
  };
  const changed = {
    ...node,
    conditions: node.conditions.map((and) => and.map(rewrite)),
    actions: node.actions.map(rewrite),
    actionsFalse: node.actionsFalse.map(rewrite),
  };

  return isChanged ? changed : node;
};

export const copyWithNewNames = (nodes: readonly MapScriptNode[], taken: ReadonlySet<string>): MapScriptNode[] => {
  const used = new Set(taken);
  const renamed = new Map<string, string>();
  const assign = (node: MapScriptNode): MapScriptNode => {
    const name = makeUniqueScriptName(node.name, used);

    used.add(name.toLowerCase());
    if (name !== node.name) {
      renamed.set(node.name, name);
    }
    return node.kind === 'group' ? { ...node, name, children: node.children.map(assign) } : { ...node, name };
  };
  const named = nodes.map((node) => assign(copyScriptNode(node)));
  const follow = (node: MapScriptNode): MapScriptNode =>
    node.kind === 'group' ? { ...node, children: node.children.map(follow) } : rewriteCalls(node, (text) => renamed.get(text));

  return named.map(follow);
};

export const listRenameEdits = (
  lists: readonly (readonly MapScriptNode[])[],
  sides: readonly string[],
  slot: number,
  from: string,
  to: string,
  skip: string,
): ScriptEdit[] => {
  const edits: ScriptEdit[] = [];

  walkScripts(lists, ({ node, path }) => {
    if (node.kind !== 'script' || path.join('/') === skip) {
      return;
    }

    const changed = rewriteCalls(node, (text) => renameReference(text, sides, path[0], slot, from, to));

    if (changed !== node) {
      edits.push({ kind: 'scriptSet', path, node: changed });
    }
  });
  return edits;
};

const renameReference = (text: string, sides: readonly string[], own: number, slot: number, from: string, to: string): string | undefined => {
  const slash = text.indexOf('/');
  const side = slash < 0 ? undefined : text.slice(0, slash);
  const isSame = slash < 0 ? own === slot : side === sides[slot];

  return isSame && text.slice(slash + 1) === from ? `${slash < 0 ? '' : `${side}/`}${to}` : undefined;
};

export const renameWithin = (node: ScriptOfKind, sides: readonly string[], slot: number, from: string, to: string): ScriptOfKind =>
  rewriteCalls(node, (text) => renameReference(text, sides, slot, slot, from, to));

const HOOK_KEY = /^team(OnCreateScript|OnIdleScript|OnUnitDestroyedScript|OnDestroyedScript|AllClearScript|EnemySightedScript|ProductionCondition|GenericScriptHook\d+)$/i;

export const listHookRenameEdits = (
  teams: readonly (readonly { key: string; value: { value: unknown } }[])[],
  owner: string,
  from: string,
  to: string,
): MapEdit[] =>
  teams.flatMap((entries, team) =>
    String(entries.find((entry) => entry.key === 'teamOwner')?.value.value ?? '') === owner
      ? entries
          .filter((entry) => HOOK_KEY.test(entry.key) && entry.value.value === from)
          .map((entry): MapEdit => ({ kind: 'property', owner: { team }, key: entry.key, value: { type: 'string', value: to } }))
      : [],
  );
