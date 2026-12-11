const enum Blend {
  None = 0,
  Normal = 1,
  Dominant = 2,
}

const LUMINANCE_WEIGHT = 1;
const EQUAL_COLOUR_TOLERANCE = 30;
const CENTRE_DIRECTION_BIAS = 4;
const DOMINANT_DIRECTION_THRESHOLD = 3.6;
const STEEP_DIRECTION_THRESHOLD = 2.2;

export type XbrzScale = 2 | 3 | 4;

const getDistance = (first: number, second: number): number => {
  if (first === second) {
    return 0;
  }
  const red = ((first >> 16) & 0xff) - ((second >> 16) & 0xff);
  const green = ((first >> 8) & 0xff) - ((second >> 8) & 0xff);
  const blue = (first & 0xff) - (second & 0xff);
  const luma = 0.2627 * red + 0.678 * green + 0.0593 * blue;
  const blueChroma = (0.5 / (1 - 0.0593)) * (blue - luma);
  const redChroma = (0.5 / (1 - 0.2627)) * (red - luma);

  return Math.sqrt((LUMINANCE_WEIGHT * luma) ** 2 + blueChroma ** 2 + redChroma ** 2);
};

const isEqual = (first: number, second: number) => getDistance(first, second) < EQUAL_COLOUR_TOLERANCE;

const mix = (back: number, front: number, m: number, n: number): number => {
  const channel = (shift: number) => Math.trunc((((front >> shift) & 0xff) * m + ((back >> shift) & 0xff) * (n - m)) / n);

  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
};

const getTopRight = (info: number) => (info >> 2) & 0x3;
const getBottomRight = (info: number) => (info >> 4) & 0x3;
const getBottomLeft = (info: number) => (info >> 6) & 0x3;

const turnBlendInfo = (info: number, turns: number) => ((info << (2 * turns)) | (info >> (8 - 2 * turns))) & 0xff;

interface CornerBlends {
  f: Blend;
  g: Blend;
  j: Blend;
  k: Blend;
}

const NO_BLENDS: CornerBlends = { f: Blend.None, g: Blend.None, j: Blend.None, k: Blend.None };

const decideCorners = (kernel: Uint32Array): CornerBlends => {
  const [, b, c, , e, f, g, h, i, j, k, l, , n, o] = kernel;

  if ((f === g && j === k) || (f === j && g === k)) {
    return NO_BLENDS;
  }
  const jg = getDistance(i, f) + getDistance(f, c) + getDistance(n, k) + getDistance(k, h) + CENTRE_DIRECTION_BIAS * getDistance(j, g);
  const fk = getDistance(e, j) + getDistance(j, o) + getDistance(b, g) + getDistance(g, l) + CENTRE_DIRECTION_BIAS * getDistance(f, k);
  const result = { ...NO_BLENDS };

  if (jg < fk) {
    const blend = DOMINANT_DIRECTION_THRESHOLD * jg < fk ? Blend.Dominant : Blend.Normal;

    if (f !== g && f !== j) {
      result.f = blend;
    }
    if (k !== j && k !== g) {
      result.k = blend;
    }
  } else if (fk < jg) {
    const blend = DOMINANT_DIRECTION_THRESHOLD * fk < jg ? Blend.Dominant : Blend.Normal;

    if (j !== f && j !== k) {
      result.j = blend;
    }
    if (g !== f && g !== k) {
      result.g = blend;
    }
  }
  return result;
};

const TURNED_KERNELS = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
  [6, 3, 0, 7, 4, 1, 8, 5, 2],
  [8, 7, 6, 5, 4, 3, 2, 1, 0],
  [2, 5, 8, 1, 4, 7, 0, 3, 6],
];

interface Block {
  get(row: number, column: number): number;
  set(row: number, column: number, colour: number): void;
}

const blendInto = (block: Block, row: number, column: number, colour: number, m: number, n: number) =>
  block.set(row, column, mix(block.get(row, column), colour, m, n));

interface ScalerBlends {
  shallow(block: Block, colour: number): void;
  steep(block: Block, colour: number): void;
  steepAndShallow(block: Block, colour: number): void;
  diagonal(block: Block, colour: number): void;
  corner(block: Block, colour: number): void;
}

