import type { SceneFrame } from './sceneFrame';
import { drawOnce, drawOne, within } from './sceneFrame';
import type { Random } from '../noise';
import { STANDING_STONES, TOMBS, type RuinKit, type WallPiece } from './sceneKits';

export type RuinLook = 'hamlet' | 'strewn' | 'town' | 'keep' | 'hall' | 'avenue' | 'graveyard' | 'stoneCircle' | 'remnant';

export interface RuinLookRule {
  weight: number;
  room: number;
  reach: number;
  isGrand?: boolean;
  isRemnant?: boolean;
}

export const RUIN_LOOKS: Readonly<Record<RuinLook, RuinLookRule>> = {
  town: { weight: 2, room: 120, reach: 330, isGrand: true },
  keep: { weight: 2.5, room: 120, reach: 230, isGrand: true },
  hall: { weight: 2, room: 110, reach: 150 },
  avenue: { weight: 1.2, room: 60, reach: 200 },
  graveyard: { weight: 1.5, room: 90, reach: 130 },
  stoneCircle: { weight: 1.5, room: 90, reach: 100 },
  hamlet: { weight: 4, room: 90, reach: 240 },
  strewn: { weight: 4, room: 60, reach: 130 },
  remnant: { weight: 4, room: 40, reach: 60, isRemnant: true },
};

const BLOCK_SINK: readonly [number, number] = [-14, 0];

const SWAY = 0.07;

const OVERRUN = 20;

const PLOT_ACROSS = 112;
const PLOT_DOWN = 170;

const KEEP_WALLS = 5;
const VILLAGE_WALLS = 6;

const ROW_COLUMNS = 4;

const MOST_WALLED_PLOTS = 2;

const TOWN_SHARE = 0.75;
const KEEP_SHARE = 0.75;

const turnSquare = (random: Random): number => (Math.floor(random.next() * 4) * Math.PI) / 2 + (random.next() - 0.5) * 2 * SWAY;

export const listRuinLooks = (kit: RuinKit, has: (template: string) => boolean): RuinLook[] => {
  const isFit: Readonly<Record<RuinLook, boolean>> = {
    town: kit.buildings.length >= 3,
    keep: kit.walls.length >= KEEP_WALLS,
    hall: kit.blocks.length > 0 && (kit.walls.length >= KEEP_WALLS || kit.columns.length >= ROW_COLUMNS),
    avenue: kit.columns.length >= ROW_COLUMNS,
    graveyard: has(TOMBS.tomb) && (has(TOMBS.headstone) || TOMBS.posts.some(has)),
    stoneCircle: STANDING_STONES.some(has),
    hamlet: kit.walls.length + kit.blocks.length > 1,
    strewn: kit.walls.length + kit.blocks.length > 1,
    remnant: kit.walls.length + kit.blocks.length > 1,
  };

  return (Object.keys(RUIN_LOOKS) as RuinLook[]).filter((look) => isFit[look]);
};

const isRoomy = (frame: SceneFrame, offsets: readonly (readonly [number, number])[], share: number): boolean =>
  offsets.filter(([x, y]) => frame.isFree(x, y)).length >= offsets.length * share;

export const layRuinLook = (look: RuinLook, frame: SceneFrame, kit: RuinKit, room: number, has: (template: string) => boolean): boolean => {
  switch (look) {
    case 'town':
      return layTown(frame, kit);
    case 'keep':
      return layKeep(frame, kit);
    case 'hall':
      return layHall(frame, kit);
    case 'avenue':
      return layAvenue(frame, kit);
    case 'graveyard':
      return layGraveyard(frame, kit, has);
    case 'stoneCircle':
      return layStoneCircle(frame, STANDING_STONES.filter(has));
    case 'strewn':
      return layStrewn(frame, kit);
    case 'remnant':
      return layRemnant(frame, kit);
    default:
      return layHamlet(frame, kit, room);
  }
};

const layWall = (frame: SceneFrame, piece: WallPiece, x: number, y: number, along: number) =>
  frame.lay(piece.template, x, y, along - (piece.axis === 'y' ? Math.PI / 2 : 0) + (frame.random.next() < 0.5 ? Math.PI : 0));

const drawRun = (frame: SceneFrame, walls: readonly WallPiece[], length: number): WallPiece[] => {
  const fitting = walls.filter((piece) => piece.length <= length + OVERRUN);
  const run: WallPiece[] = [];

  for (let filled = 0; fitting.length; ) {
    const piece = drawOne(walls, frame)!;

    if (filled + piece.length > length + OVERRUN) {
      if (run.length) {
        break;
      }
      continue;
    }
    run.push(piece);
    filled += piece.length;
  }
  return run;
};

