import type { GraphNode, GraphPort, GraphRow, GraphSection, GraphSlot, GraphWire, ObjectGraph } from './objectGraph';
import { listNodeRows } from './objectGraph';

export const NODE_WIDTH = 260;
export const TITLE_LINE_HEIGHT = 17;
export const HEADER_HEIGHT = 44;
export const SUMMARY_HEIGHT = 20;
export const ROW_HEIGHT = 22;
export const MAX_PORT_ROWS = 12;
const TITLE_INSET = 34;
const HEADER_TOOL_WIDTH = 22;
const TITLE_CHARACTER_WIDTH = 8.2;
export const MAX_VALUE_ROWS = 16;
const BOTTOM_PADDING = 6;
const COLUMN_GAP = 140;
const NODE_GAP = 18;
const GROUP_GAP = 40;
const MIN_WRAP_HEIGHT = 1200;
const TARGET_ASPECT = 1.8;

export interface Point {
  x: number;
  y: number;
}

export interface MeasuredRow {
  row?: GraphRow;
  port?: GraphPort;
  slot?: GraphSlot;
  section?: GraphSection;
  value?: GraphRow;
  label?: string;
  hiddenCount?: number;
  sectionCount?: number;
  portCount?: number;
  top: number;
  height: number;
}

export interface NodeMeasure {
  width: number;
  height: number;
  headerHeight: number;
  rows: MeasuredRow[];
  isExtended: boolean;
  ports: Record<string, number>;
}

export const INPUT_PORT_TOP = 6 + TITLE_LINE_HEIGHT / 2;

export const splitTitle = (title: string): string[] => title.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=_)/).filter(Boolean);

const VALUE_KINDS: ReadonlySet<string> = new Set(['bool', 'number', 'percent', 'enum', 'flags', 'color', 'coord']);

export const isValueRow = (row: GraphRow): boolean => !row.isHeader && row.ports.length === 0 && VALUE_KINDS.has(row.input.kind);

type ValueEntry = { label: string } | { row: GraphRow };

const listValueEntries = (node: GraphNode): ValueEntry[] => {
  const entries: ValueEntry[] = node.rows.filter(isValueRow).map((row) => ({ row }));
  const visit = (sections: readonly GraphSection[]) => {
    for (const section of sections) {
      const rows = section.rows.filter(isValueRow);

      if (rows.length) {
        entries.push({ label: [section.keyword, section.name].filter(Boolean).join(' ') }, ...rows.map((row) => ({ row })));
      }
      visit(section.sections);
    }
  };

  visit(node.sections);
  return entries;
};

export const hasValueRows = (node: GraphNode): boolean => listNodeRows(node).some(isValueRow);

const countHeaderTools = (node: GraphNode): number =>
  1 +
  (hasValueRows(node) ? 1 : 0) +
  ((node.kind === 'definition' || node.kind === 'object' || node.kind === 'module') && node.place?.isReadOnly ? 1 : 0) +
  (node.kind === 'module' ? 1 : 0);

export const getTitleWidth = (node: GraphNode): number => NODE_WIDTH - TITLE_INSET - countHeaderTools(node) * HEADER_TOOL_WIDTH;

export const countTitleLines = (title: string, width: number): number => {
  const perLine = Math.max(1, Math.floor(width / TITLE_CHARACTER_WIDTH));
  let lines = 1;
  let used = 0;

  for (const part of splitTitle(title)) {
    if (used + part.length <= perLine) {
      used += part.length;
    } else if (part.length <= perLine) {
      lines += 1;
      used = part.length;
    } else {
      lines += (used ? 1 : 0) + Math.ceil(part.length / perLine) - 1;
      used = part.length % perLine || perLine;
    }
  }
  return lines;
};

const listSectionPorts = (section: GraphSection): { row: GraphRow; port: GraphPort }[] =>
  listNodeRows(section).flatMap((row) => row.ports.map((port) => ({ row, port })));

const groupByKeyword = (sections: readonly { section: GraphSection; ports: { port: GraphPort }[] }[]) => {
  const groups = new Map<string, { section: GraphSection; sectionCount: number; ports: { port: GraphPort }[] }>();

  for (const { section, ports } of sections) {
    const group = groups.get(section.keyword.toLowerCase());

    if (group) {
      group.sectionCount += 1;
      group.ports.push(...ports);
    } else {
      groups.set(section.keyword.toLowerCase(), { section, sectionCount: 1, ports: [...ports] });
    }
  }
  return [...groups.values()];
};

