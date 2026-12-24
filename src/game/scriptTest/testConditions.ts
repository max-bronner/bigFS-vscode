import type { MapScriptCall } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';
import { compareScriptValues, readCallValues, type CallValues } from './testCalls';
import type { TestContext } from './testContext';
import { isInArea, listMembers, type TestUnit } from './testWorld';

export interface TestAnswer {
  holds: boolean;
  detail?: string;
}

type Condition = (context: TestContext, values: CallValues) => TestAnswer;

const answer = (holds: boolean, detail?: string): TestAnswer => (detail === undefined ? { holds } : { holds, detail });

const countUnits = (count: number): string => (count === 1 ? l10n.t('1 unit') : l10n.t('{0} units', count));

const seconds = (frames: number): string => (Math.max(0, frames) / 5).toFixed(1);

const onUnit = (test: (context: TestContext, unit: TestUnit, values: CallValues) => boolean): Condition => (context, values) => {
  const unit = context.findUnit(values.text(0));

  return unit ? answer(test(context, unit, values)) : answer(false, l10n.t('no living unit named {0}', values.text(0)));
};

const teamInArea = (test: (inside: number, members: number) => boolean): Condition => (context, values) => {
  const team = context.findTeam(values.text(0));
  const members = team ? listMembers(context.world, team) : [];
  const inside = members.filter((unit) => isInArea(context.world, unit, values.text(1))).length;

  return context.world.areas.has(values.text(1))
    ? answer(test(inside, members.length), l10n.t('{0} of {1} inside', inside, members.length))
    : answer(false, l10n.t('no area named {0}', values.text(1)));
};

const teamCrossed = (side: 'entered' | 'exited', isEveryOne: boolean): Condition => (context, values) => {
  const team = context.findTeam(values.text(0));
  const members = team ? listMembers(context.world, team) : [];
  const area = values.text(1);
  const crossed = members.filter((unit) => context.hasCrossed(side, area, unit));
  const isLeftBehind = members.some((unit) => !context.hasCrossed(side, area, unit) && isInArea(context.world, unit, area) === (side === 'exited'));

  return answer(crossed.length > 0 && (!isEveryOne || !isLeftBehind));
};

const playerUnits = (context: TestContext, player: string): TestUnit[] => {
  const name = context.findPlayer(player);

  return context.world.units.filter((unit) => unit.isAlive && unit.owner === name);
};

const unitTypeInArea: Condition = (context, values) => {
  const found = playerUnits(context, values.text(0)).filter((unit) => unit.template === values.text(3) && isInArea(context.world, unit, values.text(4))).length;

  return answer(compareScriptValues(found, values.int(1), values.int(2)), countUnits(found));
};

const counter = (context: TestContext, name: string): number => context.readCounter(name);

const SIGHT = 300;
const SOUND_FRAMES = 15;

const listTeam = (context: TestContext, name: string): TestUnit[] => {
  const team = context.findTeam(name);

  return team ? listMembers(context.world, team) : [];
};

const attacked = (context: TestContext, units: TestUnit[], player: string): TestAnswer => {
  const by = context.findPlayer(player);

  return answer(units.some((unit) => unit.attackedBy.has(by)), l10n.t('as you mark it on a unit'));
};

const discovered = (context: TestContext, units: TestUnit[], player: string): TestAnswer => {
  const by = context.findPlayer(player);
  const near = (unit: TestUnit) =>
    context.world.units.some((other) => other.isAlive && other.owner === by && Math.hypot(other.x - unit.x, other.y - unit.y) <= SIGHT);

  return answer(units.some((unit) => unit.seenBy.has(by) || near(unit)), l10n.t('by distance or as you mark it on a unit'));
};

const finished: Condition = (context, values) => {
  const since = context.framesSincePlayed(values.text(0));

  return answer(since !== undefined && since >= SOUND_FRAMES, since === undefined ? l10n.t('not played') : l10n.t('taken to last 3 s'));
};

const healthOf = (units: TestUnit[]): number | undefined => (units.length ? units.reduce((sum, unit) => sum + unit.health, 0) / units.length : undefined);

const compareHealth = (units: TestUnit[], values: CallValues): TestAnswer => {
  const health = healthOf(units);

  return health === undefined
    ? answer(false, l10n.t('no living unit'))
    : answer(compareScriptValues(health, values.int(1), values.int(2)), l10n.t('health {0} percent', Math.round(health)));
};

