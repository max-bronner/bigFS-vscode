import { l10n } from '../../core/l10n';
import { formatBitNames } from './scriptSites';
import { DOWN, HIT, OVER, UP } from './buttonState';
import { describeOrigin, getComponentName, getInstanceName } from './componentNames';
import type { Instance } from './instance';
import type { PageMovie } from './protocol';
import { resolve, toMovieKey } from './resolve';
import { buildDisplayList } from './timeline';
import { listStaticChildren } from './staticChildren';
import type { StaticChild } from './staticChildren';
import { TYPE_NAMES } from './typeNames';

export type HiddenReason = 'frame' | 'removed' | 'state' | 'hit' | 'alpha' | 'script' | 'empty' | 'inside';

export interface RevealStep {
  path: string;
  frame?: number;
  state?: number;
}

export interface LayerRow {
  path: string;
  level: number;
  name: string;
  detail: string;
  hasChildren: boolean;
  isOpen: boolean;
  isHidden: boolean;
  reason?: HiddenReason;
  when?: { frame?: number; states?: number };
  isImported: boolean;
  movie: PageMovie;
  id: number;
  reveal?: { path: string; steps: RevealStep[] };
}

const MAX_ROWS = 1500;

const MAX_LEVELS = 24;

const MAX_VISITS = 20000;

const STATE_NAMES: [string, number][] = [
  ['up', UP],
  ['over', OVER],
  ['down', DOWN],
  ['hit', HIT],
];

export const describeHidden = (row: Pick<LayerRow, 'reason' | 'when'>): string => {
  switch (row.reason) {
    case 'frame':
      return l10n.t('Hidden: not on the current frame (placed on frame {0})', row.when?.frame ?? 0);
    case 'removed':
      return l10n.t('Hidden: taken off the stage by a script');
    case 'state':
      return l10n.t('Hidden: another button state (shown when {0})', formatBitNames(row.when?.states ?? 0, STATE_NAMES));
    case 'hit':
      return l10n.t('Hidden: the button\'s hit area, never drawn');
    case 'alpha':
      return l10n.t('Hidden: alpha 0');
    case 'script':
      return l10n.t('Hidden: set invisible by a script');
    case 'empty':
      return l10n.t('Hidden: empty, nothing in it now');
    case 'inside':
      return l10n.t('Hidden: inside a hidden item');
    default:
      return '';
  }
};

const isContainer = (instance: Instance) => ['sprite', 'movie', 'button'].includes(instance.character?.type ?? '');

const reasonOf = (instance: Instance): HiddenReason | undefined =>
  instance.visible === false
    ? 'script'
    : instance.parent && instance.alpha === 0
      ? 'alpha'
      : instance.parent && isContainer(instance) && !instance.children.size
        ? 'empty'
        : undefined;

type Node =
  | { kind: 'live'; instance: Instance }
  | { kind: 'record'; child: StaticChild; movie: PageMovie; reveal: NonNullable<LayerRow['reveal']>; isRemoved: boolean };

const getRecords = (
  movie: PageMovie,
  id: number,
  path: string,
  steps: RevealStep[],
  parent: Instance | undefined,
): Node[] => {
  const onFrame = parent && parent.character?.type !== 'button' ? buildDisplayList(parent.frames, parent.frame) : [];

  return listStaticChildren(movie, id).flatMap((child): Node[] => {
    const shown = parent?.children.get(child.key);

    if (shown && shown.placed === child.id) {
      return [];
    }

    const step: RevealStep | undefined =
      child.states !== undefined
        ? child.state === undefined
          ? undefined
          : { path, state: child.state }
        : { path, frame: child.frame ?? 0 };

    return [
      {
        kind: 'record',
        isRemoved: onFrame.some((each) => String(each.depth) === child.key && each.character === child.id),
        child,
        movie,
        reveal: {
          path: step ? `${path}/${child.key}` : path,
          steps: step ? [...steps, step] : steps,
        },
      },
    ];
  });
};