export const measureGraphNode = (node: GraphNode, isCollapsed: boolean, isExtended = false): NodeMeasure => {
  const rows: MeasuredRow[] = [];
  const ports: Record<string, number> = {};
  const headerHeight = HEADER_HEIGHT + (countTitleLines(node.title, getTitleWidth(node)) - 1) * TITLE_LINE_HEIGHT;
  const own = node.rows.flatMap((row) => row.ports.map((port) => ({ row, port })));
  const sections = node.sections.map((section) => ({ section, ports: listSectionPorts(section) })).filter((each) => each.ports.length);
  const isListed = own.length + sections.reduce((sum, each) => sum + each.ports.length, 0) <= MAX_PORT_ROWS;
  const sectionRows = own.length + sections.length <= MAX_PORT_ROWS ? sections.map((each) => ({ ...each, sectionCount: 1 })) : groupByKeyword(sections);
  let top = headerHeight + SUMMARY_HEIGHT;

  const addRow = (row: Omit<MeasuredRow, 'top' | 'height'>, anchored: readonly string[]) => {
    for (const id of anchored) {
      ports[id] = isCollapsed ? INPUT_PORT_TOP : top + ROW_HEIGHT / 2;
    }
    if (!isCollapsed) {
      rows.push({ ...row, top, height: ROW_HEIGHT });
      top += ROW_HEIGHT;
    }
  };

  for (const { row, port } of own) {
    addRow({ row, port }, [port.id]);
  }
  if (isListed) {
    for (const { row, port } of sections.flatMap((each) => each.ports)) {
      addRow({ row, port }, [port.id]);
    }
  } else {
    for (const { section, sectionCount, ports: inside } of sectionRows) {
      addRow({ section, sectionCount, portCount: inside.length }, inside.map(({ port }) => port.id));
    }
  }
  for (const slot of node.slots) {
    addRow({ slot }, [slot.id]);
  }
  if (isExtended && !isCollapsed) {
    let shown = 0;
    let hiddenCount = 0;

    for (const entry of listValueEntries(node)) {
      if ('row' in entry && ++shown > MAX_VALUE_ROWS) {
        hiddenCount++;
      } else if (shown < MAX_VALUE_ROWS || 'row' in entry) {
        rows.push({ ...('row' in entry ? { value: entry.row } : entry), top, height: ROW_HEIGHT });
        top += ROW_HEIGHT;
      }
    }
    if (hiddenCount) {
      rows.push({ hiddenCount, top, height: ROW_HEIGHT });
      top += ROW_HEIGHT;
    }
  }
  return { width: NODE_WIDTH, height: top + BOTTOM_PADDING, headerHeight, rows, isExtended: isExtended && !isCollapsed, ports };
};

const stackColumns = (
  groups: GraphNode[][],
  heightOf: (node: GraphNode) => number,
  x: number,
  positions: Record<string, Point>,
  wrapHeight: number,
): number => {
  const columns: { node: GraphNode; gap: number }[][] = [[]];
  let height = 0;

  groups.forEach((group, groupAt) => {
    group.forEach((node, at) => {
      const gap = at === 0 && groupAt > 0 ? GROUP_GAP : NODE_GAP;
      const column = columns[columns.length - 1];

      if (column.length && height + gap + heightOf(node) > wrapHeight) {
        columns.push([{ node, gap: 0 }]);
        height = heightOf(node);
      } else {
        height += (column.length ? gap : 0) + heightOf(node);
        column.push({ node, gap: column.length ? gap : 0 });
      }
    });
  });

  let left = x;

  for (const column of columns) {
    if (!column.length) {
      continue;
    }

    const total = column.reduce((sum, each) => sum + each.gap + heightOf(each.node), 0);
    let top = -total / 2;

    for (const { node, gap } of column) {
      top += gap;
      positions[node.id] = { x: left, y: Math.round(top) };
      top += heightOf(node);
    }
    left += NODE_WIDTH + COLUMN_GAP;
  }
  return left;
};

const measureGraph = (graph: ObjectGraph, isCollapsed: (node: GraphNode) => boolean, isExtended?: (node: GraphNode) => boolean): Map<string, NodeMeasure> =>
  new Map(graph.nodes.map((node) => [node.id, measureGraphNode(node, isCollapsed(node), isExtended?.(node))]));