const CONDITIONS: Readonly<Record<string, Condition>> = {
  UNIT_HEALTH: (context, values) => {
    const unit = context.findUnit(values.text(0));

    return compareHealth(unit ? [unit] : [], values);
  },
  EVAL_TEAM_HEALTH: (context, values) => compareHealth(listTeam(context, values.text(0)), values),
  NAMED_ATTACKED_BY_PLAYER: (context, values) => {
    const unit = context.findUnit(values.text(0));

    return attacked(context, unit ? [unit] : [], values.text(1));
  },
  TEAM_ATTACKED_BY_PLAYER: (context, values) => attacked(context, listTeam(context, values.text(0)), values.text(1)),
  SKIRMISH_PLAYER_HAS_BEEN_ATTACKED_BY_PLAYER: (context, values) => attacked(context, playerUnits(context, values.text(0)), values.text(1)),
  NAMED_DISCOVERED: (context, values) => {
    const unit = context.findUnit(values.text(0));

    return discovered(context, unit ? [unit] : [], values.text(1));
  },
  TEAM_DISCOVERED: (context, values) => discovered(context, listTeam(context, values.text(0)), values.text(1)),
  HAS_FINISHED_AUDIO: finished,
  HAS_FINISHED_SPEECH: finished,
  CONDITION_TRUE: () => answer(true),
  CONDITION_FALSE: () => answer(false),
  FLAG: (context, values) => {
    const value = context.readFlag(values.text(0));

    return answer(value === !!values.int(1), value ? l10n.t('the flag is true') : l10n.t('the flag is false'));
  },
  COUNTER: (context, values) => {
    const value = counter(context, values.text(0));

    return answer(compareScriptValues(value, values.int(1), values.int(2)), l10n.t('the counter is {0}', value));
  },
  COUNTER_COUNTER: (context, values) => {
    const left = counter(context, values.text(0));
    const right = counter(context, values.text(2));

    return answer(compareScriptValues(left, values.int(1), right), l10n.t('the counters are {0} and {1}', left, right));
  },
  COUNTER_SECONDS: (context, values) => {
    const value = counter(context, values.text(0));

    return answer(compareScriptValues(value, values.int(1), Math.ceil(values.real(2) * 5)), l10n.t('{0} s', seconds(value)));
  },
  TIMER_EXPIRED: (context, values) => {
    const timer = context.readTimer(values.text(0));

    if (!timer?.isCounting) {
      return answer(false, l10n.t('the timer is not running'));
    }
    return answer(timer.value < 1, timer.value < 1 ? l10n.t('the timer has run out') : l10n.t('{0} s left', seconds(timer.value)));
  },
  NAMED_DESTROYED: (context, values) => {
    const unit = context.findUnit(values.text(0));
    const existed = context.hasExisted(values.text(0));

    return answer(!unit && existed, unit ? l10n.t('alive') : existed ? l10n.t('destroyed') : l10n.t('never existed'));
  },
  NAMED_NOT_DESTROYED: onUnit(() => true),
  NAMED_CREATED: onUnit(() => true),
  NAMED_INSIDE_AREA: onUnit((context, unit, values) => isInArea(context.world, unit, values.text(1))),
  NAMED_OUTSIDE_AREA: onUnit((context, unit, values) => context.world.areas.has(values.text(1)) && !isInArea(context.world, unit, values.text(1))),
  NAMED_ENTERED_AREA: onUnit((context, unit, values) => context.hasCrossed('entered', values.text(1), unit)),
  NAMED_EXITED_AREA: onUnit((context, unit, values) => context.hasCrossed('exited', values.text(1), unit)),
  NAMED_OWNED_BY_PLAYER: onUnit((context, unit, values) => unit.owner === context.findPlayer(values.text(1))),
  TEAM_HAS_UNITS: (context, values) => {
    const team = context.findTeam(values.text(0));
    const alive = team ? listMembers(context.world, team).length : 0;

    return answer(alive > 0, countUnits(alive));
  },
  TEAM_DESTROYED: (context, values) => {
    const team = context.findTeam(values.text(0));
    const alive = team ? listMembers(context.world, team).length : 0;

    return answer(!!team?.hadMember && !alive, team?.hadMember ? countUnits(alive) : l10n.t('the team never had a unit'));
  },
  TEAM_CREATED: (context, values) => answer(!!context.findTeam(values.text(0))?.hadMember),
  TEAM_INSIDE_AREA_PARTIALLY: teamInArea((inside) => inside > 0),
  TEAM_INSIDE_AREA_ENTIRELY: teamInArea((inside, members) => members > 0 && inside === members),
  TEAM_OUTSIDE_AREA_ENTIRELY: teamInArea((inside, members) => members > 0 && inside === 0),
  TEAM_ENTERED_AREA_PARTIALLY: teamCrossed('entered', false),
  TEAM_ENTERED_AREA_ENTIRELY: teamCrossed('entered', true),
  TEAM_EXITED_AREA_PARTIALLY: teamCrossed('exited', false),
  TEAM_EXITED_AREA_ENTIRELY: teamCrossed('exited', true),
  TEAM_REACHED_WAYPOINTS_END: (context, values) => {
    const team = context.findTeam(values.text(0));
    const path = values.text(1).toLowerCase();

    return answer(!!team && listMembers(context.world, team).some((unit) => unit.finishedPaths.has(path) && !unit.route.length));
  },
  SKIRMISH_PLAYER_HAS_UNITS_IN_AREA: (context, values) => {
    const found = playerUnits(context, values.text(0)).filter((unit) => isInArea(context.world, unit, values.text(1))).length;

    return answer(found > 0, countUnits(found));
  },
  SKIRMISH_PLAYER_IS_OUTSIDE_AREA: (context, values) => {
    const units = playerUnits(context, values.text(0));

    return answer(units.length > 0 && !units.some((unit) => isInArea(context.world, unit, values.text(1))));
  },
  PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA: unitTypeInArea,
  PLAYER_HAS_COMPARISON_UNIT_TYPE_IN_TRIGGER_AREA_COMPLETELY_BUILT: unitTypeInArea,
  PLAYER_HAS_OBJECT_COMPARISON: (context, values) => {
    const found = playerUnits(context, values.text(0)).filter((unit) => unit.template === values.text(3)).length;

    return answer(compareScriptValues(found, values.int(1), values.int(2)), countUnits(found));
  },
  PLAYER_ALL_DESTROYED: (context, values) => {
    const player = context.findPlayer(values.text(0));
    const alive = playerUnits(context, player).length;

    return answer(!alive && context.world.units.some((unit) => unit.owner === player), countUnits(alive));
  },
};

export const isSimulatedCondition = (name: string): boolean => Object.hasOwn(CONDITIONS, name);

export const answerCondition = (context: TestContext, call: MapScriptCall): TestAnswer | undefined =>
  isSimulatedCondition(call.name) ? CONDITIONS[call.name](context, readCallValues(call)) : undefined;