const depthOf = (node: Node): number =>
  Number(
    (node.kind === 'live' ? node.instance.path.slice(node.instance.path.lastIndexOf('/') + 1) : node.child.key).replace(/^b/, ''),
  );

export const listLayerRows = (
  root: Instance,
  shown: PageMovie,
  isOpen: (path: string) => boolean,
  needle = '',
): LayerRow[] => {
  const rows: LayerRow[] = [];
  const wanted = needle.toLowerCase();
  let visits = 0;

  const describe = (node: Node, level: number, path: string, isInside: boolean) => {
    if (node.kind === 'live') {
      const { instance } = node;
      const records = instance.id >= 0 ? getRecords(instance.movie, instance.id, instance.path, [], instance) : [];
      const reason = isInside ? 'inside' : reasonOf(instance);
      const row: LayerRow = {
        path,
        level,
        name:
          level || toMovieKey(instance.movie.name) !== toMovieKey(shown.name) ? getInstanceName(instance) : shown.name,
        detail: level ? describeOrigin(instance, shown) : '',
        hasChildren: instance.children.size + records.length > 0,
        isOpen: false,
        isHidden: !!reason,
        reason,
        isImported: instance.movie !== shown,
        movie: instance.movie,
        id: instance.id,
      };

      return {
        row,
        children: (): Node[] =>
          [...[...instance.children.values()].map((each): Node => ({ kind: 'live', instance: each })), ...records].sort(
            (a, b) => depthOf(a) - depthOf(b),
          ),
      };
    }

    const { child, movie, reveal } = node;
    const found = resolve(movie, child.id);
    const origin = found ? `${TYPE_NAMES[found.character.type]}${found.movie === shown ? '' : l10n.t(' · from {0}', found.movie.name)}` : l10n.t('not found');
    const reason: HiddenReason = isInside
      ? 'inside'
      : child.states !== undefined
        ? child.states === HIT
          ? 'hit'
          : 'state'
        : node.isRemoved
          ? 'removed'
          : 'frame';
    const inside = found ? listStaticChildren(found.movie, found.id) : [];
    const row: LayerRow = {
      path,
      level,
      name: child.name ?? getComponentName(movie, child.id),
      detail: origin,
      hasChildren: inside.length > 0,
      isOpen: false,
      isHidden: true,
      reason,
      when: { frame: child.frame, states: child.states },
      isImported: (found?.movie ?? movie) !== shown,
      movie,
      id: child.id,
      reveal,
    };

    return {
      row,
      children: (): Node[] => (found ? getRecords(found.movie, found.id, reveal.path, reveal.steps, undefined) : []),
    };
  };

  const visit = (node: Node, level: number, path: string, isInside: boolean): boolean => {
    if (rows.length >= MAX_ROWS || visits++ >= MAX_VISITS || level > MAX_LEVELS) {
      return false;
    }

    const { row, children } = describe(node, level, path, isInside);
    const open = row.hasChildren && (!!wanted || isOpen(path));
    const at = rows.length;

    row.isOpen = open;
    rows.push(row);

    let isFound = !wanted || `${row.name} ${row.detail}`.toLowerCase().includes(wanted);

    if (open) {
      const hidesBelow = isInside || (row.isHidden && row.reason !== 'empty');

      for (const child of children()) {
        const key = child.kind === 'live' ? child.instance.path : `${path}/${child.child.key}~${child.child.id}`;

        isFound = visit(child, level + 1, key, hidesBelow) || isFound;
      }
    }
    if (!isFound) {
      rows.length = at;
    }
    return isFound;
  };

  visit({ kind: 'live', instance: root }, 0, root.path, false);
  return rows;
};

export const signLayerRows = (rows: LayerRow[]): string =>
  rows.map((row) => `${row.path}\t${row.name}\t${row.detail}\t${row.reason ?? ''}\t${+row.isOpen}${+row.hasChildren}`).join('\n');
