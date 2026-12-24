import type { PageMovie } from './protocol';

export interface PageState {
  movie?: PageMovie;
  library: Map<string, PageMovie>;
  selected: number;
  frame: number;
  tick: number;
  textures: Map<string, HTMLCanvasElement>;
  inspected?: string;
  multi?: { primary: string; paths: string[] };
  hidden: Set<string>;
  locked: Set<string>;
  clipboard: { items: number; script?: number };
  run: number;
  entered?: string;
  flash?: string;
  showUses?: boolean;
  drafts: Map<number, string>;
  cards: Map<string, boolean>;
}

export const state: PageState = {
  library: new Map(),
  selected: 0,
  frame: 0,
  tick: 0,
  run: 0,
  textures: new Map(),
  drafts: new Map(),
  cards: new Map(),
  hidden: new Set(),
  locked: new Set(),
  clipboard: { items: 0 },
};

export const movie = (): PageMovie => state.movie!;
