import { FINE_TURN, TURN_SNAP, buildDuplicateBatch, buildMoveBatch, buildRaiseBatch, buildTurnBatch } from './selectionEdits';
import type { DuplicateBatch, LabelledEdits } from './selectionEdits';
import type { ObjectView } from './protocol';

export type SelectKeyAction =
  | { kind: 'turn'; turn: number }
  | { kind: 'nudge'; delta: [number, number] }
  | { kind: 'raise'; dz: number }
  | { kind: 'delete' }
  | { kind: 'duplicate' }
  | { kind: 'frame' };

export type SelectKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> &
  Partial<Pick<KeyboardEvent, 'getModifierState'>>;

const TURN_KEYS = new Set(['[', ']', '{', '}']);

const isAltGraph = (event: SelectKey): boolean =>
  !!event.getModifierState?.('AltGraph') || (event.ctrlKey && event.altKey);

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

export const getSelectKeyAction = (event: SelectKey): SelectKeyAction | undefined => {
  if (isAltGraph(event)) {
    if (!TURN_KEYS.has(event.key)) {
      return undefined;
    }
  } else if (event.altKey) {
    return undefined;
  }

  const isCtrl = (event.ctrlKey || event.metaKey) && !isAltGraph(event);
  const arrow = ARROWS[event.key];

  if (isCtrl) {
    if (!arrow) {
      return undefined;
    }

    const step = event.shiftKey ? 10 : 1;

    return { kind: 'nudge', delta: [arrow[0] * step, arrow[1] * step] };
  }
  if (event.key === '[' || event.key === '{') {
    return { kind: 'turn', turn: event.shiftKey ? FINE_TURN : TURN_SNAP };
  }
  if (event.key === ']' || event.key === '}') {
    return { kind: 'turn', turn: event.shiftKey ? -FINE_TURN : -TURN_SNAP };
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    return { kind: 'raise', dz: (event.key === 'PageUp' ? 1 : -1) * (event.shiftKey ? 10 : 1) };
  }
  if (event.key === 'Delete') {
    return { kind: 'delete' };
  }
  if (event.key === 'Insert') {
    return { kind: 'duplicate' };
  }
  if (event.key === '.') {
    return { kind: 'frame' };
  }
  return undefined;
};

export const get2dSelectKeyAction = (event: SelectKey): SelectKeyAction | undefined => {
  const action = getSelectKeyAction(event);

  return action?.kind === 'delete' || action?.kind === 'frame' ? undefined : action;
};

export const buildKeyBatch = (
  action: SelectKeyAction,
  objects: readonly ObjectView[],
  indexes: readonly number[],
): LabelledEdits | DuplicateBatch | undefined => {
  switch (action.kind) {
    case 'turn':
      return buildTurnBatch(objects, indexes, action.turn);
    case 'nudge':
      return buildMoveBatch(objects, indexes, action.delta, { followGround: true });
    case 'raise':
      return buildRaiseBatch(objects, indexes, action.dz);
    case 'duplicate':
      return buildDuplicateBatch(objects, indexes);
    default:
      return undefined;
  }
};
