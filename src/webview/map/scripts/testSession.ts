import type { ScriptEntry, ScriptIndex, ScriptLineEntry } from '../../../game/mapScripts/indexScripts';
import { createTestOverrides, toSignature, type TestOverride, type TestScriptId, type TestSwitch } from '../../../game/scriptTest/testOverrides';
import { isSimulatedCondition } from '../../../game/scriptTest/testConditions';
import { isSimulatedAction } from '../../../game/scriptTest/testActions';
import { createTestRun, FRAME_RATE, type TestConditionState, type TestDifficulty, type TestRecord, type TestRun, type TestScripts } from '../../../game/scriptTest/testRun';
import { l10n } from '../../../core/l10n';

export type TestState = 'idle' | 'running' | 'paused';

export interface TestLogLine {
  frame: number;
  key?: string;
  name?: string;
  result: string;
  why: string[];
  did: string[];
  sounds: string[];
  skipped: string[];
  isForced: boolean;
  isRun: boolean;
  count: number;
}

export interface TestSessionHost {
  getScripts(): TestScripts;
  getIndex(): ScriptIndex;
  changed(): void;
  announce(text: string): void;
  findMessage(label: string): string | undefined;
}

export interface TestSession {
  getState(): TestState;
  getRun(): TestRun | undefined;
  getLog(): readonly TestLogLine[];
  start(): void;
  toggle(): void;
  pause(): void;
  step(): void;
  nextScript(): void;
  restart(): void;
  stop(): void;
  getSpeed(): number;
  setSpeed(speed: number): void;
  getDifficulty(): TestDifficulty;
  setDifficulty(difficulty: TestDifficulty): void;
  getPlayer(): number;
  setPlayer(slot: number): void;
  isStale(): boolean;
  noteScripts(): void;
  listConditions(entry: ScriptEntry): TestConditionState[];
  getSwitch(entry: ScriptEntry, line: ScriptLineEntry): { value: TestSwitch; isShared: boolean; isSimulated: boolean; isForced: boolean };
  setSwitch(entry: ScriptEntry, line: ScriptLineEntry, value: TestSwitch, isAll: boolean): void;
  listSharers(signature: string): ScriptEntry[];
  listOverrides(): TestOverride[];
  removeOverride(override: TestOverride): void;
  resetOverrides(): void;
  isForced(entry: ScriptEntry): boolean;
  runNow(entry: ScriptEntry): void;
  setVariable(kind: 'flag' | 'counter' | 'timer', key: string, value: number): void;
  killUnits(ids: Iterable<number>): void;
  setHealth(ids: Iterable<number>, health: number): void;
  markUnits(ids: Iterable<number>, how: 'attacked' | 'seen', player: string): void;
  moveUnits(ids: Iterable<number>, x: number, y: number): void;
}

export const SPEEDS = [1, 2, 4, 8];
const MAX_LINES = 5000;
const TICK_MS = 100;