const placeMeasured = (graph: ObjectGraph, measures: ReadonlyMap<string, NodeMeasure>): Record<string, Point> => {
  const heightOf = (node: GraphNode) => measures.get(node.id)!.height;
  const positions: Record<string, Point> = {};
  const object = graph.nodes.find((node) => node.kind === 'object');
  const order = new Map(graph.nodes.map((node, at) => [node.id, at]));
  const owners = new Map<string, string>();
  const wiresTo = new Map<string, GraphWire[]>();

  for (const node of graph.nodes) {
    for (const id of Object.keys(measures.get(node.id)!.ports)) {
      owners.set(id, node.id);
    }
  }
  for (const wire of graph.wires) {
    const wires = wiresTo.get(wire.to);

    if (wires) {
      wires.push(wire);
    } else {
      wiresTo.set(wire.to, [wire]);
    }
  }

  const pull = (node: GraphNode) => {
    const heights = (wiresTo.get(node.id) ?? []).flatMap((wire) => {
      const owner = owners.get(wire.from);
      const at = owner && positions[owner];

      return at ? [at.y + measures.get(owner)!.ports[wire.from]] : [];
    });

    return heights.length
      ? heights.reduce((sum, each) => sum + each, 0) / heights.length
      : Number.MAX_SAFE_INTEGER;
  };

  const area = graph.nodes.reduce(
    (sum, node) => sum + (NODE_WIDTH + COLUMN_GAP) * (heightOf(node) + NODE_GAP),
    0,
  );
  const wrapHeight = Math.max(MIN_WRAP_HEIGHT, Math.sqrt(area / TARGET_ASPECT));
  let x = 0;

  if (object) {
    x = stackColumns([[object]], heightOf, x, positions, wrapHeight);
  }
  x = stackColumns(
    [graph.nodes.filter((node) => node.kind === 'module')],
    heightOf,
    x,
    positions,
    wrapHeight,
  );

  const depths = [
    ...new Set(
      graph.nodes.filter((node) => node.depth > 0).map((node) => node.depth),
    ),
  ].sort((a, b) => a - b);

  for (const depth of depths) {
    const groups = new Map<string, GraphNode[]>();

    for (const node of graph.nodes) {
      if (node.depth === depth) {
        const key = `${node.kind === 'missing' ? 1 : 0}:${node.namespace ?? ''}`;
        const group = groups.get(key);

        if (group) {
          group.push(node);
        } else {
          groups.set(key, [node]);
        }
      }
    }

    const sorted = [...groups.values()].map((group) =>
      group
        .map((node) => ({ node, pull: pull(node) }))
        .sort((a, b) => a.pull - b.pull || order.get(a.node.id)! - order.get(b.node.id)!)
        .map((each) => each.node),
    );

    x = stackColumns(sorted, heightOf, x, positions, wrapHeight);
  }
  return positions;
};

export const layoutObjectGraph = (graph: ObjectGraph, isCollapsed: (node: GraphNode) => boolean, isExtended?: (node: GraphNode) => boolean): Record<string, Point> =>
  placeMeasured(graph, measureGraph(graph, isCollapsed, isExtended));

const isOverlapping = (a: Point & { height: number }, b: Point & { height: number }) =>
  a.x < b.x + NODE_WIDTH + NODE_GAP &&
  b.x < a.x + NODE_WIDTH + NODE_GAP &&
  a.y < b.y + b.height + NODE_GAP &&
  b.y < a.y + a.height + NODE_GAP;

export const placeNewNodes = (
  graph: ObjectGraph,
  isCollapsed: (node: GraphNode) => boolean,
  kept: Readonly<Record<string, Point>>,
  isExtended?: (node: GraphNode) => boolean,
): Record<string, Point> => {
  const measures = measureGraph(graph, isCollapsed, isExtended);
  const laid = placeMeasured(graph, measures);
  const placed: (Point & { height: number })[] = [];
  const positions: Record<string, Point> = {};
  const heightOf = (node: GraphNode) => measures.get(node.id)!.height;

  for (const node of graph.nodes) {
    const at = kept[node.id];

    if (at) {
      positions[node.id] = at;
      placed.push({ ...at, height: heightOf(node) });
    }
  }
  for (const node of graph.nodes) {
    if (positions[node.id]) {
      continue;
    }

    const at = { ...laid[node.id], height: heightOf(node) };

    for (let blocker = placed.find((each) => isOverlapping(at, each)); blocker; ) {
      at.y = blocker.y + blocker.height + NODE_GAP;
      blocker = placed.find((each) => isOverlapping(at, each));
    }
    positions[node.id] = { x: at.x, y: at.y };
    placed.push(at);
  }
  return positions;
};

export const reflowColumn = (
  positions: Readonly<Record<string, Point>>,
  id: string,
  oldHeight: number,
  newHeight: number,
): Record<string, Point> => {
  const at = positions[id];
  const change = newHeight - oldHeight;

  if (!at || !change) {
    return { ...positions };
  }

  const bottom = at.y + oldHeight;

  return Object.fromEntries(
    Object.entries(positions).map(([other, point]) => [
      other,
      other !== id && Math.abs(point.x - at.x) < NODE_WIDTH && point.y >= bottom
        ? { x: point.x, y: point.y + change }
        : point,
    ]),
  );
};
