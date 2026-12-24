import type { MapScriptCall } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';
import { readCallValues, type CallValues } from './testCalls';
import type { TestContext } from './testContext';
import { addUnit, listMembers, listPathPoints, moveUnits, readEntry, type TestTeam, type TestUnit } from './testWorld';

export type ActionNote = string | undefined;

type Action = (context: TestContext, values: CallValues) => ActionNote | void;

const toFrames = (seconds: number): number => Math.ceil(Math.fround(seconds) * Math.fround(0.005) * 1000);

const noUnit = (name: string) => l10n.t('no living unit named {0}', name);
const noTeam = (name: string) => l10n.t('no team named {0}', name);
const noWaypoint = (name: string) => l10n.t('no waypoint named {0}', name);
const full = () => l10n.t('the test already holds as many units as it can');

const withUnit = (context: TestContext, name: string, run: (unit: TestUnit) => ActionNote | void): ActionNote => {
  const unit = context.findUnit(name);

  return unit ? run(unit) || undefined : noUnit(name);
};

const withTeam = (context: TestContext, name: string, run: (members: TestUnit[], team: TestTeam) => ActionNote | void): ActionNote => {
  const team = context.findTeam(name);

  if (!team) {
    return noTeam(name);
  }

  const members = listMembers(context.world, team);

  return members.length ? run(members, team) || undefined : l10n.t('the team {0} has no living unit', team.name);
};

const spawn = (context: TestContext, unit: { name: string; template: string; team: string; at: readonly number[] }): ActionNote => {
  const team = context.findTeam(unit.team, true);

  if (!team) {
    return noTeam(unit.team);
  }

  const isNew = !listMembers(context.world, team).length;

  if (!addUnit(context.world, { name: unit.name.slice(unit.name.lastIndexOf('/') + 1), template: unit.template, team, x: unit.at[0], y: unit.at[1] })) {
    return full();
  }
  if (isNew) {
    context.noteCreated(team);
  }
  return undefined;
};

const spawnAtWaypoint = (context: TestContext, name: string, template: string, team: string, waypoint: string): ActionNote => {
  const at = context.world.waypoints.get(waypoint);

  return at ? spawn(context, { name, template, team, at: [at.x, at.y] }) : noWaypoint(waypoint);
};

const reinforce: Action = (context, values) => {
  const team = context.findTeam(values.text(0));
  const destination = context.world.waypoints.get(values.text(1));

  if (!team) {
    return noTeam(values.text(0));
  }
  if (!destination) {
    return noWaypoint(values.text(1));
  }

  const origin = context.world.waypoints.get(readEntry(team.entries, 'teamReinforcementOrigin')) ?? destination;
  const isNew = !listMembers(context.world, team).length;
  const created: TestUnit[] = [];

  for (let slot = 1; slot <= 7; slot++) {
    const template = readEntry(team.entries, `teamUnitType${slot}`);

    for (let count = Math.min(100, Number(readEntry(team.entries, `teamUnitMaxCount${slot}`)) || 0); template && count > 0; count--) {
      const unit = addUnit(context.world, { name: '', template, team, x: origin.x + (created.length % 5) * 20, y: origin.y - Math.floor(created.length / 5) * 20 });

      if (!unit) {
        return full();
      }
      created.push(unit);
    }
  }
  if (!created.length) {
    return l10n.t('the team {0} has no units in its list', team.name);
  }
  if (origin !== destination) {
    moveUnits(created, destination.x, destination.y);
  }
  if (isNew) {
    context.noteCreated(team);
  }
  return undefined;
};

const teleport = (context: TestContext, units: TestUnit[], waypoint: string): ActionNote => {
  const at = context.world.waypoints.get(waypoint);

  if (!at) {
    return noWaypoint(waypoint);
  }
  moveUnits(units, at.x, at.y);
  for (const unit of units) {
    [unit.x, unit.y] = unit.route[0];
    unit.route = [];
  }
  return undefined;
};

const goTo = (context: TestContext, units: TestUnit[], waypoint: string): ActionNote => {
  const at = context.world.waypoints.get(waypoint);

  if (!at) {
    return noWaypoint(waypoint);
  }
  moveUnits(units, at.x, at.y);
  return undefined;
};