const SCALERS: Record<XbrzScale, ScalerBlends> = {
  2: {
    shallow: (out, col) => {
      blendInto(out, 1, 0, col, 1, 4);
      blendInto(out, 1, 1, col, 3, 4);
    },
    steep: (out, col) => {
      blendInto(out, 0, 1, col, 1, 4);
      blendInto(out, 1, 1, col, 3, 4);
    },
    steepAndShallow: (out, col) => {
      blendInto(out, 1, 0, col, 1, 4);
      blendInto(out, 0, 1, col, 1, 4);
      blendInto(out, 1, 1, col, 5, 6);
    },
    diagonal: (out, col) => blendInto(out, 1, 1, col, 1, 2),
    corner: (out, col) => blendInto(out, 1, 1, col, 21, 100),
  },
  3: {
    shallow: (out, col) => {
      blendInto(out, 2, 0, col, 1, 4);
      blendInto(out, 1, 2, col, 1, 4);
      blendInto(out, 2, 1, col, 3, 4);
      out.set(2, 2, col);
    },
    steep: (out, col) => {
      blendInto(out, 0, 2, col, 1, 4);
      blendInto(out, 2, 1, col, 1, 4);
      blendInto(out, 1, 2, col, 3, 4);
      out.set(2, 2, col);
    },
    steepAndShallow: (out, col) => {
      blendInto(out, 2, 0, col, 1, 4);
      blendInto(out, 0, 2, col, 1, 4);
      blendInto(out, 2, 1, col, 3, 4);
      blendInto(out, 1, 2, col, 3, 4);
      out.set(2, 2, col);
    },
    diagonal: (out, col) => {
      blendInto(out, 1, 2, col, 1, 8);
      blendInto(out, 2, 1, col, 1, 8);
      blendInto(out, 2, 2, col, 7, 8);
    },
    corner: (out, col) => blendInto(out, 2, 2, col, 45, 100),
  },
  4: {
    shallow: (out, col) => {
      blendInto(out, 3, 0, col, 1, 4);
      blendInto(out, 2, 2, col, 1, 4);
      blendInto(out, 3, 1, col, 3, 4);
      blendInto(out, 2, 3, col, 3, 4);
      out.set(3, 2, col);
      out.set(3, 3, col);
    },
    steep: (out, col) => {
      blendInto(out, 0, 3, col, 1, 4);
      blendInto(out, 2, 2, col, 1, 4);
      blendInto(out, 1, 3, col, 3, 4);
      blendInto(out, 3, 2, col, 3, 4);
      out.set(2, 3, col);
      out.set(3, 3, col);
    },
    steepAndShallow: (out, col) => {
      blendInto(out, 3, 1, col, 3, 4);
      blendInto(out, 1, 3, col, 3, 4);
      blendInto(out, 3, 0, col, 1, 4);
      blendInto(out, 0, 3, col, 1, 4);
      blendInto(out, 2, 2, col, 1, 3);
      out.set(3, 3, col);
      out.set(3, 2, col);
      out.set(2, 3, col);
    },
    diagonal: (out, col) => {
      blendInto(out, 3, 2, col, 1, 2);
      blendInto(out, 2, 3, col, 1, 2);
      out.set(3, 3, col);
    },
    corner: (out, col) => {
      blendInto(out, 3, 3, col, 68, 100);
      blendInto(out, 3, 2, col, 9, 100);
      blendInto(out, 2, 3, col, 9, 100);
    },
  },
};

const createBlock = (target: Uint32Array, targetWidth: number, origin: number, scale: number, turns: number): Block => {
  const locate = (row: number, column: number) => {
    let r = row;
    let c = column;

    for (let turn = 0; turn < turns; turn++) {
      [r, c] = [scale - 1 - c, r];
    }
    return origin + r * targetWidth + c;
  };

  return {
    get: (row, column) => target[locate(row, column)],
    set: (row, column, colour) => {
      target[locate(row, column)] = colour;
    },
  };
};

const blendPixel = (
  kernel: Uint32Array,
  info: number,
  turns: number,
  scaler: ScalerBlends,
  block: Block,
) => {
  const blend = turnBlendInfo(info, turns);

  if (getBottomRight(blend) < Blend.Normal) {
    return;
  }
  const turned = TURNED_KERNELS[turns];
  const [b, c, d, e, f, g, h, i] = [1, 2, 3, 4, 5, 6, 7, 8].map((at) => kernel[turned[at]]);
  const isLineBlend = (() => {
    if (getBottomRight(blend) >= Blend.Dominant) {
      return true;
    }
    if (getTopRight(blend) !== Blend.None && !isEqual(e, g)) {
      return false;
    }
    if (getBottomLeft(blend) !== Blend.None && !isEqual(e, c)) {
      return false;
    }
    if (!isEqual(e, i) && isEqual(g, h) && isEqual(h, i) && isEqual(i, f) && isEqual(f, c)) {
      return false;
    }
    return true;
  })();
  const colour = getDistance(e, f) <= getDistance(e, h) ? f : h;

  if (!isLineBlend) {
    scaler.corner(block, colour);
    return;
  }
  const fg = getDistance(f, g);
  const hc = getDistance(h, c);
  const isShallow = STEEP_DIRECTION_THRESHOLD * fg <= hc && e !== g && d !== g;
  const isSteep = STEEP_DIRECTION_THRESHOLD * hc <= fg && e !== c && b !== c;

  if (isShallow && isSteep) {
    scaler.steepAndShallow(block, colour);
  } else if (isShallow) {
    scaler.shallow(block, colour);
  } else if (isSteep) {
    scaler.steep(block, colour);
  } else {
    scaler.diagonal(block, colour);
  }
};

export const scaleXbrz = (source: Uint32Array, width: number, height: number, scale: XbrzScale): Uint32Array => {
  const scaler = SCALERS[scale];
  const targetWidth = width * scale;
  const target = new Uint32Array(targetWidth * height * scale);
  const below = new Uint8Array(width);
  const kernel4 = new Uint32Array(16);
  const kernel3 = new Uint32Array(9);
  const read = (x: number, y: number) =>
    source[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];

  for (let y = 0; y < height; y++) {
    let belowRight = 0;

    for (let x = 0; x < width; x++) {
      for (let row = 0; row < 4; row++) {
        for (let column = 0; column < 4; column++) {
          kernel4[row * 4 + column] = read(x - 1 + column, y - 1 + row);
        }
      }
      const corners = decideCorners(kernel4);
      const info = below[x] | (corners.f << 4);

      below[x] = belowRight | (corners.j << 2);
      belowRight = corners.k;
      if (x + 1 < width) {
        below[x + 1] |= corners.g << 6;
      }

      const origin = y * scale * targetWidth + x * scale;

      for (let row = 0; row < scale; row++) {
        target.fill(kernel4[5], origin + row * targetWidth, origin + row * targetWidth + scale);
      }
      if (info !== 0) {
        kernel3.set([kernel4[0], kernel4[1], kernel4[2], kernel4[4], kernel4[5], kernel4[6], kernel4[8], kernel4[9], kernel4[10]]);
        for (let turns = 0; turns < 4; turns++) {
          blendPixel(kernel3, info, turns, scaler, createBlock(target, targetWidth, origin, scale, turns));
        }
      }
    }
  }
  return target;
};

