import { l10n } from '../../core/l10n';
import type { MenuEntry } from '../shared/popupMenu';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { computeAlignment, listReorderSwaps } from './itemCommandMath';
import type { Alignment } from './itemCommandMath';
import { getVsCodeApi } from '../shared/vscodeApi';
import { parentPath } from './focus';
import type { Instance } from './instance';
import type { FromPage } from './protocol';
import { apply, invert, union } from './scene';
import { send } from './send';
import {
  findTargetTimeline,
  getDepth,
  getEditableSelection,
  getSelectedPaths,
  isHidden,
  isLocked,
  isOnTimeline,
  setSelection,
} from './selection';
import { absoluteOf, moveEdit } from './placement';
import { currentPlayer, measureInstanceBox, render } from './stage';
import { state } from './state';

const vscode = getVsCodeApi<FromPage>();

const DUPLICATE_OFFSET: [number, number] = [10, 10];

let refresh: () => void = () => {};

export const onSelectionChange = (show: () => void): void => {
  refresh = show;
};

const getSelectionSite = () => {
  const instances = getEditableSelection(currentPlayer());

  if (!instances.length) {
    return undefined;
  }

  const parent = instances[0].parent!;

  return { instances, parent, timeline: parent.id, frame: parent.frame, depths: instances.map(getDepth) };
};

const forget = (paths: string[]) => {
  for (const path of paths) {
    state.hidden.delete(path);
    state.locked.delete(path);
  }
};

const copy = (cut: boolean) => {
  const site = getSelectionSite();

  if (!site) {
    return false;
  }
  vscode.postMessage({ kind: 'copyItems', timeline: site.timeline, frame: site.frame, depths: site.depths, cut });
  if (cut) {
    forget(site.instances.map((each) => each.path));
    setSelection([]);
  }
  return true;
};

export const copySelection = (): boolean => copy(false);

export const cutSelection = (): boolean => copy(true);

export const pasteItems = (): boolean => {
  const target = findTargetTimeline(currentPlayer());

  if (!state.clipboard.items || !target) {
    return false;
  }
  vscode.postMessage({ kind: 'pasteItems', timeline: target.id, frame: target.frame });
  return true;
};

export const deleteSelection = (): boolean => {
  const site = getSelectionSite();

  if (!site) {
    return false;
  }
  forget(site.instances.map((each) => each.path));
  setSelection([]);
  send({ kind: 'removeInstances', timeline: site.timeline, frame: site.frame, depths: site.depths });
  return true;
};

export const duplicateSelection = (): boolean => {
  const site = getSelectionSite();

  if (!site) {
    return false;
  }
  send({ kind: 'duplicateInstances', timeline: site.timeline, frame: site.frame, depths: site.depths, offset: DUPLICATE_OFFSET });
  return true;
};

const copySymbolsOfSelection = (mode: 'symbol' | 'parts'): void => {
  const site = getSelectionSite();

  if (site) {
    const { timeline, frame, depths } = site;

    vscode.postMessage({ kind: 'copySymbol', mode, items: { timeline, frame, depths, offset: DUPLICATE_OFFSET } });
  }
};

const copyEntries = (run: (mode: 'symbol' | 'parts') => void, isEnabled: boolean): MenuEntry[] => [
  {
    label: l10n.t('Copy symbol'),
    title: l10n.t('Makes a new symbol you can change on its own. The parts inside are still shared.'),
    enabled: isEnabled,
    run: () => run('symbol'),
  },
  {
    label: l10n.t('Copy symbol and parts'),
    title: l10n.t('Makes a fully separate copy, including everything inside. Nothing you change shows in the original.'),
    enabled: isEnabled,
    run: () => run('parts'),
  },
];

export const duplicateEntries = (): MenuEntry[] => {
  const isEnabled = !!getSelectionSite();

  return [
    {
      label: l10n.t('Duplicate (linked)'),
      key: 'Ctrl+D',
      title: l10n.t('Places the same symbol again. Position, rotation and tint are its own; changes inside it show in both.'),
      enabled: isEnabled,
      run: () => void duplicateSelection(),
    },
    ...copyEntries(copySymbolsOfSelection, isEnabled),
  ];
};

export const symbolCopyEntries = (character: number): MenuEntry[] =>
  copyEntries((mode) => vscode.postMessage({ kind: 'copySymbol', mode, character }), true);

export const groupSelection = (): void => {
  const site = getSelectionSite();
  const box = site && union(site.instances.map(measureInstanceBox).filter((each) => !!each));

  if (!site) {
    return;
  }

  const corner = box ? apply(invert(absoluteOf(site.parent)), [box[0], box[1]]) : [0, 0];

  setSelection([]);
  send({
    kind: 'groupInstances',
    timeline: site.timeline,
    frame: site.frame,
    depths: site.depths,
    translate: [Math.round(corner[0]), Math.round(corner[1])],
  });
};

export const alignSelection = (alignment: Alignment): void => {
  const site = getSelectionSite();
  const measured = (site?.instances ?? []).flatMap((instance) => {
    const box = measureInstanceBox(instance);

    return box ? [{ instance, box }] : [];
  });

  if (!site || measured.length < 2) {
    return;
  }

  const parent = absoluteOf(site.parent);
  const offsets = computeAlignment(measured.map((each) => each.box), alignment);

  send({ kind: 'batch', edits: measured.map(({ instance }, index) => moveEdit(instance, ...offsets[index], parent)) });
};

