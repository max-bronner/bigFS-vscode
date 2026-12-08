import { listNodeRows } from '../../game/objects/objectGraph';
import type { GraphNode, GraphRow, GraphSection, GraphWire, ObjectGraph } from '../../game/objects/objectGraph';
import type { GraphFrame } from '../../game/objects/objectFrames';
import type { ObjectConcept } from '../../game/objects/objectConcepts';

const mapPortOwners = (graph: Pick<ObjectGraph, 'nodes'>): Map<string, string> =>
  new Map(
    graph.nodes.flatMap((node) => [
      ...listNodeRows(node).flatMap((row) => row.ports.map((port) => [port.id, node.id] as const)),
      ...node.slots.map((slot) => [slot.id, node.id] as const),
    ]),
  );

const isOpenedAlways = (node: GraphNode) => node.kind === 'object' || node.kind === 'module';

const mapWiresFrom = (graph: Pick<ObjectGraph, 'wires'>, owners: ReadonlyMap<string, string>): Map<string, GraphWire[]> => {
  const wiresFrom = new Map<string, GraphWire[]>();

  for (const wire of graph.wires) {
    const owner = owners.get(wire.from);

    if (owner === undefined) {
      continue;
    }

    const wires = wiresFrom.get(owner);

    if (wires) {
      wires.push(wire);
    } else {
      wiresFrom.set(owner, [wire]);
    }
  }
  return wiresFrom;
};

const keepUnchanged = <Item>(items: Item[], kept: Item[]): Item[] => (kept.every((item, at) => item === items[at]) ? items : kept);

const withoutTargets = (rows: GraphRow[], isShown: (id: string) => boolean): GraphRow[] =>
  keepUnchanged(
    rows,
    rows.map((row) =>
      row.ports.some((port) => port.target && !isShown(port.target))
        ? { ...row, ports: row.ports.map((port) => (port.target && !isShown(port.target) ? { ...port, target: undefined } : port)) }
        : row,
    ),
  );

const withoutSectionTargets = (sections: GraphSection[], isShown: (id: string) => boolean): GraphSection[] =>
  keepUnchanged(
    sections,
    sections.map((section) => {
      const rows = withoutTargets(section.rows, isShown);
      const inner = withoutSectionTargets(section.sections, isShown);

      return rows === section.rows && inner === section.sections ? section : { ...section, rows, sections: inner };
    }),
  );

const withoutNodeTargets = (node: GraphNode, isShown: (id: string) => boolean): GraphNode => {
  const rows = withoutTargets(node.rows, isShown);
  const sections = withoutSectionTargets(node.sections, isShown);

  return rows === node.rows && sections === node.sections ? node : { ...node, rows, sections };
};

export const keepRevealed = (graph: ObjectGraph, revealed: ReadonlySet<string>): ObjectGraph => {
  const owners = mapPortOwners(graph);
  const wiresFrom = mapWiresFrom(graph, owners);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const object = graph.nodes.find((node) => node.kind === 'object');
  const queue = [...(object ? [object] : []), ...graph.nodes.filter((node) => node.isPinned)];
  const shown = new Set(queue.map((node) => node.id));

  for (let at = 0; at < queue.length; at++) {
    const node = queue[at];

    for (const wire of wiresFrom.get(node.id) ?? []) {
      const target = byId.get(wire.to);

      if (target && !shown.has(target.id) && (isOpenedAlways(node) || revealed.has(wire.from))) {
        shown.add(target.id);
        queue.push(target);
      }
    }
  }
  if (shown.size === graph.nodes.length) {
    return graph;
  }

  const isShown = (id: string) => shown.has(id);

  return {
    ...graph,
    nodes: graph.nodes.filter((node) => shown.has(node.id)).map((node) => withoutNodeTargets(node, isShown)),
    wires: graph.wires.filter((wire) => shown.has(owners.get(wire.from) ?? '') && shown.has(wire.to)),
  };
};

export const findFocusPath = (graph: ObjectGraph, id: string): string[] => {
  const wiresFrom = mapWiresFrom(graph, mapPortOwners(graph));
  const object = graph.nodes.find((node) => node.kind === 'object');
  const cameFrom = new Map<string, string>();
  const queue = object ? [object.id] : [];
  const seen = new Set(queue);

  for (let at = 0; at < queue.length && !seen.has(id); at++) {
    for (const wire of wiresFrom.get(queue[at]) ?? []) {
      if (!seen.has(wire.to)) {
        seen.add(wire.to);
        cameFrom.set(wire.to, queue[at]);
        queue.push(wire.to);
      }
    }
  }
  if (!seen.has(id)) {
    return [];
  }

  const path = [id];

  for (let step = cameFrom.get(id); step !== undefined; step = cameFrom.get(step)) {
    path.unshift(step);
  }
  return path;
};

export const listPathPorts = (graph: ObjectGraph, path: readonly string[]): string[] => {
  const owners = mapPortOwners(graph);

  return path.slice(1).flatMap((id, at) => graph.wires.filter((wire) => wire.to === id && owners.get(wire.from) === path[at]).map((wire) => wire.from));
};

export interface FocusCrumb {
  label: string;
  node?: string;
}

export const listFocusCrumbs = (
  graph: ObjectGraph,
  path: readonly string[],
  frames: readonly GraphFrame[],
  conceptLabel?: string,
): FocusCrumb[] => {
  const titles = new Map(graph.nodes.map((node) => [node.id, node.title]));
  const object = graph.nodes.find((node) => node.kind === 'object');
  const crumbs: FocusCrumb[] = [{ label: graph.name, node: object?.id }];
  const framesSaid = new Set<string>();

  if (conceptLabel) {
    crumbs.push({ label: conceptLabel });
  }
  path.slice(1).forEach((id, at, rest) => {
    const frame = frames.find((each) => each.nodes.includes(id));

    if (frame && at < rest.length - 1 && !framesSaid.has(frame.id)) {
      framesSaid.add(frame.id);
      crumbs.push({ label: frame.label, node: id });
    } else {
      crumbs.push({ label: titles.get(id) ?? id, node: id });
    }
  });
  return crumbs;
};

export type FocusStep =
  | { level: 'overview' }
  | { level: 'detail'; node: string | undefined; revealed: readonly string[]; concepts: readonly ObjectConcept[] };

const BACK_STEPS = 50;

const isSameStep = (a: FocusStep, b: FocusStep) =>
  a.level === b.level &&
  (a.level === 'overview' ||
    (b.level === 'detail' &&
      a.node === b.node &&
      a.concepts.join() === b.concepts.join() &&
      a.revealed.length === b.revealed.length &&
      a.revealed.every((port) => b.revealed.includes(port))));

export const pushFocusStep = (stack: readonly FocusStep[], step: FocusStep): FocusStep[] =>
  stack.length && isSameStep(stack[stack.length - 1], step) ? [...stack] : [...stack, step].slice(-BACK_STEPS);
