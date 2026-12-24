import { element } from '../../shared/element';
import type { ScriptIndex } from '../../../game/mapScripts/indexScripts';
import type { ScriptLine } from '../../../game/mapScripts/scriptNodes';
import { toSignature, type TestOverride } from '../../../game/scriptTest/testOverrides';
import type { TestUnits } from './testUnits';
import type { TestDifficulty, TestVariable } from '../../../game/scriptTest/testRun';
import { createProblemsDock } from './problemsDock';
import { formatTime, SPEEDS, type TestLogLine, type TestSession } from './testSession';
import { l10n } from '../../../core/l10n';

export interface TestDockHost {
  readonly session: TestSession;
  getIndex(): ScriptIndex;
  open(key: string, line?: ScriptLine): void;
  readonly units: TestUnits;
  createPlayButton(name: string): HTMLElement;
}

export interface TestDock {
  update(): void;
  showOverrides(): void;
}

type Tab = 'log' | 'variables' | 'overrides' | 'problems';
type LogFilter = 'all' | 'script' | 'runs';

const SHOWN_LINES = 300;

const createButton = (label: string, run: () => void, title?: string): HTMLButtonElement => {
  const button = element('button', label, 'script-button');

  button.type = 'button';
  if (title) {
    button.title = title;
    button.setAttribute('aria-label', title);
  }
  button.onclick = run;
  return button;
};

const createSelect = (label: string, pick: (value: string) => void): HTMLSelectElement => {
  const select = element('select');

  select.title = label;
  select.setAttribute('aria-label', label);
  select.onchange = () => pick(select.value);
  return select;
};

const fill = (select: HTMLSelectElement, options: [string, string][], taken: string) => {
  const key = JSON.stringify(options);

  if (select.dataset.options !== key) {
    select.dataset.options = key;
    select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
  }
  select.value = taken;
};