const layRun = (frame: SceneFrame, walls: readonly WallPiece[], [x, y]: readonly [number, number], length: number, along: number, standing: number) => {
  const run = drawRun(frame, walls, length);
  const total = run.reduce((sum, piece) => sum + piece.length, 0);
  const fallen = total * (1 - standing) * 2 * frame.random.next();
  const from = frame.random.next() * (total - fallen);
  let at = 0;
  let stood = 0;

  for (const piece of run) {
    const middle = at + piece.length / 2;

    if (middle < from || middle > from + fallen) {
      stood += layWall(frame, piece, x + Math.cos(along) * (middle - total / 2), y + Math.sin(along) * (middle - total / 2), along) ? 1 : 0;
    }
    at += piece.length;
  }
  return stood;
};

const layWalls = (frame: SceneFrame, kit: RuinKit, [x, y]: readonly [number, number], [across, down]: readonly [number, number], share: number, open: number) => {
  for (let side = 0; side < 4; side++) {
    const isAcross = side % 2 === 0;
    const offset = (isAcross ? down : across) * (side < 2 ? 1 : -1);

    if (side !== open) {
      layRun(frame, kit.walls, isAcross ? [x, y + offset] : [x + offset, y], 2 * (isAcross ? across : down), isAcross ? 0 : Math.PI / 2, share);
    }
  }
};

const getHouseSize = (frame: SceneFrame, kit: RuinKit): [number, number] => {
  const least = Math.min(...kit.walls.map(({ length }) => length)) / 2;

  return [Math.max(least, 60 + frame.random.next() * 30), Math.max(least, 45 + frame.random.next() * 25)];
};

const layRuinedHouse = (frame: SceneFrame, kit: RuinKit, x: number, y: number) => {
  const { random } = frame;
  const [across, down] = getHouseSize(frame, kit);

  layWalls(frame, kit, [x, y], [across, down], 0.8, Math.floor(random.next() * 4));
  if (random.next() < 0.6) {
    frame.lay(drawOne(kit.columns, frame), x + (random.next() - 0.5) * across, y + (random.next() - 0.5) * down, turnSquare(random), { z: Math.round(within(BLOCK_SINK, random.next())) });
  }
  layRubble(frame, kit, x, y, Math.min(across, down) / 2, 1);
};

const layRubble = (frame: SceneFrame, kit: RuinKit, x: number, y: number, reach: number, count: number) => {
  for (let each = 0; each < count; each++) {
    const angle = frame.random.next() * Math.PI * 2;
    const distance = Math.sqrt(frame.random.next()) * reach;

    frame.lay(drawOnce(kit.rubble, frame), x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, frame.random.next() * Math.PI * 2, { z: 0 });
  }
};

const layHamlet = (frame: SceneFrame, kit: RuinKit, room: number): boolean => {
  const { random } = frame;

  if (kit.walls.length >= 2) {
    layRuinedHouse(frame, kit, 0, 0);
    const houses = kit.walls.length < VILLAGE_WALLS ? 0 : room > 170 ? 2 : room > 125 ? 1 : 0;
    const side = random.next() < 0.5 ? 1 : -1;

    if (houses > 0) {
      layRuinedHouse(frame, kit, side * (185 + random.next() * 25), (random.next() - 0.5) * 50);
    }
    if (houses > 1) {
      layRuinedHouse(frame, kit, (random.next() - 0.5) * 60, -side * (160 + random.next() * 25));
    }
    frame.lay(drawOne(kit.blocks, frame), -side * (105 + random.next() * 25), side * (80 + random.next() * 25), Math.floor(random.next() * 4) * (Math.PI / 2) + (random.next() - 0.5) * 0.6, {
      z: Math.round(within(BLOCK_SINK, random.next())),
    });
    return true;
  }
  const blocks = 3 + Math.floor(random.next() * 3);
  let laid = 0;

  for (let each = 0; each < blocks; each++) {
    const angle = ((each + random.next() * 0.5) / blocks) * Math.PI * 2;
    const reach = 60 + random.next() * 45;
    const turn = random.next() < 0.25 ? random.next() * Math.PI * 2 : turnSquare(random);

    laid += frame.lay(drawOne(kit.blocks, frame), Math.cos(angle) * reach, Math.sin(angle) * reach, turn) ? 1 : 0;
  }
  for (let each = 0; each < 4; each++) {
    if (random.next() < 0.7) {
      frame.lay(drawOne(kit.columns, frame), (each - 1.5) * 36, 0, 0);
    }
  }
  layRubble(frame, kit, 0, 0, 60, 2);
  return laid > 0;
};

