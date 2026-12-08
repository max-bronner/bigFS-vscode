export const isSameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  let at = 0;

  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const count = a.length >> 2;
    const wordsA = new Int32Array(a.buffer, a.byteOffset, count);
    const wordsB = new Int32Array(b.buffer, b.byteOffset, count);

    for (let word = 0; word < count; word++) {
      if (wordsA[word] !== wordsB[word]) {
        return false;
      }
    }
    at = count << 2;
  }
  for (; at < a.length; at++) {
    if (a[at] !== b[at]) {
      return false;
    }
  }
  return true;
};
