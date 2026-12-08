import type { MapWaypointLink } from '../../formats/map/mapFile';
import { getTeamOffset, walkWaypointPath } from '../../game/objects/animalWander';
import type { GroundPoint, PathWaypoint, Random } from '../../game/objects/animalWander';
import type { ScriptTreeNode } from '../shared/scriptTreeText';
import { getObjectName, getOwner, getWaypointId, isWaypoint, splitOwner } from './mapModel';
import type { ObjectView } from './protocol';
import { l10n } from '../../core/l10n';

export type ScriptMove =
  | { kind: 'walk'; goals: GroundPoint[] }
  | { kind: 'teleport'; to: GroundPoint }
  | { kind: 'stop' };

export interface ScriptMoves {
  orders: Map<number, ScriptMove>;
  unsupported: Map<string, number>;
}

interface MoveAction {
  subject: 'named' | 'team';
  how: 'point' | 'path' | 'pathExact' | 'stop' | 'teleport';
}

export const MOVE_ACTIONS: Readonly<Record<string, MoveAction>> = {
  MOVE_NAMED_UNIT_TO: { subject: 'named', how: 'point' },
  ATTACK_MOVE_NAMED_UNIT_TO: { subject: 'named', how: 'point' },
  MOVE_TEAM_TO: { subject: 'team', how: 'point' },
  ATTACK_MOVE_TEAM_TO: { subject: 'team', how: 'point' },
  NAMED_FOLLOW_WAYPOINTS: { subject: 'named', how: 'path' },
  NAMED_ATTACK_FOLLOW_WAYPOINTS: { subject: 'named', how: 'path' },
  NAMED_FOLLOW_WAYPOINTS_EXACT: { subject: 'named', how: 'pathExact' },
  TEAM_FOLLOW_WAYPOINTS: { subject: 'team', how: 'path' },
  TEAM_ATTACK_MOVE_FOLLOW_WAYPOINTS: { subject: 'team', how: 'path' },
  TEAM_FOLLOW_WAYPOINTS_EXACT: { subject: 'team', how: 'pathExact' },
  NAMED_STOP: { subject: 'named', how: 'stop' },
  TEAM_STOP: { subject: 'team', how: 'stop' },
  UNIT_TELEPORT_TO_WAYPOINT: { subject: 'named', how: 'teleport' },
  TEAM_TELEPORT_TO_WAYPOINT: { subject: 'team', how: 'teleport' },
};

const MAX_DEPTH = 32;

const lower = (text: unknown) => String(text ?? '').toLowerCase();

export const readPathWaypoints = (objects: readonly ObjectView[], links: readonly MapWaypointLink[]): PathWaypoint[] => {
  const waypoints = objects.filter(isWaypoint);
  const byId = new Map<number, number>();

  waypoints.forEach((waypoint, index) => {
    const id = getWaypointId(waypoint);

    if (id !== undefined && !byId.has(id)) {
      byId.set(id, index);
    }
  });

  const linked: number[][] = waypoints.map(() => []);

  for (const link of links) {
    const from = byId.get(link.from);
    const to = byId.get(link.to);

    if (from !== undefined && to !== undefined) {
      linked[from].push(to);
    }
  }
  return waypoints.map((waypoint, index) => ({
    x: waypoint.x,
    y: waypoint.y,
    labels: waypoint.properties
      .filter((entry) => /^waypointPathLabel[123]$/i.test(entry.key) && entry.value.value)
      .map((entry) => String(entry.value.value)),
    links: linked[index],
  }));
};

const listActive = (nodes: readonly ScriptTreeNode[], depth = 0): Extract<ScriptTreeNode, { kind: 'script' }>[] =>
  depth > MAX_DEPTH
    ? []
    : nodes.flatMap((node) => {
        if (!node.active || node.subroutine) {
          return [];
        }
        return node.kind === 'group' ? listActive(node.children as ScriptTreeNode[], depth + 1) : [node];
      });

const holdsAtStart = (script: Extract<ScriptTreeNode, { kind: 'script' }>): boolean =>
  !script.conditions.length || script.conditions.some((group) => group.every((call) => call.name === 'CONDITION_TRUE'));

