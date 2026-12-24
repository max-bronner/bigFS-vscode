export const sweepChamfer = (distance: Float32Array, width: number, height: number, diagonal: number): Float32Array => {
  const relax = (at: number, other: number, step: number) => {
    if (distance[other] + step < distance[at]) {
      distance[at] = distance[other] + step;
    }
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;

      if (x > 0) {
        relax(at, at - 1, 1);
      }
      if (y > 0) {
        relax(at, at - width, 1);
        if (x > 0) {
          relax(at, at - width - 1, diagonal);
        }
        if (x < width - 1) {
          relax(at, at - width + 1, diagonal);
        }
      }
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const at = y * width + x;

      if (x < width - 1) {
        relax(at, at + 1, 1);
      }
      if (y < height - 1) {
        relax(at, at + width, 1);
        if (x < width - 1) {
          relax(at, at + width + 1, diagonal);
        }
        if (x > 0) {
          relax(at, at + width - 1, diagonal);
        }
      }
    }
  }
  return distance;
};
