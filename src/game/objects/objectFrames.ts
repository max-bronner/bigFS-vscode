import type { GraphNode, ObjectGraph } from './objectGraph';
import { listNodeRows } from './objectGraph';
import { NODE_WIDTH, measureGraphNode, placeNewNodes } from './objectGraphLayout';
import type { Point } from './objectGraphLayout';
import { l10n } from '../../core/l10n';

export interface GraphFrame {
  id: string;
  kind: 'ability' | 'weaponSet';
  label: string;
  detail?: string;
  nodes: string[];
}

const FIRED_NAMESPACES = new Set(['weapon', 'objectcreationlist', 'object']);

const ABILITY_PREFIX = /^(SpecialAbility|SpecialPower|Ability|Power|Command_|Upgrade_)/i;

export const describeName = (name: string): string =>
  (name.replace(ABILITY_PREFIX, '') || name)
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

const CONDITION_WORDS: Record<string, string> = {
  reallydamaged: l10n.t('Badly damaged'),
  rubble: l10n.t('Destroyed'),
  player_upgrade: l10n.t('After upgrade'),
  set_normal: l10n.t('Normal'),
  set_burningdeath: l10n.t('Burning'),
};

export const describeCondition = (flag: string): string => {
  const known = CONDITION_WORDS[flag.toLowerCase()];
  const words = flag
    .replace(/^(WEAPONSET_|SET_)/i, '')
    .replace(/_/g, ' ')
    .toLowerCase();

  return known ?? words.charAt(0).toUpperCase() + words.slice(1);
};

export const describeConditions = (conditions: string | undefined, isMountedElsewhere: boolean, fallback = l10n.t('Default')): string => {
  const flags = (conditions ?? '').split(/\s+/).filter((flag) => flag && !/^none$/i.test(flag));

  return flags.length ? flags.map(describeCondition).join(' + ') : isMountedElsewhere ? l10n.t('On foot') : fallback;
};

const isNamespace = (node: GraphNode | undefined, namespace: string) =>
  (node?.namespace ?? '').toLowerCase() === namespace;

export const findGraphFrames = (graph: ObjectGraph): GraphFrame[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const targets = (node: GraphNode) =>
    listNodeRows(node).flatMap((row) => row.ports.flatMap((port) => (port.target ? [port.target] : [])));
  const naming = (id: string) => graph.nodes.filter((node) => node.id !== id && targets(node).includes(id));
  const claimed = new Set<string>();
  const frames: GraphFrame[] = [];
  const claim = (frame: Omit<GraphFrame, 'nodes'>, chain: (string | undefined)[]) => {
    const nodes = [...new Set(chain.filter((id): id is string => id !== undefined && byId.has(id) && !claimed.has(id)))];

    if (nodes.length > 1) {
      nodes.forEach((id) => claimed.add(id));
      frames.push({ ...frame, nodes });
    }
  };

  for (const power of graph.nodes.filter((node) => isNamespace(node, 'specialpower'))) {
    const users = naming(power.id);
    const buttons = users.filter((node) => isNamespace(node, 'commandbutton'));
    const modules = users.filter((node) => node.kind === 'module');
    const fired = modules.flatMap((module) =>
      targets(module).filter((id) => FIRED_NAMESPACES.has((byId.get(id)?.namespace ?? '').toLowerCase())),
    );

    claim({ id: `ability:${power.id}`, kind: 'ability', label: l10n.t('Ability · {0}', describeName(power.title)) }, [
      ...buttons.map((node) => node.id),
      ...modules.map((node) => node.id),
      power.id,
      ...fired,
    ]);
  }
  for (const set of graph.nodes.filter((node) => node.kind === 'module' && node.keyword.toLowerCase() === 'weaponset')) {
    const conditions = set.rows.find((row) => row.keyword.toLowerCase() === 'conditions')?.value.trim();
    const weapons = set.rows
      .filter((row) => row.keyword.toLowerCase() === 'weapon')
      .flatMap((row) => row.ports.flatMap((port) => (port.target ? [port.target] : [])));

    claim(
      {
        id: `weaponSet:${set.id}`,
        kind: 'weaponSet',
        label: l10n.t('Weapons · {0}', !conditions || /^none$/i.test(conditions) ? l10n.t('normal') : describeConditions(conditions, false).toLowerCase()),
        detail: conditions && !/^none$/i.test(conditions) ? `WeaponSet Conditions = ${conditions}` : undefined,
      },
      [set.id, ...weapons],
    );
  }
  return frames;
};

export const FRAME_PADDING = 12;
export const FRAME_LABEL_HEIGHT = 26;
const FRAME_GAP = 24;
const NODE_GAP = 18;
const FRAMED_GAP = 60;

export const placeFrames = (
  positions: Readonly<Record<string, Point>>,
  heights: Readonly<Record<string, number>>,
  frames: readonly GraphFrame[],
  fixed: ReadonlySet<string>,
): Record<string, Point> => {
  const placed = { ...positions };
  const isFree = (id: string) => placed[id] !== undefined && !fixed.has(id);
  const framed = new Set(frames.flatMap((frame) => frame.nodes));
  const free = Object.keys(placed).filter(isFree);

  if (!frames.length || !free.length) {
    return placed;
  }

  let top = Math.min(...free.map((id) => placed[id].y));

  for (const frame of frames) {
    const members = frame.nodes.filter(isFree);
    const left = Math.min(...members.map((id) => placed[id].x));
    const y = top + FRAME_LABEL_HEIGHT + FRAME_PADDING;
    let bottom = 0;

    members.forEach((id, at) => {
      placed[id] = { x: left + at * (NODE_WIDTH + FRAMED_GAP), y };
      bottom = Math.max(bottom, y + (heights[id] ?? 0));
    });
    if (members.length) {
      top = bottom + FRAME_PADDING + FRAME_GAP;
    }
  }

  const columns = new Map<number, number>();

  for (const id of free.filter((each) => !framed.has(each)).sort((a, b) => placed[a].y - placed[b].y)) {
    const x = placed[id].x;
    const y = columns.get(x) ?? top;

    placed[id] = { x, y };
    columns.set(x, y + (heights[id] ?? 0) + NODE_GAP);
  }
  return placed;
};

export interface FramedPlacement {
  kept: Readonly<Record<string, Point>>;
  userPlaced: Readonly<Record<string, Point>>;
  isFiltered: boolean;
  isCollapsed(node: GraphNode): boolean;
  isExtended?(node: GraphNode): boolean;
  isFrameClosed(frame: GraphFrame): boolean;
}

export const placeFramedGraph = (
  graph: ObjectGraph,
  frames: readonly GraphFrame[],
  { kept, userPlaced, isFiltered, isCollapsed, isExtended, isFrameClosed }: FramedPlacement,
): Record<string, Point> => {
  const placed = placeNewNodes(graph, isCollapsed, isFiltered ? {} : { ...kept, ...userPlaced }, isExtended);
  const closed = new Set(frames.filter(isFrameClosed).flatMap((frame) => frame.nodes));
  const heights = Object.fromEntries(
    graph.nodes.map((node) => [node.id, closed.has(node.id) ? 0 : measureGraphNode(node, isCollapsed(node), isExtended?.(node)).height]),
  );
  const fixed = new Set([...(isFiltered ? [] : Object.keys(userPlaced)), graph.nodes[0].id]);

  return placeFrames(placed, heights, frames, fixed);
};