const layTown = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const columns = 5;
  const rows = 3;
  const plots = Array.from({ length: rows * columns }, (_, at): [number, number] => [((at % columns) - (columns - 1) / 2) * PLOT_ACROSS, (Math.floor(at / columns) - (rows - 1) / 2) * PLOT_DOWN]);
  let stood = 0;
  let walled = 0;

  if (!isRoomy(frame, plots, TOWN_SHARE)) {
    return false;
  }
  for (const [across, down] of plots) {
    const x = across + (random.next() - 0.5) * 10;
    const y = down + (random.next() - 0.5) * 16;

    if (!across && !down) {
      laySquare(frame, kit, x, y);
      continue;
    }
    const fade = Math.max(Math.abs(across) / ((columns / 2) * PLOT_ACROSS), Math.abs(down) / ((rows / 2) * PLOT_DOWN));
    const pick = random.next() + fade * 0.25;

    if (pick >= 0.76 && pick < 0.96 && kit.walls.length >= 2 && walled < MOST_WALLED_PLOTS) {
      layWalls(frame, kit, [x, y], [48, 42], 0.8, Math.floor(random.next() * 4));
      walled++;
    } else if (pick < 0.96) {
      stood += frame.lay(drawOne(kit.buildings, frame), x, y, turnSquare(random)) ? 1 : 0;
    } else if (pick < 1.08) {
      frame.lay(drawOne(kit.columns, frame), x, y, turnSquare(random));
      layRubble(frame, kit, x, y, 30, 1);
    }
  }
  return stood > 2;
};

const laySquare = (frame: SceneFrame, kit: RuinKit, x: number, y: number) => {
  const { random } = frame;

  frame.lay(drawOne(kit.statues, frame), x, y, turnSquare(random));
  for (let each = 0; each < 8; each++) {
    const angle = (each / 8) * Math.PI * 2;

    if (random.next() < 0.65) {
      frame.lay(drawOne(kit.columns, frame), x + Math.cos(angle) * 48, y + Math.sin(angle) * 48, angle);
    }
  }
};

const layKeep = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const across = 150 + random.next() * 45;
  const down = 130 + random.next() * 35;
  const towers = kit.blocks.length ? kit.blocks : kit.columns;

  const corners = ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).map(([x, y]): [number, number] => [x * (across + 8), y * (down + 8)]);

  if (!isRoomy(frame, corners, KEEP_SHARE)) {
    return false;
  }
  layWalls(frame, kit, [0, 0], [across, down], 0.82, 3);
  for (const hand of [-1, 1]) {
    layRun(frame, kit.walls, [-across, hand * (down / 2 + 22)], down - 44, Math.PI / 2, 1);
  }
  for (const [x, y] of corners) {
    if (random.next() < 0.75) {
      frame.lay(drawOne(towers, frame), x, y, turnSquare(random));
    }
  }
  const hasHall = frame.lay(drawOne(kit.buildings.length ? kit.buildings : towers, frame), across * 0.4, 0, turnSquare(random));

  layRubble(frame, kit, 0, 0, across * 0.6, 2);
  return hasHall;
};

const layHall = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const length = 140 + random.next() * 70;
  const end = length / 2;
  const hasArcades = kit.walls.length >= KEEP_WALLS;
  let stood = 0;

  for (const hand of [-1, 1]) {
    if (hasArcades) {
      stood += layRun(frame, kit.walls, [0, hand * 52], length, 0, 0.75);
      continue;
    }
    for (let along = -end; along <= end; along += 42) {
      if (random.next() < 0.75) {
        stood += frame.lay(drawOne(kit.columns, frame), along, hand * 46, turnSquare(random)) ? 1 : 0;
      }
    }
  }
  stood += frame.lay(drawOne(kit.buildings.length ? kit.buildings : kit.blocks, frame), end + 48, 0, turnSquare(random)) ? 2 : 0;
  frame.lay(drawOne(kit.statues, frame), end - 8, 0, Math.PI);
  for (let each = 0; each < 2; each++) {
    frame.lay(drawOne(kit.columns, frame), (random.next() - 0.5) * length * 0.8, (random.next() - 0.5) * 50, random.next() * Math.PI * 2, { z: Math.round(within(BLOCK_SINK, random.next())) });
  }
  layRubble(frame, kit, 0, 0, end * 0.6, 2);
  return stood > 2;
};

