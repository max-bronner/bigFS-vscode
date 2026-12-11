import { getTextKey } from './aptText';
import { parseSpriteFrames } from './aptMovie';
import type { AptMovie, ConstItem, Frame } from './aptMovie';
import { createScriptReader } from './text/movieText';

const SURFACE_VARIABLES = ['_type', '_Load', '_Init', '_RenderObj', '_imageName', '_imageMap', '_MovieName', '_AnimMode'];

const LIST_MAX = 500;

export interface LabelPlace {
  timeline: number;
  frame: number;
  label: string;
}

export interface ScriptJump {
  target: string;
  label: string;
  call: string;
}

export interface AptConnections {
  textKeys: string[];
  labels: string[];
  gameCodes: string[];
  commands: string[];
  externs: string[];
  surfaces: Map<string, string[]>;
  movies: string[];
  layouts: string[];
  functions: string[];
  fonts: string[];
  frameLabels: LabelPlace[];
  jumps: ScriptJump[];
  blocks: number;
  unreadBlocks: number;
}

const addUnique = <T>(list: T[], value: T, key: (value: T) => string = String) => {
  if (list.length < LIST_MAX && !list.some((each) => key(each) === key(value))) {
    list.push(value);
  }
};

const listBlocks = (apt: Uint8Array, movie: AptMovie): { blocks: Set<number>; timelines: [number, Frame[]][] } => {
  const blocks = new Set<number>();
  const timelines: [number, Frame[]][] = [[0, movie.frames]];

  for (const character of movie.characters) {
    if (character?.type === 'sprite') {
      try {
        timelines.push([character.id, parseSpriteFrames(apt, character)]);
      } catch {
      }
    } else if (character?.type === 'button') {
      character.actions.forEach(({ block }) => blocks.add(block));
    }
  }
  for (const [, frames] of timelines) {
    for (const { items } of frames) {
      for (const item of items) {
        if (item.type === 'action' || item.type === 'initAction') {
          blocks.add(item.block);
        } else if (item.type === 'placeObject') {
          item.clipActions?.forEach(({ block }) => blocks.add(block));
        }
      }
    }
  }
  return { blocks, timelines };
};

const collectStrings = (connections: AptConnections, strings: Iterable<string>) => {
  for (const value of strings) {
    const key = getTextKey(value);

    if (key) {
      addUnique(connections.textKeys, key);
    } else if (/^[A-Z][A-Z0-9]+:[\w:]+$/.test(value) && !/^FSCommand:/i.test(value)) {
      addUnique(connections.labels, value);
    }
    for (const [layout] of value.matchAll(/[\w./\\-]+\.wnd\b/gi)) {
      addUnique(connections.layouts, layout, (each) => each.toLowerCase());
    }
  }
};

const readScript = (connections: AptConnections, text: string) => {
  const pick = (pattern: RegExp, list: string[]) => {
    for (const match of text.matchAll(pattern)) {
      addUnique(list, match[1].replace(/^`|`$/g, ''));
    }
  };

  pick(/\bGameCode\(\s*"([^"]*)"/gi, connections.gameCodes);
  pick(/\bgetURL\(\s*"FSCommand:([^"]*)"/gi, connections.commands);
  pick(/\bfscommand\(\s*"([^"]*)"/gi, connections.commands);
  pick(/\bextern\.(`[^`]+`|[A-Za-z_$][\w$]*)/g, connections.externs);
  pick(/\bGetExtern\(\s*"([^"]*)"/gi, connections.externs);
  pick(/\bloadMovie(?:Num)?\(\s*"([^"]+)"/gi, connections.movies);
  pick(/\bgetURL\(\s*"(?!FSCommand:)([^"]+)"/gi, connections.movies);
  pick(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g, connections.functions);
  pick(/([A-Za-z_$][\w$]*)\s*=\s*function\s*\(/g, connections.functions);

  for (const [, name, value] of text.matchAll(/(?:^|[\s.(])(_\w+)\s*=\s*"([^"]*)"/gm)) {
    const variable = SURFACE_VARIABLES.find((each) => each.toLowerCase() === name.toLowerCase());

    if (variable) {
      const values = connections.surfaces.get(variable) ?? [];

      addUnique(values, value);
      connections.surfaces.set(variable, values);
    }
  }
  for (const [, target, call, label] of text.matchAll(/(?:([\w$.`:]+)\.)?(gotoAndPlay|gotoAndStop)\(\s*"([^"]*)"\s*\)/g)) {
    addUnique(connections.jumps, { target: target ?? '', call, label }, (jump) => `${jump.target}|${jump.call}|${jump.label}`.toLowerCase());
  }
  collectStrings(
    connections,
    [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, value]) => value),
  );
};

export const readAptConnections = (apt: Uint8Array, movie: AptMovie, constants: readonly ConstItem[]): AptConnections => {
  const connections: AptConnections = {
    textKeys: [],
    labels: [],
    gameCodes: [],
    commands: [],
    externs: [],
    surfaces: new Map(),
    movies: [],
    layouts: [],
    functions: [],
    fonts: [],
    frameLabels: [],
    jumps: [],
    blocks: 0,
    unreadBlocks: 0,
  };
  const readBlock = createScriptReader(apt, [...constants]);
  const { blocks, timelines } = listBlocks(apt, movie);

  for (const character of movie.characters) {
    if (character?.type === 'editText') {
      collectStrings(connections, [character.text, character.variable].filter((value): value is string => !!value));
    } else if (character?.type === 'font' && character.name) {
      addUnique(connections.fonts, character.name);
    }
  }
  collectStrings(connections, constants.flatMap((item) => (item.kind === 'string' ? [item.value] : [])));
  for (const [timeline, frames] of timelines) {
    frames.forEach(({ items }, frame) =>
      items.forEach((item) => item.type === 'frameLabel' && connections.frameLabels.length < LIST_MAX && connections.frameLabels.push({ timeline, frame, label: item.label })),
    );
  }
  for (const block of blocks) {
    const script = readBlock(block);

    connections.blocks++;
    if (script.mode === 'listing') {
      connections.unreadBlocks++;
    }
    readScript(connections, script.text);
  }
  return connections;
};
