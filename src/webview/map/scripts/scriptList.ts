import { element } from '../../shared/element';
import { findMatchedLine, matchesSearch, type ScriptEntry, type ScriptIndex } from '../../../game/mapScripts/indexScripts';
import { toPathKey } from '../../../game/mapScripts/scriptNodes';
import { createCheckMenu } from '../checkMenu';
import { hasSkippedParts, type TestSession } from './testSession';
import type { MenuPlace } from '../../shared/popupMenu';
import { l10n } from '../../../core/l10n';

export type ScriptFilter = 'problems' | 'off' | 'once' | 'subroutine' | 'selection' | 'unsimulated';

export interface ScriptListHost {
  getIndex(): ScriptIndex;
  getSelected(): string | undefined;
  getTest(): TestSession | undefined;
  getSelectionMatcher(): ((entry: ScriptEntry) => boolean) | undefined;
  select(key: string): void;
  showProblems(): void;
  isReadOnly(): boolean;
  create(kind: 'script' | 'group' | 'recipe'): void;
  command(command: ScriptListCommand, keys: string[]): void;
  drop(keys: string[], target: string, where: 'before' | 'after' | 'inside'): void;
  openMenu(keys: string[], at: MenuPlace, returnTo: HTMLElement): void;
}

export type ScriptListCommand = 'rename' | 'duplicate' | 'delete' | 'copy' | 'cut' | 'paste' | 'up' | 'down';

const DRAG_START = 5;

export interface ScriptList {
  readonly element: HTMLElement;
  update(): void;
  reveal(key: string): void;
  focusSearch(): void;
  getPlayer(): number | undefined;
  select(keys: string[]): void;
}

interface Row {
  key: string;
  depth: number;
  label: string;
  isOpen?: boolean;
  entry?: ScriptEntry;
  count?: number;
  where?: string;
}

const TREE_ROW = 24;
const RESULT_ROW = 40;
const OVERSCAN = 10;

const PLAYER_KEY = 'player:';

