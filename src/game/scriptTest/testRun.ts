import type { MapScriptCall, MapScriptNode } from '../../formats/map/mapFile';
import { l10n } from '../../core/l10n';
import { walkScripts, toPathKey } from '../mapScripts/scriptNodes';
import { getValueKind } from '../mapScripts/scriptValues';
import { toBareName } from '../mapScripts/scriptUses';
import { isNotedAction, isSimulatedAction, runAction } from './testActions';
import { readCallValues } from './testCalls';
import type { TestContext } from './testContext';
import { answerCondition, isSimulatedCondition } from './testConditions';
import type { TestEffect, TestPresentation } from './testEffects';
import { toSignature, type TestOverrides, type TestScriptId, type TestSwitch } from './testOverrides';
import { createTestWorld, findTeam, findUnit, isDefaultTeam, isInArea, listMembers, moveUnits, readEntry, stepUnits, toTeamKey, type TestSource, type TestTeam, type TestUnit, type TestWorld } from './testWorld';

export const FRAME_RATE = 5;

export type TestDifficulty = 'easy' | 'normal' | 'hard';

export interface TestOptions {
  difficulty: TestDifficulty;
  player: number;
  seed?: number;
}

export interface TestScripts {
  lists: readonly (readonly MapScriptNode[])[];
  source: TestSource;
}

export interface TestConditionState {
  group: number;
  index: number;
  isSimulated: boolean;
  real?: boolean;
  detail?: string;
  switch: TestSwitch;
  isShared: boolean;
  holds: boolean;
  isForced: boolean;
}

export interface TestActionState {
  part: 'action' | 'else';
  index: number;
  status: 'done' | 'noted' | 'skipped' | 'failed';
  note?: string;
  effect?: TestEffect;
}

export type TestCause = 'check' | 'call' | 'team' | 'runNow';

export type TestRecord =
  | {
      kind: 'script';
      frame: number;
      key: string;
      name: string;
      cause: TestCause;
      part: 'action' | 'else';
      conditions: TestConditionState[];
      actions: TestActionState[];
    }
  | { kind: 'note'; frame: number; text: string; key?: string };

export type TestOffReason = { kind: 'start' } | { kind: 'ran' } | { kind: 'action'; by: string };

export interface TestScriptStatus {
  isOn: boolean;
  off?: TestOffReason;
  runs: number;
  lastRun?: number;
}

export interface TestExplanation extends TestScriptStatus {
  groups: { name: string; isOn: boolean; isSubroutine: boolean }[];
  isForDifficulty: boolean;
  isSubroutine: boolean;
  conditions: TestConditionState[];
  holds: boolean;
}

export interface TestVariable {
  kind: 'flag' | 'counter' | 'timer';
  key: string;
  name: string;
  owner: string;
  value: number;
  isCounting: boolean;
}

export interface TestRun {
  readonly world: TestWorld;
  getFrame(): number;
  step(): void;
  stepToScript(frames?: number): boolean;
  takeRecords(): TestRecord[];
  getStatus(key: string): TestScriptStatus | undefined;
  listConditions(key: string): TestConditionState[];
  explain(key: string): TestExplanation | undefined;
  runNow(key: string): void;
  listVariables(): TestVariable[];
  setVariable(kind: TestVariable['kind'], key: string, value: number): void;
  killUnit(id: number): void;
  setHealth(id: number, health: number): void;
  mark(id: number, how: 'attacked' | 'seen', player: string): void;
  getPresentation(): TestPresentation;
  moveUnit(id: number, x: number, y: number): void;
}

interface Script {
  node: Extract<MapScriptNode, { kind: 'script' }>;
  key: string;
  slot: number;
  groups: Group[];
}

interface Group {
  node: Extract<MapScriptNode, { kind: 'group' }>;
  key: string;
  slot: number;
}

interface Timer {
  value: number;
  isCounting: boolean;
  isTimer: boolean;
}

const MAX_DEPTH = 16;
const MAX_CALLS = 2000;

const NEXT_SCRIPT_FRAMES = FRAME_RATE * 600;

const CROSSING = /_(ENTERED|EXITED)_AREA/;

const createRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;

    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

export const isFullySimulated = (node: Extract<MapScriptNode, { kind: 'script' }>): boolean =>
  !node.sequence?.runSequentially &&
  node.conditions.every((group) => group.every((call) => call.enabled === false || isSimulatedCondition(call.name))) &&
  [...node.actions, ...node.actionsFalse].every((call) => call.enabled === false || isSimulatedAction(call.name));

