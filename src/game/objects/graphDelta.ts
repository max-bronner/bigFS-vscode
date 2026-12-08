import type { GraphNode, GraphWire, ObjectGraph } from './objectGraph';

export interface ListDelta<T> {
  removed: string[];
  changed: T[];
  added: T[];
  order?: string[];
}

export interface GraphDelta {
  name: string;
  keyword: string;
  cut: ObjectGraph['cut'];
  moduleTypes?: ObjectGraph['moduleTypes'];
  inputValues?: ObjectGraph['inputValues'];
  addableFields?: ObjectGraph['addableFields'];
  nodes: ListDelta<GraphNode>;
  wires: ListDelta<GraphWire>;
}

const hasUniqueIds = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length;

const applyListDelta = <T extends { id: string }>(previous: T[], delta: ListDelta<T>): T[] => {
  const removed = new Set(delta.removed);
  const changed = new Map(delta.changed.map((item) => [item.id, item]));
  const merged = [
    ...previous.filter((item) => !removed.has(item.id)).map((item) => changed.get(item.id) ?? item),
    ...delta.added,
  ];

  if (!delta.order) {
    return merged;
  }

  const byId = new Map(merged.map((item) => [item.id, item]));

  return delta.order.flatMap((id) => byId.get(id) ?? []);
};

const diffList = <T extends { id: string }>(previous: T[], next: T[]): ListDelta<T> => {
  const before = new Map(previous.map((item) => [item.id, JSON.stringify(item)]));
  const after = new Set(next.map((item) => item.id));
  const delta: ListDelta<T> = {
    removed: previous.filter((item) => !after.has(item.id)).map((item) => item.id),
    changed: next.filter((item) => before.has(item.id) && before.get(item.id) !== JSON.stringify(item)),
    added: next.filter((item) => !before.has(item.id)),
  };
  const merged = applyListDelta(previous, delta);

  if (merged.some((item, at) => item.id !== next[at].id)) {
    delta.order = next.map((item) => item.id);
  }
  return delta;
};

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const diffGraph = (previous: ObjectGraph, next: ObjectGraph): GraphDelta | undefined => {
  if (![previous.nodes, previous.wires, next.nodes, next.wires].every(hasUniqueIds)) {
    return undefined;
  }
  return {
    name: next.name,
    keyword: next.keyword,
    cut: next.cut,
    ...(isSame(previous.moduleTypes, next.moduleTypes) ? {} : { moduleTypes: next.moduleTypes }),
    ...(isSame(previous.inputValues, next.inputValues) ? {} : { inputValues: next.inputValues }),
    ...(isSame(previous.addableFields, next.addableFields) ? {} : { addableFields: next.addableFields }),
    nodes: diffList(previous.nodes, next.nodes),
    wires: diffList(previous.wires, next.wires),
  };
};

export const applyGraphDelta = (previous: ObjectGraph, delta: GraphDelta): ObjectGraph => ({
  name: delta.name,
  keyword: delta.keyword,
  nodes: applyListDelta(previous.nodes, delta.nodes),
  wires: applyListDelta(previous.wires, delta.wires),
  cut: delta.cut,
  moduleTypes: delta.moduleTypes ?? previous.moduleTypes,
  inputValues: delta.inputValues ?? previous.inputValues,
  addableFields: delta.addableFields ?? previous.addableFields,
});