const follow = (context: TestContext, units: TestUnit[], label: string): ActionNote => {
  const points = listPathPoints(context.world, label, [units[0].x, units[0].y], context.pick);

  if (!points.length) {
    return l10n.t('no waypoint path named {0}', label);
  }
  for (const unit of units) {
    unit.route = points.map(([x, y]) => [x, y]);
    unit.finishedPaths.add(label.toLowerCase());
  }
  return undefined;
};

const stop = (units: TestUnit[]): void => {
  for (const unit of units) {
    unit.route = [];
    unit.finishedPaths.clear();
  }
};

const moveToTeam = (context: TestContext, units: TestUnit[], team: TestTeam): void => {
  for (const unit of units) {
    unit.team = team.key;
    unit.owner = team.owner;
  }
  team.hadMember ||= units.length > 0;
};

const counterMath = (left: number, operator: number, right: number): number =>
  operator === 0 ? left + right : operator === 1 ? left - right : operator === 2 ? left * right : right ? Math.trunc(left / right) : left;

const between = (context: TestContext, from: number, to: number): number => from + context.pick(Math.max(1, to - from + 1));

const moveNamed: Action = (context, values) => withUnit(context, values.text(0), (unit) => goTo(context, [unit], values.text(1)));
const moveTeam: Action = (context, values) => withTeam(context, values.text(0), (members) => goTo(context, members, values.text(1)));
const followNamed: Action = (context, values) => withUnit(context, values.text(0), (unit) => follow(context, [unit], values.text(1)));
const followTeam: Action = (context, values) => withTeam(context, values.text(0), (members) => follow(context, members, values.text(1)));
const deleteTeam: Action = (context, values) => withTeam(context, values.text(0), (members) => context.remove(members));

