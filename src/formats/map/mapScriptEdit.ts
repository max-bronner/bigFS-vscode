import type { MapFile, MapScriptCall, MapScriptNode, MapSplice } from './mapFile';
import { findChunk, type MapChunk } from './mapFile';
import { writeGroupFields, writeScriptNode, type InternName } from './mapScriptCodec';
import { l10n } from '../../core/l10n';

export type ScriptEdit =
  | {
      kind: 'scriptSet';
      path: number[];
      node: MapScriptNode;
    }
  | {
      kind: 'scriptInsert';
      parent: number[];
      index: number;
      nodes: MapScriptNode[];
    }
  | { kind: 'scriptDelete'; path: number[] }
  | {
      kind: 'scriptMove';
      paths: number[][];
      parent: number[];
      index: number;
    };

const MAX_DEPTH = 32;
const MAX_STRING = 65535;
const MAX_CALLS = 2000;
const MAX_VALUES = 32;

const NOT_EDITABLE = () => new Error(l10n.t('The scripts of this map could not be read whole, so they are kept'));
const GONE = () => new Error(l10n.t('There is no script there'));

const isScriptChunk = (chunk: MapChunk) => chunk.name === 'Script' || chunk.name === 'ScriptGroup';

const listNodeChunks = (chunk: MapChunk): MapChunk[] => {
  if (!chunk.children) {
    throw NOT_EDITABLE();
  }
  return chunk.children.filter(isScriptChunk);
};

const findNodeChunk = (lists: readonly MapChunk[], path: readonly number[]): MapChunk => {
  let chunk = Number.isInteger(path[0]) ? lists[path[0]] : undefined;

  for (const at of path.slice(1)) {
    chunk = chunk && listNodeChunks(chunk)[at];
  }
  if (!chunk || path.length > MAX_DEPTH) {
    throw GONE();
  }
  return chunk;
};

const findNode = (lists: readonly (readonly MapScriptNode[])[], path: readonly number[]): MapScriptNode => {
  let nodes: readonly MapScriptNode[] | undefined = lists[path[0]];
  let node: MapScriptNode | undefined;

  for (const at of path.slice(1)) {
    node = nodes?.[at];
    nodes = node?.kind === 'group' ? node.children : undefined;
  }
  if (!node || path.length < 2) {
    throw GONE();
  }
  return node;
};

const isString = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_STRING;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const checkCall = (call: MapScriptCall): boolean => {
  const record = call?.record;

  return (
    isString(call?.name) &&
    !!call.name &&
    !!record &&
    isNumber(record.version) &&
    isNumber(record.ordinal) &&
    isNumber(record.nameKey) &&
    Array.isArray(record.trailer) &&
    record.trailer.length <= 32 &&
    record.trailer.every(isNumber) &&
    Array.isArray(record.values) &&
    record.values.length <= MAX_VALUES &&
    record.values.every((value) =>
      value.position
        ? value.position.length === 3 && value.position.every(isNumber)
        : isNumber(value.type) && isNumber(value.int) && typeof value.real === 'number' && isString(value.text),
    )
  );
};

export const checkScriptNode = (node: MapScriptNode, depth = 0): void => {
  const fail = () => new Error(l10n.t('This script is not one the map can hold'));

  if (!node || (node.kind !== 'script' && node.kind !== 'group') || !isString(node.name) || !node.record || !isNumber(node.record.version) || depth > MAX_DEPTH) {
    throw fail();
  }
  if (node.kind === 'group') {
    if (!Array.isArray(node.children) || node.children.length > MAX_CALLS) {
      throw fail();
    }
    node.children.forEach((child) => checkScriptNode(child, depth + 1));
    return;
  }

  const calls = [...node.conditions.flat(), ...node.actions, ...node.actionsFalse];

  if (
    ![node.comment, node.conditionComment ?? '', node.actionComment ?? ''].every(isString) ||
    !Array.isArray(node.difficulties) ||
    !isNumber(node.delaySeconds ?? 0) ||
    node.conditions.length > MAX_CALLS ||
    calls.length > MAX_CALLS ||
    !calls.every(checkCall) ||
    (node.sequence && (!isString(node.sequence.target) || !isString(node.sequence.phases ?? '') || !isNumber(node.sequence.loopCount)))
  ) {
    throw fail();
  }
};

const isSame = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);

export interface ScriptDraftHost {
  readonly map: MapFile;
  intern: InternName;
  readonly names: ReadonlyMap<number, string>;
}

