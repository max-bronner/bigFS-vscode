export interface LineBatch {
  vao: WebGLVertexArrayObject;
  buffer: WebGLBuffer;
  count: number;
}

export interface MarkerSpec {
  layer: 'markers' | 'selected';
  color: readonly number[];
  pointSize: number;
  lines: number[];
  points: number[];
}

export interface MarkerGroup {
  spec: MarkerSpec;
  lines: LineBatch | undefined;
  points: LineBatch | undefined;
}

export interface MarkerLayer {
  readonly groups: readonly MarkerGroup[];
  update(key: string, build: () => MarkerSpec[]): boolean;
  invalidate(): void;
  dispose(): void;
}

export const createLineBatch = (gl: WebGL2RenderingContext, positions: readonly number[]): LineBatch | undefined => {
  if (!positions.length) {
    return undefined;
  }

  const vao = gl.createVertexArray()!;
  const buffer = gl.createBuffer()!;

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
  gl.bindVertexArray(null);
  return { vao, buffer, count: positions.length / 3 };
};

export const freeLineBatch = (gl: WebGL2RenderingContext, batch: LineBatch | undefined): void => {
  if (batch && !gl.isContextLost()) {
    gl.deleteVertexArray(batch.vao);
    gl.deleteBuffer(batch.buffer);
  }
};

export const createMarkerLayer = (gl: WebGL2RenderingContext): MarkerLayer => {
  let groups: MarkerGroup[] = [];
  let builtKey: string | undefined;

  const freeAll = () => {
    groups.forEach((group) => {
      freeLineBatch(gl, group.lines);
      freeLineBatch(gl, group.points);
    });
    groups = [];
  };

  return {
    get groups() {
      return groups;
    },
    update(key, build) {
      if (key === builtKey) {
        return false;
      }
      freeAll();
      groups = build().map((spec) => ({
        spec,
        lines: createLineBatch(gl, spec.lines),
        points: createLineBatch(gl, spec.points),
      }));
      builtKey = key;
      return true;
    },
    invalidate() {
      builtKey = undefined;
    },
    dispose() {
      freeAll();
      builtKey = undefined;
    },
  };
};