const ORDERS: Readonly<Record<string, Action>> = {
  NO_OP: () => undefined,
  SET_FLAG: (context, values) => context.setFlag(values.text(0), !!values.int(1)),
  SET_COUNTER: (context, values) => context.setCounter(values.text(0), values.int(1)),
  INCREMENT_COUNTER: (context, values) => context.setCounter(values.text(1), context.readCounter(values.text(1)) + values.int(0)),
  DECREMENT_COUNTER: (context, values) => context.setCounter(values.text(1), context.readCounter(values.text(1)) - values.int(0)),
  SET_RANDOM_COUNTER: (context, values) => context.setCounter(values.text(0), between(context, values.int(1), values.int(2))),
  SET_COUNTER_TO_COUNTER: (context, values) => context.setCounter(values.text(0), context.readCounter(values.text(1))),
  COUNTER_MATH_COUNTER: (context, values) => context.setCounter(values.text(0), counterMath(context.readCounter(values.text(0)), values.int(1), context.readCounter(values.text(2)))),
  COUNTER_MATH_VALUE: (context, values) => context.setCounter(values.text(0), counterMath(context.readCounter(values.text(0)), values.int(1), values.int(2))),
  SET_TIMER: (context, values) => context.setTimer(values.text(0), values.int(1)),
  SET_MILLISECOND_TIMER: (context, values) => context.setTimer(values.text(0), toFrames(values.real(1))),
  SET_RANDOM_MSEC_TIMER: (context, values) => context.setTimer(values.text(0), toFrames(between(context, Math.trunc(values.real(1)), Math.trunc(values.real(2))))),
  STOP_TIMER: (context, values) => context.pauseTimer(values.text(0), true),
  RESTART_TIMER: (context, values) => context.pauseTimer(values.text(0), false),
  ENABLE_SCRIPT: (context, values) => (context.enable(values.text(0), true) ? undefined : l10n.t('no script or folder named {0}', values.text(0))),
  DISABLE_SCRIPT: (context, values) => (context.enable(values.text(0), false) ? undefined : l10n.t('no script or folder named {0}', values.text(0))),
  CALL_SUBROUTINE: (context, values) => context.call(values.text(0)),
  CREATE_NAMED_ON_TEAM_AT_WAYPOINT: (context, values) => spawnAtWaypoint(context, values.text(0), values.text(1), values.text(2), values.text(3)),
  CREATE_UNNAMED_ON_TEAM_AT_WAYPOINT: (context, values) => spawnAtWaypoint(context, '', values.text(0), values.text(1), values.text(2)),
  CREATE_OBJECT: (context, values) => {
    const at = values.position(2);

    return at ? spawn(context, { name: '', template: values.text(0), team: values.text(1), at }) : l10n.t('no position');
  },
  UNIT_SPAWN_NAMED_LOCATION_ORIENTATION: (context, values) => {
    const at = values.position(3);

    return at ? spawn(context, { name: values.text(0), template: values.text(1), team: values.text(2), at }) : l10n.t('no position');
  },
  CREATE_REINFORCEMENT_TEAM: reinforce,
  TEAM_DELETE: deleteTeam,
  TEAM_DELETE_LIVING: deleteTeam,
  NAMED_DELETE: (context, values) => withUnit(context, values.text(0), (unit) => context.remove([unit])),
  TEAM_KILL: (context, values) => withTeam(context, values.text(0), (members) => members.forEach((unit) => context.kill(unit))),
  NAMED_KILL: (context, values) => withUnit(context, values.text(0), (unit) => context.kill(unit)),
  PLAYER_KILL: (context, values) => {
    const player = context.findPlayer(values.text(0));

    context.world.units.filter((unit) => unit.isAlive && unit.owner === player).forEach((unit) => context.kill(unit));
  },
  TEAM_MERGE_INTO_TEAM: (context, values) =>
    withTeam(context, values.text(0), (members) => {
      const into = context.findTeam(values.text(1), true);

      return into ? moveToTeam(context, members, into) : noTeam(values.text(1));
    }),
  UNIT_SET_TEAM: (context, values) =>
    withUnit(context, values.text(0), (unit) => {
      const into = context.findTeam(values.text(1), true);

      return into ? moveToTeam(context, [unit], into) : noTeam(values.text(1));
    }),
  TEAM_TRANSFER_TO_PLAYER: (context, values) =>
    withTeam(context, values.text(0), (members) => {
      const player = context.findPlayer(values.text(1));

      members.forEach((unit) => (unit.owner = player));
    }),
  NAMED_TRANSFER_OWNERSHIP_PLAYER: (context, values) => withUnit(context, values.text(0), (unit) => void (unit.owner = context.findPlayer(values.text(1)))),
  TEAM_TELEPORT_TO_WAYPOINT: (context, values) => withTeam(context, values.text(0), (members) => teleport(context, members, values.text(1))),
  UNIT_TELEPORT_TO_WAYPOINT: (context, values) => withUnit(context, values.text(0), (unit) => teleport(context, [unit], values.text(1))),
  MOVE_NAMED_UNIT_TO: moveNamed,
  ATTACK_MOVE_NAMED_UNIT_TO: moveNamed,
  MOVE_TEAM_TO: moveTeam,
  ATTACK_MOVE_TEAM_TO: moveTeam,
  ATTACK_MOVE_TEAM_TO_NAMED_OBJECT: (context, values) =>
    withTeam(context, values.text(0), (members) => {
      const target = context.findUnit(values.text(1));

      return target ? moveUnits(members, target.x, target.y) : noUnit(values.text(1));
    }),
  NAMED_FOLLOW_WAYPOINTS: followNamed,
  NAMED_FOLLOW_WAYPOINTS_EXACT: followNamed,
  NAMED_ATTACK_FOLLOW_WAYPOINTS: followNamed,
  TEAM_FOLLOW_WAYPOINTS: followTeam,
  TEAM_FOLLOW_WAYPOINTS_EXACT: followTeam,
  TEAM_ATTACK_MOVE_FOLLOW_WAYPOINTS: followTeam,
  NAMED_STOP: (context, values) => withUnit(context, values.text(0), (unit) => stop([unit])),
  TEAM_STOP: (context, values) => withTeam(context, values.text(0), stop),
};

const playSound = (place: number): Action => (context, values) => context.show({ kind: 'sound', name: values.text(place) });
const showMessage = (place: number): Action => (context, values) => context.show({ kind: 'message', label: values.text(place) });
const setObjective = (state: 'shown' | 'hidden' | 'done'): Action => (context, values) => context.show({ kind: 'objective', objective: values.int(0), state });
const endMission = (outcome: 'victory' | 'defeat'): Action => (context) => context.show({ kind: 'outcome', outcome });