export const createScriptList = (host: ScriptListHost): ScriptList => {
  const root = element('div', undefined, 'script-list');
  const search = element('input');
  const players = element('select');
  const chips = element('div', undefined, 'script-chips');
  const count = element('div', undefined, 'script-count');
  const tree = element('div', undefined, 'script-tree');
  const spacer = element('div', undefined, 'script-tree-spacer');
  const problemsButton = element('button', undefined, 'script-problems-button');
  const filters = new Set<ScriptFilter>();
  const open = new Set<string>();
  const closedPlayers = new Set<number>();
  let rows: Row[] = [];
  let player: number | undefined;
  let cursor: string | undefined;
  const marked = new Set<string>();
  const getChosen = (): string[] => (marked.size ? [...marked] : cursor !== undefined ? [cursor] : []);

  const filterNames: [ScriptFilter, string][] = [
    ['problems', l10n.t('Has problems')],
    ['off', l10n.t('Off at the start')],
    ['once', l10n.t('Runs once')],
    ['subroutine', l10n.t('Runs only when called')],
    ['selection', l10n.t('Uses the thing selected on the map')],
    ['unsimulated', l10n.t('Has parts the test does not simulate')],
  ];
  const filterMenu = createCheckMenu(l10n.t('Filter'), l10n.t('Which scripts the list shows'), () =>
    filterNames.map(([id, label]) => ({
      label,
      isChecked: filters.has(id),
      onSelect: () => {
        if (!filters.delete(id)) {
          filters.add(id);
        }
        update();
      },
    })),
  );

  search.type = 'search';
  search.placeholder = l10n.t('Search names, units, areas…');
  search.setAttribute('aria-label', l10n.t('Search scripts'));
  search.title = l10n.t('Every word must be in the name, comment, group, a line or a value (/)');
  players.setAttribute('aria-label', l10n.t('Player'));
  problemsButton.type = 'button';
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', l10n.t('Scripts'));
  tree.tabIndex = 0;
  tree.append(spacer);

  const controls = element('div', undefined, 'script-controls');
  const creating = element('div', undefined, 'script-create');
  const createButtonFor = (kind: 'script' | 'recipe', label: string, title: string) => {
    const button = element('button', label, 'script-button');

    button.type = 'button';
    button.title = title;
    button.dataset.create = kind;
    button.onclick = () => host.create(kind);
    return button;
  };
  const recipeButton = createButtonFor('recipe', l10n.t('＋ From recipe'), l10n.t('Answer a few questions and get a finished script'));
  const scriptButton = createButtonFor('script', l10n.t('＋ New script'), l10n.t('An empty script to fill in yourself'));

  creating.append(recipeButton, scriptButton);

  controls.append(players, filterMenu.element, problemsButton);
  const skippedNote = element('div', undefined, 'script-test-note');
  const showSkipped = element('button', l10n.t('Show them'), 'script-link');

  showSkipped.type = 'button';
  showSkipped.onclick = () => {
    filters.add('unsimulated');
    update();
  };
  skippedNote.hidden = true;
  root.append(creating, search, controls, chips, count, tree, skippedNote);

  const isResults = () => !!search.value.trim() || filters.size > 0;

  const passes = (entry: ScriptEntry, words: string[], matcher: ReturnType<ScriptListHost['getSelectionMatcher']>): boolean => {
    const { node } = entry;

    if (node.kind !== 'script' || (player !== undefined && entry.path[0] !== player) || !matchesSearch(entry, words)) {
      return false;
    }
    return [...filters].every((filter) =>
      filter === 'problems'
        ? !!host.getIndex().problemsByKey.get(entry.key)?.some((problem) => problem.severity !== 'note')
        : filter === 'off'
          ? !node.active
          : filter === 'once'
            ? node.oneShot
            : filter === 'subroutine'
              ? node.subroutine
              : filter === 'unsimulated'
                ? hasSkippedParts(entry)
                : !!matcher?.(entry),
    );
  };

  const getPlayerName = (index: ScriptIndex, slot: number): string =>
    index.sides[slot] || (slot === 0 ? l10n.t('Neutral') : l10n.t('Player {0}', slot + 1));

  const listRows = (): Row[] => {
    const index = host.getIndex();

    if (isResults()) {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const matcher = host.getSelectionMatcher();

      return index.entries
        .filter((entry) => passes(entry, words, matcher))
        .map((entry) => {
          const line = words.length ? findMatchedLine(entry, words) : undefined;
          const path = [getPlayerName(index, entry.path[0]), ...entry.groups].join(' › ');

          return { key: entry.key, depth: 0, label: entry.node.name, entry, where: line ? `${path} · ${line.text}` : path };
        });
    }

    const list: Row[] = [];
    const scripts = new Map<number, number>();

    for (const entry of index.entries) {
      if (entry.node.kind === 'script') {
        scripts.set(entry.path[0], (scripts.get(entry.path[0]) ?? 0) + 1);
      }
    }

    let slot: number | undefined;
    let folded = Infinity;

    for (const entry of index.entries) {
      if (player !== undefined && entry.path[0] !== player) {
        continue;
      }
      if (entry.path[0] !== slot) {
        slot = entry.path[0];
        folded = Infinity;
        list.push({
          key: PLAYER_KEY + slot,
          depth: 0,
          label: getPlayerName(index, slot),
          isOpen: !closedPlayers.has(slot),
          count: scripts.get(slot) ?? 0,
        });
      }

      const depth = entry.path.length - 1;

      if (closedPlayers.has(slot) || depth > folded) {
        continue;
      }
      folded = Infinity;

      const isGroup = entry.node.kind === 'group';
      const isOpen = isGroup ? open.has(entry.key) : undefined;

      if (isGroup && !isOpen) {
        folded = depth;
      }
      list.push({ key: entry.key, depth, label: entry.node.name, entry, isOpen });
    }
    return list;
  };

  const getRowHeight = () => (isResults() ? RESULT_ROW : TREE_ROW);
  const getRowId = (at: number) => `script-row-${at}`;

  const createBadge = (entry: ScriptEntry): HTMLElement | undefined => {
    const test = host.getTest();

    if (test && entry.node.kind === 'script' && test.isForced(entry)) {
      return element('span', l10n.t('📌 forced'), 'script-badge forced');
    }

    const problems = host.getIndex().problemsByKey.get(entry.key)?.filter((problem) => problem.severity !== 'note');

    if (problems?.length) {
      const badge = element('span', '⚠', `script-badge ${problems.some((problem) => problem.severity === 'error') ? 'error' : 'warning'}`);

      badge.title = problems.map((problem) => problem.message).join('\n');
      badge.setAttribute('aria-label', l10n.t('has problems'));
      return badge;
    }
    const status = entry.node.kind === 'script' ? test?.getRun()?.getStatus(entry.key) : undefined;

    if (status?.lastRun !== undefined) {
      return element('span', l10n.t('✓ ran'), 'script-badge ran');
    }
    if (status) {
      return element('span', status.isOn ? l10n.t('○ waiting') : l10n.t('off'), 'script-badge');
    }
    if (!entry.node.active) {
      return element('span', l10n.t('off'), 'script-badge');
    }
    return entry.node.kind === 'script' && entry.node.oneShot ? element('span', l10n.t('once'), 'script-badge') : undefined;
  };

  const createRow = (row: Row, at: number, height: number): HTMLElement => {
    const node = element('div', undefined, 'script-row');
    const name = element('span', row.label, 'script-name');

    node.id = getRowId(at);
    node.dataset.key = row.key;
    node.setAttribute('role', 'treeitem');
    node.setAttribute('aria-level', String(row.depth + 1));
    node.setAttribute('aria-selected', String(marked.size ? marked.has(row.key) : row.key === host.getSelected()));
    node.classList.toggle('cursor', row.key === cursor);
    node.classList.toggle('off', row.entry ? !row.entry.node.active : false);
    node.classList.toggle('player', row.key.startsWith(PLAYER_KEY));
    node.style.top = `${at * height}px`;
    node.style.height = `${height}px`;
    node.style.paddingLeft = `${4 + row.depth * 12}px`;
    node.title = row.entry?.node.kind === 'script' && row.entry.node.comment ? row.entry.node.comment : row.label;

    const line = element('div', undefined, 'script-row-line');

    if (row.isOpen !== undefined) {
      node.setAttribute('aria-expanded', String(row.isOpen));
      line.append(element('span', row.isOpen ? '▾' : '▸', 'script-fold'));
    } else {
      line.append(element('span', '', 'script-fold'));
    }
    line.append(name);
    if (row.count !== undefined) {
      line.append(element('span', String(row.count), 'script-badge'));
    }

    const badge = row.entry && createBadge(row.entry);

    if (badge) {
      line.append(badge);
    }
    node.append(line);
    if (row.where) {
      node.append(element('div', row.where, 'script-where'));
    }
    return node;
  };

  const renderRows = () => {
    const height = getRowHeight();
    const first = Math.max(0, Math.floor(tree.scrollTop / height) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((tree.scrollTop + (tree.clientHeight || 600)) / height) + OVERSCAN);

    spacer.style.height = `${rows.length * height}px`;
    spacer.replaceChildren(...rows.slice(first, last).map((row, at) => createRow(row, first + at, height)));

    const at = rows.findIndex((row) => row.key === cursor);

    if (at >= first && at < last) {
      tree.setAttribute('aria-activedescendant', getRowId(at));
    } else {
      tree.removeAttribute('aria-activedescendant');
    }
  };

  const updatePlayers = () => {
    const index = host.getIndex();
    const slots = [...new Set(index.entries.map((entry) => entry.path[0]))];

    if (player !== undefined && !slots.includes(player)) {
      player = undefined;
    }
    players.replaceChildren(
      new Option(l10n.t('All players'), ''),
      ...slots.map((slot) => new Option(getPlayerName(index, slot), String(slot))),
    );
    players.value = player === undefined ? '' : String(player);
  };

  const updateSkippedNote = () => {
    const scripts = host.getTest() ? host.getIndex().entries.filter((entry) => entry.node.kind === 'script') : [];
    const skipped = scripts.filter(hasSkippedParts).length;

    skippedNote.hidden = !skipped;
    if (skipped) {
      skippedNote.replaceChildren(element('span', l10n.t('{0} of {1} scripts contain parts that are not simulated.', skipped, scripts.length)), ' ', showSkipped);
    }
  };

  const update = () => {
    updateSkippedNote();
    const index = host.getIndex();

    creating.hidden = host.isReadOnly();
    for (const key of marked) {
      if (!index.byKey.has(key)) {
        marked.delete(key);
      }
    }

    const problems = index.problems.filter((problem) => problem.severity !== 'note').length;

    updatePlayers();
    rows = listRows();
    problemsButton.textContent = l10n.t('⚠ {0}', problems);
    problemsButton.title = l10n.t('Problems: {0}. Opens the list under the map', problems);
    problemsButton.setAttribute('aria-label', problemsButton.title);
    chips.replaceChildren(
      ...filterNames
        .filter(([id]) => filters.has(id))
        .map(([id, label]) => {
          const chip = element('button', `${label} ×`, 'script-chip');

          chip.type = 'button';
          chip.title = l10n.t('Remove this filter');
          chip.onclick = () => {
            filters.delete(id);
            update();
          };
          return chip;
        }),
    );

    const total = index.entries.filter((entry) => entry.node.kind === 'script').length;

    count.replaceChildren();
    count.hidden = !isResults();
    if (isResults()) {
      const clear = element('button', l10n.t('Clear'), 'script-link');

      clear.type = 'button';
      clear.onclick = () => {
        search.value = '';
        filters.clear();
        update();
        search.focus();
      };
      count.append(document.createTextNode(l10n.t('{0} of {1} · ', rows.length, total)), clear);
    }
    renderRows();
  };

  const toggleFold = (row: Row) => {
    if (row.key.startsWith(PLAYER_KEY)) {
      const slot = Number(row.key.slice(PLAYER_KEY.length));

      if (!closedPlayers.delete(slot)) {
        closedPlayers.add(slot);
      }
    } else if (!open.delete(row.key)) {
      open.add(row.key);
    }
    rows = listRows();
    renderRows();
  };

  const scrollTo = (at: number) => {
    const height = getRowHeight();

    if (at * height < tree.scrollTop) {
      tree.scrollTop = at * height;
    } else if ((at + 1) * height > tree.scrollTop + tree.clientHeight) {
      tree.scrollTop = (at + 1) * height - tree.clientHeight;
    }
  };

  const activate = (row: Row) => {
    cursor = row.key;
    marked.clear();
    if (row.key.startsWith(PLAYER_KEY)) {
      toggleFold(row);
    } else {
      host.select(row.key);
      renderRows();
    }
  };

  tree.addEventListener('scroll', () => requestAnimationFrame(renderRows));
  tree.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const key = target.closest<HTMLElement>('.script-row')?.dataset.key;
    const row = rows.find((candidate) => candidate.key === key);

    if (!row) {
      return;
    }
    if (target.classList.contains('script-fold') && row.isOpen !== undefined) {
      cursor = row.key;
      toggleFold(row);
    } else if ((event.ctrlKey || event.metaKey || event.shiftKey) && row.entry) {
      const selected = host.getSelected();

      if (!marked.size && selected) {
        marked.add(selected);
      }
      if (event.shiftKey) {
        const from = rows.findIndex((candidate) => candidate.key === cursor);
        const to = rows.indexOf(row);

        for (let at = Math.min(from < 0 ? to : from, to); at <= Math.max(from, to); at++) {
          if (rows[at].entry) {
            marked.add(rows[at].key);
          }
        }
      } else if (!marked.delete(row.key)) {
        marked.add(row.key);
      }
      cursor = row.key;
      renderRows();
    } else {
      activate(row);
    }
  });
  tree.addEventListener('keydown', (event) => {
    const at = Math.max(0, rows.findIndex((row) => row.key === cursor));
    const row = rows[at];
    const page = Math.max(1, Math.floor(tree.clientHeight / getRowHeight()) - 1);
    const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + page, PageUp: at - page };

    const command = readCommand(event);

    if (command && row && !row.key.startsWith(PLAYER_KEY) && (command === 'copy' || !host.isReadOnly())) {
      event.preventDefault();
      event.stopPropagation();
      host.command(command, getChosen());
      return;
    }
    if (command === 'paste' && !host.isReadOnly()) {
      event.preventDefault();
      event.stopPropagation();
      host.command(command, getChosen());
      return;
    }
    if (!row || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key in moves) {
      const next = Math.max(0, Math.min(rows.length - 1, cursor === undefined ? 0 : moves[event.key]));

      cursor = rows[next].key;
      scrollTo(next);
    } else if (event.key === 'ArrowRight' && row.isOpen === false) {
      toggleFold(row);
    } else if (event.key === 'ArrowLeft' && row.isOpen) {
      toggleFold(row);
    } else if (event.key === 'ArrowLeft') {
      const parent = [...rows.slice(0, at)].reverse().find((candidate) => candidate.depth < row.depth);

      cursor = parent?.key ?? cursor;
      scrollTo(rows.findIndex((candidate) => candidate.key === cursor));
    } else if (event.key === 'Enter' || event.key === ' ') {
      activate(row);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    renderRows();
  });
  const readCommand = (event: KeyboardEvent): ScriptListCommand | undefined => {
    const key = event.key.toLowerCase();

    if (event.ctrlKey || event.metaKey) {
      return ({ d: 'duplicate', c: 'copy', x: 'cut', v: 'paste' } as const)[key as 'd'];
    }
    if (event.altKey) {
      return event.key === 'ArrowUp' ? 'up' : event.key === 'ArrowDown' ? 'down' : undefined;
    }
    return event.key === 'F2' ? 'rename' : event.key === 'Delete' ? 'delete' : undefined;
  };

  tree.addEventListener('contextmenu', (event) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>('.script-row')?.dataset.key;

    event.preventDefault();
    event.stopPropagation();
    if (host.isReadOnly() && !key) {
      return;
    }
    if (key && !marked.has(key)) {
      marked.clear();
      cursor = key;
      renderRows();
    }
    host.openMenu(key ? (marked.size ? [...marked] : [key]) : [], { x: event.clientX, y: event.clientY }, tree);
  });

  tree.addEventListener('pointerdown', (event) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>('.script-row')?.dataset.key;

    if (event.button !== 0 || !key || key.startsWith(PLAYER_KEY) || host.isReadOnly() || isResults()) {
      return;
    }

    let drop: { target: string; where: 'before' | 'after' | 'inside' } | undefined;
    let isDragging = false;
    const keys = marked.has(key) ? [...marked] : [key];
    const clear = () => tree.querySelectorAll('.drop-before, .drop-after, .drop-inside').forEach((node) => node.classList.remove('drop-before', 'drop-after', 'drop-inside'));
    const move = (moved: PointerEvent) => {
      if (!isDragging && Math.hypot(moved.clientX - event.clientX, moved.clientY - event.clientY) < DRAG_START) {
        return;
      }
      isDragging = true;
      clear();
      drop = undefined;

      const node = document.elementFromPoint(moved.clientX, moved.clientY)?.closest<HTMLElement>('.script-row');
      const target = node?.dataset.key;
      const row = rows.find((candidate) => candidate.key === target);

      if (!node || !row || keys.some((dragged) => row.key === dragged || row.key.startsWith(`${dragged}/`))) {
        return;
      }

      const box = node.getBoundingClientRect();
      const share = (moved.clientY - box.top) / box.height;
      const isContainer = row.key.startsWith(PLAYER_KEY) || row.entry?.node.kind === 'group';
      const where = row.key.startsWith(PLAYER_KEY) || (isContainer && share > 0.25 && share < 0.75) ? 'inside' : share < 0.5 ? 'before' : 'after';

      node.classList.add(`drop-${where}`);
      drop = { target: row.key, where };
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      clear();
      if (isDragging) {
        const swallow = (click: Event) => click.stopImmediatePropagation();

        tree.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => {
          tree.removeEventListener('click', swallow, { capture: true });
          if (drop) {
            host.drop(keys, drop.target, drop.where);
          }
        });
      }
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  search.addEventListener('input', () => {
    tree.scrollTop = 0;
    update();
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      tree.focus();
      cursor = rows.find((row) => !row.key.startsWith(PLAYER_KEY))?.key;
      renderRows();
    }
  });
  players.onchange = () => {
    player = players.value === '' ? undefined : Number(players.value);
    tree.scrollTop = 0;
    update();
  };
  problemsButton.onclick = () => host.showProblems();
  new ResizeObserver(renderRows).observe(tree);

  return {
    element: root,
    update,
    reveal(key) {
      const path = key.split('/').map(Number);

      closedPlayers.delete(path[0]);
      for (let length = 2; length < path.length; length++) {
        open.add(toPathKey(path.slice(0, length)));
      }
      cursor = key;
      rows = listRows();

      const at = rows.findIndex((row) => row.key === key);

      if (at >= 0) {
        scrollTo(at);
      }
      renderRows();
    },
    getPlayer: () => player,
    select(keys) {
      marked.clear();
      if (keys.length > 1) {
        keys.forEach((key) => marked.add(key));
      }
      renderRows();
    },
    focusSearch() {
      search.focus();
      search.select();
    },
  };
};
