import type { Vec3 } from '../../formats/w3d/w3dPose';

export const SHAPE_VERTEX_FLOATS = 7;
const CIRCLE_SEGMENTS = 40;
const CIRCLE_WIDTH = 1.6;
const CIRCLE_LIFT = 0.6;
const POST_HALF_WIDTH = 1.5;
const POST_HEIGHT = 30;
const RING_HEIGHT = 20;
const RING_RADIUS = 10;
const RING_WIDTH = 3;
const POST_COLOUR = [0.55, 0.42, 0.28];
const RING_COLOURS = [
  [0.85, 0.12, 0.1],
  [0.95, 0.93, 0.88],
];

type Colour = readonly number[];

const pushVertex = (out: number[], [x, y, z]: Vec3, [r, g, b]: Colour, alpha: number) => out.push(x, y, z, r, g, b, alpha);

const pushQuad = (out: number[], corners: [Vec3, Vec3, Vec3, Vec3], colour: Colour, alpha: number) => {
  for (const at of [0, 1, 2, 0, 2, 3]) {
    pushVertex(out, corners[at], colour, alpha);
  }
};

export const addGroundCircle = (
  out: number[],
  [cx, cy]: Vec3,
  radius: number,
  colour: Colour,
  groundHeight: (x: number, y: number) => number,
  alpha = 1,
): void => {
  const inner = Math.max(radius - CIRCLE_WIDTH, 0);
  const pointAt = (step: number, r: number): Vec3 => {
    const angle = (step / CIRCLE_SEGMENTS) * Math.PI * 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;

    return [x, y, groundHeight(x, y) + CIRCLE_LIFT];
  };

  for (let step = 0; step < CIRCLE_SEGMENTS; step++) {
    pushQuad(out, [pointAt(step, inner), pointAt(step, radius), pointAt(step + 1, radius), pointAt(step + 1, inner)], colour, alpha);
  }
};

const STREAK_LENGTH = 15;
const STREAK_WIDTH = 1.2;
const STREAK_COLOUR = [0.95, 0.92, 0.82];

export const addStreak = (out: number[], [x, y, z]: Vec3, direction: Vec3): void => {
  const length = Math.hypot(...direction) || 1;
  const [fx, fy, fz] = direction.map((axis) => axis / length);
  const tail: Vec3 = [x - fx * STREAK_LENGTH, y - fy * STREAK_LENGTH, z - fz * STREAK_LENGTH];
  const sideLength = Math.hypot(fy, fx) || 1;
  const side: Vec3 = [(-fy / sideLength) * STREAK_WIDTH, (fx / sideLength) * STREAK_WIDTH, 0];
  const up: Vec3 = [0, 0, STREAK_WIDTH];

  for (const [ox, oy, oz] of [side, up]) {
    pushQuad(
      out,
      [
        [x - ox / 2, y - oy / 2, z - oz / 2],
        [x + ox / 2, y + oy / 2, z + oz / 2],
        [tail[0] + ox / 2, tail[1] + oy / 2, tail[2] + oz / 2],
        [tail[0] - ox / 2, tail[1] - oy / 2, tail[2] - oz / 2],
      ],
      STREAK_COLOUR,
      1,
    );
  }
};

export const addDummy = (out: number[], [x, y, z]: Vec3, angle: number, alpha = 1, tint: Colour = [1, 1, 1]): void => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const place = (dx: number, dy: number, dz: number): Vec3 => [x + dx * c - dy * s, y + dx * s + dy * c, z + dz];
  const shade = (colour: Colour, light: number) => colour.map((channel, at) => channel * light * tint[at]);
  const w = POST_HALF_WIDTH;
  const sides: [number, number, number, number, number][] = [
    [w, -w, w, w, 1],
    [w, w, -w, w, 0.8],
    [-w, w, -w, -w, 0.6],
    [-w, -w, w, -w, 0.75],
  ];

  for (const [ax, ay, bx, by, light] of sides) {
    pushQuad(
      out,
      [place(ax, ay, 0), place(bx, by, 0), place(bx, by, POST_HEIGHT), place(ax, ay, POST_HEIGHT)],
      shade(POST_COLOUR, light),
      alpha,
    );
  }
  pushQuad(out, [place(w, -w, POST_HEIGHT), place(w, w, POST_HEIGHT), place(-w, w, POST_HEIGHT), place(-w, -w, POST_HEIGHT)], shade(POST_COLOUR, 1), alpha);
  for (let band = 0; band < 2; band++) {
    const outer = RING_RADIUS - band * RING_WIDTH;
    const inner = outer - RING_WIDTH;

    for (let step = 0; step < CIRCLE_SEGMENTS; step++) {
      const a0 = (step / CIRCLE_SEGMENTS) * Math.PI * 2;
      const a1 = ((step + 1) / CIRCLE_SEGMENTS) * Math.PI * 2;
      const at = (a: number, r: number) => place(0.1, Math.cos(a) * r, RING_HEIGHT + Math.sin(a) * r);

      pushQuad(out, [at(a0, inner), at(a0, outer), at(a1, outer), at(a1, inner)], shade(RING_COLOURS[band], 1), alpha);
    }
  }
};
