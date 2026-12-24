export const multiplyMatrix4 = <T extends { [index: number]: number }>(a: ArrayLike<number>, b: ArrayLike<number>, out: T): T => {
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      out[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1] + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
};