export const toScriptSplices = (host: ScriptDraftHost, edits: readonly ScriptEdit[]): MapSplice[] => {
  const { map, intern, names } = host;

  if (!edits.length) {
    return [];
  }

  const root = findChunk(map.chunks, 'PlayerScriptsList');

  if (!root?.children || map.scripts.length !== root.children.length) {
    throw NOT_EDITABLE();
  }

  const lists = root.children;
  const inserts: MapSplice[] = [];
  const others: MapSplice[] = [];
  const touched: MapChunk[] = [];

  const insertAt = (parent: readonly number[], index: number, bytes: Uint8Array) => {
    const chunk = findNodeChunk(lists, parent);

    if (parent.length > 1 && chunk.name !== 'ScriptGroup') {
      throw GONE();
    }

    const children = listNodeChunks(chunk);

    if (!Number.isInteger(index) || index < 0 || index > children.length) {
      throw GONE();
    }

    const at = index < children.length ? children[index].header : chunk.end;

    inserts.push({ start: at, end: at, bytes, inside: chunk });
  };

  const checkRewrite = (chunk: MapChunk, path: readonly number[]) => {
    const written = writeScriptNode(map.names, intern, findNode(map.scripts, path));

    if (!isSame(written, map.body.subarray(chunk.header, chunk.end))) {
      throw new Error(l10n.t('This script holds something bigFS cannot write back, so it is kept as it is'));
    }
  };

  const remove = (chunk: MapChunk) => {
    if (touched.some((other) => other.header < chunk.end && chunk.header < other.end)) {
      throw new Error(l10n.t('Two changes to the map overlap'));
    }
    touched.push(chunk);
    others.push({ start: chunk.header, end: chunk.end, bytes: new Uint8Array(0) });
  };

  for (const edit of edits) {
    if (edit.kind === 'scriptSet') {
      const chunk = findNodeChunk(lists, edit.path);
      const current = findNode(map.scripts, edit.path);

      checkScriptNode(edit.node.kind === 'group' ? { ...edit.node, children: [] } : edit.node);
      if (current.kind !== edit.node.kind) {
        throw GONE();
      }
      if (edit.node.kind === 'group') {
        const end = chunk.children ? (chunk.children[0]?.header ?? chunk.end) : chunk.end;

        if (!chunk.children || !isSame(writeGroupFields(current as Extract<MapScriptNode, { kind: 'group' }>), map.body.subarray(chunk.start, end))) {
          throw new Error(l10n.t('This script holds something bigFS cannot write back, so it is kept as it is'));
        }
        others.push({ start: chunk.start, end, bytes: writeGroupFields(edit.node), inside: chunk });
      } else {
        checkRewrite(chunk, edit.path);
        others.push({ start: chunk.header, end: chunk.end, bytes: writeScriptNode(names, intern, edit.node) });
      }
    } else if (edit.kind === 'scriptInsert') {
      if (!Array.isArray(edit.nodes)) {
        throw GONE();
      }
      edit.nodes.forEach((node) => checkScriptNode(node));
      insertAt(edit.parent, edit.index, joinNodes(edit.nodes.map((node) => writeScriptNode(names, intern, node))));
    } else if (edit.kind === 'scriptDelete') {
      if (edit.path.length < 2) {
        throw GONE();
      }
      remove(findNodeChunk(lists, edit.path));
    } else {
      const chunks = edit.paths.map((path) => {
        if (path.length < 2 || (edit.parent.length >= path.length && path.every((at, depth) => edit.parent[depth] === at))) {
          throw new Error(l10n.t('A group cannot move into itself'));
        }
        return findNodeChunk(lists, path);
      });

      insertAt(edit.parent, edit.index, joinNodes(chunks.map((chunk) => map.body.slice(chunk.header, chunk.end))));
      chunks.forEach(remove);
    }
  }
  return [...inserts, ...others];
};

const joinNodes = (parts: Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;

  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
};

export const applyScriptEdits = <Node extends MapScriptNode>(lists: readonly (readonly Node[])[], edits: readonly ScriptEdit[]): Node[][] => {
  type Item = { node: Node; path: string };
  const deleted = new Set<string>();
  const replaced = new Map<string, Node>();
  const inserted = new Map<string, Node[]>();
  const key = (path: readonly number[]) => path.join('/');
  const insert = (parent: readonly number[], index: number, nodes: readonly MapScriptNode[]) => {
    const at = `${key(parent)}:${index}`;

    inserted.set(at, [...(inserted.get(at) ?? []), ...(nodes as Node[])]);
  };

  for (const edit of edits) {
    if (edit.kind === 'scriptSet') {
      replaced.set(key(edit.path), edit.node as Node);
    } else if (edit.kind === 'scriptInsert') {
      insert(edit.parent, edit.index, edit.nodes);
    } else if (edit.kind === 'scriptDelete') {
      deleted.add(key(edit.path));
    } else {
      insert(
        edit.parent,
        edit.index,
        edit.paths.map((path) => findNode(lists, path)),
      );
      edit.paths.forEach((path) => deleted.add(key(path)));
    }
  }

  const build = (nodes: readonly Node[], path: number[]): Node[] => {
    const items: Item[] = nodes.map((node, at) => ({ node, path: key([...path, at]) }));
    const built: Node[] = [];

    for (let at = 0; at <= items.length; at++) {
      built.push(...(inserted.get(`${key(path)}:${at}`) ?? []));

      const item = items[at];

      if (!item || deleted.has(item.path)) {
        continue;
      }

      const set = replaced.get(item.path);
      let node = set ?? item.node;

      if (item.node.kind === 'group') {
        node = { ...node, children: build(item.node.children as Node[], [...path, at]) };
      }
      built.push(node);
    }
    return built;
  };

  return lists.map((list, slot) => build(list, [slot]));
};

export const findMovedPath = <Node extends MapScriptNode>(before: readonly (readonly Node[])[], edits: readonly ScriptEdit[], path: readonly number[]): number[] | undefined => {
  const mark = findNode(before, path);
  const after = applyScriptEdits(before, edits);
  const find = (nodes: readonly MapScriptNode[], own: number[]): number[] | undefined => {
    for (const [at, node] of nodes.entries()) {
      if (node === mark || (node.kind === 'group' && mark.kind === 'group' && node.record === mark.record)) {
        return [...own, at];
      }

      const inside = node.kind === 'group' ? find(node.children, [...own, at]) : undefined;

      if (inside) {
        return inside;
      }
    }
    return undefined;
  };

  return after.map((list, slot) => find(list, [slot])).find(Boolean);
};
