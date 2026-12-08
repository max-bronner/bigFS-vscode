export interface BatchSlice {
  chunk: number;
  vertexBase: number;
  firstIndex: number;
  count: number;
}

export interface BatchedPart {
  chunk: number;
  indices: ArrayLike<number>;
  vertexCount: number;
}

export interface BatchLayout {
  slices: BatchSlice[];
  indices: Uint32Array<ArrayBuffer>;
  vertexCount: number;
}

export const layOutBatch = (parts: readonly BatchedPart[]): BatchLayout => {
  const indexCount = parts.reduce((sum, part) => sum + part.indices.length, 0);
  const indices = new Uint32Array(indexCount);
  const slices: BatchSlice[] = [];
  let vertexBase = 0;
  let firstIndex = 0;

  for (const part of parts) {
    for (let at = 0; at < part.indices.length; at++) {
      indices[firstIndex + at] = part.indices[at] + vertexBase;
    }
    slices.push({ chunk: part.chunk, vertexBase, firstIndex, count: part.indices.length });
    vertexBase += part.vertexCount;
    firstIndex += part.indices.length;
  }
  return { slices, indices, vertexCount: vertexBase };
};

export const listBatchRanges = (
  slices: readonly BatchSlice[],
  isDrawn: (chunk: number) => boolean,
): [firstIndex: number, count: number][] => {
  const ranges: [number, number][] = [];
  let open: [number, number] | undefined;
  let end = 0;

  for (const slice of slices) {
    if (open && slice.firstIndex !== end) {
      open = undefined;
    }
    end = slice.firstIndex + slice.count;
    if (!isDrawn(slice.chunk)) {
      continue;
    }
    if (open) {
      open[1] = end - open[0];
    } else {
      open = [slice.firstIndex, slice.count];
      ranges.push(open);
    }
  }
  return ranges;
};
