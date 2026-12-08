const getRectangleEdge = (pixels: number, across: number): number | undefined =>
  Number.isInteger(pixels) && pixels > 0 && pixels % across === 0 ? pixels / across : undefined;

const countTrailingZeros = (value: number): number => {
  let count = 0;

  for (let rest = value; rest % 2 === 0 && count < 31; rest /= 2) {
    count++;
  }
  return count;
};

export interface MipLevel {
  width: number;
  height: number;
  pixels: Uint8Array;
}

const halveLevel = ({ width, height, pixels }: MipLevel): MipLevel | undefined => {
  const nextWidth = Math.max(1, Math.floor(width / 2));
  const nextHeight = Math.max(1, Math.floor(height / 2));

  if (nextWidth === width && nextHeight === height) {
    return undefined;
  }

  const next = new Uint8Array(nextWidth * nextHeight * 4);

  for (let y = 0; y < nextHeight; y++) {
    for (let x = 0; x < nextWidth; x++) {
      for (let channel = 0; channel < 4; channel++) {
        let sum = 0;

        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const sx = Math.min(x * 2 + dx, width - 1);
          const sy = Math.min(y * 2 + dy, height - 1);

          sum += pixels[(sy * width + sx) * 4 + channel];
        }
        next[(y * nextWidth + x) * 4 + channel] = Math.min(255, Math.floor((sum + 2) / 4));
      }
    }
  }
  return { width: nextWidth, height: nextHeight, pixels: next };
};

export const buildMipChain = (base: MipLevel, levels: number): MipLevel[] => {
  const chain = [base];

  if (base.pixels.length !== base.width * base.height * 4) {
    return chain;
  }
  for (let next = halveLevel(base); next && chain.length < levels; next = halveLevel(next)) {
    chain.push(next);
  }
  return chain;
};

export const getClassMipLevels = (width: number, height: number, tiles: number): number => {
  if (!Number.isInteger(tiles) || tiles <= 0 || tiles > 0x3fffffff) {
    return 1;
  }

  const across = tiles * 2;
  const edgeX = getRectangleEdge(width, across);
  const edgeY = getRectangleEdge(height, across);

  return edgeX === undefined || edgeY === undefined
    ? 1
    : Math.min(countTrailingZeros(edgeX), countTrailingZeros(edgeY)) + 1;
};