const layAvenue = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const pairs = Math.min(kit.columns.length, 4 + Math.floor(random.next() * 3));
  let stood = 0;

  for (let each = 0; each < pairs; each++) {
    const template = drawOne(kit.columns, frame);

    for (const hand of [-1, 1]) {
      if (random.next() < 0.65) {
        stood += frame.lay(template, (each - (pairs - 1) / 2) * 62, hand * 32, turnSquare(random)) ? 1 : 0;
      }
    }
  }
  frame.lay(drawOne(kit.statues, frame), ((pairs - 1) / 2) * 62 + 48, 0, Math.PI);
  layRubble(frame, kit, 0, 0, 110, 1);
  return stood > 2;
};

const layGraveyard = (frame: SceneFrame, kit: RuinKit, has: (template: string) => boolean): boolean => {
  const { random } = frame;
  const rows = 2 + Math.floor(random.next() * 2);
  const posts = TOMBS.posts.filter(has);
  const headstone = has(TOMBS.headstone) ? TOMBS.headstone : undefined;
  let stood = frame.lay(TOMBS.tomb, -110, 0, 0) ? 1 : 0;

  for (const hand of [-1, 1]) {
    frame.lay(drawOne(kit.statues.length ? kit.statues : kit.columns, frame), -100, hand * 52, 0);
  }
  for (let row = 0; row < rows; row++) {
    for (let each = 0; each < 5; each++) {
      const [x, y] = [row * 48 - 40, (each - 2) * 34];

      if (random.next() < 0.75) {
        const isPost = !headstone || (posts.length > 0 && random.next() < 0.12);

        stood += frame.lay(isPost ? drawOne(posts, frame) : headstone, x, y, (random.next() - 0.5) * 0.3, { z: 0 }) ? 1 : 0;
      }
    }
  }
  return stood > 3;
};

const layStoneCircle = (frame: SceneFrame, stones: readonly string[]): boolean => {
  const { random } = frame;
  const count = 7 + Math.floor(random.next() * 4);
  const reach = 62 + random.next() * 22;
  let stood = 0;

  for (let each = 0; each < count; each++) {
    const angle = (each / count) * Math.PI * 2;

    if (random.next() < 0.85) {
      stood += frame.lay(drawOne(stones, frame), Math.cos(angle) * reach, Math.sin(angle) * reach, angle, { z: Math.round(within([-6, 0], random.next())) }) ? 1 : 0;
    }
  }
  if (random.next() < 0.6) {
    frame.lay(drawOne(stones, frame), 0, 0, random.next() * Math.PI * 2);
  }
  return stood > 3;
};

const layStrewn = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const standing = [...kit.walls.map(({ template }) => template), ...kit.blocks];
  const count = 5 + Math.floor(random.next() * 4);
  let stood = 0;

  for (let each = 0; each < count; each++) {
    const angle = random.next() * Math.PI * 2;
    const isMiddle = each < 3;
    const reach = (18 + random.next() ** 0.8 * (RUIN_LOOKS.strewn.reach - 18)) * (isMiddle ? 0.5 : 1);
    const turn = random.next() < 0.6 ? turnSquare(random) : random.next() * Math.PI * 2;
    const template = (!isMiddle && drawOnce(kit.columns, frame)) || drawOnce(standing, frame);

    stood += frame.lay(template, Math.cos(angle) * reach, Math.sin(angle) * reach, turn, { z: Math.round(within(BLOCK_SINK, random.next())) }) ? 1 : 0;
  }
  layRubble(frame, kit, 0, 0, 70, 2);
  return stood > 3;
};

const layRemnant = (frame: SceneFrame, kit: RuinKit): boolean => {
  const { random } = frame;
  const wall = kit.walls.length && random.next() < 0.75 ? drawOne(kit.walls, frame) : undefined;
  let stood = 0;

  if (wall) {
    stood += layWall(frame, wall, 0, 0, 0) ? 1 : 0;
  } else {
    stood += frame.lay(drawOne(kit.blocks, frame), 0, 0, turnSquare(random), { z: Math.round(within(BLOCK_SINK, random.next())) }) ? 1 : 0;
  }
  if (random.next() < 0.7) {
    stood += frame.lay(drawOne(kit.columns, frame), 26 + random.next() * 20, 18 + random.next() * 14, turnSquare(random)) ? 1 : 0;
  }
  layRubble(frame, kit, 0, 0, 30, 1);
  return stood > 0;
};