export const formatTime = (frame: number): string => {
  const seconds = Math.floor(frame / FRAME_RATE);

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const toScriptId = (entry: ScriptEntry): TestScriptId => ({ slot: entry.path[0], name: entry.node.name });

const isCondition = (line: ScriptLineEntry) => line.line.part === 'condition';

export const createTestSession = (host: TestSessionHost): TestSession => {
  const overrides = createTestOverrides();
  const log: TestLogLine[] = [];
  let run: TestRun | undefined;
  let state: TestState = 'idle';
  let speed = 1;
  let difficulty: TestDifficulty = 'normal';
  let player: number | undefined;
  let timer: number | undefined;
  let owed = 0;
  let last = 0;
  let hasEnded = false;
  let ran: { lists: TestScripts['lists']; index: ScriptIndex } | undefined;
  let compared: { lists: TestScripts['lists']; isStale: boolean } | undefined;

  const addLine = (line: TestLogLine) => {
    const same = (other: TestLogLine) => JSON.stringify([other.key, other.result, other.did, other.sounds, other.skipped, other.why]);

    const recent = line.isRun ? log.slice(-20).find((other) => other.isRun && same(other) === same(line)) : undefined;

    if (recent) {
      recent.count++;
      return;
    }
    log.push(line);
    if (log.length > MAX_LINES) {
      log.splice(0, log.length - MAX_LINES);
    }
  };

  const addNote = (result: string, extra: Partial<TestLogLine> = {}) =>
    addLine({ frame: run?.getFrame() ?? 0, result, why: [], did: [], sounds: [], skipped: [], isForced: false, isRun: false, count: 1, ...extra });

  const describeCondition = (line: ScriptLineEntry | undefined, condition: TestConditionState): string => {
    const value = condition.holds ? l10n.t('true') : l10n.t('false');
    const text = line?.text ?? l10n.t('A condition');

    if (!condition.isForced) {
      return condition.isSimulated
        ? `${text}: ${value}${condition.detail ? ` (${condition.detail})` : ''}`
        : l10n.t('{0}: {1}, not simulated', text, value);
    }
    if (!condition.isSimulated) {
      return l10n.t('{0}: {1}, your answer', text, value);
    }
    return l10n.t('{0}: {1} forced, really {2}', text, condition.holds ? l10n.t('TRUE') : l10n.t('FALSE'), condition.real ? l10n.t('true') : l10n.t('false'));
  };

  const takeRecords = () => {
    const records: TestRecord[] = run?.takeRecords() ?? [];
    const announced: string[] = [];

    for (const record of records) {
      if (record.kind === 'note') {
        addNote(record.text);
        continue;
      }

      const entry = ran?.index.byKey.get(record.key);
      const find = (part: string, group: number, index: number) => entry?.lines.find(({ line }) => line.part === part && line.group === group && line.index === index);
      const did: string[] = [];
      const skipped: string[] = [];
      const sounds: string[] = [];

      for (const action of record.actions) {
        const text = find(action.part, 0, action.index)?.text ?? '';

        if (action.status === 'skipped') {
          skipped.push(l10n.t('skipped: {0} (not simulated)', text));
        } else if (action.status === 'noted') {
          skipped.push(l10n.t('would happen: {0} (nothing on the map acts it out)', text));
        } else if (action.effect?.kind === 'message') {
          const said = host.findMessage(action.effect.label);

          did.push(said ? `${text}: “${said}”` : text);
        } else {
          if (action.effect?.kind === 'sound') {
            sounds.push(action.effect.name);
          }
          did.push(action.status === 'failed' ? l10n.t('{0}: nothing done, {1}', text, action.note ?? '') : text);
        }
      }

      const causes = {
        check: record.part === 'action' ? l10n.t('ran') : l10n.t('ran its Otherwise actions'),
        call: l10n.t('ran when called'),
        team: l10n.t('ran for a team'),
        runNow: l10n.t('ran because you chose Run this now'),
      };

      addLine({
        frame: record.frame,
        key: record.key,
        name: record.name,
        result: causes[record.cause],
        why: record.conditions.map((condition) => describeCondition(find('condition', condition.group, condition.index), condition)),
        did,
        sounds,
        skipped,
        isForced: record.conditions.some((condition) => condition.isForced),
        isRun: true,
        count: 1,
      });
      announced.push(record.name);
    }
    if (announced.length) {
      host.announce(announced.length === 1 ? l10n.t('{0} ran', announced[0]) : l10n.t('{0} scripts ran', announced.length));
    }
  };

  const noteOutcome = (): boolean => {
    const outcome = run?.getPresentation().outcome;

    if (!outcome || hasEnded) {
      return false;
    }
    hasEnded = true;
    takeRecords();

    const text = outcome === 'victory' ? l10n.t('The mission is won') : l10n.t('The mission is lost');

    addNote(text);
    host.announce(text);
    pause();
    return true;
  };

  const stopClock = () => {
    window.clearInterval(timer);
    timer = undefined;
  };

  const startClock = () => {
    stopClock();
    last = performance.now();
    owed = 0;
    timer = window.setInterval(() => {
      const now = performance.now();

      owed += (Math.min(1000, now - last) / 1000) * FRAME_RATE * speed;
      last = now;
      if (owed < 1) {
        return;
      }
      if (document.body.classList.contains('immersive')) {
        pause();
        return;
      }
      for (; owed >= 1 && run; owed--) {
        run.step();
        if (noteOutcome()) {
          break;
        }
      }
      takeRecords();
      host.changed();
    }, TICK_MS);
  };

  const getPlayer = (): number => {
    const { sides } = host.getIndex();

    return player ?? Math.max(0, sides.findIndex((side) => side && !/^(PlyrCivilian|PlyrCreeps|SkirmishCivilian|SkirmishCreeps)$/i.test(side)));
  };

  const create = () => {
    const scripts = host.getScripts();

    ran = { lists: scripts.lists, index: host.getIndex() };
    compared = { lists: scripts.lists, isStale: false };
    log.length = 0;
    hasEnded = false;
    run = createTestRun(scripts, { difficulty, player: getPlayer() }, overrides);
  };

  const pause = () => {
    if (state === 'running') {
      state = 'paused';
      stopClock();
      host.changed();
    }
  };

  const start = () => {
    create();
    state = 'running';
    startClock();
    host.changed();
  };

  const restart = () => {
    if (state === 'idle') {
      return;
    }
    create();
    if (state === 'running') {
      startClock();
    }
    host.changed();
  };

  const listSharers = (signature: string) =>
    host.getIndex().entries.filter((entry) => entry.lines.some((line) => isCondition(line) && toSignature(line.call) === signature));

  const getSwitch: TestSession['getSwitch'] = (entry, line) => {
    const isSimulated = isSimulatedCondition(line.call.name);
    const signature = toSignature(line.call);
    const value = overrides.get(toScriptId(entry), signature, isSimulated);

    return {
      value,
      isShared: overrides.isShared(toScriptId(entry), signature),
      isSimulated,
      isForced: line.call.enabled !== false && (isSimulated ? value !== 'auto' : value === 'true'),
    };
  };

  const words = (value: TestSwitch) => (value === 'true' ? l10n.t('TRUE') : value === 'false' ? l10n.t('FALSE') : l10n.t('Auto'));

  const findText = (signature: string): string =>
    listSharers(signature)[0]?.lines.find((line) => isCondition(line) && toSignature(line.call) === signature)?.text ?? signature;

  return {
    getState: () => state,
    getRun: () => run,
    getLog: () => log,
    start,
    toggle() {
      if (state === 'idle') {
        start();
      } else if (state === 'running') {
        pause();
      } else {
        state = 'running';
        startClock();
        host.changed();
      }
    },
    pause,
    step() {
      if (state === 'idle') {
        create();
        state = 'paused';
      }
      pause();
      run!.step();
      takeRecords();
      noteOutcome();
      host.changed();
    },
    nextScript() {
      if (state === 'idle') {
        create();
        state = 'paused';
      }
      pause();
      if (!run!.stepToScript()) {
        takeRecords();
        addNote(l10n.t('No script ran in the next 10 minutes of game time'));
      }
      takeRecords();
      noteOutcome();
      host.changed();
    },
    restart,
    stop() {
      stopClock();
      state = 'idle';
      run = undefined;
      ran = undefined;
      log.length = 0;
      host.changed();
    },
    getSpeed: () => speed,
    setSpeed(next) {
      speed = next;
      host.changed();
    },
    getDifficulty: () => difficulty,
    setDifficulty(next) {
      difficulty = next;
      restart();
    },
    getPlayer,
    setPlayer(next) {
      player = next;
      restart();
    },
    isStale() {
      const { lists } = host.getScripts();

      if (ran && compared?.lists !== lists) {
        compared = { lists, isStale: JSON.stringify(ran.lists) !== JSON.stringify(lists) };
      }
      return !!ran && !!compared?.isStale;
    },
    noteScripts() {
      for (const override of overrides.list()) {
        const sharers = listSharers(override.signature);
        const { script } = override;

        if (!sharers.length || (script && !sharers.some((entry) => entry.path[0] === script.slot && entry.node.name === script.name))) {
          overrides.remove(override);
          if (state !== 'idle') {
            addNote(l10n.t('A switch was dropped: its condition is no longer there'));
          }
        }
      }
    },
    listConditions(entry) {
      if (ran?.index.byKey.get(entry.key)?.node.name !== entry.node.name) {
        return [];
      }

      const then = ran.index.byKey.get(entry.key)!;

      return (run?.listConditions(entry.key) ?? []).filter((condition) => {
        const find = (lines: ScriptEntry['lines']) => lines.find(({ line }) => line.part === 'condition' && line.group === condition.group && line.index === condition.index);
        const own = find(entry.lines);
        const old = find(then.lines);

        return !!own && !!old && toSignature(own.call) === toSignature(old.call);
      });
    },
    getSwitch,
    setSwitch(entry, line, value, isAll) {
      const signature = toSignature(line.call);

      if (!isAll && overrides.isShared(toScriptId(entry), signature)) {
        for (const override of overrides.list()) {
          if (!override.script && override.signature === signature) {
            overrides.remove(override);
          }
        }
      }
      overrides.set(toScriptId(entry), signature, value, isAll, isSimulatedCondition(line.call.name));

      const where = isAll ? l10n.t('every script with it') : entry.node.name;

      if (state !== 'idle') {
        addNote(
          getSwitch(entry, line).isForced ? l10n.t('You forced "{0}" to {1} in {2}', line.text, words(value), where) : l10n.t('You reset "{0}" in {1}', line.text, where),
          { isForced: true },
        );
      }
      host.changed();
    },
    listSharers,
    listOverrides: () => overrides.list(),
    removeOverride(override) {
      overrides.remove(override);
      if (state !== 'idle') {
        addNote(l10n.t('You reset "{0}" in {1}', findText(override.signature), override.script?.name ?? l10n.t('every script with it')), { isForced: true });
      }
      host.changed();
    },
    resetOverrides() {
      overrides.clear();
      if (state !== 'idle') {
        addNote(l10n.t('You reset all switches'), { isForced: true });
      }
      host.changed();
    },
    isForced: (entry) => entry.lines.some((line) => isCondition(line) && getSwitch(entry, line).isForced),
    runNow(entry) {
      if (state === 'idle') {
        create();
        state = 'paused';
      }
      if (ran?.index.byKey.get(entry.key)?.node.name === entry.node.name) {
        run!.runNow(entry.key);
        takeRecords();
      }
      host.changed();
    },
    setVariable(kind, key, value) {
      run?.setVariable(kind, key, value);
      host.changed();
    },
    killUnits(ids) {
      for (const id of ids) {
        run?.killUnit(id);
      }
      takeRecords();
      host.changed();
    },
    setHealth(ids, health) {
      for (const id of ids) {
        run?.setHealth(id, health);
      }
      host.changed();
    },
    markUnits(ids, how, player) {
      for (const id of ids) {
        run?.mark(id, how, player);
      }
      host.changed();
    },
    moveUnits(ids, x, y) {
      for (const id of ids) {
        run?.moveUnit(id, x, y);
      }
      host.changed();
    },
  };
};

export const hasSkippedParts = (entry: ScriptEntry): boolean =>
  entry.lines.some(({ line, call }) => call.enabled !== false && (line.part === 'condition' ? !isSimulatedCondition(call.name) : !isSimulatedAction(call.name)));