const getMiddle = (points: readonly GroundPoint[]): GroundPoint | undefined =>
  points.length
    ? { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, y: points.reduce((sum, p) => sum + p.y, 0) / points.length }
    : undefined;

export const planScriptMoves = (
  scripts: readonly (readonly ScriptTreeNode[])[],
  objects: readonly ObjectView[],
  links: readonly MapWaypointLink[],
  living: ReadonlySet<number>,
  random: Random,
): ScriptMoves => {
  const orders = new Map<number, ScriptMove>();
  const unsupported = new Map<string, number>();
  const count = (name: string) => unsupported.set(name, (unsupported.get(name) ?? 0) + 1);
  const byName = new Map<string, number[]>();
  const byTeam = new Map<string, number[]>();

  for (const index of living) {
    const object = objects[index];

    if (!object) {
      continue;
    }
    const name = lower(getObjectName(object));
    const team = lower(splitOwner(getOwner(object)).team);

    if (name) {
      byName.set(name, [...(byName.get(name) ?? []), index]);
    }
    if (team) {
      byTeam.set(team, [...(byTeam.get(team) ?? []), index]);
    }
  }
  if (!byName.size && !byTeam.size) {
    return { orders, unsupported };
  }

  const waypointsByName = new Map<string, ObjectView>();

  for (const object of objects) {
    const name = isWaypoint(object) ? lower(getObjectName(object)) : '';

    if (name && !waypointsByName.has(name)) {
      waypointsByName.set(name, object);
    }
  }

  let pathWaypoints: PathWaypoint[] | undefined;
  const namesCritter = (parameters: readonly string[]) => parameters.some((each) => byName.has(lower(each)) || byTeam.has(lower(each)));
  for (const script of scripts.flatMap((tree) => listActive(tree))) {
    if (!holdsAtStart(script)) {
      if (script.actions.some((action) => namesCritter(action.parameters.map(String)))) {
        new Set(script.conditions.flat().map((call) => call.name).filter((name) => name !== 'CONDITION_TRUE')).forEach((name) =>
          count(l10n.t('condition {0}', name)),
        );
      }
      continue;
    }
    for (const action of script.actions) {
      const move = MOVE_ACTIONS[action.name];
      const parameters = action.parameters.map(String);

      if (!move) {
        if (namesCritter(parameters)) {
          count(action.name);
        }
        continue;
      }

      const subject = lower(parameters[0]);
      const members = (move.subject === 'named' ? byName : byTeam).get(subject) ?? [];

      if (!members.length) {
        continue;
      }
      if (move.how === 'stop') {
        members.forEach((index) => orders.set(index, { kind: 'stop' }));
        continue;
      }

      const positions = members.map((index) => ({ x: objects[index].x, y: objects[index].y }));
      const centre = getMiddle(positions)!;
      const offsetOf = (at: GroundPoint, isKept: boolean) => (isKept ? getTeamOffset(at, centre) : { x: 0, y: 0 });

      if (move.how === 'point' || move.how === 'teleport') {
        const waypoint = waypointsByName.get(lower(parameters[1]));

        if (!waypoint) {
          continue;
        }
        members.forEach((index, at) => {
          const offset = offsetOf(positions[at], move.subject === 'team');
          const to = { x: waypoint.x + offset.x, y: waypoint.y + offset.y };

          orders.set(index, move.how === 'teleport' ? { kind: 'teleport', to } : { kind: 'walk', goals: [to] });
        });
        continue;
      }

      pathWaypoints ??= readPathWaypoints(objects, links);

      const walk = walkWaypointPath(pathWaypoints, parameters[1] ?? '', centre, random);
      const isTeamShape = move.subject === 'team' && move.how === 'path' && Number(parameters[2]) !== 0 && parameters[2] !== undefined;

      if (!walk.length) {
        continue;
      }
      members.forEach((index, at) => {
        const offset = offsetOf(positions[at], isTeamShape);

        orders.set(index, { kind: 'walk', goals: walk.map((point) => ({ x: point.x + offset.x, y: point.y + offset.y })) });
      });
    }
  }
  return { orders, unsupported };
};
