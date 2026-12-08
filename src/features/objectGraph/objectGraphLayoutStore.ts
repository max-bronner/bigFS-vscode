import type { Memento } from 'vscode';
import type { GraphLayoutState } from '../../webview/objectGraph/protocol';
import { isRecord } from '../../core/isRecord';

const STATE_KEY = 'bigfs.objectGraphLayouts';
const MAX_OBJECTS = 100;
const MAX_ENTRIES = 1000;
const MAX_PINNED = 100;
const PINNED_KEY = /^[a-z][a-z0-9_]*:[^\s:]{1,200}$/;

export interface ObjectGraphLayoutStore {
  get(layoutKey: string): GraphLayoutState;
  keep(layoutKey: string, layout: unknown): Thenable<void>;
}

export const readGraphLayoutState = (value: unknown): GraphLayoutState => {
  const layout: GraphLayoutState = { positions: {}, collapsed: {}, extended: {}, sections: {}, expanded: [] };

  if (!isRecord(value)) {
    return layout;
  }
  if (isRecord(value.positions)) {
    for (const [id, point] of Object.entries(value.positions).slice(0, MAX_ENTRIES)) {
      if (isRecord(point) && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        layout.positions[id] = { x: point.x as number, y: point.y as number };
      }
    }
  }
  for (const key of ['collapsed', 'extended', 'sections'] as const) {
    const choices = value[key];

    if (isRecord(choices)) {
      for (const [id, choice] of Object.entries(choices).slice(0, MAX_ENTRIES)) {
        if (typeof choice === 'boolean') {
          layout[key][id] = choice;
        }
      }
    }
  }
  if (Array.isArray(value.expanded)) {
    layout.expanded = value.expanded
      .filter((key): key is string => typeof key === 'string' && key.length < 512)
      .slice(0, MAX_ENTRIES);
  }
  if (Array.isArray(value.pinned)) {
    const pinned = [...new Set(value.pinned.filter((key): key is string => typeof key === 'string' && PINNED_KEY.test(key)))];

    if (pinned.length) {
      layout.pinned = pinned.slice(0, MAX_PINNED);
    }
  }
  return layout;
};

export const createObjectGraphLayoutStore = (state: Memento): ObjectGraphLayoutStore => {
  const readAll = () => {
    const stored = state.get<unknown>(STATE_KEY);

    return isRecord(stored) ? stored : {};
  };

  return {
    get: (layoutKey) => readGraphLayoutState(readAll()[layoutKey]),
    keep: (layoutKey, layout) => {
      const all = { ...readAll() };

      delete all[layoutKey];
      all[layoutKey] = readGraphLayoutState(layout);

      const keys = Object.keys(all);

      for (const key of keys.slice(0, Math.max(0, keys.length - MAX_OBJECTS))) {
        delete all[key];
      }
      return state.update(STATE_KEY, all);
    },
  };
};