export const reorderDepths = (fromPath: string, toPath: string): void => {
  const from = currentPlayer().find(fromPath);
  const to = currentPlayer().find(toPath);

  if (!isOnTimeline(from) || !isOnTimeline(to) || from.parent !== to.parent || isLocked(fromPath)) {
    return;
  }

  const parent = from.parent!;
  const depths = [...parent.children.values()].filter((each) => isOnTimeline(each)).map(getDepth);
  const swaps = listReorderSwaps(depths, getDepth(from), getDepth(to));

  if (swaps.length) {
    const base = parentPath(fromPath);
    const occupants = new Map(depths.map((depth) => [depth, depth]));

    for (const [a, b] of swaps) {
      const first = occupants.get(a)!;

      occupants.set(a, occupants.get(b)!);
      occupants.set(b, first);
    }
    for (const flags of [state.hidden, state.locked]) {
      const moved = [...occupants].filter(([, was]) => flags.has(`${base}/${was}`));

      occupants.forEach((was) => flags.delete(`${base}/${was}`));
      moved.forEach(([now]) => flags.add(`${base}/${now}`));
    }
    setSelection([`${base}/${getDepth(to)}`]);
    send({ kind: 'batch', edits: swaps.map(([a, b]): AptEdit => ({ kind: 'swapDepths', timeline: parent.id, a, b })) });
  }
};

export const toggleFlag = (flags: Set<string>, paths: string[]): void => {
  const on = !paths.every((path) => flags.has(path));

  for (const path of paths) {
    if (on) {
      flags.add(path);
    } else {
      flags.delete(path);
    }
  }
  refresh();
  render();
};

export const showAll = (): void => {
  state.hidden.clear();
  state.locked.clear();
  refresh();
  render();
};

const pasteClipScript = (instance: Instance, events: number) =>
  vscode.postMessage({ kind: 'pasteScript', to: { kind: 'clip', offset: instance.placedItem!, events } });

const describeBlocked = (paths: string[]): string => {
  const instance = currentPlayer().find(paths[0]);

  if (isLocked(paths[0])) {
    return l10n.t('Locked in the editor');
  }
  if (instance?.parent && instance.parent.movie !== state.movie) {
    return l10n.t('Belongs to {0}, change it there', instance.parent.movie.name);
  }
  if (instance?.parent?.character?.type === 'button') {
    return l10n.t('Part of a button, change it in the Character tab');
  }
  return l10n.t('Nothing here can be changed');
};

export const itemMenu = (): MenuEntry[] => {
  const paths = getSelectedPaths();
  const site = getSelectionSite();
  const count = site?.instances.length ?? 0;
  const only = count === 1 ? site!.instances[0] : undefined;
  const isHere = paths.length > 0 && paths.every(isHidden);
  const isHeld = paths.length > 0 && paths.every(isLocked);
  const align = (alignment: Alignment, label: string, least = 2): MenuEntry => ({
    label,
    enabled: count >= least,
    run: () => alignSelection(alignment),
  });
  const { script } = state.clipboard;

  return [
    ...(paths.length && !count ? [{ heading: describeBlocked(paths) }] : []),
    { label: l10n.t('Cut'), key: 'Ctrl+X', enabled: !!count, run: () => void cutSelection() },
    { label: l10n.t('Copy'), key: 'Ctrl+C', enabled: !!count, run: () => void copySelection() },
    {
      label: l10n.t('Paste'),
      key: 'Ctrl+V',
      enabled: !!state.clipboard.items && !!findTargetTimeline(currentPlayer()),
      run: () => void pasteItems(),
    },
    { label: l10n.t('Delete'), key: 'Del', enabled: !!count, run: () => void deleteSelection() },
    { heading: l10n.t('Duplicate') },
    ...duplicateEntries(),
    'separator',
    ...(script && only?.character?.type === 'sprite' && only.placedItem !== undefined
      ? [{ label: l10n.t('Paste clip script'), run: () => pasteClipScript(only, script) }, 'separator' as const]
      : []),
    {
      label: l10n.t('Group into sprite'),
      title: l10n.t('Moves the picked items into a new sprite placed where they are'),
      enabled: !!count,
      run: groupSelection,
    },
    { heading: l10n.t('Align') },
    align('left', l10n.t('Left edges')),
    align('centre', l10n.t('Horizontal centres')),
    align('right', l10n.t('Right edges')),
    align('top', l10n.t('Top edges')),
    align('middle', l10n.t('Vertical centres')),
    align('bottom', l10n.t('Bottom edges')),
    align('across', l10n.t('Distribute horizontally'), 3),
    align('down', l10n.t('Distribute vertically'), 3),
    'separator',
    {
      label: isHere ? l10n.t('Show') : l10n.t('Hide in editor'),
      enabled: !!paths.length,
      run: () => toggleFlag(state.hidden, paths),
    },
    {
      label: isHeld ? l10n.t('Unlock') : l10n.t('Lock'),
      enabled: !!paths.length,
      run: () => toggleFlag(state.locked, paths),
    },
    { label: l10n.t('Show and unlock all'), enabled: state.hidden.size + state.locked.size > 0, run: showAll },
  ];
};