export const createTestRun = (scripts: TestScripts, options: TestOptions, overrides: TestOverrides): TestRun => {
  const world = createTestWorld(scripts.source);
  const random = createRandom(options.seed ?? 1);
  const pick = (count: number) => Math.floor(random() * count);
  const all = new Map<string, Script>();
  const groups = new Map<string, Group>();
  const order: { scripts: Script[]; groups: Group[] }[] = scripts.lists.map(() => ({ scripts: [], groups: [] }));
  const children = new Map<string, { scripts: Script[]; groups: Group[] }>();
  const off = new Map<string, TestOffReason>();
  const runs = new Map<string, { runs: number; lastRun: number }>();
  const due = new Map<string, number>();
  const flags = new Map<string, boolean>();
  const counters = new Map<string, Timer>();
  const records: TestRecord[] = [];
  const watched = new Set<string>();
  const presentation: TestPresentation = { objectives: new Map() };
  const played = new Map<string, number>();
  let effect: TestEffect | undefined;
  let inside = new Map<string, Set<number>>();
  let before = new Map<string, Set<number>>();
  let frame = 0;
  let calls = 0;
  let depth = 0;
  let ranCount = 0;
  let current: { slot: number; name: string; team?: TestTeam } = { slot: 0, name: '' };
  let created: TestTeam[] = [];
  const emptied = new Set<string>();
  const idle = new Set<string>();

  const note = (text: string, key?: string) => records.push({ kind: 'note', frame, text, ...(key === undefined ? {} : { key }) });
  const getSide = () => world.players[current.slot] ?? '';

  const qualify = (raw: string, side = getSide()): string => (raw.includes('/') ? raw : `${side}/${raw}`);

  const findPlayer = (raw: string): string => {
    const side = getSide();

    if (raw === '<This Player>') {
      return side;
    }
    if (raw === '<Local Player>') {
      return world.players[options.player] ?? '';
    }
    if (raw.startsWith("<This Player's Enemy")) {
      return world.relations.get(side)?.enemies[0] ?? '';
    }
    return raw;
  };

  const getCounter = (name: string, isTimer = false): Timer => {
    const key = qualify(name);
    let counter = counters.get(key);

    if (!counter) {
      counter = { value: 0, isCounting: false, isTimer };
      counters.set(key, counter);
    }
    return counter;
  };

  const context: TestContext = {
    world,
    findTeam(raw, isAdding) {
      if (raw === '<This Team>') {
        return current.team;
      }

      const found = findTeam(world, raw, getSide());

      if (found || !isAdding || !raw) {
        return found;
      }

      const [owner, name] = raw.includes('/') ? [raw.slice(0, raw.indexOf('/')), raw.slice(raw.indexOf('/') + 1)] : [getSide(), raw];
      const team: TestTeam = { key: toTeamKey(owner, name), owner, name, entries: [], hadMember: false };

      world.teams.set(team.key, team);
      return team;
    },
    findUnit: (raw) => findUnit(world, raw),
    findPlayer,
    hasExisted: (unit) => world.everNamed.has(toBareName(unit)),
    hasCrossed(side, area, unit) {
      const now = !!inside.get(area)?.has(unit.id);
      const then = !!before.get(area)?.has(unit.id);

      return side === 'entered' ? now && !then : then && !now;
    },
    readFlag: (name) => flags.get(qualify(name)) ?? false,
    setFlag: (name, value) => void flags.set(qualify(name), value),
    readCounter: (name) => counters.get(qualify(name))?.value ?? 0,
    setCounter(name, value) {
      getCounter(name).value = value | 0;
    },
    readTimer: (name) => counters.get(qualify(name)),
    setTimer(name, frames) {
      Object.assign(getCounter(name, true), { value: frames, isCounting: true, isTimer: true });
    },
    pauseTimer(name, isPaused) {
      const timer = counters.get(qualify(name));

      if (timer) {
        timer.isCounting = !isPaused && timer.value > 0;
      }
    },
    enable(name, isOn) {
      const [side, bare] = qualify(name).split(/\/(.*)/s);
      let isFound = false;

      for (const entry of [...all.values(), ...groups.values()]) {
        if (entry.node.name === bare && world.players[entry.slot] === side) {
          isFound = true;
          if (isOn) {
            off.delete(entry.key);
          } else {
            off.set(entry.key, { kind: 'action', by: current.name });
          }
        }
      }
      return isFound;
    },
    call: (name) => callByName(name, 'call'),
    noteCreated: (team) => void created.push(team),
    kill(unit) {
      unit.isAlive = false;
      unit.route = [];
    },
    remove(units) {
      const gone = new Set(units);

      for (const unit of gone) {
        unit.isAlive = false;
        unit.route = [];
      }
    },
    show(shown) {
      effect = shown;
      if (shown.kind === 'sound') {
        played.set(shown.name, frame);
      } else if (shown.kind === 'objective') {
        presentation.objectives.set(shown.objective, shown.state);
      } else if (shown.kind === 'camera') {
        presentation.camera = { x: shown.x, y: shown.y };
      } else if (shown.kind === 'outcome') {
        presentation.outcome ??= shown.outcome;
      }
    },
    framesSincePlayed(name) {
      const at = played.get(name);

      return at === undefined ? undefined : frame - at;
    },
    pick,
  };

  const asScript = <T>(script: { slot: number; name: string; team?: TestTeam }, what: () => T): T => {
    const caller = current;

    current = { team: caller.team, ...script };
    try {
      return what();
    } finally {
      current = caller;
    }
  };

  const idOf = (script: Script): TestScriptId => ({ slot: script.slot, name: script.node.name });

  const readCondition = (script: Script, call: MapScriptCall, group: number, index: number): TestConditionState => {
    const isSimulated = isSimulatedCondition(call.name);
    const answer = asScript({ slot: script.slot, name: script.node.name }, () => answerCondition(context, call));
    const signature = toSignature(call);
    const value = overrides.get(idOf(script), signature, isSimulated);
    const isDisabled = call.enabled === false;

    return {
      group,
      index,
      isSimulated,
      ...(answer ? { real: answer.holds, ...(answer.detail === undefined ? {} : { detail: answer.detail }) } : {}),
      switch: value,
      isShared: overrides.isShared(idOf(script), signature),
      holds: isDisabled || (value === 'auto' ? !!answer?.holds : value === 'true'),
      isForced: !isDisabled && (isSimulated ? value !== 'auto' : value === 'true'),
    };
  };

  const listStates = (script: Script): TestConditionState[] =>
    script.node.conditions.flatMap((and, group) => and.map((call, index) => readCondition(script, call, group, index)));

  const findHolding = (script: Script): TestConditionState[] | undefined => {
    for (const [group, and] of script.node.conditions.entries()) {
      const states: TestConditionState[] = [];

      for (const [index, call] of and.entries()) {
        const state = readCondition(script, call, group, index);

        if (!state.holds) {
          break;
        }
        states.push(state);
      }
      if (and.length && states.length === and.length) {
        return states;
      }
    }
    return undefined;
  };

  const runActions = (script: Script, part: 'action' | 'else', conditions: TestConditionState[], cause: TestCause) => {
    const list = part === 'action' ? script.node.actions : script.node.actionsFalse;
    const status = runs.get(script.key);
    const actions: TestActionState[] = [];

    records.push({ kind: 'script', frame, key: script.key, name: script.node.name, cause, part, conditions, actions });
    runs.set(script.key, { runs: (status?.runs ?? 0) + 1, lastRun: frame });
    ranCount++;
    if (script.node.oneShot && cause !== 'runNow') {
      off.set(script.key, { kind: 'ran' });
    }
    asScript({ slot: script.slot, name: script.node.name }, () => {
      list.forEach((call, index) => {
        if (call.enabled === false) {
          return;
        }
        if (!isSimulatedAction(call.name)) {
          actions.push({ part, index, status: isNotedAction(call.name) ? 'noted' : 'skipped' });
          return;
        }

        const state: TestActionState = { part, index, status: 'done' };

        actions.push(state);
        effect = undefined;

        const problem = runAction(context, call);

        if (problem) {
          Object.assign(state, { status: 'failed', note: problem });
        } else if (effect && call.name !== 'CALL_SUBROUTINE') {
          state.effect = effect;
        }
      });
    });
  };

  const check = (script: Script, cause: TestCause) => {
    const { node } = script;

    if (off.has(script.key) || !node.difficulties.includes(options.difficulty)) {
      return;
    }
    if (node.delaySeconds && cause === 'check') {
      const next = due.get(script.key) ?? pick(11);

      if (frame < next) {
        due.set(script.key, next);
        return;
      }
      due.set(script.key, frame + Math.max(1, Math.round(node.delaySeconds * FRAME_RATE)));
    }

    const holding = findHolding(script);

    if (holding) {
      runActions(script, 'action', holding, cause);
    } else if (node.actionsFalse.length) {
      runActions(script, 'else', listStates(script), cause);
    }
  };

  const callByName = (raw: string, cause: TestCause): string | undefined => {
    const [side, name] = qualify(raw).split(/\/(.*)/s);
    const group = [...groups.values()].find((entry) => entry.node.name === name && world.players[entry.slot] === side);
    const script = [...all.values()].find((entry) => entry.node.name === name && world.players[entry.slot] === side);

    if (!group && !script) {
      return l10n.t('no script or folder named {0}', raw);
    }
    if (depth >= MAX_DEPTH || calls >= MAX_CALLS) {
      return l10n.t('not run: scripts call each other without end');
    }
    if (group ? !group.node.subroutine : !script!.node.subroutine) {
      return l10n.t('{0} does not run when called: it is not set to run only when called', name);
    }
    if (off.has(group ? group.key : script!.key)) {
      return l10n.t('{0} is off', name);
    }
    calls++;
    depth++;
    try {
      if (group) {
        children.get(group.key)!.scripts.filter((entry) => !entry.node.subroutine).forEach((entry) => check(entry, cause));
      } else {
        check(script!, cause);
      }
    } finally {
      depth--;
    }
    return undefined;
  };

  const walkGroup = (group: Group) => {
    if (off.has(group.key) || group.node.subroutine) {
      return;
    }

    const inner = children.get(group.key)!;

    inner.scripts.filter((script) => !script.node.subroutine).forEach((script) => check(script, 'check'));
    inner.groups.forEach(walkGroup);
  };

  const runHook = (team: TestTeam, key: string) => {
    const name = readEntry(team.entries, key);

    if (!name || name === '<none>') {
      return;
    }

    const slot = Math.max(0, world.players.indexOf(team.owner));
    const problem = asScript({ slot, name, team }, () => callByName(name, 'team'));

    if (problem) {
      note(l10n.t('Team {0}: {1}', team.name, problem));
    }
  };

  const hooked = [...world.teams.values()].flatMap((team) => {
    const generic = Array.from({ length: 32 }, (_, at) => `teamGenericScriptHook${at}`).filter((key) => readEntry(team.entries, key));
    const isHooked = generic.length > 0 || !!readEntry(team.entries, 'teamOnDestroyedScript') || !!readEntry(team.entries, 'teamOnIdleScript');

    return isHooked ? [{ team, generic }] : [];
  });
  const mourning = new Set([...world.teams.values()].filter((team) => readEntry(team.entries, 'teamOnUnitDestroyedScript')).map((team) => team.key));

  const runTeamScripts = () => {
    const fresh = created;

    created = [];
    fresh.forEach((team) => runHook(team, 'teamOnCreateScript'));
    for (const { team, generic } of hooked) {
      if (!team.hadMember) {
        continue;
      }

      const members = listMembers(world, team);

      if (!members.length) {
        if (!emptied.has(team.key)) {
          emptied.add(team.key);
          runHook(team, 'teamOnDestroyedScript');
        }
        continue;
      }
      emptied.delete(team.key);
      if (!members.every((unit) => !unit.route.length)) {
        idle.delete(team.key);
      } else if (!idle.has(team.key)) {
        idle.add(team.key);
        runHook(team, 'teamOnIdleScript');
      }
      generic.forEach((key) => runHook(team, key));
    }
  };

  const noteDeaths = (alive: Set<TestUnit>) => {
    for (const unit of alive) {
      if (!unit.isAlive) {
        const team = world.teams.get(unit.team);

        if (team) {
          runHook(team, 'teamOnUnitDestroyedScript');
        }
      }
    }
  };

  const watch = () => {
    before = inside;
    inside = new Map(
      [...watched].map((area) => [area, new Set(world.units.filter((unit) => unit.isAlive && isInArea(world, unit, area)).map((unit) => unit.id))]),
    );
  };

  const step = () => {
    const alive = new Set(world.units.filter((unit) => unit.isAlive && mourning.has(unit.team)));

    frame++;
    calls = 0;
    stepUnits(world, 1 / FRAME_RATE);
    for (const counter of counters.values()) {
      if (counter.isCounting && counter.value >= 0) {
        counter.value--;
      }
    }
    watch();
    order.forEach(({ scripts: top, groups: folders }) => {
      top.filter((script) => !script.node.subroutine).forEach((script) => check(script, 'check'));
      folders.forEach(walkGroup);
    });
    noteDeaths(alive);
    runTeamScripts();
  };

  walkScripts(scripts.lists, ({ node, path, groups: around }) => {
    const key = toPathKey(path);
    const slot = path[0];
    const parent = around.length ? children.get(toPathKey(path.slice(0, -1)))! : order[slot];

    if (node.kind === 'group') {
      const group: Group = { node, key, slot };

      groups.set(key, group);
      children.set(key, { scripts: [], groups: [] });
      parent.groups.push(group);
    } else {
      const script: Script = { node, key, slot, groups: around.map((_, at) => groups.get(toPathKey(path.slice(0, at + 2)))!) };

      all.set(key, script);
      parent.scripts.push(script);
      for (const call of [...node.conditions.flat(), ...node.actions, ...node.actionsFalse]) {
        if (CROSSING.test(call.name)) {
          watched.add(readCallValues(call).text(1));
        }
        call.parameters.forEach((_, at) => {
          const kind = getValueKind(call.name, at, call.record?.values[at]?.type ?? -1);
          const name = readCallValues(call).text(at);

          if (name && kind === 'flag') {
            const known = qualify(name, world.players[slot]);

            flags.set(known, flags.get(known) ?? false);
          } else if (name && (kind === 'counter' || kind === 'timer')) {
            const known = qualify(name, world.players[slot]);

            counters.set(known, { value: 0, isCounting: false, isTimer: kind === 'timer' || !!counters.get(known)?.isTimer });
          }
        });
      }
    }
    if (!node.active) {
      off.set(key, { kind: 'start' });
    }
  });
  watch();
  before = inside;
  created = [...world.teams.values()].filter((team) => team.hadMember && !isDefaultTeam(team));

  const findScript = (key: string) => all.get(key);
  const statusOf = (script: Script): TestScriptStatus => {
    const reason = off.get(script.key);
    const ran = runs.get(script.key);

    return { isOn: !reason, ...(reason ? { off: reason } : {}), runs: ran?.runs ?? 0, ...(ran ? { lastRun: ran.lastRun } : {}) };
  };

  return {
    world,
    getFrame: () => frame,
    step,
    stepToScript(frames = NEXT_SCRIPT_FRAMES) {
      const from = ranCount;

      for (let at = 0; at < frames && ranCount === from; at++) {
        step();
      }
      return ranCount > from;
    },
    takeRecords: () => records.splice(0),
    getStatus(key) {
      const script = findScript(key);

      return script && statusOf(script);
    },
    listConditions(key) {
      const script = findScript(key);

      return script ? listStates(script) : [];
    },
    explain(key) {
      const script = findScript(key);

      if (!script) {
        return undefined;
      }
      return {
        ...statusOf(script),
        groups: script.groups.map((group) => ({ name: group.node.name, isOn: !off.has(group.key), isSubroutine: group.node.subroutine })),
        isForDifficulty: script.node.difficulties.includes(options.difficulty),
        isSubroutine: script.node.subroutine,
        conditions: listStates(script),
        holds: !!findHolding(script),
      };
    },
    runNow(key) {
      const script = findScript(key);

      if (script) {
        calls = 0;
        runActions(script, 'action', [], 'runNow');
        runTeamScripts();
      }
    },
    listVariables: () => {
      const split = (key: string) => ({ key, owner: key.slice(0, key.indexOf('/')), name: key.slice(key.indexOf('/') + 1) });

      return [
        ...[...flags].map(([key, value]): TestVariable => ({ kind: 'flag', ...split(key), value: value ? 1 : 0, isCounting: false })),
        ...[...counters].map(([key, counter]): TestVariable => ({ kind: counter.isTimer ? 'timer' : 'counter', ...split(key), value: counter.value, isCounting: counter.isCounting })),
      ];
    },
    setVariable(kind, key, value) {
      if (kind === 'flag') {
        flags.set(key, !!value);
      } else {
        const counter = getCounter(key, kind === 'timer');

        Object.assign(counter, kind === 'timer' ? { value: 0, isCounting: true, isTimer: true } : { value: value | 0 });
      }
    },
    killUnit(id) {
      const unit = world.units.find((candidate) => candidate.id === id);

      if (unit?.isAlive) {
        context.kill(unit);
        calls = 0;
        noteDeaths(new Set([unit]));
      }
    },
    setHealth(id, health) {
      const unit = world.units.find((candidate) => candidate.id === id);

      if (unit) {
        unit.health = Math.max(0, Math.min(100, health));
      }
    },
    mark(id, how, player) {
      const unit = world.units.find((candidate) => candidate.id === id);

      (how === 'attacked' ? unit?.attackedBy : unit?.seenBy)?.add(player);
    },
    getPresentation: () => presentation,
    moveUnit(id, x, y) {
      const unit = world.units.find((candidate) => candidate.id === id);

      if (unit?.isAlive) {
        moveUnits([unit], x, y);
      }
    },
  };
};