const lookAtWaypoint: Action = (context, values) => {
  const at = context.world.waypoints.get(values.text(0));

  return at ? context.show({ kind: 'camera', x: at.x, y: at.y }) : noWaypoint(values.text(0));
};

const lookAtUnit: Action = (context, values) => withUnit(context, values.text(0), (unit) => context.show({ kind: 'camera', x: unit.x, y: unit.y }));

const PRESENTATIONS: Readonly<Record<string, Action>> = {
  DISPLAY_NOTIFICATION_BOX: showMessage(1),
  DISPLAY_NOTIFICATION_BOX_WITH_OBJECT_TYPE_IMAGE_OVERRIDE: showMessage(1),
  SHOW_MILITARY_CAPTION: showMessage(0),
  DISPLAY_TEXT: showMessage(0),
  PLAY_SOUND_EFFECT: playSound(0),
  PLAY_SOUND_EFFECT_AT: playSound(0),
  PLAY_SOUND_EFFECT_AT_TEAM: playSound(0),
  SOUND_PLAY_NAMED: playSound(0),
  SPEECH_PLAY: playSound(0),
  MUSIC_SET_TRACK: playSound(0),
  MUSIC_SCRIPT_SET_TRACK: playSound(0),
  MUSIC_PLAY_TRACK_FINITE_TIMES: playSound(0),
  MUSIC_PLAY_TRACK_FINITE_TIMES_AND_NOTIFY: playSound(0),
  MUSIC_SCRIPT_PLAY_TRACK_FINITE_TIMES_AND_NOTIFY: playSound(0),
  MUSIC_SCRIPT_PUSH_TRACK_FINITE_TIMES_AND_NOTIFY: playSound(0),
  SHOW_MISSION_OBJECTIVE: setObjective('shown'),
  HIDE_MISSION_OBJECTIVE: setObjective('hidden'),
  MARK_MISSION_OBJECTIVE_COMPLETED: setObjective('done'),
  MOVE_CAMERA_TO: lookAtWaypoint,
  SETUP_CAMERA: lookAtWaypoint,
  RESET_CAMERA: lookAtWaypoint,
  CAMERA_MOD_LOOK_TOWARD: lookAtWaypoint,
  CAMERA_LOOK_TOWARD_WAYPOINT: lookAtWaypoint,
  CAMERA_LOOK_TOWARD_OBJECT: lookAtUnit,
  CAMERA_FOLLOW_NAMED: lookAtUnit,
  VICTORY: endMission('victory'),
  QUICKVICTORY: endMission('victory'),
  VICTORY_SCREEN: endMission('victory'),
  DEFEAT: endMission('defeat'),
  NAMED_SET_HEALTH: (context, values) => withUnit(context, values.text(0), (unit) => void (unit.health = values.int(1))),
  TEAM_SET_HEALTH: (context, values) => withTeam(context, values.text(0), (members) => members.forEach((unit) => (unit.health = values.real(1)))),
};

const ACTIONS: Readonly<Record<string, Action>> = { ...ORDERS, ...PRESENTATIONS };

const NOTED = /HUNT$|ATTITUDE|^ALLOW_DISALLOW|^BUILD_|BUILD_(STRUCTURE|UPGRADE)|SCIENCE|UPGRADE|ATTACK_PRIORITY|GARRISON|EXIT_ALL_BUILDINGS|COUNTDOWN|^DISPLAY_COUNTER|FLASH|OBJECTIVES_SCREEN|^CAMERA_|_CAMERA|MOVIE|MUSIC|AUDIO_|_SOUNDS$/;

export const isNotedAction = (name: string): boolean => !Object.hasOwn(ACTIONS, name) && NOTED.test(name);

export const isSimulatedAction = (name: string): boolean => Object.hasOwn(ACTIONS, name);

export const runAction = (context: TestContext, call: MapScriptCall): ActionNote => ACTIONS[call.name]?.(context, readCallValues(call)) || undefined;