export const createTestDock = (root: HTMLElement, host: TestDockHost): TestDock => {
  const { session } = host;
  const transport = element('div', undefined, 'test-transport');
  const banner = element('div', undefined, 'test-banner');
  const tabs = element('div', undefined, 'test-tabs');
  const panel = element('div', undefined, 'test-panel');
  const problemsBox = element('div', undefined, 'test-problems');
  const problems = createProblemsDock(problemsBox, { getIndex: () => host.getIndex(), open: (key, line) => host.open(key, line), isEmbedded: true });
  let tab: Tab = 'log';
  let filter: LogFilter = 'all';
  let filtered = '';
  let shown = '';
  let looked: string | undefined;

  const pause = createButton('', () => session.toggle());
  const step = createButton(l10n.t('⏭ Step'), () => session.step(), l10n.t('Step (,)'));
  const next = createButton(l10n.t('⇥ Next script'), () => session.nextScript(), l10n.t('Run until a script runs (Shift+,)'));
  const restart = createButton(l10n.t('↺ Restart'), () => session.restart(), l10n.t('Start the test again with the same switches'));
  const stop = createButton(l10n.t('■ Stop'), () => session.stop(), l10n.t('End the test'));
  const clock = element('strong', undefined, 'test-clock');
  const presented = element('div', undefined, 'test-presented');
  const speed = createSelect(l10n.t('Speed'), (value) => session.setSpeed(Number(value)));
  const difficulty = createSelect(l10n.t('Difficulty (restarts the test)'), (value) => session.setDifficulty(value as TestDifficulty));
  const player = createSelect(l10n.t('Which player you are (restarts the test)'), (value) => session.setPlayer(Number(value)));
  const restartStale = createButton(l10n.t('Restart'), () => session.restart());

  banner.append(element('span', l10n.t('Scripts changed · Restart to use them')), restartStale);
  banner.setAttribute('role', 'status');
  transport.append(pause, step, next, restart, stop, clock, speed, element('span', undefined, 'test-gap'), difficulty, player);
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', l10n.t('Test run'));
  root.setAttribute('aria-label', l10n.t('Test run'));
  panel.setAttribute('role', 'tabpanel');
  presented.setAttribute('role', 'status');
  root.append(transport, banner, presented, host.units.element, tabs, panel, problemsBox);

  const tabButtons = (['log', 'variables', 'overrides', 'problems'] as const).map((id) => {
    const button = element('button', undefined, 'test-tab');

    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.dataset.tab = id;
    button.onclick = () => {
      tab = id;
      update();
    };
    button.onkeydown = (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();

        const at = tabButtons.indexOf(button);
        const other = tabButtons[(at + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length];

        other.focus();
        other.click();
      }
    };
    tabs.append(button);
    return button;
  });

  const scriptLink = (key: string, name: string) => {
    const link = element('button', name, 'script-link');

    link.type = 'button';
    link.onclick = () => {
      looked = key;
      host.open(key);
      update();
    };
    return link;
  };

  const createLogLine = (line: TestLogLine): HTMLElement => {
    const row = element('li', undefined, `test-log-line${line.isForced ? ' forced' : ''}`);
    const head = element('div', undefined, 'test-log-head');

    head.append(element('span', formatTime(line.frame), 'test-log-time'));
    if (line.key !== undefined && line.name !== undefined) {
      head.append(scriptLink(line.key, line.name));
    }
    head.append(element('span', line.result));
    if (line.count > 1) {
      head.append(element('span', `×${line.count}`, 'script-badge'));
    }
    if (line.isRun && line.isForced) {
      head.append(element('span', l10n.t('used a forced value'), 'test-chip forced'));
    }
    row.append(head);
    if (line.why.length) {
      row.append(element('div', line.why.join(' · '), 'test-log-why'));
    }
    if (line.did.length) {
      row.append(element('div', `→ ${line.did.join(' · ')}`, 'test-log-did'));
    }
    if (line.sounds.length) {
      const sounds = element('div', undefined, 'test-log-sounds');

      sounds.append(...line.sounds.flatMap((name) => [host.createPlayButton(name), element('span', name, 'script-where')]));
      row.append(sounds);
    }
    for (const skipped of line.skipped) {
      row.append(element('div', `⊘ ${skipped}`, 'test-log-skipped'));
    }
    return row;
  };

  const renderLog = () => {
    const lines = session.getLog().filter((line) => (filter === 'runs' ? line.isRun : filter === 'script' ? line.key === looked : true));
    const last = lines[lines.length - 1];
    const state = JSON.stringify([filter, looked, lines.length, last?.frame, last?.count, session.getLog().length]);

    if (state === filtered) {
      return;
    }
    filtered = state;

    const atEnd = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 8;
    const select = createSelect(l10n.t('Which lines the log shows'), (value) => {
      filter = value as LogFilter;
      update();
    });
    const list = element('ol', undefined, 'test-log');

    fill(select, [['all', l10n.t('All')], ['script', l10n.t('This script')], ['runs', l10n.t('Ran only')]], filter);
    list.append(...lines.slice(-SHOWN_LINES).map(createLogLine));
    if (lines.length > SHOWN_LINES) {
      list.prepend(element('li', l10n.t('{0} earlier lines are not shown', lines.length - SHOWN_LINES), 'script-where'));
    }
    panel.replaceChildren(select, list);
    if (!lines.length) {
      panel.append(element('p', filter === 'script' && looked === undefined ? l10n.t('Open a script to see only its lines.') : l10n.t('No script has run yet.'), 'script-where'));
    }
    if (atEnd) {
      panel.scrollTop = panel.scrollHeight;
    }
  };

  const createVariableRow = (variable: TestVariable): HTMLElement => {
    const row = element('tr');
    const value = element('td');
    const action = element('td');
    const label = `${variable.owner || l10n.t('Neutral')}/${variable.name}`;

    if (variable.kind === 'flag') {
      value.textContent = variable.value ? l10n.t('true') : l10n.t('false');
      action.append(createButton(variable.value ? l10n.t('Set false') : l10n.t('Set true'), () => session.setVariable('flag', variable.key, variable.value ? 0 : 1)));
    } else if (variable.kind === 'counter') {
      const field = element('input');

      value.textContent = String(variable.value);
      field.type = 'number';
      field.value = String(variable.value);
      field.setAttribute('aria-label', l10n.t('New value of {0}', label));
      action.append(field, createButton(l10n.t('Set'), () => session.setVariable('counter', variable.key, Number(field.value) || 0)));
    } else {
      value.textContent = !variable.isCounting ? l10n.t('not running') : variable.value < 1 ? l10n.t('run out') : l10n.t('{0} s left', (variable.value / 5).toFixed(1));
      action.append(createButton(l10n.t('Expire'), () => session.setVariable('timer', variable.key, 0)));
    }

    const kinds = { flag: l10n.t('Flag'), counter: l10n.t('Counter'), timer: l10n.t('Timer') };

    row.append(element('td', kinds[variable.kind]), element('th', label), value, action);
    return row;
  };

  const renderVariables = () => {
    const variables = session.getRun()?.listVariables() ?? [];
    const state = JSON.stringify(variables);

    if (state === shown || (panel.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT')) {
      return;
    }
    shown = state;

    const table = element('table', undefined, 'test-table');
    const focused = (document.activeElement as HTMLElement | null)?.closest('tr')?.dataset.key;

    table.append(
      ...variables.map((variable) => {
        const row = createVariableRow(variable);

        row.dataset.key = `${variable.kind}:${variable.key}`;
        return row;
      }),
    );
    panel.replaceChildren(variables.length ? table : element('p', l10n.t('The scripts use no flag, counter or timer.'), 'script-where'));
    if (focused) {
      panel.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(focused)}"] button`)?.focus();
    }
  };

  const createOverrideRow = (override: TestOverride): HTMLElement => {
    const row = element('li', undefined, 'test-override');
    const sharers = session.listSharers(override.signature);
    const holder = override.script ? sharers.find((entry) => entry.path[0] === override.script!.slot && entry.node.name === override.script!.name) : sharers[0];
    const line = holder?.lines.find((own) => own.line.part === 'condition' && toSignature(own.call) === override.signature);
    const condition = holder && line && session.listConditions(holder).find(({ group, index }) => group === line.line.group && index === line.line.index);
    const value = override.value === 'true' ? l10n.t('TRUE') : override.value === 'false' ? l10n.t('FALSE') : l10n.t('Auto');
    const real = condition?.real === undefined ? l10n.t('really unknown') : condition.real ? l10n.t('really true') : l10n.t('really false');

    row.append(element('span', '📌'), element('span', line?.text ?? override.signature, 'test-override-text'));
    if (override.script) {
      row.append(holder ? scriptLink(holder.key, override.script.name) : element('span', override.script.name));
    } else {
      const count = element('button', sharers.length === 1 ? l10n.t('1 script') : l10n.t('{0} scripts', sharers.length), 'script-link');

      count.type = 'button';
      count.title = sharers.map((entry) => entry.node.name).join('\n');
      count.onclick = () => sharers[0] && host.open(sharers[0].key);
      row.append(count);
    }
    row.append(
      element('span', value, 'test-chip forced'),
      element('span', real, 'script-where'),
      element('span', override.script ? l10n.t('This script') : l10n.t('All scripts'), 'script-where'),
      createButton(l10n.t('✕ Remove'), () => session.removeOverride(override)),
    );
    return row;
  };

  const renderOverrides = () => {
    const overrides = session.listOverrides();
    const rows = overrides.map(createOverrideRow);
    const state = rows.map((row) => row.textContent).join('\n');

    if (state === shown) {
      return;
    }
    shown = state;

    const list = element('ul', undefined, 'test-overrides');
    const foot = element('div', undefined, 'test-condition-row');
    const reset = createButton(l10n.t('Reset all to Auto'), () => session.resetOverrides());

    reset.disabled = !overrides.length;
    list.append(...rows);
    foot.append(reset, element('span', l10n.t('Kept when you restart the test. Never saved to the map, not part of undo.'), 'script-where'));
    panel.replaceChildren(rows.length ? list : element('p', l10n.t('No switch is set. Each condition of a script has one while a test is on.'), 'script-where'), foot);
  };

  const update = () => {
    const state = session.getState();

    root.hidden = state === 'idle';
    if (state === 'idle') {
      shown = filtered = '';
      panel.replaceChildren();
      return;
    }

    const run = session.getRun()!;
    const index = host.getIndex();

    pause.textContent = state === 'running' ? l10n.t('❚❚ Pause') : l10n.t('▶ Continue');
    pause.title = state === 'running' ? l10n.t('Pause (Ctrl+Enter)') : l10n.t('Continue (Ctrl+Enter)');
    clock.textContent = formatTime(run.getFrame());
    clock.title = l10n.t('Game time');
    fill(speed, SPEEDS.map((value) => [String(value), `${value}×`]), String(session.getSpeed()));
    fill(difficulty, [['easy', l10n.t('Easy')], ['normal', l10n.t('Medium')], ['hard', l10n.t('Hard')]], session.getDifficulty());
    fill(player, index.sides.flatMap((side, slot): [string, string][] => (side ? [[String(slot), l10n.t('You: {0}', side)]] : [])), String(session.getPlayer()));
    banner.hidden = !session.isStale();

    const { outcome, objectives } = run.getPresentation();
    const states = { shown: l10n.t('open'), hidden: l10n.t('hidden'), done: l10n.t('done') };
    const said = [
      ...(outcome ? [outcome === 'victory' ? l10n.t('Victory') : l10n.t('Defeat')] : []),
      ...[...objectives].sort(([first], [second]) => first - second).map(([objective, state]) => l10n.t('Objective {0}: {1}', objective, states[state])),
    ].join(' · ');

    presented.hidden = !said;
    presented.classList.toggle('over', !!outcome);
    if (presented.textContent !== said) {
      presented.textContent = said;
    }
    host.units.update();

    const count = session.listOverrides().length;
    const errors = index.problems.filter((problem) => problem.severity !== 'note').length;
    const names: Record<Tab, string> = {
      log: l10n.t('Log'),
      variables: l10n.t('Flags, counters, timers'),
      overrides: count ? l10n.t('Overrides {0}', count) : l10n.t('Overrides'),
      problems: l10n.t('Problems {0}', errors),
    };

    for (const button of tabButtons) {
      const id = button.dataset.tab as Tab;

      button.textContent = names[id];
      button.setAttribute('aria-selected', String(id === tab));
      button.tabIndex = id === tab ? 0 : -1;
    }
    panel.hidden = tab === 'problems';
    problemsBox.hidden = tab !== 'problems';
    if (panel.dataset.tab !== tab) {
      panel.dataset.tab = tab;
      shown = filtered = '';
    }
    if (tab === 'log') {
      renderLog();
    } else if (tab === 'variables') {
      renderVariables();
    } else if (tab === 'overrides') {
      renderOverrides();
    } else if (!problems.isOpen()) {
      problems.toggle();
    } else if (shown !== String(index.problems.length)) {
      shown = String(index.problems.length);
      problems.update();
    }
  };

  root.hidden = true;
  return {
    update,
    showOverrides() {
      tab = 'overrides';
      update();
    },
  };
};
